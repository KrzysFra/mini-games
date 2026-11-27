import type { Input } from 'phaser'
import { MAX_LOCAL_PLAYERS } from '@shared/local-players'

/**
 * This tab's controller slots (0-based, shown as Gamepad 1..`MAX_LOCAL_PLAYERS`): only gamepads
 * fill them, never the keyboard.
 *
 * - **Pads fill slots on A**: a connected pad without a slot takes the lowest free slot when A is
 *   pressed on it (no other button does); a pad that disconnects frees its slot (`reconcilePads`,
 *   every game step). E.g. pads in slots 1, 2, 3; 2 disconnects; the next pad to press A gets slot 2.
 * - **Vacating**: in the controller setup screen a pad can give up its slot (`vacateSlot`) while
 *   staying connected; it takes one again with its next A press (after letting go of A).
 * - **Players are slots**: a room player belongs to a slot ("Kris 1", "Kris 3"), not to a pad. The
 *   tab enters a room with the slot of the pad that pressed Create / Join (Gamepad 1: only it
 *   operates the Lobby); other slots join in the game selection room with A. Games read a player's
 *   input from its slot, whatever pad is in it, so a lost pad's player keeps playing once another
 *   pad fills the slot.
 */

/** Standard-mapping button indices (https://w3c.github.io/gamepad/#remapping). */
export const PAD_A = 0
export const PAD_B = 1
export const PAD_X = 2
export const PAD_Y = 3
export const PAD_L1 = 4
export const PAD_R1 = 5
export const PAD_BACK = 8
export const PAD_START = 9

/** Browser `Gamepad.index` of the pad in each slot, `null` = free. */
const padIndices: (number | null)[] = Array.from({ length: MAX_LOCAL_PLAYERS }, (): number | null => null)

/** Per browser index: A was down at the last check (a slot is taken as A goes down). */
const aWasDown: boolean[] = []

/**
 * Bring the slots in line with the connected pads (call once per game step, after the scenes'
 * update, so the A press that takes a slot does nothing else): slots whose pad is gone are freed,
 * then each slotless pad whose A just went down (in browser index order) takes the lowest free slot.
 */
export const reconcilePads = (live: readonly (Gamepad | null)[]) => {
  const connected = (index: number) => (live[index]?.connected ? live[index] : undefined)
  for (let slot = 0; slot < padIndices.length; slot++) {
    const index = padIndices[slot]
    if (index !== null && !connected(index)) padIndices[slot] = null
  }
  for (let index = 0; index < live.length; index++) {
    const aDown = !!connected(index)?.buttons[PAD_A]?.pressed
    const aPressed = aDown && !aWasDown[index]
    aWasDown[index] = aDown
    if (!aPressed || padIndices.includes(index)) continue
    const free = padIndices.indexOf(null)
    if (free >= 0) padIndices[free] = index // (every slot taken: ignored until one frees up)
  }
  aWasDown.length = live.length
}

/**
 * The pad in a slot gives it up (controller setup screen); it stays connected, without a slot,
 * until its next A press (A is part of the combo, so it has to be let go of first).
 */
export const vacateSlot = (slot: number) => {
  if (padIndices[slot] != null) padIndices[slot] = null
}

/** The slot a browser pad index is in, or -1 (not connected, no A pressed yet, vacated, or every slot taken). */
export const slotOfPadIndex = (index: number): number => padIndices.indexOf(index)

/** The browser pad index in a slot, or `null` (free). */
export const padIndexOfSlot = (slot: number): number | null => padIndices[slot] ?? null

/** The lowest slot with a pad, or 0 when none has one. */
export const firstFilledSlot = (): number => Math.max(0, padIndices.findIndex(index => index !== null))

/** The (connected) pad in a slot, or `undefined` while the slot is free. */
export const padOfSlot = (gamepad: Input.Gamepad.GamepadPlugin | undefined, slot: number): Input.Gamepad.Gamepad | undefined => {
  const index = padIndexOfSlot(slot)
  const pad = index !== null ? gamepad?.gamepads[index] : undefined
  return pad?.connected ? pad : undefined
}

/** The slot a pad is in, or -1. */
export const slotOfPad = (gamepad: Input.Gamepad.GamepadPlugin | undefined, pad: Input.Gamepad.Gamepad): number =>
  (gamepad && pad?.connected ? slotOfPadIndex(pad.index) : -1)
