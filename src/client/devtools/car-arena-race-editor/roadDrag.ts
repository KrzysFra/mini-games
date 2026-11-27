import { MIN_PIECE_SIZE } from '@shared/games/car-arena-race/map'
import {
  mapPieceEnds, MAX_PART_RADIUS, MIN_PART_LENGTH, roadJoint, withLanesOf, type MapPiece, type PartShape, type MapRoad,
} from '@shared/games/car-arena-race/map-piece'
import { pointOnPieceShape, wrapAngle, type PieceEnd, type RoadPieceShape } from '@shared/games/cars/road-piece'
import type { DragPoint } from './endDrag'
import { JOINT_TOLERANCE } from './selection'

/**
 * Reshaping a `road` piece (two parts joined smoothly, `map-piece.ts`) in the map editor by dragging one
 * of its three points (start, joint, end), pure. The other two points stay where they are and the piece
 * is solved through all three. Three points leave one choice open, the direction somewhere:
 * - an end snapped to another road (`snappedEnds`) keeps its place and direction;
 * - dragged onto another road's end (`target`), the dragged end takes that end's place and direction;
 * - otherwise the end not being dragged keeps its direction (dragging the joint: the start's).
 * With both ends' directions fixed the joint can't stay put: it moves to the possible spot nearest to it
 * (or to the pointer, dragging the joint; `roadBiarc`). A snap that can't be solved is refused: the
 * dragged end follows the pointer instead, and `refused` says so (the editor outlines the piece red).
 */

export interface Pose { x: number, y: number, heading: number }
interface Point { x: number, y: number }

/** Directions closer than this (radians) count as the same. */
export const HEADING_TOLERANCE = 1e-3

/** The road leaving `from` without turning its direction there, through (x, y): a straight if (x, y) is dead ahead, else an arc. */
function partThrough(from: Pose, x: number, y: number): RoadPieceShape | undefined {
  const dx = x - from.x
  const dy = y - from.y
  const dist = Math.hypot(dx, dy)
  if (dist < 1e-9) return undefined
  const along = dx * Math.cos(from.heading) + dy * Math.sin(from.heading)
  // Positive: to the right of the heading (screen: +90°)
  const across = -dx * Math.sin(from.heading) + dy * Math.cos(from.heading)
  // The center is k to the right of `from`: |point - center| = |k|
  const k = dist * dist / (2 * across)
  if (!(Math.abs(k) <= MAX_PART_RADIUS)) return along > 0 ? { kind: 'straight', ...from, length: along } : undefined
  const side = k < 0 ? -1 : 1
  const radius = Math.abs(k)
  const cx = from.x + Math.cos(from.heading + side * Math.PI / 2) * radius
  const cy = from.y + Math.sin(from.heading + side * Math.PI / 2) * radius
  const startAngle = Math.atan2(from.y - cy, from.x - cx)
  const sweep = ((side * (Math.atan2(y - cy, x - cx) - startAngle)) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI)
  return { kind: 'corner', ...from, radius, turn: side * sweep, length: radius * sweep }
}

const partOf = (shape: RoadPieceShape): PartShape => shape.kind === 'straight'
  ? { kind: 'straight', length: shape.length }
  : { kind: 'corner', radius: shape.radius, turn: shape.turn, length: shape.length }

/** The `road` piece leaving `start` (keeping its direction) through `mid` and on to `end`. */
export function roadFromStart(start: Pose, mid: Point, end: Point): MapRoad | undefined {
  const first = partThrough(start, mid.x, mid.y)
  if (!first) return undefined
  const joint = pointOnPieceShape(first, first.length, { x: 0, y: 0, heading: 0 })
  const second = partThrough(joint, end.x, end.y)
  if (!second) return undefined
  return { kind: 'road', x: start.x, y: start.y, heading: wrapAngle(start.heading), parts: [partOf(first), partOf(second)] }
}

/** The same road driven the other way. */
export function reverseRoad(piece: MapRoad): MapRoad {
  const [, end] = mapPieceEnds(piece)
  const flip = (part: PartShape): PartShape => part.kind === 'corner' ? { ...part, turn: -part.turn } : { ...part }
  return { kind: 'road', x: end.x, y: end.y, heading: wrapAngle(end.outHeading + Math.PI), parts: [flip(piece.parts[1]), flip(piece.parts[0])] }
}

