import { Core, GameObjects, Input, Math as PMath, Scene, type Game } from 'phaser'
import { PAD_A, PAD_BACK, PAD_L1, PAD_R1, PAD_START, PAD_X, PAD_Y, padIndexOfSlot, vacateSlot } from '@core/local-players'
import { PAD } from '@core/pad-glyphs'
import { textStyle } from '@core/ui'

/**
 * Controller setup help: opened from any screen with Y on any gamepad, over whatever is running.
 * The screen is split in quarters, one per controller slot (Gamepad 1..4, `core/local-players.ts`),
 * each a controller graphic whose shapes light up with the inputs of the pad in that slot. Only
 * the pads are shown here, not who plays with them. Holding A + X + L1 + R1 on a pad disconnects
 * it: it vacates its slot (`vacateSlot`), staying connected but slotless until it is released and
 * pressed again. Everyone holds Start + Select (Back) to leave (no keyboard; with no pad in a slot,
 * A on any pad takes one first).
 *
 * The scenes underneath keep running (rooms, simulations) but get no input while it is open, and
 * the HTML over the game (name input, settings panel) is hidden.
 */
export const CONTROLLER_BUTTON_INDICATOR = 'ControllerButtonIndicator'

const PAD_COUNT = 4
/** Set on the game's DOM container while open; `style.css` hides everything in it (gamepad box included). */
const DOM_OPEN_CLASS = 'controller-setup-open'
/** A button / trigger counts as an input from this value on. */
const BUTTON_THRESHOLD = 0.1
/** A stick counts as tilted from this deflection on. */
const STICK_THRESHOLD = 0.15

const COLOR_BODY = 0x262b2d
const COLOR_SHAPE = 0x3a4144
const COLOR_LINE = 0xc8c8c8
const COLOR_LIT = 0x3ccf5a
const COLOR_DIVIDER = 0x262b2d

// The graphic, in the mockup's coordinates (mockups/image1.png), centered and scaled when drawn
const MOCK_CENTER_X = 321
const MOCK_CENTER_Y = 195
const SCALE = 1.05
const BODY = { left: 14, top: 22, right: 628, bottom: 368, radius: 45 }
/** Shoulder buttons and triggers: standard-mapping button index → square center. */
const SHOULDERS: [number, number, number][] = [[4, 100, 73], [6, 71, 131], [5, 546, 73], [7, 575, 131]]
const SHOULDER_SIZE = 42
/** Select (Back) and Start. */
const MENU_BUTTONS: [number, number, number][] = [[PAD_BACK, 272, 99], [PAD_START, 373, 99]]
const MENU_WIDTH = 42
const MENU_HEIGHT = 20
/** Sticks: center, axes (x, y) and the stick's button. */
const STICKS = [
  { x: 178, y: 138, axisX: 0, axisY: 1, button: 10 },
  { x: 466, y: 138, axisX: 2, axisY: 3, button: 11 },
]
const STICK_RADIUS = 58
const STICK_KNOB_RADIUS = 21
/** Face buttons: A, B, X, Y. */
const FACE_BUTTONS: [number, number, number][] = [[0, 416, 317], [1, 459, 272], [2, 373, 272], [PAD_Y, 416, 231]]
const FACE_RADIUS = 21
/** D-pad: center, and its up arm (offsets) that the other arms are rotations of. */
const DPAD = { x: 230, y: 275 }
const DPAD_ARM: [number, number][] = [[-15, -65], [15, -65], [15, -15], [0, 0], [-15, -15]]
/** Button index per arm, in 90° clockwise steps from up: up, right, down, left. */
const DPAD_BUTTONS = [12, 15, 13, 14]

interface Quarter {
  /** Center of the controller graphic. */
  x: number
  y: number
  overlay: GameObjects.Text
}

const pressed = (pad: Gamepad, index: number) => (pad.buttons[index]?.value ?? 0) > BUTTON_THRESHOLD

