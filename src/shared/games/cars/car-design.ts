import { PHYSICS_STEP_MS } from "./constants.js";

/**
 * A car design (made with the `car-editor` dev tool, saved as `designs/<name>.json`): the car's
 * invisible physics rectangle, its mass, its axles (grip, steering, engine) and top speed, and the
 * shapes it is drawn with. The car faces +x at angle 0 (length along x, width along y, +y = right
 * of the car). Every length is in world pixels, measured from the rectangle's center.
 *
 * Units: `topSpeed` is in px per second; grip (`staticFriction` / `friction`) and `power` are
 * accelerations per physics step (velocity change per `PHYSICS_STEP_MS`, as in `handling.ts`).
 * Angles are radians. Pure data: `sanitizeCarDesign` makes untrusted JSON into one.
 */

/** Which of a player's three colors (`PlayerColors`) a shape's fill or stroke uses. */
export type ColorSlot = "border" | "main" | "accent";
export const COLOR_SLOTS: readonly ColorSlot[] = ["border", "main", "accent"];

export interface CarAxle {
  /** Along the car from the rectangle's center (+ = forward). */
  x: number;
  /** The most this axle's tyres change the car's sideways speed per step while gripping. */
  staticFriction: number;
  /** The same once the axle slides fully (blended in between, see `handling.ts`). */
  friction: number;
  steers: boolean;
  /** The wheels' largest angle (radians); negative = they turn against the stick (rear steering). */
  steerAngle: number;
  /** Forward acceleration per step this axle's engine gives at full throttle (0 = not driven). */
  power: number;
}

interface ShapePaint {
  /** Missing = not filled (lines are never filled). */
  fill?: ColorSlot;
  /** Missing = no outline. */
  stroke?: ColorSlot;
  strokeWidth: number;
}

export interface Point {
  x: number;
  y: number;
}

/** A rectangle: center, size, turned by `angle` about its center. */
export interface RectShape extends ShapePaint {
  kind: "rect";
  x: number;
  y: number;
  w: number;
  h: number;
  angle: number;
}

