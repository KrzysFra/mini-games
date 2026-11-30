import {
  BALL_BOUNCE, BALL_BOUNCE_FRICTION, BALL_GRAVITY, BALL_RADIUS, BALL_ROLL_DRAG, NET_HALF_SPAN, NET_HEIGHT,
} from "./constants.js";

/**
 * pill-volley's ball: a point with a radius flying under gravity (no matter body: it's a 3D flight
 * over a 2D world), bouncing off the net and the sand. Pure: `stepBall` is a function of (ball, dt).
 */

export interface BallState {
  x: number;
  y: number;
  /** Height of its center above the sand (it rests at `BALL_RADIUS`). */
  z: number;
  /** Velocity, field units (and height pixels) per second. */
  vx: number;
  vy: number;
  vz: number;
  /** Spin, radians per second (only drawn: the panels turn). */
  spin: number;
}

/** What happened to the ball during one step. */
export const BALL_EVENT = {
  NONE: 0,
  /** It came down onto the sand (any bounce). */
  GROUND: 1,
  /** It ran into the net below the tape and bounced back. */
  NET: 2,
  /** It clipped the tape: slowed, popped up, still crossing. */
  TAPE: 3,
} as const;
export type BallEvent = typeof BALL_EVENT[keyof typeof BALL_EVENT];

export const createBall = (): BallState => ({ x: 0, y: 0, z: BALL_RADIUS, vx: 0, vy: 0, vz: 0, spin: 0 });

export const copyBall = (from: BallState, to: BallState): BallState => {
  to.x = from.x; to.y = from.y; to.z = from.z;
  to.vx = from.vx; to.vy = from.vy; to.vz = from.vz;
  to.spin = from.spin;
  return to;
};

/** Whether the ball's center is over the net's span (between the posts). */
const overNetSpan = (y: number) => Math.abs(y) <= NET_HALF_SPAN;

/**
 * Advance the ball by `dt` seconds: gravity, then the net (x = 0 up to `NET_HEIGHT`, between the posts:
 * below the tape it bounces back, at the tape it pops up and slows, crossing anyway), then the sand.
 * Returns the step's event (the net's before the sand's).
 */
export function stepBall(ball: BallState, dt: number): BallEvent {
  let event: BallEvent = BALL_EVENT.NONE;
  const x0 = ball.x;
  const z0 = ball.z;
  const vz0 = ball.vz;
  // Exact for constant gravity (the average of the step's vertical speeds), so shots land where aimed
  ball.vz -= BALL_GRAVITY * dt;
  ball.x += ball.vx * dt;
  ball.y += ball.vy * dt;
  ball.z += (vz0 + ball.vz) * 0.5 * dt;

  // The net: the ball's near edge reaching the plane (or its center crossing it) while low enough
  const r = BALL_RADIUS;
  if (overNetSpan(ball.y) && ball.z < NET_HEIGHT + r * 0.35) {
    const side0 = Math.sign(x0) || Math.sign(-ball.vx) || 1;
    // Was clear of the net (its edge outside the plane), now reaching it, moving towards it
    if (side0 * x0 >= r - 0.5 && side0 * ball.x < r && side0 * ball.vx < 0) {
      if (ball.z > NET_HEIGHT - r * 0.6) {
        // The tape: it rolls over, slowed and popped up
        ball.vx *= 0.42;
        ball.vy *= 0.6;
        ball.vz = Math.abs(ball.vz) * 0.25 + 140;
        ball.z = Math.max(ball.z, NET_HEIGHT + r * 0.4);
        ball.spin *= -0.5;
        event = BALL_EVENT.TAPE;
      } else {
        // Into the mesh: back out on its own side, most of its speed gone
        ball.x = side0 * (r + 0.01);
        ball.vx = -ball.vx * 0.18;
        ball.vy *= 0.45;
        ball.vz *= 0.4;
        ball.spin *= -0.3;
        event = BALL_EVENT.NET;
      }
    }
  }

  // The sand
  if (ball.z < r) {
    // Back to where it met the sand during the step (the in / out call is made there)
    if (z0 > r && z0 > ball.z) {
      const back = (r - ball.z) / (z0 - ball.z);
      ball.x -= ball.vx * dt * back;
      ball.y -= ball.vy * dt * back;
    }
    ball.z = r;
    if (ball.vz < -40) {
      ball.vz = -ball.vz * BALL_BOUNCE;
      ball.vx *= BALL_BOUNCE_FRICTION;
      ball.vy *= BALL_BOUNCE_FRICTION;
      ball.spin *= 0.6;
      event = BALL_EVENT.GROUND;
    } else {
      // Rolling to a stop
      if (ball.vz < 0 && event === BALL_EVENT.NONE) event = BALL_EVENT.GROUND;
      ball.vz = 0;
      const k = Math.max(0, 1 - BALL_ROLL_DRAG * dt);
      ball.vx *= k;
      ball.vy *= k;
      ball.spin = Math.hypot(ball.vx, ball.vy) / r * Math.sign(ball.vx || 1);
    }
  }
  return event;
}

