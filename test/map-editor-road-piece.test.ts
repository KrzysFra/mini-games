import assert from "assert";

import {
  dragRoadPoint, snappedEnds, roadBiarc, roadFromEnd, roadFromStart, type Pose,
} from "../src/client/devtools/car-arena-race-editor/roadDrag.js";
import { mapPieceEnds, mapPieceShapes, roadJoint, type MapPiece, type MapRoad } from "../src/shared/games/car-arena-race/map-piece.js";
import { wrapAngle } from "../src/shared/games/cars/road-piece.js";

const close = (a: number, b: number, what: string, tolerance = 1e-6) => assert.ok(Math.abs(a - b) < tolerance, `${what}: ${a} vs ${b}`);
const sameAngle = (a: number, b: number, what: string) => close(wrapAngle(a - b), 0, what);
const at = (point: { x: number, y: number }, x: number, y: number, what: string) => {
  close(point.x, x, `${what} x`);
  close(point.y, y, `${what} y`);
};

/** The direction of travel at a `road` piece's end. */
const endHeading = (piece: MapRoad) => mapPieceEnds(piece)[1].outHeading;

/** Both parts meet smoothly: the second leaves the joint the way the first arrives. */
function smooth(piece: MapRoad) {
  const [, second] = mapPieceShapes(piece);
  const joint = roadJoint(piece);
  at(second, joint.x, joint.y, "second part at the joint");
  sameAngle(second.heading, joint.heading, "smooth at the joint");
}

const start: Pose = { x: 0, y: 0, heading: 0 };
const free: [Pose | undefined, Pose | undefined] = [undefined, undefined];

