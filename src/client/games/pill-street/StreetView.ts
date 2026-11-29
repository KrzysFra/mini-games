import type { GameObjects, Scene } from 'phaser'
import { BACK_WALL_Y, DEPTH_SCALE, FIELD_DEPTH, FIELD_WIDTH } from '@shared/games/pill-street/constants'
import { depthOrder, toScreen } from '@shared/games/pill-street/projection'
import type { Prop } from '@shared/games/pill-street/world'

/**
 * pill-street's backdrop and props, in the oblique projection (`projection.ts`): the back wall's
 * facade (upright, so drawn at full height above its foot at `BACK_WALL_Y`), a sidewalk, the street
 * and a front sidewalk, all flat ground squashed by `DEPTH_SCALE`; and the props as boxes (a top face
 * squashed like the ground, a front face at full height), each a separate object depth-sorted with the
 * characters by its footprint's center.
 */

/** Ground bands, by field depth. */
const BACK_CURB_Y = 800
const FRONT_CURB_Y = 1790
const CENTER_LINE_Y = 1300
const COLOR_BRICK = 0x8c4a3a
const COLOR_MORTAR = 0x6b3528
const COLOR_WALL_BASE = 0x3d2a24
const COLOR_WINDOW = 0x24344a
const COLOR_WINDOW_LIT = 0xe8c66a
const COLOR_FRAME = 0xcfc3b0
const COLOR_SIDEWALK = 0xa8a39a
const COLOR_SLAB_LINE = 0x8d877d
const COLOR_CURB_TOP = 0xc9c4ba
const COLOR_CURB_FACE = 0x726d64
const COLOR_ASPHALT = 0x575a60
const COLOR_LINE = 0xe8d27a

