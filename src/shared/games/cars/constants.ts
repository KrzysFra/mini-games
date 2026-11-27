/**
 * Tuning of the cars every car game shares (car-roquelike, car-arena-race), used by the server
 * simulations and the clients' prediction alike. The tyre tuning is in handling.ts.
 *
 * Units: world pixels, drawn 1:1 (car games have no camera zoom). Velocities are matter.js units — pixels per 1000/60 ms (`PHYSICS_STEP_MS`)
 * — which is also the physics step, so one step moves a body by exactly its velocity.
 * Accelerations are "velocity change per physics step".
 */

/** Physics sub-steps per input tick (`TICK_RATE`): 30 inputs/s × 2 = physics at 60 Hz. */
export const PHYSICS_SUBSTEPS = 2;
/** Matter's native step; `1000 / TICK_RATE / PHYSICS_SUBSTEPS` must equal it. */
export const PHYSICS_STEP_MS = 1000 / 60;

/** A car is a rectangle that faces +x at angle 0 (length along x). */
export const CAR_LENGTH = 18;
export const CAR_WIDTH = 9;
/** A road lane is this wide: 2 car widths (car-arena-race's `road` pieces). */
export const LANE_WIDTH = 2 * CAR_WIDTH;
/** Car-vs-car / car-vs-wall bounce. */
export const CAR_RESTITUTION = 0.3;

/**
 * Top forward speed per minute, on road. (car-roquelike's destruction front, and with it its
 * camera, moves at 95% of it: 22500 per minute.)
 */
export const CAR_MAX_SPEED_PER_MINUTE = 22500 / 0.95;
/** Top forward speed, per physics step. */
export const CAR_MAX_SPEED = CAR_MAX_SPEED_PER_MINUTE / (60000 / PHYSICS_STEP_MS);
/** Share of the top speed a car keeps on dirt. */
export const DIRT_SPEED_FACTOR = 0.5;

/** Engine: forward speed gained per step at full throttle, while below the target speed. */
export const CAR_ACCEL = 0.045;
/** Brake (stick centered) deceleration per step; also how fast a car shoved backwards recovers. */
export const CAR_BRAKE = 0.27;
/** Share of forward speed kept per step while coasting or above the target speed (rolling drag). */
export const CAR_COAST_KEEP = 0.985;

/** Turn rate (radians per step) at full steer (see `CAR_MAX_WHEEL_ANGLE` in handling.ts). */
export const CAR_TURN_RATE = 0.06;
/** Below this forward speed, the full-lock wheel angle stops growing. */
export const CAR_FULL_TURN_SPEED = 1.8;

/**
 * Directional steering: the player gives the direction to drive in and the car steers toward it.
 * Steering grows with the angle between that direction and the car's heading, reaching full
 * steer at this angle (smaller = more aggressive).
 */
export const CAR_STEER_FULL_ANGLE = (60 * Math.PI) / 180;
/** Directions shorter than this count as "stick centered" (the car brakes). */
export const CAR_INPUT_DEADZONE = 0.05;

/**
 * Reverse: a wanted direction within this angle of straight behind the car brakes it (like a
 * centered stick) while it rolls forward faster than `CAR_REVERSE_ENGAGE_SPEED`; below that, the
 * car backs up toward it, steering its rear at it, up to `CAR_REVERSE_SPEED_FACTOR` of top speed.
 */
export const CAR_REVERSE_CONE = (25 * Math.PI) / 180;
/**
 * Once the car is backing up faster than `CAR_REVERSING_SPEED`, the reverse cone widens to the whole rear half
 * (180° in total, ±90° about straight behind): only a direction
 * within `CAR_FORWARD_CONE` of straight ahead drives forward again (every other one keeps reversing).
 */
export const CAR_FORWARD_CONE = (90 * Math.PI) / 180;
export const CAR_REVERSING_SPEED = 0.1;
export const CAR_REVERSE_ENGAGE_SPEED = 0.3;
export const CAR_REVERSE_SPEED_FACTOR = 0.35;
/** Engine in reverse: backward speed gained per step at full throttle. */
export const CAR_REVERSE_ACCEL = CAR_ACCEL;
