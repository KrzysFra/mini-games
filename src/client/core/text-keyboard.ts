import type { Input, Scene } from 'phaser'
import { MenuNav, type NavItem } from './menu-nav'
import { PAD_B, PAD_BACK, PAD_START, PAD_X } from './local-players'
import { COLOR_BUTTON, COLOR_FOCUS, FONT_FAMILY, htmlInputStyle } from './ui'
import { PAD } from './pad-glyphs'

/** A key of the on-screen keyboard, in key units (1 = one letter key; `row` 0 = the digits). */
interface KeyDef {
  /** A character (letters follow Shift) or a special key. */
  key: string
  label: string
  row: number
  x: number
  width: number
}

const SPECIAL = { backspace: 'Backspace', shift: 'Shift', space: ' ', done: 'Done' } as const

/** Standard QWERTY rows with their usual stagger; Done sits where Enter is. */
const KEYS: KeyDef[] = [
  ...[...'1234567890'].map((key, i) => ({ key, label: key, row: 0, x: i, width: 1 })),
  { key: SPECIAL.backspace, label: '⌫', row: 0, x: 10, width: 2 },
  ...[...'qwertyuiop'].map((key, i) => ({ key, label: key, row: 1, x: 0.5 + i, width: 1 })),
  ...[...'asdfghjkl'].map((key, i) => ({ key, label: key, row: 2, x: 0.75 + i, width: 1 })),
  { key: SPECIAL.done, label: 'Done', row: 2, x: 9.75, width: 2.25 },
  { key: SPECIAL.shift, label: '⇧ Shift', row: 3, x: 0, width: 1.25 },
  ...[...'zxcvbnm'].map((key, i) => ({ key, label: key, row: 3, x: 1.25 + i, width: 1 })),
  { key: SPECIAL.space, label: 'Space', row: 4, x: 3, width: 5.5 },
]

/** Pixels per key unit, and the gap inside it between keys. */
const UNIT = 100
const GAP = 10
const KEYBOARD_UNITS = 12
const ROWS = 5

const css = (color: number) => '#' + color.toString(16).padStart(6, '0')
const COLOR_KEY = '#262b2d'
const COLOR_KEY_SPECIAL = '#4a5458'
const COLOR_KEY_ACTIVE = css(COLOR_BUTTON)
const COLOR_FOCUS_CSS = css(COLOR_FOCUS)

/** Shift: off → the next letter only → every letter (caps lock) → off. */
type ShiftState = 'off' | 'once' | 'lock'
const NEXT_SHIFT: Record<ShiftState, ShiftState> = { off: 'once', once: 'lock', lock: 'off' }

export interface TextKeyboardOptions {
  title: string
  value: string
  maxLength: number
  /** The pads that operate it (the others are ignored). */
  acceptsPad?: (pad: Input.Gamepad.Gamepad) => boolean
  /** The text changed (typed on either keyboard). */
  onInput(value: string): void
  /** It closed (Done, Start, Back, Enter, Escape or a click outside); it has removed itself. */
  onClose(): void
}

/**
 * An on-screen QWERTY keyboard for typing text with a gamepad, as an HTML overlay in the scene's
 * DOM container (game-sized, CSS-scaled with the canvas). D-pad / left stick move the highlight
 * (`MenuNav`), A presses the key, B deletes, X cycles Shift, Start / Back close it. Its text field
 * keeps the focus, so the physical keyboard (and mouse clicks on the keys) work alongside; Enter /
 * Escape close it. Disable the scene's own `MenuNav` while it's open (it has its own).
 */
export class TextKeyboard {
  private overlay: HTMLDivElement
  private field: HTMLInputElement
  private keys = new Map<string, HTMLButtonElement>()
  private nav: MenuNav
  private shift: ShiftState = 'off'
  private closed = false
  private onPadDown = (pad: Input.Gamepad.Gamepad, button: Input.Gamepad.Button) => {
    if (!this.options.acceptsPad(pad)) return
    if (button.index === PAD_B) this.backspace()
    else if (button.index === PAD_X) this.setShift(NEXT_SHIFT[this.shift])
    else if (button.index === PAD_START || button.index === PAD_BACK) this.close()
  }
  private options: Required<TextKeyboardOptions>

