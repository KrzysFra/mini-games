import assert from "assert";
import express from "express";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";

import {
  distanceToPiece, isOnPiece, pieceEnds, pointOnPieceShape, wrapAngle, type RoadPieceShape,
} from "../src/shared/games/cars/road-piece.js";
import { sanitizeArenaMap, snapPiece, SNAP_DISTANCE } from "../src/shared/games/car-arena-race/map.js";
import { isOnRoad, ROAD_WIDTH } from "../src/shared/games/car-arena-race/arena.js";
import {
  distanceToMapPiece, isOnMapPiece, locateOnMapPiece, mapPieceEnds, mapPieceLength, mapPieceShapes, mapPieceWidthAlong,
  pointOnMapPiece, roadJoint, roadLanes, type MapRoad,
} from "../src/shared/games/car-arena-race/map-piece.js";
import { CAR_WIDTH, LANE_WIDTH } from "../src/shared/games/cars/constants.js";
import { arenaMapsRouter } from "../src/server/devtools/arenaMaps.js";

const close = (a: number, b: number, what: string) => assert.ok(Math.abs(a - b) < 1e-6, `${what}: ${a} vs ${b}`);
const sameAngle = (a: number, b: number, what: string) => close(wrapAngle(a - b), 0, what);

const straight = (x: number, y: number, heading: number, length: number): RoadPieceShape =>
  ({ kind: "straight", x, y, heading, length });
const corner = (x: number, y: number, heading: number, radius: number, turn: number): RoadPieceShape =>
  ({ kind: "corner", x, y, heading, radius, turn, length: radius * Math.abs(turn) });

