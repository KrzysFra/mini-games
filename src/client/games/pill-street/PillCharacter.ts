import type { GameObjects, Scene } from 'phaser'
import { DEPTH_SCALE, PILL_RADIUS } from '@shared/games/pill-street/constants'
import type { PlayerColors } from '@shared/player-colors'
import { textStyle } from '@core/ui'
import { CharacterAnimator, type Animation, type RigPose } from './keyframes'

/**
 * One pill-street character: a pill standing upright on the ground (border = outline, main = top
 * half, accent = bottom half), with stick legs and arms in the border color, round hands and feet,
 * and two eyes. Drawn side-on facing +x and mirrored when facing left; the eyes slide round to the
 * front when it faces the viewer and hide when it faces away. Every frame `update` samples its
 * keyframe animator (`keyframes.ts`: idle / run cross-faded by speed, a blink) and redraws the rig.
 *
 * Its origin is the footprint's center on the ground (the projected field position); the shadow
 * lives in a separate layer under every character, so no shadow is ever drawn over a pill, and the
 * name label in one over them all.
 */

/** Rig sizes, screen pixels. */
const BODY_WIDTH = 44
const BODY_HEIGHT = 66
const LEG_LENGTH = 27
/** The pill reaches this far below the hips (they're hidden inside it). */
const HIP_OVERLAP = 7
/** Upper arm and forearm. */
const UPPER_ARM = 13
const FOREARM = 12
const SHOULDER_Y = 0.47
const LIMB_WIDTH = 4.5
const HAND_RADIUS = 4.8
const OUTLINE = 3.5
/** Eyes, as a share of the body's size. */
const EYE_Y = 0.72
const EYE_SPACING = 0.34
const EYE_WIDTH = 7.5
const EYE_HEIGHT = 10
const PUPIL_WIDTH = 4
const PUPIL_HEIGHT = 6.4
const COLOR_EYE = 0xffffff
const COLOR_PUPIL = 0x141414
/** The rig is drawn in these units, then scaled up by this to its size on screen. */
const RIG_SCALE = 1.45
/** Total height of a standing character on screen (the label goes above). */
export const CHARACTER_HEIGHT = (LEG_LENGTH + BODY_HEIGHT - HIP_OVERLAP) * RIG_SCALE

/** How fast the shown facing turns towards the sim's (per second, exponential). */
const TURN_RATE = 16
/** |facing x| beyond which the rig flips to that side. */
const FLIP_THRESHOLD = 0.2

export class PillCharacter {
  readonly root: GameObjects.Container
  readonly shadow: GameObjects.Ellipse
  private readonly rig: GameObjects.Container
  private readonly legs: GameObjects.Graphics
  private readonly body: GameObjects.Container
  private readonly farArm: GameObjects.Graphics
  private readonly pill: GameObjects.Graphics
  private readonly eyes: GameObjects.Graphics
  private readonly nearArm: GameObjects.Graphics
  /** Its name above it: kept out of `root`, in a layer over every character, so it's never hidden. */
  readonly label: GameObjects.Text
  private readonly animator: CharacterAnimator
  private colors: PlayerColors
  /** The shown facing (unit-ish vector on the ground), and which side the rig faces (+1 right, −1 left). */
  private faceX = 0
  private faceY = 1
  private side = 1
  /** Size relative to pill-street's pills (1). */
  private readonly size: number

  constructor(scene: Scene, colors: PlayerColors, name: string, local: boolean, seed: number, size = 1) {
    this.size = size
    this.colors = colors
    this.animator = new CharacterAnimator(seed)
    this.shadow = scene.add.ellipse(0, 0, PILL_RADIUS * 2.15 * size, PILL_RADIUS * 2.15 * DEPTH_SCALE * size, 0x000000, 0.3)
    this.legs = scene.add.graphics()
    this.farArm = scene.add.graphics()
    this.pill = scene.add.graphics()
    this.eyes = scene.add.graphics()
    this.nearArm = scene.add.graphics()
    this.body = scene.add.container(0, -LEG_LENGTH, [this.farArm, this.pill, this.eyes, this.nearArm])
    this.rig = scene.add.container(0, 0, [this.legs, this.body])
    this.label = scene.add.text(0, 0, name, {
      ...textStyle(19, local ? '#ffffff' : '#d8d8d8'),
      fontStyle: local ? 'bold' : 'normal',
      stroke: '#000000',
      strokeThickness: 4,
    }).setOrigin(0.5, 1).setAlpha(local ? 1 : 0.8)
    this.root = scene.add.container(0, 0, [this.rig])
  }