  constructor(private scene: Scene, options: TextKeyboardOptions) {
    this.options = { acceptsPad: () => true, ...options }
    const container = scene.game.domContainer

    this.overlay = document.createElement('div')
    Object.assign(this.overlay.style, {
      position: 'absolute', left: '0', top: '0', width: '100%', height: '100%',
      display: 'flex', alignItems: 'center', justifyContent: 'center',
      background: 'rgba(0, 0, 0, 0.6)',
      pointerEvents: 'auto', // the DOM container itself ignores pointer events
    })
    this.overlay.addEventListener('pointerdown', e => {
      if (e.target === this.overlay) this.close()
      // Keep the focus in the text field (physical keyboard, caret)
      else if (e.target !== this.field) e.preventDefault()
    })

    const panel = document.createElement('div')
    Object.assign(panel.style, {
      display: 'flex', flexDirection: 'column', gap: '24px',
      padding: '36px 40px', background: '#3d464a', border: '3px solid #000000',
      font: `28px ${FONT_FAMILY}`, color: '#ffffff',
    })

    const title = document.createElement('div')
    title.textContent = options.title
    title.style.font = `44px ${FONT_FAMILY}`

    this.field = document.createElement('input')
    this.field.type = 'text'
    this.field.maxLength = options.maxLength
    this.field.spellcheck = false
    this.field.autocomplete = 'off'
    this.field.value = options.value
    Object.assign(this.field.style, htmlInputStyle, { height: '80px', padding: '0 24px', font: `40px ${FONT_FAMILY}` })
    this.field.addEventListener('input', () => this.options.onInput(this.field.value))
    this.field.addEventListener('keydown', e => {
      // Controller setup screen open on top: Escape is its own
      if (container.classList.contains('controller-setup-open')) return
      if (e.key === 'Enter' || e.key === 'Escape') {
        e.preventDefault()
        this.close()
      }
    })

    const keyboard = document.createElement('div')
    Object.assign(keyboard.style, {
      position: 'relative', width: `${KEYBOARD_UNITS * UNIT - GAP}px`, height: `${ROWS * UNIT - GAP}px`,
    })
    const navItems: NavItem[] = []
    for (const def of KEYS) {
      const button = this.createKey(def)
      keyboard.appendChild(button)
      this.keys.set(def.key, button)
      navItems.push({
        key: def.key,
        // In pixels: MenuNav ignores items less than 1 away in the direction pressed
        x: (def.x + def.width / 2) * UNIT,
        y: def.row * UNIT,
        setFocused: focused => {
          button.style.borderColor = focused ? COLOR_FOCUS_CSS : '#000000'
          button.style.zIndex = focused ? '1' : ''
        },
        activate: () => this.press(def.key),
      })
    }

    panel.append(title, this.field, keyboard, this.createHints())
    this.overlay.appendChild(panel)
    container.appendChild(this.overlay)

    this.nav = new MenuNav(scene, this.options.acceptsPad, { revealed: true })
    this.nav.setItems(navItems)
    scene.input.gamepad?.on('down', this.onPadDown)
    scene.events.once('shutdown', this.destroy, this)
    scene.events.once('destroy', this.destroy, this)

    this.field.focus()
    this.field.setSelectionRange(this.field.value.length, this.field.value.length)
    this.updateLabels()
  }

  /** Close it (removes it; calls `onClose`). */
  close() {
    if (this.closed) return
    this.destroy()
    this.options.onClose()
  }

  /** Remove it without calling `onClose` (the scene is going away). */
  destroy() {
    if (this.closed) return
    this.closed = true
    this.nav.destroy()
    this.scene.input.gamepad?.off('down', this.onPadDown)
    this.scene.events.off('shutdown', this.destroy, this)
    this.scene.events.off('destroy', this.destroy, this)
    this.overlay.remove()
  }

