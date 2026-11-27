/**
 * Builds public/fonts/pad-glyphs.otf: gamepad inputs as positional glyphs, so players don't need
 * to know button letters. Face buttons (U+E000..E003): four circles in a diamond, the pressed one
 * filled, the others rings. D-pad (U+E004..E007): a cross, the pressed arm filled, the others
 * outlined. Private Use Area code points, see `PAD` / `DPAD` in src/client/core/pad-glyphs.ts.
 * Run: `npm run build:glyphs`.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import opentype from "opentype.js";

const OUT = resolve(dirname(fileURLToPath(import.meta.url)), "../public/fonts/pad-glyphs.otf");

const UNITS_PER_EM = 1000;
const ADVANCE = 1000;
/** Diamond center (font units, y up): spans y -145..795, inside Arial's ascent/descent. */
const CX = 500;
const CY = 325;
/** Distance of each circle's center from the diamond's center. */
const OFFSET = 290;
const FILLED_RADIUS = 180;
const RING_OUTER = 160;
const RING_INNER = 120;

/** Bezier circle; `clockwise` picks the contour direction (holes run opposite to their outline). */
const circle = (path: opentype.Path, x: number, y: number, r: number, clockwise: boolean) => {
  const k = 0.5523 * r;
  const s = clockwise ? -1 : 1;
  path.moveTo(x + r, y);
  path.curveTo(x + r, y + s * k, x + k, y + s * r, x, y + s * r);
  path.curveTo(x - k, y + s * r, x - r, y + s * k, x - r, y);
  path.curveTo(x - r, y - s * k, x - k, y - s * r, x, y - s * r);
  path.curveTo(x + k, y - s * r, x + r, y - s * k, x + r, y);
  path.close();
};

/** Positions clockwise from the top; `pressed` is the filled one (0 = top = Y). */
const positions = [[0, 1], [1, 0], [0, -1], [-1, 0]];

const buttonPath = (pressed: number) => {
  const path = new opentype.Path();
  positions.forEach(([dx, dy], i) => {
    const x = CX + dx * OFFSET;
    const y = CY + dy * OFFSET;
    if (i === pressed) {
      circle(path, x, y, FILLED_RADIUS, false);
    } else {
      circle(path, x, y, RING_OUTER, false);
      circle(path, x, y, RING_INNER, true);
    }
  });
  return path;
};

/** Y = top, B = right (90° clockwise), A = bottom (180°), X = left (270°). */
const buttons: [name: string, unicode: number, pressed: number][] = [
  ["padA", 0xe000, 2],
  ["padB", 0xe001, 1],
  ["padX", 0xe002, 3],
  ["padY", 0xe003, 0],
];

/*
 * D-pad: a cross of four arms, each pointing to the center; the pressed one filled and wider, the
 * others outlined. Measured off the mockup (×1.75), arms set apart by DPAD_GAP so they don't touch.
 * In "up" coordinates (y up, from the center): the tip, the corners where the point meets the sides
 * (45°), the outer end.
 */
const DPAD_HALF_WIDTH = 98;
const DPAD_LENGTH = 410;
const DPAD_PRESSED_HALF_WIDTH = 135;
const DPAD_PRESSED_LENGTH = 475;
const DPAD_GAP = 22;
const DPAD_STROKE = 36;

type Point = [number, number];

/** An arm pointing up, counterclockwise (y up). */
const armPolygon = (halfWidth: number, length: number): Point[] => [
  [0, DPAD_GAP],
  [halfWidth, DPAD_GAP + halfWidth],
  [halfWidth, length],
  [-halfWidth, length],
  [-halfWidth, DPAD_GAP + halfWidth],
];

/** A convex counterclockwise polygon moved inward by `d` (each edge offset, then intersected). */
const inset = (poly: Point[], d: number): Point[] => {
  const lines = poly.map(([x0, y0], i) => {
    const [x1, y1] = poly[(i + 1) % poly.length];
    const len = Math.hypot(x1 - x0, y1 - y0);
    const [nx, ny] = [-(y1 - y0) / len, (x1 - x0) / len]; // left normal = inward
    return { p: [x0 + nx * d, y0 + ny * d] as Point, v: [x1 - x0, y1 - y0] as Point };
  });
  return lines.map((b, i) => {
    const a = lines[(i - 1 + lines.length) % lines.length];
    const cross = a.v[0] * b.v[1] - a.v[1] * b.v[0];
    const t = ((b.p[0] - a.p[0]) * b.v[1] - (b.p[1] - a.p[1]) * b.v[0]) / cross;
    return [a.p[0] + a.v[0] * t, a.p[1] + a.v[1] * t];
  });
};

/** `turns` quarter turns clockwise, placed at the glyph's center. */
const place = (poly: Point[], turns: number): Point[] => poly.map(([x, y]) => {
  for (let i = 0; i < turns; i++) [x, y] = [y, -x];
  return [CX + x, CY + y];
});

const polygon = (path: opentype.Path, poly: Point[]) => {
  poly.forEach(([x, y], i) => (i === 0 ? path.moveTo(x, y) : path.lineTo(x, y)));
  path.close();
};

/** `pressed`: quarter turns clockwise from up (0 = up, 1 = right, 2 = down, 3 = left). */
const dpadPath = (pressed: number) => {
  const path = new opentype.Path();
  for (let turns = 0; turns < 4; turns++) {
    if (turns === pressed) {
      polygon(path, place(armPolygon(DPAD_PRESSED_HALF_WIDTH, DPAD_PRESSED_LENGTH), turns));
    } else {
      const arm = armPolygon(DPAD_HALF_WIDTH, DPAD_LENGTH);
      polygon(path, place(arm, turns));
      polygon(path, place(inset(arm, DPAD_STROKE), turns).reverse()); // the hole
    }
  }
  return path;
};

const dpad: [name: string, unicode: number, pressed: number][] = [
  ["dpadUp", 0xe004, 0],
  ["dpadRight", 0xe005, 1],
  ["dpadDown", 0xe006, 2],
  ["dpadLeft", 0xe007, 3],
];

const notdef = new opentype.Glyph({ name: ".notdef", advanceWidth: ADVANCE, path: new opentype.Path() });
const glyphs = [
  ...buttons.map(([name, unicode, pressed]) =>
    new opentype.Glyph({ name, unicode, advanceWidth: ADVANCE, path: buttonPath(pressed) })),
  ...dpad.map(([name, unicode, pressed]) =>
    new opentype.Glyph({ name, unicode, advanceWidth: ADVANCE, path: dpadPath(pressed) })),
];

const font = new opentype.Font({
  familyName: "PadGlyphs",
  styleName: "Regular",
  unitsPerEm: UNITS_PER_EM,
  ascender: 800,
  descender: -200,
  glyphs: [notdef, ...glyphs],
});

mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, Buffer.from(font.toArrayBuffer()));
console.log(`wrote ${OUT}`);
