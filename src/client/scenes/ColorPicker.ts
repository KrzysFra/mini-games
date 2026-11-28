import { GameObjects, Scene } from 'phaser'
import { wheelColor, wheelDistance, wheelOffset, wheelStickAt, wheelStickFor } from '@core/color-wheel'

/**
 * The wheel's colored ring: from the deadzone's edge to its outer edge. Inside it the wheel is
 * transparent, showing the color square (64 + its 6 px border: half-diagonal ≈ 49.5) and its preview.
 */
export const WHEEL_INNER_RADIUS = 52
export const WHEEL_OUTER_RADIUS = 100
const MARKER_RADIUS = 9
/** How far (stick units) the stick must move from where it was when a color opened before it picks. */
const STICK_MOVE_THRESHOLD = 0.1
/** Above the player bars (the wheel overlaps its neighbors). */
const PICKER_DEPTH = 10

const TEXTURE_KEY = 'color-wheel'

/** The wheel's texture, made once per game from the same math the stick uses (`core/color-wheel.ts`). */
const wheelTexture = (scene: Scene) => {
  if (scene.textures.exists(TEXTURE_KEY)) return TEXTURE_KEY
  const size = WHEEL_OUTER_RADIUS * 2
  const texture = scene.textures.createCanvas(TEXTURE_KEY, size, size)
  const context = texture.getContext()
  const image = context.createImageData(size, size)
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      const dx = px + 0.5 - WHEEL_OUTER_RADIUS
      const dy = py + 0.5 - WHEEL_OUTER_RADIUS
      const r = Math.hypot(dx, dy)
      if (r > WHEEL_OUTER_RADIUS) continue
      const stick = wheelStickAt(dx, dy, WHEEL_INNER_RADIUS, WHEEL_OUTER_RADIUS)
      const color = wheelColor(stick.x, stick.y)
      const i = (py * size + px) * 4
      image.data[i] = color >> 16
      image.data[i + 1] = (color >> 8) & 0xff
      image.data[i + 2] = color & 0xff
      // Soft edges, outside and around the transparent center
      image.data[i + 3] = Math.round(255 * Math.max(0, Math.min(1, WHEEL_OUTER_RADIUS - r + 0.5, r - WHEEL_INNER_RADIUS + 0.5)))
    }
  }
  context.putImageData(image, 0, 0)
  texture.refresh()
  return TEXTURE_KEY
}

/**
 * A color wheel around a player's color square (game selection, X): the left stick's absolute
 * position picks the color (angle = hue, distance = lightness, `core/color-wheel.ts`), shown by a
 * marker on the wheel. Each color opens (`start`) with the previous one selected, and the
 * selection only changes once the stick moves: back in the deadzone (let go) it stays. The scene
 * confirms (A) or cancels (B) and destroys it.
 */
export class ColorPicker {
  private wheel: GameObjects.Image
  private outline: GameObjects.Graphics
  private marker: GameObjects.Arc
  /** The selected color. */
  color = 0xffffff
  /** The stick when this color opened: the selection follows the stick only once it moved away from it. */
  private anchor = { x: 0, y: 0 }
  private following = false

  constructor(scene: Scene, private x: number, private y: number) {
    this.wheel = scene.add.image(x, y, wheelTexture(scene)).setDepth(PICKER_DEPTH)
    this.outline = scene.add.graphics().setDepth(PICKER_DEPTH)
    this.marker = scene.add.circle(x, y, MARKER_RADIUS).setStrokeStyle(3, 0x000000)
      .setDepth(PICKER_DEPTH + 1).setVisible(false)
    this.moveTo(x, y)
  }

  /** Open a color: `color` is selected (its marker where it is on the wheel) until the stick moves. */
  start(color: number, stickX: number, stickY: number) {
    this.color = color
    this.anchor = { x: stickX, y: stickY }
    this.following = false
    const stick = wheelStickFor(color)
    this.placeMarker(stick.x, stick.y)
  }

  /** Follow the stick (x, y = left stick axes, +y down) once it moved; returns the selected color. */
  update(stickX: number, stickY: number) {
    if (!this.following && Math.hypot(stickX - this.anchor.x, stickY - this.anchor.y) > STICK_MOVE_THRESHOLD) {
      this.following = true
    }
    if (this.following && wheelDistance(stickX, stickY) > 0) {
      this.color = wheelColor(stickX, stickY)
      this.placeMarker(stickX, stickY)
    }
    return this.color
  }

  /** The wheel follows its square to another bar. */
  moveTo(x: number, y: number) {
    const dx = x - this.x
    const dy = y - this.y
    this.x = x
    this.y = y
    this.wheel.setPosition(x, y)
    this.outline.clear().lineStyle(3, 0x000000).strokeCircle(x, y, WHEEL_OUTER_RADIUS)
      .strokeCircle(x, y, WHEEL_INNER_RADIUS)
    this.marker.setPosition(this.marker.x + dx, this.marker.y + dy)
  }

  private placeMarker(stickX: number, stickY: number) {
    const offset = wheelOffset(stickX, stickY, WHEEL_INNER_RADIUS, WHEEL_OUTER_RADIUS)
    this.marker.setVisible(!!offset)
    if (!offset) return
    this.marker.setPosition(this.x + offset.x, this.y + offset.y)
      .setFillStyle(this.color)
      // Dark colors: a light outline so the marker stays visible
      .setStrokeStyle(3, luminance(this.color) < 0.35 ? 0xffffff : 0x000000)
  }

  destroy() {
    this.wheel.destroy()
    this.outline.destroy()
    this.marker.destroy()
  }
}

const luminance = (color: number) =>
  (0.299 * (color >> 16) + 0.587 * ((color >> 8) & 0xff) + 0.114 * (color & 0xff)) / 255
