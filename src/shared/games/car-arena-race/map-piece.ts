import { LANE_WIDTH } from "../cars/constants.js";
import {
  locateOnPiece, pieceEnds, pointOnPieceShape, wrapAngle, type PieceEnd, type PiecePoint, type RoadPieceShape,
} from "../cars/road-piece.js";

/**
 * The pieces a car-arena-race map is made of: the plain road pieces (`RoadPieceShape`: straights and
 * corners) and the `road` piece, two parts always joined end to end (smooth at the joint: the second
 * carries on in the first's direction), so it has three points the map editor drags: start, joint,
 * end. A part is normally a corner; one that is (nearly) dead straight is a straight.
 *
 * A `road` piece has lanes (`LANE_WIDTH` each, `MIN_LANES..MAX_LANES` in all): `lanes` at its start, kept
 * along its first part up to the joint, and `endLanes` at its end; the second part narrows or widens evenly
 * (about the centerline) from one to the other. The plain pieces are a fixed width (car-arena-race's `ROAD_WIDTH`).
 */

/** One part of a `road` piece: a road piece without its pose (it starts where the previous part ends). */
export type PartShape =
  | { kind: "straight", length: number; }
  | { kind: "corner", /** = radius × |turn| */ length: number, radius: number, /** Signed: + = right. */ turn: number; };

export interface MapRoad {
  kind: "road";
  /** The start's pose. */
  x: number;
  y: number;
  heading: number;
  parts: [PartShape, PartShape];
  /** Lanes at the start and along the first part (`DEFAULT_LANES` if missing). */
  lanes?: number;
  /** Lanes at the end (`lanes` if missing): the second part goes from `lanes` to these. */
  endLanes?: number;
}

export type MapPiece = RoadPieceShape | MapRoad;

/** A `road` part's radius: at most this (a nearly straight arc), far beyond the plain pieces' `MAX_PIECE_SIZE`. */
export const MAX_PART_RADIUS = 1e7;
/** A `road` part is at least this long. */
export const MIN_PART_LENGTH = 1;

/**
 * A `road` piece has an even number of lanes at either end (as many each way): 2..10, 2 unless set. Lane
 * counts change by `LANE_STEP`.
 */
export const LANE_STEP = 2;
export const MIN_LANES = 2;
export const MAX_LANES = 10;
export const DEFAULT_LANES = 2;

/** A lane count from untrusted input: the nearest even number in `MIN_LANES..MAX_LANES`, or `fallback`. */
export const sanitizeLanes = (value: unknown, fallback = DEFAULT_LANES): number =>
  typeof value === "number" && Number.isFinite(value)
    ? Math.max(MIN_LANES, Math.min(MAX_LANES, LANE_STEP * Math.round(value / LANE_STEP)))
    : fallback;

/** A `road` piece's lanes: [at the start (and up to the joint), at the end]. */
export function roadLanes(piece: MapRoad): [number, number] {
  const lanes = piece.lanes ?? DEFAULT_LANES;
  return [lanes, piece.endLanes ?? lanes];
}

/** `piece` with `from`'s lanes (a reshaped piece keeps its lanes). */
export function withLanesOf(piece: MapRoad, from: MapRoad): MapRoad {
  const [lanes, endLanes] = roadLanes(from);
  return { ...piece, lanes, endLanes };
}

/** Shapes of `road` pieces, worked out once per piece object (pieces are replaced, never changed in place). */
const shapesOf = new WeakMap<MapRoad, RoadPieceShape[]>();

/** The road pieces a map piece is made of: itself, or a `road` piece's two parts, posed one after the other. */
export function mapPieceShapes(piece: MapPiece): readonly RoadPieceShape[] {
  if (piece.kind !== "road") return [piece];
  let shapes = shapesOf.get(piece);
  if (!shapes) {
    const first = { ...piece.parts[0], x: piece.x, y: piece.y, heading: piece.heading } as RoadPieceShape;
    const joint = pointOnPieceShape(first, first.length, { x: 0, y: 0, heading: 0 });
    const second = { ...piece.parts[1], x: joint.x, y: joint.y, heading: wrapAngle(joint.heading) } as RoadPieceShape;
    shapes = [first, second];
    shapesOf.set(piece, shapes);
  }
  return shapes;
}

/** A map piece's two ends: [start, end] (`pieceEnds`). */
export function mapPieceEnds(piece: MapPiece): [PieceEnd, PieceEnd] {
  const shapes = mapPieceShapes(piece);
  return [pieceEnds(shapes[0])[0], pieceEnds(shapes[shapes.length - 1])[1]];
}