  setColors(colors: PlayerColors) {
    this.colors = colors
  }

  setName(name: string) {
    if (this.label.text !== name) this.label.setText(name)
  }

  /**
   * Stand on screen point (x, y) (the ground under its center), drawn in depth order `depth`; `lift`
   * pixels up in the air (a jump: the shadow stays on the ground, smaller and fainter).
   */
  place(x: number, y: number, depth: number, lift = 0) {
    this.root.setPosition(x, y - lift).setDepth(depth)
    const shrink = 1 / (1 + lift / 160)
    this.shadow.setPosition(x, y).setScale(shrink).setAlpha(0.3 + 0.7 * shrink)
    this.label.setPosition(x, y - lift - CHARACTER_HEIGHT * this.size - 26)
  }

  /** Hold a looping pose over idle / run (undefined: back to them), eased (`CharacterAnimator.setHold`). */
  setHold(animation: Animation | undefined) {
    this.animator.setHold(animation)
  }

  /** Play a one-shot clip over everything (`CharacterAnimator.play`). */
  play(clip: Animation) {
    this.animator.play(clip)
  }

  setVisible(visible: boolean) {
    this.root.setVisible(visible)
    this.shadow.setVisible(visible)
    this.label.setVisible(visible)
  }

  /**
   * Animate by `dt` seconds: ground `speed` (field units / s) drives idle ↔ run, (`facingX`,
   * `facingY`) the way it faces on the ground (+y = towards the viewer).
   */
  update(dt: number, speed: number, facingX: number, facingY: number) {
    const k = 1 - Math.exp(-TURN_RATE * dt)
    this.faceX += (facingX - this.faceX) * k
    this.faceY += (facingY - this.faceY) * k
    const length = Math.hypot(this.faceX, this.faceY) || 1
    const fx = this.faceX / length
    const fy = this.faceY / length
    if (fx > FLIP_THRESHOLD) this.side = 1
    else if (fx < -FLIP_THRESHOLD) this.side = -1
    this.rig.setScale(this.side * RIG_SCALE * this.size, RIG_SCALE * this.size)

    const pose = this.animator.update(dt, speed)
    this.draw(pose, Math.abs(fx), fy)
  }

  /** Redraw the rig in `pose`; `sideways` = |facing x| (1 side-on, 0 facing or turned away), `towards` = facing y. */
  private draw(pose: RigPose, sideways: number, towards: number) {
    const { border, main, accent } = this.colors
    // Seen from the front or back the legs and arms swing towards / away from the viewer: less to see
    const swing = 0.35 + 0.65 * sideways

    // Legs: the far one behind the near one, both under the pill
    const legs = this.legs.clear()
    const hipY = -LEG_LENGTH
    // Side-on the hips are one behind the other; from the front, side by side
    const hipX = 3.5 + 5.5 * (1 - sideways)
    this.drawLeg(legs, -hipX, hipY, pose.farLeg * swing, pose.farLift, border, accent, 0.82)
    this.drawLeg(legs, hipX, hipY, pose.nearLeg * swing, pose.nearLift, border, accent, 1)

    // Body: lifted, leaning, squashed or stretched about its bottom
    const height = BODY_HEIGHT * (1 + pose.stretch)
    const width = BODY_WIDTH * (1 - pose.stretch * 0.8)
    this.body.setPosition(0, hipY - pose.bodyY).setRotation(pose.lean * (0.4 + 0.6 * sideways))
    const bottom = HIP_OVERLAP
    const top = bottom - height
    const r = width / 2

    const pill = this.pill.clear()
    pill.fillStyle(main, 1).fillRoundedRect(-r, top, width, height / 2 + 0.5, { tl: r, tr: r, bl: 0, br: 0 })
    pill.fillStyle(accent, 1).fillRoundedRect(-r, top + height / 2, width, height / 2, { tl: 0, tr: 0, bl: r, br: r })
    // A soft shine on the top half
    pill.fillStyle(0xffffff, 0.22).fillEllipse(-r * 0.38, top + r * 0.62, r * 0.42, r * 0.8)
    // The seam between the halves, then the outline
    pill.lineStyle(OUTLINE * 0.6, border, 0.9).lineBetween(-r + 1, top + height / 2, r - 1, top + height / 2)
    pill.lineStyle(OUTLINE, border, 1).strokeRoundedRect(-r, top, width, height, r)

    // Arms from the shoulders: the far one behind the pill (darker), the near one in front
    const shoulderY = top + height * (1 - SHOULDER_Y)
    // Side-on both shoulders are near the middle; turned to the front, at the pill's sides, the arms
    // hanging a little away from it
    const front = 1 - sideways
    const shoulderX = 2 + (r - 3) * front
    const splay = 0.3 * front
    this.drawArm(this.farArm.clear(), -shoulderX, shoulderY, pose.farArm * swing - splay, pose.elbow * swing, border, main, 0.82)
    this.drawArm(this.nearArm.clear(), shoulderX, shoulderY, pose.nearArm * swing + splay, pose.elbow * swing, border, main, 1)

    // Eyes: round to the front as it turns side-on, hidden as it turns away
    const eyes = this.eyes.clear()
    const visible = Math.min(1, Math.max(0, (towards + 0.55) / 0.45))
    if (visible <= 0) return
    const center = sideways * width * 0.24
    const spacing = width * EYE_SPACING * (1 - 0.45 * sideways)
    const eyeY = top + height * (1 - EYE_Y)
    const open = Math.max(0.12, pose.eyeOpen)
    // Pupils look the way it walks
    const look = 1.2 + sideways * 0.8
    for (const dx of [-spacing / 2, spacing / 2]) {
      // Side-on, the eye further round looks narrower
      const squeeze = 1 - 0.3 * sideways * (dx < 0 ? 1 : 0)
      const ex = center + dx
      eyes.fillStyle(COLOR_EYE, visible).fillEllipse(ex, eyeY, EYE_WIDTH * squeeze, EYE_HEIGHT * open)
      eyes.fillStyle(COLOR_PUPIL, visible).fillEllipse(ex + look, eyeY + 0.5, PUPIL_WIDTH * squeeze, PUPIL_HEIGHT * open)
      eyes.lineStyle(1.5, border, visible * 0.9).strokeEllipse(ex, eyeY, EYE_WIDTH * squeeze, EYE_HEIGHT * open)
    }
  }

