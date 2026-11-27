import { sanitizeArenaMap, type ArenaMap } from "./map.js";
import { MAP_FILES } from "./maps/index.js";

/**
 * The car-arena-race maps there are: the files in `maps/` (listed by the generated
 * `maps/index.ts`), by name. Files that aren't valid maps are left out.
 */
export const ARENA_MAPS: Readonly<Record<string, ArenaMap>> = Object.fromEntries(
  MAP_FILES.map(sanitizeArenaMap).filter(map => map !== undefined).map(map => [map.name, map]),
);

/** The map a room plays until its creator picks another. */
export const DEFAULT_ARENA_MAP = "crossroads";

/** Every map's name, alphabetically. */
export const ARENA_MAP_NAMES: readonly string[] = Object.keys(ARENA_MAPS).sort();

/** A map by name; unknown names get the default map. */
export const arenaMap = (name: string | undefined): ArenaMap => ARENA_MAPS[name] ?? ARENA_MAPS[DEFAULT_ARENA_MAP];
