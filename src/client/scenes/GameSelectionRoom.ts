import { GameObjects, Input, Math as PhaserMath, Scene } from 'phaser';
import type { Room } from '@colyseus/sdk';
import { MAX_PLAYERS_PER_ROOM } from '@shared/constants';
import { MINI_GAMES, miniGameIndex } from '@shared/games';
import { localPlayerId, MAX_LOCAL_PLAYERS } from '@shared/local-players';
import { padIndexOfSlot, PAD_A, PAD_START, padOfSlot, slotOfPad } from '@core/local-players';
import { currentRoom, leaveCurrentRoom } from '@core/session';
import { PAD } from '@core/pad-glyphs';
import { createButton, createPadGlyph, setPadGlyphLit, textStyle, titleStyle } from '@core/ui';
import { loadMiniGameScene } from '../games/registry';
import { SettingsPanel } from './SettingsPanel';

/** The fields of the server's room state this scene reads. */
interface PlayerView {
  name: string;
  ready: boolean;
  /** The connection (sessionId) the player plays on; ours = one of our local players. */
  owner: string;
  slot: number;
}

interface RoomStateView {
  phase: string;
  selectedMiniGame: string;
  players: Map<string, PlayerView>;
  /** The connection that created the room: it picks the game and the settings. */
  creator: string;
  /** Room settings per mini-game (JSON by id; none = that game's defaults). */
  gameSettings: Map<string, string>;
}

/** One of the player bars in the grid. */
interface Slot {
  bg: GameObjects.Rectangle;
  name: GameObjects.Text;
  readyLabel: GameObjects.Text;
  readyDot: GameObjects.Arc;
  /** Our own players' button hints: A = ready, B = leave (lit while held). */
  readyGlyph: GameObjects.Text;
  leaveGlyph: GameObjects.Text;
  /** In place of the hints while that player's pad is disconnected. */
  padMissing: GameObjects.Text;
  /** The local slot of ours this bar shows (-1 = someone else's or empty). */
  localSlot: number;
  /** No player on this bar. */
  empty: boolean;
}

const STATUS_Y = 190;

const SELECTION_Y = 360;
const SELECTION_WIDTH = 1000;
const SELECTION_HEIGHT = 200;

const SLOT_COLUMNS = 2;
const SLOT_WIDTH = 700;
const SLOT_HEIGHT = 90;
const SLOT_GAP_X = 40;
const SLOT_GAP_Y = 20;
const SLOTS_TOP = 510;
const HELP_Y = 1035;

const GEAR_BUTTON_SIZE = 90;
const GEAR_BUTTON_MARGIN = 40;
const GEAR_TEETH = 8;
const GEAR_OUTER_RADIUS = 30;
const GEAR_ROOT_RADIUS = 22;
const GEAR_HOLE_RADIUS = 9;

/** Standard-mapping D-pad left / right. */
const PAD_LEFT = 14;
const PAD_RIGHT = 15;
/** Stick deflection that counts as left / right for changing the game. */
const STICK_THRESHOLD = 0.5;

const COLOR_PANEL = 0x3d464a;
const COLOR_SLOT_EMPTY = 0x353d40;
const COLOR_OWN_SLOT = 0xe0c068;
const COLOR_READY = 0x47ab6f;
const COLOR_NOT_READY = 0x5a5f61;

/**
 * The room players are in after creating or joining one from the Lobby, run with gamepads: each
 * of our local players presses A on their pad to toggle their ready, and all of them hold B
 * together to leave the room (Escape on the keyboard also leaves). The room's creator picks the
 * game with left / right on their first pad and opens the settings with its Start (or the gear);
 * when the creator leaves, the room closes for everyone.
 */
export class GameSelectionRoom extends Scene {
  room: Room;
  statusText: GameObjects.Text;
  gameTitle: GameObjects.Text;
  gameDescription: GameObjects.Text;
  gameCounter: GameObjects.Text;
  helpText: GameObjects.Text;
  gearButton: GameObjects.Container;
  slots: Slot[] = [];
  /** The selected game's settings, while open (Start on the creator's pad, or the gear). */
  settingsPanel: SettingsPanel | undefined;
  /** The connection dropped and the SDK is trying to get it back; messages would be lost. */
  dropped = false;
  /** The selected mini-game's scene is being loaded; it starts once it is ready. */
  startingGame = false;
  /** Leaving (everyone held B): ignore further input. */
  leaving = false;
  /** The creator's stick was pushed left / right last frame (it changes the game once per push). */
  stickDirection = 0;
  /** Detaches this scene from the room events (the room outlives the scene). */
  removeRoomHandlers: () => void;