/** The `road` piece arriving at `end` (heading = its direction of travel there) through `mid`, from `start`. */
export function roadFromEnd(end: Pose, mid: Point, start: Point): MapRoad | undefined {
  const backwards = roadFromStart({ ...end, heading: end.heading + Math.PI }, mid, start)
  return backwards && reverseRoad(backwards)
}

/**
 * The `road` piece from `start` to `end`, both poses fixed (a biarc), with its joint as close to `hint`
 * as it can be. The joints possible are one family: tangent legs d1, d2 > 0 from the ends (q1 = P0 +
 * d1·t0, q2 = P2 − d2·t2, |q2 − q1| = d1 + d2), the joint on q1q2, d1 from q1. Searched over d1 (only
 * the joints giving a proper piece, `meets`).
 */
export function roadBiarc(start: Pose, end: Pose, hint: Point): MapRoad | undefined {
  const t0x = Math.cos(start.heading)
  const t0y = Math.sin(start.heading)
  const t2x = Math.cos(end.heading)
  const t2y = Math.sin(end.heading)
  const dx = end.x - start.x
  const dy = end.y - start.y
  const span = Math.hypot(dx, dy)
  if (span < 1e-6) return undefined

  /** The joint for the leg mapped from s (0..1) to d1 = span·s/(1−s), if there is one. */
  const jointAt = (s: number): Point | undefined => {
    if (!(s > 0 && s < 1)) return undefined
    const d1 = span * s / (1 - s)
    const vx = dx - d1 * t0x
    const vy = dy - d1 * t0y
    const denominator = 2 * (vx * t2x + vy * t2y + d1)
    if (Math.abs(denominator) < 1e-12) return undefined
    const d2 = (vx * vx + vy * vy - d1 * d1) / denominator
    if (!(d2 > 0)) return undefined
    const q1x = start.x + d1 * t0x
    const q1y = start.y + d1 * t0y
    const q2x = end.x - d2 * t2x
    const q2y = end.y - d2 * t2y
    const f = d1 / (d1 + d2)
    return { x: q1x + (q2x - q1x) * f, y: q1y + (q2y - q1y) * f }
  }
  // Only joints giving a proper piece (not too tight or short) count
  const gap = (s: number) => {
    const joint = jointAt(s)
    return joint && meets(roadFromStart(start, joint, end), {}) ? Math.hypot(joint.x - hint.x, joint.y - hint.y) : Infinity
  }

  // Coarse samples, then a golden-section search around the best
  const SAMPLES = 400
  let best = -1
  let bestGap = Infinity
  for (let i = 0; i < SAMPLES; i++) {
    const g = gap((i + 0.5) / SAMPLES)
    if (g < bestGap) { bestGap = g; best = i }
  }
  if (best < 0) return undefined
  // (Between the best sample's neighbors)
  let lo = Math.max(1e-9, (best - 0.5) / SAMPLES)
  let hi = Math.min(1 - 1e-9, (best + 1.5) / SAMPLES)
  const ratio = (Math.sqrt(5) - 1) / 2
  for (let k = 0; k < 60; k++) {
    const a = hi - (hi - lo) * ratio
    const b = lo + (hi - lo) * ratio
    if (gap(a) <= gap(b)) hi = b
    else lo = a
  }
  const sBest = gap((lo + hi) / 2) <= bestGap ? (lo + hi) / 2 : (best + 0.5) / SAMPLES
  const joint = jointAt(sBest)
  return joint && roadFromStart(start, joint, end)
}

/** What a solved piece must meet: points it must pass (`heading` = direction of travel there, if fixed). */
interface Required {
  start?: Point & { heading?: number }
  mid?: Point
  end?: Point & { heading?: number }
}

const near = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y) <= JOINT_TOLERANCE
const sameHeading = (a: number, b: number) => Math.abs(wrapAngle(a - b)) <= HEADING_TOLERANCE

/** Whether `piece` is a proper `road` piece (parts not too tight or short) meeting `required`. */
export function meets(piece: MapRoad | undefined, required: Required): piece is MapRoad {
  if (!piece) return false
  for (const part of piece.parts) {
    if (!(part.length >= MIN_PART_LENGTH)) return false
    if (part.kind === 'corner' && !(part.radius >= MIN_PIECE_SIZE && part.radius <= MAX_PART_RADIUS)) return false
  }
  const [start, end] = mapPieceEnds(piece)
  if (required.start) {
    if (!near(start, required.start)) return false
    if (required.start.heading !== undefined && !sameHeading(piece.heading, required.start.heading)) return false
  }
  if (required.end) {
    if (!near(end, required.end)) return false
    if (required.end.heading !== undefined && !sameHeading(end.outHeading, required.end.heading)) return false
  }
  return !required.mid || near(roadJoint(piece), required.mid)
}

