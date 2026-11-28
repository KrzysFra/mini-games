import type { ArenaMap } from '@shared/games/car-arena-race/map'
import { filesApi } from '../devFiles'

/** The dev server's map file route (`server/devtools/arenaMaps.ts`, same origin). */
const maps = filesApi<ArenaMap>('/dev/arena-maps')

/** The saved maps' names, alphabetically. */
export const listMaps = () => maps.list()

export const loadMap = (name: string) => maps.load(name)

/** Save a map under its name (replacing a map of that name); resolves to the map as saved. */
export const saveMap = (map: ArenaMap) => maps.save(map.name, map)
