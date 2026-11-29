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
