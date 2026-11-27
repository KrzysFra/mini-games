/**
 * Road pieces every car game builds roads from: straights and corners (circular arcs), each
 * starting at a pose (x, y, heading). car-roquelike chains them into its endless road (`road.ts`,
 * which adds each piece's distance along the road); car-arena-race maps place them freely.
 *
 * Angles are screen angles like a car's: 0 = east, +π/2 = south (+y is down), and a positive turn
 * is clockwise (to the right).
 */
export type RoadPieceShape =
  | { kind: "straight", x: number, y: number, heading: number, length: number; }
  | {
    kind: "corner", x: number, y: number, heading: number, /** = radius × |turn| */ length: number,
    radius: number, /** Signed: + = right (clockwise), - = left. */ turn: number,
  };

/** A point on a piece's centerline and the heading there. */
export interface PiecePoint {
  x: number;
  y: number;
  heading: number;
}

/** One end of a piece: where it is, and the heading pointing out of the piece there. */
export interface PieceEnd {
  x: number;
  y: number;
  /** Away from the piece: two joined ends point opposite ways. */
  outHeading: number;
}

/** Wrap an angle to -π..π. */
export const wrapAngle = (angle: number) => Math.atan2(Math.sin(angle), Math.cos(angle));

/** Position and heading at distance `u` (0..length) into a piece. */
export function pointOnPieceShape<T extends PiecePoint>(piece: RoadPieceShape, u: number, out: T): T {
  if (piece.kind === "straight") {
    out.x = piece.x + Math.cos(piece.heading) * u;
    out.y = piece.y + Math.sin(piece.heading) * u;
    out.heading = piece.heading;
    return out;
  }
  const side = Math.sign(piece.turn);
  // The circle's center is `radius` to the turning side of the start
  const cx = piece.x + Math.cos(piece.heading + side * Math.PI / 2) * piece.radius;
  const cy = piece.y + Math.sin(piece.heading + side * Math.PI / 2) * piece.radius;
  const heading = piece.heading + side * (u / piece.radius);
  out.x = cx + Math.cos(heading - side * Math.PI / 2) * piece.radius;
  out.y = cy + Math.sin(heading - side * Math.PI / 2) * piece.radius;
  out.heading = heading;
  return out;
}

/** A piece's two ends: [start, end]. */
export function pieceEnds(piece: RoadPieceShape): [PieceEnd, PieceEnd] {
  const end = pointOnPieceShape(piece, piece.length, { x: 0, y: 0, heading: 0 });
  return [
    { x: piece.x, y: piece.y, outHeading: wrapAngle(piece.heading + Math.PI) },
    { x: end.x, y: end.y, outHeading: wrapAngle(end.heading) },
  ];
}

/**
 * Where (x, y) is relative to a piece's centerline: `u` how far along it (clamped to the piece),
 * `side` how far off it (unsigned), and `beyond` how far past either end (0 if level with the piece).
 */
export function locateOnPiece(piece: RoadPieceShape, x: number, y: number): { u: number, side: number, beyond: number } {
  if (piece.kind === "straight") {
    const dx = x - piece.x;
    const dy = y - piece.y;
    const along = dx * Math.cos(piece.heading) + dy * Math.sin(piece.heading);
    const side = Math.abs(-dx * Math.sin(piece.heading) + dy * Math.cos(piece.heading));
    const u = Math.max(0, Math.min(piece.length, along));
    return { u, side, beyond: Math.abs(along - u) };
  }
  const turnSide = Math.sign(piece.turn);
  const cx = piece.x + Math.cos(piece.heading + turnSide * Math.PI / 2) * piece.radius;
  const cy = piece.y + Math.sin(piece.heading + turnSide * Math.PI / 2) * piece.radius;
  const dist = Math.hypot(x - cx, y - cy);
  // The swept angle from the start to the point, in the turning direction: 0..2π
  const startAngle = piece.heading - turnSide * Math.PI / 2;
  const swept = ((turnSide * (Math.atan2(y - cy, x - cx) - startAngle)) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI);
  const sweep = Math.abs(piece.turn);
  if (swept <= sweep) return { u: swept * piece.radius, side: Math.abs(dist - piece.radius), beyond: 0 };
  // Past one of the ends: the nearer one (by angle; the gap is split in the middle)
  const pastEnd = swept - sweep;
  const beforeStart = 2 * Math.PI - swept;
  const atEnd = pastEnd < beforeStart;
  const angle = atEnd ? pastEnd : beforeStart;
  return {
    u: atEnd ? piece.length : 0,
    side: Math.abs(dist * Math.cos(angle) - piece.radius),
    beyond: Math.abs(dist * Math.sin(angle)),
  };
}

/** Whether (x, y) is on a piece of road `width` wide (square ends). */
export function isOnPiece(piece: RoadPieceShape, x: number, y: number, width: number): boolean {
  const { side, beyond } = locateOnPiece(piece, x, y);
  return beyond === 0 && side <= width / 2;
}

/** Distance from (x, y) to a piece's centerline. */
export function distanceToPiece(piece: RoadPieceShape, x: number, y: number): number {
  const { side, beyond } = locateOnPiece(piece, x, y);
  return Math.hypot(side, beyond);
}
