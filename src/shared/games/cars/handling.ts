import Matter from "matter-js";
import {
  CAR_BRAKE, CAR_COAST_KEEP, CAR_FULL_TURN_SPEED, CAR_REVERSE_SPEED_FACTOR, CAR_TURN_RATE,
} from "./constants.js";
import { clamp, type CarControls } from "./controls.js";
import { carSpec, type AxleSpec } from "./car-design.js";
import { carDesignOf } from "./designs.js";

const { Body } = Matter;

/**
 * How a car handles: an axle ("bicycle") model driven by matter-js forces, as the car's design
 * (`car-design.ts`) sets it up. Per physics step, a brake/drag force along the heading at the
 * center of mass, the engine force at the driven axles (`forwardSpeedChange`), and a capped
 * sideways tyre force at every axle (the steering ones' wheels turned by the steering). Forces off
 * the center turn the body, so steering, settling and spinning out all come from the tyres; matter
 * integrates them with the collisions.
 *
 * Accelerations are "velocity change per physics step" (see constants.ts).
 */

/**
 * The default car's (`designs/default.json`, which must mirror these): front and rear axle
 * distance from the car's center, along its length.
 */
export const CAR_AXLE_OFFSET = 6.3;

/**
 * A steering axle's wheel angle: steer × the largest angle that gives the car a turn rate of
 * `CAR_TURN_RATE` at its current speed (the steady turn rate is speed × tan(angle) / wheelbase;
 * below `CAR_FULL_TURN_SPEED` it stops growing), never more than the axle's `steerAngle` (the
 * default car's front axle: `CAR_MAX_WHEEL_ANGLE`). So, like a speed-sensitive steering rack, full
 * lock is wide when slow and a few degrees at top speed.
 */
export const CAR_MAX_WHEEL_ANGLE = (35 * Math.PI) / 180;

/**
 * Tyre grip, per axle: a sideways force at the axle that cancels `CAR_TYRE_GAIN` of the axle's
 * sideways speed per step, capped so one axle changes the car's speed by at most its
 * `staticFriction` per step (the default car: `CAR_AXLE_GRIP_MAX`; both axles together: twice
 * that; cornering at top speed needs ≈ 0.38).
 */
export const CAR_TYRE_GAIN = 0.5;
export const CAR_AXLE_GRIP_MAX = 0.27;

/**
 * Sliding tyres hold less than gripping ones: between these sideways speeds at an axle, its grip
 * cap blends from its `staticFriction` down to its `friction` (the default car: `CAR_SLIDE_GRIP_SHARE`
 * of `CAR_AXLE_GRIP_MAX`). Normal cornering stays below the start; a hit pushes axles past it, so
 * the car slides and spins until it slows its slide. From the velocity alone, so there's no extra
 * state to replicate.
 */
export const CAR_SLIDE_START = 0.675;
export const CAR_SLIDE_FULL = 1.8;
export const CAR_SLIDE_GRIP_SHARE = 0.35;

/** `forwardSpeedChange`'s result: the whole change, and the part of it the engine gives. */
const scratchChange = { total: 0, engine: 0 };

/**
 * The change of forward speed one step of the controls asks for: brake to a stop (never into
 * reverse); with throttle, accelerate toward `throttle × maxSpeed` by `power` per step (shoved
 * backwards, recover at braking strength) or roll down to it when faster; with a negative
 * throttle, the same backwards toward the reverse top speed; coast without controls. `engine` is
 * the part put down by the driven axles; the rest (brake, drag) acts at the center.
 */
function forwardSpeedChange(
  forward: number, controls: CarControls | undefined, maxSpeed: number, power: number,
): typeof scratchChange {
  const out = scratchChange;
  out.engine = 0;
  if (!controls) {
    out.total = -forward * (1 - CAR_COAST_KEEP);
  } else if (controls.brake) {
    out.total = -Math.sign(forward) * Math.min(Math.abs(forward), CAR_BRAKE);
  } else if (controls.throttle >= 0) {
    const target = controls.throttle * maxSpeed;
    if (forward < target) {
      out.total = Math.min(target - forward, forward < 0 ? CAR_BRAKE : power);
      if (forward >= 0) out.engine = out.total;
    } else {
      out.total = -Math.min(forward - target, forward * (1 - CAR_COAST_KEEP));
    }
  } else {
    // Reverse: back up toward throttle × the reverse top speed (rolling forward: brake first),
    // or roll down to it when backing up faster
    const target = controls.throttle * maxSpeed * CAR_REVERSE_SPEED_FACTOR;
    if (forward > target) {
      out.total = -Math.min(forward - target, forward > 0 ? CAR_BRAKE : power);
      if (forward <= 0) out.engine = out.total;
    } else {
      out.total = Math.min(target - forward, -forward * (1 - CAR_COAST_KEEP));
    }
  }
  return out;
}

/**
 * The force that changes a body's momentum by `impulse` over the next `Engine.update`: matter adds
 * `force / mass × dt²` to the velocity (and `r × force / inertia × dt²` to the spin), then clears it.
 */
