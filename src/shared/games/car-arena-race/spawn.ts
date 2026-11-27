import { MAX_PLAYERS_PER_ROOM } from "../../constants.js";
import { CAR_LENGTH, CAR_WIDTH } from "../cars/constants.js";
import type { CarSnapshot } from "../cars/world.js";

/**
 * Where cars start in car-arena-race: on a circle of `SPAWN_RADIUS` around the map's spawn point
 * (`ArenaMap.spawn`), each at a random spot on it and facing a random way, never overlapping.
 *
 * The circle has one slot per seat, evenly spaced; per game the slots are shuffled over the seats,
 * the whole circle is turned by a random angle, and every slot moves along it by up to
 * `SPOT_JITTER`. Two cars can then come no closer (along the circle) than `MIN_SPOT_ANGLE`: far
 * enough apart whatever way they face.
 */

export const SPAWN_RADIUS = 4 * CAR_LENGTH;
/** Angle between neighbouring slots on the circle. */
const SLOT_ANGLE = (2 * Math.PI) / MAX_PLAYERS_PER_ROOM;
/** Two cars facing any way don't touch while their centers are a car's diagonal (+ a bit) apart. */
const MIN_SPOT_DISTANCE = Math.hypot(CAR_LENGTH, CAR_WIDTH) + 2.25;
/** The angle along the circle that keeps two car centers `MIN_SPOT_DISTANCE` apart. */
const MIN_SPOT_ANGLE = 2 * Math.asin(MIN_SPOT_DISTANCE / 2 / SPAWN_RADIUS);
/** How far (as an angle, either way) a slot's spot may move along the circle. */
export const SPOT_JITTER = (SLOT_ANGLE - MIN_SPOT_ANGLE) / 2;

/**
 * Server only (clients adopt the cars from the state): a start pose per seat
 * (`MAX_PLAYERS_PER_ROOM`) around `center`, at rest, from `random` (0..1, e.g. `Math.random`).
 */
export function rollSpawnPoses(random: () => number, center: { x: number, y: number } = { x: 0, y: 0 }): CarSnapshot[] {
  const slots = Array.from({ length: MAX_PLAYERS_PER_ROOM }, (_, i) => i);
  for (let i = slots.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [slots[i], slots[j]] = [slots[j], slots[i]];
  }
  const turn = random() * 2 * Math.PI;
  return slots.map(slot => {
    const at = turn + slot * SLOT_ANGLE + (random() * 2 - 1) * SPOT_JITTER;
    return {
      x: center.x + Math.cos(at) * SPAWN_RADIUS,
      y: center.y + Math.sin(at) * SPAWN_RADIUS,
      angle: random() * 2 * Math.PI - Math.PI,
      vx: 0, vy: 0, av: 0,
    };
  });
}
