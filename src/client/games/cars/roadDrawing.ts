import { Geom, Math as PMath, type GameObjects } from 'phaser'
import { LANE_WIDTH } from '@shared/games/cars/constants'
import { pointOnPieceShape, type RoadPieceShape } from '@shared/games/cars/road-piece'
import {
  COLOR_ROAD, COLOR_ROAD_CENTER, COLOR_ROAD_EDGE, COLOR_ROAD_LANE_ALT, DASH_LENGTH, DASH_SPACING, DASH_WIDTH, EDGE_LINE_INSET, EDGE_LINE_WIDTH,
  LANE_CENTER_LINE_GAP, LANE_CENTER_LINE_WIDTH, LANE_EDGE_LINE_INSET, LANE_EDGE_LINE_WIDTH,
} from './ground'

/** Corners are drawn as polygons with a point every this many units along the road. */
const ROAD_DRAW_STEP = 18

/** How a piece is drawn. */
export interface PieceDrawOptions {
  /** The road's width (a road without `lanes`). */
  width: number
  /**
   * A lane road instead (`LANE_WIDTH` per lane, `width` ignored): `from` lanes at the piece's start, `to` at
   * its end, the width going evenly from one to the other (about the centerline). The edge lines are
   * finer, there are no lane lines (the lanes alternate shades of gray instead), and the center line is a
   * solid double yellow line. Where lanes are added or dropped (evenly on both sides), the outer ones open up
   * from or narrow into the edges.
   */
  lanes?: { from: number, to: number }
  /** Drawn from this far into the piece (to its end); default 0. */
  fromU?: number
  /**
   * Where the piece starts along its road (car-roquelike's `startS`), so dashes carry on across
   * pieces: one every dash spacing of the whole road. Default 0 (the piece on its own).
   */
  startS?: number
}

/** Scratch (never kept): a point on the road, and a dash's corners. */
const roadPoint = { x: 0, y: 0, heading: 0 }
const dash = [new PMath.Vector2(), new PMath.Vector2(), new PMath.Vector2(), new PMath.Vector2()]

/** Half the road's width `u` into the piece. */
function halfWidthAt(piece: RoadPieceShape, options: PieceDrawOptions, u: number): number {
  if (!options.lanes) return options.width / 2
  const { from, to } = options.lanes
  const t = piece.length > 0 ? Math.max(0, Math.min(1, u / piece.length)) : 0
  return (from + (to - from) * t) * LANE_WIDTH / 2
}

/**
 * The edge of lane boundary `i` (0..wide, from the left edge) of a road going from `from` to `to` lanes, at
 * `t` (0..1) along it: its offset from the centerline (+ = right). The end with more lanes (`wide`) has them
 * all; toward the other, the outer ones on both sides (half the difference each) narrow to nothing, and the
 * lanes kept move evenly to their places. Boundaries 0 and `wide` are the road's edges.
 */
function laneBoundaryOffset(from: number, to: number, i: number, t: number): number {
  const wide = Math.max(from, to)
  const narrow = Math.min(from, to)
  const dropped = (wide - narrow) / 2
  const atWide = i - wide / 2
  const atNarrow = Math.max(0, Math.min(narrow, i - dropped)) - narrow / 2
  const towardNarrow = from >= to ? t : 1 - t
  return (atWide + (atNarrow - atWide) * towardNarrow) * LANE_WIDTH
}

/** Points along the drawn part of a piece, offset sideways by `offsetAt(u)` (+ = right of the direction of travel). */
function edge(piece: RoadPieceShape, fromU: number, offsetAt: (u: number) => number): PMath.Vector2[] {
  const steps = Math.max(1, Math.ceil((piece.length - fromU) / ROAD_DRAW_STEP))
  const points: PMath.Vector2[] = []
  for (let k = 0; k <= steps; k++) {
    const u = fromU + ((piece.length - fromU) * k) / steps
    pointOnPieceShape(piece, u, roadPoint)
    const offset = offsetAt(u)
    points.push(new PMath.Vector2(
      roadPoint.x - Math.sin(roadPoint.heading) * offset,
      roadPoint.y + Math.cos(roadPoint.heading) * offset,
    ))
  }
  return points
}

