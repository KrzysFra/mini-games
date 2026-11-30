import { Client, CloseCode, Room } from "colyseus"
import { DEFAULT_DOT_COLOR, INPUT_BUTTONS_MASK, MAX_PLAYERS_PER_ROOM, TICK_RATE } from "../../shared/constants.js"
import { hasGameSettings, sanitizeGameSettings } from "../../shared/game-settings.js"
import { isMiniGameId } from "../../shared/games.js"
import { isPickableCar } from "../../shared/games/cars/car-pick.js"
import { PHYSICS_SUBSTEPS } from "../../shared/games/cars/constants.js"
import { localPlayerId, localPlayerName, sanitizeLocalSlots, sanitizeSlot } from "../../shared/local-players.js"
import { isValidPlayerName, sanitizePlayerName } from "../../shared/player-name.js"
import { defaultPlayerColors, sanitizePlayerColors } from "../../shared/player-colors.js"
import { serverMiniGame } from "../games/registry.js"
import type { ServerMiniGame } from "../games/types.js"
import { GameInput, GameSelectionRoomState, Player } from "./schema/MiniGameRoomState.js"

const clampAxis = (value: number) => (Number.isFinite(value) ? Math.max(-1, Math.min(1, value)) : 0)

/** The local player a message is about: `{ slot }` in the payload, otherwise slot 0 (the old payloads). */
const messageSlot = (message: unknown): number =>
  (typeof message === "object" && message !== null ? sanitizeSlot((message as { slot?: unknown }).slot) : 0)

export class GameSelectionRoom extends Room<{ state: GameSelectionRoomState, input: GameInput }> {
  maxClients = MAX_PLAYERS_PER_ROOM;
  state = new GameSelectionRoomState();

  /**
   * One input per connection per fixed tick (a slot per local player in it), for mini-games that
   * simulate continuously. Never trusted: axes are clamped to -1..1 and unknown buttons dropped.
   * A tick with no input (a packet gap) repeats the connection's last one, so a held key keeps acting.
   */
  inputs = this.defineInput(GameInput, {
    sanitize: (input: GameInput) => {
      input.x = clampAxis(input.x)
      input.y = clampAxis(input.y)
      input.buttons = (input.buttons | 0) & INPUT_BUTTONS_MASK
      input.x1 = clampAxis(input.x1)
      input.y1 = clampAxis(input.y1)
      input.b1 = (input.b1 | 0) & INPUT_BUTTONS_MASK
      input.x2 = clampAxis(input.x2)
      input.y2 = clampAxis(input.y2)
      input.b2 = (input.b2 | 0) & INPUT_BUTTONS_MASK
      input.x3 = clampAxis(input.x3)
      input.y3 = clampAxis(input.y3)
      input.b3 = (input.b3 | 0) & INPUT_BUTTONS_MASK
    },
    idle: ({ latest }) => latest ?? true,
  });

  /** The first joiner becomes `state.creator` (the sandbox has none). */
  protected hasCreator = true;

  /** Each connection's name as it joined (its players are named from it, `localPlayerName`). */
  private connectionNames = new Map<string, string>()

  /** The running mini-game's simulation, if the selected game has one. */
  protected activeGame: ServerMiniGame | undefined;

