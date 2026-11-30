import {
  MAX_CAR_LENGTH, MAX_HITCH_ANGLE, MIN_HITCH_ANGLE, MAX_CAR_WIDTH, MAX_POLYGON_POINTS, MAX_POWER, MAX_SHAPE_COORDINATE, MAX_STEER_ANGLE, MIN_CAR_LENGTH,
  MIN_CAR_WIDTH, MIN_POLYGON_POINTS, MIN_RECT_SIZE, RECT_CORNER_SIGNS, rectCorners,
  type CarAxle, type CarDesign, type CarShape, type ColorSlot, type LineShape, type Point, type PolygonShape, type RectShape,
} from '@shared/games/cars/car-design'

/**
 * The car editor's pure geometry (no Phaser): where its handles are, what's under the pointer, and
 * the design after a drag. Points are in the car's frame (world units of the design view: the
 * rectangle's center at the origin, +x forward, +y right of the car). Handles that sit off the car
 * (axle icons, rotate handles) are a fixed distance on screen, so they take the view's `zoom`.
 */

/** Points snap to this (half pixels) unless dragged freely (Alt). */
export const SNAP_STEP = 0.5
/** Shift snaps angles to this. */
export const ANGLE_SNAP = Math.PI / 12
/** A handle is grabbed within this many screen pixels. */
export const GRAB_PX = 10
/** Screen pixels: the steering handle's distance from its wheel, and the axle icons' from the body. */
export const STEER_HANDLE_PX = 46
export const POWER_ROW_PX = 26
export const STEER_TOGGLE_PX = 58
export const ROTATE_HANDLE_PX = 36
/** The power arrow is this long (world units) per unit of power (0.045 ≈ 6.75: about to the front of the default car). */
export const POWER_SCALE = 150
/** Wheels as drawn: length, width (world units). */
export const WHEEL_LENGTH = 3.4
export const WHEEL_WIDTH = 1.6

/** (`|| 0`: never -0, which JSON and deep equality keep apart from 0) */
export const snapValue = (value: number, step = SNAP_STEP) => Math.round(value / step) * step || 0
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value))
const snapPoint = (point: Point, free: boolean): Point => (free ? { ...point } : { x: snapValue(point.x), y: snapValue(point.y) })
const coordinate = (value: number) => clamp(value, -MAX_SHAPE_COORDINATE, MAX_SHAPE_COORDINATE)
const wrapAngle = (angle: number) => Math.atan2(Math.sin(angle), Math.cos(angle))
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)

/** Distance from p to the segment a–b. */
export function distanceToSegment(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const lengthSq = dx * dx + dy * dy
  const t = lengthSq === 0 ? 0 : clamp(((p.x - a.x) * dx + (p.y - a.y) * dy) / lengthSq, 0, 1)
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy))
}

/** Whether p is inside the polygon (even-odd). */
export function isInPolygon(p: Point, points: readonly Point[]): boolean {
  let inside = false
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const a = points[i]
    const b = points[j]
    if ((a.y > p.y) !== (b.y > p.y) && p.x < (b.x - a.x) * (p.y - a.y) / (b.y - a.y) + a.x) inside = !inside
  }
  return inside
}

// --- The body (the invisible physics rectangle) and its center of mass

/**
 * The body's handles: its corners and edge midpoints, as signs (sx, sy) of its half size: (1, 0) =
 * the front edge, (1, 1) = the front right corner.
 */
export const BODY_HANDLES: readonly (readonly [number, number])[] = [
  [1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1],
]

export const bodyHandlePoint = (design: CarDesign, [sx, sy]: readonly [number, number]): Point =>
  ({ x: sx * design.length / 2, y: sy * design.width / 2 })

/**
 * The design with its body resized by dragging a handle to `point`: symmetrically about the center
 * (the body stays centered on the origin), whole pixels, within the size limits. The axles and the
 * center of mass are kept inside it.
 */
