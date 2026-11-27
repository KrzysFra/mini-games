import { AUTO, Core, Game, Scale, Types } from 'phaser'
import { attachFpsCounter } from '@core/fps-counter'
import { attachGamepadIndicator } from '@core/gamepad-indicator'
import { reconcilePads } from '@core/local-players'
import { loadPadGlyphFont } from '@core/pad-glyphs'
import { installControllerButtonIndicator } from './scenes/ControllerButtonIndicator'
import { configLobby } from './scenes/Lobby'

let currentGameIndex = 0
let currentGame: Game = undefined

const games = [
  configLobby
]

export const screenWidth = 1920
export const screenHeight = 1080

const startGame = (config: Types.Core.GameConfig) => {
  currentGame?.destroy(true)

  currentGame = new Game({
    ...config,
    parent: 'game-container',
    width: screenWidth,
    height: screenHeight,
    scale: { mode: Scale.FIT, autoCenter: Scale.CENTER_BOTH },
    type: AUTO,
    backgroundColor: '#30373a',
    // Gamepads only: no mouse or keyboard input anywhere (the name text field is plain HTML and keeps both)
    input: { gamepad: true, keyboard: false, mouse: false, touch: false },
  })
  attachGamepadIndicator(currentGame)
  attachFpsCounter(currentGame)
  installControllerButtonIndicator(currentGame)
  trackLocalPads(currentGame)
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
  startGame(games[currentGameIndex])
})

document.addEventListener('keydown', e => {
  // Ctrl+←/→ is word navigation while typing in a text field
  if (e.target instanceof HTMLInputElement) return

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