  messages = {
    /**
     * One of the client's local players is (or is no longer) ready to start the selected
     * mini-game: `{ slot, ready }`, or just the boolean for slot 0.
     */
    setReady: (client: Client, message: unknown) => {
      if (this.state.phase !== "selection") { return }
      const ready = typeof message === "boolean" ? message : (message as { ready?: unknown } | null)?.ready
      const player = this.state.players.get(localPlayerId(client.sessionId, messageSlot(message)))
      if (!player || typeof ready !== "boolean") { return }
      player.ready = ready
      this.startIfAllReady()
    },

    /**
     * Pick the mini-game to play (the creator only). Everyone's ready flag resets, since they
     * agreed to the previous game, not this one.
     */
    selectGame: (client: Client, id: unknown) => {
      if (this.state.phase !== "selection" || !this.isCreator(client)) { return }
      if (!isMiniGameId(id)) { return }
      if (id === this.state.selectedMiniGame) { return }

      this.state.selectedMiniGame = id
      for (const player of this.state.players.values()) {
        player.ready = false
      }
    },

    /**
     * Change a mini-game's room settings (the creator only): `{ game, settings }`, `settings: null` =
     * back to its defaults. Sanitized here; invalid settings are ignored. Everyone's ready flag
     * resets, since they agreed to the old settings.
     */
    setGameSettings: (client: Client, message: unknown) => {
      if (this.state.phase !== "selection" || !this.isCreator(client)) { return }
      const { game, settings } = (message ?? {}) as { game?: unknown, settings?: unknown }
      if (!isMiniGameId(game) || !hasGameSettings(game)) { return }

      if (settings === null) {
        if (!this.state.gameSettings.has(game)) { return }
        this.state.gameSettings.delete(game)
      } else {
        const json = sanitizeGameSettings(game, settings)
        if (json === undefined || json === this.state.gameSettings.get(game)) { return }
        this.state.gameSettings.set(game, json)
      }
      for (const player of this.state.players.values()) {
        player.ready = false
      }
    },

    /**
     * Placeholder game: a local player (`{ slot }`, default 0) pressed a key, so their dot gets a
     * random color (picked here, never by the client).
     */
    changeColor: (client: Client, message: unknown) => {
      if (this.state.phase !== "playing") { return }
      const player = this.state.players.get(localPlayerId(client.sessionId, messageSlot(message)))
      if (!player) { return }
      player.color = Math.floor(Math.random() * 0x1000000)
    },

    /**
     * Another of the connection's controller slots joins (`{ slot }`; A on that pad in game
     * selection): a new player, not ready. Ignored outside `"selection"`, for a slot already in, or
     * with no free seat. The connection's players are renamed, as it may no longer be just one.
     */
    addLocalPlayer: (client: Client, message: unknown) => {
      if (this.state.phase !== "selection") { return }
      const slot = messageSlot(message)
      const id = localPlayerId(client.sessionId, slot)
      if (this.state.players.has(id) || this.state.players.size >= MAX_PLAYERS_PER_ROOM) { return }
      const name = this.connectionName(client.sessionId)
      if (!name) { return }
      const player = new Player({ name, owner: client.sessionId, slot })
      this.assignColors(player, (message as { colors?: unknown }).colors)
      this.state.players.set(id, player)
      this.nameConnectionPlayers(client.sessionId)
      console.log(client.sessionId, "added local player", slot + 1)
      this.updateCapacity()
    },

    /**
     * One of the connection's players leaves (`{ slot }`; its controller slot lost its pad in game
     * selection; A on a pad in it joins again). Ignored outside `"selection"` and for the
     * connection's last player (it stays, with no pad). The connection's other players are renamed.
     */
    removeLocalPlayer: (client: Client, message: unknown) => {
      if (this.state.phase !== "selection") { return }
      const slot = messageSlot(message)
      const id = localPlayerId(client.sessionId, slot)
      if (!this.state.players.has(id)) { return }
      const own = [...this.state.players.values()].filter(p => p.owner === client.sessionId).length
      if (own <= 1) { return }
      this.state.players.delete(id)
      this.nameConnectionPlayers(client.sessionId)
      console.log(client.sessionId, "removed local player", slot + 1)
      this.updateCapacity()
      // The only player who wasn't ready may just have left
      this.startIfAllReady()
    },

    /**
     * A local player picked their colors (`{ slot, colors }`, all three `PlayerColors`; ignored
     * unless every one is valid). Game selection only; doesn't reset anyone's ready.
     */
    setPlayerColors: (client: Client, message: unknown) => {
      if (this.state.phase !== "selection") { return }
      const colors = sanitizePlayerColors((message as { colors?: unknown } | null)?.colors)
      const player = this.state.players.get(localPlayerId(client.sessionId, messageSlot(message)))
      if (!player || !colors) { return }
      player.borderColor = colors.border
      player.mainColor = colors.main
      player.accentColor = colors.accent
    },

    /**
     * The creator ends the running game for everyone (its in-game menu): back to game selection,
     * everyone reset. Ignored from anyone else and outside `"playing"`.
     */
    returnToSelection: (client: Client) => {
      if (this.state.phase !== "playing" || !this.isCreator(client)) { return }
      console.log("room", this.roomId, "back to game selection (by its creator)")
      this.endGame()
    },

    /**
     * A local player (`{ slot }`, default 0) wants to stop the running game. Once everyone has,
     * the room goes back to game selection.
     */
    escape: (client: Client, message: unknown) => {
      if (this.state.phase !== "playing") { return }
      const id = localPlayerId(client.sessionId, messageSlot(message))
      const player = this.state.players.get(id)
      if (!player) { return }
      player.escaped = true
      console.log(id, "escaped")
      this.endIfAllEscaped()
    },

    /**
     * A local player picks its car in a car game's car pick (`{ slot, car, done }`, `car` one of
     * `PICKABLE_CARS`): `done: false` only shows it in the game (browsing), else (default) it's picked
     * and the game starts once everyone has. Ignored outside `"playing"`, after the player's pick or
     * the whole pick, or in a game without one.
     */
    pickCar: (client: Client, message: unknown) => {
      if (this.state.phase !== "playing") { return }
      const car = (message as { car?: unknown } | null)?.car
      if (!isPickableCar(car)) { return }
      const id = localPlayerId(client.sessionId, messageSlot(message))
      if (!this.state.players.has(id)) { return }
      this.activeGame?.pickCar?.(id, car, (message as { done?: unknown }).done !== false)
    },
  };