export function resizeBody(design: CarDesign, [sx, sy]: readonly [number, number], point: Point): CarDesign {
  const length = sx === 0 ? design.length : clamp(Math.round(2 * Math.abs(point.x)), MIN_CAR_LENGTH, MAX_CAR_LENGTH)
  const width = sy === 0 ? design.width : clamp(Math.round(2 * Math.abs(point.y)), MIN_CAR_WIDTH, MAX_CAR_WIDTH)
  return withBodySize(design, length, width)
}

/** The design with this body size (whole pixels), the axles and center of mass moved inside it. */
export function withBodySize(design: CarDesign, length: number, width: number): CarDesign {
  length = clamp(Math.round(length), MIN_CAR_LENGTH, MAX_CAR_LENGTH)
  width = clamp(Math.round(width), MIN_CAR_WIDTH, MAX_CAR_WIDTH)
  return {
    ...design,
    length,
    width,
    centerOfMass: {
      x: clamp(design.centerOfMass.x, -length / 2, length / 2),
      y: clamp(design.centerOfMass.y, -width / 2, width / 2),
    },
    axles: design.axles.map(axle => ({ ...axle, x: clamp(axle.x, -length / 2, length / 2) })),
    ...(design.hitch ? { hitch: { ...design.hitch, x: clamp(design.hitch.x, -length / 2, length / 2) } } : {}),
    ...(design.kingpin ? { kingpin: { x: clamp(design.kingpin.x, -length / 2, length / 2) } } : {}),
  }
}

/** The center of mass dragged to `point`: snapped (unless `free`), inside the body. */
export function moveCenterOfMass(design: CarDesign, point: Point, free: boolean): CarDesign {
  const at = snapPoint(point, free)
  return {
    ...design,
    centerOfMass: { x: clamp(at.x, -design.length / 2, design.length / 2), y: clamp(at.y, -design.width / 2, design.width / 2) },
  }
}

// --- Axles

/**
 * Where the axle acts in the physics: one point on the body's centerline (`carSpec`, `handling.ts`: a
 * "bicycle" model, the left and right wheels merged into one), so it's drawn as one wheel there.
 */
export const axlePoint = (axle: CarAxle): Point => ({ x: axle.x, y: 0 })

/** The angle the steering wheels are drawn at (full lock to the right). */
export const drawnWheelAngle = (axle: CarAxle) => (axle.steers ? axle.steerAngle : 0)

/** Where an axle's icons are: the steering handle (off the wheel, along its angle), the power arrow and the steering toggle. */
export function axleGizmos(design: CarDesign, axle: CarAxle, zoom: number) {
  const wheel = axlePoint(axle)
  const angle = drawnWheelAngle(axle)
  const reach = (WHEEL_LENGTH / 2) + STEER_HANDLE_PX / zoom
  const powerY = -design.width / 2 - POWER_ROW_PX / zoom
  return {
    /** Only used while the axle steers. */
    steerHandle: { x: wheel.x + Math.cos(angle) * reach, y: wheel.y + Math.sin(angle) * reach },
    powerStart: { x: axle.x, y: powerY },
    powerTip: { x: axle.x + axle.power * POWER_SCALE, y: powerY },
    steerToggle: { x: axle.x, y: -design.width / 2 - STEER_TOGGLE_PX / zoom },
  }
}

export type AxlePart = 'axle' | 'steer' | 'power' | 'toggle'

/** The part of an axle at `point` (its icons first, then its line across the body), if any. */
export function axlePartAt(design: CarDesign, axle: CarAxle, point: Point, zoom: number): AxlePart | undefined {
  const grab = GRAB_PX / zoom
  const gizmos = axleGizmos(design, axle, zoom)
  if (axle.steers && distance(point, gizmos.steerHandle) <= grab) return 'steer'
  if (distance(point, gizmos.powerTip) <= grab) return 'power'
  if (distance(point, gizmos.steerToggle) <= grab) return 'toggle'
  if (Math.abs(point.x - axle.x) <= Math.max(grab, WHEEL_LENGTH / 2) && Math.abs(point.y) <= design.width / 2 + WHEEL_WIDTH) return 'axle'
  return undefined
}

