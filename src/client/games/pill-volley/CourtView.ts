import type { GameObjects, Math as PMath, Scene } from 'phaser'
import {
  COURT_HALF_LENGTH, COURT_HALF_WIDTH, NET_HALF_SPAN, NET_HEIGHT, RUNOFF_BACK, VOLLEY_VIEW,
} from '@shared/games/pill-volley/constants'
import { project } from '@shared/games/pill-street/projection'

/**
 * pill-volley's beach, drawn through the court's oblique projection (`VOLLEY_VIEW`): sky, sea and surf
 * behind the court (upright, at the top of the screen), the sand (flat, squashed and sheared like all
 * ground), the court's tape lines, palms and beach things round it, and the net (its own object, drawn
 * between the far team and the near one: with the shear the viewer looks from the left, so things
 * right of the net are behind it).
 */

/** Plain points as Phaser's polygon points (it only reads x and y). */
const v = (points: { x: number, y: number }[]) => points as unknown as PMath.Vector2[]
const COLOR_SKY_TOP = 0x5fb4ea
const COLOR_SKY_LOW = 0xbfe6f4
const COLOR_SUN = 0xfff4c8
const COLOR_SEA_FAR = 0x1f7fa8
const COLOR_SEA_NEAR = 0x3cc2c8
const COLOR_FOAM = 0xf4fbf8
const COLOR_SAND = 0xeccd92
const COLOR_SAND_WET = 0xc9a874
const COLOR_SAND_DARK = 0xd6b277
const COLOR_SAND_LIGHT = 0xf7deaa
const COLOR_TAPE = 0x2b6fd6
const COLOR_TAPE_EDGE = 0x1a4a96
const COLOR_POST = 0xe9ecef
const COLOR_POST_SHADE = 0xaab3bb
const COLOR_NET = 0x1d2733
const COLOR_NET_TAPE = 0xf6f7f2