const forceForImpulse = (impulse: number, dtMs: number) => impulse / (dtMs * dtMs);

/** Reused by `applyAxleGrip` / `driveCar` (single-threaded, never kept). */
const scratchPoint = { x: 0, y: 0 };
const scratchForce = { x: 0, y: 0 };

/**
 * One axle's tyres: at the axle (its offset from the center of mass, turned with the car), the
 * wheels roll along `wheelAngle` (world); their sideways speed there (car velocity + spin × offset)
 * is pushed back toward 0 by a force at that point, capped by grip: `staticFriction` while
 * gripping, blending to `friction` as the axle slides. Because the force is off the center, matter
 * also turns the car with it.
 */
function applyAxleGrip(
  body: Matter.Body, cos: number, sin: number, axle: AxleSpec, wheelAngle: number, dtMs: number,
): void {
  // Offset of the axle from the center, and the axle's velocity (v + ω × r)
  const rx = axle.x * cos - axle.y * sin;
  const ry = axle.x * sin + axle.y * cos;
  const w = body.angularVelocity;
  const px = body.velocity.x - w * ry;
  const py = body.velocity.y + w * rx;
  // Sideways (to the wheels) unit vector, and the axle's speed along it
  const nx = -Math.sin(wheelAngle);
  const ny = Math.cos(wheelAngle);
  const lateral = px * nx + py * ny;

  // Impulse that would stop the sideways speed at this point: its effective mass there
  const rCrossN = rx * ny - ry * nx;
  const effectiveMass = 1 / (body.inverseMass + rCrossN * rCrossN * body.inverseInertia);
  const sliding = clamp((Math.abs(lateral) - CAR_SLIDE_START) / (CAR_SLIDE_FULL - CAR_SLIDE_START), 0, 1);
  const cap = (axle.staticFriction + (axle.friction - axle.staticFriction) * sliding) * body.mass;
  const force = forceForImpulse(clamp(-lateral * CAR_TYRE_GAIN * effectiveMass, -cap, cap), dtMs);

  scratchPoint.x = body.position.x + rx;
  scratchPoint.y = body.position.y + ry;
  scratchForce.x = force * nx;
  scratchForce.y = force * ny;
  Body.applyForce(body, scratchPoint, scratchForce);
}

/**
 * Drive one car for one physics step (call right before `Engine.update`), as its design says
 * (`carDesignOf(body)`, `carSpec`). `controls` is `undefined` without an input (other players'
 * cars between server updates): the car coasts with its wheels straight. `speedFactor` scales the
 * car's top speed where it is (1 on road, `DIRT_SPEED_FACTOR` on dirt). `towed`: a trailer, driven
 * with its car's controls but without an engine (it brakes and rolls down to speed like the car).
 */
export function driveCar(
  body: Matter.Body, controls: CarControls | undefined, speedFactor: number, dtMs: number, towed = false,
): void {
  const spec = carSpec(carDesignOf(body));
  const cos = Math.cos(body.angle);
  const sin = Math.sin(body.angle);
  const forward = body.velocity.x * cos + body.velocity.y * sin;

  const change = forwardSpeedChange(forward, controls, spec.topSpeed * speedFactor, towed ? 0 : spec.power);
  // With every driven axle on the center of mass's line along the car, the engine force has no
  // turning effect: it goes in with the rest at the center (one force, so no rounding drift)
  const engineAtAxles = !spec.drivenOnCenterLine;
  const center = forceForImpulse((engineAtAxles ? change.total - change.engine : change.total) * body.mass, dtMs);
  if (center !== 0) {
    scratchForce.x = center * cos;
    scratchForce.y = center * sin;
    Body.applyForce(body, body.position, scratchForce);
  }
  const drive = engineAtAxles ? forceForImpulse(change.engine * body.mass, dtMs) : 0;

  // Full lock: the wheel angle that turns at CAR_TURN_RATE at this speed (wide when slow)
  const lock = Math.atan((CAR_TURN_RATE * spec.wheelbase) / Math.max(Math.abs(forward), CAR_FULL_TURN_SPEED));
  const steer = controls?.steer ?? 0;
  for (const axle of spec.axles) {
    // The engine's share of this axle, pushing along the heading at the axle
    if (drive !== 0 && axle.powerShare > 0) {
      scratchPoint.x = body.position.x + axle.x * cos - axle.y * sin;
      scratchPoint.y = body.position.y + axle.x * sin + axle.y * cos;
      scratchForce.x = drive * axle.powerShare * cos;
      scratchForce.y = drive * axle.powerShare * sin;
      Body.applyForce(body, scratchPoint, scratchForce);
    }
    const wheel = axle.steerAngle === 0 ? 0
      : steer * Math.sign(axle.steerAngle) * Math.min(Math.abs(axle.steerAngle), lock);
    applyAxleGrip(body, cos, sin, axle, body.angle + wheel, dtMs);
  }
}
