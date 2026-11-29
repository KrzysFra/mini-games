/**
 * Keyframe animation for pill-street's characters, with no Phaser in it (tested in
 * `test/pill-street.test.ts`). A pose is a set of named numbers (`RigPose`); an animation is a loop of
 * keyframes at times 0..1, each eased into the next. Idle and run are sampled at their own phase and
 * cross-faded by how fast the pill walks; a blink runs over everything on its own clock.
 */

/** Everything the rig draws from, in screen pixels and radians (side view, facing +x). */
export interface RigPose {
  /** The body's lift above its rest height (+ = up). */
  bodyY: number
  /** Squash and stretch: + taller and thinner, − shorter and wider (volume roughly kept). */
  stretch: number
  /** The body's lean, radians (+ = forward, the top ahead of the hips). */
  lean: number
  /** Arms' swing from hanging straight down, radians (+ = forward). Near = the side facing the viewer. */
  nearArm: number
  farArm: number
  /** Both elbows' bend, radians (+ = the forearm swings further forward than the upper arm). */
  elbow: number
  /** Legs' swing from straight down, radians (+ = forward). */
  nearLeg: number
  farLeg: number
  /** How far each foot is lifted off the ground (the knee bending). */
  nearLift: number
  farLift: number
  /** Eyes: 1 open, 0 shut. */
  eyeOpen: number
}

export type Ease = (t: number) => number

export const linear: Ease = t => t
/** Smooth in and out (the default between keys). */
export const smooth: Ease = t => t * t * (3 - 2 * t)
export const easeOut: Ease = t => 1 - (1 - t) * (1 - t)
export const easeIn: Ease = t => t * t

export interface Keyframe {
  /** Its time in the loop, 0..1 (keys sorted; the loop wraps from the last back to the first). */
  t: number
  pose: RigPose
  /** How the pose eases from this key to the next (default `smooth`). */
  ease?: Ease
}

export interface Animation {
  /** Seconds per loop (run: scaled by stride instead, see `RUN_STRIDE`). */
  duration: number
  keys: readonly Keyframe[]
}

export const POSE_KEYS: readonly (keyof RigPose)[] = [
  'bodyY', 'stretch', 'lean', 'nearArm', 'farArm', 'elbow', 'nearLeg', 'farLeg', 'nearLift', 'farLift', 'eyeOpen',
]

export const restPose = (): RigPose => ({
  bodyY: 0, stretch: 0, lean: 0, nearArm: 0, farArm: 0, elbow: 0, nearLeg: 0, farLeg: 0, nearLift: 0, farLift: 0, eyeOpen: 1,
})

const pose = (values: Partial<RigPose>): RigPose => ({ ...restPose(), ...values })

/** `a` → `b` by `w` (0..1), every field. Writes into `out`. */
export function mixPoses(a: RigPose, b: RigPose, w: number, out: RigPose = restPose()): RigPose {
  for (const key of POSE_KEYS) out[key] = a[key] + (b[key] - a[key]) * w
  return out
}

/** The loop's pose at `phase` (any number: wrapped into 0..1). Writes into `out`. */
export function sampleAnimation(animation: Animation, phase: number, out: RigPose = restPose()): RigPose {
  const keys = animation.keys
  const t = phase - Math.floor(phase)
  // The key at or before t (before the first key: the last one, wrapping)
  let i = keys.length - 1
  for (let k = 0; k < keys.length; k++) {
    if (keys[k].t <= t) i = k
    else break
  }
  const from = keys[i]
  const to = keys[(i + 1) % keys.length]
  const start = from.t > t ? from.t - 1 : from.t
  const end = to.t <= from.t ? to.t + 1 : to.t
  const span = end - start
  const local = span > 0 ? (t - start) / span : 0
  return mixPoses(from.pose, to.pose, (from.ease ?? smooth)(local), out)
}

/** Standing: a slow breath (rising, a little taller), the arms drifting with it. */
export const IDLE: Animation = {
  duration: 2.2,
  keys: [
    { t: 0, pose: pose({ bodyY: 0, stretch: -0.025, nearArm: 0.1, farArm: -0.08, elbow: 0.1 }) },
    { t: 0.5, pose: pose({ bodyY: 1.5, stretch: 0.035, nearArm: 0.2, farArm: 0.02, elbow: 0.25 }) },
  ],
}