/** A point on the ground (or in the air) the ball should get to. */
export interface Point3 { x: number; y: number; z: number }

/**
 * Launch velocity from `from` so the ball peaks at height `apex` (at least just above `from`) and comes
 * down through height `targetZ` at ground point (`tx`, `ty`). Writes into `ball` (position = from).
 */
export function launchWithApex(ball: BallState, from: Point3, tx: number, ty: number, apex: number, targetZ = BALL_RADIUS): void {
  const g = BALL_GRAVITY;
  const top = Math.max(apex, from.z + 20, targetZ + 20);
  const vz = Math.sqrt(2 * g * (top - from.z));
  // Up to the apex, then down to targetZ
  const t = vz / g + Math.sqrt(2 * (top - targetZ) / g);
  ball.x = from.x; ball.y = from.y; ball.z = from.z;
  ball.vx = (tx - from.x) / t;
  ball.vy = (ty - from.y) / t;
  ball.vz = vz;
  ball.spin = ball.vx / BALL_RADIUS * 0.6;
}

/**
 * Launch velocity from `from` with horizontal speed `speed` so the ball comes down through `targetZ` at
 * (`tx`, `ty`) (a spike: flat and fast, usually going down from the start). Writes into `ball`.
 */
export function launchWithSpeed(ball: BallState, from: Point3, tx: number, ty: number, speed: number, targetZ = BALL_RADIUS): void {
  const dx = tx - from.x;
  const dy = ty - from.y;
  const distance = Math.hypot(dx, dy) || 1;
  const t = distance / speed;
  ball.x = from.x; ball.y = from.y; ball.z = from.z;
  ball.vx = dx / t;
  ball.vy = dy / t;
  ball.vz = (targetZ - from.z + 0.5 * BALL_GRAVITY * t * t) / t;
  ball.spin = ball.vx / BALL_RADIUS * 1.4;
}

/**
 * The height at which a ball launched from `from` with this velocity crosses the net plane, or
 * undefined if it never does (moving away from it, or not at all). Gravity only.
 */
export function heightAtNet(from: Point3, vx: number, vz: number): number | undefined {
  if (vx === 0 || Math.sign(-from.x) !== Math.sign(vx)) return undefined;
  const t = -from.x / vx;
  return from.z + vz * t - 0.5 * BALL_GRAVITY * t * t;
}

/**
 * Where the ball, flying freely from now (gravity only, no net, no contact), comes down through height
 * `z` (descending), and how long until then (seconds). Already below it and falling: where it is.
 */
export function whereDescendsThrough(ball: BallState, z: number, out: Point3 & { t: number } = { x: 0, y: 0, z: 0, t: 0 }): Point3 & { t: number } {
  const g = BALL_GRAVITY;
  // z(t) = z0 + vz t − g t² / 2 = z → the later root
  const a = -0.5 * g;
  const b = ball.vz;
  const c = ball.z - z;
  const disc = b * b - 4 * a * c;
  const t = disc < 0 ? 0 : Math.max(0, (-b - Math.sqrt(disc)) / (2 * a));
  out.x = ball.x + ball.vx * t;
  out.y = ball.y + ball.vy * t;
  out.z = z;
  out.t = t;
  return out;
}
