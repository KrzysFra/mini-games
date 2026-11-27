import { AUTO, Core, Game, Scale, Types } from 'phaser'
import { DEV_TOOL } from '@core/devtool'
import { attachFpsCounter } from '@core/fps-counter'
import { attachGamepadIndicator } from '@core/gamepad-indicator'
import { reconcilePads } from '@core/local-players'
import { loadPadGlyphFont } from '@core/pad-glyphs'
import { installControllerButtonIndicator } from './scenes/ControllerButtonIndicator'
import { configLobby } from './scenes/Lobby'

let currentGameIndex = 0
let currentGame: Game = undefined
/** A dev tool runs instead of the games (`VITE_DEVTOOL`): no game switching then. */
let devToolRunning = false

const games = [
  configLobby
]

export const screenWidth = 1920
export const screenHeight = 1080

/**
 * Start a game. A dev tool (`devTool`) gets mouse and keyboard input and none of the gamepad
 * helpers (the gamepad box would cover it until a pad is connected), but pads still take
 * controller slots (the map editor's test car drives with Gamepad 1).
 */
const startGame = (config: Types.Core.GameConfig, devTool = false) => {
  currentGame?.destroy(true)

  currentGame = new Game({
    ...config,
    parent: 'game-container',
    width: screenWidth,
    height: screenHeight,
    scale: { mode: Scale.FIT, autoCenter: Scale.CENTER_BOTH },
    type: AUTO,
    backgroundColor: '#30373a',
    // Gamepads only: no mouse or keyboard input anywhere (the name text field is plain HTML and keeps
    // both), except in dev tools
    input: { gamepad: true, keyboard: devTool, mouse: devTool, touch: false },
  })
  attachFpsCounter(currentGame)
  trackLocalPads(currentGame)
  if (devTool) return
  attachGamepadIndicator(currentGame)
  installControllerButtonIndicator(currentGame)
}

/**
 * The dev tool `VITE_DEVTOOL` asks for (dev only: `import.meta.env.DEV` is false in builds, so this
 * and the tools are left out of them), or undefined to start the game as usual.
 */
const devToolConfig = async (): Promise<Types.Core.GameConfig | undefined> => {
  if (!import.meta.env.DEV || !DEV_TOOL) return undefined
  const { devToolIds, loadDevTool } = await import('./devtools/registry')
  const config = await loadDevTool(DEV_TOOL)
  if (!config) console.error(`Unknown VITE_DEVTOOL "${DEV_TOOL}"; the tools are: ${devToolIds().join(', ')}`)
  return config
}

/**
 * Keep the controller slots in step with the connected pads (`reconcilePads`: A takes a slot).
 * After the scenes' update, so the A press that takes a slot isn't also handled by a scene (it
 * saw the pad without a slot).
 */
const trackLocalPads = (game: Game) => {
  const onPostStep = () => reconcilePads(navigator.getGamepads?.() ?? [])
  game.events.on(Core.Events.POST_STEP, onPostStep)
  game.events.once(Core.Events.DESTROY, () => game.events.off(Core.Events.POST_STEP, onPostStep))
}

document.addEventListener('DOMContentLoaded', async () => {
  await loadPadGlyphFont()
  const devTool = await devToolConfig()
  devToolRunning = !!devTool
  if (devTool) startGame(devTool, true)
  else startGame(games[currentGameIndex])
})

document.addEventListener('keydown', e => {
  // Ctrl+←/→ is word navigation while typing in a text field
  if (devToolRunning || e.target instanceof HTMLInputElement) return

  if (e.code == 'ArrowRight' && e.ctrlKey) {
    currentGameIndex++
    if (currentGameIndex >= games.length) currentGameIndex = 0

    startGame(games[currentGameIndex])
  }

  if (e.code == 'ArrowLeft' && e.ctrlKey) {
    currentGameIndex--
    if (currentGameIndex < 0) currentGameIndex = games.length - 1

    startGame(games[currentGameIndex])
  }
})