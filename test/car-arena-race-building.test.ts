import assert from "assert";

import { buildingHandleAt, resizeFromCorner, rotateHandle, rotateTowards } from "../src/client/devtools/car-arena-race-editor/buildingDrag.js";
import { stepArena } from "../src/shared/games/car-arena-race/arena.js";
import {
  buildingCorners, buildingToWorld, isInBuilding, MIN_BUILDING_SIZE, setBuildingBodies, type MapBuilding,
} from "../src/shared/games/car-arena-race/building.js";
import { sanitizeArenaMap, type ArenaMap } from "../src/shared/games/car-arena-race/map.js";
import { PHYSICS_STEP_MS } from "../src/shared/games/cars/constants.js";
import { createCarPhysics, destroyCarPhysics, placeCar } from "../src/shared/games/cars/world.js";

const close = (a: number, b: number, what: string, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${what}: ${a} vs ${b}`);

const building = (angle = 0): MapBuilding => ({ x: 100, y: 50, width: 200, height: 100, angle });

describe("car-arena-race buildings", () => {
  it("are sanitized: clamped, bad ones dropped, missing = none", () => {
    const map = sanitizeArenaMap({
      name: "b", spawn: { x: 0, y: 0 }, pieces: [],
      buildings: [{ x: 1e9, y: 0, width: 1, height: 50, angle: 7 }, { x: "a", y: 0, width: 50, height: 50, angle: 0 }],
    });
    assert.strictEqual(map.buildings.length, 1);
    assert.strictEqual(map.buildings[0].x, 10_000);
    assert.strictEqual(map.buildings[0].width, MIN_BUILDING_SIZE);
    close(map.buildings[0].angle, 7 - 2 * Math.PI, "angle wrapped");
    assert.deepStrictEqual(sanitizeArenaMap({ name: "old", spawn: { x: 0, y: 0 }, pieces: [] }).buildings, []);
  });

  it("knows its corners and inside, turned too", () => {
    const turned = building(Math.PI / 2);
    // Turned a quarter clockwise: its width runs north-south
    assert.ok(isInBuilding(turned, 100, 140));
    assert.ok(!isInBuilding(turned, 190, 50));
    const [topLeft] = buildingCorners(turned);
    close(topLeft.x, 150, "x");
    close(topLeft.y, -50, "y");
  });

  it("resizes from a corner with the opposite one fixed", () => {
    for (const angle of [0, 0.7, -2]) {
      const before = building(angle);
      const fixed = buildingCorners(before)[0];
      // Out past the bottom right corner (in its own frame)
      const to = buildingToWorld(before, 150, 80);
      const after = resizeFromCorner(before, 2, to.x, to.y);
      close(after.width, 250, `width at ${angle}`);
      close(after.height, 130, `height at ${angle}`);
      const stays = buildingCorners(after)[0];
      close(stays.x, fixed.x, `fixed x at ${angle}`);
      close(stays.y, fixed.y, `fixed y at ${angle}`);
      assert.strictEqual(after.angle, angle);
    }
    // Dragged past the opposite corner: the least size, not flipped
    const squashed = resizeFromCorner(building(), 2, -500, -500);
    assert.strictEqual(squashed.width, MIN_BUILDING_SIZE);
    assert.strictEqual(squashed.height, MIN_BUILDING_SIZE);
  });

  it("drags exactly the dragged corner to the pointer", () => {
    const after = resizeFromCorner(building(0.4), 1, 260, -40);
    const moved = buildingCorners(after)[1];
    close(moved.x, 260, "x");
    close(moved.y, -40, "y");
  });

  it("turns by its handle", () => {
    const b = building();
    const handle = rotateHandle(b);
    assert.strictEqual(buildingHandleAt(b, handle.x, handle.y), "rotate");
    assert.strictEqual(buildingHandleAt(b, 200, 100), 2);
    // Pointer east of the center: the top turns to face east, a quarter clockwise
    close(rotateTowards(b, 400, 50, false).angle, Math.PI / 2, "angle");
    close(rotateTowards(b, 400, 60, true).angle, Math.PI / 2, "snapped");
  });

  it("blocks cars and doesn't move", () => {
    const map: ArenaMap = { name: "wall", spawn: { x: 0, y: 0 }, pieces: [], buildings: [{ x: 200, y: 0, width: 40, height: 400, angle: 0 }] };
    const physics = createCarPhysics();
    setBuildingBodies(physics, map.buildings);
    const car = placeCar(physics, "a", { x: 0, y: 0, angle: 0, vx: 0, vy: 0, av: 0 });
    const inputs = new Map([["a", { dirX: 1, dirY: 0 }]]);
    for (let i = 0; i < 600; i++) stepArena(map, physics, inputs, 1, PHYSICS_STEP_MS);
    // Driving east into it the whole time: stopped at its west face (180), never through it
    assert.ok(car.position.x < 180, `car at ${car.position.x}`);
    const wall = physics.engine.world.bodies.find(body => body.label === "building");
    close(wall.position.x, 200, "wall stays");
    // Replacing the buildings removes the old bodies
    setBuildingBodies(physics, []);
    assert.ok(!physics.engine.world.bodies.some(body => body.label === "building"));
    destroyCarPhysics(physics);
  });
});