  private drawLeg(g: GameObjects.Graphics, x: number, hipY: number, angle: number, lift: number,
    border: number, foot: number, shade: number) {
    // The knee bends: the foot comes up and slightly back
    const length = LEG_LENGTH - lift * 0.55
    const fx = x + Math.sin(angle) * length - lift * 0.15
    const fy = hipY + Math.cos(angle) * length - lift * 0.45
    g.lineStyle(LIMB_WIDTH, shadeColor(border, shade), 1).lineBetween(x, hipY, fx, fy)
    // A little shoe pointing forward
    g.fillStyle(shadeColor(foot, shade), 1).fillEllipse(fx + 2.5, fy - 1, 11, 6.5)
    g.lineStyle(2, shadeColor(border, shade), 1).strokeEllipse(fx + 2.5, fy - 1, 11, 6.5)
  }

  private drawArm(g: GameObjects.Graphics, x: number, y: number, angle: number, elbow: number,
    border: number, hand: number, shade: number) {
    const ex = x + Math.sin(angle) * UPPER_ARM
    const ey = y + Math.cos(angle) * UPPER_ARM
    const hx = ex + Math.sin(angle + elbow) * FOREARM
    const hy = ey + Math.cos(angle + elbow) * FOREARM
    g.lineStyle(LIMB_WIDTH, shadeColor(border, shade), 1).lineBetween(x, y, ex, ey).lineBetween(ex, ey, hx, hy)
    g.fillStyle(shadeColor(border, shade), 1).fillCircle(ex, ey, LIMB_WIDTH / 2)
    g.fillStyle(shadeColor(hand, shade), 1).fillCircle(hx, hy, HAND_RADIUS)
    g.lineStyle(2, shadeColor(border, shade), 1).strokeCircle(hx, hy, HAND_RADIUS)
  }

  /** The current idle → run cross-fade (0..1). */
  get runBlend(): number {
    return this.animator.runBlend
  }

  destroy() {
    this.root.destroy()
    this.shadow.destroy()
    this.label.destroy()
  }
}

/** A color darkened to `shade` (1 = as is), for the far limbs. */
function shadeColor(color: number, shade: number): number {
  if (shade >= 1) return color
  const r = Math.round(((color >> 16) & 0xff) * shade)
  const g = Math.round(((color >> 8) & 0xff) * shade)
  const b = Math.round((color & 0xff) * shade)
  return (r << 16) | (g << 8) | b
}
