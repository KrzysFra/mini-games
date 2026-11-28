import type { Types } from 'phaser'

/**
 * The dev tools (`VITE_DEVTOOL`, see `core/devtool.ts`), by id: each loads its scene config
 * (`Types.Core.GameConfig` partial, at minimum `{ scene }`), which `main.ts` starts instead of the
 * Lobby, with mouse and keyboard input on. Only ever imported in dev, so none of this ships.
 */
const DEV_TOOLS: Record<string, () => Promise<Types.Core.GameConfig>> = {
  'car-arena-race-editor': () => import('./car-arena-race-editor/MapEditor').then(m => m.configMapEditor),
  'car-editor': () => import('./car-editor/CarEditor').then(m => m.configCarEditor),
}

export const devToolIds = (): string[] => Object.keys(DEV_TOOLS)

/** The config of the tool with this id, or undefined if there's no such tool. */
export const loadDevTool = (id: string): Promise<Types.Core.GameConfig> | undefined => DEV_TOOLS[id]?.()
