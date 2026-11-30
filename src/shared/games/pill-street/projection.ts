import { DEPTH_SCALE } from "./constants.js";

/**
 * pill-street's camera: an orthographic oblique projection of the top-down field. Field x maps to
 * screen x unchanged; field depth y is squashed by `DEPTH_SCALE` (9 / 16, so the 1920-deep field
 * fills the 1080 high screen); height z above the ground goes straight up the screen, unscaled.
 * Things stand upright: a pill is drawn at its full height wherever it is, and walking into the
 * screen covers fewer pixels than walking across it (the belt-scroller look).
 */

export interface ScreenPoint { x: number; y: number }

/** A field point at height `z` above the ground → screen pixels. Writes into `out`. */
export function toScreen(x: number, y: number, z = 0, out: ScreenPoint = { x: 0, y: 0 }): ScreenPoint {
  out.x = x;
  out.y = y * DEPTH_SCALE - z;
  return out;
}

/** The ground point (z = 0) under a screen point: `toScreen`'s inverse on the ground. */
export function groundAt(sx: number, sy: number, out: ScreenPoint = { x: 0, y: 0 }): ScreenPoint {
  out.x = sx;
  out.y = sy / DEPTH_SCALE;
  return out;
}

/**
 * Draw order of something standing on the ground at depth `y`: further back first. Everything that
 * stands (pills, props) is sorted by the depth of its footprint's center.
 */
export const depthOrder = (y: number): number => y;

/**
 * A general oblique projection, for games built on pill-street's 2.5D look (pill-volley): screen x =
 * `originX` + x + y × `shear`, screen y = `originY` + y × `depthScale` − z. With `shear` 0 and the
 * origin at 0 it is `toScreen` above. A shear shows planes facing along x (a net across the field's
 * depth) as parallelograms instead of edge-on lines; the viewer then looks from the front and the
 * left (+y, −x), see `inFrontOfPlaneX`.
 */
export interface ObliqueProjection {
  readonly originX: number;
  readonly originY: number;
  readonly depthScale: number;
  readonly shear: number;
}

/** A field point at height `z` → screen pixels, through `projection`. Writes into `out`. */
export function project(projection: ObliqueProjection, x: number, y: number, z = 0, out: ScreenPoint = { x: 0, y: 0 }): ScreenPoint {
  out.x = projection.originX + x + y * projection.shear;
  out.y = projection.originY + y * projection.depthScale - z;
  return out;
}

/** The ground point (z = 0) under a screen point: `project`'s inverse on the ground. */
export function unproject(projection: ObliqueProjection, sx: number, sy: number, out: ScreenPoint = { x: 0, y: 0 }): ScreenPoint {
  const y = (sy - projection.originY) / projection.depthScale;
  out.x = sx - projection.originX - y * projection.shear;
  out.y = y;
  return out;
}

/**
 * Whether a point at field x is drawn in front of an upright plane x = `planeX` (where the two overlap
 * on screen). With a positive shear the viewer is on the −x side: things left of the plane are in front.
 */
export const inFrontOfPlaneX = (projection: ObliqueProjection, x: number, planeX: number): boolean =>
  (projection.shear >= 0 ? x < planeX : x > planeX);
