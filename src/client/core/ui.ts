import { GameObjects, Scene, Types } from 'phaser'
import { PAD, PAD_FONT, type PadButton } from './pad-glyphs'

/** Shared look and widgets for the menu-style scenes (Lobby, GameSelectionRoom). */

export const COLOR_BUTTON = 0x3a8f5c
export const COLOR_BUTTON_HOVER = 0x47ab6f
export const COLOR_BUTTON_DISABLED = 0x5a5f61
/** Outline of the item the gamepad highlight is on (`core/menu-nav.ts`). */
export const COLOR_FOCUS = 0xe0c068
export const FOCUS_STROKE = 6

/** Font family of all text: the pad glyphs first (`core/pad-glyphs.ts`; they cover only their own code points). */
export const FONT_FAMILY = `${PAD_FONT}, Arial`

export const textStyle = (size: number, color = '#ffffff'): Types.GameObjects.Text.TextStyle => ({
  fontFamily: FONT_FAMILY, fontSize: size, color,
})

export const titleStyle: Types.GameObjects.Text.TextStyle = {
  fontFamily: `${PAD_FONT}, "Arial Black"`, fontSize: 72, color: '#ffffff',
  stroke: '#000000', strokeThickness: 8,
}

/**
 * A button container; not added to the display list, so it can go into a scene or a container.
 * Toggle it later with `setButtonEnabled`, relabel it with `setButtonLabel`.
 */
export const createButton = (scene: Scene, x: number, y: number, w: number, h: number, label: string,
  onClick: () => void, enabled = true) => {
  const bg = new GameObjects.Rectangle(scene, 0, 0, w, h, COLOR_BUTTON).setStrokeStyle(3, 0x000000)
  const text = new GameObjects.Text(scene, 0, 0, label, textStyle(Math.round(h * 0.45))).setOrigin(0.5)
  const button = new GameObjects.Container(scene, x, y, [bg, text])
  const isEnabled = () => button.getData('enabled') === true
  button.setData('onClick', onClick)

  bg.setInteractive()
  bg.on('pointerover', () => { if (isEnabled()) bg.setFillStyle(COLOR_BUTTON_HOVER) })
  bg.on('pointerout', () => { if (isEnabled()) bg.setFillStyle(COLOR_BUTTON); button.setScale(1) })
  bg.on('pointerdown', () => { if (isEnabled()) button.setScale(0.95) })
  bg.on('pointerup', () => {
    button.setScale(1)
    if (isEnabled()) onClick()
  })

  setButtonEnabled(button, enabled)
  return button
}

export const setButtonEnabled = (button: GameObjects.Container, enabled: boolean) => {
  const [bg, text] = button.list as [GameObjects.Rectangle, GameObjects.Text]
  button.setData('enabled', enabled).setScale(1)
  bg.setFillStyle(enabled ? COLOR_BUTTON : COLOR_BUTTON_DISABLED)
  bg.input.cursor = enabled ? 'pointer' : 'default'
  text.setAlpha(enabled ? 1 : 0.6)
}

/** Press a button from code (the gamepad highlight's A); does nothing while it's disabled. */
export const pressButton = (button: GameObjects.Container) => {
  if (button.getData('enabled') === true) (button.getData('onClick') as () => void)()
}

/** Show or hide the gamepad highlight on a button. */
export const setButtonFocused = (button: GameObjects.Container, focused: boolean) => {
  (button.list[0] as GameObjects.Rectangle).setStrokeStyle(focused ? FOCUS_STROKE : 3, focused ? COLOR_FOCUS : 0x000000)
}

const PAD_GLYPH_LIT = '#ffffff'
const PAD_GLYPH_UNLIT = '#7c878b'

/**
 * A face button hint on its own (a `PAD` glyph); "lit" (`setPadGlyphLit`) brightens it, e.g. while
 * the button is held. Not added to the display list.
 */
export const createPadGlyph = (scene: Scene, x: number, y: number, button: PadButton, radius = 18) => {
  const glyph = new GameObjects.Text(scene, x, y, PAD[button], textStyle(Math.round(radius * 2))).setOrigin(0.5)
  setPadGlyphLit(glyph, false)
  return glyph
}

export const setPadGlyphLit = (glyph: GameObjects.Text, lit: boolean) => {
  glyph.setColor(lit ? PAD_GLYPH_LIT : PAD_GLYPH_UNLIT)
}

export const setButtonLabel =(button: GameObjects.Container, label: string) => {
  (button.list[1] as GameObjects.Text).setText(label)
}

/** Look of HTML inputs placed over the game (sizes in game pixels: the DOM container is game-sized). */
export const htmlInputStyle: Partial<CSSStyleDeclaration> = {
  height: '48px',
  boxSizing: 'border-box',
  padding: '0 12px',
  font: `24px ${FONT_FAMILY}`,
  color: '#ffffff',
  background: '#262b2d',
  border: '3px solid #000000',
  outline: 'none',
}

/** An HTML button in the look of `createButton`, for HTML panels over the game. */
export const createHtmlButton = (label: string, onClick: () => void) => {
  const button = document.createElement('button')
  button.type = 'button'
  button.textContent = label
  Object.assign(button.style, {
    height: '48px',
    padding: '0 20px',
    font: `24px ${FONT_FAMILY}`,
    color: '#ffffff',
    background: '#' + COLOR_BUTTON.toString(16).padStart(6, '0'),
    border: '3px solid #000000',
    cursor: 'pointer',
  })
  button.addEventListener('click', () => { if (!button.disabled) onClick() })
  return button
}
