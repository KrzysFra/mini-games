import Matter from "matter-js";
import { wrapAngle } from "../cars/road-piece.js";
import type { CarPhysics } from "../cars/world.js";

const { Bodies, Body, Composite } = Matter;

/**
 * A building on a car-arena-race map: a solid rectangle the cars can't drive into (a static matter body,
 * immovable: cars bounce off it). Placed freely: its center, its size along its own axes and its angle.
 */
export interface MapBuilding {
  x: number;
  y: number;
  /** Along its own x axis (at angle 0: east-west). */
  width: number;
  /** Along its own y axis (at angle 0: north-south). */
  height: number;
  /** Radians, clockwise on screen (+y down), like the pieces' headings. */
  angle: number;
}

/** A building's side: at least / at most. */
export const MIN_BUILDING_SIZE = 20;
export const MAX_BUILDING_SIZE = 4000;
/** Most buildings in a map. */
export const MAX_MAP_BUILDINGS = 200;

const finite = (value: unknown, min: number, max: number): number | undefined =>
  typeof value === "number" && Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : undefined;

/** A building from untrusted input (clamped), or undefined if it isn't one. */
export function sanitizeBuilding(raw: unknown, maxCoordinate: number): MapBuilding | undefined {
  const building = raw as Record<string, unknown> | null;
  const x = finite(building?.x, -maxCoordinate, maxCoordinate);
  const y = finite(building?.y, -maxCoordinate, maxCoordinate);
  const width = finite(building?.width, MIN_BUILDING_SIZE, MAX_BUILDING_SIZE);
  const height = finite(building?.height, MIN_BUILDING_SIZE, MAX_BUILDING_SIZE);
  const angle = finite(building?.angle, -1e6, 1e6);
  if ([x, y, width, height, angle].some(value => value === undefined)) return undefined;
  return { x, y, width, height, angle: wrapAngle(angle) };
}

/** A point in a building's own frame (from its center, along its axes) → world. */
export function buildingToWorld(building: MapBuilding, u: number, v: number): { x: number, y: number } {
  const cos = Math.cos(building.angle);
  const sin = Math.sin(building.angle);
  return { x: building.x + u * cos - v * sin, y: building.y + u * sin + v * cos };
}

/** A world point → the building's own frame (`u` along its width, `v` along its height, from its center). */
export function worldToBuilding(building: MapBuilding, x: number, y: number): { u: number, v: number } {
  const cos = Math.cos(building.angle);
  const sin = Math.sin(building.angle);
  const dx = x - building.x;
  const dy = y - building.y;
  return { u: dx * cos + dy * sin, v: -dx * sin + dy * cos };
}

/** The signs of the corners in the building's frame, in order: top left, top right, bottom right, bottom left (at angle 0). */
export const CORNER_SIGNS: readonly (readonly [number, number])[] = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
export type CornerIndex = 0 | 1 | 2 | 3;

/** Its four corners in world coordinates, in `CORNER_SIGNS` order (going round). */
export const buildingCorners = (building: MapBuilding): { x: number, y: number }[] =>
  CORNER_SIGNS.map(([su, sv]) => buildingToWorld(building, su * building.width / 2, sv * building.height / 2));

/** Whether (x, y) is inside the building (`margin` grows it on every side). */
export function isInBuilding(building: MapBuilding, x: number, y: number, margin = 0): boolean {
  const { u, v } = worldToBuilding(building, x, y);
  return Math.abs(u) <= building.width / 2 + margin && Math.abs(v) <= building.height / 2 + margin;
}

/** The static bodies of the buildings put in each car world (`setBuildingBodies`). */
const buildingBodies = new WeakMap<CarPhysics, Matter.Body[]>();

/**
 * Put these buildings in a car world as static bodies (replacing the ones put there before): cars hit
 * them and can't move them. The server and the client's prediction both call it with the map's buildings.
 */
export function setBuildingBodies(physics: CarPhysics, buildings: readonly MapBuilding[]): void {
  const world = physics.engine.world;
  for (const body of buildingBodies.get(physics) ?? []) Composite.remove(world, body);
  const bodies = buildings.map(building => {
    const body = Bodies.rectangle(building.x, building.y, building.width, building.height, {
      isStatic: true,
      friction: 0.05,
      label: "building",
    });
    Body.setAngle(body, building.angle);
    return body;
  });
  Composite.add(world, bodies);
  buildingBodies.set(physics, bodies);
}