describe("car-arena-race maps", () => {
  describe("road pieces", () => {
    it("have their ends where the piece starts and stops, pointing out of it", () => {
      const [start, end] = pieceEnds(straight(10, 20, 0, 100));
      assert.deepStrictEqual([start.x, start.y, end.x, end.y], [10, 20, 110, 20]);
      sameAngle(start.outHeading, Math.PI, "start points back");
      sameAngle(end.outHeading, 0, "end points ahead");

      // A right turn by 90° heading east, radius 100: ends 100 east and 100 south, heading south
      const [, cornerEnd] = pieceEnds(corner(0, 0, 0, 100, Math.PI / 2));
      close(cornerEnd.x, 100, "x");
      close(cornerEnd.y, 100, "y");
      sameAngle(cornerEnd.outHeading, Math.PI / 2, "heading south");
    });

    it("know how far a point is from them, and whether it's on them (square ends)", () => {
      const road = straight(0, 0, 0, 100);
      close(distanceToPiece(road, 50, 30), 30, "beside");
      close(distanceToPiece(road, 130, 40), 50, "past the end");
      assert.ok(isOnPiece(road, 50, 40, 100) && !isOnPiece(road, 50, 60, 100));
      assert.ok(!isOnPiece(road, 101, 0, 100), "square end");

      const bend = corner(0, 0, 0, 100, Math.PI / 2);
      const middle = pointOnPieceShape(bend, bend.length / 2, { x: 0, y: 0, heading: 0 });
      close(distanceToPiece(bend, middle.x, middle.y), 0, "on the arc");
      // The circle's center is 100 south of the start: 100 from the arc
      close(distanceToPiece(bend, 0, 100), 100, "center");
      assert.ok(isOnPiece(bend, middle.x, middle.y, 50));
      assert.ok(!isOnPiece(bend, -10, 100, 50), "the other side of the circle isn't part of the arc");
    });
  });

  describe("`road` pieces", () => {
    // An S: east from the origin, a right quarter turn of radius 100, then a left one
    const s: MapRoad = {
      kind: "road", x: 0, y: 0, heading: 0,
      parts: [
        { kind: "corner", radius: 100, turn: Math.PI / 2, length: 50 * Math.PI },
        { kind: "corner", radius: 100, turn: -Math.PI / 2, length: 50 * Math.PI },
      ],
    };

    it("are two road pieces, the second carrying on from the first", () => {
      const [, second] = mapPieceShapes(s);
      const joint = roadJoint(s);
      close(joint.x, 100, "joint x");
      close(joint.y, 100, "joint y");
      sameAngle(joint.heading, Math.PI / 2, "heading south at the joint");
      close(second.x, joint.x, "the second part starts at the joint (x)");
      close(second.y, joint.y, "(y)");
      sameAngle(second.heading, joint.heading, "smooth at the joint");
      const [start, end] = mapPieceEnds(s);
      assert.deepStrictEqual([start.x, start.y], [0, 0]);
      close(end.x, 200, "end x");
      close(end.y, 200, "end y");
      sameAngle(end.outHeading, 0, "heading east again");
      close(mapPieceLength(s), 100 * Math.PI, "length");
      const last = pointOnMapPiece(s, mapPieceLength(s), { x: 0, y: 0, heading: 0 });
      close(last.x, 200, "the last point is the end");
    });

    it("are road on both parts", () => {
      const map = { name: "s", spawn: { x: 0, y: 0 }, pieces: [s] };
      const first = pointOnMapPiece(s, 30, { x: 0, y: 0, heading: 0 });
      const second = pointOnMapPiece(s, 250, { x: 0, y: 0, heading: 0 });
      assert.ok(isOnRoad(map, first.x, first.y) && isOnRoad(map, second.x, second.y));
      close(distanceToMapPiece(s, second.x, second.y), 0, "on the second part");
      assert.ok(!isOnRoad(map, 0, 200));
    });

    it("are sanitized, a corner's length worked out", () => {
      const map = sanitizeArenaMap({
        name: "ok", spawn: { x: 0, y: 0 },
        pieces: [
          { ...s, parts: [{ ...s.parts[0], length: 1 }, s.parts[1]] },
          { ...s, parts: [s.parts[0]] },
          { ...s, parts: [s.parts[0], { kind: "corner", radius: 1, turn: 1 }] },
        ],
      });
      assert.ok(map);
      assert.strictEqual(map.pieces.length, 2, "one part only: dropped");
      close(mapPieceLength(map.pieces[0]), 100 * Math.PI, "lengths from radius and turn");
      const clamped = map.pieces[1] as MapRoad;
      assert.ok(clamped.parts[1].kind === "corner" && clamped.parts[1].radius === 10, "radius clamped up");
    });

    it("snap like any piece (turned about their start)", () => {
      const fixed = straight(-300, 0, 0, 280);
      const snap = snapPiece({ ...s, heading: 0.3 }, [fixed]);
      assert.ok(snap);
      const [start] = mapPieceEnds(snap.piece);
      close(start.x, -20, "x");
      close(start.y, 0, "y");
      sameAngle(snap.piece.heading, 0, "carries on east");
    });

    describe("lanes", () => {
      // East from the origin: 200 straight at the start's lanes, then 200 going to the end's
      const road = (lanes?: number, endLanes?: number): MapRoad => ({
        kind: "road", x: 0, y: 0, heading: 0, lanes, endLanes,
        parts: [{ kind: "straight", length: 200 }, { kind: "straight", length: 200 }],
      });
      const on = (piece: MapRoad, x: number, y: number) => isOnMapPiece(piece, x, y, ROAD_WIDTH);

      it("are 2 car widths each, 2 unless set", () => {
        close(LANE_WIDTH, 2 * CAR_WIDTH, "lane width");
        assert.deepStrictEqual(roadLanes(road()), [2, 2]);
        assert.deepStrictEqual(roadLanes(road(4)), [4, 4], "the end has the start's unless set");
        close(mapPieceWidthAlong(road(), 100, ROAD_WIDTH), 2 * LANE_WIDTH, "two lanes wide");
        assert.ok(on(road(), 100, LANE_WIDTH - 0.1) && !on(road(), 100, LANE_WIDTH + 0.1));
      });

      it("keep the start's up to the joint, then go evenly to the end's", () => {
        const piece = road(2, 6);
        close(mapPieceWidthAlong(piece, 0, ROAD_WIDTH), 2 * LANE_WIDTH, "start");
        close(mapPieceWidthAlong(piece, 199, ROAD_WIDTH), 2 * LANE_WIDTH, "just before the joint");
        close(mapPieceWidthAlong(piece, 300, ROAD_WIDTH), 4 * LANE_WIDTH, "halfway along the second part");
        close(mapPieceWidthAlong(piece, 400, ROAD_WIDTH), 6 * LANE_WIDTH, "end");
        assert.ok(!on(piece, 100, 1.5 * LANE_WIDTH), "the first part is two lanes");
        assert.ok(on(piece, 390, 2.5 * LANE_WIDTH) && !on(piece, 310, 2.5 * LANE_WIDTH), "the second widens");
        const { width } = locateOnMapPiece(piece, 300, 10, ROAD_WIDTH);
        close(width, 4 * LANE_WIDTH, "located on the second part");
        close(mapPieceWidthAlong(straight(0, 0, 0, 100), 50, ROAD_WIDTH), ROAD_WIDTH, "plain pieces keep their width");
      });

      it("are sanitized to even numbers of 2..10", () => {
        const map = sanitizeArenaMap({
          name: "lanes", spawn: { x: 0, y: 0 },
          pieces: [road(), road(0, 13), road(3.4, "x" as unknown as number), road(5, 2)],
        });
        assert.ok(map);
        assert.deepStrictEqual(map.pieces.map(piece => roadLanes(piece as MapRoad)), [[2, 2], [2, 10], [4, 4], [6, 2]]);
      });
    });
  });

  describe("snapping", () => {
    const fixed = straight(0, 0, 0, 200);

    it("joins a start to another piece's end, carrying on its heading", () => {
      const moved = straight(210, 15, 0.2, 100);
      const snap = snapPiece(moved, [fixed]);
      assert.ok(snap, "snapped");
      const [start] = mapPieceEnds(snap.piece);
      close(start.x, 200, "x");
      close(start.y, 0, "y");
      sameAngle(snap.piece.heading, 0, "carries on east");
    });

    it("joins an end to another piece's start (turning the piece about)", () => {
      // A corner whose end comes near the straight's start
      const bend = corner(-120, -90, 0.3, 100, Math.PI / 2);
      const snap = snapPiece({ ...bend, x: bend.x, y: bend.y }, [fixed], 1000);
      assert.ok(snap);
      const ends = mapPieceEnds(snap.piece);
      const joined = ends.find(end => Math.hypot(end.x - snap.target.x, end.y - snap.target.y) < 1e-6);
      assert.ok(joined, "one of its ends is on the target");
      sameAngle(joined.outHeading, snap.target.outHeading + Math.PI, "the joined ends point opposite ways");
    });

    it("joins start to start and end to end too (opposite directions)", () => {
      const snap = snapPiece(straight(-5, 5, 2, 100), [fixed]);
      assert.ok(snap);
      close(snap.piece.x, 0, "start on start");
      sameAngle(snap.piece.heading, Math.PI, "heads the other way");
    });

    it("leaves pieces alone whose ends are all far from others", () => {
      assert.strictEqual(snapPiece(straight(500, 500, 0, 100), [fixed]), undefined);
      assert.strictEqual(snapPiece(straight(200 + SNAP_DISTANCE + 1, 0, 0, 100), [fixed]), undefined);
    });
  });

  describe("files", () => {
    it("sanitizes maps: names, clamped numbers, corner lengths, bad pieces dropped", () => {
      assert.strictEqual(sanitizeArenaMap({ name: "Bad Name", spawn: { x: 0, y: 0 }, pieces: [] }), undefined);
      assert.strictEqual(sanitizeArenaMap({ name: "ok", spawn: { x: "a", y: 0 }, pieces: [] }), undefined);
      const map = sanitizeArenaMap({
        name: "ok", spawn: { x: 1e9, y: 5 },
        pieces: [
          { kind: "corner", x: 0, y: 0, heading: 0, radius: 100, turn: -Math.PI, length: 1 },
          { kind: "straight", x: 0, y: 0, heading: 0, length: -5 },
          { kind: "spiral", x: 0, y: 0, heading: 0 },
          { kind: "straight", x: Number.NaN, y: 0, heading: 0, length: 10 },
        ],
      });
      assert.ok(map);
      assert.deepStrictEqual(map.spawn, { x: 10_000, y: 5 });
      assert.strictEqual(map.pieces.length, 2);
      close(mapPieceLength(map.pieces[0]), 100 * Math.PI, "a corner's length is its arc");
      assert.strictEqual(mapPieceLength(map.pieces[1]), 10, "clamped up");
    });

    describe("dev route", () => {
      let dir: string;
      let base: string;
      let server: ReturnType<express.Express["listen"]>;

      before(async () => {
        dir = await fs.mkdtemp(path.join(os.tmpdir(), "arena-maps-"));
        const app = express();
        app.use("/maps", arenaMapsRouter(dir));
        await new Promise<void>(resolve => { server = app.listen(0, () => resolve()); });
        base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/maps`;
      });

      after(async () => {
        server.close();
        await fs.rm(dir, { recursive: true, force: true });
      });

      it("saves a map as <name>.json, lists it, loads it, and regenerates the index", async () => {
        const map = { name: "ignored", spawn: { x: 1, y: 2 }, pieces: [straight(0, 0, 0, 100)] };
        const saved = await fetch(`${base}/my-map`, {
          method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(map),
        });
        assert.strictEqual(saved.status, 200);
        assert.strictEqual((await saved.json()).name, "my-map", "named by the URL");

        assert.deepStrictEqual(await (await fetch(base)).json(), ["my-map"]);
        const loaded = await (await fetch(`${base}/my-map`)).json();
        assert.deepStrictEqual(loaded.spawn, { x: 1, y: 2 });
        const index = await fs.readFile(path.join(dir, "index.ts"), "utf8");
        assert.ok(index.includes(`import map0 from "./my-map.json";`) && index.includes("[map0]"), index);
      });

      it("rejects bad names and bad maps, and 404s unknown maps", async () => {
        const bad = await fetch(`${base}/Bad%20Name`, {
          method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ spawn: { x: 0, y: 0 }, pieces: [] }),
        });
        assert.strictEqual(bad.status, 400);
        const notAMap = await fetch(`${base}/fine`, {
          method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ pieces: "no" }),
        });
        assert.strictEqual(notAMap.status, 400);
        assert.strictEqual((await fetch(`${base}/nope`)).status, 404);
      });
    });
  });
});
