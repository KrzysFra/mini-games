import assert from "assert";

import { jointEnds, moveGroup, rotateGroup } from "../src/client/devtools/car-arena-race-editor/selection.js";
import { mapPieceEnds } from "../src/shared/games/car-arena-race/map-piece.js";
import { pieceEnds, type RoadPieceShape } from "../src/shared/games/cars/road-piece.js";

const close = (a: number, b: number, what: string) => assert.ok(Math.abs(a - b) < 1e-6, `${what}: ${a} vs ${b}`);

const straight = (x: number, y: number, heading = 0, length = 100): RoadPieceShape => ({ kind: "straight", x, y, heading, length });

/** The map editor's group edits (client/devtools/car-arena-race-editor/selection.ts). */
describe("map editor selection", () => {
  it("moves a group by the drag, keeping its shape", () => {
    const group = [straight(0, 0), straight(100, 0, Math.PI / 2)];
    const { pieces, target } = moveGroup(group, 500, 300, []);
    assert.strictEqual(target, undefined);
    assert.deepStrictEqual(pieces.map(p => [p.x, p.y, p.heading]), [[500, 300, 0], [600, 300, Math.PI / 2]]);
  });

  it("snaps a group as one rigid whole", () => {
    // An L: east from (0, 0), then south from (100, 0). The other piece ends at (1000, 10), heading east.
    const group = [straight(0, 0), straight(100, 0, Math.PI / 2)];
    const other = straight(900, 10);
    const { pieces, target } = moveGroup(group, 1010, 15, [other]);
    assert.ok(target, "snapped");
    const [first, second] = pieces;
    close(first.x, 1000, "the group's start meets the other end");
    close(first.y, 10, "y");
    // Still joined, still turned 90° to each other
    const joint = mapPieceEnds(first)[1];
    close(second.x, joint.x, "joint x");
    close(second.y, joint.y, "joint y");
    close(second.heading - first.heading, Math.PI / 2, "shape kept");
  });

  it("rotates a group about its middle", () => {
    const group = [straight(-100, 0), straight(0, 0)];
    const turned = rotateGroup(group, Math.PI);
    // Middles at (-50, 0) and (50, 0): about (0, 0) by 180°
    close(turned[0].x, 100, "x");
    close(turned[0].y, 0, "y");
    close(turned[1].x, 0, "x");
    close(Math.abs(turned[1].heading), Math.PI, "heading");
  });

  it("finds the selected pieces' ends joined to a grabbed end", () => {
    const pieces = [straight(0, 0), straight(100, 0), straight(100, 0.2, Math.PI / 2), straight(100, 0, -Math.PI / 2)];
    // Piece 3 is joined too, but not selected
    assert.deepStrictEqual(jointEnds(pieces, [0, 1, 2], { index: 0, end: 1 }), [
      { index: 0, end: 1 }, { index: 1, end: 0 }, { index: 2, end: 0 },
    ]);
    assert.deepStrictEqual(jointEnds(pieces, [0, 1], { index: 0, end: 0 }), [{ index: 0, end: 0 }]);
  });
});
