import type { Geom, Scene } from 'phaser'
import { ROAD_WIDTH } from '@shared/games/car-arena-race/arena'
import {
  COLOR_ROAD, COLOR_ROAD_CENTER, COLOR_ROAD_EDGE, DASH_LENGTH, DASH_SPACING, DASH_WIDTH, DIRT_TEXTURE, DIRT_TILE, DIRT_TILE_SCALE,
  EDGE_LINE_INSET, EDGE_LINE_WIDTH, ensureDirtTexture,
} from '../cars/ground'

/**
 * Draw the arena's ground once (the camera never moves): dirt over `view`, and the crossroads at
 * the origin (`arena.ts`), two roads drawn out past the view's edges. Each arm has its edge lines
 * (meeting at the corners) and a dashed center line; the crossing itself is plain asphalt.
 */
export function drawCrossroads(scene: Scene, view: Geom.Rectangle) {
  ensureDirtTexture(scene)
  // A tile of margin all round; the pattern stays fixed to the world
  const x = Math.floor(view.x / DIRT_TILE - 1) * DIRT_TILE
  const y = Math.floor(view.y / DIRT_TILE - 1) * DIRT_TILE
  scene.add.tileSprite(x, y, view.width + DIRT_TILE * 3, view.height + DIRT_TILE * 3, DIRT_TEXTURE)
    .setOrigin(0).setTileScale(DIRT_TILE_SCALE)

  const half = ROAD_WIDTH / 2
  /** How far out (from the origin) the roads are drawn: past every edge of the view. */
  const reach = Math.max(Math.abs(view.left), Math.abs(view.right), Math.abs(view.top), Math.abs(view.bottom)) + half
  const g = scene.add.graphics()
  g.fillStyle(COLOR_ROAD)
    .fillRect(-reach, -half, 2 * reach, ROAD_WIDTH)
    .fillRect(-half, -reach, ROAD_WIDTH, 2 * reach)

  // Edge lines: along each arm, from the corner where it meets the crossing road's line, outward
  const line = half - EDGE_LINE_INSET
  const lineStart = line - EDGE_LINE_WIDTH / 2
  const lineLength = reach - lineStart
  g.fillStyle(COLOR_ROAD_EDGE)
  for (const side of [-1, 1]) {
    for (const end of [-1, 1]) {
      const along = end > 0 ? lineStart : -reach
      // East/west arms (horizontal lines), then north/south arms (vertical lines)
      g.fillRect(along, side * line - EDGE_LINE_WIDTH / 2, lineLength, EDGE_LINE_WIDTH)
      g.fillRect(side * line - EDGE_LINE_WIDTH / 2, along, EDGE_LINE_WIDTH, lineLength)
    }
  }

  // Center dashes on every arm, the first half a spacing out from the crossing
  g.fillStyle(COLOR_ROAD_CENTER)
  for (let s = half + DASH_SPACING / 2; s - DASH_LENGTH / 2 < reach; s += DASH_SPACING) {
    for (const end of [-1, 1]) {
      const center = end * s
      g.fillRect(center - DASH_LENGTH / 2, -DASH_WIDTH / 2, DASH_LENGTH, DASH_WIDTH)
      g.fillRect(-DASH_WIDTH / 2, center - DASH_LENGTH / 2, DASH_WIDTH, DASH_LENGTH)
    }
  }
}
