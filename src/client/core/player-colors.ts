import { MAX_LOCAL_PLAYERS } from '@shared/local-players'
import { sanitizePlayerColors, type PlayerColors } from '@shared/player-colors'

const storageKey = (slot: number) => `mini-games.playerColors.${slot}`

/**
 * The colors the player in a controller slot last picked, or undefined if none are stored.
 * localStorage can be unavailable or throw (private mode, blocked site data): no colors then.
 */
export const loadPlayerColors = (slot: number): PlayerColors | undefined => {
  try {
    const raw = localStorage.getItem(storageKey(slot))
    return raw ? sanitizePlayerColors(JSON.parse(raw)) : undefined
  } catch {
    return undefined
  }
}

/** Remember a controller slot's colors for the next room and visit. */
export const savePlayerColors = (slot: number, colors: PlayerColors) => {
  try {
    localStorage.setItem(storageKey(slot), JSON.stringify(colors))
  } catch {
    // Storage unavailable — the colors just won't persist
  }
}

/** Every slot's stored colors (null = none: the server picks defaults), the `colors` join option. */
export const storedColorsBySlot = (): (PlayerColors | null)[] =>
  Array.from({ length: MAX_LOCAL_PLAYERS }, (_, slot) => loadPlayerColors(slot) ?? null)
