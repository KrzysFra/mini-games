/** Where a `MenuNav` item sits: its center, in any units (the layout's own scale). */
export interface NavPoint {
  x: number
  y: number
}

/** Sideways distance weighs this much more than distance along the direction when picking a target. */
const SIDEWAYS_WEIGHT = 2
/**
 * How far along the direction an item must be to count as "that way": this share of the layout's
 * extent, but never more than `MAX_AHEAD` (1 px). Scale-free, so items 1 unit apart (list indices)
 * work as well as items 100 px apart; in pixel layouts it keeps items of one row (centers off by a
 * rounding pixel) out of up / down. Only items closer than 1% of the extent are ever missed.
 */
const AHEAD_SHARE = 0.01
const MAX_AHEAD = 1

/**
 * The item a move from `current` in direction (`dx`, `dy`) (a unit axis vector) lands on: the
 * nearest one that way, preferring ones in line. Undefined: nothing that way.
 */
export function navTarget<T extends NavPoint>(items: readonly T[], current: T, dx: number, dy: number): T | undefined {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  for (const item of items) {
    minX = Math.min(minX, item.x)
    maxX = Math.max(maxX, item.x)
    minY = Math.min(minY, item.y)
    maxY = Math.max(maxY, item.y)
  }
  const minAhead = Math.min(MAX_AHEAD, Math.max(maxX - minX, maxY - minY) * AHEAD_SHARE)

  let best: T | undefined
  let bestScore = Infinity
  for (const item of items) {
    if (item === current) continue
    const vx = item.x - current.x
    const vy = item.y - current.y
    const along = vx * dx + vy * dy
    if (along <= minAhead) continue
    const score = along + Math.abs(vx * dy - vy * dx) * SIDEWAYS_WEIGHT
    if (score < bestScore) {
      bestScore = score
      best = item
    }
  }
  return best
}
