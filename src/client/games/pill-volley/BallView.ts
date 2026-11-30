import type { GameObjects, Math as PMath, Scene } from 'phaser'
import { BALL_RADIUS, VOLLEY_VIEW } from '@shared/games/pill-volley/constants'
import { DEPTH_SCALE } from '@shared/games/pill-street/constants'
import { project } from '@shared/games/pill-street/projection'

/**
 * pill-volley's ball on screen: the ball (a white, yellow and blue volleyball, turning with its spin),
 * its shadow on the sand (smaller and fainter the higher it flies: with the shadow the eye reads depth
 * and height apart), a short trail when it's hit hard, and the landing marker: a ring on the sand
 * where the ball will come down to a pill's reach (from the forecast flight), closing in as it gets
 * there, in the color of the team whose side it's on.
 */

/** Plain points as Phaser's polygon points (it only reads x and y). */
const v = (points: { x: number, y: number }[]) => points as unknown as PMath.Vector2[]
const COLOR_WHITE = 0xfbfbf4
const COLOR_YELLOW = 0xffcc33
const COLOR_BLUE = 0x2b6fd6
const COLOR_OUTLINE = 0x1b2430
/** The ball is drawn this much bigger than its physics size (it matches the pills, drawn bigger too). */
const BALL_DRAW_SCALE = 1.2
const TRAIL_LENGTH = 7
/** Ball speeds (field units / s) from which the trail shows, and fully. */
const TRAIL_FROM = 700
const TRAIL_FULL = 1300

const scratch = { x: 0, y: 0 }

export class BallView {
  readonly root: GameObjects.Container
  readonly shadow: GameObjects.Ellipse
  readonly marker: GameObjects.Graphics
  readonly trail: GameObjects.Graphics
  private readonly body: GameObjects.Graphics
  private angle = 0
  private readonly history: { x: number, y: number }[] = []
  private markerPulse = 0

  constructor(scene: Scene) {
    this.body = scene.add.graphics()
    drawBall(this.body)
    this.root = scene.add.container(0, 0, [this.body])
    this.shadow = scene.add.ellipse(0, 0, BALL_RADIUS * 2.2, BALL_RADIUS * 2.2 * DEPTH_SCALE, 0x000000, 0.32)
    this.marker = scene.add.graphics()
    this.trail = scene.add.graphics()
  }

  /**
   * Draw the ball at field point (x, y) and height z, turned by `spin` (radians / s) over `dt`,
   * moving at `speed` (for the trail).
   */
  update(x: number, y: number, z: number, spin: number, speed: number, dt: number, visible: boolean) {
    const ground = project(VOLLEY_VIEW, x, y, 0, scratch)
    const gx = ground.x
    const gy = ground.y
    this.angle += spin * dt
    this.root.setPosition(gx, gy - z).setRotation(this.angle).setScale(BALL_DRAW_SCALE).setVisible(visible)
    const height = Math.max(0, z - BALL_RADIUS)
    const shrink = 1 / (1 + height / 220)
    this.shadow.setPosition(gx, gy).setScale(shrink * BALL_DRAW_SCALE).setAlpha(0.35 + 0.65 * shrink).setVisible(visible)

    // Trail: the last few screen positions, while it flies fast
    this.history.unshift({ x: gx, y: gy - z })
    if (this.history.length > TRAIL_LENGTH) this.history.length = TRAIL_LENGTH
    const g = this.trail.clear()
    const strength = Math.max(0, Math.min(1, (speed - TRAIL_FROM) / (TRAIL_FULL - TRAIL_FROM)))
    if (visible && strength > 0) {
      for (let i = 1; i < this.history.length; i++) {
        const k = 1 - i / this.history.length
        g.fillStyle(0xffffff, 0.35 * k * strength).fillCircle(this.history[i].x, this.history[i].y, BALL_RADIUS * (0.4 + 0.6 * k))
      }
    }
  }

  /** The landing marker at field point (x, y) (undefined: none), `t` seconds away, in `color`. */
  showMarker(x: number | undefined, y: number, t: number, color: number, dt: number) {
    const g = this.marker.clear()
    if (x === undefined) return
    this.markerPulse += dt
    const c = project(VOLLEY_VIEW, x, y, 0, scratch)
    // Wide far off, closing to the ball's size as it arrives
    const closing = Math.max(0, Math.min(1, t / 1.2))
    const r = BALL_RADIUS * (1.6 + 2.6 * closing) + Math.sin(this.markerPulse * 12) * 1.5
    const alpha = 0.45 + 0.4 * (1 - closing)
    g.lineStyle(3, color, alpha).strokeEllipse(c.x, c.y, r * 2, r * 2 * DEPTH_SCALE)
    g.fillStyle(color, alpha * 0.25).fillEllipse(c.x, c.y, r * 2, r * 2 * DEPTH_SCALE)
    g.fillStyle(color, alpha).fillEllipse(c.x, c.y, 7, 7 * DEPTH_SCALE)
  }