  constructor() {
    super('GameSelectionRoom');
  }

  /**
   * The room state, once the first full state has arrived. Right after joining (or reconnecting),
   * `room.state` is an empty instance until then: on a real network the scene starts first.
   */
  get state(): RoomStateView | undefined {
    const state = this.room.state as RoomStateView | undefined;
    return state?.players ? state : undefined;
  }

  /** We created the room: our first pad picks the game and the settings. */
  get isCreator() {
    return !!this.state && this.state.creator === this.room.sessionId;
  }

  create() {
    // Nothing to show without a room (e.g. it closed while switching scenes)
    if (!currentRoom) {
      this.scene.start('Lobby');
      return;
    }

    this.room = currentRoom;
    this.dropped = false;
    this.startingGame = false;
    this.leaving = false;
    this.stickDirection = 0;
    this.slots = [];

    const { width } = this.scale;
    const centerX = width / 2;

    this.add.text(centerX, 90, 'Game Selection', titleStyle).setOrigin(0.5);
    this.statusText = this.add.text(centerX, STATUS_Y, '', textStyle(26, '#d9776c')).setOrigin(0.5);
    this.createGearButton(width - GEAR_BUTTON_MARGIN - GEAR_BUTTON_SIZE / 2, GEAR_BUTTON_MARGIN + GEAR_BUTTON_SIZE / 2);

    this.createGameSelection(centerX);
    this.createSlots(centerX);
    this.helpText = this.add.text(centerX, HELP_Y, '', textStyle(26, '#9fb3bb')).setOrigin(0.5);

    this.input.gamepad?.on('down', (pad: Input.Gamepad.Gamepad, button: Input.Gamepad.Button) =>
      this.onPadButton(pad, button.index));
    this.input.keyboard.on('keydown-ESC', () => {
      // (Escape closes the settings panel itself)
      if (!this.settingsPanel) this.leaveRoom();
    });

    // Room events; the room outlives this scene, so the handlers are removed again on the way out
    const onStateChange = () => this.render();
    const onDrop = () => this.setDropped(true);
    const onReconnect = () => this.setDropped(false);
    // Kicked, room closed (its creator left), or the seat expired while dropped
    const onLeave = () => this.scene.start('Lobby', { notice: 'The room was closed' });
    this.room.onStateChange(onStateChange);
    this.room.onDrop(onDrop);
    this.room.onReconnect(onReconnect);
    this.room.onLeave(onLeave);

    this.removeRoomHandlers = () => {
      this.room.onStateChange.remove(onStateChange);
      this.room.onDrop.remove(onDrop);
      this.room.onReconnect.remove(onReconnect);
      this.room.onLeave.remove(onLeave);
    };
    this.events.once('shutdown', () => {
      this.removeRoomHandlers();
      this.closeSettings();
    });
    // Switching games (Ctrl+←/→) destroys the scene without a shutdown
    this.events.once('destroy', () => {
      this.removeRoomHandlers();
      this.closeSettings();
      leaveCurrentRoom();
    });

    this.render();
  }

  update() {
    this.updateLocalHints();
    // Input off: the controller setup screen is open (pad values are stale)
    if (this.leaving || !this.input.enabled) return;
    this.updateCreatorStick();
    this.updateLeaveHold();
  }

  /**
   * A on the pad in one of our controller slots: that player's ready, or, if the slot has no player
   * in the room yet, it joins. The creator's first player's pad: left / right = game, Start = settings.
   */
  private onPadButton(pad: Input.Gamepad.Gamepad, index: number) {
    if (this.leaving) return;
    if (index === PAD_A) {
      const slot = slotOfPad(this.input.gamepad, pad);
      if (slot < 0) return;
      if (this.ourSlots().includes(slot)) this.toggleReady(slot);
      else this.joinSlot(slot);
      return;
    }
    if (!this.isCreatorPad(pad)) return;
    if (index === PAD_LEFT) this.onCycleGame(-1);
    else if (index === PAD_RIGHT) this.onCycleGame(1);
    else if (index === PAD_START) this.toggleSettings();
  }

