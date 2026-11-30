import { TICK_RATE } from "../../constants.js";
import { DEPTH_SCALE } from "../pill-street/constants.js";
import type { ObliqueProjection } from "../pill-street/projection.js";

/**
 * pill-volley: pills play volleyball on a beach court, built on pill-street's 2.5D look. The field is
 * top-down and centered on the net: x runs along the court (team 0 plays on the left, x < 0; team 1
 * on the right), y across it (+y towards the viewer), z is height above the sand. Lengths are field
 * units; height is screen pixels like pill-street's (the projection doesn't scale it). Speeds are per
 * second, accelerations per second².
 */

/** Half the court's length (each team's half is `COURT_HALF_LENGTH` deep) and half its width. */
export const COURT_HALF_LENGTH = 600;
export const COURT_HALF_WIDTH = 300;

/** Where pills can walk: the court plus a run-off strip round it (walls beyond). */
export const RUNOFF_X = 800;
export const RUNOFF_BACK = 440;
export const RUNOFF_FRONT = 420;

/** The net: the plane x = 0, its posts at y = ±`NET_HALF_SPAN`, its top tape `NET_HEIGHT` up. */
export const NET_HEIGHT = 175;
export const NET_HALF_SPAN = 360;
/** The net's footprint thickness for walking (pills never cross it). */
export const NET_THICKNESS = 8;

/**
 * The camera: pill-street's depth squash plus a shear (so the net, which faces along x, is seen as a
 * parallelogram, not edge-on), the net's center at screen (960, 700).
 */
export const VOLLEY_VIEW: ObliqueProjection = { originX: 960, originY: 700, depthScale: DEPTH_SCALE, shear: 0.3 };

/** Physics: `PHYSICS_SUBSTEPS` steps of `PHYSICS_STEP_MS` per input tick (the room's fixed tick). */
export const PHYSICS_SUBSTEPS = 2;
export const PHYSICS_STEP_MS = 1000 / TICK_RATE / PHYSICS_SUBSTEPS;
export const PHYSICS_STEP_S = PHYSICS_STEP_MS / 1000;

/** Walking on sand: a bit quicker than the street, and snappy. */
export const VOLLEY_WALK = { speed: 500, accel: 5600, decel: 7000 };
/** Share of the walking acceleration a pill has in the air (it mostly keeps the jump's momentum). */
export const AIR_CONTROL = 0.18;

/** Pills' jump: up at `JUMP_SPEED` against `PILL_GRAVITY` (apex ≈ 115 up after ≈ 0.34 s). */
export const PILL_GRAVITY = 2000;
export const JUMP_SPEED = 680;
export const JUMP_APEX = JUMP_SPEED * JUMP_SPEED / (2 * PILL_GRAVITY);
export const JUMP_RISE_S = JUMP_SPEED / PILL_GRAVITY;

/** A dive (X): a lunge along the stick, then lying in the sand a moment, no control. In ticks. */
export const DIVE_SPEED = 820;
export const DIVE_TICKS = 9;
export const DIVE_RECOVER_TICKS = 14;
/** The lunge slows down by this share per second. */
export const DIVE_DRAG = 2.4;

/** The ball. */
export const BALL_RADIUS = 15;
export const BALL_GRAVITY = 980;
/** Bounces on the sand keep this much of the vertical / horizontal speed. */
export const BALL_BOUNCE = 0.42;
export const BALL_BOUNCE_FRICTION = 0.7;
/** Rolling on the sand: horizontal speed lost per second (share). */
export const BALL_ROLL_DRAG = 3;

/**
 * Reach. Standing (or running, diving): the ball's center within `GROUND_REACH` of the pill's center
 * on the ground, between `GROUND_REACH_LOW` and `GROUND_REACH_HIGH` up, and coming down (`vz` below
 * `CONTACT_MAX_RISE`). In the air: within `AIR_REACH`, `AIR_REACH_LOW`..`AIR_REACH_HIGH` above the
 * pill's feet. A diving pill reaches further (`DIVE_REACH`), lower.
 */
export const GROUND_REACH = 66;
export const GROUND_REACH_LOW = 20;
export const GROUND_REACH_HIGH = 172;
export const DIVE_REACH = 96;
export const CONTACT_MAX_RISE = 60;
export const AIR_REACH = 72;
export const AIR_REACH_LOW = 105;
export const AIR_REACH_HIGH = 215;
/** The height a ground contact ideally happens at (the landing marker shows where the ball gets there). */
export const CONTACT_MARK_Z = 100;
/** After any contact the ball can't be touched again for this many physics steps. */
export const CONTACT_COOLDOWN_STEPS = 8;

/** Where passes go (a setter's spot), and sets (an attacker's): distance from the net on the team's side. */
export const SET_ZONE_X = 200;
export const ATTACK_ZONE_X = 105;

/** Shot heights (the ball's apex) and speeds. */
export const PASS_APEX = 340;
export const DIG_APEX = 290;
export const SET_APEX = 400;
export const OVER_APEX = 330;
export const SERVE_APEX = 300;
export const SPIKE_SPEED = 1450;
export const BLOCK_SPEED = 650;

/** The serve: the ball tossed (`SERVE_TOSS_SPEED` up from `SERVE_HOLD_Z`), hit `SERVE_TOSS_TICKS` later. */
export const SERVE_HOLD_Z = 105;
export const SERVE_TOSS_SPEED = 470;
export const SERVE_TOSS_TICKS = 14;
/** The server stands this far behind its baseline. */
export const SERVE_LINE_OFFSET = 70;
/** A serve can't be hit sooner than this into the serve phase; nobody serving by then: the ball is served. */
export const SERVE_MIN_TICKS = Math.round(0.5 * TICK_RATE);
export const SERVE_AUTO_TICKS = 7 * TICK_RATE;

/** Phase lengths (ticks). */
export const INTRO_TICKS = 3 * TICK_RATE;
export const POINT_TICKS = Math.round(2.2 * TICK_RATE);
export const SET_OVER_TICKS = 4 * TICK_RATE;
export const MATCH_OVER_TICKS = 7 * TICK_RATE;

/** Most pills a team has (8 seats, two teams). */
export const MAX_TEAM_SIZE = 4;
