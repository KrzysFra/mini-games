import type { GameObjects, Input, Scene } from 'phaser'
import { PICKABLE_CARS } from '@shared/games/cars/car-pick'
import { carModel, frontDesign, isCombination, type CarModel } from '@shared/games/cars/designs'
import { PAD_A, padOfSlot } from '@core/local-players'
import { DPAD, PAD } from '@core/pad-glyphs'
import { textStyle } from '@core/ui'
import { carPaint, drawCarDesign, paintColors, type PlayerPaintView } from './carShape'

/**
 * The car pick at the start of a car game (car-roquelike, car-arena-race; `shared/games/cars/car-pick.ts`):
 * a panel per local player whose car isn't picked yet, over the game (which waits at the start of
 * its first round). Left / right (D-pad or stick, once per push) go through `PICKABLE_CARS`, shown
 * as a preview in the player's colors, facing north (all cars at one scale, so their sizes compare),
 * and in the game too (`pickCar` with `done: false`: the player's car becomes it); A picks it
 * (`pickCar`). A picked player's panel says it's waiting for the others. Gone once the server ends
 * the pick (`carPicking`).
 *
 * Layout: one panel centered; two side by side, horizontally centered; three or four, each in its
 * controller slot's quarter of the screen (slot 1 top left .. slot 4 bottom right). Panels are a
 * little smaller than a quarter; `narrow` ones (car-roquelike) leave the middle of the screen
 * free, where the road is, so a single one sits where the first of two would.
 */

export interface CarPickOptions {
  /** Narrower panels, leaving a gap in the middle of the screen (car-roquelike's road). */
  narrow?: boolean
}

/** What the overlay reads from the room state. */
export interface CarPickStateView {
  carPicking: boolean
  players: ReadonlyMap<string, { name: string } & PlayerPaintView>
  cars: ReadonlyMap<string, { seat: number, model: string, picked: boolean }>
}

const SCREEN_WIDTH = 1920
const SCREEN_HEIGHT = 1080
const PANEL_WIDTH = 880
const NARROW_PANEL_WIDTH = 600
const PANEL_HEIGHT = 480
/** The preview's room in a panel (the car faces north): the longest / widest car fills it. */
const PREVIEW_MARGIN_X = 130
const PREVIEW_LENGTH = 250
const PREVIEW_Y = -45
/** Stick deflection that counts as left / right. */
const STICK_THRESHOLD = 0.5
/** Standard-mapping D-pad left / right. */
const PAD_LEFT = 14
const PAD_RIGHT = 15
const COLOR_PANEL = 0x3d464a
const COLOR_READY = 0x3ddc6a
/** Each slot's last pick, remembered for the next game (failure-safe). */
const STORAGE_KEY = 'carPick.slot'

const loadPick = (slot: number): number => {
  try {
    const index = PICKABLE_CARS.indexOf(localStorage.getItem(STORAGE_KEY + slot) ?? '')
    return Math.max(0, index)
  } catch {
    return 0
  }
}

const savePick = (slot: number, car: string) => {
  try {
    localStorage.setItem(STORAGE_KEY + slot, car)
  } catch {
    // (no storage: nothing remembered)
  }
}

/**
 * A model's extent along its length (`min`..`max`, in its car's rectangle's coordinates, +x = ahead),
 * its width, and where a combination's trailer's rectangle is centered (its kingpin on the hitch,
 * straight behind).
 */
function modelExtent(model: CarModel): { min: number, max: number, width: number, trailerX: number } {
  const car = frontDesign(model)
  if (!isCombination(model)) return { min: -car.length / 2, max: car.length / 2, width: car.width, trailerX: 0 }
  const { trailer } = model
  const trailerX = car.hitch.x - trailer.kingpin.x
  return {
    min: Math.min(-car.length / 2, trailerX - trailer.length / 2),
    max: Math.max(car.length / 2, trailerX + trailer.length / 2),
    width: Math.max(car.width, trailer.width),
    trailerX,
  }
}