  private isCreatorPad(pad: Input.Gamepad.Gamepad | undefined) {
    return !!pad && this.isCreator && pad === this.creatorPad();
  }

  /** Our connection's players' controller slots (from the room state), sorted. */
  private ourSlots(): number[] {
    const me = this.room.sessionId;
    return [...(this.state?.players.values() ?? [])].filter(p => p.owner === me).map(p => p.slot).sort();
  }

  /** The creator picks the game with its first (lowest slot) player's pad. */
  private creatorPad() {
    const first = this.ourSlots()[0];
    return this.isCreator && first !== undefined ? padOfSlot(this.input.gamepad, first) : undefined;
  }

  /** Our controller slots with a pad but no player in the room yet (A on them joins). */
  private joinableSlots(): number[] {
    const ours = this.ourSlots();
    return Array.from({ length: MAX_LOCAL_PLAYERS }, (_, slot) => slot)
      .filter(slot => padIndexOfSlot(slot) !== null && !ours.includes(slot));
  }

  /** Another of our slots joins the room (selection only; the server checks the free seats). */
  private joinSlot(slot: number) {
    const state = this.state;
    if (!state || this.dropped || state.phase !== 'selection') return;
    if (state.players.size >= MAX_PLAYERS_PER_ROOM) return;
    this.room.send('addLocalPlayer', { slot });
  }

  /** The creator's left stick changes the game too, once per push. */
  private updateCreatorStick() {
    const pad = this.creatorPad();
    const x = pad?.axes[0]?.value ?? 0;
    const direction = x > STICK_THRESHOLD ? 1 : x < -STICK_THRESHOLD ? -1 : 0;
    if (direction !== this.stickDirection && direction !== 0) this.onCycleGame(direction);
    this.stickDirection = direction;
  }

  /**
   * B lights up on each of our players' bars while held; once every one of our players with a
   * pad holds it at the same time, we leave the room (all our local players go together).
   */
  private updateLeaveHold() {
    let withPad = 0;
    let holding = 0;
    for (const slot of this.slots) {
      if (slot.localSlot < 0) continue;
      const pad = padOfSlot(this.input.gamepad, slot.localSlot);
      const held = !this.settingsPanel && !!pad?.B;
      setPadGlyphLit(slot.leaveGlyph, held);
      if (pad) withPad++;
      if (held) holding++;
    }
    if (withPad > 0 && holding === withPad) this.leaveRoom();
  }

  /**
   * Per frame, as pads come and go without a state patch. Our players' bars: the A / B hints, or
   * "No controller" while their controller slot has no pad. Empty bars: "Press A to join", one for
   * each of our slots with a pad that isn't in the room yet.
   */
  private updateLocalHints() {
    let joinHints = this.state?.phase === 'selection' ? this.joinableSlots().length : 0;
    for (const slot of this.slots) {
      const isMe = slot.localSlot >= 0;
      const missing = isMe && !padOfSlot(this.input.gamepad, slot.localSlot);
      slot.readyGlyph.setVisible(isMe && !missing);
      slot.leaveGlyph.setVisible(isMe && !missing);
      slot.padMissing.setVisible(missing);
      if (!slot.empty) continue;
      const text = joinHints-- > 0 ? `Press ${PAD.A} to join` : 'Empty';
      if (slot.name.text !== text) slot.name.setText(text).setColor(text === 'Empty' ? '#6c777b' : '#e0c068');
    }
  }

  /** The selected game's card: title, description, and where it is in `MINI_GAMES`. */
  private createGameSelection(centerX: number) {
    this.add.rectangle(centerX, SELECTION_Y, SELECTION_WIDTH, SELECTION_HEIGHT, COLOR_PANEL)
      .setStrokeStyle(3, 0x000000);
    this.gameTitle = this.add.text(centerX, SELECTION_Y - 40, '', textStyle(48)).setOrigin(0.5);
    this.gameDescription = this.add.text(centerX, SELECTION_Y + 25, '', textStyle(28, '#9fb3bb')).setOrigin(0.5);
    this.gameCounter = this.add.text(centerX, SELECTION_Y + 70, '', textStyle(22, '#9fb3bb')).setOrigin(0.5);
  }