export interface LineShape extends ShapePaint {
  kind: "line";
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface PolygonShape extends ShapePaint {
  kind: "polygon";
  points: Point[];
}

export type CarShape = RectShape | LineShape | PolygonShape;

/**
 * A towing car's coupling point (e.g. a truck's fifth wheel), on its centerline (`x` along it from
 * the rectangle's center): a trailer's kingpin hangs there when the two are a `CarCombination`.
 */
export interface CarHitch {
  x: number;
}

/**
 * A trailer's coupling point, on its centerline (`x` along it from the rectangle's center): it hangs
 * on a towing car's `hitch` there. A towed trailer has no engine (its axles' power is ignored); it
 * brakes with its car.
 */
export interface CarKingpin {
  x: number;
}

export interface CarDesign {
  /** Also its file name and id: `isDesignName`. */
  name: string;
  /** The physics rectangle (never drawn), whole pixels. */
  length: number;
  width: number;
  /** matter density (mass per area). */
  density: number;
  /** Center of mass, offset from the rectangle's center (inside it). */
  centerOfMass: Point;
  /** Top forward speed on road, px per second (dirt: × `DIRT_SPEED_FACTOR`). */
  topSpeed: number;
  axles: CarAxle[];
  /** Drawn in order (later on top). */
  shapes: CarShape[];
  /** Missing = tows nothing. */
  hitch?: CarHitch;
  /** Missing = not a trailer. */
  kingpin?: CarKingpin;
}

export const MIN_CAR_LENGTH = 4;
export const MAX_CAR_LENGTH = 60;
export const MIN_CAR_WIDTH = 2;
export const MAX_CAR_WIDTH = 40;
export const MIN_DENSITY = 0.0001;
export const MAX_DENSITY = 0.02;
export const MIN_TOP_SPEED = 30;
export const MAX_TOP_SPEED = 2000;
export const MAX_AXLES = 6;
export const MAX_GRIP = 2;
export const MAX_POWER = 0.5;
export const MAX_STEER_ANGLE = (80 * Math.PI) / 180;
export const MAX_SHAPES = 64;
export const MIN_POLYGON_POINTS = 3;
export const MAX_POLYGON_POINTS = 32;
/** Shapes stay within this distance of the car's center on each axis. */
export const MAX_SHAPE_COORDINATE = 100;
export const MAX_STROKE_WIDTH = 10;
export const MIN_RECT_SIZE = 0.1;
/** A hitch's swing limit either way from straight behind (radians). */
export const MIN_HITCH_ANGLE = (5 * Math.PI) / 180;
export const MAX_HITCH_ANGLE = (170 * Math.PI) / 180;
export const DEFAULT_HITCH_ANGLE = Math.PI / 2;

export const isDesignName = (name: unknown): name is string =>
  typeof name === "string" && /^[a-z0-9_-]{1,40}$/.test(name);

const finite = (value: unknown, min: number, max: number): number | undefined =>
  typeof value === "number" && Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : undefined;

const wrapAngle = (angle: number) => Math.atan2(Math.sin(angle), Math.cos(angle));

const slot = (value: unknown): ColorSlot | undefined =>
  (COLOR_SLOTS as readonly unknown[]).includes(value) ? value as ColorSlot : undefined;

const coordinate = (value: unknown) => finite(value, -MAX_SHAPE_COORDINATE, MAX_SHAPE_COORDINATE);

/** A shape from untrusted input (clamped), or undefined if it isn't one. */
export function sanitizeCarShape(raw: unknown): CarShape | undefined {
  const shape = raw as Record<string, unknown> | null;
  if (!shape || typeof shape !== "object") return undefined;
  const paint: ShapePaint = { strokeWidth: finite(shape.strokeWidth, 0, MAX_STROKE_WIDTH) ?? 1 };
  const fill = slot(shape.fill);
  const stroke = slot(shape.stroke);
  if (fill) paint.fill = fill;
  if (stroke) paint.stroke = stroke;
  if (shape.kind === "rect") {
    const x = coordinate(shape.x), y = coordinate(shape.y);
    const w = finite(shape.w, MIN_RECT_SIZE, 2 * MAX_SHAPE_COORDINATE);
    const h = finite(shape.h, MIN_RECT_SIZE, 2 * MAX_SHAPE_COORDINATE);
    const angle = finite(shape.angle, -1e6, 1e6) ?? 0;
    if (x === undefined || y === undefined || w === undefined || h === undefined) return undefined;
    return { kind: "rect", x, y, w, h, angle: wrapAngle(angle), ...paint };
  }
  if (shape.kind === "line") {
    const x1 = coordinate(shape.x1), y1 = coordinate(shape.y1), x2 = coordinate(shape.x2), y2 = coordinate(shape.y2);
    if (x1 === undefined || y1 === undefined || x2 === undefined || y2 === undefined) return undefined;
    delete paint.fill;
    return { kind: "line", x1, y1, x2, y2, ...paint };
  }
  if (shape.kind === "polygon") {
    if (!Array.isArray(shape.points)) return undefined;
    if (shape.points.length < MIN_POLYGON_POINTS || shape.points.length > MAX_POLYGON_POINTS) return undefined;
    const points: Point[] = [];
    for (const rawPoint of shape.points as Record<string, unknown>[]) {
      const x = coordinate(rawPoint?.x), y = coordinate(rawPoint?.y);
      if (x === undefined || y === undefined) return undefined;
      points.push({ x, y });
    }
    return { kind: "polygon", points, ...paint };
  }
  return undefined;
}

/** An axle from untrusted input, clamped into a car `length` long; undefined if it isn't one. */
function sanitizeAxle(raw: unknown, length: number): CarAxle | undefined {
  const axle = raw as Record<string, unknown> | null;
  if (!axle || typeof axle !== "object") return undefined;
  const x = finite(axle.x, -length / 2, length / 2);
  if (x === undefined) return undefined;
  return {
    x,
    staticFriction: finite(axle.staticFriction, 0, MAX_GRIP) ?? 0.27,
    friction: finite(axle.friction, 0, MAX_GRIP) ?? 0.0945,
    steers: axle.steers === true,
    steerAngle: finite(axle.steerAngle, -MAX_STEER_ANGLE, MAX_STEER_ANGLE) ?? 0,
    power: finite(axle.power, 0, MAX_POWER) ?? 0,
  };
}

/** A coupling point (hitch, kingpin) from untrusted input, on a car `length` long; undefined if it isn't one. */
function sanitizeCouplingPoint(raw: unknown, length: number): { x: number } | undefined {
  const point = raw as Record<string, unknown> | null;
  if (!point || typeof point !== "object") return undefined;
  const x = finite(point.x, -length / 2, length / 2);
  return x === undefined ? undefined : { x };
}

/**
 * A design from untrusted input (a file, the editor's PUT): every number clamped into range, the
 * rectangle's size rounded to whole pixels, the center of mass, hitch and kingpin kept inside it,
 * invalid shapes and axles dropped (at most `MAX_SHAPES` / `MAX_AXLES` kept), an invalid hitch or
 * kingpin dropped. Undefined if it can't be one: no valid
 * name, no size, or no axle left.
 */
export function sanitizeCarDesign(raw: unknown): CarDesign | undefined {
  const design = raw as Record<string, unknown> | null;
  if (!design || typeof design !== "object" || !isDesignName(design.name)) return undefined;
  const rawLength = finite(design.length, MIN_CAR_LENGTH, MAX_CAR_LENGTH);
  const rawWidth = finite(design.width, MIN_CAR_WIDTH, MAX_CAR_WIDTH);
  if (rawLength === undefined || rawWidth === undefined) return undefined;
  const length = Math.round(rawLength);
  const width = Math.round(rawWidth);
  const com = design.centerOfMass as Record<string, unknown> | null;
  const centerOfMass = {
    x: finite(com?.x, -length / 2, length / 2) ?? 0,
    y: finite(com?.y, -width / 2, width / 2) ?? 0,
  };
  const axles = (Array.isArray(design.axles) ? design.axles : [])
    .map(axle => sanitizeAxle(axle, length)).filter(axle => axle !== undefined).slice(0, MAX_AXLES);
  if (axles.length === 0) return undefined;
  const shapes = (Array.isArray(design.shapes) ? design.shapes : [])
    .map(sanitizeCarShape).filter(shape => shape !== undefined).slice(0, MAX_SHAPES);
  const result: CarDesign = {
    name: design.name,
    length,
    width,
    density: finite(design.density, MIN_DENSITY, MAX_DENSITY) ?? 0.001,
    centerOfMass,
    topSpeed: finite(design.topSpeed, MIN_TOP_SPEED, MAX_TOP_SPEED) ?? 400,
    axles,
    shapes,
  };
  const hitch = sanitizeCouplingPoint(design.hitch, length);
  const kingpin = sanitizeCouplingPoint(design.kingpin, length);
  if (hitch) result.hitch = hitch;
  if (kingpin) result.kingpin = kingpin;
  return result;
}

/**
 * A combination (a file in `designs/` beside the designs, `kind: "combination"`): one drivable unit
 * made of a car (`car`: a design name, it needs a hitch) towing a trailer (`trailer`: a design name,
 * it needs a kingpin) that swings at most `maxAngle` either way from straight behind (radians).
 * `designs.ts` resolves the names (`CarCombination`).
 */
export interface CarCombinationSpec {
  /** Also its file name and id (one namespace with the designs): `isDesignName`. */
  name: string;
  kind: "combination";
  car: string;
  trailer: string;
  maxAngle: number;
}

export const isCombinationSpec = (value: unknown): boolean =>
  !!value && typeof value === "object" && (value as Record<string, unknown>).kind === "combination";

/** A combination from untrusted input (`maxAngle` clamped), or undefined if it isn't one. */
export function sanitizeCarCombinationSpec(raw: unknown): CarCombinationSpec | undefined {
  const spec = raw as Record<string, unknown> | null;
  if (!isCombinationSpec(spec) || !isDesignName(spec.name) || !isDesignName(spec.car) || !isDesignName(spec.trailer)) {
    return undefined;
  }
  return {
    name: spec.name,
    kind: "combination",
    car: spec.car,
    trailer: spec.trailer,
    maxAngle: finite(spec.maxAngle, MIN_HITCH_ANGLE, MAX_HITCH_ANGLE) ?? DEFAULT_HITCH_ANGLE,
  };
}

/** An axle as the handling uses it: its point relative to the center of mass (car frame). */
export interface AxleSpec {
  x: number;
  y: number;
  staticFriction: number;
  friction: number;
  /** Signed largest wheel angle; 0 for axles that don't steer. */
  steerAngle: number;
  /** Share of the engine force this axle puts down (0..1; all 0 when nothing is driven). */
  powerShare: number;
}

/** What `driveCar` needs of a design, in physics-step units (`carSpec`). */
export interface CarSpec {
  /** Top speed on road, px per physics step. */
  topSpeed: number;
  /** Total engine acceleration per step at full throttle (the axles' powers summed). */
  power: number;
  /** Front-most to rear-most axle (with one axle: 0.7 × length), for the speed-sensitive lock. */
  wheelbase: number;
  /** Whether every driven axle is on the center of mass's line along the car (its force can't turn it). */
  drivenOnCenterLine: boolean;
  axles: AxleSpec[];
}

const specs = new WeakMap<CarDesign, CarSpec>();

/** The handling values of a design (memoized per design object: designs are never changed in place). */
export function carSpec(design: CarDesign): CarSpec {
  let spec = specs.get(design);
  if (spec) return spec;
  const power = design.axles.reduce((sum, axle) => sum + axle.power, 0);
  const xs = design.axles.map(axle => axle.x);
  const wheelbase = design.axles.length > 1 ? Math.max(...xs) - Math.min(...xs) : 0.7 * design.length;
  spec = {
    topSpeed: design.topSpeed * PHYSICS_STEP_MS / 1000,
    power,
    wheelbase: Math.max(wheelbase, 1),
    drivenOnCenterLine: design.centerOfMass.y === 0,
    axles: design.axles.map(axle => ({
      x: axle.x - design.centerOfMass.x,
      y: -design.centerOfMass.y,
      staticFriction: axle.staticFriction,
      friction: axle.friction,
      steerAngle: axle.steers ? axle.steerAngle : 0,
      powerShare: power > 0 ? axle.power / power : 0,
    })),
  };
  specs.set(design, spec);
  return spec;
}

/** A rect shape's corners, in order around it (−−, +−, ++, −+ in its own frame). */
export function rectCorners(shape: { x: number, y: number, w: number, h: number, angle: number }): Point[] {
  const cos = Math.cos(shape.angle);
  const sin = Math.sin(shape.angle);
  return RECT_CORNER_SIGNS.map(([sx, sy]) => {
    const lx = sx * shape.w / 2;
    const ly = sy * shape.h / 2;
    return { x: shape.x + lx * cos - ly * sin, y: shape.y + lx * sin + ly * cos };
  });
}

export const RECT_CORNER_SIGNS: readonly (readonly [number, number])[] = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
