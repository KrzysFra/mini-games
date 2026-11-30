import { MAX_WAYPOINTS, type Point, type TestCarRoute } from '@shared/games/cars/test-car-setup'

export type { Point, TestCarRoute }

/** What's under the pointer: a route's point (`index` 0 = its start), or the middle of a leg (a new waypoint goes in at `insertAt`). */
export type RouteHit =
  | { car: number, index: number }
  | { car: number, insertAt: number }

/** A route's points in driving order: its start, then its waypoints. */
export const routePoints = (route: TestCarRoute): Point[] => [route.start, ...route.waypoints]

/** The point to head for after reaching point `index` of `count`: the next one, after the last back to the start. */
export const nextTarget = (index: number, count: number): number => (count > 0 ? (index + 1) % count : 0)

/** The heading a car starts with (radians): toward its first waypoint, north without one. */
export function startHeading(route: TestCarRoute): number {
  const first = route.waypoints[0]
  if (!first || (first.x === route.start.x && first.y === route.start.y)) return -Math.PI / 2
  return Math.atan2(first.y - route.start.y, first.x - route.start.x)
}

/** A route's legs (index pairs into `routePoints`): each point to the next, and the closing one with 3+ points. */
export function routeLegs(route: TestCarRoute): [number, number][] {
  const count = route.waypoints.length + 1
  if (count < 2) return []
  const legs: [number, number][] = []
  for (let i = 0; i < (count === 2 ? 1 : count); i++) legs.push([i, (i + 1) % count])
  return legs
}

/**
 * The route point or leg middle within `radius` of `at`, among the routes of `cars` (indices, in order
 * of preference: the first is the one being edited, whose leg middles count too; points first).
 */
export function routeHitAt(routes: readonly TestCarRoute[], at: Point, radius: number, cars: readonly number[]): RouteHit | undefined {
  const near = (p: Point) => Math.hypot(p.x - at.x, p.y - at.y) <= radius
  for (const car of cars) {
    if (!routes[car]) continue
    const points = routePoints(routes[car])
    // The last point drawn on top: test from the end
    for (let index = points.length - 1; index >= 0; index--) if (near(points[index])) return { car, index }
  }
  const primary = cars[0]
  if (primary !== undefined && routes[primary]) {
    const points = routePoints(routes[primary])
    for (const [a, b] of routeLegs(routes[primary])) {
      if (near({ x: (points[a].x + points[b].x) / 2, y: (points[a].y + points[b].y) / 2 })) return { car: primary, insertAt: a + 1 }
    }
  }
  return undefined
}

/** The route with point `index` (0 = the start) moved to `to`. */
export function moveRoutePoint(route: TestCarRoute, index: number, to: Point): TestCarRoute {
  const point = { x: to.x, y: to.y }
  if (index === 0) return { ...route, start: point }
  return { ...route, waypoints: route.waypoints.map((p, i) => (i === index - 1 ? point : p)) }
}

/** The route with a waypoint inserted as point `index` (1 = the first waypoint; past the end: appended). */
export function insertWaypoint(route: TestCarRoute, index: number, at: Point): TestCarRoute {
  if (route.waypoints.length >= MAX_WAYPOINTS) return route
  const waypoints = [...route.waypoints]
  waypoints.splice(Math.max(0, Math.min(waypoints.length, index - 1)), 0, { x: at.x, y: at.y })
  return { ...route, waypoints }
}

/** The route without its point `index` (the start can't be removed). */
export function removeWaypoint(route: TestCarRoute, index: number): TestCarRoute {
  if (index < 1 || index > route.waypoints.length) return route
  return { ...route, waypoints: route.waypoints.filter((_, i) => i !== index - 1) }
}
