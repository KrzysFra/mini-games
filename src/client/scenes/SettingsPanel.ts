import type { Input, Scene } from 'phaser'
import { COLOR_FOCUS, FONT_FAMILY, createHtmlButton, pressHtmlButton } from '@core/ui'
import { MenuNav, type NavItem } from '@core/menu-nav'
import { PAD, type PadButton } from '@core/pad-glyphs'
import { PAD_B, PAD_BACK, PAD_X, PAD_Y } from '@core/local-players'
import { claimPadY } from './ControllerButtonIndicator'
import {
  isNumberControl, settingsEditor, type SettingsControl, type SettingsEditor, type SettingsNumberControl,
} from '../games/settings'

const SCREEN_WIDTH = 1920
const SCREEN_HEIGHT = 1080
const COLOR_FOCUS_CSS = `#${COLOR_FOCUS.toString(16).padStart(6, '0')}`
/** Set on the game's DOM container while open; `style.css` hides the gamepad box then. */
const SETTINGS_OPEN_CLASS = 'settings-open'
/** Gap between a number field and its button hint. */
const HINT_GAP = 12

/** "+1", "−0.1": a step as the hint shows it. */
const formatStep = (delta: number) => `${delta < 0 ? '−' : '+'}${Math.abs(delta)}`

/**
 * The room settings of the selected mini-game, as a full-screen HTML panel over the game selection
 * room (the gear or the creator's Start opens it): the game's editor (`games/settings.ts`), or "No
 * settings available". Lives in Phaser's DOM container, which is game-sized and CSS-scaled with the
 * canvas. Gamepad only: B / Back (outside a number field) or A on ✕ close it.
 *
 * Gamepad: its own revealed `MenuNav` over the editor's controls and ✕ (the pads `acceptsPad` lets
 * through: the creator's). A clicks a button; on a number field A / X subtract its large / small
 * step and Y / B add them, with a hint of that next to the field. Meanwhile Y doesn't open the
 * controller setup screen on those pads (`claimPadY`).
 */
export class SettingsPanel {
  private overlay: HTMLDivElement
  private title: HTMLDivElement
  private content: HTMLDivElement
  private close: HTMLButtonElement
  private hint: HTMLDivElement
  private hintSteps: Record<PadButton, HTMLSpanElement>
  private gameId: string | undefined
  private editor: SettingsEditor | undefined
  private nav: MenuNav
  /** The highlighted control (undefined: ✕). */
  private focused: SettingsControl | undefined
  private releaseY: () => void

  /**
   * `send(game, settings)` asks the room to change a game's settings (`null` = its defaults);
   * `acceptsPad` picks the pads that navigate it.
   */
  constructor(
    private scene: Scene,
    private send: (game: string, settings: object | null) => void,
    private onClose: () => void,
    private acceptsPad: (pad: Input.Gamepad.Gamepad) => boolean,
  ) {
    this.overlay = document.createElement('div')
    Object.assign(this.overlay.style, {
      position: 'absolute', left: '0', top: '0', width: `${SCREEN_WIDTH}px`, height: `${SCREEN_HEIGHT}px`,
      boxSizing: 'border-box', display: 'flex', flexDirection: 'column',
      padding: '30px 60px 40px', background: '#3d464a',
      font: `24px ${FONT_FAMILY}`, color: '#ffffff',
      pointerEvents: 'auto', // the DOM container itself ignores pointer events
    })

    // Title centered, ✕ on the right
    const header = document.createElement('div')
    Object.assign(header.style, { position: 'relative', display: 'flex', justifyContent: 'center', alignItems: 'center',
      minHeight: '80px', marginBottom: '20px' })
    this.title = document.createElement('div')
    this.title.style.font = `52px ${FONT_FAMILY}`
    this.close = createHtmlButton('✕', () => this.onClose())
    this.close.title = 'Close'
    Object.assign(this.close.style, { position: 'absolute', right: '0', top: '50%', transform: 'translateY(-50%)' })
    header.append(this.title, this.close)

    this.content = document.createElement('div')
    Object.assign(this.content.style, { flex: '1', overflow: 'auto', minHeight: '0' })
    this.content.addEventListener('scroll', () => this.placeHint())

    this.overlay.append(header, this.content, this.createHint())
    this.container.appendChild(this.overlay)
    this.container.classList.add(SETTINGS_OPEN_CLASS)

    this.nav = new MenuNav(scene, acceptsPad, { revealed: true })
    this.releaseY = claimPadY(index => {
      const pad = this.scene.input.gamepad?.getPad(index)
      return !!this.focused && isNumberControl(this.focused) && !!pad && this.acceptsPad(pad)
    })
  }

  private get container() {
    return this.scene.game.domContainer
  }

  /** Show `gameId`'s settings (`json`: the room state's, undefined = its defaults). */
  update(gameId: string, title: string, json: string | undefined) {
    if (gameId !== this.gameId) {
      this.gameId = gameId
      this.title.textContent = `Settings: ${title}`
      this.content.replaceChildren()
      this.editor = settingsEditor(gameId)?.(settings => this.send(gameId, settings), () => this.updateNav())
      if (this.editor) {
        this.content.appendChild(this.editor.element)
      } else {
        const none = document.createElement('div')
        none.textContent = 'No settings available'
        Object.assign(none.style, { padding: '40px 0', textAlign: 'center', font: `32px ${FONT_FAMILY}`, color: '#9fb3bb' })
        this.content.appendChild(none)
      }
    }
    this.editor?.update(json)
    this.updateNav()
  }