/** A pad's left / right (D-pad or stick): -1, 0 or 1. */
const padDirection = (pad: Input.Gamepad.Gamepad | undefined): number => {
  if (!pad) return 0
  const x = pad.axes[0]?.value ?? 0
  const right = !!pad.buttons[PAD_RIGHT]?.pressed || x > STICK_THRESHOLD
  const left = !!pad.buttons[PAD_LEFT]?.pressed || x < -STICK_THRESHOLD
  return right && !left ? 1 : left && !right ? -1 : 0
}

/** Panel centers for these controller slots (sorted), in screen pixels. */
export function pickPanelCenters(slots: readonly number[], narrow: boolean): { x: number, y: number }[] {
  const width = narrow ? NARROW_PANEL_WIDTH : PANEL_WIDTH
  // (Narrow: clear of the road, where the first of two would be)
  if (slots.length === 1 && !narrow) return [{ x: SCREEN_WIDTH / 2, y: SCREEN_HEIGHT / 2 }]
  const columnX = (column: number) => (column === 0 ? SCREEN_WIDTH / 4 : SCREEN_WIDTH * 3 / 4)
  if (slots.length <= 2) {
    // Side by side; narrow ones as far apart as quarters, else just a gap apart
    const offset = narrow ? SCREEN_WIDTH / 4 : width / 2 + 20
    return [{ x: SCREEN_WIDTH / 2 - offset, y: SCREEN_HEIGHT / 2 }, { x: SCREEN_WIDTH / 2 + offset, y: SCREEN_HEIGHT / 2 }].slice(0, slots.length)
  }
  return slots.map(slot => ({ x: columnX(slot % 2), y: slot < 2 ? SCREEN_HEIGHT / 4 : SCREEN_HEIGHT * 3 / 4 }))
}

/** One local player's panel. */
interface PickPanel {
  slot: number
  playerId: string
  container: GameObjects.Container
  frame: GameObjects.Graphics
  /** The preview (turned to face north): the car, and over it a combination's trailer. */
  preview: GameObjects.Container
  previewCar: GameObjects.Graphics
  previewTrailer: GameObjects.Graphics
  name: GameObjects.Text
  carName: GameObjects.Text
  index: GameObjects.Text
  arrows: GameObjects.Text[]
  hint: GameObjects.Text
  /** The car shown (index into `PICKABLE_CARS`). */
  choice: number
  /** Sent our pick (the server's `picked` follows). */
  sent: boolean
  /** The car last sent as our choice (shown in the game), "" = none yet. */
  shown: string
  /** The paint and choice the preview was last drawn with. */
  drawnKey: string
  /** Last frame's stick / D-pad direction (changes once per push) and A (picks on the press). */
  direction: number
  aHeld: boolean
}

export class CarPickOverlay {
  private panels = new Map<number, PickPanel>()
  /** The panels' layout key (their slots): rebuilt when it changes. */
  private layoutKey = ''
  private width: number
  /**
   * One scale for every car, so their sizes compare; a combination longer than the preview's room
   * is shrunk to fit it.
   */
  private previewScale: number

  constructor(
    private scene: Scene,
    private layer: GameObjects.Layer,
    /** Sends a choice (`done`: the pick); false if it couldn't (the connection is down): it's sent again. */
    private send: (slot: number, car: string, done: boolean) => boolean,
    private options: CarPickOptions = {},
  ) {
    this.width = options.narrow ? NARROW_PANEL_WIDTH : PANEL_WIDTH
    const extents = PICKABLE_CARS.map(name => carModel(name)).filter(model => !isCombination(model)).map(modelExtent)
    const longest = Math.max(...extents.map(e => e.max - e.min))
    const widest = Math.max(...extents.map(e => e.width))
    this.previewScale = Math.min(PREVIEW_LENGTH / longest, (this.width - 2 * PREVIEW_MARGIN_X) / widest)
  }

