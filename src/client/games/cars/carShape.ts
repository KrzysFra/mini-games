import type { GameObjects, Scene } from 'phaser'
import { CAR_LENGTH, CAR_WIDTH } from '@shared/games/cars/constants'
import type { PlayerColors } from '@shared/player-colors'

/** Car colors by seat, for cars without a player's colors (CPU cars, the editor's test car). */
export const CAR_COLORS = [0xd94f4f, 0x4f8fd9, 0x4fd97a, 0xe0c068, 0xb05fd9, 0x4fd9d0, 0xe08a3c, 0xe8e8e8]

const COLOR_OUTLINE = 0x000000
const COLOR_WINDSHIELD = 0x9fd3e8
const COLOR_REAR_WINDOW = 0x6f93a3

/**
 * How a car is painted: a body color alone (black outline, the stock glass), or a player's colors
 * (border = the outline, main = the body, accent = both windows).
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

/**
 * A car's shape (body with an outline, windshield, rear window), drawn facing +x (angle 0) like
 * the physics body. Not added to any layer. Its paint is kept as data `paint` (`motionBlur.ts`
 * copies the shape) and its body color as data `color` (e.g. for the explosion).
 */
export function createCarShape(scene: Scene, paint: CarPaint): GameObjects.Container {
  const colors = typeof paint === 'number' ? undefined : paint
  const bodyColor = colors ? colors.main : paint as number
  const body = scene.add.rectangle(0, 0, CAR_LENGTH, CAR_WIDTH, bodyColor)
    .setStrokeStyle(2, colors ? colors.border : COLOR_OUTLINE)
  const windshield = scene.add.rectangle(CAR_LENGTH * 0.12, 0, CAR_LENGTH * 0.18, CAR_WIDTH * 0.75,
    colors ? colors.accent : COLOR_WINDSHIELD)
  const rearWindow = scene.add.rectangle(-CAR_LENGTH * 0.3, 0, CAR_LENGTH * 0.1, CAR_WIDTH * 0.7,
    colors ? colors.accent : COLOR_REAR_WINDOW)
  return scene.add.container(0, 0, [body, windshield, rearWindow])
    .setData('paint', paint).setData('color', bodyColor)
}
