import { MAX_PIECE_SIZE, MIN_CORNER_TURN, MIN_PIECE_SIZE } from '@shared/games/car-arena-race/map'
import { mapPieceEnds, roadJoint, type MapPiece } from '@shared/games/car-arena-race/map-piece'
import { pointOnPieceShape, wrapAngle, type RoadPieceShape } from '@shared/games/cars/road-piece'

/**
 * Reshaping a piece in the map editor by dragging one of its ends (its snapping points, `pieceEnds`):
 * the other end keeps its place, and the piece reshapes to reach the dragged point. Two ways:
 * - swinging (a straight's default): a straight from the fixed end to the point (it turns and stretches);
 * - bending (a corner's, or a straight's with Shift): the fixed end keeps its direction too, and the piece
 *   becomes the one circle touching that direction there and passing through the point: its radius,
 *   which way it turns, how far, and (dragging the start) its heading. A point (nearly) straight ahead
 *   makes it a straight instead (`STRAIGHT_SNAP`, or a radius over `MAX_PIECE_SIZE`), so a corner
 *   dragged straight becomes a straight and a straight bent sideways becomes a corner.
 */

/** Which end: 0 = start, 1 = end (`pieceEnds` order). */
export type EndIndex = 0 | 1
/** A point of a piece that can be dragged: one of its ends, or a `road` piece's joint (`'mid'`, `roadDrag.ts`). */
export type DragPoint = EndIndex | 'mid'

/** Ends are grabbed within this distance. */
export const END_GRAB = 16

/** Bending: a point at most this far to the side of the fixed end's line (and ahead) makes a straight. */
export const STRAIGHT_SNAP = 3

/** The point of `piece` at (x, y) that can be dragged, if any: its ends first, then a `road` piece's joint. */
export function endAt(piece: MapPiece, x: number, y: number): DragPoint | undefined {
  const ends = mapPieceEnds(piece)
  const index = ends.findIndex(end => Math.hypot(end.x - x, end.y - y) <= END_GRAB)
  if (index >= 0) return index as EndIndex
  if (piece.kind !== 'road') return undefined
  const joint = roadJoint(piece)
  return Math.hypot(joint.x - x, joint.y - y) <= END_GRAB ? 'mid' : undefined
}

interface Pose { x: number, y: number, heading: number }

/**
 * Leaving `from` (heading `heading`) for (x, y) without turning `from`'s direction: a straight run
 * (`along`) if the point is (nearly) dead ahead, else the arc through it: signed side (+ = turning
 * right), radius clamped to the piece sizes, and how far it sweeps (0..2π).
 */
function pathThrough(from: Pose, x: number, y: number): { along: number } | { side: number, radius: number, sweep: number } {
  const dx = x - from.x
  const dy = y - from.y
  const along = dx * Math.cos(from.heading) + dy * Math.sin(from.heading)
  // Positive: to the right of the heading (screen: +90°)
  const across = -dx * Math.sin(from.heading) + dy * Math.cos(from.heading)
  // The center is k to the right of `from`: |point - center| = |k| → k = (along² + across²) / (2 across)
  const k = (along * along + across * across) / (2 * (Math.abs(across) < 1e-9 ? 1e-9 : across))
  if (along > 0 && (Math.abs(across) <= STRAIGHT_SNAP || Math.abs(k) > MAX_PIECE_SIZE)) return { along }
  const side = k < 0 ? -1 : 1
  const radius = Math.max(MIN_PIECE_SIZE, Math.min(MAX_PIECE_SIZE, Math.abs(k)))
  const cx = from.x + Math.cos(from.heading + side * Math.PI / 2) * radius
  const cy = from.y + Math.sin(from.heading + side * Math.PI / 2) * radius
  const startAngle = Math.atan2(from.y - cy, from.x - cx)
  const swept = ((side * (Math.atan2(y - cy, x - cx) - startAngle)) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI)
  return { side, radius, sweep: Math.max(MIN_CORNER_TURN, swept) }
}

/** A piece leaving `from` that bends (or runs straight) to (x, y), keeping `from`'s heading. */
function bendFrom(from: Pose, x: number, y: number): RoadPieceShape {
  const path = pathThrough(from, x, y)
  if ('along' in path) return { kind: 'straight', ...from, length: Math.max(MIN_PIECE_SIZE, path.along) }
  const { side, radius, sweep } = path
  return { kind: 'corner', ...from, radius, turn: side * sweep, length: radius * sweep }
}

/**
 * `piece` (as it was when grabbed) reshaped so its end `end` is at (x, y), the other end fixed in
 * place, and with `bend` in its direction too (see the top of the file; it may change the piece's kind).
 */
export function dragPieceEnd(piece: RoadPieceShape, end: EndIndex, x: number, y: number, bend: boolean): RoadPieceShape {
  const fixed = end === 1 ? { x: piece.x, y: piece.y, heading: piece.heading } : pointOnPieceShape(piece, piece.length, { x: 0, y: 0, heading: 0 })

  if (!bend) {
    // Swinging: a straight from the fixed end to the point
    const length = Math.max(MIN_PIECE_SIZE, Math.hypot(x - fixed.x, y - fixed.y))
    if (end === 1) return { kind: 'straight', x: fixed.x, y: fixed.y, heading: Math.atan2(y - fixed.y, x - fixed.x), length }
    const heading = Math.atan2(fixed.y - y, fixed.x - x)
    // (Too short: the start stays the minimum length back from the end)
    return { kind: 'straight', x: fixed.x - Math.cos(heading) * length, y: fixed.y - Math.sin(heading) * length, heading, length }
  }

  if (end === 1) return bendFrom(fixed, x, y)
  // Dragging the start: the same, built backwards from the fixed end, then turned around
  const reversed = bendFrom({ ...fixed, heading: fixed.heading + Math.PI }, x, y)
  const start = pointOnPieceShape(reversed, reversed.length, { x: 0, y: 0, heading: 0 })
  const forward = { x: start.x, y: start.y, heading: wrapAngle(start.heading + Math.PI) }
  return reversed.kind === 'straight'
    ? { ...reversed, ...forward }
    : { ...reversed, ...forward, turn: -reversed.turn }
}
