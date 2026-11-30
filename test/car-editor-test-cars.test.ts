import assert from "assert";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import express from "express";

import {
  insertWaypoint, moveRoutePoint, nextTarget, removeWaypoint, routeHitAt, routeLegs, routePoints, startHeading,
} from "../src/client/devtools/car-editor/testCarRoutes.js";
import { testCarSetupsRouter } from "../src/server/devtools/testCarSetups.js";
import {
  MAX_WAYPOINTS, sanitizeTestCars, sanitizeTestCarSetup, testCarColors, type TestCarRoute,
} from "../src/shared/games/cars/test-car-setup.js";

const COLORS = { border: 0, main: 0xff0000, accent: 0xffffff };
const route = (): TestCarRoute => ({
  start: { x: 0, y: 0 }, waypoints: [{ x: 100, y: 0 }, { x: 100, y: 100 }], design: "", colors: COLORS,
});

describe("car editor test cars", () => {
  it("loops: start, each waypoint, back to the start", () => {
    const count = routePoints(route()).length;
    assert.strictEqual(count, 3);
    assert.deepStrictEqual([0, 1, 2].map(i => nextTarget(i, count)), [1, 2, 0]);
    assert.deepStrictEqual(routeLegs(route()), [[0, 1], [1, 2], [2, 0]]);
    assert.deepStrictEqual(routeLegs({ ...route(), waypoints: [{ x: 1, y: 1 }] }), [[0, 1]]);
    assert.deepStrictEqual(routeLegs({ ...route(), waypoints: [] }), []);
  });

  it("starts facing its first waypoint, north without one", () => {
    assert.strictEqual(startHeading(route()), 0);
    assert.strictEqual(startHeading({ ...route(), waypoints: [] }), -Math.PI / 2);
  });

  it("hits the given cars' points before the first one's leg middles", () => {
    const routes = [route(), { ...route(), start: { x: 100, y: 0 }, waypoints: [] }];
    // Both have a point at (100, 0): the first car given wins; cars not given are never hit
    assert.deepStrictEqual(routeHitAt(routes, { x: 101, y: 0 }, 10, [1, 0]), { car: 1, index: 0 });
    assert.deepStrictEqual(routeHitAt(routes, { x: 101, y: 0 }, 10, [0, 1]), { car: 0, index: 1 });
    assert.strictEqual(routeHitAt(routes, { x: 1, y: 0 }, 10, [1]), undefined);
    // Leg middles of the first car only, the closing leg too
    assert.deepStrictEqual(routeHitAt(routes, { x: 50, y: 2 }, 10, [0]), { car: 0, insertAt: 1 });
    assert.deepStrictEqual(routeHitAt(routes, { x: 50, y: 50 }, 10, [0]), { car: 0, insertAt: 3 });
    assert.strictEqual(routeHitAt(routes, { x: 50, y: 2 }, 10, []), undefined);
  });

  it("moves, inserts and removes points (never the start)", () => {
    assert.deepStrictEqual(moveRoutePoint(route(), 0, { x: 5, y: 5 }).start, { x: 5, y: 5 });
    assert.deepStrictEqual(moveRoutePoint(route(), 2, { x: 5, y: 5 }).waypoints[1], { x: 5, y: 5 });
    assert.deepStrictEqual(insertWaypoint(route(), 1, { x: 7, y: 7 }).waypoints[0], { x: 7, y: 7 });
    assert.deepStrictEqual(insertWaypoint(route(), 99, { x: 7, y: 7 }).waypoints[2], { x: 7, y: 7 });
    assert.strictEqual(removeWaypoint(route(), 0).waypoints.length, 2);
    assert.deepStrictEqual(removeWaypoint(route(), 1).waypoints, [{ x: 100, y: 100 }]);
    const full = { ...route(), waypoints: Array.from({ length: MAX_WAYPOINTS }, () => ({ x: 0, y: 0 })) };
    assert.strictEqual(insertWaypoint(full, 1, { x: 1, y: 1 }).waypoints.length, MAX_WAYPOINTS);
  });

  it("sanitizes stored cars and setups", () => {
    assert.deepStrictEqual(sanitizeTestCars("nope"), []);
    assert.deepStrictEqual(sanitizeTestCars([
      { start: { x: 1, y: 2 }, waypoints: [{ x: 3, y: 4 }, { x: "a", y: 0 }, null], design: "no-such-car", colors: COLORS },
      { start: { x: NaN, y: 0 } },
      { start: { x: 1e9, y: 0 }, design: "default", colors: { border: -1, main: 0, accent: 0 } },
    ]), [
      { start: { x: 1, y: 2 }, waypoints: [{ x: 3, y: 4 }], design: "", colors: COLORS },
      { start: { x: 2000, y: 0 }, waypoints: [], design: "default", colors: testCarColors(1) },
    ]);
    assert.strictEqual(sanitizeTestCarSetup({ map: "crossroads", cars: [] }, "bad name"), undefined);
    assert.strictEqual(sanitizeTestCarSetup({ map: "../x", cars: [] }, "ok"), undefined);
    assert.deepStrictEqual(sanitizeTestCarSetup({ name: "other", map: "crossroads", cars: [route()] }, "Rush_hour"),
      { name: "Rush_hour", map: "crossroads", cars: [route()] });
  });

  it("saves, lists and loads setups through the dev route", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "test-car-setups-"));
    const app = express().use(testCarSetupsRouter(dir));
    const server = app.listen(0);
    try {
      const port = (server.address() as { port: number }).port;
      const url = `http://localhost:${port}`;
      const put = await fetch(`${url}/jam`, {
        method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ map: "crossroads", cars: [route()] }),
      });
      assert.strictEqual(put.status, 200);
      assert.deepStrictEqual(await (await fetch(url)).json(), ["jam"]);
      assert.deepStrictEqual(await (await fetch(`${url}/jam`)).json(), { name: "jam", map: "crossroads", cars: [route()] });
      const bad = await fetch(`${url}/jam2`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: "{}" });
      assert.strictEqual(bad.status, 400);
      assert.match(await fs.readFile(path.join(dir, "index.ts"), "utf8"), /TEST_CAR_SETUP_FILES/);
    } finally {
      await new Promise(resolve => server.close(resolve));
      await fs.rm(dir, { recursive: true, force: true });
    }
  });
});
