import assert from "assert";

import {
  axleGizmos, axlePartAt, dragShapePoint, insertPolygonPoint, mirrorShape, moveAxle, moveCenterOfMass,
  nextSlot, POWER_SCALE, powerAxleToward, removePolygonPoint, resizeBody, rotateRectToward, shapeAt,
  shapeDragOffset, steerAxleToward, toggleSteering, withBodySize,
} from "../src/client/devtools/car-editor/designDrag.js";
import { rectCorners, type PolygonShape, type RectShape } from "../src/shared/games/cars/car-design.js";
import { DEFAULT_CAR_DESIGN } from "../src/shared/games/cars/designs.js";

const close = (a: number, b: number, what: string) => assert.ok(Math.abs(a - b) < 1e-9, `${what}: ${a} vs ${b}`);
const ZOOM = 20;

describe("car editor drags", () => {
  const design = DEFAULT_CAR_DESIGN;

  it("resizes the body symmetrically, in whole pixels, keeping the axles and center of mass inside", () => {
    const longer = resizeBody(design, [1, 0], { x: 12.3, y: 99 });
    assert.strictEqual(longer.length, 25);
    assert.strictEqual(longer.width, design.width, "an edge handle changes one size");
    const corner = resizeBody(design, [-1, 1], { x: -3, y: 2.6 });
    assert.deepStrictEqual([corner.length, corner.width], [6, 5]);
    assert.ok(corner.axles.every(axle => Math.abs(axle.x) <= 3), "axles moved inside");
    const small = withBodySize(moveCenterOfMass(design, { x: 8, y: 4 }, false), 10, 4);
    assert.deepStrictEqual(small.centerOfMass, { x: 5, y: 2 });
  });

  it("snaps the center of mass to half pixels unless free", () => {
    assert.deepStrictEqual(moveCenterOfMass(design, { x: 1.3, y: -0.2 }, false).centerOfMass, { x: 1.5, y: 0 });
    assert.deepStrictEqual(moveCenterOfMass(design, { x: 1.3, y: -0.2 }, true).centerOfMass, { x: 1.3, y: -0.2 });
  });

  it("drags an axle, its steering handle and its power arrow", () => {
    close(moveAxle(design, 1, -7.7, false).axles[1].x, -7.5, "snapped");
    close(moveAxle(design, 1, -70, false).axles[1].x, -9, "inside the body");
    const wheel = { x: design.axles[0].x, y: design.width / 2 };
    const steered = steerAxleToward(design, 0, { x: wheel.x + 10, y: wheel.y + 10 }, false);
    close(steered.axles[0].steerAngle, Math.PI / 4, "toward the handle");
    assert.ok(steerAxleToward(design, 0, { x: wheel.x + 10, y: wheel.y - 3 }, false).axles[0].steerAngle < 0, "counter-steering");
    close(steerAxleToward(design, 0, { x: wheel.x + 10, y: wheel.y + 4 }, true).axles[0].steerAngle, Math.PI / 12 * 1, "Shift snaps");
    close(powerAxleToward(design, 1, { x: design.axles[1].x + 0.02 * POWER_SCALE, y: 0 }).axles[1].power, 0.02, "arrow length");
    assert.strictEqual(powerAxleToward(design, 1, { x: -50, y: 0 }).axles[1].power, 0, "none behind");
    assert.strictEqual(toggleSteering(design, 1).axles[1].steers, true);
  });

  it("finds an axle's parts under the pointer", () => {
    const front = design.axles[0];
    const gizmos = axleGizmos(design, front, ZOOM);
    assert.strictEqual(axlePartAt(design, front, gizmos.steerHandle, ZOOM), "steer");
    assert.strictEqual(axlePartAt(design, front, gizmos.powerTip, ZOOM), "power");
    assert.strictEqual(axlePartAt(design, front, gizmos.steerToggle, ZOOM), "toggle");
    assert.strictEqual(axlePartAt(design, front, { x: front.x, y: 1 }, ZOOM), "axle");
    assert.strictEqual(axlePartAt(design, front, { x: 0, y: 0 }, ZOOM), undefined);
  });

  it("picks the topmost shape and moves it on the snap grid", () => {
    assert.strictEqual(shapeAt(design, { x: 2.16, y: 0 }, ZOOM), 1, "the windshield over the body");
    assert.strictEqual(shapeAt(design, { x: 8, y: 3 }, ZOOM), 0);
    assert.strictEqual(shapeAt(design, { x: 30, y: 0 }, ZOOM), -1);
    const body = design.shapes[0] as RectShape;
    const offset = shapeDragOffset(body, { x: 0, y: 0 }, { x: 1.2, y: 0.3 }, false);
    assert.deepStrictEqual(offset, { x: 1, y: 0.5 });
  });

  it("resizes a turned rect from a corner, the opposite corner fixed", () => {
    const rect: RectShape = { kind: "rect", x: 1, y: 2, w: 4, h: 2, angle: 0.4, strokeWidth: 0 };
    const fixed = rectCorners(rect)[0];
    const resized = dragShapePoint(rect, 2, { x: 6, y: 6 }, true) as RectShape;
    const after = rectCorners(resized);
    close(after[0].x, fixed.x, "fixed x");
    close(after[0].y, fixed.y, "fixed y");
    close(resized.angle, 0.4, "angle kept");
    // The dragged corner lands on the pointer (in the rect's own frame the pointer is down and right of the fixed corner)
    close(after[2].x, 6, "dragged corner x");
    close(after[2].y, 6, "dragged corner y");
    close(rotateRectToward(rect, { x: 1, y: 10 }, false).angle, Math.PI / 2, "rotate handle");
  });

  it("edits polygons and mirrors shapes", () => {
    const triangle: PolygonShape = { kind: "polygon", points: [{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 0, y: 4 }], strokeWidth: 0 };
    const four = insertPolygonPoint(triangle, 0);
    assert.deepStrictEqual(four.points[1], { x: 2, y: 0 });
    assert.strictEqual(removePolygonPoint(four, 1).points.length, 3);
    assert.strictEqual(removePolygonPoint(triangle, 0).points.length, 3, "never below 3");
    const mirrored = mirrorShape(triangle) as PolygonShape;
    assert.deepStrictEqual(mirrored.points.map(p => p.y).sort(), [-4, 0, 0].sort());
    const rect: RectShape = { kind: "rect", x: 1, y: 2, w: 4, h: 2, angle: 0.4, strokeWidth: 0 };
    assert.deepStrictEqual(mirrorShape(rect), { ...rect, y: -2, angle: -0.4 });
    assert.strictEqual(nextSlot(undefined), "border");
    assert.strictEqual(nextSlot("accent"), undefined);
  });
});
