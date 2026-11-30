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

// ---------------------------------------------------------------------------------------------
// Sport poses (pill-volley): held states and one-shot clips. Arm angles: 0 hanging, π/2 straight
// ahead, π straight up, beyond π behind the head.

/** A held state eases in / out at this rate (per second, exponential). */
export const HOLD_BLEND_RATE = 16
/** A clip eases in over this share of its length and out over this one. */
export const CLIP_FADE_IN = 0.12
export const CLIP_FADE_OUT = 0.3

const still = (duration: number, values: Partial<RigPose>): Animation => ({ duration, keys: [{ t: 0, pose: pose(values) }] })

/** In the air: knees tucked, both arms up ready to hit. */
export const AIR = still(1, {
  bodyY: 2, stretch: 0.07, lean: -0.05, nearArm: 2.75, farArm: 2.45, elbow: -0.35, nearLeg: 0.45, farLeg: -0.25,
  nearLift: 11, farLift: 8,
})

/** Diving: flat out forward in the sand, arms stretched ahead. */
export const DIVE = still(1, {
  bodyY: -15, stretch: -0.04, lean: 1.25, nearArm: 1.75, farArm: 1.6, elbow: 0, nearLeg: -1.15, farLeg: -0.95,
  nearLift: 6, farLift: 4,
})

/** Waiting to serve: the ball held out in front. */
export const HOLD_BALL = still(1, { bodyY: -1, lean: 0.06, nearArm: 1.15, farArm: 0.95, elbow: 0.55 })

/** The toss: one arm up after the ball, the hitting arm cocked behind the head. */
export const TOSS = still(1, { bodyY: 2, stretch: 0.05, lean: -0.08, nearArm: 2.85, farArm: 3.55, elbow: -1.1 })

/** Ready for the ball (the rally on, standing): knees bent, arms out front, low. */
export const READY = still(1, { bodyY: -4, stretch: -0.05, lean: 0.14, nearArm: 0.55, farArm: 0.45, elbow: 0.5 })

/** Lost the point: a little slumped, eyes half shut. */
export const SLUMP = still(1, { bodyY: -3, stretch: -0.06, lean: 0.32, nearArm: 0.05, farArm: -0.05, elbow: 0.05, eyeOpen: 0.5 })

/** Won the point: hopping on the spot, both arms waving overhead. */
export const CHEER: Animation = {
  duration: 0.55,
  keys: [
    { t: 0, ease: easeOut, pose: pose({ bodyY: 0, stretch: -0.06, nearArm: 2.7, farArm: 3.3, elbow: 0.2 }) },
    { t: 0.5, ease: easeIn, pose: pose({ bodyY: 12, stretch: 0.08, nearArm: 3.3, farArm: 2.7, elbow: -0.2, nearLift: 6, farLift: 6 }) },
  ],
}

/** A forearm pass (bump): a quick squat, arms straight out low and joined, then a lift. */
export const BUMP: Animation = {
  duration: 0.42,
  keys: [
    { t: 0, ease: easeOut, pose: pose({ bodyY: -7, stretch: -0.09, lean: 0.28, nearArm: 0.85, farArm: 0.85, elbow: 0, nearLeg: 0.3, farLeg: -0.3 }) },
    { t: 0.45, pose: pose({ bodyY: 3, stretch: 0.06, lean: 0.08, nearArm: 1.35, farArm: 1.35, elbow: 0, nearLeg: 0.15, farLeg: -0.15 }) },
    { t: 1, pose: pose({ bodyY: 0, stretch: 0, lean: 0.1, nearArm: 1.1, farArm: 1.1, elbow: 0.1 }) },
  ],
}

/** A set: hands up over the forehead, bent, then pushed up straight. */
export const SET: Animation = {
  duration: 0.4,
  keys: [
    { t: 0, ease: easeOut, pose: pose({ bodyY: -4, stretch: -0.05, lean: -0.06, nearArm: 2.55, farArm: 2.45, elbow: 1.1 }) },
    { t: 0.45, pose: pose({ bodyY: 5, stretch: 0.08, lean: -0.1, nearArm: 2.95, farArm: 2.85, elbow: 0.08 }) },
    { t: 1, pose: pose({ bodyY: 2, stretch: 0.03, nearArm: 2.7, farArm: 2.6, elbow: 0.2 }) },
  ],
}

