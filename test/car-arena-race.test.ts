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
    it("plays the crossroads map by default: a crossing at the origin, dirt elsewhere", () => {
      const map = arenaMap(undefined);
      assert.strictEqual(map.name, DEFAULT_ARENA_MAP);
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

  describe("room", () => {
    let colyseus: ColyseusTestServer<typeof appConfig>;

    before(async () => colyseus = await testServer());

    beforeEach(async () => {
      await colyseus.cleanup();
    });

    /** A `my_room` with two players (the second one with two local players), car-arena-race started. */
    const startGame = async () => {
      const room = await colyseus.createRoom<GameSelectionRoomState>("my_room", {});
      const client1 = await colyseus.connectTo(room, { name: "Tester" });
      const client2 = await colyseus.connectTo(room, { name: "Tester2", localPlayers: [1, 2] });
      client1.send("selectGame", GAME);
      await room.waitForNextMessage();
      client1.send("setReady", true);
      client2.send("setReady", { slot: 1, ready: true });
      client2.send("setReady", { slot: 2, ready: true });
      for (let i = 0; i < 3; i++) await room.waitForNextMessage();
      assert.strictEqual(room.state.phase, "playing");
      return { room, client1, client2 };
    };

    it("starts every player's car on the spawn circle, each in its own seat", async () => {
      const { room, client1, client2 } = await startGame();
      const ids = [client1.sessionId, localPlayerId(client2.sessionId, 1), localPlayerId(client2.sessionId, 2)];
      const cars = ids.map(id => room.state.cars.get(id));
      assert.ok(cars.every(car => car), "one car per player");
      assert.strictEqual(new Set(cars.map(car => car.seat)).size, 3, "distinct seats");
      for (const car of cars) {
        assert.ok(Math.abs(Math.hypot(car.x, car.y) - SPAWN_RADIUS) < 1e-3, `on the circle (${car.x}, ${car.y})`);
      }
    });

    it("drives each local player's car from its slot of the connection's input", async () => {
      const { room, client2 } = await startGame();
      const car1 = room.state.cars.get(localPlayerId(client2.sessionId, 1));
      const car2 = room.state.cars.get(localPlayerId(client2.sessionId, 2));
      const start2 = { x: car2.x, y: car2.y };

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

    it("lets the creator pick a known map in the settings, and ignores unknown ones", async () => {
      const room = await colyseus.createRoom<GameSelectionRoomState>("my_room", {});
      const client = await colyseus.connectTo(room, { name: "Tester" });
      client.send("setGameSettings", { game: GAME, settings: { map: DEFAULT_ARENA_MAP } });
      await room.waitForNextMessage();
      assert.deepStrictEqual(JSON.parse(room.state.gameSettings.get(GAME)), { map: DEFAULT_ARENA_MAP });
      client.send("setGameSettings", { game: GAME, settings: { map: "no-such-map" } });
      await room.waitForNextMessage();
      assert.deepStrictEqual(JSON.parse(room.state.gameSettings.get(GAME)), { map: DEFAULT_ARENA_MAP }, "unchanged");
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
