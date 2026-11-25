import type { Input } from 'phaser'
import { MAX_LOCAL_PLAYERS } from '@shared/local-players'

/**
 * This tab's local players: which gamepad (browser `Gamepad.index`) each slot plays with.
 * Slot 0 always exists and also has the keyboard (and mouse); it may have no pad. Set up in the
 * Lobby (A on a pad claims a slot, B / Back frees it) and joined with as `localPlayers`. Kept in
 * sessionStorage, so a reload resumes the room with the same pads. Storage can be unavailable or
 * throw; then it just isn't kept.
 */
const STORAGE_KEY = 'mini-games.localPads'

/** Standard-mapping button indices (https://w3c.github.io/gamepad/#remapping). */
export const PAD_A = 0
export const PAD_B = 1
export const PAD_BACK = 8
export const PAD_START = 9

type PadIndex = number | null

const load = (): PadIndex[] => {
  try {
    const parsed: unknown = JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? 'null')
    if (Array.isArray(parsed) && parsed.length >= 1 && parsed.length <= MAX_LOCAL_PLAYERS
      && parsed.every(i => i === null || (Number.isInteger(i) && i >= 0))) {
      return parsed as PadIndex[]
    }
  } catch {
    // Unreadable: start with just the keyboard player
  }
  return [null]
}

const save = () => {
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(pads))
  } catch {
    // Storage unavailable — a reload just won't remember the pads
  }
}

/** Pad index per slot (slot 0 may be `null`: keyboard only). */
let pads: PadIndex[] = load()

/** How many local players this tab joins rooms with (1..`MAX_LOCAL_PLAYERS`). */
export const localPlayerCount = () => pads.length

/** The browser pad index a slot plays with, if any. */
export const padIndexOfSlot = (slot: number): number | undefined => pads[slot] ?? undefined

/**
 * Claim a pad for a local player: the keyboard player's if it has none yet, otherwise a new slot.
 * Returns its slot, or -1 when every slot is taken.
 */
export const claimPad = (index: number): number => {
  const existing = pads.indexOf(index)
  if (existing >= 0) return existing
  if (pads[0] === null) {
    pads[0] = index
  } else if (pads.length < MAX_LOCAL_PLAYERS) {
    pads.push(index)
  } else {
    return -1
  }
  save()
  return pads.indexOf(index)
}

/** Give a pad back: slot 0 keeps playing on the keyboard, any other slot is removed (later ones move up). */
export const releasePad = (index: number) => {
  const slot = pads.indexOf(index)
  if (slot < 0) return
  if (slot === 0) pads[0] = null
  else pads.splice(slot, 1)
  save()
}

/**
 * The gamepad a local player plays with (connected ones only). With no pad claimed at all, the
 * keyboard player takes the first pad, so a single player doesn't need the Lobby setup.
 */
export const padOfSlot = (gamepad: Input.Gamepad.GamepadPlugin | undefined, slot: number): Input.Gamepad.Gamepad | undefined => {
  if (!gamepad) return undefined
  const index = pads[slot]
  const pad = index != null ? gamepad.gamepads[index]
    : slot === 0 && pads.length === 1 ? gamepad.pad1 : undefined
  return pad?.connected ? pad : undefined
}

/** The local player a pad belongs to (see `padOfSlot`), or -1. */
export const slotOfPad = (gamepad: Input.Gamepad.GamepadPlugin | undefined, pad: Input.Gamepad.Gamepad): number => {
  for (let slot = 0; slot < pads.length; slot++) {
    if (padOfSlot(gamepad, slot) === pad) return slot
  }
  return -1
}

/** Why gamepads can't work here, if they can't. */
export const gamepadProblem = (gamepad: Input.Gamepad.GamepadPlugin | undefined): string | undefined =>
  !window.isSecureContext ? 'Gamepads need localhost or https'
    : !gamepad ? 'Gamepads not supported'
      : undefined

/** A pad's name, shortened for labels ("Xbox 360 Controller (XInput STANDARD GAMEPAD)" → before the parenthesis). */
export const shortPadName = (pad: Input.Gamepad.Gamepad, max = 24): string => {
  const name = pad.id.replace(/\s*\(.*$/, '').trim() || pad.id
  return name.length > max ? `${name.slice(0, max - 1)}…` : name
}
