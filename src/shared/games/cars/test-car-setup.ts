import { isMapName } from "../car-arena-race/map.js";
import { PLAYER_COLOR_SETS, sanitizePlayerColors, type PlayerColors } from "../../player-colors.js";
import { CAR_MODELS } from "./designs.js";

/**
 * The car editor's waypoint test cars, as data (dev tool only; shared so the dev server's save route
 * sanitizes setups the same way): each car's route, design and colors, and named setups of them, each
 * made on (and tied to) a car-arena-race map.
 */

export interface Point {
  x: number;
  y: number;
}

/**
 * A waypoint test car: it starts at `start` and drives to each of its `waypoints` in turn, then back
 * to the start, and round again. `design`: "" = the design being edited, else a saved design's name
 * or combination (`CAR_MODELS`); `colors`: its paint.
 */
export interface TestCarRoute {
  start: Point;
  waypoints: Point[];
  design: string;
  colors: PlayerColors;
}

/** A saved set of test cars, on the map it was made on. Also its file name: `isSetupName`. */
export interface TestCarSetup {
  name: string;
  map: string;
  cars: TestCarRoute[];
}

/** At most this many waypoints per car, and cars. */
export const MAX_WAYPOINTS = 64;
export const MAX_TEST_CARS = 16;
/** Route points stay within this far of the arena's center (the screen plus a margin). */
const MAX_COORDINATE = 2000;

/** Setup names: letters, digits, `-` and `_` (they're file names too). */
export const isSetupName = (name: unknown): name is string =>
  typeof name === "string" && /^[a-zA-Z0-9_-]{1,40}$/.test(name);

/** The colors a new test car gets: the default player color sets, in turn. */
export const testCarColors = (index: number): PlayerColors =>
  ({ ...PLAYER_COLOR_SETS[((index % PLAYER_COLOR_SETS.length) + PLAYER_COLOR_SETS.length) % PLAYER_COLOR_SETS.length] });

const sanitizePoint = (value: unknown): Point | undefined => {
  if (typeof value !== "object" || value === null) { return undefined; }
  const { x, y } = value as Record<string, unknown>;
  if (typeof x !== "number" || typeof y !== "number" || !Number.isFinite(x) || !Number.isFinite(y)) { return undefined; }
  const clampCoordinate = (v: number) => Math.max(-MAX_COORDINATE, Math.min(MAX_COORDINATE, v));
  return { x: clampCoordinate(x), y: clampCoordinate(y) };
};

/**
 * Test cars from stored JSON, cleaned: invalid cars / points left out, unknown designs = the one being
 * edited, missing or invalid colors = `testCarColors` of the car's place.
 */
export function sanitizeTestCars(value: unknown): TestCarRoute[] {
  if (!Array.isArray(value)) { return []; }
  const cars: TestCarRoute[] = [];
  for (const item of value.slice(0, MAX_TEST_CARS)) {
    if (typeof item !== "object" || item === null) { continue; }
    const record = item as Record<string, unknown>;
    const start = sanitizePoint(record.start);
    if (!start) { continue; }
    const waypoints = (Array.isArray(record.waypoints) ? record.waypoints : [])
      .map(sanitizePoint).filter(p => p !== undefined).slice(0, MAX_WAYPOINTS);
    const design = typeof record.design === "string" && CAR_MODELS[record.design] ? record.design : "";
    const colors = sanitizePlayerColors(record.colors) ?? testCarColors(cars.length);
    cars.push({ start, waypoints, design, colors });
  }
  return cars;
}

/** A setup from JSON (named `name`), or undefined if it isn't one. */
export function sanitizeTestCarSetup(value: unknown, name: string): TestCarSetup | undefined {
  if (!isSetupName(name) || typeof value !== "object" || value === null) { return undefined; }
  const record = value as Record<string, unknown>;
  if (!isMapName(record.map)) { return undefined; }
  return { name, map: record.map, cars: sanitizeTestCars(record.cars) };
}