const replaceAxle = (design: CarDesign, index: number, axle: CarAxle): CarDesign =>
  ({ ...design, axles: design.axles.map((other, i) => (i === index ? axle : other)) })

/** The axle dragged along the car to `x` (snapped unless `free`, inside the body). */
export function moveAxle(design: CarDesign, index: number, x: number, free: boolean): CarDesign {
  const at = clamp(free ? x : snapValue(x), -design.length / 2, design.length / 2)
  return replaceAxle(design, index, { ...design.axles[index], x: at })
}

/**
 * The axle's steering angle from its handle dragged to `point`: the wheel's angle toward it
 * (toward the car's right = turning with the stick; toward its left = negative, the wheels turning
 * against the stick, for rear steering), Shift-snapped to `ANGLE_SNAP`, at most ±`MAX_STEER_ANGLE`.
 */
export function steerAxleToward(design: CarDesign, index: number, point: Point, snap: boolean): CarDesign {
  const axle = design.axles[index]
  const wheel = axlePoint(axle)
  let angle = Math.atan2(point.y - wheel.y, point.x - wheel.x)
  if (snap) angle = snapValue(angle, ANGLE_SNAP)
  return replaceAxle(design, index, { ...axle, steerAngle: clamp(angle, -MAX_STEER_ANGLE, MAX_STEER_ANGLE) })
}

/** The axle's power from its arrow's tip dragged to `point` (along the car; none behind the axle). */
export function powerAxleToward(design: CarDesign, index: number, point: Point): CarDesign {
  const axle = design.axles[index]
  const power = clamp((point.x - axle.x) / POWER_SCALE, 0, MAX_POWER)
  return replaceAxle(design, index, { ...axle, power: Math.round(power * 10000) / 10000 })
}

export const toggleSteering = (design: CarDesign, index: number): CarDesign =>
  replaceAxle(design, index, { ...design.axles[index], steers: !design.axles[index].steers })

// --- Coupling: a towing car's hitch, a trailer's kingpin (both on the centerline)

/** Dragged along the car, a hitch or kingpin snaps onto an axle within this distance (world units). */
export const COUPLING_AXLE_SNAP = 1

/**
 * Where a coupling point dragged to `x` goes: snapped to half pixels and onto an axle near it
 * (`COUPLING_AXLE_SNAP`) unless `free`, inside the body.
 */
function couplingX(design: CarDesign, x: number, free: boolean): number {
  let at = free ? x : snapValue(x)
  if (!free) {
    const axle = design.axles.reduce<CarAxle | undefined>(
      (best, axle) => (!best || Math.abs(axle.x - x) < Math.abs(best.x - x) ? axle : best), undefined)
    if (axle && Math.abs(axle.x - x) <= COUPLING_AXLE_SNAP) at = axle.x
  }
  return clamp(at, -design.length / 2, design.length / 2)
}

export const hitchPoint = (design: CarDesign): Point | undefined => (design.hitch ? { x: design.hitch.x, y: 0 } : undefined)
export const kingpinPoint = (design: CarDesign): Point | undefined => (design.kingpin ? { x: design.kingpin.x, y: 0 } : undefined)

/** The hitch dragged along the car to `x`. */
export const moveHitch = (design: CarDesign, x: number, free: boolean): CarDesign =>
  (design.hitch ? { ...design, hitch: { ...design.hitch, x: couplingX(design, x, free) } } : design)

/** The kingpin dragged along the car to `x`. */
export const moveKingpin = (design: CarDesign, x: number, free: boolean): CarDesign =>
  (design.kingpin ? { ...design, kingpin: { x: couplingX(design, x, free) } } : design)

/** The design with a hitch (a new one on the rear most axle: a fifth wheel over it) or without one. */
export function withHitch(design: CarDesign, on: boolean): CarDesign {
  if (!on) {
    const { hitch: _, ...rest } = design
    return rest
  }
  return design.hitch ? design : { ...design, hitch: { x: Math.min(...design.axles.map(axle => axle.x)) } }
}

