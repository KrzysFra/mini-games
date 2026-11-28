import type { Input, Scene } from 'phaser'
import { COLOR_FOCUS, FONT_FAMILY, createHtmlButton, pressHtmlButton } from '@core/ui'
import { MenuNav } from '@core/menu-nav'
import { PAD_B, PAD_BACK, PAD_START } from '@core/local-players'

const SCREEN_WIDTH = 1920
const SCREEN_HEIGHT = 1080
const COLOR_FOCUS_CSS = `#${COLOR_FOCUS.toString(16).padStart(6, '0')}`

export interface GameMenuOptions {
  /** The room's creator gets "Return to game selection" (for everyone) instead of "Back to lobby" (just us). */
  host: boolean
  onContinue: () => void
  onBackToLobby: () => void
  onReturnToSelection: () => void
}

/**
 * The in-game menu (Start during a mini-game, `MiniGameParent`): an HTML overlay over the running
 * game, which goes on underneath. Only the pad that opened it navigates it (its own revealed
 * `MenuNav`); A presses a button, B / Back / Start continue.
 */
export class GameMenu {
  private overlay: HTMLDivElement
  private nav: MenuNav

  constructor(private scene: Scene, readonly pad: Input.Gamepad.Gamepad, options: GameMenuOptions) {
    this.overlay = document.createElement('div')
    Object.assign(this.overlay.style, {
      position: 'absolute', left: '0', top: '0', width: `${SCREEN_WIDTH}px`, height: `${SCREEN_HEIGHT}px`,
      display: 'flex', alignItems: 'center', justifyContent: 'center',
      background: 'rgba(0, 0, 0, 0.45)', pointerEvents: 'auto', // blocks clicks to the game
    })

    const panel = document.createElement('div')
    Object.assign(panel.style, {
      display: 'flex', flexDirection: 'column', alignItems: 'stretch', gap: '24px',
      minWidth: '520px', padding: '40px 60px', boxSizing: 'border-box',
      background: '#3d464a', border: '4px solid #000000', color: '#ffffff',
    })
    const title = document.createElement('div')
    title.textContent = 'Menu'
    Object.assign(title.style, { font: `52px ${FONT_FAMILY}`, textAlign: 'center', marginBottom: '12px' })

    const buttons = [
      { key: 'continue', button: createHtmlButton('Continue', options.onContinue) },
      options.host
        ? { key: 'selection', button: createHtmlButton('Return to game selection', options.onReturnToSelection) }
        : { key: 'lobby', button: createHtmlButton('Back to lobby', options.onBackToLobby) },
    ]
    for (const { button } of buttons) {
      Object.assign(button.style, { height: '64px', font: `30px ${FONT_FAMILY}`, outlineOffset: '2px' })
    }
    panel.append(title, ...buttons.map(({ button }) => button))
    this.overlay.appendChild(panel)
    scene.game.domContainer.appendChild(this.overlay)

    this.nav = new MenuNav(scene, p => p === pad, { revealed: true })
    this.nav.setItems(buttons.map(({ key, button }, i) => ({
      key,
      // A vertical list: layout positions are enough
      x: 0,
      y: i,
      setFocused: focused => { button.style.outline = focused ? `5px solid ${COLOR_FOCUS_CSS}` : 'none' },
      activate: () => pressHtmlButton(button),
      button: index => {
        if (index === PAD_B || index === PAD_BACK || index === PAD_START) options.onContinue()
      },
    })))
  }

  destroy() {
    this.nav.destroy()
    this.overlay.remove()
  }
}
