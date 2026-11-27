import type { ArenaMap } from "./map.js";
import { arenaMap, ARENA_MAPS, DEFAULT_ARENA_MAP } from "./maps.js";

/**
 * car-arena-race's room settings (the gear in the game selection room): stored in the room state
 * as JSON (`gameSettings`, see `shared/game-settings.ts`), always sanitized by the server.
 */
export interface CarArenaRaceSettings {
  /** The map played (a name in `ARENA_MAPS`). */
  map: string;
}

export const DEFAULT_ARENA_SETTINGS: CarArenaRaceSettings = { map: DEFAULT_ARENA_MAP };

/** Settings from untrusted input (a client message), or undefined if they aren't valid. */
export function sanitizeArenaSettings(raw: unknown): CarArenaRaceSettings | undefined {
  const map = (raw as { map?: unknown } | null)?.map;
  return typeof map === "string" && Object.hasOwn(ARENA_MAPS, map) ? { map } : undefined;
}

/** The settings in a room state's JSON (missing or broken: the defaults). */
export function parseArenaSettings(json: string | undefined): CarArenaRaceSettings {
  if (!json) return DEFAULT_ARENA_SETTINGS;
  try {
    return sanitizeArenaSettings(JSON.parse(json)) ?? DEFAULT_ARENA_SETTINGS;
  } catch {
    return DEFAULT_ARENA_SETTINGS;
  }
}

/** The map a room state's settings JSON picks. */
export const arenaMapFor = (json: string | undefined): ArenaMap => arenaMap(parseArenaSettings(json).map);
