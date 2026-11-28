import { GameObjects, Input, Math as PhaserMath, Scene } from 'phaser';
import type { Room } from '@colyseus/sdk';
import { MAX_PLAYERS_PER_ROOM } from '@shared/constants';
import { MINI_GAMES, miniGameIndex } from '@shared/games';
import { localPlayerId, MAX_LOCAL_PLAYERS } from '@shared/local-players';
import { padIndexOfSlot, PAD_A, PAD_B, PAD_START, PAD_X, padOfSlot, slotOfPad } from '@core/local-players';
import { loadPlayerColors, savePlayerColors } from '@core/player-colors';
import { COLOR_PARTS, type ColorPart, type PlayerColors } from '@shared/player-colors';
import { currentRoom, leaveCurrentRoom } from '@core/session';
import { PAD } from '@core/pad-glyphs';
import { createButton, createPadGlyph, setPadGlyphLit, textStyle, titleStyle } from '@core/ui';
import { loadMiniGameScene } from '../games/registry';
import { SettingsPanel } from './SettingsPanel';
import { ColorPicker, WHEEL_OUTER_RADIUS } from './ColorPicker';

/** The fields of the server's room state this scene reads. */
interface PlayerView {
  name: string;
  ready: boolean;
  /** The connection (sessionId) the player plays on; ours = one of our local players. */
  owner: string;
  slot: number;
  borderColor: number;
  mainColor: number;
  accentColor: number;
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

/**
 * One of the player bars in the grid. Someone else's player: one row, name left, state right. Ours:
 * two rows, that one on top and the button hints below it.
 */
interface Slot {
  bg: GameObjects.Rectangle;
  /** The bar's vertical middle (the rows are placed around it per player). */
  midY: number;
  /** Where the bar's text starts (name, hints), right of the color square; further right while its wheel is open. */
  textX: number;
  name: GameObjects.Text;
  readyLabel: GameObjects.Text;
  readyDot: GameObjects.Arc;
  /** The player's colors: border = the stroke, main = the fill, accent = the dot in the middle. */
  colorSquare: GameObjects.Rectangle;
  colorDot: GameObjects.Arc;
  /**
   * Our own players' button hints (bottom row): A = ready (lit while ready), B = leave (lit while
   * held), X = colors. While picking colors: A = set this one (then the next); the B / X hints are hidden.
   */
  readyGlyph: GameObjects.Text;
  readyHint: GameObjects.Text;
  leaveGlyph: GameObjects.Text;
  leaveHint: GameObjects.Text;
  colorsGlyph: GameObjects.Text;
  colorsHint: GameObjects.Text;
  /** In place of the hints while that player's slot has no pad (only our last player stays in without one). */
  padMissing: GameObjects.Text;
  /** The local slot of ours this bar shows (-1 = someone else's or empty). */
  localSlot: number;
  /** No player on this bar. */
  empty: boolean;
}

/** Distance to the screen edges of the gear button and the player bar grid. */
const SCREEN_MARGIN = 40;

const SELECTION_WIDTH = 1000;
const SELECTION_HEIGHT = 200;

/** The player bars fill the screen width (less `SCREEN_MARGIN`) and end `SCREEN_MARGIN` above its bottom. */
const SLOT_COLUMNS = 2;
const SLOT_HEIGHT = 135;
const SLOT_GAP_X = 40;
const SLOT_GAP_Y = 20;
/** Our players' bars: each row's distance from the bar's middle. */
const ROW_OFFSET = 28;
/** Inner left padding of a bar (the color square). */
const SLOT_PADDING_X = 30;
/** The color square at a bar's left (name and hints start right of it). */
const COLOR_SQUARE_SIZE = 64;
const COLOR_SQUARE_BORDER = 6;
const COLOR_DOT_RADIUS = 10;
const COLOR_SQUARE_GAP = 24;
/** How far a bar's text moves right while its color wheel is open: clear of the wheel, plus a gap. */
const PICKING_INDENT = COLOR_SQUARE_SIZE / 2 + WHEEL_OUTER_RADIUS + 16 - COLOR_SQUARE_SIZE - COLOR_SQUARE_GAP;
const HINT_GLYPH_RADIUS = 15;
/** From a hint glyph's center to its label, and from a label to the next glyph. */
const HINT_LABEL_GAP = 10;
const HINT_GAP = 40;

const GEAR_BUTTON_SIZE = 90;
const GEAR_BUTTON_MARGIN = SCREEN_MARGIN;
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

const PART_LABELS: Record<ColorPart, string> = { border: 'border', main: 'main color', accent: 'accent' };

/**
 * One of our players picking its colors (X): all three in turn (`COLOR_PARTS`), on a wheel around its
 * bar's color square; sent together once the last is set.
 */
interface Picking {
  /** Index in `COLOR_PARTS` of the part being picked. */
  step: number;
  /** The colors so far: the parts already set this time, the others as they were. */
  colors: PlayerColors;
  picker: ColorPicker;
  /** The bar it's on (players can move to another bar as others leave: the wheel moves along). */
  bar: number;
}

/**
 * The room players are in after creating or joining one from the Lobby, run with gamepads: each
 * of our local players presses A on their pad to toggle their ready; B on Gamepad 1 leaves the room,
 * B on Gamepad 2..4 just that player (our players' bars have a second row explaining both).
 * The room's creator picks the
 * game with left / right on their first pad and opens the settings with its Start (or the gear);
 * when the creator leaves, the room closes for everyone.
 */
export class GameSelectionRoom extends Scene {
  room: Room;
  statusText: GameObjects.Text;
  gameTitle: GameObjects.Text;
  gameDescription: GameObjects.Text;
  gameCounter: GameObjects.Text;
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
  /** Our slots whose player we asked the server to remove (sent once, until it's gone from the state). */
  removingSlots = new Set<number>();
  /** Our players picking a color now, by local slot. */
  pickers = new Map<number, Picking>();
  /** Colors we set and the state doesn't show yet, by local slot (shown meanwhile, so they don't flicker back). */
  pendingColors = new Map<number, PlayerColors>();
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
    this.removingSlots.clear();
    this.pickers.clear();
    this.pendingColors.clear();