export interface RoadDragContext {
  /** The piece's ends snapped to other roads when grabbed: their poses (heading = direction of travel), else undefined. */
  snapped: readonly [Pose | undefined, Pose | undefined]
  /** Another piece's end the dragged end is over, to snap onto (ignored dragging the joint). */
  target?: PieceEnd
}

/**
 * `piece` (as it was when grabbed) with its point `point` dragged to (x, y), or onto `context.target`
 * (see the top of the file). `piece` is undefined when no proper piece fits (keep the last one);
 * `refused` when the snap onto `target` couldn't be solved.
 */
export function dragRoadPoint(piece: MapRoad, point: DragPoint, x: number, y: number, context: RoadDragContext): { piece?: MapRoad, refused: boolean } {
  const ends = mapPieceEnds(piece)
  const start: Pose = { x: ends[0].x, y: ends[0].y, heading: piece.heading }
  const end: Pose = { x: ends[1].x, y: ends[1].y, heading: ends[1].outHeading }
  // (The ends' places alone, where their direction may change)
  const startPoint = { x: start.x, y: start.y }
  const endPoint = { x: end.x, y: end.y }
  const mid = roadJoint(piece)
  const pointer = { x, y }
  const [startSnap, endSnap] = context.snapped
  // (A solved piece keeps the grabbed one's lanes)
  const proper = (solved: MapRoad | undefined, required: Required) => meets(solved, required) ? withLanesOf(solved, piece) : undefined

  if (point === 'mid') {
    if (startSnap && endSnap) return { piece: proper(roadBiarc(startSnap, endSnap, pointer), { start: startSnap, end: endSnap }), refused: false }
    if (endSnap) return { piece: proper(roadFromEnd(endSnap, pointer, start), { start: startPoint, mid: pointer, end: endSnap }), refused: false }
    const from = startSnap ?? start
    return { piece: proper(roadFromStart(from, pointer, end), { start: from, mid: pointer, end: endPoint }), refused: false }
  }

  const otherSnap = context.snapped[point === 0 ? 1 : 0]
  let refused = false
  if (context.target) {
    const { target } = context
    // Our end points the opposite way to the target's: the direction of travel there follows
    const pose: Pose = { x: target.x, y: target.y, heading: wrapAngle(point === 1 ? target.outHeading + Math.PI : target.outHeading) }
    const snapped = point === 1
      ? otherSnap
        ? proper(roadBiarc(otherSnap, pose, mid), { start: otherSnap, end: pose })
        : proper(roadFromEnd(pose, mid, start), { start: startPoint, mid, end: pose })
      : otherSnap
        ? proper(roadBiarc(pose, otherSnap, mid), { start: pose, end: otherSnap })
        : proper(roadFromStart(pose, mid, end), { start: pose, mid, end: endPoint })
    if (snapped) return { piece: snapped, refused: false }
    refused = true
  }

  // Free: the other end keeps its place and direction (snapped or not)
  const free = point === 1
    ? proper(roadFromStart(start, mid, pointer), { start, mid, end: pointer })
    : proper(roadFromEnd(end, mid, pointer), { start: pointer, mid, end })
  return { piece: free, refused }
}

/**
 * The ends of `pieces[index]` snapped to another piece's end (the same place, pointing the opposite way),
 * leaving out the pieces `exclude` says: each end's pose (heading = direction of travel there), or undefined.
 */
export function snappedEnds(pieces: readonly MapPiece[], index: number, exclude: (index: number) => boolean): [Pose | undefined, Pose | undefined] {
  const piece = pieces[index]
  const ends = mapPieceEnds(piece)
  const isSnapped = (end: PieceEnd) => pieces.some((other, k) => k !== index && !exclude(k) &&
    mapPieceEnds(other).some(their => near(their, end) && sameHeading(their.outHeading, end.outHeading + Math.PI)))
  return [
    isSnapped(ends[0]) ? { x: ends[0].x, y: ends[0].y, heading: piece.heading } : undefined,
    isSnapped(ends[1]) ? { x: ends[1].x, y: ends[1].y, heading: ends[1].outHeading } : undefined,
  ]
}
