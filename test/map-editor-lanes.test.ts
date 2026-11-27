import assert from "assert";

import {
  adoptLanes, LANE_BUTTON_DIAMETER, laneButtonAt, laneButtons, setLanesAt,
} from "../src/client/devtools/car-arena-race-editor/lanes.js";
import { roadLanes, type MapPiece, type MapRoad } from "../src/shared/games/car-arena-race/map-piece.js";

const close = (a: number, b: number, what: string) => assert.ok(Math.abs(a - b) < 1e-6, `${what}: ${a} vs ${b}`);

/** A straight `road` piece east from (x, 0), 200 long. */
const road = (x: number, lanes: number, endLanes = lanes, heading = 0): MapRoad => ({
  kind: "road", x, y: 0, heading, lanes, endLanes,
  parts: [{ kind: "straight", length: 100 }, { kind: "straight", length: 100 }],
});

/** The map editor's lane buttons and joined roads' lanes (client/devtools/car-arena-race-editor/lanes.ts). */
describe("map editor lanes", () => {
  it("puts two buttons across each end, 0.6 diameters ahead of it: remove left, add right", () => {
    const buttons = laneButtons(road(0, 2), 3);
    assert.strictEqual(buttons.length, 4);
    const d = LANE_BUTTON_DIAMETER;
    // The end (200, 0) points east: right is south (+y)
    const [, , remove, add] = buttons;
    assert.deepStrictEqual([remove.end, remove.delta, add.end, add.delta, add.index], [1, -2, 1, 2, 3]);
    close(remove.x, 200 + 0.6 * d, "ahead of the end");
    close(add.x, 200 + 0.6 * d, "on one line across it");
    close(remove.y, -0.6 * d, "remove on the left");
    close(add.y, 0.6 * d, "add on the right");
    // The start (0, 0) points west: right is north
    close(buttons[0].x, -0.6 * d, "ahead of the start");
    close(buttons[1].y, -0.6 * d, "its add on its right");
    assert.strictEqual(laneButtonAt(buttons, add.x + 5, add.y - 5), add);
    assert.strictEqual(laneButtonAt(buttons, 100, 0), undefined);
  });

  it("disables a button at the lane limit", () => {
    const [removeStart, addStart, removeEnd, addEnd] = laneButtons(road(0, 2, 10), 0);
    assert.deepStrictEqual([removeStart.enabled, addStart.enabled, removeEnd.enabled, addEnd.enabled], [false, true, true, false]);
  });

  it("changes the lanes at one end, and at the road joined there", () => {
    const pieces: MapPiece[] = [road(0, 2), road(200, 6, 4), road(1000, 2)];
    const changes = setLanesAt(pieces, { index: 0, end: 1 }, 6);
    assert.deepStrictEqual([...changes.keys()].sort(), [0, 1]);
    assert.deepStrictEqual(roadLanes(changes.get(0)), [2, 6], "its end");
    assert.deepStrictEqual(roadLanes(changes.get(1)), [6, 4], "the joined road's start");
    const alone = setLanesAt(pieces, { index: 2, end: 0 }, 14);
    assert.deepStrictEqual([...alone.keys()], [2]);
    assert.deepStrictEqual(roadLanes(alone.get(2)), [10, 2], "clamped; nothing joined");
  });

  it("doesn't count ends in the same place pointing the same way as joined", () => {
    // A road west from (200, 0): its start is at the first one's end, pointing the same way
    const pieces: MapPiece[] = [road(0, 2), road(200, 6, 6, Math.PI)];
    assert.deepStrictEqual([...setLanesAt(pieces, { index: 0, end: 1 }, 4).keys()], [0]);
  });

  it("a road snapped onto another takes over its lanes there", () => {
    const pieces: MapPiece[] = [road(0, 2, 4), road(500, 2)];
    // The second moved onto the first's end
    const adopted = adoptLanes(pieces, new Map([[1, road(200, 2)]]));
    assert.deepStrictEqual(roadLanes(adopted.get(1) as MapRoad), [4, 2], "its start: the first's end");
    // Both changed (moved together): neither adopts
    const both = adoptLanes(pieces, new Map([[0, road(0, 2, 4)], [1, road(200, 2)]]));
    assert.deepStrictEqual(roadLanes(both.get(1) as MapRoad), [2, 2]);
  });
});
