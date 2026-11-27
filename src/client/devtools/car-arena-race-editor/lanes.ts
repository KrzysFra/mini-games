import {
  LANE_STEP, mapPieceEnds, MAX_LANES, MIN_LANES, roadLanes, sanitizeLanes, type MapPiece, type MapRoad,
} from '@shared/games/car-arena-race/map-piece'
import { wrapAngle } from '@shared/games/cars/road-piece'
import type { EndIndex } from './endDrag'
import { JOINT_TOLERANCE } from './selection'

/**
 * Lane counts of `road` pieces in the map editor, pure: the add / remove lane buttons at a selected road
 * piece's ends, and keeping joined road ends alike. A road end snapped onto another road's end takes that
 * end's lanes (`adoptLanes`); a lane change at an end joined to another road changes that road's end too
 * (`setLanesAt`).
 */

/** The lane buttons' diameter. */
export const LANE_BUTTON_DIAMETER = 24
/** Joined road ends point opposite ways within this (radians). */
const JOINED_HEADING_TOLERANCE = 0.01

/** A piece's end, by piece index. */
export interface EndRef { index: number, end: EndIndex }

/** One of a road end's two lane buttons: `delta` + adds lanes there (`LANE_STEP`, one each way), - removes them. */
export interface LaneButton extends EndRef {
  delta: number
  x: number
  y: number
  /** Whether it can still change the count (not at `MIN_LANES` / `MAX_LANES`). */
  enabled: boolean
}

/** A `road` piece's lanes at one end (the start's: also up to the joint). */
export const lanesAt = (piece: MapRoad, end: EndIndex): number => roadLanes(piece)[end]

/** `piece` with `count` lanes at its end `end` (clamped to `MIN_LANES..MAX_LANES`); the other end keeps its count. */
export function withLanesAt(piece: MapRoad, end: EndIndex, count: number): MapRoad {
  const [lanes, endLanes] = roadLanes(piece)
  const clamped = sanitizeLanes(count, lanesAt(piece, end))
  return end === 0 ? { ...piece, lanes: clamped, endLanes } : { ...piece, lanes, endLanes: clamped }
}

/**
 * The two lane buttons of each end of a `road` piece (`index` in the map): on the line across the end's
 * outward direction, `0.6 × LANE_BUTTON_DIAMETER` ahead of the end, one each side of the centerline
 * (`0.6 ×` the diameter from it): remove on the left, add on the right (looking out of the end).
 */
export function laneButtons(piece: MapRoad, index: number): LaneButton[] {
  const ahead = 0.6 * LANE_BUTTON_DIAMETER
  const aside = 0.6 * LANE_BUTTON_DIAMETER
  const buttons: LaneButton[] = []
  mapPieceEnds(piece).forEach((at, i) => {
    const end = i as EndIndex
    const cx = at.x + Math.cos(at.outHeading) * ahead
    const cy = at.y + Math.sin(at.outHeading) * ahead
    // (Screen angles: + a quarter turn is to the right)
    const rx = Math.cos(at.outHeading + Math.PI / 2)
    const ry = Math.sin(at.outHeading + Math.PI / 2)
    const count = lanesAt(piece, end)
    buttons.push(
      { index, end, delta: -LANE_STEP, x: cx - rx * aside, y: cy - ry * aside, enabled: count > MIN_LANES },
      { index, end, delta: LANE_STEP, x: cx + rx * aside, y: cy + ry * aside, enabled: count < MAX_LANES },
    )
  })
  return buttons
}

/** The lane button at (x, y) among `buttons`, if any. */
export const laneButtonAt = (buttons: readonly LaneButton[], x: number, y: number): LaneButton | undefined =>
  buttons.find(button => Math.hypot(button.x - x, button.y - y) <= LANE_BUTTON_DIAMETER / 2)

/**
 * The end of another `road` piece joined to `pieces[index]`'s end `end` (the same place, pointing the
 * opposite way), leaving out the pieces `exclude` says; undefined if none.
 */
export function joinedRoadEnd(pieces: readonly MapPiece[], index: number, end: EndIndex,
  exclude: (index: number) => boolean = () => false): EndRef | undefined {
  const at = mapPieceEnds(pieces[index])[end]
  for (let other = 0; other < pieces.length; other++) {
    if (other === index || pieces[other].kind !== 'road' || exclude(other)) continue
    const ends = mapPieceEnds(pieces[other])
    const theirs = ends.findIndex(their => Math.hypot(their.x - at.x, their.y - at.y) <= JOINT_TOLERANCE &&
      Math.abs(wrapAngle(their.outHeading - at.outHeading - Math.PI)) <= JOINED_HEADING_TOLERANCE)
    if (theirs >= 0) return { index: other, end: theirs as EndIndex }
  }
  return undefined
}

/**
 * Set `count` lanes at `pieces[ref.index]`'s end `ref.end` (a `road` piece), and at the end of the road
 * joined to it, if any: the changed pieces, by index (none if `ref` isn't a road piece).
 */
export function setLanesAt(pieces: readonly MapPiece[], ref: EndRef, count: number): Map<number, MapRoad> {
  const changes = new Map<number, MapRoad>()
  const piece = pieces[ref.index]
  if (piece.kind !== 'road') return changes
  changes.set(ref.index, withLanesAt(piece, ref.end, count))
  const joined = joinedRoadEnd(pieces, ref.index, ref.end)
  if (joined) changes.set(joined.index, withLanesAt(pieces[joined.index] as MapRoad, joined.end, lanesAt(changes.get(ref.index), ref.end)))
  return changes
}

/**
 * `changes` (pieces by index, about to replace those in `pieces`) with each changed `road` piece's ends that
 * are joined to an unchanged road piece's end taking that end's lanes (a road snapped onto another takes
 * over its lanes).
 */
export function adoptLanes(pieces: readonly MapPiece[], changes: ReadonlyMap<number, MapPiece>): Map<number, MapPiece> {
  const after = pieces.map((piece, index) => changes.get(index) ?? piece)
  const adopted = new Map(changes)
  for (const [index, changed] of changes) {
    if (changed.kind !== 'road') continue
    let piece: MapRoad = changed
    for (const end of [0, 1] as const) {
      const joined = joinedRoadEnd(after, index, end, other => changes.has(other))
      if (joined) piece = withLanesAt(piece, end, lanesAt(after[joined.index] as MapRoad, joined.end))
    }
    adopted.set(index, piece)
  }
  return adopted
}
