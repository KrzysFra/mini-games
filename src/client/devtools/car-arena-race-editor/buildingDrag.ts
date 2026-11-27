import {
  buildingCorners, buildingToWorld, CORNER_SIGNS, MAX_BUILDING_SIZE, MIN_BUILDING_SIZE, worldToBuilding,
  type CornerIndex, type MapBuilding,
} from '@shared/games/car-arena-race/building'
import { wrapAngle } from '@shared/games/cars/road-piece'

/** A corner handle is grabbed within this of the corner. */
export const CORNER_GRAB = 14

/** The building's corner handle at (x, y), if any. */
export function buildingHandleAt(building: MapBuilding, x: number, y: number): CornerIndex | undefined {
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

/**
 * The building pivoted about the corner opposite the dragged one (it stays where it is) so the dragged
 * corner goes to (x, y): turned so that diagonal points at the pointer, and scaled evenly (aspect ratio
 * kept) to reach it. The scale is clamped so both sizes stay within `MIN_BUILDING_SIZE..MAX_BUILDING_SIZE`
 * (the angle still follows the pointer).
 */
export function pivotFromCorner(building: MapBuilding, corner: CornerIndex, x: number, y: number): MapBuilding {
  const [su, sv] = CORNER_SIGNS[corner]
  const fixed = buildingToWorld(building, -su * building.width / 2, -sv * building.height / 2)
  const dx = x - fixed.x
  const dy = y - fixed.y
  const reach = Math.hypot(dx, dy)
  if (reach < 1) return building
  const { width, height } = building
  const diagonal = Math.hypot(width, height)
  const minScale = Math.max(MIN_BUILDING_SIZE / width, MIN_BUILDING_SIZE / height)
  const maxScale = Math.min(MAX_BUILDING_SIZE / width, MAX_BUILDING_SIZE / height)
  const scale = Math.max(minScale, Math.min(maxScale, reach / diagonal))
  // The diagonal from the fixed corner to the dragged one is (su·w, sv·h) in the building's own frame
  const angle = wrapAngle(Math.atan2(dy, dx) - Math.atan2(sv * height, su * width))
  // The center: halfway along the (scaled) diagonal, towards the pointer
  const half = scale * diagonal / 2 / reach
  return {
    ...building, x: fixed.x + dx * half, y: fixed.y + dy * half,
    width: width * scale, height: height * scale, angle,
  }
}