  destroy() {
    this.nav.destroy()
    this.releaseY()
    this.overlay.remove()
    this.container.classList.remove(SETTINGS_OPEN_CLASS)
  }

  /** Give the nav the editor's current controls and ✕. */
  private updateNav() {
    const items = (this.editor?.controls() ?? []).map(control => this.navItem(control.key, control.element, control))
    items.push(this.navItem('close', this.close, undefined))
    this.nav.setItems(items)
  }

  private navItem(key: string, element: HTMLElement, control: SettingsControl | undefined): NavItem {
    const number = control && isNumberControl(control) ? control : undefined
    const center = () => {
      const rect = element.getBoundingClientRect()
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2, width: rect.width, height: rect.height }
    }
    return {
      key,
      // Measured when moving (screen pixels: the scroll and the CSS scale apply to all alike)
      get x() { return center().x },
      get y() { return center().y },
      get width() { return center().width },
      get height() { return center().height },
      setFocused: focused => {
        element.style.outline = focused ? `5px solid ${COLOR_FOCUS_CSS}` : 'none'
        element.style.outlineOffset = '2px'
        if (focused) this.focused = control
        else if (this.focused === control) this.focused = undefined
        if (focused || this.focused === undefined) this.showHint(focused ? number : undefined)
      },
      onFocus: () => {
        element.scrollIntoView({ block: 'nearest', inline: 'nearest' })
        this.placeHint()
      },
      activate: () => {
        if (number) number.step(-number.large)
        else if (element instanceof HTMLButtonElement) pressHtmlButton(element)
      },
      button: index => {
        if (number && index === PAD_Y) number.step(number.large)
        else if (number && index === PAD_B) number.step(number.small)
        else if (number && index === PAD_X) number.step(-number.small)
        else if ((index === PAD_B && !number) || index === PAD_BACK) this.onClose()
      },
    }
  }

  /** The floating hint of a number field's buttons: a diamond like the face buttons. */
  private createHint() {
    this.hint = document.createElement('div')
    Object.assign(this.hint.style, {
      position: 'absolute', display: 'none', zIndex: '5', pointerEvents: 'none',
      gridTemplateColumns: 'auto auto auto', gridTemplateAreas: '". y ." "x . b" ". a ."',
      gap: '2px 14px', alignItems: 'center', justifyItems: 'center',
      padding: '10px 16px', background: '#262b2d', border: '3px solid #ffffff', opacity: '0.8',
      font: `24px ${FONT_FAMILY}`, color: '#ffffff', whiteSpace: 'nowrap',
    })
    const steps = {} as Record<PadButton, HTMLSpanElement>
    for (const button of ['Y', 'X', 'B', 'A'] as const) {
      const cell = document.createElement('div')
      cell.style.gridArea = button.toLowerCase()
      const glyph = document.createElement('span')
      glyph.textContent = PAD[button]
      Object.assign(glyph.style, { font: `30px ${FONT_FAMILY}`, marginRight: '6px', verticalAlign: '-4px' })
      steps[button] = document.createElement('span')
      cell.append(glyph, steps[button])
      this.hint.appendChild(cell)
    }
    this.hintSteps = steps
    return this.hint
  }

  private hintFor: SettingsNumberControl | undefined

  private showHint(control: SettingsNumberControl | undefined) {
    this.hintFor = control
    if (!control) {
      this.hint.style.display = 'none'
      return
    }
    this.hintSteps.Y.textContent = formatStep(control.large)
    this.hintSteps.B.textContent = formatStep(control.small)
    this.hintSteps.X.textContent = formatStep(-control.small)
    this.hintSteps.A.textContent = formatStep(-control.large)
    this.hint.style.display = 'grid'
    this.placeHint()
  }

  /** Under its field (above it, near the bottom), in the panel's game-pixel coordinates. */
  private placeHint() {
    const field = this.hintFor?.element
    if (!field) return
    const panel = this.overlay.getBoundingClientRect()
    const scale = panel.width / SCREEN_WIDTH || 1
    const rect = field.getBoundingClientRect()
    const left = (rect.left - panel.left) / scale
    const top = (rect.top - panel.top) / scale
    const width = rect.width / scale
    const height = rect.height / scale
    const hintWidth = this.hint.offsetWidth
    const hintHeight = this.hint.offsetHeight
    let y = top + height + HINT_GAP
    if (y + hintHeight > SCREEN_HEIGHT - HINT_GAP) y = top - hintHeight - HINT_GAP
    const x = Math.max(HINT_GAP, Math.min(SCREEN_WIDTH - hintWidth - HINT_GAP, left + width / 2 - hintWidth / 2))
    this.hint.style.left = `${x}px`
    this.hint.style.top = `${y}px`
  }
}