    const { width } = this.scale;
    const centerX = width / 2;

    const title = this.add.text(centerX, 90, 'Game Selection', titleStyle).setOrigin(0.5);
    this.createGearButton(width - GEAR_BUTTON_MARGIN - GEAR_BUTTON_SIZE / 2, GEAR_BUTTON_MARGIN + GEAR_BUTTON_SIZE / 2);

    // The game card is centered between the title and the player bars; the status in the gap above it
    const titleBottom = title.getBounds().bottom;
    const slotsTop = this.createSlots();
    const cardY = (titleBottom + slotsTop) / 2;
    this.createGameSelection(centerX, cardY);
    const statusY = (titleBottom + cardY - SELECTION_HEIGHT / 2) / 2;
    this.statusText = this.add.text(centerX, statusY, '', textStyle(26, '#d9776c')).setOrigin(0.5);

    this.input.gamepad?.on('down', (pad: Input.Gamepad.Gamepad, button: Input.Gamepad.Button) =>
      this.onPadButton(pad, button.index));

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
      this.closeAllPickers();
    });
    // Switching games (Ctrl+←/→) destroys the scene without a shutdown
    this.events.once('destroy', () => {
      this.removeRoomHandlers();
      this.closeSettings();
      this.closeAllPickers();
      leaveCurrentRoom();
    });

    this.render();
  }

  update() {
    this.removePadlessPlayers();
    this.updateLocalHints();
    // Input off: the controller setup screen is open (pad values are stale)
    if (this.leaving || !this.input.enabled) return;
    this.updatePickers();
    this.updateCreatorStick();
    this.updateLeaveGlyphs();
  }

  /**
   * A on the pad in one of our controller slots: that player's ready, or, if the slot has no player
   * in the room yet, it joins. B on Gamepad 1: we leave the room (all our players). B on Gamepad
   * 2..4: that player leaves the room again, or, if it's our last one, we leave the room. The
   * creator's first player's pad: left / right = game, Start = settings; while the settings are
   * open, that pad drives them (`SettingsPanel`) and only its Start does anything here. X: pick
   * that player's three colors in turn; while picking, A sets one (the last: done), nothing else does anything.
   */
  private onPadButton(pad: Input.Gamepad.Gamepad, index: number) {
    if (this.leaving) return;
    const pickingSlot = slotOfPad(this.input.gamepad, pad);
    if (this.pickers.has(pickingSlot)) {
      if (index === PAD_A) this.confirmPicker(pickingSlot);
      return;
    }
    if (this.settingsPanel && this.isCreatorPad(pad) && index !== PAD_START) return;
    if (index === PAD_X) {
      const slot = slotOfPad(this.input.gamepad, pad);
      if (slot >= 0) this.openPicker(slot);
      return;
    }
    if (index === PAD_A) {
      const slot = slotOfPad(this.input.gamepad, pad);
      if (slot < 0) return;
      if (this.ourSlots().includes(slot)) this.toggleReady(slot);
      else this.joinSlot(slot);
      return;
    }
    if (index === PAD_B) {
      const slot = slotOfPad(this.input.gamepad, pad);
      if (slot < 0 || this.settingsPanel) return;
      if (slot === 0) this.leaveRoom();
      else this.removeSlot(slot);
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
    this.room.send('addLocalPlayer', { slot, colors: loadPlayerColors(slot) ?? null });
  }

  /**
   * One of our players leaves the room (selection only; once per slot until it's gone from the
   * state). Our last player can't be removed (the server would ignore it): we leave the room instead.
   */
  private removeSlot(slot: number) {
    if (this.state?.phase !== 'selection' || this.dropped || this.removingSlots.has(slot)) return;
    const ours = this.ourSlots();
    if (!ours.includes(slot)) return;
    if (ours.length - this.removingSlots.size <= 1) {
      this.leaveRoom();
      return;
    }
    this.removingSlots.add(slot);
    this.room.send('removeLocalPlayer', { slot });
  }

  /** The creator's left stick changes the game too, once per push. */
  private updateCreatorStick() {
    const pad = this.creatorPad();
    const x = pad?.axes[0]?.value ?? 0;
    const direction = x > STICK_THRESHOLD ? 1 : x < -STICK_THRESHOLD ? -1 : 0;
    // (The open settings panel navigates with the stick, and so does a color wheel)
    const busy = !!this.settingsPanel || this.pickers.has(this.ourSlots()[0]);
    if (direction !== this.stickDirection && direction !== 0 && !busy) this.onCycleGame(direction);
    this.stickDirection = direction;
  }

  /** B lights up on each of our players' bars while held (the press itself: `onPadButton`). */
  private updateLeaveGlyphs() {
    for (const slot of this.slots) {
      if (slot.localSlot < 0) continue;
      const pad = padOfSlot(this.input.gamepad, slot.localSlot);
      setPadGlyphLit(slot.leaveGlyph, !this.settingsPanel && !!pad?.B);
      setPadGlyphLit(slot.colorsGlyph, !this.settingsPanel && !!pad?.X);
    }
  }

  /**
   * Per frame: each of our players whose controller slot has no pad (it disconnected, or was
   * vacated in the controller setup screen) leaves the room; A on a pad in that slot joins again.
   * Our last player always stays (with "No controller"): when every one of ours lost its pad, the
   * lowest slot's. Checked by slot, not by Phaser pad (which may not be there yet when the scene starts).
   */
  private removePadlessPlayers() {
    if (this.state?.phase !== 'selection' || this.dropped || this.leaving) return;
    const ours = this.ourSlots();
    for (const slot of this.removingSlots) {
      if (!ours.includes(slot)) this.removingSlots.delete(slot);
    }
    let staying = ours.length - this.removingSlots.size;
    // Highest slot first, so the lowest is the one kept
    for (const slot of [...ours].reverse()) {
      if (staying <= 1) return;
      if (padIndexOfSlot(slot) !== null || this.removingSlots.has(slot)) continue;
      this.removingSlots.add(slot);
      staying--;
      this.room.send('removeLocalPlayer', { slot });
    }
  }

  /**
   * Per frame, as pads come and go without a state patch. Our players' bars: the A / B hints, or
   * "No controller" while their slot has no pad. Empty bars: "Press A to join", one for each of our
   * slots with a pad that isn't in the room yet.
   */
  private updateLocalHints() {
    let joinHints = this.state?.phase === 'selection' ? this.joinableSlots().length : 0;
    const ourCount = this.ourSlots().length;
    for (const slot of this.slots) {
      const isMe = slot.localSlot >= 0;
      const missing = isMe && padIndexOfSlot(slot.localSlot) === null;
      const picking = isMe ? this.pickers.get(slot.localSlot) : undefined;
      slot.readyGlyph.setVisible(isMe && !missing);
      slot.readyHint.setVisible(isMe && !missing);
      for (const hint of [slot.leaveGlyph, slot.leaveHint, slot.colorsGlyph, slot.colorsHint]) {
        hint.setVisible(isMe && !missing && !picking);
      }
      slot.padMissing.setVisible(missing);
      this.layoutText(slot, picking, ourCount);
      if (!slot.empty) continue;
      const text = joinHints-- > 0 ? `Press ${PAD.A} to join` : 'Empty';
      if (slot.name.text !== text) slot.name.setText(text).setColor(text === 'Empty' ? '#6c777b' : '#e0c068');
    }
  }

  /**
   * A bar's text: the name (and the empty bar's text) and, on ours, the hint row: A Ready, B Leave
   * (Room), X Colors; while its color wheel is open, only A Set <part>, all of it moved right of the wheel.
   */
  private layoutText(slot: Slot, picking: Picking | undefined, ourCount: number) {
    // While the wheel is open the text moves right of it, so it stays readable
    const left = slot.textX + (picking ? PICKING_INDENT : 0);
    slot.name.setX(left);
    slot.padMissing.setX(left);
    slot.readyGlyph.setX(left + HINT_GLYPH_RADIUS);
    slot.readyHint.setX(left + 2 * HINT_GLYPH_RADIUS + HINT_LABEL_GAP);
    if (slot.localSlot < 0) return;
    // B leaves the whole room on Gamepad 1, or for our only player (`onPadButton`, `removeSlot`)
    const readyText = picking ? `Set ${PART_LABELS[COLOR_PARTS[picking.step]]}` : 'Ready';
    const leaveText = slot.localSlot === 0 || ourCount <= 1 ? 'Leave Room' : 'Leave';
    if (slot.readyHint.text !== readyText) slot.readyHint.setText(readyText);
    if (slot.leaveHint.text !== leaveText) slot.leaveHint.setText(leaveText);
    const y = slot.readyHint.y;
    let x = slot.readyHint.x + slot.readyHint.width + HINT_GAP + HINT_GLYPH_RADIUS;
    slot.leaveGlyph.setPosition(x, y);
    slot.leaveHint.setPosition(x + HINT_GLYPH_RADIUS + HINT_LABEL_GAP, y);
    x = slot.leaveHint.x + slot.leaveHint.width + HINT_GAP + HINT_GLYPH_RADIUS;
    slot.colorsGlyph.setPosition(x, y);
    slot.colorsHint.setPosition(x + HINT_GLYPH_RADIUS + HINT_LABEL_GAP, y);
  }

  /** The bar showing one of our local slots' player (-1 = none). */
  private barOfSlot(localSlot: number) {
    return this.slots.findIndex(slot => slot.localSlot === localSlot);
  }

  /** The left stick of the pad in one of our controller slots (0, 0 without one). */
  private stickOfSlot(localSlot: number) {
    const pad = padOfSlot(this.input.gamepad, localSlot);
    return { x: pad?.axes[0]?.value ?? 0, y: pad?.axes[1]?.value ?? 0 };
  }

  /**
   * X: one of our players picks its colors on a wheel around its color square, all three in turn
   * (border → main → accent), each starting on its current color. Selection only.
   */
  private openPicker(localSlot: number) {
    if (this.state?.phase !== 'selection' || this.dropped || this.pickers.has(localSlot)) return;
    const bar = this.barOfSlot(localSlot);
    const player = this.state.players.get(localPlayerId(this.room.sessionId, localSlot));
    if (bar < 0 || !player) return;
    const colors = this.pendingColors.get(localSlot) ?? colorsOf(player);
    const square = this.slots[bar].colorSquare;
    const picker = new ColorPicker(this, square.x, square.y);
    const stick = this.stickOfSlot(localSlot);
    picker.start(colors[COLOR_PARTS[0]], stick.x, stick.y);
    this.pickers.set(localSlot, { step: 0, colors, bar, picker });
    this.updateLocalHints();
  }

  /**
   * A while picking: that part's color is set and the next one opens on its current color; after
   * the last, all three are the player's (sent, and remembered for the slot).
   */
  private confirmPicker(localSlot: number) {
    const picking = this.pickers.get(localSlot);
    if (!picking) return;
    picking.colors = { ...picking.colors, [COLOR_PARTS[picking.step]]: picking.picker.color };
    if (++picking.step < COLOR_PARTS.length) {
      const stick = this.stickOfSlot(localSlot);
      picking.picker.start(picking.colors[COLOR_PARTS[picking.step]], stick.x, stick.y);
      this.updateLocalHints();
      return;
    }
    const player = this.state?.players.get(localPlayerId(this.room.sessionId, localSlot));
    if (player && !this.dropped && this.state.phase === 'selection') {
      this.room.send('setPlayerColors', { slot: localSlot, colors: picking.colors });
      this.pendingColors.set(localSlot, picking.colors);
      savePlayerColors(localSlot, picking.colors);
    }
    this.closePicker(localSlot);
  }

  private closePicker(localSlot: number) {
    this.pickers.get(localSlot)?.picker.destroy();
    this.pickers.delete(localSlot);
    this.render();
  }

  private closeAllPickers() {
    for (const { picker } of this.pickers.values()) picker.destroy();
    this.pickers.clear();
  }

  /**
   * Per frame: each open wheel follows its slot's left stick (its absolute position) and previews the
   * color on the square; it closes once the slot has no pad.
   */
  private updatePickers() {
    for (const [localSlot, picking] of this.pickers) {
      const pad = padOfSlot(this.input.gamepad, localSlot);
      if (!pad) {
        this.closePicker(localSlot);
        continue;
      }
      const color = picking.picker.update(pad.axes[0]?.value ?? 0, pad.axes[1]?.value ?? 0);
      this.drawColors(this.slots[picking.bar], { ...picking.colors, [COLOR_PARTS[picking.step]]: color });
    }
  }

  private drawColors(slot: Slot, colors: PlayerColors) {
    slot.colorSquare.setFillStyle(colors.main).setStrokeStyle(COLOR_SQUARE_BORDER, colors.border);
    slot.colorDot.setFillStyle(colors.accent);
  }

  /** The selected game's card: title, description, and where it is in `MINI_GAMES`. */
  private createGameSelection(centerX: number, centerY: number) {
    this.add.rectangle(centerX, centerY, SELECTION_WIDTH, SELECTION_HEIGHT, COLOR_PANEL)
      .setStrokeStyle(3, 0x000000);
    this.gameTitle = this.add.text(centerX, centerY - 40, '', textStyle(48)).setOrigin(0.5);
    this.gameDescription = this.add.text(centerX, centerY + 25, '', textStyle(28, '#9fb3bb')).setOrigin(0.5);
    this.gameCounter = this.add.text(centerX, centerY + 70, '', textStyle(22, '#9fb3bb')).setOrigin(0.5);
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
    this.settingsPanel = new SettingsPanel(this,
      (game, settings) => { if (!this.dropped) this.room.send('setGameSettings', { game, settings }); },
      () => this.closeSettings(),
      pad => this.isCreatorPad(pad));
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

  /** `MAX_PLAYERS_PER_ROOM` bars, filled row by row in join order; returns the grid's top. */
  private createSlots(): number {
    const { width, height } = this.scale;
    const left = SCREEN_MARGIN;
    const slotWidth = (width - 2 * SCREEN_MARGIN - (SLOT_COLUMNS - 1) * SLOT_GAP_X) / SLOT_COLUMNS;
    const rows = Math.ceil(MAX_PLAYERS_PER_ROOM / SLOT_COLUMNS);
    const slotsTop = height - SCREEN_MARGIN - rows * SLOT_HEIGHT - (rows - 1) * SLOT_GAP_Y;

    for (let i = 0; i < MAX_PLAYERS_PER_ROOM; i++) {
      const column = i % SLOT_COLUMNS;
      const row = Math.floor(i / SLOT_COLUMNS);
      const x = left + column * (slotWidth + SLOT_GAP_X);
      const midY = slotsTop + row * (SLOT_HEIGHT + SLOT_GAP_Y) + SLOT_HEIGHT / 2;

      // (Rows' y: `render`, as a bar can switch between ours and someone else's)
      const squareX = x + SLOT_PADDING_X + COLOR_SQUARE_SIZE / 2;
      const hintX = x + SLOT_PADDING_X + COLOR_SQUARE_SIZE + COLOR_SQUARE_GAP;
      const hintStyle = textStyle(24, '#9fb3bb');
      this.slots.push({
        bg: this.add.rectangle(x, midY, slotWidth, SLOT_HEIGHT, COLOR_SLOT_EMPTY).setOrigin(0, 0.5),
        midY,
        textX: hintX,
        colorSquare: this.add.rectangle(squareX, midY, COLOR_SQUARE_SIZE, COLOR_SQUARE_SIZE).setVisible(false),
        colorDot: this.add.circle(squareX, midY, COLOR_DOT_RADIUS).setVisible(false),
        name: this.add.text(hintX, midY, '', textStyle(34)).setOrigin(0, 0.5),
        readyLabel: this.add.text(x + slotWidth - 75, midY, '', textStyle(26)).setOrigin(1, 0.5),
        readyDot: this.add.circle(x + slotWidth - 45, midY, 16, COLOR_NOT_READY).setStrokeStyle(3, 0x000000),
        readyGlyph: this.add.existing(createPadGlyph(this, hintX + HINT_GLYPH_RADIUS, midY, 'A', HINT_GLYPH_RADIUS)),
        readyHint: this.add.text(hintX + 2 * HINT_GLYPH_RADIUS + HINT_LABEL_GAP, midY, 'Ready', hintStyle)
          .setOrigin(0, 0.5),
        leaveGlyph: this.add.existing(createPadGlyph(this, hintX, midY, 'B', HINT_GLYPH_RADIUS)),
        leaveHint: this.add.text(hintX, midY, '', hintStyle).setOrigin(0, 0.5),
        colorsGlyph: this.add.existing(createPadGlyph(this, hintX, midY, 'X', HINT_GLYPH_RADIUS)),
        colorsHint: this.add.text(hintX, midY, 'Colors', hintStyle).setOrigin(0, 0.5),
        padMissing: this.add.text(hintX, midY, 'No controller', textStyle(24, '#d9776c'))
          .setOrigin(0, 0.5).setVisible(false),
        localSlot: -1,
        empty: true,
      });
    }
    return slotsTop;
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

      // Ours: name + state on top, the button hints below; everyone else's: one row
      const topY = isMe ? slot.midY - ROW_OFFSET : slot.midY;
      const hintY = slot.midY + ROW_OFFSET;
      slot.name.setY(topY);
      slot.readyLabel.setY(topY);
      slot.readyDot.setY(topY);
      slot.readyGlyph.setY(hintY);
      slot.readyHint.setY(hintY);
      slot.padMissing.setY(hintY);
      // (The rows' x: `layoutText`, from `updateLocalHints`)

      slot.colorSquare.setVisible(!!player);
      slot.colorDot.setVisible(!!player);
      if (player) {
        const colors = colorsOf(player);
        const pending = isMe ? this.pendingColors.get(player.slot) : undefined;
        const confirmed = pending && COLOR_PARTS.every(part => colors[part] === pending[part]);
        if (confirmed) this.pendingColors.delete(player.slot);
        this.drawColors(slot, pending && !confirmed ? pending : colors);
      }

      slot.bg.setFillStyle(player ? COLOR_PANEL : COLOR_SLOT_EMPTY);
      slot.bg.setStrokeStyle(3, isMe ? COLOR_OWN_SLOT : 0x000000);
      // (Empty bars' text: `updateLocalHints`)
      if (player) slot.name.setText(player.name).setColor('#ffffff');
      slot.readyLabel.setVisible(!!player).setText(player?.ready ? 'Ready' : 'Not ready')
        .setColor(player?.ready ? '#7fd39c' : '#9fb3bb');
      slot.readyDot.setVisible(!!player).setFillStyle(player?.ready ? COLOR_READY : COLOR_NOT_READY);
      setPadGlyphLit(slot.readyGlyph, !!player?.ready);
    });
    this.updatePickerBars();
    this.updateLocalHints();

    this.updateSettings();
  }

  /**
   * After a state patch: a picking player who left closes its wheel; one moved to another bar (a
   * player before it left) gets its wheel there.
   */
  private updatePickerBars() {
    for (const [localSlot, picking] of this.pickers) {
      const bar = this.barOfSlot(localSlot);
      if (bar < 0) {
        picking.picker.destroy();
        this.pickers.delete(localSlot);
      } else if (bar !== picking.bar) {
        const square = this.slots[bar].colorSquare;
        picking.picker.moveTo(square.x, square.y);
        picking.bar = bar;
      }
    }
    for (const localSlot of this.pendingColors.keys()) {
      if (this.barOfSlot(localSlot) < 0) this.pendingColors.delete(localSlot);
    }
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
    // (Picked colors couldn't be sent)
    if (dropped) this.closeAllPickers();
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

const colorsOf = (player: PlayerView): PlayerColors =>
  ({ border: player.borderColor, main: player.mainColor, accent: player.accentColor });