/** The design as a trailer (a kingpin, new ones at the front axle: it replaces that axle's wheels) or not. */
export function withKingpin(design: CarDesign, on: boolean): CarDesign {
  if (!on) {
    const { kingpin: _, ...rest } = design
    return rest
  }
  return design.kingpin ? design : { ...design, kingpin: { x: Math.max(...design.axles.map(axle => axle.x)) } }
}

// --- A combination's swing limit: a wedge behind the hitch, its two edges' handles

/** Screen pixels: the swing wedge's radius (its edge handles are at its rim). */
export const SWING_WEDGE_PX = 70

/** The swing wedge's edge handles (left, right of straight behind), the hitch at (`hitchX`, 0). */
export function swingHandlePoints(hitchX: number, maxAngle: number, zoom: number): Point[] {
  const r = SWING_WEDGE_PX / zoom
  return [-1, 1].map(side => {
    const angle = Math.PI + side * maxAngle
    return { x: hitchX + Math.cos(angle) * r, y: Math.sin(angle) * r }
  })
}

/**
 * The swing limit from an edge handle dragged to `point`: its angle from straight behind the hitch,
 * in whole degrees (Shift: `ANGLE_SNAP` steps), within the limits.
 */
export function swingToward(hitchX: number, point: Point, snap: boolean): number {
  let angle = Math.PI - Math.abs(Math.atan2(point.y, point.x - hitchX))
  angle = snap ? snapValue(angle, ANGLE_SNAP) : snapValue(angle, Math.PI / 180)
  return clamp(angle, MIN_HITCH_ANGLE, MAX_HITCH_ANGLE)
}

// --- Shapes

/** Whether `point` is on the shape: inside a rect or polygon, or near a line (or any outline). */
export function isOnShape(shape: CarShape, point: Point, zoom: number): boolean {
  const reach = Math.max(GRAB_PX / 2 / zoom, shape.stroke ? shape.strokeWidth / 2 : 0)
  if (shape.kind === 'line') return distanceToSegment(point, { x: shape.x1, y: shape.y1 }, { x: shape.x2, y: shape.y2 }) <= reach
  const points = shapePoints(shape)
  if (isInPolygon(point, points)) return true
  return points.some((a, i) => distanceToSegment(point, a, points[(i + 1) % points.length]) <= reach)
}

/** The topmost shape at `point` (shapes are drawn in order, so the last one first), else -1. */
export function shapeAt(design: CarDesign, point: Point, zoom: number): number {
  for (let i = design.shapes.length - 1; i >= 0; i--) if (isOnShape(design.shapes[i], point, zoom)) return i
  return -1
}

/** A shape's outline points (a rect's corners, a line's two ends). */
export function shapePoints(shape: CarShape): Point[] {
  if (shape.kind === 'rect') return rectCorners(shape)
  if (shape.kind === 'line') return [{ x: shape.x1, y: shape.y1 }, { x: shape.x2, y: shape.y2 }]
  return shape.points
}

/** The shape moved by (dx, dy). */
export function moveShape(shape: CarShape, dx: number, dy: number): CarShape {
  if (shape.kind === 'rect') return { ...shape, x: coordinate(shape.x + dx), y: coordinate(shape.y + dy) }
  if (shape.kind === 'line') {
    return { ...shape, x1: coordinate(shape.x1 + dx), y1: coordinate(shape.y1 + dy), x2: coordinate(shape.x2 + dx), y2: coordinate(shape.y2 + dy) }
  }
  return { ...shape, points: shape.points.map(p => ({ x: coordinate(p.x + dx), y: coordinate(p.y + dy) })) }
}

/**
 * How far a shape grabbed at `grab` (as it was then) moves with the pointer at `point`: snapped so
 * its first point lands on the snap grid (unless `free`).
 */
