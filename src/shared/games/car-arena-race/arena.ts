import { CAR_MAX_SPEED, DIRT_SPEED_FACTOR } from "../cars/constants.js";
import type { CarInput } from "../cars/controls.js";
import { stepCarPhysics, type CarPhysics } from "../cars/world.js";
import type { ArenaMap } from "./map.js";
import { isOnMapPiece } from "./map-piece.js";

/**
 * car-arena-race's world: endless dirt with the map's road pieces on it (`map.ts`). The camera is
 * fixed on the origin with no zoom (1 unit = 1 pixel), so a map is laid out on the screen. Run
 * identically by the server (authoritative) and the client (prediction).
 */

/** The plain road pieces (straights, corners) are this wide (car-roquelike's width); `road` pieces are as wide as their lanes. */
export const ROAD_WIDTH = 180;

/** Whether (x, y) is on one of the map's road pieces (else dirt). */
export const isOnRoad = (map: ArenaMap, x: number, y: number): boolean =>
  map.pieces.some(piece => isOnMapPiece(piece, x, y, ROAD_WIDTH));

/** Advance the arena by one input tick: every car drives, at half top speed on dirt. */
export function stepArena(
  map: ArenaMap,
  physics: CarPhysics,
  inputs: ReadonlyMap<string, CarInput>,
  subSteps: number,
  subDtMs: number,
): void {
  const topSpeedAt = ({ position }: { position: { x: number; y: number } }) =>
    isOnRoad(map, position.x, position.y) ? CAR_MAX_SPEED : CAR_MAX_SPEED * DIRT_SPEED_FACTOR;
  stepCarPhysics(physics, inputs, topSpeedAt, subSteps, subDtMs);
}
