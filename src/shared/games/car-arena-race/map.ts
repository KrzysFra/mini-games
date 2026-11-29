import { wrapAngle, type PieceEnd } from "../cars/road-piece.js";
import { MAX_MAP_BUILDINGS, sanitizeBuilding, type MapBuilding } from "./building.js";
import { mapPieceEnds, MAX_PART_RADIUS, MIN_PART_LENGTH, sanitizeLanes, type MapPiece, type PartShape } from "./map-piece.js";

export type { MapPiece, PartShape, MapRoad } from "./map-piece.js";
export type { MapBuilding } from "./building.js";

/**
 * A car-arena-race map: road pieces placed freely on the fixed screen (`MapPiece`, `map-piece.ts`:
 * the same straights and corners as car-roquelike's road, and `road` pieces), and the spawn point the cars start
 * around (`spawn.ts`), and buildings (`building.ts`): solid blocks the cars can't drive into. Maps are JSON files in `maps/` (made with the map editor dev tool) and are
 * picked in the room settings (`settings.ts`).
 */
export interface ArenaMap {
  /** Also its file name and id: `isMapName`. */
  name: string;
  spawn: { x: number, y: number; };
  pieces: MapPiece[];
  /** Missing (older map files) = none; `sanitizeArenaMap` always sets it. */
  buildings?: MapBuilding[];
}

/** Map names: letters, digits, `-` and `_` (they're file names too; `CPU_` maps are CPU-tested, see scripts/cpu-map-harness.ts). */
export const isMapName = (name: unknown): name is string =>
  typeof name === "string" && /^[a-zA-Z0-9_-]{1,40}$/.test(name);

/** Most pieces in a map. */
export const MAX_MAP_PIECES = 200;
/** Furthest anything is placed from the origin, either axis. */
export const MAX_MAP_COORDINATE = 10_000;
/** A straight's length, a corner's radius: at least / at most. */
export const MIN_PIECE_SIZE = 10;
export const MAX_PIECE_SIZE = 10_000;
/** A corner turns at least this much (radians, either way), at most a full circle. */
export const MIN_CORNER_TURN = 0.01;

const finite = (value: unknown, min: number, max: number): number | undefined =>
  typeof value === "number" && Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : undefined;

/** A `road` piece's part from untrusted input (clamped), or undefined if it isn't one. */
function sanitizePart(raw: unknown): PartShape | undefined {
  const part = raw as Record<string, unknown> | null;
  if (part?.kind === "straight") {
    const length = finite(part.length, MIN_PART_LENGTH, MAX_PIECE_SIZE);
    return length === undefined ? undefined : { kind: "straight", length };
  }
  if (part?.kind === "corner") {
    const radius = finite(part.radius, MIN_PIECE_SIZE, MAX_PART_RADIUS);
    const turn = finite(part.turn, -2 * Math.PI, 2 * Math.PI);
    if (radius === undefined || turn === undefined) return undefined;
    const length = radius * Math.abs(turn);
    // (Too short to be a corner: a straight of the least length)
    return length < MIN_PART_LENGTH ? { kind: "straight", length: MIN_PART_LENGTH } : { kind: "corner", radius, turn, length };
  }
  return undefined;
}