/**
 * Running, one stride (two steps): contact (near foot forward, body at its lowest, squashed), passing
 * (far foot tucked up under the body, body at its highest, stretched), then the same with the legs
 * swapped. Arms swing against the legs. Contacts ease out of the impact, passings ease into it.
 */
export const RUN: Animation = {
  duration: 0.5,
  keys: [
    { t: 0, ease: easeOut, pose: pose({ bodyY: -2.5, stretch: -0.07, lean: 0.12, nearLeg: 0.7, farLeg: -0.6, farLift: 3, nearArm: -1.2, farArm: 1.1, elbow: 1.5 }) },
    { t: 0.25, ease: easeIn, pose: pose({ bodyY: 6, stretch: 0.06, lean: 0.18, nearLeg: -0.05, farLeg: 0.15, farLift: 11, nearArm: 0.05, farArm: -0.05, elbow: 1.2 }) },
    { t: 0.5, ease: easeOut, pose: pose({ bodyY: -2.5, stretch: -0.07, lean: 0.12, nearLeg: -0.6, farLeg: 0.7, nearLift: 3, nearArm: 1.1, farArm: -1.2, elbow: 1.5 }) },
    { t: 0.75, ease: easeIn, pose: pose({ bodyY: 6, stretch: 0.06, lean: 0.18, nearLeg: 0.15, farLeg: -0.05, nearLift: 11, nearArm: -0.05, farArm: 0.05, elbow: 1.2 }) },
  ],
}

/** A blink: open most of the loop, shut fast, open again. Each pill's loop is offset and a bit longer or shorter. */
export const BLINK: Animation = {
  duration: 3.6,
  keys: [
    { t: 0, pose: pose({ eyeOpen: 1 }) },
    { t: 0.93, ease: easeIn, pose: pose({ eyeOpen: 1 }) },
    { t: 0.96, pose: pose({ eyeOpen: 0 }) },
    { t: 0.985, pose: pose({ eyeOpen: 1 }) },
  ],
}

/** Ground distance (field units) one run loop covers: the stride, so the feet keep up with the ground. */
export const RUN_STRIDE = 180

/** Speed (field units / s) from which a pill fully runs; below it idle and run cross-fade. */
export const RUN_BLEND_SPEED = 160

/** How much of the run pose a pill moving at `speed` shows (0 standing .. 1 running). */
export const runWeight = (speed: number): number => smooth(Math.min(1, Math.max(0, speed / RUN_BLEND_SPEED)))

/**
 * Per-character animation clock: idle runs on time, run on distance walked (so the stride matches
 * the speed), a blink on its own loop. `update` advances it and returns the blended pose.
 */
export class CharacterAnimator {
  private idlePhase: number
  private runPhase = 0
  private blinkPhase: number
  private readonly blinkDuration: number
  private weight = 0
  private readonly idle = restPose()
  private readonly run = restPose()
  private readonly blink = restPose()
  readonly pose = restPose()

  /** `seed` (0..1) spreads characters' idle and blink timing so they don't all breathe in step. */
  constructor(seed = 0) {
    this.idlePhase = seed
    this.blinkPhase = (seed * 7.31) % 1
    this.blinkDuration = BLINK.duration * (0.8 + 0.4 * ((seed * 3.7) % 1))
  }

  /**
   * Advance by `dt` seconds at ground `speed` (field units / s). The cross-fade towards the speed's
   * run weight eases in over ~0.1 s, so starting and stopping don't pop.
   */
  update(dt: number, speed: number): RigPose {
    this.idlePhase += dt / IDLE.duration
    this.runPhase += speed * dt / RUN_STRIDE
    this.blinkPhase += dt / this.blinkDuration
    const target = runWeight(speed)
    this.weight += (target - this.weight) * Math.min(1, dt * 14)
    // Standing still again: restart the next run on a contact frame
    if (this.weight < 0.02) this.runPhase = 0

    sampleAnimation(IDLE, this.idlePhase, this.idle)
    sampleAnimation(RUN, this.runPhase, this.run)
    sampleAnimation(BLINK, this.blinkPhase, this.blink)
    mixPoses(this.idle, this.run, this.weight, this.pose)
    this.pose.eyeOpen = Math.min(this.pose.eyeOpen, this.blink.eyeOpen)
    return this.pose
  }

  /** The current idle → run cross-fade (0..1). */
  get runBlend(): number {
    return this.weight
  }
}
