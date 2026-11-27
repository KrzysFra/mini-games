import type { Input } from 'phaser'
import { INPUT_BUTTONS } from '@shared/constants'
import type { GameInputLike } from '@shared/games/car-roquelike/controls'
import { MAX_LOCAL_PLAYERS, setSlotInput, type LocalGameInput } from '@shared/local-players'
import { padOfSlot } from '@core/local-players'

/** Stick deflection ignored around the center (= brake); the rest is rescaled to 0..1. */
const STICK_DEADZONE = 0.15

/**
 * Stick position with a round deadzone: the direction is kept, the length rescaled so it starts
 * at 0 just outside the deadzone and reaches 1 at full deflection. Writes into `out`.
 */
const stickWithDeadzone = (x: number, y: number, out: { x: number, y: number }) => {
  const length = Math.hypot(x, y)
  const scaled = length < STICK_DEADZONE ? 0 : Math.min(1, (length - STICK_DEADZONE) / (1 - STICK_DEADZONE))
  out.x = scaled > 0 ? (x / length) * scaled : 0
  out.y = scaled > 0 ? (y / length) * scaled : 0
}

const stick = { x: 0, y: 0 }

/**
 * The direction one player wants to drive in, in screen space (= world space, the camera is
 * north-up): `pad`'s D-pad and left stick added up, at most length 1; no pad = no input. The
 * shared physics steers the car toward it (`resolveCarControls`); length 0 brakes. A = handbrake.
 */
export function readDriveInput(pad: Input.Gamepad.Gamepad | undefined, out: GameInputLike) {
  let x = 0
  let y = 0
  let handbrake = false

  // Browsers only report a pad after one of its buttons is pressed while the page has focus
  if (pad?.connected) {
    // Raw axes (Phaser's leftStick applies a square per-axis threshold); +y is down, like the screen
    stickWithDeadzone(pad.axes[0]?.value ?? 0, pad.axes[1]?.value ?? 0, stick)
    x = stick.x + (pad.right ? 1 : 0) - (pad.left ? 1 : 0)
    y = stick.y + (pad.down ? 1 : 0) - (pad.up ? 1 : 0)
    handbrake = pad.A
  }

  // Diagonals (stick + D-pad) would be longer than 1
  const length = Math.hypot(x, y)
  out.x = length > 1 ? x / length : x
  out.y = length > 1 ? y / length : y
  out.buttons = handbrake ? INPUT_BUTTONS.ACTION : 0
}

const slotScratch: GameInputLike = { x: 0, y: 0, buttons: 0 }

/**
 * Every controller slot's input into the connection's wire input: the pad in that slot, whichever
 * it is (none = idle). The server only reads the slots we have players in.
 */
export function readLocalInputs(gamepad: Input.Gamepad.GamepadPlugin | undefined, out: LocalGameInput) {
  for (let slot = 0; slot < MAX_LOCAL_PLAYERS; slot++) {
    readDriveInput(padOfSlot(gamepad, slot), slotScratch)
    setSlotInput(out, slot, slotScratch)
  }
}
