import type { GameObjects, Scene } from 'phaser'
import { CAR_LENGTH, CAR_WIDTH } from '@shared/games/cars/constants'

/** Player car colors, by seat: the same for everyone. */
export const CAR_COLORS = [0xd94f4f, 0x4f8fd9, 0x4fd97a, 0xe0c068, 0xb05fd9, 0x4fd9d0, 0xe08a3c, 0xe8e8e8]

/**
 * A car's shape (body with a black outline, windshield, rear window), drawn facing +x (angle 0)
 * like the physics body. Not added to any layer. Its color is kept as data `color` (`motionBlur.ts`
 * copies the shape).
 */
export function createCarShape(scene: Scene, color: number): GameObjects.Container {
  const body = scene.add.rectangle(0, 0, CAR_LENGTH, CAR_WIDTH, color).setStrokeStyle(2, 0x000000)
  const windshield = scene.add.rectangle(CAR_LENGTH * 0.12, 0, CAR_LENGTH * 0.18, CAR_WIDTH * 0.75, 0x9fd3e8)
  const rearWindow = scene.add.rectangle(-CAR_LENGTH * 0.3, 0, CAR_LENGTH * 0.1, CAR_WIDTH * 0.7, 0x6f93a3)
  return scene.add.container(0, 0, [body, windshield, rearWindow]).setData('color', color)
}
