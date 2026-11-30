import assert from "assert";
import type { ColyseusTestServer } from "@colyseus/testing";

import type appConfig from "../src/server/app.config.js";
import { testServer } from "./server.js";
import type { GameSelectionRoomState } from "../src/server/rooms/schema/MiniGameRoomState.js";
import { MAX_PLAYERS_PER_ROOM, TICK_RATE } from "../src/shared/constants.js";
import { localPlayerId } from "../src/shared/local-players.js";
import { CAR_LENGTH, CAR_MAX_SPEED, CAR_WIDTH, DIRT_SPEED_FACTOR } from "../src/shared/games/cars/constants.js";
import { isOnRoad, ROAD_WIDTH } from "../src/shared/games/car-arena-race/arena.js";
import { rollSpawnPoses, SPAWN_RADIUS } from "../src/shared/games/car-arena-race/spawn.js";
import { arenaMap, ARENA_MAPS, DEFAULT_ARENA_MAP } from "../src/shared/games/car-arena-race/maps.js";
import {
  CIRCLE_RADIUS, createCircleState, DEFAULT_GOAL_GROUND, goalGroundShare, isGoalGround, isInCircle, MIN_DRIVABLE_SHARE, rollCircle, stepCircles, type Point,
} from "../src/shared/games/car-arena-race/circles.js";
import { COUNTDOWN_TICKS, START_LIVES, WIN_FADE_TICKS, WIN_TEXT_TICKS } from "../src/shared/games/car-arena-race/round.js";
import type { CarArenaRaceSim } from "../src/server/games/car-arena-race/CarArenaRaceSim.js";
import type { Room } from "colyseus";
import { CpuDriver, cpuTarget, NavGrid, trimToCircle } from "../src/shared/games/car-arena-race/CpuDriver.js";
import { strategyValues, winChance, type StrategyCar } from "../src/shared/games/car-arena-race/CpuStrategy.js";
import { cpuLevelsFor, DEFAULT_CPU_MIX, sanitizeCpuMix } from "../src/shared/games/car-arena-race/cpu-mix.js";
import { sanitizeArenaSettings } from "../src/shared/games/car-arena-race/settings.js";
import { stepArena } from "../src/shared/games/car-arena-race/arena.js";
import { setBuildingBodies } from "../src/shared/games/car-arena-race/building.js";
import { createCarPhysics, placeCar } from "../src/shared/games/cars/world.js";
import { PHYSICS_STEP_MS, PHYSICS_SUBSTEPS } from "../src/shared/games/cars/constants.js";

/** The spawn point of the map the rooms play (the default one). */
const spawn = arenaMap(undefined).spawn;

/** The room's running car-arena-race simulation. */
const simOf = (room: Room) => (room as unknown as { activeGame: CarArenaRaceSim }).activeGame;

const GAME = "car-arena-race";

/** A seeded 0..1 random source (mulberry32), so a failing roll can be replayed. */
const seededRandom = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