  private createKey(def: KeyDef) {
    const button = document.createElement('button')
    button.type = 'button'
    button.tabIndex = -1
    button.textContent = def.label
    const special = def.key.length !== 1 || def.key === SPECIAL.space
    Object.assign(button.style, {
      position: 'absolute',
      left: `${def.x * UNIT}px`, top: `${def.row * UNIT}px`,
      width: `${def.width * UNIT - GAP}px`, height: `${UNIT - GAP}px`,
      boxSizing: 'border-box',
      font: special ? `28px ${FONT_FAMILY}` : `40px ${FONT_FAMILY}`,
      color: '#ffffff',
      background: special ? COLOR_KEY_SPECIAL : COLOR_KEY,
      border: '5px solid #000000',
      cursor: 'pointer',
    })
    if (def.key === SPECIAL.done) button.style.background = COLOR_KEY_ACTIVE
    button.addEventListener('click', () => this.press(def.key))
    return button
  }

  /** "A type · B delete · X shift · Start done", the face buttons as `PAD` glyphs. */
  private createHints() {
    const hints = document.createElement('div')
    Object.assign(hints.style, { display: 'flex', gap: '36px', justifyContent: 'center', color: '#9fb3bb' })
    const glyph = (button: keyof typeof PAD) => {
      const span = document.createElement('span')
      span.textContent = PAD[button]
      Object.assign(span.style, { marginRight: '10px', color: '#ffffff', font: `36px ${FONT_FAMILY}` })
      return span
    }
    const hint = (button: HTMLElement | string, text: string) => {
      const item = document.createElement('span')
      Object.assign(item.style, { display: 'inline-flex', alignItems: 'center' })
      if (typeof button === 'string') {
        const label = document.createElement('b')
        label.textContent = button
        label.style.marginRight = '10px'
        label.style.color = '#ffffff'
        item.append(label)
      } else {
        item.append(button)
      }
      item.append(text)
      return item
    }
    hints.append(hint(glyph('A'), 'type'), hint(glyph('B'), 'delete'), hint(glyph('X'), 'shift'),
      hint('Start', 'done'))
    return hints
  }

  private press(key: string) {
    if (key === SPECIAL.done) this.close()
    else if (key === SPECIAL.backspace) this.backspace()
    else if (key === SPECIAL.shift) this.setShift(NEXT_SHIFT[this.shift])
    else if (/[a-z]/.test(key) && this.shift !== 'off') {
      this.insert(key.toUpperCase())
      if (this.shift === 'once') this.setShift('off')
    } else this.insert(key)
  }

  /** Type at the caret (replacing a selection), within `maxLength`. */
  private insert(text: string) {
    const { field } = this
    const start = field.selectionStart ?? field.value.length
    const end = field.selectionEnd ?? start
    const room = this.options.maxLength - (field.value.length - (end - start))
    if (room <= 0) return
    field.setRangeText(text.slice(0, room), start, end, 'end')
    this.changed()
  }

  /** Delete the selection, else the character before the caret. */
  private backspace() {
    const { field } = this
    const start = field.selectionStart ?? field.value.length
    const end = field.selectionEnd ?? start
    if (start !== end) field.setRangeText('', start, end, 'end')
    else if (start > 0) field.setRangeText('', start - 1, start, 'end')
    else return
    this.changed()
  }

  private changed() {
    this.field.focus()
    this.options.onInput(this.field.value)
  }

  private setShift(shift: ShiftState) {
    this.shift = shift
    this.updateLabels()
  }

  /** Letter keys follow Shift; the Shift key shows its state (filled = next letter, outlined text = caps lock). */
  private updateLabels() {
    for (const def of KEYS) {
      if (/^[a-z]$/.test(def.key)) {
        this.keys.get(def.key).textContent = this.shift === 'off' ? def.key : def.key.toUpperCase()
      }
    }
    const shiftKey = this.keys.get(SPECIAL.shift)
    shiftKey.style.background = this.shift === 'off' ? COLOR_KEY_SPECIAL : COLOR_KEY_ACTIVE
    shiftKey.textContent = this.shift === 'lock' ? '⇪ Caps' : '⇧ Shift'
  }
}
