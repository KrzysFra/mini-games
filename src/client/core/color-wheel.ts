/**
 * The color wheel players pick their colors on (game selection, `scenes/ColorPicker.ts`), as pure
 * math: a point (the left stick's absolute position, or a wheel pixel normalized to the stick's
 * range) → a color. Angle = hue, distance from the center = lightness: white at the center (and
 * anywhere inside the deadzone, so a resting stick never picks a color by accident), the pure hue
 * halfway out, black at the edge. A narrow band straight up (screen up, y = -1) is gray: white →
 * gray → black. The rest of the circle, clockwise from that band, is hue 0..360.
 */

/** Stick travel (0..1) that still counts as the center: white. */
export const WHEEL_DEADZONE = 0.2
/** Half the angle (radians) of the gray band straight up. */
export const GRAY_BAND_HALF_ANGLE = 6 * Math.PI / 180

const TAU = Math.PI * 2

/** Distance out (0 = the deadzone's edge, 1 = the wheel's edge) of a point; < 0 = in the deadzone. */
export const wheelDistance = (x: number, y: number) =>
  (Math.min(1, Math.hypot(x, y)) - WHEEL_DEADZONE) / (1 - WHEEL_DEADZONE)

/** A point's angle clockwise from straight up, 0..2π (screen coordinates: +y down). */
const angleFromUp = (x: number, y: number) => {
  const a = Math.atan2(x, -y)
  return a < 0 ? a + TAU : a
}

/** 0xRRGGBB from HSL (hue in degrees, saturation and lightness 0..1). */
export const hslToRgb = (hue: number, saturation: number, lightness: number) => {
  const c = (1 - Math.abs(2 * lightness - 1)) * saturation
  const h = (((hue % 360) + 360) % 360) / 60
  const x = c * (1 - Math.abs((h % 2) - 1))
  const [r, g, b] = h < 1 ? [c, x, 0] : h < 2 ? [x, c, 0] : h < 3 ? [0, c, x]
    : h < 4 ? [0, x, c] : h < 5 ? [x, 0, c] : [c, 0, x]
  const m = lightness - c / 2
  const byte = (v: number) => Math.max(0, Math.min(255, Math.round((v + m) * 255)))
  return (byte(r) << 16) | (byte(g) << 8) | byte(b)
}

/** The color at a point of the wheel (x, y in stick units: the wheel's edge at distance 1). */
export const wheelColor = (x: number, y: number) => {
  const t = wheelDistance(x, y)
  if (t <= 0) return 0xffffff
  const lightness = 1 - t
  const a = angleFromUp(x, y)
  if (a < GRAY_BAND_HALF_ANGLE || a > TAU - GRAY_BAND_HALF_ANGLE) return hslToRgb(0, 0, lightness)
  const hue = (a - GRAY_BAND_HALF_ANGLE) / (TAU - 2 * GRAY_BAND_HALF_ANGLE) * 360
  return hslToRgb(hue, 1, lightness)
}

/** HSL (hue in degrees, saturation and lightness 0..1) of 0xRRGGBB. */
export const rgbToHsl = (color: number) => {
  const r = (color >> 16) / 255, g = ((color >> 8) & 0xff) / 255, b = (color & 0xff) / 255
  const max = Math.max(r, g, b), min = Math.min(r, g, b)
  const lightness = (max + min) / 2
  const c = max - min
  if (c === 0) return { hue: 0, saturation: 0, lightness }
  const saturation = c / (1 - Math.abs(2 * lightness - 1))
  const h = max === r ? ((g - b) / c + 6) % 6 : max === g ? (b - r) / c + 2 : (r - g) / c + 4
  return { hue: h * 60, saturation, lightness }
}

/** Colors less saturated than this sit on the gray band (`wheelStickFor`). */
const GRAY_SATURATION = 0.15

/**
 * The stick position whose wheel color is closest to a color (any color, not only the wheel's): its
 * hue's angle (the gray band for grayish ones) at its lightness's distance; white = the center.
 */
export const wheelStickFor = (color: number) => {
  const { hue, saturation, lightness } = rgbToHsl(color)
  const m = WHEEL_DEADZONE + (1 - lightness) * (1 - WHEEL_DEADZONE)
  const a = saturation < GRAY_SATURATION ? 0
    : GRAY_BAND_HALF_ANGLE + hue / 360 * (TAU - 2 * GRAY_BAND_HALF_ANGLE)
  return { x: Math.sin(a) * m, y: -Math.cos(a) * m }
}

/**
 * Where a stick position is on a drawn wheel (offset from its center), its colored ring from `inner`
 * (the deadzone's edge) to `outer`; undefined inside the deadzone (the center: white).
 */
export const wheelOffset = (x: number, y: number, inner: number, outer: number) => {
  const t = wheelDistance(x, y)
  if (t <= 0) return undefined
  const length = Math.hypot(x, y)
  const radius = inner + t * (outer - inner)
  return { x: x / length * radius, y: y / length * radius }
}

/**
 * The inverse of `wheelOffset` for drawing: a drawn wheel's offset → the stick position that
 * picks the color there (inside `inner` = the center).
 */
export const wheelStickAt = (dx: number, dy: number, inner: number, outer: number) => {
  const r = Math.hypot(dx, dy)
  if (r <= inner) return { x: 0, y: 0 }
  const m = WHEEL_DEADZONE + (r - inner) / (outer - inner) * (1 - WHEEL_DEADZONE)
  return { x: dx / r * m, y: dy / r * m }
}
