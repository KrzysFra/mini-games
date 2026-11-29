import { TICK_RATE } from "../../constants.js";

/**
 * pill-street: a 2.5D test bed. The world is a top-down field (`FIELD_WIDTH` × `FIELD_DEPTH` matter
 * units, +x right, +y towards the viewer) seen through an orthographic oblique projection
 * (`projection.ts`) that squashes the depth axis into the 1920×1080 screen. Every length below is in
 * field units; an x length is also screen pixels, a y length is `DEPTH_SCALE` times as many pixels.
 */

/** The field, top-down. */
export const FIELD_WIDTH = 1920;
export const FIELD_DEPTH = 1920;

/** The logical screen the field is drawn on (the whole depth fits its height). */
export const SCREEN_WIDTH = 1920;
export const SCREEN_HEIGHT = 1080;

/** Screen pixels per field unit along the depth axis (9 / 16): the squash. */
export const DEPTH_SCALE = SCREEN_HEIGHT / FIELD_DEPTH;

/**
 * The back wall's front face stands at this depth: the strip behind it (the top of the screen) is
 * the wall's facade, not walkable ground.
 */
export const BACK_WALL_Y = 300;

/** A pill's footprint: a circle on the ground (also the shadow's size). */
export const PILL_RADIUS = 30;

/** Physics: `PHYSICS_SUBSTEPS` matter steps of `PHYSICS_STEP_MS` per input tick (the room's fixed tick). */
export const PHYSICS_SUBSTEPS = 2;
export const PHYSICS_STEP_MS = 1000 / TICK_RATE / PHYSICS_SUBSTEPS;

/** Full-stick walking speed, field units per second (the same in every direction on the ground). */
export const WALK_SPEED = 430;
/** How fast a pill gets up to speed / comes to a stop, field units per second². */
export const WALK_ACCEL = 5200;
export const WALK_DECEL = 6500;

/** Stick lengths under this don't turn the pill (it keeps facing where it last walked). */
export const FACING_MIN_INPUT = 0.2;

/** Matter's velocity unit: field units per `MATTER_BASE_DELTA_MS` (matter's `Body._baseDelta`). */
export const MATTER_BASE_DELTA_MS = 1000 / 60;