/** A spike: the hitting arm cocked behind the head, whipped over and down through the ball. */
export const SPIKE: Animation = {
  duration: 0.34,
  keys: [
    { t: 0, ease: easeIn, pose: pose({ bodyY: 2, stretch: 0.04, lean: -0.22, nearArm: 3.75, farArm: 2.2, elbow: -1.3, nearLift: 11, farLift: 8, nearLeg: 0.4, farLeg: -0.2 }) },
    { t: 0.3, ease: easeOut, pose: pose({ bodyY: 3, stretch: 0.09, lean: 0.05, nearArm: 2.55, farArm: 1.6, elbow: 0, nearLift: 10, farLift: 9, nearLeg: 0.3, farLeg: -0.1 }) },
    { t: 0.65, pose: pose({ bodyY: 1, stretch: -0.02, lean: 0.36, nearArm: 0.55, farArm: 1.0, elbow: 0.25, nearLift: 9, farLift: 9, nearLeg: 0.2, farLeg: 0.1 }) },
    { t: 1, pose: pose({ bodyY: 0, lean: 0.25, nearArm: 0.4, farArm: 0.8, elbow: 0.3, nearLift: 6, farLift: 6 }) },
  ],
}

/** A block: both arms shot straight up, hands wide. */
export const BLOCK: Animation = {
  duration: 0.36,
  keys: [
    { t: 0, ease: easeOut, pose: pose({ stretch: 0.1, lean: 0.06, nearArm: 2.95, farArm: 2.95, elbow: 0, nearLift: 6, farLift: 6 }) },
    { t: 1, pose: pose({ stretch: 0.06, lean: 0.12, nearArm: 2.7, farArm: 2.7, elbow: 0.1, nearLift: 6, farLift: 6 }) },
  ],
}

/** A serve: the arm over the top through the ball, then down. */
export const SERVE: Animation = {
  duration: 0.36,
  keys: [
    { t: 0, ease: easeIn, pose: pose({ bodyY: 2, lean: -0.15, nearArm: 2.4, farArm: 3.7, elbow: -1.2 }) },
    { t: 0.3, ease: easeOut, pose: pose({ bodyY: 3, stretch: 0.07, lean: 0.05, nearArm: 1.4, farArm: 2.6, elbow: 0 }) },
    { t: 1, pose: pose({ lean: 0.3, nearArm: 0.6, farArm: 0.7, elbow: 0.25, nearLeg: 0.35, farLeg: -0.2 }) },
  ],
}

/**
 * Per-character animation clock: idle runs on time, run on distance walked (so the stride matches
 * the speed), a blink on its own loop. `update` advances it and returns the blended pose. Games may
 * add a held state on top (`setHold`: a looping animation, e.g. in the air, eased in and out) and a
 * one-shot clip over everything (`play`: e.g. a bump, eased in fast and out slower).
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
  private hold: Animation | undefined
  private holdPhase = 0
  private holdWeight = 0
  private readonly holdPose = restPose()
  private clip: Animation | undefined
  private clipTime = 0
  private readonly clipPose = restPose()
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

    // The held state, eased in and out (the last sampled pose fades out once it's let go)
    const holdTarget = this.hold ? 1 : 0
    this.holdWeight += (holdTarget - this.holdWeight) * Math.min(1, dt * HOLD_BLEND_RATE)
    if (this.hold) {
      this.holdPhase += dt / this.hold.duration
      sampleAnimation(this.hold, this.holdPhase, this.holdPose)
    }
    if (this.holdWeight > 0.001) mixPoses(this.pose, this.holdPose, this.holdWeight, this.pose)

    // The one-shot clip: in over `CLIP_FADE_IN` of its length, out over `CLIP_FADE_OUT`
    if (this.clip) {
      this.clipTime += dt
      const t = this.clipTime / this.clip.duration
      if (t >= 1) {
        this.clip = undefined
      } else {
        sampleAnimation(this.clip, Math.min(t, 0.999), this.clipPose)
        const w = smooth(Math.min(1, t / CLIP_FADE_IN, (1 - t) / CLIP_FADE_OUT))
        mixPoses(this.pose, this.clipPose, w, this.pose)
      }
    }
    this.pose.eyeOpen = Math.min(this.pose.eyeOpen, this.blink.eyeOpen)
    return this.pose
  }

  /** Hold `animation` (looping) on top of idle / run until it's set to another one or undefined. */
  setHold(animation: Animation | undefined) {
    if (animation === this.hold) return
    if (animation && !this.hold) this.holdPhase = 0
    this.hold = animation
  }

  /** Play `clip` once over everything (from its start; a clip already playing is cut). */
  play(clip: Animation) {
    this.clip = clip
    this.clipTime = 0
  }

  /** The clip playing (undefined: none). */
  get playing(): Animation | undefined {
    return this.clip
  }

  /** The current idle → run cross-fade (0..1). */
  get runBlend(): number {
    return this.weight
  }
}
