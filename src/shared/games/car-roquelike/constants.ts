/**
 * Tuning for car-roquelike, shared by the server simulation and the client's prediction. The cars
 * themselves (size, speed, handling) are tuned in `../cars/constants.ts`.
 *
 * Units: world pixels; velocities per physics step (see `../cars/constants.ts`).
 */

import { TICK_RATE } from "../../constants.js";
import { CAR_MAX_SPEED, CAR_MAX_SPEED_PER_MINUTE, PHYSICS_SUBSTEPS } from "../cars/constants.js";

/**
 * The world: one randomly generated, endless road (`road.ts`), starting at the origin heading
 * north. Everything else, in every direction, is dirt.
 */
export const ROAD_WIDTH = 180;
/** The camera is on the road this far (along it) ahead of the destruction front (see camera.ts). */
export const CAMERA_AHEAD_OF_FRONT = 450;
/** The game's logical screen size (`main.ts`; `Scale.FIT` keeps it whatever the window). */
export const SCREEN_WIDTH = 1920;
export const SCREEN_HEIGHT = 1080;
/**
 * Half the world area the camera shows: there's no zoom (1 unit = 1 pixel). The view reaches 540
 * above and below its center, so the spawn grid (about 290..330 below the camera at the start,
 * just ahead of the front) is in the lower part of it.
 */
export const VIEW_HALF_WIDTH = SCREEN_WIDTH / 2;
export const VIEW_HALF_HEIGHT = SCREEN_HEIGHT / 2;

/** The destruction front's speed as a share of a car's top speed, so cars can pull away from it. */
export const DESTRUCTION_SPEED_FACTOR = 0.95;
/** The game's speed: how far the destruction front, and with it the camera, moves along the road per minute. */
export const CAMERA_SPEED_PER_MINUTE = DESTRUCTION_SPEED_FACTOR * CAR_MAX_SPEED_PER_MINUTE;
/**
 * Ticks (`TICK_RATE`) of countdown at the start of a round: the running start. Every car drives
 * straight north up the first straight at top speed, out of the players' control, and the
 * destruction front (with the camera) follows at the same speed (see destruction.ts).
 */
export const COUNTDOWN_TICKS = 4 * TICK_RATE;
/**
 * Once only one car is left in a round that had two or more, the winner's text ("<name> has
 * won!!") shows this many ticks, then the world fades to black for `WIN_FADE_TICKS` and the
 * round restarts.
 */
export const WIN_TEXT_TICKS = 5 * TICK_RATE;
export const WIN_FADE_TICKS = 1 * TICK_RATE;
/** How far up the road the cars (and the front) get during the countdown. */
export const RUNNING_START_DISTANCE = COUNTDOWN_TICKS * PHYSICS_SUBSTEPS * CAR_MAX_SPEED;