/** Held together, these vacate the pad's slot. */
const DISCONNECT_BUTTONS = [PAD_A, PAD_X, PAD_L1, PAD_R1]
const wantsDisconnect = (pad: Gamepad) => DISCONNECT_BUTTONS.every(index => !!pad.buttons[index]?.pressed)

/** Holding Start + Select: this player is ready to leave. */
const readyToLeave = (pad: Gamepad) => !!pad.buttons[PAD_START]?.pressed && !!pad.buttons[PAD_BACK]?.pressed

/** The pad in each controller slot 1..`PAD_COUNT` (null where the slot is free). */
const readPads = (): (Gamepad | null)[] => {
  const pads = navigator.getGamepads?.() ?? []
  return Array.from({ length: PAD_COUNT }, (_, slot) => {
    const pad = pads[padIndexOfSlot(slot) ?? -1]
    return pad?.connected ? pad : null
  })
}

export class ControllerButtonIndicator extends Scene {
  private graphics: GameObjects.Graphics
  private quarters: Quarter[] = []
  /** Other scenes' input we switched off (switched back on when leaving). */
  private silenced = new Set<Scene>()
  private closing = false

  constructor() {
    super(CONTROLLER_BUTTON_INDICATOR)
  }

  create() {
    const { width, height } = this.scale
    const halfW = width / 2
    const halfH = height / 2
    this.silenced = new Set()
    this.closing = false
    this.cameras.main.setBackgroundColor('#30373a')

    // Quarter dividers
    this.add.rectangle(halfW, halfH, 4, height, COLOR_DIVIDER)
    this.add.rectangle(halfW, halfH, width, 4, COLOR_DIVIDER)

    this.graphics = this.add.graphics()
    this.quarters = Array.from({ length: PAD_COUNT }, (_, i) => {
      const left = (i % 2) * halfW
      const top = Math.floor(i / 2) * halfH
      const x = left + halfW / 2
      const y = top + 285
      this.add.text(x, top + 50, `Gamepad ${i + 1}`, textStyle(40)).setOrigin(0.5)
      const overlay = this.add.text(x, y, '', { ...textStyle(52), fontStyle: 'bold' }).setOrigin(0.5)
      return { x, y, overlay }
    })
    this.add.text(halfW, height - 76, `Disconnect: ${PAD.A}, ${PAD.X}, L1, R1 (hold together)`,
      textStyle(30, '#9fb3bb')).setOrigin(0.5)
    this.add.text(halfW, height - 32, 'To leave this screen, all players need to press Start and Select',
      textStyle(30, '#9fb3bb')).setOrigin(0.5)


    // HTML over the game would show through; a focused text input would still take keys
    this.game.domContainer?.classList.add(DOM_OPEN_CLASS)
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur()

    // Switching games (Ctrl+←/→) destroys the game, which doesn't emit `shutdown`
    const onEnd = () => {
      this.events.off('shutdown', onEnd)
      this.events.off('destroy', onEnd)
      this.restore()
    }
    this.events.once('shutdown', onEnd)
    this.events.once('destroy', onEnd)
    this.silenceOthers()
  }

  update() {
    if (this.closing) return
    // Scenes started or added underneath while we're open: keep them quiet and below us
    this.silenceOthers()
    const scenes = this.game.scene.scenes
    if (scenes[scenes.length - 1] !== this) this.scene.bringToTop()

    let pads = readPads()
    // A + X + L1 + R1: that pad gives up its slot (shown as free from now on)
    pads.forEach((pad, slot) => { if (pad && wantsDisconnect(pad)) vacateSlot(slot) })
    pads = readPads()
    this.graphics.clear()
    this.quarters.forEach((quarter, i) => this.drawPad(quarter, pads[i]))

    const connected = pads.filter(pad => pad)
    if (connected.length > 0 && connected.every(readyToLeave)) this.close()
  }