/** A piece from untrusted input (clamped), or undefined if it isn't one. */
function sanitizePiece(raw: unknown): MapPiece | undefined {
  const piece = raw as Record<string, unknown> | null;
  const x = finite(piece?.x, -MAX_MAP_COORDINATE, MAX_MAP_COORDINATE);
  const y = finite(piece?.y, -MAX_MAP_COORDINATE, MAX_MAP_COORDINATE);
  const heading = finite(piece?.heading, -1e6, 1e6);
  if (x === undefined || y === undefined || heading === undefined) return undefined;
  const pose = { x, y, heading: wrapAngle(heading) };
  if (piece.kind === "straight") {
    const length = finite(piece.length, MIN_PIECE_SIZE, MAX_PIECE_SIZE);
    return length === undefined ? undefined : { kind: "straight", ...pose, length };
  }
  if (piece.kind === "corner") {
    const radius = finite(piece.radius, MIN_PIECE_SIZE, MAX_PIECE_SIZE);
    const rawTurn = finite(piece.turn, -2 * Math.PI, 2 * Math.PI);
    if (radius === undefined || rawTurn === undefined) return undefined;
    const turn = (rawTurn < 0 ? -1 : 1) * Math.max(MIN_CORNER_TURN, Math.abs(rawTurn));
    return { kind: "corner", ...pose, radius, turn, length: radius * Math.abs(turn) };
  }
  if (piece.kind === "road") {
    const parts = Array.isArray(piece.parts) && piece.parts.length === 2 ? piece.parts.map(sanitizePart) : [];
    if (parts.length !== 2 || parts.some(part => part === undefined)) return undefined;
    const lanes = sanitizeLanes(piece.lanes);
    return { kind: "road", ...pose, parts: [parts[0], parts[1]], lanes, endLanes: sanitizeLanes(piece.endLanes, lanes) };
  }
  return undefined;
}

/**
 * A map from untrusted input (the editor's save, a map file): numbers clamped, a corner's length
 * worked out from its radius and turn, bad pieces dropped. Undefined if it isn't a map at all.
 */
export function sanitizeArenaMap(raw: unknown): ArenaMap | undefined {
  const map = raw as Record<string, unknown> | null;
  if (!isMapName(map?.name) || !Array.isArray(map.pieces) || map.pieces.length > MAX_MAP_PIECES) return undefined;
  const spawn = map.spawn as Record<string, unknown> | null;
  const x = finite(spawn?.x, -MAX_MAP_COORDINATE, MAX_MAP_COORDINATE);
  const y = finite(spawn?.y, -MAX_MAP_COORDINATE, MAX_MAP_COORDINATE);
  if (x === undefined || y === undefined) return undefined;
  const pieces = map.pieces.map(sanitizePiece).filter(piece => piece !== undefined);
  const rawBuildings = Array.isArray(map.buildings) ? map.buildings.slice(0, MAX_MAP_BUILDINGS) : [];
  const buildings = rawBuildings.map(raw => sanitizeBuilding(raw, MAX_MAP_COORDINATE)).filter(building => building !== undefined);
  return { name: map.name, spawn: { x, y }, pieces, buildings };
}

/** Piece ends closer than this snap together while a piece is dragged (`snapPiece`). */
export const SNAP_DISTANCE = 30;

/** A piece moved so that one of its ends meets `target`, and its heading carries on through it. */
export interface Snap {
  piece: MapPiece;
  /** The other piece's end it snapped to. */
  target: PieceEnd;
}

/**
 * Snap a piece to the others: of all pairs of one of its ends and another piece's end closer than
 * `distance`, take the closest; turn the piece (about its start) so the two ends point opposite
 * ways, then move it so they meet. Undefined if no end is that close.
 */
export function snapPiece(piece: MapPiece, others: readonly MapPiece[], distance = SNAP_DISTANCE): Snap | undefined {
  const ends = mapPieceEnds(piece);
  let best: { mine: number, target: PieceEnd, gap: number } | undefined;
  for (const other of others) {
    if (other === piece) continue;
    for (const target of mapPieceEnds(other)) {
      ends.forEach((end, mine) => {
        const gap = Math.hypot(end.x - target.x, end.y - target.y);
        if (gap < distance && (!best || gap < best.gap)) best = { mine, target, gap };
      });
    }
  }
  if (!best) return undefined;

  const turned = { ...piece, heading: wrapAngle(piece.heading + best.target.outHeading + Math.PI - ends[best.mine].outHeading) };
  const end = mapPieceEnds(turned)[best.mine];
  return { piece: { ...turned, x: turned.x + best.target.x - end.x, y: turned.y + best.target.y - end.y }, target: best.target };
}