/** Deterministic noise (the same beach on every client). */
const hash = (n: number) => {
  let h = Math.imul(n ^ 0x9e3779b9, 0x85ebca6b)
  h ^= h >>> 13
  h = Math.imul(h, 0xc2b2ae35)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

const p = { x: 0, y: 0 }
/** Screen point of a field point (copied out). */
const at = (x: number, y: number, z = 0) => {
  project(VOLLEY_VIEW, x, y, z, p)
  return { x: p.x, y: p.y }
}

/** Screen y of the shoreline: the far edge of the sand. */
export const SHORE_Y = at(0, -COURT_HALF_WIDTH - RUNOFF_BACK - 120).y

export class CourtView {
  private readonly objects: GameObjects.GameObject[] = []

  constructor(scene: Scene, groundLayer: GameObjects.Layer, backLayer: GameObjects.Layer, netLayer: GameObjects.Layer) {
    const { width, height } = scene.scale
    // Everything here is still: drawn once into textures (thousands of sand grains would otherwise
    // be drawn again every frame), kept for the next game
    const bake = (key: string, layer: GameObjects.Layer, draw: (g: GameObjects.Graphics) => void) => {
      if (!scene.textures.exists(key)) {
        const g = scene.make.graphics({}, false)
        draw(g)
        g.generateTexture(key, width, height)
        g.destroy()
      }
      const image = scene.add.image(0, 0, key).setOrigin(0, 0)
      layer.add(image)
      this.objects.push(image)
      return image
    }

    bake('pill-volley-beach', groundLayer, g => {
      this.drawBackdrop(g, width)
      this.drawSand(g, width, height)
      this.drawCourt(g)
    })
    // Palms and beach things, all behind the run-off's far edge or off to its sides (so no pill
    // ever stands behind one): drawn before everything standing
    bake('pill-volley-props', backLayer, g => {
      drawPalm(g, at(-600, -800), 1.05, -0.14)
      drawPalm(g, at(-440, -770), 0.8, 0.1)
      drawPalm(g, at(1050, -810), 1.1, 0.16)
      drawUmbrella(g, at(-1020, 380), 0xff6b4a)
      drawUmbrella(g, at(1060, -560), 0x22b8c9)
      drawTowel(g, at(-1060, 470), 0x22b8c9)
      drawCooler(g, at(980, -450))
    }).setDepth(-10_000)
    bake('pill-volley-net', netLayer, drawNet)
  }

  private drawBackdrop(g: GameObjects.Graphics, width: number) {
    const horizon = SHORE_Y - 92
    // Sky: a vertical gradient in bands, the sun low on the right
    const bands = 90
    for (let i = 0; i < bands; i++) {
      const t = i / (bands - 1)
      g.fillStyle(lerpColor(COLOR_SKY_TOP, COLOR_SKY_LOW, t), 1).fillRect(0, (horizon * i) / bands, width, horizon / bands + 1)
    }
    g.fillStyle(COLOR_SUN, 0.18).fillCircle(1540, horizon - 40, 120)
    g.fillStyle(COLOR_SUN, 0.35).fillCircle(1540, horizon - 40, 70)
    g.fillStyle(COLOR_SUN, 1).fillCircle(1540, horizon - 40, 40)
    // Clouds
    for (const [cx, cy, s] of [[260, 70, 1], [700, 40, 0.7], [1180, 95, 0.85], [1800, 55, 0.6]]) {
      g.fillStyle(0xffffff, 0.85)
      g.fillEllipse(cx, cy, 150 * s, 38 * s).fillEllipse(cx - 45 * s, cy + 8 * s, 90 * s, 30 * s).fillEllipse(cx + 50 * s, cy + 6 * s, 110 * s, 34 * s)
    }
    // A far island
    g.fillStyle(0x4f8f96, 0.7).fillEllipse(420, horizon + 2, 360, 46)
    g.fillStyle(0x5f9fa3, 0.6).fillEllipse(520, horizon + 4, 200, 30)

    // The sea: darker far, lighter and greener near the shore, with wave lines
    const seaBands = 40
    for (let i = 0; i < seaBands; i++) {
      const t = i / (seaBands - 1)
      const y0 = horizon + ((SHORE_Y - horizon) * i) / seaBands
      g.fillStyle(lerpColor(COLOR_SEA_FAR, COLOR_SEA_NEAR, t), 1).fillRect(0, y0, width, (SHORE_Y - horizon) / seaBands + 1)
    }
    g.fillStyle(0xffffff, 0.35)
    for (let i = 0; i < 90; i++) {
      const x = hash(i * 5) * width
      const y = horizon + 6 + hash(i * 5 + 1) * (SHORE_Y - horizon - 16)
      const w = 14 + hash(i * 5 + 2) * 40 * ((y - horizon) / (SHORE_Y - horizon) + 0.3)
      g.fillRect(x, y, w, 2)
    }
    // Surf: a wavy band of foam along the shore, wet sand under it
    g.fillStyle(COLOR_SAND_WET, 1).fillRect(0, SHORE_Y - 4, width, 22)
    g.fillStyle(COLOR_FOAM, 0.95)
    for (let x = -20; x < width + 40; x += 36) {
      const wobble = hash(x + 7) * 6
      g.fillEllipse(x, SHORE_Y - 2 + wobble * 0.5, 54, 12 + wobble)
    }
    g.fillStyle(COLOR_FOAM, 0.5).fillRect(0, SHORE_Y - 10, width, 4)
  }

  private drawSand(g: GameObjects.Graphics, width: number, height: number) {
    const top = SHORE_Y + 12
    // A gentle gradient towards the viewer
    const bands = 120
    for (let i = 0; i < bands; i++) {
      const t = i / (bands - 1)
      g.fillStyle(lerpColor(COLOR_SAND_WET, COLOR_SAND, Math.min(1, 0.45 + t * 1.6)), 1)
        .fillRect(0, top + ((height - top) * i) / bands, width, (height - top) / bands + 1)
    }
    // Ripples and grains
    for (let i = 0; i < 2200; i++) {
      const x = hash(i * 3) * width
      const y = top + hash(i * 3 + 1) * (height - top)
      const light = hash(i * 3 + 2) > 0.5
      g.fillStyle(light ? COLOR_SAND_LIGHT : COLOR_SAND_DARK, 0.7).fillRect(x, y, 3, 2)
    }
    for (let i = 0; i < 60; i++) {
      const x = hash(i * 7 + 900) * width
      const y = top + 30 + hash(i * 7 + 901) * (height - top - 30)
      g.lineStyle(2, COLOR_SAND_DARK, 0.35).beginPath()
      g.arc(x, y, 18 + hash(i + 77) * 26, Math.PI * 1.1, Math.PI * 1.9)
      g.strokePath()
    }
    // Footprints all over the court: it's been played on
    for (let i = 0; i < 140; i++) {
      const fx = (hash(i * 11 + 3) * 2 - 1) * (COURT_HALF_LENGTH + 60)
      const fy = (hash(i * 11 + 4) * 2 - 1) * (COURT_HALF_WIDTH + 40)
      const s = at(fx, fy)
      g.fillStyle(COLOR_SAND_DARK, 0.55).fillEllipse(s.x, s.y, 9, 5)
      g.fillStyle(COLOR_SAND_DARK, 0.55).fillEllipse(s.x + 10, s.y + 4, 9, 5)
    }
  }

  private drawCourt(g: GameObjects.Graphics) {
    const L = COURT_HALF_LENGTH
    const W = COURT_HALF_WIDTH
    // The court itself: a touch smoother and lighter than the sand round it
    const corners = [at(-L, -W), at(L, -W), at(L, W), at(-L, W)]
    g.fillStyle(0xffffff, 0.08).fillPoints(v(corners), true)

    // Tape lines (a band 10 field units wide just inside the court's edge), with a sunken edge
    const t = 10
    const band = (x0: number, y0: number, x1: number, y1: number) => {
      const pts = [at(x0, y0), at(x1, y0), at(x1, y1), at(x0, y1)]
      g.fillStyle(COLOR_TAPE_EDGE, 0.9).fillPoints(v(pts.map(q => ({ x: q.x, y: q.y + 2 }))), true)
      g.fillStyle(COLOR_TAPE, 1).fillPoints(v(pts), true)
    }
    band(-L, -W, L, -W + t)
    band(-L, W - t, L, W)
    band(-L, -W, -L + t, W)
    band(L - t, -W, L, W)
    // Anchors at the corners
    for (const [x, y] of [[-L, -W], [L, -W], [L, W], [-L, W]]) {
      const c = at(x, y)
      g.fillStyle(0x3a2a1a, 1).fillCircle(c.x, c.y, 5)
    }
  }

  destroy() {
    for (const object of this.objects) object.destroy()
    this.objects.length = 0
  }
}

/** The net: two padded posts, the mesh between the tape and its bottom band, antennae at the court's sides. */
function drawNet(g: GameObjects.Graphics) {
  const top = NET_HEIGHT
  const bottom = NET_HEIGHT - 95
  const span = NET_HALF_SPAN

  // Its shadow on the sand (the sun high and a little behind)
  const shadow = [at(0, -span), at(0, span), at(36, span), at(36, -span)]
  g.fillStyle(0x000000, 0.1).fillPoints(v(shadow), true)

  // Guy ropes from the post tops out to the sand
  g.lineStyle(2, 0x6b5a44, 0.8)
  for (const sign of [-1, 1]) {
    const postTop = at(0, sign * span, top + 30)
    const anchor = at(0, sign * (span + 120))
    g.lineBetween(postTop.x, postTop.y, anchor.x, anchor.y)
  }

  // The posts (back one first)
  for (const sign of [-1, 1]) {
    const foot = at(0, sign * span)
    const head = at(0, sign * span, top + 30)
    g.fillStyle(COLOR_POST_SHADE, 1).fillRect(foot.x - 7, head.y, 14, foot.y - head.y)
    g.fillStyle(COLOR_POST, 1).fillRect(foot.x - 7, head.y, 9, foot.y - head.y)
    // A blue pad round the bottom
    g.fillStyle(COLOR_TAPE, 1).fillRect(foot.x - 10, foot.y - 70, 20, 64)
    g.fillStyle(0xffffff, 0.25).fillRect(foot.x - 10, foot.y - 70, 6, 64)
    g.fillStyle(0x000000, 0.18).fillEllipse(foot.x, foot.y, 34, 10)
  }

  // Mesh: lines along the depth at every 12 px of height, and up and down every 22 units of depth
  g.lineStyle(1.4, COLOR_NET, 0.55)
  for (let z = bottom; z <= top; z += 12) {
    const a = at(0, -span, z)
    const b = at(0, span, z)
    g.lineBetween(a.x, a.y, b.x, b.y)
  }
  for (let y = -span; y <= span; y += 22) {
    const a = at(0, y, bottom)
    const b = at(0, y, top)
    g.lineBetween(a.x, a.y, b.x, b.y)
  }
  // The bottom band and the top tape
  const band = (z0: number, z1: number, color: number, alpha: number) => {
    g.fillStyle(color, alpha).fillPoints(v([at(0, -span, z1), at(0, span, z1), at(0, span, z0), at(0, -span, z0)]), true)
  }
  band(bottom - 5, bottom, COLOR_NET_TAPE, 0.9)
  band(top - 9, top + 1, COLOR_NET_TAPE, 1)
  g.lineStyle(1.5, 0x9aa3ab, 1)
  const a = at(0, -span, top - 9)
  const b = at(0, span, top - 9)
  g.lineBetween(a.x, a.y, b.x, b.y)
  // The cable under it, down to the posts
  g.lineStyle(1.5, 0x55606a, 0.8)
  const c0 = at(0, -span, bottom - 5)
  const c1 = at(0, span, bottom - 5)
  g.lineBetween(c0.x, c0.y, c1.x, c1.y)

  // Antennae: red and white striped rods above the court's side lines
  for (const sign of [-1, 1]) {
    const y = sign * COURT_HALF_WIDTH
    for (let i = 0; i < 8; i++) {
      const s0 = at(0, y, top - 95 + i * 18)
      g.fillStyle(i % 2 === 0 ? 0xe0383a : 0xffffff, 1).fillRect(s0.x - 2.5, s0.y - 18, 5, 18)
    }
  }
}

/** A palm tree standing at screen point `foot` (scaled, leaning). */
function drawPalm(g: GameObjects.Graphics, foot: { x: number, y: number }, scale: number, lean: number) {
  const h = 300 * scale
  const segments = 9
  let x = foot.x
  let y = foot.y
  const topX = foot.x + lean * h
  const topY = foot.y - h
  g.fillStyle(0x000000, 0.12).fillEllipse(foot.x + 30, foot.y + 4, 150 * scale, 26 * scale)
  for (let i = 0; i < segments; i++) {
    const t = (i + 1) / segments
    const nx = foot.x + lean * h * t * t
    const ny = foot.y - h * t
    const w = (16 - 7 * t) * scale
    g.fillStyle(i % 2 === 0 ? 0x8d6a45 : 0x7a5a39, 1).fillPoints(v([
      { x: x - w, y }, { x: x + w, y }, { x: nx + w * 0.9, y: ny }, { x: nx - w * 0.9, y: ny },
    ]), true)
    x = nx
    y = ny
  }
  // Fronds
  const fronds = [-2.8, -2.2, -1.6, -1.0, -0.4, 0.2]
  for (const [k, a] of fronds.entries()) {
    const len = (120 + (k % 2) * 30) * scale
    const ex = topX + Math.cos(a) * len
    const ey = topY + Math.sin(a) * len * 0.55 + 40 * scale
    const mx = topX + Math.cos(a) * len * 0.5
    const my = topY + Math.sin(a) * len * 0.5 - 16 * scale
    g.fillStyle(k % 2 === 0 ? 0x2f8f4e : 0x3aa45a, 1).fillPoints(v([
      { x: topX, y: topY }, { x: mx, y: my - 10 * scale }, { x: ex, y: ey }, { x: mx, y: my + 12 * scale },
    ]), true)
  }
  g.fillStyle(0x6b4a2a, 1).fillCircle(topX - 8 * scale, topY + 10 * scale, 9 * scale).fillCircle(topX + 8 * scale, topY + 12 * scale, 9 * scale)
}

function drawUmbrella(g: GameObjects.Graphics, foot: { x: number, y: number }, color: number) {
  g.fillStyle(0x000000, 0.12).fillEllipse(foot.x + 10, foot.y + 4, 170, 34)
  g.fillStyle(0xdcd6c8, 1).fillRect(foot.x - 3, foot.y - 160, 6, 160)
  const top = foot.y - 160
  for (let i = 0; i < 6; i++) {
    const a0 = Math.PI + (i / 6) * Math.PI
    const a1 = Math.PI + ((i + 1) / 6) * Math.PI
    g.fillStyle(i % 2 === 0 ? color : 0xffffff, 1).fillPoints(v([
      { x: foot.x, y: top - 26 },
      { x: foot.x + Math.cos(a0) * 105, y: top + 10 + Math.sin(a0) * -2 },
      { x: foot.x + Math.cos(a1) * 105, y: top + 10 + Math.sin(a1) * -2 },
    ]), true)
  }
  g.lineStyle(2, 0x000000, 0.15).lineBetween(foot.x - 105, top + 10, foot.x + 105, top + 10)
}

function drawTowel(g: GameObjects.Graphics, c: { x: number, y: number }, color: number) {
  const pts = [{ x: c.x - 70, y: c.y - 16 }, { x: c.x + 50, y: c.y - 16 }, { x: c.x + 70, y: c.y + 16 }, { x: c.x - 50, y: c.y + 16 }]
  g.fillStyle(color, 1).fillPoints(v(pts), true)
  g.fillStyle(0xffffff, 0.8)
  for (let i = 0; i < 4; i++) g.fillRect(c.x - 50 + i * 30, c.y - 14, 8, 28)
}

function drawCooler(g: GameObjects.Graphics, c: { x: number, y: number }) {
  g.fillStyle(0x000000, 0.15).fillEllipse(c.x + 6, c.y + 3, 80, 16)
  g.fillStyle(0xd93b3b, 1).fillRect(c.x - 32, c.y - 40, 64, 40)
  g.fillStyle(0xffffff, 1).fillRect(c.x - 34, c.y - 50, 68, 12)
  g.fillStyle(0xb02c2c, 1).fillRect(c.x - 32, c.y - 6, 64, 6)
}

/** `a` → `b` by `t` (0..1), per channel. */
export function lerpColor(a: number, b: number, t: number): number {
  const ch = (shift: number) => Math.round(((a >> shift) & 0xff) + (((b >> shift) & 0xff) - ((a >> shift) & 0xff)) * t)
  return (ch(16) << 16) | (ch(8) << 8) | ch(0)
}
