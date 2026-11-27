import type { Scene } from 'phaser'

/** The look of the ground every car game shares: dirt, and asphalt roads with edge lines and center lines. */

export const COLOR_DIRT = 0x6b4f33
export const COLOR_ROAD = 0x3a3d42
/** Lane roads' lanes alternate between COLOR_ROAD (the two by the center line) and this, counted from the center out. */
export const COLOR_ROAD_LANE_ALT = 0x474a50
export const COLOR_ROAD_EDGE = 0xe8e8e8
export const COLOR_ROAD_CENTER = 0xe0c068
/**
 * The dirt texture is drawn at `DIRT_TEXTURE_SIZE` pixels and repeats every `DIRT_TILE` world units
 * (a TileSprite with `DIRT_TILE_SCALE`): finer than the texture's own pixels, still crisp.
 */
const DIRT_TEXTURE_SIZE = 256
export const DIRT_TILE = 115.2
export const DIRT_TILE_SCALE = DIRT_TILE / DIRT_TEXTURE_SIZE
export const DIRT_TEXTURE = 'cars-dirt'
/** Edge lines: this thick, this far in from the road's edge. */
export const EDGE_LINE_WIDTH = 3.6
export const EDGE_LINE_INSET = 5.4
/** Dashed center line: one dash of DASH_LENGTH × DASH_WIDTH every DASH_SPACING. */
export const DASH_LENGTH = 45
export const DASH_WIDTH = 3.6
export const DASH_SPACING = 90
/**
 * Lane roads (`LANE_WIDTH` lanes, car-arena-race's `road` pieces) have finer markings: edge lines this thick,
 * this far in, and no lane lines, only a double yellow center line: two lines LANE_CENTER_LINE_WIDTH thick,
 * LANE_CENTER_LINE_GAP apart.
 */
export const LANE_EDGE_LINE_WIDTH = 2
export const LANE_EDGE_LINE_INSET = 2
export const LANE_CENTER_LINE_WIDTH = 2
export const LANE_CENTER_LINE_GAP = 0

/**
 * Make sure the game has the tileable dirt texture (`DIRT_TEXTURE`): brown with speckles from a
 * fixed pattern (same look every time).
 */
export function ensureDirtTexture(scene: Scene) {
  if (scene.textures.exists(DIRT_TEXTURE)) return
  const g = scene.make.graphics({}, false)
  g.fillStyle(COLOR_DIRT).fillRect(0, 0, DIRT_TEXTURE_SIZE, DIRT_TEXTURE_SIZE)
  const speckles = [0x5a4129, 0x7d6042, 0x4e3823, 0x86694a]
  let seed = 12345
  const next = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648
  for (let i = 0; i < 260; i++) {
    const size = 3 + next() * 7
    g.fillStyle(speckles[i % speckles.length])
      .fillRect(Math.floor(next() * (DIRT_TEXTURE_SIZE - size)), Math.floor(next() * (DIRT_TEXTURE_SIZE - size)), size, size)
  }
  g.generateTexture(DIRT_TEXTURE, DIRT_TEXTURE_SIZE, DIRT_TEXTURE_SIZE)
  g.destroy()
}