describe("car-arena-race", () => {
  describe("arena", () => {
    it("has a crossroads map: a crossing at the origin, dirt elsewhere", () => {
      assert.strictEqual(arenaMap(undefined).name, DEFAULT_ARENA_MAP);
      const map = arenaMap("crossroads");
      assert.deepStrictEqual(map.spawn, { x: 0, y: 0 });
      const half = ROAD_WIDTH / 2;
      assert.ok(isOnRoad(map, 0, 0), "the crossing");
      assert.ok(isOnRoad(map, 1900, half - 1) && isOnRoad(map, -1900, 0), "the east–west road, past the screen");
      assert.ok(isOnRoad(map, half - 1, 1900) && isOnRoad(map, 0, -1900), "the north–south road, past the screen");
      assert.ok(!isOnRoad(map, half + 1, half + 1) && !isOnRoad(map, -270, 180), "dirt between the arms");
    });

    it("knows every map in maps/, and falls back to the default for unknown names", () => {
      assert.ok(Object.hasOwn(ARENA_MAPS, DEFAULT_ARENA_MAP));
      assert.strictEqual(arenaMap("no-such-map").name, DEFAULT_ARENA_MAP);
    });
  });

  describe("spawns", () => {
    it("puts a pose per seat on the circle, at rest, facing any way, never overlapping", () => {
      const minDistance = Math.hypot(CAR_LENGTH, CAR_WIDTH);
      for (let seed = 1; seed <= 200; seed++) {
        const poses = rollSpawnPoses(seededRandom(seed));
        assert.strictEqual(poses.length, MAX_PLAYERS_PER_ROOM);
        for (const pose of poses) {
          assert.ok(Math.abs(Math.hypot(pose.x, pose.y) - SPAWN_RADIUS) < 1e-9, "on the circle");
          assert.deepStrictEqual([pose.vx, pose.vy, pose.av], [0, 0, 0], "at rest");
          assert.ok(pose.angle >= -Math.PI && pose.angle < Math.PI);
        }
        for (let i = 0; i < poses.length; i++) {
          for (let j = i + 1; j < poses.length; j++) {
            const d = Math.hypot(poses[i].x - poses[j].x, poses[i].y - poses[j].y);
            assert.ok(d > minDistance, `seed ${seed}: seats ${i} and ${j} only ${d.toFixed(1)} apart`);
          }
        }
      }
    });

    it("rolls different spots and headings each time", () => {
      const a = rollSpawnPoses(seededRandom(1));
      const b = rollSpawnPoses(seededRandom(2));
      assert.notDeepStrictEqual(a, b);
    });

    it("puts the circle around the map's spawn point", () => {
      const center = { x: 300, y: -200 };
      for (const pose of rollSpawnPoses(seededRandom(7), center)) {
        assert.ok(Math.abs(Math.hypot(pose.x - center.x, pose.y - center.y) - SPAWN_RADIUS) < 1e-9);
      }
    });
  });

  describe("circles", () => {
    const map = arenaMap(undefined);
    const far = { x: 10_000, y: 10_000 };

    it("rolls green circles on the screen, at least half on drivable ground, on every map", () => {
      for (const each of Object.values(ARENA_MAPS)) {
        const random = seededRandom(3);
        for (let i = 0; i < 30; i++) {
          const circle = rollCircle(each, random);
          if (circle.x === each.spawn.x && circle.y === each.spawn.y) continue; // (a map with no spot at all)
          assert.ok(Math.abs(circle.x) <= 960 - CIRCLE_RADIUS && Math.abs(circle.y) <= 540 - CIRCLE_RADIUS, `${each.name}: on screen`);
          assert.ok(goalGroundShare(each, circle.x, circle.y) >= MIN_DRIVABLE_SHARE, `${each.name}: drivable`);
        }
      }
    });

    it("counts only the goal ground the settings pick: building (over road too), road, or dirt", () => {
      const building = { x: 0, y: 0, width: 100, height: 100, angle: 0 };
      const withBuilding = { ...map, buildings: [building] };
      const roadOnly = DEFAULT_GOAL_GROUND;
      const all = { road: true, building: true, dirt: true };
      // The default map's crossroads run through the origin: under the building is road
      assert.ok(isOnRoad(map, 0, 0));
      assert.ok(!isGoalGround(withBuilding, 0, 0, roadOnly), "building over road: not road");
      assert.ok(isGoalGround(withBuilding, 0, 0, { road: false, building: true, dirt: false }));
      assert.ok(isGoalGround(map, 0, 0, roadOnly));
      assert.ok(!isOnRoad(map, 500, 400));
      assert.ok(!isGoalGround(map, 500, 400, roadOnly));
      assert.ok(isGoalGround(map, 500, 400, { road: false, building: false, dirt: true }));
      assert.ok(!isGoalGround(map, 0, 0, { road: false, building: false, dirt: true }));
      // Dirt only: every circle rolled lies at least half on dirt
      const dirtOnly = { road: false, building: false, dirt: true };
      const random = seededRandom(5);
      for (let i = 0; i < 20; i++) {
        const circle = rollCircle(map, random, undefined, dirtOnly);
        assert.ok(goalGroundShare(map, circle.x, circle.y, dirtOnly) >= MIN_DRIVABLE_SHARE);
      }
      assert.strictEqual(goalGroundShare(withBuilding, 300, 300, all), 1);
    });

    /** The circles' state with a green circle at `green`, for cars at the given spots. */
    const setup = (green: Point) => {
      const state = createCircleState();
      state.green = green;
      return state;
    };

    it("turns the reached green circle orange, a new green one elsewhere, everyone else in danger", () => {
      const green = { x: 0, y: 0 };
      const state = setup(green);
      const cars = new Map([["a", { x: 0, y: 0 }], ["b", far], ["c", far]]);
      const hits = stepCircles(state, map, cars, seededRandom(1));
      assert.deepStrictEqual([...hits], []);
      assert.deepStrictEqual(state.orange, green);
      assert.deepStrictEqual([...state.danger].sort(), ["b", "c"]);
      assert.ok(state.green && !isInCircle(green, state.green.x, state.green.y), "a new green circle elsewhere");
    });

    it("takes a life from the last car in danger, and the orange circle goes", () => {
      const state = setup({ x: 0, y: 0 });
      const cars = new Map([["a", { x: 0, y: 0 }], ["b", far], ["c", far]]);
      stepCircles(state, map, cars, seededRandom(1));
      cars.set("a", far);
      cars.set("b", { x: 10, y: 0 });
      const hits = stepCircles(state, map, cars, seededRandom(1));
      assert.deepStrictEqual([...hits], ["c"]);
      assert.strictEqual(state.orange, undefined);
      assert.strictEqual(state.danger.size, 0);
    });

    it("takes a life from everyone in danger when the green circle is reached first", () => {
      const state = setup({ x: 0, y: 0 });
      const cars = new Map([["a", { x: 0, y: 0 }], ["b", far], ["c", far], ["d", far]]);
      stepCircles(state, map, cars, seededRandom(1));
      const green = state.green;
      cars.set("a", far);
      cars.set("b", { ...green });
      const hits = stepCircles(state, map, cars, seededRandom(1));
      assert.deepStrictEqual([...hits].sort(), ["b", "c", "d"], "everyone in danger, even the one who reached it");
      assert.deepStrictEqual(state.orange, green);
      assert.deepStrictEqual([...state.danger].sort(), ["a", "c", "d"]);
    });

    it("with two cars: the one left behind loses a life right away", () => {
      const state = setup({ x: 0, y: 0 });
      const cars = new Map([["a", { x: 0, y: 0 }], ["b", far]]);
      assert.deepStrictEqual([...stepCircles(state, map, cars, seededRandom(1))], ["b"]);
      assert.strictEqual(state.orange, undefined);
    });

    it("keeps cars that reach the green circle together out of danger", () => {
      const state = setup({ x: 0, y: 0 });
      const cars = new Map([["a", { x: 0, y: 0 }], ["b", { x: 20, y: 0 }], ["c", far], ["d", far]]);
      stepCircles(state, map, cars, seededRandom(1));
      assert.deepStrictEqual([...state.danger].sort(), ["c", "d"]);
    });
  });

  describe("CPU drivers", () => {
    it("drive to the green circle, around buildings and over dirt", () => {
      const map = arenaMap(undefined);
      const walled = { ...map, buildings: [{ x: 300, y: 0, width: 60, height: 600, angle: 0 }] };
      for (const target of [{ x: 600, y: 0 }, { x: -700, y: 300 }, { x: 0, y: -400 }]) {
        const physics = createCarPhysics();
        setBuildingBodies(physics, walled.buildings);
        const body = placeCar(physics, "cpu", { x: 0, y: 0, angle: Math.PI, vx: 0, vy: 0, av: 0 });
        const driver = new CpuDriver(new NavGrid(walled), seededRandom(1));
        const input = { dirX: 0, dirY: 0 };
        const inputs = new Map([["cpu", input]]);
        let reached = false;
        for (let tick = 0; tick < 20 * TICK_RATE && !reached; tick++) {
          driver.drive(body, { green: target, orange: undefined, danger: false }, input);
          stepArena(walled, physics, inputs, PHYSICS_SUBSTEPS, PHYSICS_STEP_MS);
          reached = isInCircle(target, body.position.x, body.position.y);
        }
        assert.ok(reached, `reached (${target.x}, ${target.y}); ended at (${body.position.x.toFixed(0)}, ${body.position.y.toFixed(0)})`);
      }
    });

    /** Drive a lone CPU from `start` at `target` for up to `seconds`; the tick it got there (or undefined) and its body. */
    const driveTo = (map: ReturnType<typeof arenaMap>, start: { x: number, y: number, angle: number }, target: Point, seconds: number) => {
      const physics = createCarPhysics();
      setBuildingBodies(physics, map.buildings ?? []);
      const body = placeCar(physics, "cpu", { ...start, vx: 0, vy: 0, av: 0 });
      const driver = new CpuDriver(new NavGrid(map), seededRandom(1));
      const input = { dirX: 0, dirY: 0 };
      const inputs = new Map([["cpu", input]]);
      for (let tick = 0; tick < seconds * TICK_RATE; tick++) {
        driver.drive(body, { green: target, orange: undefined, danger: false }, input);
        stepArena(map, physics, inputs, PHYSICS_SUBSTEPS, PHYSICS_STEP_MS);
        if (isInCircle(target, body.position.x, body.position.y)) return { tick, body };
      }
      return { tick: undefined, body };
    };

    it("turn round forward in the open instead of backing all the way", () => {
      const { tick, body } = driveTo(arenaMap("crossroads"), { x: 0, y: 0, angle: 0 }, { x: -700, y: 0 }, 20);
      assert.ok(tick !== undefined && tick < 5 * TICK_RATE, `reached in ${tick} ticks`);
      assert.ok(Math.cos(body.angle) < -0.5, "facing the target when it got there");
    });

    it("back out of a dead end too narrow to turn round in", () => {
      const map = {
        ...arenaMap("crossroads"),
        buildings: [
          { x: 0, y: -60, width: 500, height: 40, angle: 0 },
          { x: 0, y: 60, width: 500, height: 40, angle: 0 },
          { x: 270, y: 0, width: 40, height: 160, angle: 0 },
        ],
      };
      const { tick } = driveTo(map, { x: 200, y: 0, angle: 0 }, { x: -400, y: 0 }, 10);
      assert.ok(tick !== undefined, "got out and reached the target");
    });

    it("with no way to the target, plan to the nearest point it can reach", () => {
      const map = { ...arenaMap("crossroads"), buildings: [{ x: 0, y: 0, width: 60, height: 1400, angle: 0 }] };
      const grid = new NavGrid(map);
      const target = { x: 400, y: 0 };
      assert.strictEqual(grid.path({ x: -1000, y: 0 }, target), undefined);
      // The wall runs off the grid: the nearest reachable cell is just left of it
      const path = grid.smoothPath({ x: -400, y: 0 }, target);
      const end = path[path.length - 1];
      assert.ok(end.x < 0 && end.x > -100, `ends by the wall (${end.x.toFixed(0)}, ${end.y.toFixed(0)})`);
    });

    it("head for the orange circle while in danger, else the green one", () => {
      const green = { x: 1, y: 1 };
      const orange = { x: 2, y: 2 };
      assert.strictEqual(cpuTarget({ green, orange, danger: true }), orange);
      assert.strictEqual(cpuTarget({ green, orange, danger: false }), green);
      assert.strictEqual(cpuTarget({ green: undefined, orange: undefined, danger: false }), undefined);
    });

    it("plan paths around buildings", () => {
      const map = { ...arenaMap(undefined), buildings: [{ x: 0, y: 0, width: 100, height: 400, angle: 0 }] };
      const path = new NavGrid(map).path({ x: -200, y: 0 }, { x: 200, y: 0 });
      assert.ok(path && path.length > 2);
      assert.ok(path.every(p => !(Math.abs(p.x) <= 50 && Math.abs(p.y) <= 200)), "never through the building");
    });

    /** The share of a path's length on road. */
    const roadShare = (map: ReturnType<typeof arenaMap>, path: Point[]) => {
      let on = 0;
      let total = 0;
      for (let i = 1; i < path.length; i++) {
        const length = Math.hypot(path[i].x - path[i - 1].x, path[i].y - path[i - 1].y);
        const steps = Math.max(1, Math.ceil(length / 5));
        for (let s = 0; s < steps; s++) {
          const t = (s + 0.5) / steps;
          total += length / steps;
          if (isOnRoad(map, path[i - 1].x + (path[i].x - path[i - 1].x) * t, path[i - 1].y + (path[i].y - path[i - 1].y) * t)) on += length / steps;
        }
      }
      return on / total;
    };

    it("by time, take a longer way over the road over a shorter one across the dirt; by distance, the shorter", () => {
      // Crossroads: from the horizontal road to the vertical one, around the corner or straight across the dirt
      const map = arenaMap("crossroads");
      const grid = new NavGrid(map);
      const from = { x: -700, y: 0 };
      const to = { x: 0, y: -600 };
      const fastest = grid.smoothPath(from, to, { measure: "time" });
      const shortest = grid.smoothPath(from, to, { measure: "distance" });
      assert.ok(roadShare(map, fastest) > 0.9, `fastest on road ${roadShare(map, fastest).toFixed(2)}`);
      assert.ok(roadShare(map, shortest) < 0.5, `shortest on road ${roadShare(map, shortest).toFixed(2)}`);
    });

    it("end a path where it comes into the circle", () => {
      const path = trimToCircle([{ x: 0, y: 0 }, { x: 200, y: 0 }, { x: 200, y: 100 }], { x: 200, y: 0 }, 50);
      assert.deepStrictEqual(path, [{ x: 0, y: 0 }, { x: 150, y: 0 }]);
      const untouched = [{ x: 0, y: 0 }, { x: 100, y: 0 }];
      assert.deepStrictEqual(trimToCircle(untouched, { x: 0, y: 500 }, 50), untouched);
    });

    it("plan a path to a target right by a building, through the open cell nearest to it", () => {
      const map = { ...arenaMap(undefined), buildings: [{ x: 0, y: 0, width: 100, height: 100, angle: 0 }] };
      const target = { x: 55, y: 0 }; // inside the building's clearance
      const path = new NavGrid(map).path({ x: -300, y: 0 }, target);
      assert.ok(path && path.length > 2);
      assert.deepStrictEqual(path[path.length - 1], target);
      assert.ok(Math.hypot(path[path.length - 2].x - target.x, path[path.length - 2].y - target.y) <= 2 * 30 * Math.SQRT2);
    });
  });

  describe("CPU levels", () => {
    it("split CPUs by the mix's proportions, largest remainders first, easy first", () => {
      const counts = (levels: string[]) => ["easy", "medium", "hard"].map(level => levels.filter(l => l === level).length);
      assert.deepStrictEqual(counts(cpuLevelsFor(DEFAULT_CPU_MIX, 6)), [3, 2, 1]);
      assert.deepStrictEqual(counts(cpuLevelsFor(DEFAULT_CPU_MIX, 7)), [4, 2, 1]);
      assert.deepStrictEqual(counts(cpuLevelsFor(DEFAULT_CPU_MIX, 5)), [2, 2, 1]);
      assert.deepStrictEqual(counts(cpuLevelsFor(DEFAULT_CPU_MIX, 1)), [1, 0, 0]);
      assert.deepStrictEqual(counts(cpuLevelsFor({ easy: 0, medium: 0, hard: 2 }, 5)), [0, 0, 5]);
      assert.deepStrictEqual(counts(cpuLevelsFor({ easy: 1, medium: 1, hard: 1 }, 8)), [3, 3, 2]);
      assert.deepStrictEqual(cpuLevelsFor(DEFAULT_CPU_MIX, 3), ["easy", "easy", "medium"]);
      assert.deepStrictEqual(cpuLevelsFor(DEFAULT_CPU_MIX, 0), []);
    });

    it("sanitize the mix: whole numbers 0..8, a missing level is 0, all 0 or junk is invalid", () => {
      assert.deepStrictEqual(sanitizeCpuMix(undefined), DEFAULT_CPU_MIX);
      assert.deepStrictEqual(sanitizeCpuMix({ hard: 2 }), { easy: 0, medium: 0, hard: 2 });
      assert.deepStrictEqual(sanitizeCpuMix({ easy: 8, medium: 0, hard: 1 }), { easy: 8, medium: 0, hard: 1 });
      for (const bad of [{ easy: 0, medium: 0, hard: 0 }, {}, { easy: 9 }, { easy: -1 }, { easy: 1.5 }, { easy: "1" }, null, 3]) {
        assert.strictEqual(sanitizeCpuMix(bad), undefined, JSON.stringify(bad));
      }
      assert.deepStrictEqual(sanitizeArenaSettings({})?.cpuMix, DEFAULT_CPU_MIX);
      assert.deepStrictEqual(sanitizeArenaSettings({ cpuMix: { medium: 1 } })?.cpuMix, { easy: 0, medium: 1, hard: 0 });
      assert.strictEqual(sanitizeArenaSettings({ cpuMix: { easy: 0 } }), undefined);
    });

    it("win chances: equal cars share them, more lives and fewer rivals raise them", () => {
      assert.ok(Math.abs(winChance(3, [3, 3, 3]) - 0.25) < 1e-9);
      assert.ok(Math.abs(winChance(2, [2]) - 0.5) < 1e-9);
      assert.strictEqual(winChance(0, [1]), 0);
      assert.strictEqual(winChance(1, [0, 0]), 1);
      assert.ok(winChance(3, [2, 2]) > winChance(2, [2, 2]));
      assert.ok(winChance(2, [2, 2]) > winChance(2, [2, 2, 2]));
    });

    const car = (id: string, lives: number, danger: boolean, toOrange: number, toGreen: number): StrategyCar =>
      ({ id, lives, danger, toOrange, toGreen });

    it("hard: skip the orange circle when it would be the last there anyway and the green one hits others", () => {
      const values = strategyValues("me", [
        car("me", 2, true, 6, 2.5), car("a", 2, true, 1.5, 8), car("b", 2, true, 4, 8), car("c", 2, true, 4.5, 8),
        car("leader", 2, false, 0, 5),
      ]);
      assert.ok(values.green > values.orange, JSON.stringify(values));
    });

    it("hard: with all its lives, skip it to knock out three cars on their last life", () => {
      const values = strategyValues("me", [
        car("me", 3, true, 2, 1.5), car("a", 1, true, 4, 9), car("b", 1, true, 4.5, 9), car("c", 1, true, 5, 9),
        car("leader", 2, false, 0, 6),
      ]);
      assert.ok(values.green > values.orange, JSON.stringify(values));
    });

    it("hard: go for the orange circle when it gets there first, or when skipping would cost its last life", () => {
      const early = strategyValues("me", [
        car("me", 2, true, 1, 3), car("a", 2, true, 3, 8), car("b", 2, true, 4, 8), car("leader", 2, false, 0, 6),
      ]);
      assert.ok(early.orange > early.green, JSON.stringify(early));
      const lastLife = strategyValues("me", [
        car("me", 1, true, 6, 1), car("a", 1, true, 3, 8), car("b", 1, true, 4, 8), car("leader", 2, false, 0, 6),
      ]);
      assert.ok(lastLife.orange > lastLife.green, JSON.stringify(lastLife));
    });
  });

  describe("room", () => {
    let colyseus: ColyseusTestServer<typeof appConfig>;

    before(async () => colyseus = await testServer());

    beforeEach(async () => {
      await colyseus.cleanup();
    });

    /**
     * A `my_room` with two players (the second one with two local players), car-arena-race started;
     * without CPUs unless `cpus`. Every player picks the default car, unless not `pick`.
     */
    const startGame = async (cpus = false, pick = true) => {
      const room = await colyseus.createRoom<GameSelectionRoomState>("my_room", {});
      const client1 = await colyseus.connectTo(room, { name: "Tester" });
      const client2 = await colyseus.connectTo(room, { name: "Tester2", localPlayers: [1, 2] });
      client1.send("selectGame", GAME);
      await room.waitForNextMessage();
      client1.send("setGameSettings", { game: GAME, settings: { cpus } });
      await room.waitForNextMessage();
      client1.send("setReady", true);
      client2.send("setReady", { slot: 1, ready: true });
      client2.send("setReady", { slot: 2, ready: true });
      for (let i = 0; i < 3; i++) await room.waitForNextMessage();
      assert.strictEqual(room.state.phase, "playing");
      if (pick) {
        client1.send("pickCar", { slot: 0, car: "default" });
        client2.send("pickCar", { slot: 1, car: "default" });
        client2.send("pickCar", { slot: 2, car: "default" });
        for (let i = 0; i < 3; i++) await room.waitForNextMessage();
        assert.strictEqual(room.state.carPicking, false, "everyone picked");
      }
      return { room, client1, client2 };
    };

    it("waits at the start until every player has picked a car (no lone trailers), CPUs driving the default", async () => {
      const { room, client1, client2 } = await startGame(true, false);
      const id1 = client1.sessionId;
      const id2 = localPlayerId(client2.sessionId, 1);
      const id3 = localPlayerId(client2.sessionId, 2);
      assert.strictEqual(room.state.carPicking, true);
      for (const [id, car] of room.state.cars) assert.strictEqual(car.picked, id.startsWith("cpu:"), id);

      client1.send("pickCar", { slot: 0, car: "trailer" }); // a lone trailer isn't offered: ignored
      client2.send("pickCar", { slot: 1, car: "truck" });
      await room.waitForNextMessage();
      await room.waitForNextMessage();
      assert.strictEqual(room.state.cars.get(id1).picked, false);
      assert.strictEqual(room.state.cars.get(id2).model, "truck");
      for (let i = 0; i < 5; i++) await room.waitForNextSimulationTick();
      assert.strictEqual(room.state.carRoundTick, 0, "the round waits");

      client1.send("pickCar", { slot: 0, car: "sedan" });
      client2.send("pickCar", { slot: 2, car: "default" });
      await room.waitForNextMessage();
      await room.waitForNextMessage();
      assert.strictEqual(room.state.carPicking, false);
      assert.strictEqual(room.state.cars.get(id1).model, "sedan");
      assert.strictEqual(room.state.cars.get(id3).model, "default");
      await room.waitForNextSimulationTick();
      assert.ok(room.state.carRoundTick > 0, "the countdown runs");
      client1.send("pickCar", { slot: 0, car: "truck" }); // too late: ignored
      await room.waitForNextMessage();
      assert.strictEqual(room.state.cars.get(id1).model, "sedan");
    });

    it("shows the car a player browses to in the game, until it picks", async () => {
      const { room, client1 } = await startGame(false, false);
      const car = room.state.cars.get(client1.sessionId);
      client1.send("pickCar", { slot: 0, car: "truck", done: false });
      await room.waitForNextMessage();
      assert.strictEqual(car.model, "truck");
      assert.strictEqual(car.picked, false, "only browsing");
      client1.send("pickCar", { slot: 0, car: "sedan", done: false });
      client1.send("pickCar", { slot: 0, car: "sedan" });
      await room.waitForNextMessage();
      await room.waitForNextMessage();
      assert.deepStrictEqual([car.model, car.picked], ["sedan", true]);
      client1.send("pickCar", { slot: 0, car: "truck", done: false }); // picked: no more changes
      await room.waitForNextMessage();
      assert.strictEqual(car.model, "sedan");
    });

    it("ends the pick when the last player who hadn't picked leaves", async () => {
      const { room, client1, client2 } = await startGame(false, false);
      client2.send("pickCar", { slot: 1, car: "default" });
      client2.send("pickCar", { slot: 2, car: "default" });
      await room.waitForNextMessage();
      await room.waitForNextMessage();
      assert.strictEqual(room.state.carPicking, true);
      simOf(room).removePlayer(client1.sessionId);
      assert.strictEqual(room.state.carPicking, false);
    });

    it("starts every player's car on the spawn circle, each in its own seat", async () => {
      const { room, client1, client2 } = await startGame();
      const ids = [client1.sessionId, localPlayerId(client2.sessionId, 1), localPlayerId(client2.sessionId, 2)];
      const cars = ids.map(id => room.state.cars.get(id));
      assert.ok(cars.every(car => car), "one car per player");
      assert.strictEqual(new Set(cars.map(car => car.seat)).size, 3, "distinct seats");
      for (const car of cars) {
        assert.ok(Math.abs(Math.hypot(car.x - spawn.x, car.y - spawn.y) - SPAWN_RADIUS) < 1e-3, `on the circle (${car.x}, ${car.y})`);
      }
    });

    it("drives each local player's car from its slot of the connection's input", async () => {
      const { room, client2 } = await startGame();
      const car1 = room.state.cars.get(localPlayerId(client2.sessionId, 1));
      const car2 = room.state.cars.get(localPlayerId(client2.sessionId, 2));
      const start2 = { x: car2.x, y: car2.y };
      simOf(room).setRoundTick(COUNTDOWN_TICKS);

      // Slot 1 drives away from the circle's center (clear of the other cars), until it's up to speed
      const input = client2.input();
      const outward = Math.atan2(car1.y, car1.x);
      input.data.x1 = Math.cos(outward);
      input.data.y1 = Math.sin(outward);
      const target = CAR_MAX_SPEED * DIRT_SPEED_FACTOR * 0.5;
      for (let i = 0; i < 10 * TICK_RATE && Math.hypot(car1.vx, car1.vy) <= target; i++) {
        input.send();
        await room.waitForNextSimulationTick();
      }
      const speed1 = Math.hypot(car1.vx, car1.vy);
      assert.ok(speed1 > target, `slot 1 drives (${speed1.toFixed(2)})`);
      assert.ok(Math.abs(car1.inX - input.data.x1) < 1e-3, "the applied input is replicated");
      assert.ok(Math.hypot(car2.x - start2.x, car2.y - start2.y) < 1, "slot 2 (no input) stays put");
    });

    it("holds every car still through the countdown, then the first green circle appears", async () => {
      const { room, client1 } = await startGame();
      const car = room.state.cars.get(client1.sessionId);
      const start = { x: car.x, y: car.y };
      const input = client1.input();
      input.data.x = 1;
      for (let i = 0; i < 10; i++) {
        input.send();
        await room.waitForNextSimulationTick();
      }
      assert.ok(room.state.carRoundTick < COUNTDOWN_TICKS);
      assert.ok(Math.hypot(car.x - start.x, car.y - start.y) < 1e-3, "no driving in the countdown");
      assert.strictEqual(room.state.greenShown, false, "no circle yet");

      simOf(room).setRoundTick(COUNTDOWN_TICKS);
      await room.waitForNextSimulationTick();
      assert.strictEqual(room.state.greenShown, true, "the match has started");
      for (let i = 0; i < 10; i++) {
        input.send();
        await room.waitForNextSimulationTick();
      }
      assert.ok(Math.hypot(car.vx, car.vy) > 0.1, "drives once the match is on");
    });

    it("explodes a car on its last life; the last car left wins, then a new round starts", async () => {
      const { room, client1, client2 } = await startGame();
      const sim = simOf(room);
      const ids = [client1.sessionId, localPlayerId(client2.sessionId, 1), localPlayerId(client2.sessionId, 2)];
      const car0 = room.state.cars.get(ids[0]);
      assert.strictEqual(car0.lives, START_LIVES);
      sim.loseLife(ids[0]);
      assert.strictEqual(car0.lives, START_LIVES - 1);
      assert.strictEqual(car0.eliminated, false);

      for (const id of ids.slice(0, 2)) {
        for (let i = 0; i < START_LIVES; i++) sim.loseLife(id);
      }
      assert.strictEqual(car0.eliminated, true, "exploded");
      await room.waitForNextSimulationTick();
      assert.strictEqual(room.state.carWinner, ids[2]);
      assert.strictEqual(room.state.carWinnerName, "Tester2 3");
      assert.strictEqual(room.state.greenShown, false, "no circles once won");

      sim.setRoundTick(room.state.carWinTick + WIN_TEXT_TICKS + WIN_FADE_TICKS);
      await room.waitForNextSimulationTick();
      assert.strictEqual(room.state.carRound, 1);
      assert.strictEqual(room.state.carWinner, "");
      assert.ok(room.state.carRoundTick < COUNTDOWN_TICKS, "the countdown again");
      for (const id of ids) {
        const car = room.state.cars.get(id);
        assert.strictEqual(car.eliminated, false);
        assert.strictEqual(car.lives, START_LIVES);
        assert.ok(Math.abs(Math.hypot(car.x - spawn.x, car.y - spawn.y) - SPAWN_RADIUS) < 1e-3, "back on the spawn circle");
      }
    });

    it("fills every free seat with a CPU by default, none when it's off", async () => {
      const { room } = await startGame(true);
      assert.strictEqual(room.state.cars.size, MAX_PLAYERS_PER_ROOM);
      const cpuIds = [...room.state.cars.keys()].filter(id => id.startsWith("cpu:"));
      assert.strictEqual(cpuIds.length, MAX_PLAYERS_PER_ROOM - 3);
      assert.strictEqual(new Set([...room.state.cars.values()].map(car => car.seat)).size, MAX_PLAYERS_PER_ROOM, "distinct seats");
      assert.ok(cpuIds.every(id => !room.state.players.has(id)), "CPUs aren't players");

      await colyseus.cleanup();
      const { room: plain } = await startGame(false);
      assert.strictEqual(plain.state.cars.size, 3);
    });

    it("gives the CPUs their levels from the settings' mix", async () => {
      const { room, client1 } = await startGame(true);
      const sim = simOf(room);
      const levels = [...room.state.cars.keys()].filter(id => id.startsWith("cpu:")).map(id => sim.cpuLevel(id)).sort();
      // 5 CPUs at 3:2:1
      assert.deepStrictEqual(levels, ["easy", "easy", "hard", "medium", "medium"]);
      assert.strictEqual(sim.cpuLevel(client1.sessionId), undefined, "players have no level");
    });

    it("lets a player joining a full game take a CPU's seat", async () => {
      const { room } = await startGame(true);
      simOf(room).addPlayer("newcomer");
      assert.strictEqual(room.state.cars.size, MAX_PLAYERS_PER_ROOM);
      assert.ok(room.state.cars.has("newcomer"));
    });

    it("lets the creator pick a known map in the settings, and ignores unknown ones", async () => {
      const room = await colyseus.createRoom<GameSelectionRoomState>("my_room", {});
      const client = await colyseus.connectTo(room, { name: "Tester" });
      client.send("setGameSettings", { game: GAME, settings: { map: DEFAULT_ARENA_MAP } });
      await room.waitForNextMessage();
      const defaults = { map: DEFAULT_ARENA_MAP, cpus: true, goalGround: DEFAULT_GOAL_GROUND, cpuMix: DEFAULT_CPU_MIX };
      assert.deepStrictEqual(JSON.parse(room.state.gameSettings.get(GAME)), defaults);
      client.send("setGameSettings", { game: GAME, settings: { map: "no-such-map" } });
      await room.waitForNextMessage();
      assert.deepStrictEqual(JSON.parse(room.state.gameSettings.get(GAME)), defaults, "unchanged");
      client.send("setGameSettings", { game: GAME, settings: { map: DEFAULT_ARENA_MAP, cpus: false } });
      await room.waitForNextMessage();
      assert.deepStrictEqual(JSON.parse(room.state.gameSettings.get(GAME)), { ...defaults, cpus: false });
    });

    it("takes the goal ground in the settings: missing fields default, all off or non-booleans are ignored", async () => {
      const room = await colyseus.createRoom<GameSelectionRoomState>("my_room", {});
      const client = await colyseus.connectTo(room, { name: "Tester" });
      const ground = () => JSON.parse(room.state.gameSettings.get(GAME)).goalGround;
      client.send("setGameSettings", { game: GAME, settings: { goalGround: { dirt: true } } });
      await room.waitForNextMessage();
      assert.deepStrictEqual(ground(), { road: true, building: false, dirt: true });
      client.send("setGameSettings", { game: GAME, settings: { goalGround: { road: false, building: false, dirt: false } } });
      await room.waitForNextMessage();
      assert.deepStrictEqual(ground(), { road: true, building: false, dirt: true }, "all off: unchanged");
      client.send("setGameSettings", { game: GAME, settings: { goalGround: { road: "yes" } } });
      await room.waitForNextMessage();
      assert.deepStrictEqual(ground(), { road: true, building: false, dirt: true }, "not a boolean: unchanged");
      client.send("setGameSettings", { game: GAME, settings: { goalGround: { road: false, building: true } } });
      await room.waitForNextMessage();
      assert.deepStrictEqual(ground(), { road: false, building: true, dirt: false });
    });

    it("clears the cars when the game ends", async () => {
      const { room, client1, client2 } = await startGame();
      client1.send("escape");
      client2.send("escape", { slot: 1 });
      client2.send("escape", { slot: 2 });
      for (let i = 0; i < 3; i++) await room.waitForNextMessage();
      assert.strictEqual(room.state.phase, "selection");
      assert.strictEqual(room.state.cars.size, 0);
    });
  });
});
