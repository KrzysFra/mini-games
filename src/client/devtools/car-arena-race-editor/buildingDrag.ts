import {
  buildingCorners, buildingToWorld, CORNER_SIGNS, MAX_BUILDING_SIZE, MIN_BUILDING_SIZE, worldToBuilding,
  type CornerIndex, type MapBuilding,
} from '@shared/games/car-arena-race/building'
import { wrapAngle } from '@shared/games/cars/road-piece'

/** The rotate handle sits this far beyond the building's top edge (its own -y side), on its middle. */
export const ROTATE_HANDLE_OFFSET = 40
/** The rotate handle's radius (also how close the pointer must be to grab it). */
export const ROTATE_HANDLE_RADIUS = 16
/** A corner handle is grabbed within this of the corner. */
export const CORNER_GRAB = 14
/** Turning by the handle with Shift held snaps the angle to this. */
export const ROTATE_SNAP = Math.PI / 12

/** A selected building's handle: a corner (resize) or the rotate handle. */
export type BuildingHandle = CornerIndex | 'rotate'

/** Where the rotate handle is: beyond the middle of the building's top edge. */
export const rotateHandle = (building: MapBuilding): { x: number, y: number } =>
  buildingToWorld(building, 0, -(building.height / 2 + ROTATE_HANDLE_OFFSET))

/** The building's handle at (x, y): the rotate handle first, then the corners. */
export function buildingHandleAt(building: MapBuilding, x: number, y: number): BuildingHandle | undefined {
  const handle = rotateHandle(building)
  if (Math.hypot(handle.x - x, handle.y - y) <= ROTATE_HANDLE_RADIUS) return 'rotate'
  const corner = buildingCorners(building).findIndex(at => Math.hypot(at.x - x, at.y - y) <= CORNER_GRAB)
  return corner < 0 ? undefined : corner as CornerIndex
}

/**
 * The building resized by dragging one of its corners to (x, y): the opposite corner stays where it is
 * and the angle is kept. The dragged corner stays on its own side (sizes clamped to `MIN_BUILDING_SIZE..
 * MAX_BUILDING_SIZE`), so it can't be flipped over.
 */
export function resizeFromCorner(building: MapBuilding, corner: CornerIndex, x: number, y: number): MapBuilding {
  const [su, sv] = CORNER_SIGNS[corner]
  // The opposite corner, fixed
  const fixed = buildingToWorld(building, -su * building.width / 2, -sv * building.height / 2)
  const pointer = worldToBuilding(building, x, y)
  const anchor = worldToBuilding(building, fixed.x, fixed.y)
  const clamp = (size: number) => Math.max(MIN_BUILDING_SIZE, Math.min(MAX_BUILDING_SIZE, size))
  const width = clamp(su * (pointer.u - anchor.u))
  const height = clamp(sv * (pointer.v - anchor.v))
  // The new center: half the size from the fixed corner, towards the dragged one
  const center = buildingToWorld(building, anchor.u + su * width / 2, anchor.v + sv * height / 2)
  return { ...building, x: center.x, y: center.y, width, height }
}

/** The building turned about its center so its rotate handle points at (x, y) (Shift: in `ROTATE_SNAP` steps). */
export function rotateTowards(building: MapBuilding, x: number, y: number, snap: boolean): MapBuilding {
  if (Math.hypot(x - building.x, y - building.y) < 1) return building
  // The handle is on the building's -y side: its direction is the angle - 90°
  let angle = Math.atan2(y - building.y, x - building.x) + Math.PI / 2
  if (snap) angle = Math.round(angle / ROTATE_SNAP) * ROTATE_SNAP
  return { ...building, angle: wrapAngle(angle) }
}