/** A piece's asphalt. Returns its bounds (for culling) in `bounds`. */
export function drawRoadAsphalt(g: GameObjects.Graphics, piece: RoadPieceShape, options: PieceDrawOptions,
  bounds = new Geom.Rectangle()): Geom.Rectangle {
  const fromU = options.fromU ?? 0
  const left = edge(piece, fromU, u => -halfWidthAt(piece, options, u))
  const right = edge(piece, fromU, u => halfWidthAt(piece, options, u))
  g.fillStyle(COLOR_ROAD).fillPoints(left.concat(right.slice().reverse()), true)

  // Lanes in alternating shades, counted from the center out on each side (so a road joined the other
  // way round matches): the two by the center line stay COLOR_ROAD, the next ones out are the other shade
  const lanes = options.lanes
  if (lanes) {
    const wide = Math.max(lanes.from, lanes.to)
    const t = (u: number) => (piece.length > 0 ? Math.max(0, Math.min(1, u / piece.length)) : 0)
    g.fillStyle(COLOR_ROAD_LANE_ALT)
    for (let i = 0; i < wide; i++) {
      const fromCenter = i < wide / 2 ? wide / 2 - 1 - i : i - wide / 2
      if (fromCenter % 2 === 0) continue
      const near = edge(piece, fromU, u => laneBoundaryOffset(lanes.from, lanes.to, i, t(u)))
      const far = edge(piece, fromU, u => laneBoundaryOffset(lanes.from, lanes.to, i + 1, t(u)))
      g.fillPoints(near.concat(far.reverse()), true)
    }
  }

  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  for (const p of left.concat(right)) {
    minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x)
    minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y)
  }
  return bounds.setTo(minX, minY, maxX - minX, maxY - minY)
}

/**
 * A piece's markings: the edge lines, and the dashed center line (a lane road: a solid double yellow center
 * line, no lane lines).
 */
export function drawRoadMarkings(g: GameObjects.Graphics, piece: RoadPieceShape, options: PieceDrawOptions) {
  const fromU = options.fromU ?? 0
  const startS = options.startS ?? 0
  const lanes = options.lanes
  const edgeInset = lanes ? LANE_EDGE_LINE_INSET : EDGE_LINE_INSET
  g.lineStyle(lanes ? LANE_EDGE_LINE_WIDTH : EDGE_LINE_WIDTH, COLOR_ROAD_EDGE)
    .strokePoints(edge(piece, fromU, u => -halfWidthAt(piece, options, u) + edgeInset), false)
    .strokePoints(edge(piece, fromU, u => halfWidthAt(piece, options, u) - edgeInset), false)

  if (lanes) {
    // (Lanes are added / dropped evenly on both sides, so the centerline stays the middle)
    const offset = (LANE_CENTER_LINE_GAP + LANE_CENTER_LINE_WIDTH) / 2
    g.lineStyle(LANE_CENTER_LINE_WIDTH, COLOR_ROAD_CENTER)
      .strokePoints(edge(piece, fromU, () => -offset), false)
      .strokePoints(edge(piece, fromU, () => offset), false)
    return
  }

  const spacing = DASH_SPACING
  const along = DASH_LENGTH / 2
  const across = DASH_WIDTH / 2
  g.fillStyle(COLOR_ROAD_CENTER)
  const firstDash = Math.ceil((startS + fromU + along) / spacing) * spacing
  for (let s = firstDash; s < startS + piece.length; s += spacing) {
    const u = s - startS
    pointOnPieceShape(piece, u, roadPoint)
    const cos = Math.cos(roadPoint.heading)
    const sin = Math.sin(roadPoint.heading)
    const { x, y } = roadPoint
    dash[0].set(x - cos * along + sin * across, y - sin * along - cos * across)
    dash[1].set(x + cos * along + sin * across, y + sin * along - cos * across)
    dash[2].set(x + cos * along - sin * across, y + sin * along + cos * across)
    dash[3].set(x - cos * along - sin * across, y - sin * along + cos * across)
    g.fillPoints(dash, true)
  }
}

/** A whole piece: asphalt, then markings. Returns its bounds (for culling) in `bounds`. */
export function drawRoadPiece(g: GameObjects.Graphics, piece: RoadPieceShape, options: PieceDrawOptions,
  bounds = new Geom.Rectangle()): Geom.Rectangle {
  drawRoadAsphalt(g, piece, options, bounds)
  drawRoadMarkings(g, piece, options)
  return bounds
}