  private close() {
    if (this.closing) return
    this.closing = true
    this.scene.stop()
  }

  /** Switch off pointer, keyboard and gamepad input of every other running scene. */
  private silenceOthers() {
    for (const scene of this.game.scene.getScenes(true)) {
      if (scene === this || !scene.input) continue
      if (scene.input.enabled || scene.input.keyboard?.enabled) {
        scene.input.enabled = false
        if (scene.input.keyboard) scene.input.keyboard.enabled = false
        this.silenced.add(scene)
      }
    }
  }

  /** Give the other scenes their input back, without replaying what was pressed here as new presses. */
  private restore() {
    this.game.domContainer?.classList.remove(DOM_OPEN_CLASS)
    const live = navigator.getGamepads?.() ?? []
    for (const scene of this.silenced) {
      if (!scene.input) continue
      syncPadButtons(scene.input.gamepad, live)
      scene.input.keyboard?.resetKeys()
      if (scene.input.keyboard) scene.input.keyboard.enabled = true
      scene.input.enabled = true
    }
    this.silenced.clear()
  }

  private drawPad({ x, y, overlay }: Quarter, pad: Gamepad | null) {
    const g = this.graphics
    const px = (mx: number) => x + (mx - MOCK_CENTER_X) * SCALE
    const py = (my: number) => y + (my - MOCK_CENTER_Y) * SCALE
    const s = (size: number) => size * SCALE
    const lit = (index: number) => !!pad && pressed(pad, index)

    const bodyX = px(BODY.left)
    const bodyY = py(BODY.top)
    const bodyW = s(BODY.right - BODY.left)
    const bodyH = s(BODY.bottom - BODY.top)
    g.fillStyle(COLOR_BODY).fillRoundedRect(bodyX, bodyY, bodyW, bodyH, s(BODY.radius))
    g.lineStyle(2, COLOR_LINE).strokeRoundedRect(bodyX, bodyY, bodyW, bodyH, s(BODY.radius))

    const rect = (index: number, cx: number, cy: number, w: number, h: number, radius: number) => {
      const rx = px(cx) - s(w) / 2
      const ry = py(cy) - s(h) / 2
      g.fillStyle(lit(index) ? COLOR_LIT : COLOR_SHAPE).fillRoundedRect(rx, ry, s(w), s(h), s(radius))
      g.lineStyle(2, COLOR_LINE).strokeRoundedRect(rx, ry, s(w), s(h), s(radius))
    }
    for (const [index, cx, cy] of SHOULDERS) rect(index, cx, cy, SHOULDER_SIZE, SHOULDER_SIZE, 7)
    for (const [index, cx, cy] of MENU_BUTTONS) rect(index, cx, cy, MENU_WIDTH, MENU_HEIGHT, 4)

    for (const stick of STICKS) {
      const sx = pad?.axes[stick.axisX] ?? 0
      const sy = pad?.axes[stick.axisY] ?? 0
      const tilted = Math.hypot(sx, sy) > STICK_THRESHOLD
      g.fillStyle(COLOR_SHAPE).fillCircle(px(stick.x), py(stick.y), s(STICK_RADIUS))
      g.lineStyle(tilted ? 4 : 2, tilted ? COLOR_LIT : COLOR_LINE)
        .strokeCircle(px(stick.x), py(stick.y), s(STICK_RADIUS))
      // The knob moves with the tilt, staying inside the ring
      const travel = s(STICK_RADIUS - STICK_KNOB_RADIUS)
      const length = Math.max(1, Math.hypot(sx, sy))
      const kx = px(stick.x) + (sx / length) * travel
      const ky = py(stick.y) + (sy / length) * travel
      g.fillStyle(lit(stick.button) ? COLOR_LIT : COLOR_SHAPE).fillCircle(kx, ky, s(STICK_KNOB_RADIUS))
      g.lineStyle(2, COLOR_LINE).strokeCircle(kx, ky, s(STICK_KNOB_RADIUS))
    }

    for (const [index, cx, cy] of FACE_BUTTONS) {
      g.fillStyle(lit(index) ? COLOR_LIT : COLOR_SHAPE).fillCircle(px(cx), py(cy), s(FACE_RADIUS))
      g.lineStyle(2, COLOR_LINE).strokeCircle(px(cx), py(cy), s(FACE_RADIUS))
    }

    DPAD_BUTTONS.forEach((index, turns) => {
      const points = DPAD_ARM.map(([ax, ay]) => {
        let rx = ax
        let ry = ay
        // Rotate 90° clockwise per turn (screen coordinates, +y down)
        for (let t = 0; t < turns; t++) [rx, ry] = [-ry, rx]
        return new PMath.Vector2(px(DPAD.x + rx), py(DPAD.y + ry))
      })
      g.fillStyle(lit(index) ? COLOR_LIT : COLOR_SHAPE).fillPoints(points, true)
      g.lineStyle(2, COLOR_LINE).strokePoints(points, true)
    })

    const message = !pad ? `Press ${PAD.A} to connect` : readyToLeave(pad) ? 'ready to leave' : ''
    if (message) {
      g.fillStyle(0x000000, 0.7).fillRoundedRect(bodyX, bodyY, bodyW, bodyH, s(BODY.radius))
    }
    if (overlay.text !== message) {
      overlay.setText(message).setColor(pad ? '#3ccf5a' : '#ffffff')
    }
  }
}

