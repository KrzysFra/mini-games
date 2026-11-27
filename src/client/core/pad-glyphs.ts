/**
 * The face buttons as positional glyphs: four circles in a diamond, the button's one filled
 * (A bottom, B right, X left, Y top), so players don't need to know the letters. Characters of the
 * `PadGlyphs` font (public/fonts/pad-glyphs.otf, built by `npm run build:glyphs`), usable in any
 * Phaser or HTML text whose font lists `FONT_FAMILY` (`core/ui.ts`): `Press ${PAD.A} to join`.
 * Player-facing text never names these buttons by letter.
 */
export const PAD = {
  A: String.fromCodePoint(0xe000),
  B: String.fromCodePoint(0xe001),
  X: String.fromCodePoint(0xe002),
  Y: String.fromCodePoint(0xe003),
} as const

export type PadButton = keyof typeof PAD

/**
 * The D-pad directions, same font: a cross, the pressed arm filled (e.g. `${DPAD.left} ${DPAD.right}: change game`).
 * Not used yet.
 */
export const DPAD = {
  up: String.fromCodePoint(0xe004),
  right: String.fromCodePoint(0xe005),
  down: String.fromCodePoint(0xe006),
  left: String.fromCodePoint(0xe007),
} as const

export type DpadDirection = keyof typeof DPAD

export const PAD_FONT = 'PadGlyphs'

/**
 * Load the font before the game starts: Phaser draws a text once when it's created, so a glyph drawn
 * before the font is there stays wrong. Only the glyphs' code points use it (`unicodeRange`).
 */
export const loadPadGlyphFont = async () => {
  try {
    const font = new FontFace(PAD_FONT, 'url(fonts/pad-glyphs.otf)', { unicodeRange: 'U+E000-E007' })
    document.fonts.add(font)
    await font.load()
  } catch (e) {
    console.warn('Pad glyph font failed to load', e)
  }
}
