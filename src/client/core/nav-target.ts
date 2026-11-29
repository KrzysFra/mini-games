/**
 * Where a `MenuNav` item sits: its center, in any units (the layout's own scale), and optionally its
 * size in the same units (missing = a point).
 */
export interface NavPoint {
  x: number
  y: number
  width?: number
  height?: number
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
 *
 * Items with a size are compared by their edges: "in line" = overlapping `current` across the
 * direction (the same row for left / right, the same column for up / down), and any item in line
 * beats every one that isn't, so in rows of buttons of different widths right goes to the row's next
 * button, never to a nearer-centered one in the row below. Distances are gaps between edges.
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
  // Half sizes along the direction and across it
  const halves = (item: T): [number, number] => {
    const hw = (item.width ?? 0) / 2, hh = (item.height ?? 0) / 2
    return dx !== 0 ? [hw, hh] : [hh, hw]
  }
  const [currentAlong, currentAcross] = halves(current)

  let best: T | undefined
  let bestInLine = false
  let bestScore = Infinity
  for (const item of items) {
    if (item === current) continue
    const vx = item.x - current.x
    const vy = item.y - current.y
    const along = vx * dx + vy * dy
    if (along <= minAhead) continue
    const across = Math.abs(vx * dy - vy * dx)
    const [itemAlong, itemAcross] = halves(item)
    const acrossGap = across - currentAcross - itemAcross
    // Points (no sizes) are never in line: scored as before
    const inLine = currentAcross + itemAcross > 0 && acrossGap <= 0
    const alongGap = Math.max(0, along - currentAlong - itemAlong)
    const score = alongGap + Math.max(0, acrossGap) * SIDEWAYS_WEIGHT
    if (bestInLine && !inLine) continue
    if ((inLine && !bestInLine) || score < bestScore) {
      bestScore = score
      bestInLine = inLine
      best = item
    }
  }
  return best
}
