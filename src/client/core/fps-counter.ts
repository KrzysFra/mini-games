import { Core, type Game } from 'phaser'

/** Size on the real screen (CSS px), whatever the game's scale: the smallest that stays readable. */
const FONT_PX = 10
const UPDATE_MS = 250

/**
 * Frames per second in the very top left corner of the game, on every scene (above the gamepad
 * box and the controller setup screen). HTML in the game's DOM container, counter-scaled so it
 * keeps `FONT_PX` on screen however the canvas is scaled; removed with the game.
 */
export const attachFpsCounter = (game: Game) => {
  game.events.once(Core.Events.READY, () => {
    const container = game.domContainer
    if (!container) return

    const label = document.createElement('div')
    label.className = 'fps-counter'
    Object.assign(label.style, {
      position: 'absolute', left: '0', top: '0', padding: '0 0.2em',
      background: 'rgba(0, 0, 0, 0.6)', color: '#ffffff',
      font: '10px monospace', lineHeight: '1.2',
      pointerEvents: 'none', userSelect: 'none', zIndex: '100',
    } satisfies Partial<CSSStyleDeclaration>)
    container.append(label)

    let lastUpdate = 0
    let fontSize = ''
    const onStep = (time: number) => {
      if (time - lastUpdate < UPDATE_MS) return
      lastUpdate = time
      // displayScale = game size / displayed size: game px per CSS px
      const size = `${(FONT_PX * game.scale.displayScale.x).toFixed(1)}px`
      if (size !== fontSize) label.style.fontSize = fontSize = size
      label.textContent = `${Math.round(game.loop.actualFps)} fps`
    }
    game.events.on(Core.Events.STEP, onStep)

    game.events.once(Core.Events.DESTROY, () => {
      game.events.off(Core.Events.STEP, onStep)
      label.remove()
    })
  })
}
