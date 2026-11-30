import type { GameObjects, Scene } from 'phaser'
import { rectCorners, type CarDesign, type CarShape, type ColorSlot } from '@shared/games/cars/car-design'
import { DEFAULT_CAR_DESIGN, isCombination, type CarModel } from '@shared/games/cars/designs'
import type { PlayerColors } from '@shared/player-colors'

/** Car colors by seat, for cars without a player's colors (CPU cars, the editor's test car). */
export const CAR_COLORS = [0xd94f4f, 0x4f8fd9, 0x4fd97a, 0xe0c068, 0xb05fd9, 0x4fd9d0, 0xe08a3c, 0xe8e8e8]

const COLOR_OUTLINE = 0x000000
const COLOR_GLASS = 0x9fd3e8

/**
 * How a car is painted: a body color alone (black outline = border, the color = main, glass blue
 * = accent), or a player's colors.
 */
export type CarPaint = number | PlayerColors

/** The players' fields `carPaint` reads (the room state's `Player`). */
export interface PlayerPaintView {
  borderColor: number
  mainColor: number
  accentColor: number
}

/** A car's paint: its player's colors (picked in game selection), else its seat's color (CPU cars). */
export const carPaint = (player: PlayerPaintView | undefined, seat: number): CarPaint =>
  (player
    ? { border: player.borderColor, main: player.mainColor, accent: player.accentColor }
    : CAR_COLORS[seat % CAR_COLORS.length])

/** A paint's three colors. */
export const paintColors = (paint: CarPaint): PlayerColors =>
  (typeof paint === 'number' ? { border: COLOR_OUTLINE, main: paint, accent: COLOR_GLASS } : paint)

/** Trace one shape's outline as the current path (rects turned about their center). */
function traceShape(graphics: GameObjects.Graphics, shape: CarShape, dx: number, dy: number) {
  graphics.beginPath()
  if (shape.kind === 'line') {
    graphics.moveTo(shape.x1 + dx, shape.y1 + dy)
    graphics.lineTo(shape.x2 + dx, shape.y2 + dy)
    return
  }
  const points = shape.kind === 'polygon' ? shape.points : rectCorners(shape)
  points.forEach((point, i) => {
    if (i === 0) graphics.moveTo(point.x + dx, point.y + dy)
    else graphics.lineTo(point.x + dx, point.y + dy)
  })
  graphics.closePath()
}

/**
 * Draw a design's shapes in order into `graphics` (cleared first), each fill / stroke in the color
 * of its slot. `offset` moves them all (the car sprites: −center of mass, so the drawing lines up
 * with the body's position, which is the center of mass).
 */
export function drawCarDesign(
  graphics: GameObjects.Graphics, design: CarDesign, colors: PlayerColors, offset = { x: 0, y: 0 },
) {
  graphics.clear()
  const color = (slot: ColorSlot) => colors[slot]
  for (const shape of design.shapes) {
    if (shape.fill && shape.kind !== 'line') {
      graphics.fillStyle(color(shape.fill), 1)
      traceShape(graphics, shape, offset.x, offset.y)
      graphics.fillPath()
    }
    if (shape.stroke && shape.strokeWidth > 0) {
      graphics.lineStyle(shape.strokeWidth, color(shape.stroke), 1)
      traceShape(graphics, shape, offset.x, offset.y)
      graphics.strokePath()
    }
  }
}

/**
 * A car's shape, drawn from its design (`car-design.ts`; default: today's car) facing +x (angle 0)
 * like the physics body, centered on the body's position (its center of mass). Not added to any
 * layer. Its paint and design are kept as data `paint` / `design` (`motionBlur.ts` copies the
 * shape) and its body color as data `color` (e.g. for the explosion).
 */
export function createCarShape(scene: Scene, paint: CarPaint, design: CarDesign = DEFAULT_CAR_DESIGN): GameObjects.Container {
  const colors = paintColors(paint)
  const graphics = scene.add.graphics()
  drawCarDesign(graphics, design, colors, { x: -design.centerOfMass.x, y: -design.centerOfMass.y })
  return scene.add.container(0, 0, [graphics])
    .setData('paint', paint).setData('design', design).setData('color', colors.main)
}

/**
 * The shape of a combination's trailer, in the car's paint, or undefined for a single design. Make
 * it after the car's shape so it's drawn over it (the trailer rides on the hitch); place it on the
 * trailer's body (`CarPhysics.trailers`).
 */
export function createTrailerShape(scene: Scene, paint: CarPaint, model: CarModel): GameObjects.Container | undefined {
  return isCombination(model) ? createCarShape(scene, paint, model.trailer) : undefined
}
