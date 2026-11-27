import {
  CAR_FORWARD_CONE, CAR_INPUT_DEADZONE, CAR_REVERSE_CONE, CAR_REVERSE_ENGAGE_SPEED, CAR_REVERSING_SPEED, CAR_STEER_FULL_ANGLE,
} from "./constants.js";
import type { GameInputLike } from "../../local-players.js";

/**
 * One player's controls for a tick: the direction they want to drive in, in world space (+x right,
 * +y down; the camera is north-up, so it's also the stick/screen direction). Its length (0..1) is
 * the throttle; a (near) zero vector means brake.
 */
export interface CarInput {
  dirX: number;
  dirY: number;
}

export const NEUTRAL_INPUT: CarInput = { dirX: 0, dirY: 0 };

/** What the car does with a `CarInput`, given its heading. Every handling model gets these. */
export interface CarControls {
  /** -1 (left) .. 1 (right). */
  steer: number;
  /** -1 .. 1 drive: forward, or backward (reverse) when negative. */
  throttle: number;
  brake: boolean;
}

export const clamp = (value: number, min: number, max: number) =>
  (value < min ? min : value > max ? max : value);

/** Wrap an angle to -π..π. */
const wrapAngle = (angle: number) => Math.atan2(Math.sin(angle), Math.cos(angle));

/**
 * Turn a wanted direction into car controls: steer toward it (harder the further off it is),
 * throttle by the stick's deflection, brake when the stick is centered.
 */
export function resolveCarControls(heading: number, input: CarInput, out: CarControls = {
  steer: 0, throttle: 0, brake: false,
}): CarControls {
  const magnitude = Math.min(1, Math.hypot(input.dirX, input.dirY));
  if (!(magnitude >= CAR_INPUT_DEADZONE)) {
    out.steer = 0;
    out.throttle = 0;
    out.brake = true;
    return out;
  }

  // Positive = the wanted direction is clockwise on screen (y down) = steer right
  const offset = wrapAngle(Math.atan2(input.dirY, input.dirX) - heading);
  out.steer = clamp(offset / CAR_STEER_FULL_ANGLE, -1, 1);
  out.throttle = magnitude;
  out.brake = false;
  return out;
}

/**
 * `resolveCarControls` plus reverse, for driven cars (players, CPU drivers): a wanted direction
 * within `CAR_REVERSE_CONE` of straight behind brakes (like a centered stick) while the car rolls
 * forward faster than `CAR_REVERSE_ENGAGE_SPEED`, else backs up toward it, steering so the rear
 * turns to it (wheels turned the other way: backing up turns the car the other way round). From
 * the forward speed alone, so there's no extra state: backing up keeps it below the engage speed. While
 * backing up faster than `CAR_REVERSING_SPEED`, the cone is everything but `CAR_FORWARD_CONE` around
 * straight ahead (the whole rear half), so the car keeps reversing until the stick points into the front half.
 */
export function resolveDriverControls(heading: number, forward: number, input: CarInput, out: CarControls = {
  steer: 0, throttle: 0, brake: false,
}): CarControls {
  const magnitude = Math.min(1, Math.hypot(input.dirX, input.dirY));
  if (magnitude >= CAR_INPUT_DEADZONE) {
    // Offset of the wanted direction from the car's rear (positive = clockwise on screen)
    const rearOffset = wrapAngle(Math.atan2(input.dirY, input.dirX) - heading - Math.PI);
    // Already backing up: the cone widens to all but `CAR_FORWARD_CONE` around straight ahead
    const cone = forward < -CAR_REVERSING_SPEED ? Math.PI - CAR_FORWARD_CONE : CAR_REVERSE_CONE;
    if (Math.abs(rearOffset) <= cone) {
      if (forward > CAR_REVERSE_ENGAGE_SPEED) {
        out.steer = 0;
        out.throttle = 0;
        out.brake = true;
      } else {
        out.steer = -clamp(rearOffset / CAR_STEER_FULL_ANGLE, -1, 1);
        out.throttle = -magnitude;
        out.brake = false;
      }
      return out;
    }
  }
  return resolveCarControls(heading, input, out);
}

/** Map the shared wire input to car input: (x, y) = wanted direction (buttons aren't used). */
export const toCarInput = (input: GameInputLike, out: CarInput = { ...NEUTRAL_INPUT }): CarInput => {
  out.dirX = input.x;
  out.dirY = input.y;
  return out;
};
