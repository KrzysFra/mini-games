import assert from "assert";

import { dragPieceEnd, endAt, STRAIGHT_SNAP } from "../src/client/devtools/car-arena-race-editor/endDrag.js";
import { pieceEnds, wrapAngle, type RoadPieceShape } from "../src/shared/games/cars/road-piece.js";

const close = (a: number, b: number, what: string) => assert.ok(Math.abs(a - b) < 1e-6, `${what}: ${a} vs ${b}`);
const sameAngle = (a: number, b: number, what: string) => close(wrapAngle(a - b), 0, what);

const straight: RoadPieceShape = { kind: "straight", x: 0, y: 0, heading: 0, length: 200 };
const corner: RoadPieceShape = { kind: "corner", x: 0, y: 0, heading: 0, radius: 100, turn: Math.PI / 2, length: 50 * Math.PI };

/** Bending `end` to (x, y): that end lands there, the other end keeps its place and direction. */
function checkBend(piece: RoadPieceShape, end: 0 | 1, x: number, y: number) {
  const before = pieceEnds(piece);
  const reshaped = dragPieceEnd(piece, end, x, y, true);
  const after = pieceEnds(reshaped);
  const other = 1 - end;
  close(after[end].x, x, "dragged end x");
  close(after[end].y, y, "dragged end y");
  close(after[other].x, before[other].x, "other end x");
  close(after[other].y, before[other].y, "other end y");
  sameAngle(after[other].outHeading, before[other].outHeading, "other end's direction");
  return reshaped;
}

/** The map editor's end dragging (client/devtools/car-arena-race-editor/endDrag.ts). */
describe("map editor end dragging", () => {
  it("finds a piece's ends under the pointer", () => {
    assert.strictEqual(endAt(straight, 3, -4), 0);
    assert.strictEqual(endAt(straight, 198, 5), 1);
    assert.strictEqual(endAt(straight, 100, 0), undefined);
  });

  it("swings and stretches a straight to the dragged point, the other end fixed", () => {
    const moved = dragPieceEnd(straight, 1, 100, 100, false);
    assert.deepStrictEqual([moved.kind, moved.x, moved.y], ["straight", 0, 0], "start stays");
    close(moved.length, Math.hypot(100, 100), "length");
    close(moved.heading, Math.PI / 4, "heading");

    const fromStart = dragPieceEnd(straight, 0, 200, -150, false);
    const [start, end] = pieceEnds(fromStart);
    close(end.x, 200, "end stays x");
    close(end.y, 0, "end stays y");
    close(start.x, 200, "start x");
    close(start.y, -150, "start y");
    close(fromStart.length, 150, "length");
  });

  it("bends a corner through the dragged end, keeping its start and starting direction", () => {
    for (const [x, y] of [[150, 80], [60, 140], [-50, 120], [80, -60], [300, 20]]) checkBend(corner, 1, x, y);
    // Dragged to the other side of the start's line: it turns the other way
    const left = checkBend(corner, 1, 80, -60);
    if (left.kind !== "corner") throw new Error("corner");
    assert.ok(left.turn < 0, "turns left");
  });

  it("bends a corner through the dragged start, keeping its end and its direction there", () => {
    for (const [x, y] of [[-30, 20], [20, -40], [-80, 90], [60, 30]]) {
      const reshaped = checkBend(corner, 0, x, y);
      if (reshaped.kind !== "corner") throw new Error("corner");
      close(reshaped.length, reshaped.radius * Math.abs(reshaped.turn), "length is the arc");
    }
  });

  it("makes a corner dragged straight ahead a straight, from either end", () => {
    // (Its end lands on the start's line, at most STRAIGHT_SNAP off the pointer)
    const ahead = dragPieceEnd(corner, 1, 400, STRAIGHT_SNAP / 2, true);
    assert.strictEqual(ahead.kind, "straight");
    assert.deepStrictEqual([ahead.x, ahead.y, ahead.heading, ahead.length], [0, 0, 0, 400], "from the start, its heading kept");

    // The end is at (100, 100) heading south: its start dragged straight up from it
    const fromStart = dragPieceEnd(corner, 0, 100, -250, true);
    assert.strictEqual(fromStart.kind, "straight");
    const [start, end] = pieceEnds(fromStart);
    close(end.x, 100, "end stays x");
    close(end.y, 100, "end stays y");
    close(start.y, -250, "start y");
    sameAngle(fromStart.heading, Math.PI / 2, "heading south, as the end did");

    // Too wide a circle to be a corner: a straight too
    assert.strictEqual(dragPieceEnd(corner, 1, 1000, 30, true).kind, "straight");
  });

  it("bends a straight into a corner, keeping its fixed end's direction", () => {
    const bent = checkBend(straight, 1, 150, 80);
    assert.strictEqual(bent.kind, "corner");
    const bentStart = checkBend(straight, 0, 50, -60);
    assert.strictEqual(bentStart.kind, "corner");
    assert.strictEqual(dragPieceEnd(straight, 1, 300, 1, true).kind, "straight", "still straight ahead");
  });
});