  /**
   * Per frame: a panel for each of our players (`localIdBySlot`) while the pick is on, reading its
   * slot's pad (`muted`: the pad navigating the in-game menu; `inputEnabled` false: the controller
   * setup screen is open).
   */
  update(state: CarPickStateView | undefined, localIdBySlot: ReadonlyMap<number, string>,
    gamepad: Input.Gamepad.GamepadPlugin | undefined, muted: Input.Gamepad.Gamepad | undefined, inputEnabled: boolean) {
    const slots = state?.carPicking
      ? [...localIdBySlot.entries()].filter(([, id]) => state.cars.has(id)).map(([slot]) => slot).sort((a, b) => a - b)
      : []
    const key = slots.map(slot => `${slot}:${localIdBySlot.get(slot)}`).join()
    if (key !== this.layoutKey) this.rebuild(slots, localIdBySlot, gamepad)
    if (!state?.carPicking) return

    for (const panel of this.panels.values()) {
      const car = state.cars.get(panel.playerId)
      const player = state.players.get(panel.playerId)
      if (!car) continue
      const name = player?.name ?? ''
      if (panel.name.text !== name) panel.name.setText(name)
      const picked = car.picked || panel.sent
      const pad = padOfSlot(gamepad, panel.slot)
      const live = inputEnabled && !!pad && pad !== muted
      if (!picked && live) this.readPad(panel, pad)
      else this.syncPad(panel, pad)
      // The car shown is the player's car in the game too
      const shown = PICKABLE_CARS[panel.choice]
      if (!car.picked && !panel.sent && panel.shown !== shown && this.send(panel.slot, shown, false)) panel.shown = shown
      this.draw(panel, player, car.seat, picked)
    }
  }

  private readPad(panel: PickPanel, pad: Input.Gamepad.Gamepad) {
    const direction = padDirection(pad)
    if (direction !== 0 && direction !== panel.direction) {
      panel.choice = (panel.choice + direction + PICKABLE_CARS.length) % PICKABLE_CARS.length
    }
    panel.direction = direction

    const a = !!pad.buttons[PAD_A]?.pressed
    if (a && !panel.aHeld) {
      const car = PICKABLE_CARS[panel.choice]
      savePick(panel.slot, car)
      panel.sent = this.send(panel.slot, car, true)
    }
    panel.aHeld = a
  }

  /** While its pad isn't read: follow its buttons, so nothing held fires once it's read again. */
  private syncPad(panel: PickPanel, pad: Input.Gamepad.Gamepad | undefined) {
    panel.aHeld = !!pad?.buttons[PAD_A]?.pressed
    panel.direction = padDirection(pad)
  }

  private draw(panel: PickPanel, player: PlayerPaintView | undefined, seat: number, picked: boolean) {
    const car = PICKABLE_CARS[panel.choice]
    const paint = carPaint(player, seat)
    const colors = paintColors(paint)
    const drawnKey = `${car}|${colors.border}|${colors.main}|${colors.accent}|${picked}`
    if (drawnKey === panel.drawnKey) return
    panel.drawnKey = drawnKey

    // The whole model centered (on its rectangles, not the center of mass), facing north
    const model = carModel(car)
    const extent = modelExtent(model)
    const center = (extent.min + extent.max) / 2
    drawCarDesign(panel.previewCar, frontDesign(model), colors, { x: -center, y: 0 })
    if (isCombination(model)) drawCarDesign(panel.previewTrailer, model.trailer, colors, { x: extent.trailerX - center, y: 0 })
    else panel.previewTrailer.clear()
    const fit = Math.min(PREVIEW_LENGTH / (extent.max - extent.min), (this.width - 2 * PREVIEW_MARGIN_X) / extent.width)
    panel.preview.setScale(Math.min(this.previewScale, fit))

    const half = this.width / 2
    const halfHeight = PANEL_HEIGHT / 2
    panel.frame.clear()
      .fillStyle(COLOR_PANEL, 0.92).fillRoundedRect(-half, -halfHeight, this.width, PANEL_HEIGHT, 18)
      .lineStyle(5, picked ? COLOR_READY : 0x000000, 1).strokeRoundedRect(-half, -halfHeight, this.width, PANEL_HEIGHT, 18)
      .fillStyle(colors.main, 1).fillRoundedRect(-half + 24, -halfHeight + 30, 28, 28, 6)
      .lineStyle(4, colors.border, 1).strokeRoundedRect(-half + 24, -halfHeight + 30, 28, 28, 6)

    panel.carName.setText(car.charAt(0).toUpperCase() + car.slice(1).replace(/-/g, ' '))
    panel.index.setText(`${panel.choice + 1} / ${PICKABLE_CARS.length}`)
    for (const arrow of panel.arrows) arrow.setVisible(!picked)
    panel.hint.setText(picked ? 'Ready! Waiting for the others…' : `${DPAD.left} ${DPAD.right} Change car    ${PAD.A} Select`)
      .setColor(picked ? '#3ddc6a' : '#e8e8e8')
  }

