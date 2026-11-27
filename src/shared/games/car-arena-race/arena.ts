import { CAR_MAX_SPEED, DIRT_SPEED_FACTOR } from "../cars/constants.js";
import { stepCarPhysics, type CarPhysics } from "../cars/world.js";
import type { CarInput } from "../cars/controls.js";

/**
 * car-arena-race's world: endless dirt with a crossroads at the origin, two straight roads (one
 * east–west, one north–south) crossing there and running on forever. The camera is fixed on the
 * origin with no zoom (1 unit = 1 pixel), so the crossing is in the middle of the screen. Run identically by the
 * server (authoritative) and the client (prediction).
 */

export const ROAD_WIDTH = 180;

/** Whether (x, y) is on one of the two roads (else dirt). */
export const isOnRoad = (x: number, y: number): boolean =>
  Math.abs(x) <= ROAD_WIDTH / 2 || Math.abs(y) <= ROAD_WIDTH / 2;

/** Advance the arena by one input tick: every car drives, at half top speed on dirt. */
export function stepArena(
  physics: CarPhysics,
  inputs: ReadonlyMap<string, CarInput>,
  subSteps: number,
  subDtMs: number,
): void {
  stepCarPhysics(physics, inputs, topSpeedAt, subSteps, subDtMs);
}

const topSpeedAt = ({ position }: { position: { x: number; y: number } }) =>
  isOnRoad(position.x, position.y) ? CAR_MAX_SPEED : CAR_MAX_SPEED * DIRT_SPEED_FACTOR;
