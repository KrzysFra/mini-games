import type { ArenaMap } from '@shared/games/car-arena-race/map'

/** The dev server's map file route (`server/devtools/arenaMaps.ts`, same origin). */
const ROUTE = '/dev/arena-maps'

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init)
  const body: { error?: string } | undefined = await response.json().catch((): undefined => undefined)
  if (!response.ok) throw new Error(body?.error ?? `${response.status} ${response.statusText}`)
  return body as T
}

/** The saved maps' names, alphabetically. */
export const listMaps = () => request<string[]>(ROUTE)

export const loadMap = (name: string) => request<ArenaMap>(`${ROUTE}/${encodeURIComponent(name)}`)

/** Save a map under its name (replacing a map of that name); resolves to the map as saved. */
export const saveMap = (map: ArenaMap) => request<ArenaMap>(`${ROUTE}/${encodeURIComponent(map.name)}`, {
  method: 'PUT',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(map),
})
