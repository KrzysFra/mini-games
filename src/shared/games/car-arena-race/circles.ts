import { isOnRoad } from "./arena.js";
import { worldToBuilding } from "./building.js";
import type { ArenaMap } from "./map.js";

/**
 * car-arena-race's goal circles. Once the match starts, a green circle appears at a random spot
 * (`rollCircle`). The first car to reach it turns it orange, and a new green one appears: every
 * other car still in the round is in danger until it reaches the orange circle too. Once only one
 * car is left in danger, it loses a life and the orange circle goes. If anyone reaches the green
 * circle while the orange one is still there, every car in danger loses a life (then the green one
 * turns orange as before). A car reaches a circle when its center is in it.
 *
 * Server only (clients see the circles and dangers in the room state), so it may roll dice: the
 * random source is passed in.
 */

export const CIRCLE_RADIUS = 70;
/** At least this share of a circle is on goal ground (see `GoalGround`). */
export const MIN_DRIVABLE_SHARE = 0.5;
/** A new green circle is at least this far (center to center) from the orange one, where the map allows. */
export const MIN_CIRCLE_GAP = 6 * CIRCLE_RADIUS;
/**
 * Circles stay this far inside the fixed 1920×1080 screen (centered on the origin), more at the top
 * and bottom, where the HUD's texts are.
 */
const SCREEN_HALF_WIDTH = 960;
const SCREEN_HALF_HEIGHT = 540;
const MARGIN_X = 40;
const MARGIN_Y = 80;

export interface Point { x: number, y: number }

/**
 * Which ground counts when placing a green circle (the room settings' `goalGround`). Every point is
 * one of: building (inside a building, even over road), road, or dirt (neither). At least one is on.
 */
export interface GoalGround {
  road: boolean;
  building: boolean;
  dirt: boolean;
}

/** Road only: the original rule. */
export const DEFAULT_GOAL_GROUND: GoalGround = { road: true, building: false, dirt: false };

/** The circles and who's in danger: the server's round state. */
export interface CircleState {
  /** The circle to reach first (none before the match starts). */
  green: Point | undefined;
  /** The circle the cars in danger must reach (none = nobody is in danger). */
  orange: Point | undefined;
  /** Player ids that haven't reached the orange circle yet. */
  danger: Set<string>;
}

export const createCircleState = (): CircleState => ({ green: undefined, orange: undefined, danger: new Set() });

export const isInCircle = (circle: Point, x: number, y: number): boolean =>
  Math.hypot(x - circle.x, y - circle.y) <= CIRCLE_RADIUS;

/** Whether (x, y) is ground that counts for a circle: building if in one, else road, else dirt. */
export function isGoalGround(map: ArenaMap, x: number, y: number, ground: GoalGround = DEFAULT_GOAL_GROUND): boolean {
  for (const building of map.buildings ?? []) {
    const { u, v } = worldToBuilding(building, x, y);
    if (Math.abs(u) <= building.width / 2 && Math.abs(v) <= building.height / 2) return ground.building;
  }
  return isOnRoad(map, x, y) ? ground.road : ground.dirt;
}

/** Sample points per row / column across a circle's bounding square (those inside it count). */
const SAMPLES = 11;

/** The share (0..1) of a circle at (x, y) on goal ground (`ground`), sampled on a grid. */
export function goalGroundShare(map: ArenaMap, x: number, y: number, ground: GoalGround = DEFAULT_GOAL_GROUND): number {
  let inside = 0;
  let drivable = 0;
  for (let i = 0; i < SAMPLES; i++) {
    for (let j = 0; j < SAMPLES; j++) {
      const dx = ((i + 0.5) / SAMPLES * 2 - 1) * CIRCLE_RADIUS;
      const dy = ((j + 0.5) / SAMPLES * 2 - 1) * CIRCLE_RADIUS;
      if (Math.hypot(dx, dy) > CIRCLE_RADIUS) continue;
      inside++;
      if (isGoalGround(map, x + dx, y + dy, ground)) drivable++;
    }
  }
  return drivable / inside;
}

const ATTEMPTS = 400;

/**
 * A random spot for a green circle: on the screen, at least `MIN_DRIVABLE_SHARE` of it on goal
 * ground (`ground`) and, where it can, `MIN_CIRCLE_GAP` from `away` (the orange circle). A map with
 * no such spot at all gets its spawn point.
 */
export function rollCircle(
  map: ArenaMap, random: () => number, away?: Point, ground: GoalGround = DEFAULT_GOAL_GROUND,
): Point {
  const maxX = SCREEN_HALF_WIDTH - CIRCLE_RADIUS - MARGIN_X;
  const maxY = SCREEN_HALF_HEIGHT - CIRCLE_RADIUS - MARGIN_Y;
  let fallback: Point | undefined;
  for (let i = 0; i < ATTEMPTS; i++) {
    const x = (random() * 2 - 1) * maxX;
    const y = (random() * 2 - 1) * maxY;
    if (goalGroundShare(map, x, y, ground) < MIN_DRIVABLE_SHARE) continue;
    if (!away || Math.hypot(x - away.x, y - away.y) >= MIN_CIRCLE_GAP) return { x, y };
    fallback ??= { x, y };
  }
  return fallback ?? { ...map.spawn };
}

/**
 * One tick of the circles' rules, for the cars still in the round (by player id, their centers).
 * Updates `state` and returns the players who lose a life this tick (each at most once). Before the
 * match starts there's no green circle: call `startCircles` then.
 */
export function stepCircles(
  state: CircleState,
  map: ArenaMap,
  cars: ReadonlyMap<string, Point>,
  random: () => number,
  ground: GoalGround = DEFAULT_GOAL_GROUND,
): Set<string> {
  const hits = new Set<string>();
  for (const id of state.danger) {
    if (!cars.has(id)) state.danger.delete(id);
  }

  if (state.orange) {
    const orange = state.orange;
    for (const id of state.danger) {
      const car = cars.get(id);
      if (isInCircle(orange, car.x, car.y)) state.danger.delete(id);
    }
    settleOrange(state, hits);
  }

  const green = state.green;
  if (green && [...cars.values()].some(car => isInCircle(green, car.x, car.y))) {
    // Reached while the orange one is still there: everyone still in danger is hit
    if (state.orange) {
      for (const id of state.danger) hits.add(id);
    }
    state.orange = green;
    state.danger = new Set([...cars].filter(([, car]) => !isInCircle(green, car.x, car.y)).map(([id]) => id));
    state.green = rollCircle(map, random, green, ground);
    settleOrange(state, hits);
  }
  return hits;
}

/** The match starts: the first green circle appears. */
export function startCircles(
  state: CircleState, map: ArenaMap, random: () => number, ground: GoalGround = DEFAULT_GOAL_GROUND,
): void {
  state.green = rollCircle(map, random, undefined, ground);
  state.orange = undefined;
  state.danger.clear();
}

/** Once at most one car is left in danger, it loses a life and the orange circle goes. */
function settleOrange(state: CircleState, hits: Set<string>) {
  if (!state.orange || state.danger.size > 1) return;
  for (const id of state.danger) hits.add(id);
  state.danger.clear();
  state.orange = undefined;
}