export function shapeDragOffset(shape: CarShape, grab: Point, point: Point, free: boolean): Point {
  const dx = point.x - grab.x
  const dy = point.y - grab.y
  if (free) return { x: dx, y: dy }
  const anchor = shape.kind === 'rect' ? { x: shape.x, y: shape.y } : shapePoints(shape)[0]
  return { x: snapValue(anchor.x + dx) - anchor.x, y: snapValue(anchor.y + dy) - anchor.y }
}

/** The shape mirrored across the car's centerline (y → −y). */
export function mirrorShape(shape: CarShape): CarShape {
  if (shape.kind === 'rect') return { ...shape, y: -shape.y || 0, angle: wrapAngle(-shape.angle) }
  if (shape.kind === 'line') return { ...shape, y1: -shape.y1 || 0, y2: -shape.y2 || 0 }
  // Reversed, so the winding stays the same
  return { ...shape, points: shape.points.map(p => ({ x: p.x, y: -p.y || 0 })).reverse() }
}

/** A selected shape's handles. A vertex / corner / end index, a polygon edge's midpoint (insert), or a rect's rotate handle. */
export type ShapeHandle =
  | { kind: 'point', index: number }
  | { kind: 'midpoint', index: number }
  | { kind: 'rotate' }

/** Where a rect's rotate handle is: off the middle of its front (+x) side. */
export function rotateHandlePoint(shape: RectShape, zoom: number): Point {
  const reach = shape.w / 2 + ROTATE_HANDLE_PX / zoom
  return { x: shape.x + Math.cos(shape.angle) * reach, y: shape.y + Math.sin(shape.angle) * reach }
}

/** A polygon's edge midpoints (edge i: from point i to point i + 1). */
export const polygonMidpoints = (shape: PolygonShape): Point[] =>
  shape.points.map((a, i) => {
    const b = shape.points[(i + 1) % shape.points.length]
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
  })

/** The selected shape's handle at `point`, if any (points first, then a polygon's midpoints, then a rect's rotate handle). */
export function shapeHandleAt(shape: CarShape, point: Point, zoom: number): ShapeHandle | undefined {
  const grab = GRAB_PX / zoom
  const points = shapePoints(shape)
  const index = points.findIndex(p => distance(p, point) <= grab)
  if (index >= 0) return { kind: 'point', index }
  if (shape.kind === 'polygon' && shape.points.length < MAX_POLYGON_POINTS) {
    const mid = polygonMidpoints(shape).findIndex(p => distance(p, point) <= grab)
    if (mid >= 0) return { kind: 'midpoint', index: mid }
  }
  if (shape.kind === 'rect' && distance(rotateHandlePoint(shape, zoom), point) <= grab) return { kind: 'rotate' }
  return undefined
}

/** A polygon with a new point on edge `index` (at its midpoint); the new point is `index + 1`. */
export function insertPolygonPoint(shape: PolygonShape, index: number): PolygonShape {
  if (shape.points.length >= MAX_POLYGON_POINTS) return shape
  const mid = polygonMidpoints(shape)[index]
  const points = [...shape.points]
  points.splice(index + 1, 0, mid)
  return { ...shape, points }
}

/** A polygon without point `index` (never fewer than `MIN_POLYGON_POINTS`). */
export function removePolygonPoint(shape: PolygonShape, index: number): PolygonShape {
  if (shape.points.length <= MIN_POLYGON_POINTS) return shape
  return { ...shape, points: shape.points.filter((_, i) => i !== index) }
}

/**
 * The shape with point `index` dragged to `point` (snapped unless `free`): a polygon's vertex, a
 * line's end, or a rect's corner (the opposite corner stays where it is, the angle is kept; the
 * dragged corner stays on its own side, so the rect can't flip over).
 */
