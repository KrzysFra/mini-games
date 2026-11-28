import { Input, Scene, Types } from 'phaser'
import type { Room } from '@colyseus/sdk'
import { currentRoom, leaveCurrentRoom } from '@core/session'
import { PAD_START, slotOfPad } from '@core/local-players'
import { claimPadY } from '../scenes/ControllerButtonIndicator'
import { GameMenu } from './GameMenu'

/** On the game's DOM container while a mini-game runs: hides the gamepad box (`style.css`). */
const MINI_GAME_CLASS = 'mini-game-running'
/** Mini-game scenes currently running (between their create and shutdown/destroy). */
let runningMiniGames = 0

/** The room state fields every mini-game relies on. */
export interface MiniGameParentInteface {
  phase: string
  /** The room creator's session id ("" in the sandbox): its in-game menu can end the game for everyone. */
  creator?: string
}

/**
 * Base for mini-game scenes: owns the connection to the current room while the game runs.
 * Goes back to `GameSelectionRoom` once the room's `phase` leaves `"playing"`, and to `Lobby`
 * if the room is gone.
 *
 * Start on the pad in one of our controller slots opens the in-game menu (`GameMenu`) over the
 * running game: Continue, and Back to lobby (leaves the room) or, for the room's creator, Return to
 * game selection (for everyone). The game keeps running; only the pad that opened it is muted
 * (`menuPad`: games skip its input and buttons). Games don't use Start themselves.
 *
 * Physics is per scene: pass it in the scene config, e.g.
 * `super({ key: 'MyGame', physics: { default: 'matter', matter: {} } })`. Leave it out for no physics.
 * An external engine is created in `createGame`, stepped in `update`, and freed in `disposeGame`.
 */
export abstract class MiniGameParent<TState extends MiniGameParentInteface = MiniGameParentInteface> extends Scene {
  room: Room
  /** The connection dropped and the SDK is trying to get it back; messages would be lost. */
  dropped = false
  /** Detaches this scene from the room events (the room outlives the scene). */
  private removeRoomHandlers: () => void = () => {}
  /** The in-game menu, while open. */
  private menu: GameMenu | undefined
  /** We're leaving the room on purpose (Back to lobby): its onLeave isn't "the room was closed". */
  private leavingRoom = false

  constructor(config: string | Types.Scenes.SettingsConfig) {
    super(config)
  }

  /**
   * The room state, once the first full state has arrived. Right after joining (e.g. sandbox mode
   * starts the scene straight away), `room.state` is an empty instance until then.
   */
  get state(): TState | undefined {
    const state = this.room?.state as TState | undefined
    return state?.phase ? state : undefined
  }

  /** The pad navigating the in-game menu, while it's open: games ignore its input and buttons. */
  get menuPad(): Input.Gamepad.Gamepad | undefined {
    return this.menu?.pad
  }

  /** Build the game's objects. `this.room` is set. */
  protected abstract createGame(): void

  /** Bring the game in line with the room state (called on every state patch while `"playing"`). */
  protected abstract renderState(state: TState): void

  /** The connection dropped (`true`) or came back (`false`). */
  protected onDroppedChanged(_dropped: boolean): void {}

  /** Free whatever the game made outside Phaser (external engines, DOM elements). Runs once. */
  protected disposeGame(): void {}

  create() {
    // Nothing to show without a room (e.g. it closed while switching scenes)
    if (!currentRoom) {
      this.scene.start('Lobby')
      return
    }

    this.room = currentRoom
    this.dropped = false
    this.leavingRoom = false
    this.menu = undefined

    // Room events; the room outlives this scene, so the handlers are removed again on the way out
    const onStateChange = () => this.onRoomState()
    const onDrop = () => this.setDropped(true)
    const onReconnect = () => this.setDropped(false)
    // Kicked, room closed (its creator left), or the seat expired while dropped
    const onLeave = () => {
      if (!this.leavingRoom) this.scene.start('Lobby', { notice: 'The room was closed' })
    }
    const room = this.room
    room.onStateChange(onStateChange)
    room.onDrop(onDrop)
    room.onReconnect(onReconnect)
    room.onLeave(onLeave)

    const leaveGameMode = this.enterGameMode()

    let disposed = false
    this.removeRoomHandlers = () => {
      if (disposed) return
      disposed = true
      this.closeMenu()
      leaveGameMode()
      room.onStateChange.remove(onStateChange)
      room.onDrop.remove(onDrop)
      room.onReconnect.remove(onReconnect)
      room.onLeave.remove(onLeave)
      this.disposeGame()
    }
    this.events.once('shutdown', this.removeRoomHandlers)
    // Switching games (Ctrl+←/→) destroys the scene without a shutdown
    this.events.once('destroy', () => {
      this.removeRoomHandlers()
      leaveCurrentRoom()
    })

    // Before the game's own listeners: the press that opens the menu is already muted for them
    this.input.gamepad?.on('down', (pad: Input.Gamepad.Gamepad, button: Input.Gamepad.Button) => {
      if (button.index === PAD_START && !this.menu && slotOfPad(this.input.gamepad, pad) >= 0) this.openMenu(pad)
    })

    this.createGame()
    this.onRoomState()
  }

  private openMenu(pad: Input.Gamepad.Gamepad) {
    const host = !!this.state?.creator && this.state.creator === this.room.sessionId
    this.menu = new GameMenu(this, pad, {
      host,
      onContinue: () => this.closeMenu(),
      onBackToLobby: () => {
        this.leavingRoom = true
        leaveCurrentRoom()
        this.scene.start('Lobby')
      },
      // The phase change brings everyone (us too) back to the game selection room
      onReturnToSelection: () => {
        this.closeMenu()
        this.room.send('returnToSelection')
      },
    })
  }

  private closeMenu() {
    this.menu?.destroy()
    this.menu = undefined
  }

  /**
   * While a mini-game runs, the menus' controller helpers are off: the gamepad box is hidden
   * (`MINI_GAME_CLASS` on the DOM container, `style.css`) and Y never opens the controller setup
   * screen (claimed on every pad), so games can use Y. Returns the way back.
   */
  private enterGameMode(): () => void {
    const container = this.game.domContainer
    // Counted: a game scene starting another may run its create before the old one's shutdown
    runningMiniGames++
    container?.classList.add(MINI_GAME_CLASS)
    const releaseY = claimPadY(() => true)
    return () => {
      runningMiniGames--
      if (runningMiniGames === 0) container?.classList.remove(MINI_GAME_CLASS)
      releaseY()
    }
  }

  private onRoomState() {
    const state = this.state
    if (!state) return

    // The game ended: back to picking the next one
    if (state.phase !== 'playing') {
      this.scene.start('GameSelectionRoom')
      return
    }

    this.renderState(state)
  }

  private setDropped(dropped: boolean) {
    this.dropped = dropped
    this.onDroppedChanged(dropped)
  }
}
