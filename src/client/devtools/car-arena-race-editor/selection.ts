import { snapPiece, SNAP_DISTANCE } from '@shared/games/car-arena-race/map'
import { mapPieceEnds, mapPieceLength, pointOnMapPiece, type MapPiece } from '@shared/games/car-arena-race/map-piece'
import { wrapAngle, type PieceEnd } from '@shared/games/cars/road-piece'
import type { EndIndex } from './endDrag'

/**
 * The map editor's multi-piece edits, pure: moving and turning a group of pieces as one rigid
 * whole, snapping the group onto the other pieces, and finding the selected pieces' ends that are
 * joined (so they're dragged together).
 */

/** Ends this close count as one joint. */
export const JOINT_TOLERANCE = 0.5

/** A piece's end, by piece index. */
export interface EndRef { index: number, end: EndIndex }

/** `piece` turned by `angle` about (px, py), then moved by (dx, dy). */
export function transformPiece<T extends MapPiece>(piece: T, px: number, py: number, angle: number, dx = 0, dy = 0): T {
  const cos = Math.cos(angle)
  const sin = Math.sin(angle)
  const rx = piece.x - px
  const ry = piece.y - py
  return {
    ...piece,
    x: px + rx * cos - ry * sin + dx,
    y: py + rx * sin + ry * cos + dy,
    heading: angle === 0 ? piece.heading : wrapAngle(piece.heading + angle),
  }
}

/**
 * `group` moved by (dx, dy), then snapped as one rigid whole: of its pieces' ends, the one closest to
 * an end of `others` within `SNAP_DISTANCE` meets it (`snapPiece`: that piece turned about its start
 * and moved, every other piece of the group the same way). Also the end it snapped to, if any.
 */
export function moveGroup(group: readonly MapPiece[], dx: number, dy: number, others: readonly MapPiece[]): { pieces: MapPiece[], target?: PieceEnd } {
  const moved = group.map(piece => ({ ...piece, x: piece.x + dx, y: piece.y + dy }))
  let best: { from: MapPiece, to: MapPiece, target: PieceEnd, gap: number } | undefined
  for (const piece of moved) {
    const snap = snapPiece(piece, others, SNAP_DISTANCE)
    if (!snap) continue
    const gap = Math.min(...mapPieceEnds(piece).map(end => Math.hypot(end.x - snap.target.x, end.y - snap.target.y)))
    if (!best || gap < best.gap) best = { from: piece, to: snap.piece, target: snap.target, gap }
  }
  if (!best) return { pieces: moved }
  const { from, to, target } = best
  const angle = wrapAngle(to.heading - from.heading)
  return { pieces: moved.map(piece => transformPiece(piece, from.x, from.y, angle, to.x - from.x, to.y - from.y)), target }
}

/** `group` turned by `angle` about the average of its pieces' middles. */
export function rotateGroup(group: readonly MapPiece[], angle: number): MapPiece[] {
  if (group.length === 0) return []
  const point = { x: 0, y: 0, heading: 0 }
  let px = 0
  let py = 0
  for (const piece of group) {
    pointOnMapPiece(piece, mapPieceLength(piece) / 2, point)
    px += point.x / group.length
    py += point.y / group.length
  }
  return group.map(piece => transformPiece(piece, px, py, angle))
}

/**
 * The ends joined to `grabbed` among the pieces `candidates` (indices in `pieces`): `grabbed` first,
 * then at most one end of each other candidate within `JOINT_TOLERANCE` of it.
 */
export function jointEnds(pieces: readonly MapPiece[], candidates: readonly number[], grabbed: EndRef): EndRef[] {
  const at = mapPieceEnds(pieces[grabbed.index])[grabbed.end]
  const joined: EndRef[] = [grabbed]
  for (const index of candidates) {
    if (index === grabbed.index) continue
    const end = mapPieceEnds(pieces[index]).findIndex(other => Math.hypot(other.x - at.x, other.y - at.y) <= JOINT_TOLERANCE)
    if (end >= 0) joined.push({ index, end: end as EndIndex })
  }
  return joined
}