export function dragShapePoint(shape: CarShape, index: number, point: Point, free: boolean): CarShape {
  const at = snapPoint({ x: coordinate(point.x), y: coordinate(point.y) }, free)
  if (shape.kind === 'polygon') return { ...shape, points: shape.points.map((p, i) => (i === index ? at : p)) }
  if (shape.kind === 'line') return index === 0 ? { ...shape, x1: at.x, y1: at.y } : { ...shape, x2: at.x, y2: at.y }
  return resizeRect(shape, index, at)
}

function resizeRect(shape: RectShape, corner: number, point: Point): RectShape {
  const [su, sv] = RECT_CORNER_SIGNS[corner]
  const cos = Math.cos(shape.angle)
  const sin = Math.sin(shape.angle)
  // The pointer in the rect's own frame, measured from the opposite (fixed) corner
  const fixed = { u: -su * shape.w / 2, v: -sv * shape.h / 2 }
  const dx = point.x - shape.x
  const dy = point.y - shape.y
  const u = dx * cos + dy * sin
  const v = -dx * sin + dy * cos
  const w = Math.max(MIN_RECT_SIZE, su * (u - fixed.u))
  const h = Math.max(MIN_RECT_SIZE, sv * (v - fixed.v))
  // The new center, half the size from the fixed corner toward the dragged one
  const cu = fixed.u + su * w / 2
  const cv = fixed.v + sv * h / 2
  return { ...shape, x: shape.x + cu * cos - cv * sin, y: shape.y + cu * sin + cv * cos, w, h }
}

/** A rect turned so its front (+x side) points at `point` (Shift: snapped to `ANGLE_SNAP`). */
export function rotateRectToward(shape: RectShape, point: Point, snap: boolean): RectShape {
  let angle = Math.atan2(point.y - shape.y, point.x - shape.x)
  if (snap) angle = snapValue(angle, ANGLE_SNAP)
  return { ...shape, angle: wrapAngle(angle) }
}

/** The new shapes the editor adds (at the car's center, filled with the main color, a border outline). */
export function newShape(kind: CarShape['kind']): CarShape {
  if (kind === 'rect') return { kind, x: 0, y: 0, w: 6, h: 4, angle: 0, fill: 'main', stroke: 'border', strokeWidth: 0.5 }
  if (kind === 'line') return { kind, x1: -3, y1: 0, x2: 3, y2: 0, stroke: 'border', strokeWidth: 0.5 } as LineShape
  return {
    kind, points: [{ x: 3, y: 0 }, { x: -2, y: 2.5 }, { x: -2, y: -2.5 }], fill: 'accent', stroke: 'border', strokeWidth: 0.5,
  }
}

/** The slots a fill or stroke cycles through: none, then each color. */
export const SLOT_CYCLE: readonly (ColorSlot | undefined)[] = [undefined, 'border', 'main', 'accent']

/** The next slot after `slot` in `SLOT_CYCLE`. */
export const nextSlot = (slot: CarShape['fill']): CarShape['fill'] =>
  SLOT_CYCLE[(SLOT_CYCLE.indexOf(slot) + 1) % SLOT_CYCLE.length]

/** Where a selected shape's fill / stroke swatches are: above its bounding box's top right corner. */
export function swatchPoints(shape: CarShape, zoom: number): { fill?: Point, stroke: Point } {
  const points = shapePoints(shape)
  const right = Math.max(...points.map(p => p.x))
  const top = Math.min(...points.map(p => p.y))
  const step = 22 / zoom
  const y = top - 18 / zoom
  return shape.kind === 'line'
    ? { stroke: { x: right + step / 2, y } }
    : { fill: { x: right - step / 2, y }, stroke: { x: right + step / 2, y } }
}

/** The swatch at `point`, if any. */
export function swatchAt(shape: CarShape, point: Point, zoom: number): 'fill' | 'stroke' | undefined {
  const swatches = swatchPoints(shape, zoom)
  const reach = 9 / zoom
  const on = (at: Point | undefined) => at && Math.abs(point.x - at.x) <= reach && Math.abs(point.y - at.y) <= reach
  return on(swatches.fill) ? 'fill' : on(swatches.stroke) ? 'stroke' : undefined
}