  /** Top right, for the creator only: a gear that opens the selected game's room settings (or Start). */
  private createGearButton(x: number, y: number) {
    const button = createButton(this, x, y, GEAR_BUTTON_SIZE, GEAR_BUTTON_SIZE, '', () => this.toggleSettings());
    const gear = new GameObjects.Graphics(this);
    const points: PhaserMath.Vector2[] = [];
    const step = Math.PI * 2 / GEAR_TEETH;
    // Each tooth: up from the root circle, across the top, back down (narrower at the top)
    for (let i = 0; i < GEAR_TEETH; i++) {
      const a = i * step;
      for (const [radius, offset] of [[GEAR_ROOT_RADIUS, -0.3], [GEAR_OUTER_RADIUS, -0.18], [GEAR_OUTER_RADIUS, 0.18], [GEAR_ROOT_RADIUS, 0.3]]) {
        points.push(new PhaserMath.Vector2(Math.cos(a + offset * step) * radius, Math.sin(a + offset * step) * radius));
      }
    }
    gear.fillStyle(0xffffff).fillPoints(points, true)
      .lineStyle(3, 0x000000).strokePoints(points, true)
      .fillStyle(0x30373a).fillCircle(0, 0, GEAR_HOLE_RADIUS)
      .strokeCircle(0, 0, GEAR_HOLE_RADIUS);
    const hint = new GameObjects.Text(this, 0, GEAR_BUTTON_SIZE / 2 + 22, 'Start', textStyle(24, '#9fb3bb')).setOrigin(0.5);
    button.add([gear, hint]);
    this.gearButton = this.add.existing(button).setVisible(false);
  }

  private toggleSettings() {
    if (this.settingsPanel) {
      this.closeSettings();
      return;
    }
    if (!this.isCreator) return;
    this.settingsPanel = new SettingsPanel(this.game.domContainer,
      (game, settings) => { if (!this.dropped) this.room.send('setGameSettings', { game, settings }); },
      () => this.closeSettings());
    this.updateSettings();
  }

  private closeSettings() {
    this.settingsPanel?.destroy();
    this.settingsPanel = undefined;
  }

  /** Show the selected game's settings in the open panel. */
  private updateSettings() {
    const state = this.state;
    if (!this.settingsPanel || !state) return;
    const game = MINI_GAMES[miniGameIndex(state.selectedMiniGame)];
    this.settingsPanel.update(game.id, game.title, state.gameSettings?.get(game.id));
  }

  /** `MAX_PLAYERS_PER_ROOM` bars, filled row by row in join order. */
  private createSlots(centerX: number) {
    const gridWidth = SLOT_COLUMNS * SLOT_WIDTH + (SLOT_COLUMNS - 1) * SLOT_GAP_X;
    const left = centerX - gridWidth / 2;

    for (let i = 0; i < MAX_PLAYERS_PER_ROOM; i++) {
      const column = i % SLOT_COLUMNS;
      const row = Math.floor(i / SLOT_COLUMNS);
      const x = left + column * (SLOT_WIDTH + SLOT_GAP_X);
      const midY = SLOTS_TOP + row * (SLOT_HEIGHT + SLOT_GAP_Y) + SLOT_HEIGHT / 2;

      this.slots.push({
        bg: this.add.rectangle(x, midY, SLOT_WIDTH, SLOT_HEIGHT, COLOR_SLOT_EMPTY).setOrigin(0, 0.5),
        name: this.add.text(x + 30, midY, '', textStyle(34)).setOrigin(0, 0.5),
        readyLabel: this.add.text(x + SLOT_WIDTH - 75, midY, '', textStyle(26)).setOrigin(1, 0.5),
        readyDot: this.add.circle(x + SLOT_WIDTH - 45, midY, 16, COLOR_NOT_READY).setStrokeStyle(3, 0x000000),
        leaveGlyph: this.add.existing(createPadGlyph(this, x + SLOT_WIDTH - 265, midY, 'B')),
        readyGlyph: this.add.existing(createPadGlyph(this, x + SLOT_WIDTH - 215, midY, 'A')),
        padMissing: this.add.text(x + SLOT_WIDTH - 190, midY, 'No controller', textStyle(24, '#d9776c'))
          .setOrigin(1, 0.5).setVisible(false),
        localSlot: -1,
        empty: true,
      });
    }
  }