  destroy() {
    this.root.destroy()
    this.shadow.destroy()
    this.marker.destroy()
    this.trail.destroy()
  }
}

/** A volleyball: three curved panels in white, yellow and blue, outlined. */
function drawBall(g: GameObjects.Graphics) {
  const r = BALL_RADIUS
  g.fillStyle(COLOR_WHITE, 1).fillCircle(0, 0, r)
  const colors = [COLOR_YELLOW, COLOR_BLUE, COLOR_WHITE]
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2
    // A curved panel: a lens from the center out to the rim, bent sideways
    const points: { x: number, y: number }[] = []
    for (let k = 0; k <= 10; k++) {
      const t = k / 10
      const bend = Math.sin(t * Math.PI) * 0.55
      points.push({ x: Math.cos(a + bend) * r * t, y: Math.sin(a + bend) * r * t })
    }
    for (let k = 10; k >= 0; k--) {
      const t = k / 10
      const bend = Math.sin(t * Math.PI) * 0.55 + 0.95
      points.push({ x: Math.cos(a + bend) * r * t, y: Math.sin(a + bend) * r * t })
    }
    g.fillStyle(colors[i], 1).fillPoints(v(points), true)
    g.lineStyle(1.2, COLOR_OUTLINE, 0.5).strokePoints(v(points), true)
  }
  // Shine and outline
  g.fillStyle(0xffffff, 0.45).fillEllipse(-r * 0.35, -r * 0.4, r * 0.6, r * 0.42)
  g.lineStyle(2, COLOR_OUTLINE, 1).strokeCircle(0, 0, r)
}

/** One-shot effects: hit bursts, sand puffs, the camera's shake. */
export class Effects {
  constructor(private scene: Scene, private layer: GameObjects.Layer) {}

  /** A touch: a ring and rays bursting out of screen point (x, y). */
  burst(x: number, y: number, color: number, size: number) {
    const g = this.scene.add.graphics()
    this.layer.add(g)
    g.setPosition(x, y)
    const rays = 8
    const state = { t: 0 }
    this.scene.tweens.add({
      targets: state,
      t: 1,
      duration: 260 + size * 60,
      ease: 'Cubic.easeOut',
      onUpdate: () => {
        const k = state.t
        g.clear()
        g.lineStyle(4 * (1 - k) + 1, color, 1 - k).strokeCircle(0, 0, 10 + size * 26 * k)
        for (let i = 0; i < rays; i++) {
          const a = (i / rays) * Math.PI * 2 + 0.3
          const r0 = 12 + size * 18 * k
          const r1 = r0 + 10 + size * 10 * (1 - k)
          g.lineStyle(3 * (1 - k) + 0.5, 0xffffff, 1 - k).lineBetween(Math.cos(a) * r0, Math.sin(a) * r0, Math.cos(a) * r1, Math.sin(a) * r1)
        }
      },
      onComplete: () => g.destroy(),
    })
  }

  /** Sand kicked up at screen point (x, y) on the ground. */
  puff(x: number, y: number, strength: number) {
    const count = Math.round(5 + 7 * strength)
    for (let i = 0; i < count; i++) {
      const a = Math.PI + (i / (count - 1)) * Math.PI + (Math.random() - 0.5) * 0.4
      const speed = (30 + Math.random() * 50) * (0.6 + strength)
      const grain = this.scene.add.ellipse(x, y, 7 + Math.random() * 6, 5 + Math.random() * 4, i % 2 ? 0xe2c286 : 0xf2dcaa, 0.9)
      this.layer.add(grain)
      this.scene.tweens.add({
        targets: grain,
        x: x + Math.cos(a) * speed,
        y: y + Math.sin(a) * speed * 0.45,
        scale: 1.8,
        alpha: 0,
        duration: 380 + Math.random() * 200,
        ease: 'Quad.easeOut',
        onComplete: () => grain.destroy(),
      })
    }
  }

  shake(strength: number) {
    this.scene.cameras.main.shake(140 + 80 * strength, 0.004 * strength)
  }
}
