import { DEFAULT_GOAL_GROUND, type GoalGround } from "./circles.js";
import { DEFAULT_CPU_MIX, sanitizeCpuMix, type CpuMix } from "./cpu-mix.js";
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
  /** Which ground a green circle may be placed on (`circles.ts`); at least one is on. */
  goalGround: GoalGround;
  /** The proportions of CPU difficulty levels (`cpu-mix.ts`; `cpuLevelsFor` turns them into a level per CPU). */
  cpuMix: CpuMix;
}

export const DEFAULT_ARENA_SETTINGS: CarArenaRaceSettings = {
  map: DEFAULT_ARENA_MAP, cpus: true, goalGround: DEFAULT_GOAL_GROUND, cpuMix: DEFAULT_CPU_MIX,
};

/** `goalGround` from untrusted input: a missing field gets its default; all off is invalid. */
function sanitizeGoalGround(raw: unknown): GoalGround | undefined {
  if (raw === undefined) return DEFAULT_GOAL_GROUND;
  if (typeof raw !== "object" || raw === null) return undefined;
  const ground = { ...DEFAULT_GOAL_GROUND };
  for (const key of Object.keys(ground) as (keyof GoalGround)[]) {
    const value = (raw as Record<string, unknown>)[key];
    if (value === undefined) continue;
    if (typeof value !== "boolean") return undefined;
    ground[key] = value;
  }
  return ground.road || ground.building || ground.dirt ? ground : undefined;
}

/**
 * Settings from untrusted input (a client message), or undefined if they aren't valid. A missing
 * `map` / `cpus` / `goalGround` (or one of its fields) / `cpuMix` gets its default (a level missing
 * from a given `cpuMix`: 0).
 */
export function sanitizeArenaSettings(raw: unknown): CarArenaRaceSettings | undefined {
  if (typeof raw !== "object" || raw === null) return undefined;
  const { map = DEFAULT_ARENA_MAP, cpus = DEFAULT_ARENA_SETTINGS.cpus, goalGround: rawGround, cpuMix: rawMix } =
    raw as { map?: unknown, cpus?: unknown, goalGround?: unknown, cpuMix?: unknown };
  if (typeof map !== "string" || !Object.hasOwn(ARENA_MAPS, map) || typeof cpus !== "boolean") return undefined;
  const goalGround = sanitizeGoalGround(rawGround);
  if (!goalGround) return undefined;
  const cpuMix = sanitizeCpuMix(rawMix);
  if (!cpuMix) return undefined;
  return { map, cpus, goalGround, cpuMix };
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
