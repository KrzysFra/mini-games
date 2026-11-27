import type { ArenaMap } from "./map.js";
import { arenaMap, ARENA_MAPS, DEFAULT_ARENA_MAP } from "./maps.js";

/**
 * car-arena-race's room settings (the gear in the game selection room): stored in the room state
 * as JSON (`gameSettings`, see `shared/game-settings.ts`), always sanitized by the server.
 */
export interface CarArenaRaceSettings {
  /** The map played (a name in `ARENA_MAPS`). */
  map: string;
  /** Fill the seats no player takes with CPU drivers (`CpuDriver.ts` on the server). */
  cpus: boolean;
}

export const DEFAULT_ARENA_SETTINGS: CarArenaRaceSettings = { map: DEFAULT_ARENA_MAP, cpus: true };

/**
 * Settings from untrusted input (a client message), or undefined if they aren't valid. A missing
 * `map` / `cpus` gets its default.
 */
export function sanitizeArenaSettings(raw: unknown): CarArenaRaceSettings | undefined {
  if (typeof raw !== "object" || raw === null) return undefined;
  const { map = DEFAULT_ARENA_MAP, cpus = DEFAULT_ARENA_SETTINGS.cpus } = raw as { map?: unknown, cpus?: unknown };
  if (typeof map !== "string" || !Object.hasOwn(ARENA_MAPS, map) || typeof cpus !== "boolean") return undefined;
  return { map, cpus };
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