  onCreate(options: any) {
    // The lobby lists rooms by type ("my_room"); the title is what players see.
    this.setMetadata({ title: `${sanitizePlayerName(options?.name) || "Unnamed"}'s room`, players: 0 })
    this.startSimulationLoop()
  }

  /** Fixed-tick loop driving the running mini-game's simulation; call once from `onCreate`. */
  protected startSimulationLoop() {
    // Inputs at TICK_RATE, physics sub-stepped inside each tick (the same numbers reach predicting clients)
    this.setFixedTimestep(ctx => this.activeGame?.step(ctx, this.inputs), TICK_RATE, { subSteps: PHYSICS_SUBSTEPS })
    this.patchRate = 1000 / TICK_RATE
  }

  /** Whether a join is a CPU driver's (`Player.cpu`): only the sandbox has them. */
  protected joinsAsCpu(_options: any): boolean {
    return false
  }

  /**
   * A connection joins with `{ name, localPlayers }` (its controller slots, `sanitizeLocalSlots`):
   * one player per slot, named "<name> <slot number>" (just "<name>" when it is one). Rejected without a valid name or when the
   * room has too few free seats.
   */
  onJoin(client: Client, options: any) {
    const name = sanitizePlayerName(options?.name)
    if (!isValidPlayerName(name)) {
      throw new Error("A player name is required to join.")
    }
    const slots = sanitizeLocalSlots(options?.localPlayers)
    const count = slots.length
    if (this.state.players.size + count > MAX_PLAYERS_PER_ROOM) {
      throw new Error("Not enough free seats in this room.")
    }

    if (this.hasCreator && !this.state.creator) { this.state.creator = client.sessionId }
    const colors: unknown[] = Array.isArray(options?.colors) ? options.colors : []
    for (const slot of slots) {
      const id = localPlayerId(client.sessionId, slot)
      const player = new Player({ name: localPlayerName(name, slot, count), owner: client.sessionId, slot, cpu: this.joinsAsCpu(options) })
      this.assignColors(player, colors[slot])
      this.state.players.set(id, player)
      this.activeGame?.addPlayer(id)
    }
    this.connectionNames.set(client.sessionId, name)
    console.log(client.sessionId, "joined as", name, count > 1 ? `(+${count - 1} local)` : "")
    this.updateCapacity()
  }

  /**
   * A connection's name as it joined. After a dev hot reload (`onRestoreRoom`) only the players
   * are left: a lone player's name is it, numbered ones have the slot number cut off.
   */
  protected connectionName(sessionId: string): string | undefined {
    const known = this.connectionNames.get(sessionId)
    if (known) { return known }
    const players = [...this.state.players.values()].filter(p => p.owner === sessionId)
    if (players.length === 0) { return undefined }
    return players.length === 1 ? players[0].name : players[0].name.replace(/ \d$/, "")
  }

  /**
   * A new player's colors: the ones it brought (`PlayerColors`, remembered by its client), when
   * valid, else a default set whose main color no one in the room has yet.
   */
  protected assignColors(player: Player, raw: unknown) {
    const colors = sanitizePlayerColors(raw)
      ?? defaultPlayerColors([...this.state.players.values()].map(p => p.mainColor))
    player.borderColor = colors.border
    player.mainColor = colors.main
    player.accentColor = colors.accent
  }

  /** Name every player of a connection by its slot and how many it has (`localPlayerName`). */
  protected nameConnectionPlayers(sessionId: string) {
    const name = this.connectionName(sessionId)
    const players = [...this.state.players.values()].filter(p => p.owner === sessionId)
    for (const player of players) {
      player.name = localPlayerName(name, player.slot, players.length)
    }
  }

  /** Whether a connection is the room's creator (and still in it). */
  protected isCreator(client: Client) {
    return this.state.creator !== "" && client.sessionId === this.state.creator
  }