/** Deterministic noise for the asphalt's speckles (the same street on every client). */
const hash = (n: number) => {
  let h = Math.imul(n ^ 0x9e3779b9, 0x85ebca6b)
  h ^= h >>> 13
  h = Math.imul(h, 0xc2b2ae35)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

/** Screen y of a field depth on the ground. */
const sy = (y: number) => y * DEPTH_SCALE

export class StreetView {
  private readonly ground: GameObjects.Graphics
  private readonly props: GameObjects.Graphics[] = []

  constructor(scene: Scene, groundLayer: GameObjects.Layer, actorLayer: GameObjects.Layer, props: readonly Prop[]) {
    this.ground = scene.add.graphics()
    groundLayer.add(this.ground)
    this.drawGround()
    for (const prop of props) {
      const g = scene.add.graphics()
      const foot = toScreen(prop.x, prop.y)
      g.setPosition(foot.x, foot.y).setDepth(depthOrder(prop.y))
      drawProp(g, prop)
      actorLayer.add(g)
      this.props.push(g)
    }
  }

  private drawGround() {
    const g = this.ground
    const width = FIELD_WIDTH
    const wallFoot = sy(BACK_WALL_Y)

    // The street
    g.fillStyle(COLOR_ASPHALT, 1).fillRect(0, sy(BACK_CURB_Y), width, sy(FRONT_CURB_Y) - sy(BACK_CURB_Y))
    for (let i = 0; i < 2600; i++) {
      const x = hash(i * 3) * width
      const y = sy(BACK_CURB_Y) + hash(i * 3 + 1) * (sy(FRONT_CURB_Y) - sy(BACK_CURB_Y))
      const light = hash(i * 3 + 2) > 0.5
      g.fillStyle(light ? 0x6c7077 : 0x45484d, 0.8).fillRect(x, y, 3, 2)
    }
    // Dashed center line: squashed in depth like everything on the ground
    for (let x = 40; x < width; x += 240) {
      g.fillStyle(COLOR_LINE, 0.85).fillRect(x, sy(CENTER_LINE_Y - 8), 140, 16 * DEPTH_SCALE)
    }
    // Faint lane edge lines
    g.fillStyle(0xdedede, 0.35).fillRect(0, sy(BACK_CURB_Y + 40), width, 3)
    g.fillStyle(0xdedede, 0.35).fillRect(0, sy(FRONT_CURB_Y - 40), width, 3)

    // Sidewalks: slabs 120 wide and 120 deep (so squashed into flat rectangles), then the curbs
    this.drawSidewalk(BACK_WALL_Y, BACK_CURB_Y)
    this.drawSidewalk(FRONT_CURB_Y, FIELD_DEPTH)
    // The back curb: its top on the sidewalk's edge, its face dropping to the street
    g.fillStyle(COLOR_CURB_TOP, 1).fillRect(0, sy(BACK_CURB_Y) - 6, width, 6)
    g.fillStyle(COLOR_CURB_FACE, 1).fillRect(0, sy(BACK_CURB_Y), width, 7)
    // The front curb: we see its top only (its face looks away from us)
    g.fillStyle(COLOR_CURB_TOP, 1).fillRect(0, sy(FRONT_CURB_Y) - 3, width, 7)

    this.drawWall(wallFoot)
    // The wall's shadow on the sidewalk
    for (let i = 0; i < 6; i++) g.fillStyle(0x000000, 0.07).fillRect(0, wallFoot, width, 6 + i * 6)
  }

  private drawSidewalk(fromY: number, toY: number) {
    const g = this.ground
    g.fillStyle(COLOR_SIDEWALK, 1).fillRect(0, sy(fromY), FIELD_WIDTH, sy(toY) - sy(fromY))
    g.lineStyle(2, COLOR_SLAB_LINE, 1)
    for (let y = fromY + 120; y < toY; y += 120) g.lineBetween(0, sy(y), FIELD_WIDTH, sy(y))
    for (let x = 60; x < FIELD_WIDTH; x += 120) g.lineBetween(x, sy(fromY), x, sy(toY))
  }

  /** The back wall's facade, from the top of the screen down to its foot. */
  private drawWall(foot: number) {
    const g = this.ground
    g.fillStyle(COLOR_BRICK, 1).fillRect(0, 0, FIELD_WIDTH, foot)
    // Bricks: rows of 14 px, every other row offset by half a brick
    g.lineStyle(2, COLOR_MORTAR, 0.8)
    for (let row = 0, y = foot - 14; y > 0; row++, y -= 14) {
      g.lineBetween(0, y, FIELD_WIDTH, y)
      for (let x = (row % 2) * 24; x < FIELD_WIDTH; x += 48) g.lineBetween(x, y, x, y + 14)
    }
    // Windows (some lit) and doors, standing on the wall
    for (let i = 0; i < 8; i++) {
      const x = 90 + i * 240
      if (i === 2 || i === 6) {
        // A door down to the sidewalk, with a step
        g.fillStyle(0x2a1f1a, 1).fillRect(x, foot - 118, 76, 118)
        g.lineStyle(4, COLOR_FRAME, 1).strokeRect(x, foot - 118, 76, 118)
        g.fillStyle(COLOR_WINDOW_LIT, 0.9).fillRect(x + 12, foot - 106, 52, 26)
        g.fillStyle(0xd8c08a, 1).fillCircle(x + 62, foot - 58, 4)
        g.fillStyle(COLOR_CURB_TOP, 1).fillRect(x - 10, foot - 6, 96, 6)
        continue
      }
      const lit = hash(i + 100) > 0.55
      g.fillStyle(lit ? COLOR_WINDOW_LIT : COLOR_WINDOW, 1).fillRect(x, 26, 96, 70)
      g.lineStyle(5, COLOR_FRAME, 1).strokeRect(x, 26, 96, 70)
      g.lineStyle(3, COLOR_FRAME, 1).lineBetween(x + 48, 26, x + 48, 96)
      g.fillStyle(COLOR_FRAME, 1).fillRect(x - 8, 96, 112, 7)
    }
    // A dark plinth at its foot
    g.fillStyle(COLOR_WALL_BASE, 1).fillRect(0, foot - 12, FIELD_WIDTH, 12)
  }

  destroy() {
    this.ground.destroy()
    for (const prop of this.props) prop.destroy()
    this.props.length = 0
  }
}

/**
 * One prop as an upright box in the projection, around its footprint's center (the graphics'
 * origin): the front face at full height down to the front edge, the top face squashed above it.
 * A box's sides face along x, which this projection doesn't show (no shear): only top and front.
 */
function drawProp(g: GameObjects.Graphics, prop: Prop) {
  const halfW = prop.width / 2
  const back = -prop.depth / 2 * DEPTH_SCALE
  const front = prop.depth / 2 * DEPTH_SCALE
  const h = prop.height

  // Contact shadow on the ground, a little larger than the footprint
  g.fillStyle(0x000000, 0.28).fillRect(-halfW - 4, back + 2, prop.width + 8, front - back + 6)

  if (prop.kind === 'post') {
    // A lamp post: a slim pole with a lamp on top
    g.fillStyle(0x2f3a36, 1).fillRect(-halfW * 0.4, front - h, halfW * 0.8, h)
    g.fillStyle(0x45534d, 1).fillRect(-halfW * 0.4, front - h, halfW * 0.25, h)
    g.fillStyle(0x2f3a36, 1).fillRect(-halfW, front - 18, prop.width, 18)
    g.fillStyle(0x2f3a36, 1).fillRect(-4, front - h - 6, 50, 8)
    g.fillStyle(0xfff0b8, 1).fillEllipse(40, front - h + 6, 26, 12)
    g.lineStyle(2, 0x1d2421, 1).strokeRect(-halfW * 0.4, front - h, halfW * 0.8, h)
    return
  }

  const [topColor, frontColor, edge] = prop.kind === 'bench'
    ? [0x9c6b3e, 0x6e4626, 0x3e2714]
    : [0xc9964f, 0xa0723a, 0x5a3c18]

  // Front face (a bench's is just its seat board, its legs under it)
  const faceHeight = prop.kind === 'bench' ? 10 : h
  if (prop.kind === 'bench') {
    g.fillStyle(0x2b2b2b, 1).fillRect(-halfW + 14, front - h + 10, 12, h - 10).fillRect(halfW - 26, front - h + 10, 12, h - 10)
    g.fillStyle(0x1e1e1e, 1).fillRect(-halfW + 14, back - 2, 12, 4).fillRect(halfW - 26, back - 2, 12, 4)
  }
  g.fillStyle(frontColor, 1).fillRect(-halfW, front - h, prop.width, faceHeight)
  // Top face (the footprint, squashed, lifted by the height)
  g.fillStyle(topColor, 1).fillRect(-halfW, back - h, prop.width, front - back)
  if (prop.kind === 'crate') {
    // Planks on the front, a cross brace, and the top's planks
    g.lineStyle(2, edge, 0.7)
    for (let y = front - h + h / 3; y < front - 2; y += h / 3) g.lineBetween(-halfW, y, halfW, y)
    g.lineStyle(5, edge, 0.55).lineBetween(-halfW + 6, front - 6, halfW - 6, front - h + 6)
    g.lineStyle(2, edge, 0.5)
    for (let x = -halfW + prop.width / 4; x < halfW - 1; x += prop.width / 4) g.lineBetween(x, back - h, x, front - h)
  } else {
    // A bench: slats on top, legs under the seat
    g.lineStyle(2, edge, 0.6)
    for (let y = back - h + (front - back) / 3; y < front - h; y += (front - back) / 3) g.lineBetween(-halfW, y, halfW, y)
  }
  // Edges: top's front edge highlight, outline
  g.lineStyle(2, 0xffffff, 0.25).lineBetween(-halfW, front - h, halfW, front - h)
  g.lineStyle(2.5, edge, 1).strokeRect(-halfW, back - h, prop.width, front - back + faceHeight)
}