  /** Bring everything in line with the room state (called on every state patch). */
  private render() {
    const state = this.state;
    if (!state) return;

    // Everyone is ready: the selected mini-game runs
    if (state.phase === 'playing') {
      this.startMiniGame(state.selectedMiniGame);
      return;
    }

    const creator = this.isCreator;
    const index = miniGameIndex(state.selectedMiniGame);
    const game = MINI_GAMES[index];
    const hostName = state.players.get(state.creator)?.name;
    this.gameTitle.setText(game.title);
    this.gameDescription.setText(game.description);
    this.gameCounter.setText(creator
      ? `◀  ${index + 1} / ${MINI_GAMES.length}  ▶`
      : `${index + 1} / ${MINI_GAMES.length}${hostName ? `  ·  ${hostName} picks the game` : ''}`);
    this.gearButton.setVisible(creator);
    if (!creator) this.closeSettings();

    const players = [...state.players.values()];
    this.slots.forEach((slot, i) => {
      const player = players[i];
      const isMe = !!player && player.owner === this.room.sessionId;
      slot.localSlot = isMe ? player.slot : -1;
      slot.empty = !player;

      slot.bg.setFillStyle(player ? COLOR_PANEL : COLOR_SLOT_EMPTY);
      slot.bg.setStrokeStyle(3, isMe ? COLOR_OWN_SLOT : 0x000000);
      // (Empty bars' text: `updateLocalHints`)
      if (player) slot.name.setText(player.name).setColor('#ffffff');
      slot.readyLabel.setVisible(!!player).setText(player?.ready ? 'Ready' : 'Not ready')
        .setColor(player?.ready ? '#7fd39c' : '#9fb3bb');
      slot.readyDot.setVisible(!!player).setFillStyle(player?.ready ? COLOR_READY : COLOR_NOT_READY);
      setPadGlyphLit(slot.readyGlyph, !!player?.ready);
    });
    this.updateLocalHints();

    const leave = this.ourSlots().length > 1 ? `${PAD.B} (all your players together): leave` : `${PAD.B}: leave`;
    this.helpText.setText(creator
      ? `${PAD.A}: ready / join  ·  ${leave}  ·  ◀ ▶: change game  ·  Start: settings`
      : `${PAD.A}: ready / join  ·  ${leave}`);

    this.updateSettings();
  }

  /** Load the mini-game's scene (lazily, the first time) and switch to it. */
  private async startMiniGame(id: string) {
    if (this.startingGame) return;
    this.startingGame = true;

    let key: string;
    try {
      key = await loadMiniGameScene(this.scene, id);
    } catch (e) {
      console.warn('Loading the mini-game failed', e);
      if (!this.sys.isActive()) return;
      this.startingGame = false;
      this.statusText.setText('Could not load the game');
      return;
    }

    // Left the room, or the game ended, while it was loading
    if (!this.sys.isActive() || this.state?.phase !== 'playing') {
      this.startingGame = false;
      return;
    }
    this.scene.start(key);
  }

  private setDropped(dropped: boolean) {
    this.dropped = dropped;
    this.statusText.setText(dropped ? 'Connection lost, reconnecting…' : '');
  }

  /** Leave the room with all our local players (if we created it, it closes for everyone). */
  private leaveRoom() {
    if (this.leaving) return;
    this.leaving = true;
    // Our own leave must not also trigger the "room closed" handler
    this.removeRoomHandlers();
    leaveCurrentRoom();
    this.scene.start('Lobby');
  }

  /** Toggle one of our local players' ready flag. */
  private toggleReady(slot: number) {
    const player = this.state?.players.get(localPlayerId(this.room.sessionId, slot));
    if (!player || this.dropped) return;
    this.room.send('setReady', { slot, ready: !player.ready });
  }

  private onCycleGame(direction: -1 | 1) {
    const state = this.state;
    if (!state || this.dropped || !this.isCreator) return;
    const index = miniGameIndex(state.selectedMiniGame);
    const next = MINI_GAMES[(index + direction + MINI_GAMES.length) % MINI_GAMES.length];
    this.room.send('selectGame', next.id);
  }
}