  private rebuild(slots: number[], localIdBySlot: ReadonlyMap<number, string>, gamepad: Input.Gamepad.GamepadPlugin | undefined) {
    const old = this.panels
    this.panels = new Map()
    this.layoutKey = slots.map(slot => `${slot}:${localIdBySlot.get(slot)}`).join()
    const centers = pickPanelCenters(slots, !!this.options.narrow)
    slots.forEach((slot, i) => {
      const playerId = localIdBySlot.get(slot)
      const kept = old.get(slot)
      // (A panel that stays keeps its choice; the others start on the slot's last pick)
      const choice = kept && kept.playerId === playerId ? kept.choice : loadPick(slot)
      const sent = kept && kept.playerId === playerId ? kept.sent : false
      const panel = this.createPanel(slot, playerId, centers[i], choice, sent, gamepad)
      this.panels.set(slot, panel)
    })
    for (const panel of old.values()) panel.container.destroy()
  }

  private createPanel(slot: number, playerId: string, center: { x: number, y: number }, choice: number, sent: boolean,
    gamepad: Input.Gamepad.GamepadPlugin | undefined): PickPanel {
    const { scene } = this
    const half = this.width / 2
    const halfHeight = PANEL_HEIGHT / 2
    const frame = scene.add.graphics()
    const name = scene.add.text(-half + 66, -halfHeight + 44, '', textStyle(32, '#ffffff')).setOrigin(0, 0.5)
    const previewCar = scene.add.graphics()
    const previewTrailer = scene.add.graphics()
    const preview = scene.add.container(0, PREVIEW_Y, [previewCar, previewTrailer]).setRotation(-Math.PI / 2)
    const arrowStyle = { ...textStyle(64, '#e8e8e8') }
    const arrows = [
      scene.add.text(-half + 56, PREVIEW_Y, DPAD.left, arrowStyle).setOrigin(0.5),
      scene.add.text(half - 56, PREVIEW_Y, DPAD.right, arrowStyle).setOrigin(0.5),
    ]
    const carName = scene.add.text(0, halfHeight - 124, '', textStyle(44, '#ffffff')).setOrigin(0.5)
    const index = scene.add.text(0, halfHeight - 84, '', textStyle(22, '#9fb3bb')).setOrigin(0.5)
    const hint = scene.add.text(0, halfHeight - 40, '', textStyle(28, '#e8e8e8')).setOrigin(0.5)
    const container = scene.add.container(center.x, center.y, [frame, name, preview, ...arrows, carName, index, hint])
    this.layer.add(container)

    const pad = padOfSlot(gamepad, slot)
    const panel: PickPanel = {
      slot, playerId, container, frame, preview, previewCar, previewTrailer, name, carName, index, arrows, hint, choice, sent, shown: '',
      drawnKey: '', direction: 0, aHeld: false,
    }
    // Whatever is held as the panel appears (the A that readied up) needs letting go first
    this.syncPad(panel, pad)
    return panel
  }

  destroy() {
    for (const panel of this.panels.values()) panel.container.destroy()
    this.panels.clear()
    this.layoutKey = ''
  }
}