/** Where a `road` piece's two parts meet, and the heading there. */
export function roadJoint(piece: MapRoad): PiecePoint {
  const [first] = mapPieceShapes(piece);
  return pointOnPieceShape(first, first.length, { x: 0, y: 0, heading: 0 });
}

/** A map piece's length along its centerline. */
export function mapPieceLength(piece: MapPiece): number {
  return mapPieceShapes(piece).reduce((sum, shape) => sum + shape.length, 0);
}

/** Position and heading at distance `u` (0..length) into a map piece. */
export function pointOnMapPiece<T extends PiecePoint>(piece: MapPiece, u: number, out: T): T {
  const shapes = mapPieceShapes(piece);
  for (let k = 0; k < shapes.length - 1; k++) {
    if (u <= shapes[k].length) return pointOnPieceShape(shapes[k], u, out);
    u -= shapes[k].length;
  }
  return pointOnPieceShape(shapes[shapes.length - 1], u, out);
}

/**
 * A map piece's width `u` (0..its length) into its part `part` (`mapPieceShapes` index): a plain piece is
 * `plainWidth` wide, a `road` piece as wide as its lanes there.
 */
export function mapPieceWidthAt(piece: MapPiece, part: number, u: number, plainWidth: number): number {
  if (piece.kind !== "road") return plainWidth;
  const [lanes, endLanes] = roadLanes(piece);
  if (part === 0 || lanes === endLanes) return lanes * LANE_WIDTH;
  const t = Math.max(0, Math.min(1, u / mapPieceShapes(piece)[1].length));
  return (lanes + (endLanes - lanes) * t) * LANE_WIDTH;
}

/** A map piece's width at distance `s` (0..length) along the whole piece (`mapPieceWidthAt`). */
export function mapPieceWidthAlong(piece: MapPiece, s: number, plainWidth: number): number {
  const shapes = mapPieceShapes(piece);
  for (let k = 0; k < shapes.length - 1; k++) {
    if (s <= shapes[k].length) return mapPieceWidthAt(piece, k, s, plainWidth);
    s -= shapes[k].length;
  }
  return mapPieceWidthAt(piece, shapes.length - 1, s, plainWidth);
}

/**
 * Where (x, y) is relative to a map piece's nearest part: `side` / `beyond` as `locateOnPiece`, and the
 * piece's `width` there (`mapPieceWidthAt`).
 */
export function locateOnMapPiece(piece: MapPiece, x: number, y: number, plainWidth: number): { side: number, beyond: number, width: number } {
  let best: { side: number, beyond: number, width: number } | undefined;
  mapPieceShapes(piece).forEach((shape, part) => {
    const { u, side, beyond } = locateOnPiece(shape, x, y);
    if (!best || Math.hypot(side, beyond) < Math.hypot(best.side, best.beyond)) {
      best = { side, beyond, width: mapPieceWidthAt(piece, part, u, plainWidth) };
    }
  });
  return best;
}

/** Whether (x, y) is on a map piece (square ends): a plain piece `plainWidth` wide, a `road` piece as wide as its lanes. */
export const isOnMapPiece = (piece: MapPiece, x: number, y: number, plainWidth: number): boolean =>
  mapPieceShapes(piece).some((shape, part) => {
    const { u, side, beyond } = locateOnPiece(shape, x, y);
    return beyond === 0 && side <= mapPieceWidthAt(piece, part, u, plainWidth) / 2;
  });

/** Distance from (x, y) to a map piece's centerline. */
export function distanceToMapPiece(piece: MapPiece, x: number, y: number): number {
  let best = Infinity;
  for (const shape of mapPieceShapes(piece)) {
    const { side, beyond } = locateOnPiece(shape, x, y);
    best = Math.min(best, Math.hypot(side, beyond));
  }
  return best;
}

/** A piece with its corners' lengths worked out from their radius and turn. */
export function withLengths<T extends MapPiece>(piece: T): T {
  if (piece.kind === "corner") return { ...piece, length: piece.radius * Math.abs(piece.turn) };
  if (piece.kind === "road") {
    const parts = piece.parts.map(part =>
      part.kind === "corner" ? { ...part, length: part.radius * Math.abs(part.turn) } : part) as MapRoad["parts"];
    return { ...piece, parts };
  }
  return piece;
}