/**
 * Bring a scene's gamepad buttons up to date without events, so buttons pressed while its input
 * was off (Start + Select to leave) don't fire as new presses when it comes back on.
 */
const syncPadButtons = (plugin: Input.Gamepad.GamepadPlugin | undefined, live: (Gamepad | null)[]) => {
  for (const pad of plugin?.gamepads ?? []) {
    const livePad = pad && live[pad.index]
    if (!livePad) continue
    for (const button of pad.buttons) {
      const value = livePad.buttons[button.index]?.value ?? 0
      button.value = value
      button.pressed = value >= button.threshold
    }
  }
}

/** Each says whether a pad's Y (by pad index) is in use elsewhere right now (e.g. a number field's +1). */
const yClaims = new Set<(padIndex: number) => boolean>()

/**
 * While `claims(padIndex)` is true, Y on that pad doesn't open the controller setup screen.
 * Returns the release.
 */
export const claimPadY = (claims: (padIndex: number) => boolean) => {
  yClaims.add(claims)
  return () => { yClaims.delete(claims) }
}

/**
 * Add the scene to a game and open it whenever Y is pressed on any gamepad (and it isn't open, and
 * no `claimPadY` holds that pad's Y).
 * Gamepads are polled directly, as no particular scene's input is guaranteed to be running.
 */
export const installControllerButtonIndicator = (game: Game) => {
  game.events.once(Core.Events.READY, () => {
    game.scene.add(CONTROLLER_BUTTON_INDICATOR, ControllerButtonIndicator)
    const yWasDown: boolean[] = []
    const onStep = () => {
      const pads = navigator.getGamepads?.() ?? []
      let yPressed = false
      for (let i = 0; i < pads.length; i++) {
        const down = !!pads[i]?.connected && !!pads[i].buttons[PAD_Y]?.pressed
        if (down && !yWasDown[i] && ![...yClaims].some(claims => claims(i))) yPressed = true
        yWasDown[i] = down
      }
      if (yPressed && !game.scene.isActive(CONTROLLER_BUTTON_INDICATOR)) {
        game.scene.run(CONTROLLER_BUTTON_INDICATOR)
        game.scene.bringToTop(CONTROLLER_BUTTON_INDICATOR)
      }
    }
    game.events.on(Core.Events.STEP, onStep)
    game.events.once(Core.Events.DESTROY, () => game.events.off(Core.Events.STEP, onStep))
  })
}