  /**
   * A connection left for good (on purpose, or its reconnection window ran out). When it's the
   * creator, the room closes: everyone is disconnected and it's disposed.
   */
  onLeave(client: Client, code: CloseCode) {
    console.log(client.sessionId, "left!", code)
    if (this.isCreator(client)) {
      console.log("room", this.roomId, "closed: its creator left")
      this.disconnect().catch(() => { })
      return
    }
    this.removeConnectionPlayers(client.sessionId)
    this.updateCapacity()
    // The only player who wasn't ready (or hadn't escaped) may just have left
    this.startIfAllReady()
    this.endIfAllEscaped()
  }

  /** Remove every local player of a connection, from the state and the running game. */
  protected removeConnectionPlayers(sessionId: string) {
    this.connectionNames.delete(sessionId)
    for (const [id, player] of [...this.state.players.entries()]) {
      if (player.owner !== sessionId) { continue }
      this.state.players.delete(id)
      this.activeGame?.removePlayer(id)
    }
  }

  /**
   * Seats are players, not connections: lock the room once it has `MAX_PLAYERS_PER_ROOM` players
   * (unlock it again below that), and list the player count in the metadata for the Lobby.
   */
  protected updateCapacity() {
    const players = this.state.players.size
    if (this.metadata?.players !== players) { this.setMetadata({ ...this.metadata, players }) }
    if (players >= MAX_PLAYERS_PER_ROOM) { this.lock() }
    else if (this.locked) { this.unlock() }
  }

  /**
   * Dev mode only: after a hot reload the room is re-created (`onCreate`) and its old state
   * restored over it.
   *
   * Only players who were connected at the reload get a seat to reconnect into (and an `onLeave`
   * if they don't). Players who had dropped and were waiting to reconnect come back in the state
   * without one, so nothing would ever remove them: drop them here.
   *
   * The running simulation isn't restored either: it would have none of the restored players
   * (they come back through `onReconnect`, not `onJoin`). Start the game afresh from the
   * remaining players so the simulation and the state agree again.
   */
  onRestoreRoom() {
    for (const [id, player] of [...this.state.players.entries()]) {
      const owner = player.owner || id
      if (this.clients.getById(owner) || this.hasReservedSeat(owner)) { continue }
      console.log(id, "dropped on restore (no seat to reconnect into)")
      this.state.players.delete(id)
    }
    if (this.state.phase === "playing") { this.startGame() }
  }

  onDispose() {
    this.stopGame()
    console.log("room", this.roomId, "disposing...")
  }

  /** Start the selected mini-game once every player in the room is ready. */
  protected startIfAllReady() {
    if (this.state.phase !== "selection" || this.state.players.size === 0) { return }
    for (const player of this.state.players.values()) {
      if (!player.ready) { return }
    }
    this.startGame()
  }

  /** Switch to `"playing"` and start the selected mini-game's simulation (if it has one). */
  protected startGame() {
    this.stopGame()
    this.state.phase = "playing"
    this.activeGame = serverMiniGame(this.state.selectedMiniGame)?.(this.state)
    console.log("room", this.roomId, "started", this.state.selectedMiniGame)
  }

  /** Dispose the running simulation, clearing what it put in the state. */
  protected stopGame() {
    this.activeGame?.dispose()
    this.activeGame = undefined
  }

  /**
   * Back to game selection once every player has escaped the running game. Everyone's
   * per-game state resets, so the next game starts fresh and needs a new round of ready.
   */
  protected endIfAllEscaped() {
    if (this.state.phase !== "playing" || this.state.players.size === 0) { return }
    for (const player of this.state.players.values()) {
      if (!player.escaped) { return }
    }
    this.endGame()
  }

  /** The running mini-game is over: back to game selection. */
  protected endGame() {
    this.stopGame()
    this.state.phase = "selection"
    this.resetPlayers()
  }

  /** Clear everyone's per-game state, so the next game starts fresh and needs a new round of ready. */
  protected resetPlayers() {
    for (const player of this.state.players.values()) {
      player.ready = false
      player.escaped = false
      player.color = DEFAULT_DOT_COLOR
    }
  }

  /**
   * Called on any disconnection the client did not ask for — a network blip, a
   * suspended tab, a tunnel change. Holding the seat lets the SDK retry into the
   * same session, so the player keeps their entity and their place in the room.
   */
  onDrop(client: Client, code: CloseCode) {
    // Deliberately not awaited: the framework routes the outcome to onReconnect()
    // or onLeave() by itself. The catch is only here because the promise also
    // rejects when the room is already disposing (server shutdown), which would
    // otherwise surface as an unhandled rejection.
    this.allowReconnection(client, 30).catch(() => { })
  }

  onReconnect(client: Client) {
    console.log(client.sessionId, "reconnected!")
  }
}