/** The map editor's `road` pieces (client/devtools/car-arena-race-editor/roadDrag.ts). */
describe("map editor `road` pieces", () => {
  const piece = roadFromStart(start, { x: 200, y: 100 }, { x: 300, y: 300 });

  it("pass through their three points, smooth at the joint", () => {
    assert.ok(piece);
    const [s, e] = mapPieceEnds(piece);
    at(s, 0, 0, "start");
    sameAngle(piece.heading, 0, "start heading kept");
    at(roadJoint(piece), 200, 100, "joint");
    at(e, 300, 300, "end");
    smooth(piece);
  });

  it("are built back from their end too", () => {
    const end: Pose = { x: 300, y: 300, heading: Math.PI / 2 };
    const back = roadFromEnd(end, { x: 200, y: 100 }, { x: 0, y: 0 });
    assert.ok(back);
    const [s, e] = mapPieceEnds(back);
    at(s, 0, 0, "start");
    at(e, 300, 300, "end");
    sameAngle(endHeading(back), Math.PI / 2, "end heading kept");
    at(roadJoint(back), 200, 100, "joint");
    smooth(back);
  });

  it("dragging an end, free: the other end keeps its place and direction, the joint stays", () => {
    const dragged = dragRoadPoint(piece, 1, 450, 250, { snapped: free });
    assert.ok(dragged.piece && !dragged.refused);
    at(mapPieceEnds(dragged.piece)[1], 450, 250, "end at the pointer");
    at(dragged.piece, 0, 0, "start");
    sameAngle(dragged.piece.heading, 0, "start heading");
    at(roadJoint(dragged.piece), 200, 100, "joint");

    const fromStart = dragRoadPoint(piece, 0, -100, 50, { snapped: free });
    assert.ok(fromStart.piece);
    at(fromStart.piece, -100, 50, "start at the pointer");
    at(mapPieceEnds(fromStart.piece)[1], 300, 300, "end");
    sameAngle(endHeading(fromStart.piece), endHeading(piece), "end heading");
    at(roadJoint(fromStart.piece), 200, 100, "joint");
  });

  it("dragging the joint: the ends stay, the start keeps its direction", () => {
    const dragged = dragRoadPoint(piece, "mid", 150, 200, { snapped: free });
    assert.ok(dragged.piece);
    at(dragged.piece, 0, 0, "start");
    sameAngle(dragged.piece.heading, 0, "start heading");
    at(roadJoint(dragged.piece), 150, 200, "joint at the pointer");
    at(mapPieceEnds(dragged.piece)[1], 300, 300, "end");
  });

  it("keep their lanes when reshaped", () => {
    const laned = { ...piece, lanes: 4, endLanes: 6 };
    for (const [point, x, y] of [[0, -100, 50], [1, 450, 250], ["mid", 150, 200]] as const) {
      const dragged = dragRoadPoint(laned, point, x, y, { snapped: free });
      assert.ok(dragged.piece);
      assert.deepStrictEqual([dragged.piece.lanes, dragged.piece.endLanes], [4, 6], `dragging ${point}`);
    }
  });

  it("an end onto another road's end, the other end free: takes its direction, the joint stays", () => {
    // Another piece starting at (400, 200) heading east: its start points west (back)
    const target = { x: 400, y: 200, outHeading: Math.PI };
    const dragged = dragRoadPoint(piece, 1, 405, 195, { snapped: free, target });
    assert.ok(dragged.piece && !dragged.refused);
    at(mapPieceEnds(dragged.piece)[1], 400, 200, "end on the target");
    sameAngle(endHeading(dragged.piece), 0, "carries on east into it");
    at(roadJoint(dragged.piece), 200, 100, "joint");
    at(dragged.piece, 0, 0, "start");
  });

  it("an end onto another road's end, the other end snapped: both hold, the joint moves", () => {
    const target = { x: 400, y: 200, outHeading: Math.PI };
    const dragged = dragRoadPoint(piece, 1, 405, 195, { snapped: [start, undefined], target });
    assert.ok(dragged.piece && !dragged.refused);
    at(dragged.piece, 0, 0, "start");
    sameAngle(dragged.piece.heading, 0, "start heading held");
    at(mapPieceEnds(dragged.piece)[1], 400, 200, "end on the target");
    sameAngle(endHeading(dragged.piece), 0, "end heading");
    smooth(dragged.piece);
  });

  it("refuses a snap that can't be solved: the end follows the pointer, the snapped end holds", () => {
    // A U-turn 8 wide needs a radius of 4 (under the least)
    const target = { x: 0, y: 8, outHeading: 0 };
    const dragged = dragRoadPoint(piece, 1, 2, 9, { snapped: [start, undefined], target });
    assert.ok(dragged.refused);
    assert.ok(dragged.piece, "still follows the pointer");
    at(mapPieceEnds(dragged.piece)[1], 2, 9, "end at the pointer");
    at(dragged.piece, 0, 0, "start");
    sameAngle(dragged.piece.heading, 0, "start heading held");

    // Behind the snapped start, facing on east: no two arcs get there
    const behind = dragRoadPoint(piece, 1, -50, 0, { snapped: [start, undefined], target: { x: -50, y: 0, outHeading: Math.PI } });
    assert.ok(behind.refused);
  });

  it("finds the biarc whose joint is nearest the hint", () => {
    const end: Pose = { x: 400, y: 200, heading: 0 };
    const symmetric = roadBiarc(start, end, { x: 200, y: 100 });
    assert.ok(symmetric);
    at(roadJoint(symmetric), 200, 100, "the S's middle");
    // A U-turn 20 wide: a semicircle of radius 10, though the hint is far away
    const uTurn = roadBiarc(start, { x: 0, y: 20, heading: Math.PI }, { x: 200, y: 100 });
    assert.ok(uTurn, "solved with the tightest arcs allowed");
    at(mapPieceEnds(uTurn)[1], 0, 20, "U-turn end");
  });

  it("dragging the joint with both ends snapped keeps both ends", () => {
    const end: Pose = { x: 400, y: 200, heading: 0 };
    const s = roadBiarc(start, end, { x: 200, y: 100 });
    const dragged = dragRoadPoint(s, "mid", 150, 160, { snapped: [start, end] });
    assert.ok(dragged.piece);
    at(dragged.piece, 0, 0, "start");
    sameAngle(dragged.piece.heading, 0, "start heading");
    at(mapPieceEnds(dragged.piece)[1], 400, 200, "end");
    sameAngle(endHeading(dragged.piece), 0, "end heading");
    smooth(dragged.piece);
  });

  it("knows which ends are snapped (same place, opposite ways), leaving out the excluded pieces", () => {
    const before: MapPiece = { kind: "straight", x: -100, y: 0, heading: 0, length: 100 };
    const pieces: MapPiece[] = [before, piece, { kind: "straight", x: 300, y: 300, heading: 0, length: 100 }];
    const [startSnap, endSnap] = snappedEnds(pieces, 1, () => false);
    assert.ok(startSnap, "the straight ends at its start, heading east");
    sameAngle(startSnap.heading, 0, "start's direction of travel");
    assert.strictEqual(endSnap, undefined, "the straight at its end points south-east: not snapped");
    assert.deepStrictEqual(snappedEnds(pieces, 1, index => index === 0), [undefined, undefined]);
  });
});
