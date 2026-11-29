import assert from "assert";
import type { ColyseusTestServer } from "@colyseus/testing";
import type { Room } from "colyseus";

import type appConfig from "../src/server/app.config.js";
import { testServer } from "./server.js";
import type { GameSelectionRoomState } from "../src/server/rooms/schema/MiniGameRoomState.js";
import type { PillStreetSim } from "../src/server/games/pill-street/PillStreetSim.js";
import { MIN_PILLS } from "../src/server/games/pill-street/PillStreetSim.js";
import { TICK_RATE } from "../src/shared/constants.js";
import { localPlayerId } from "../src/shared/local-players.js";
import {
  BACK_WALL_Y, DEPTH_SCALE, FIELD_DEPTH, FIELD_WIDTH, PHYSICS_STEP_MS, PHYSICS_SUBSTEPS, PILL_RADIUS, SCREEN_HEIGHT,
  SCREEN_WIDTH, WALK_SPEED,
} from "../src/shared/games/pill-street/constants.js";
import { depthOrder, groundAt, toScreen } from "../src/shared/games/pill-street/projection.js";
import {
  createPillWorld, pillSpeed, placePill, PROPS, readPill, spawnPoint, stepPillWorld, type PillInput,
} from "../src/shared/games/pill-street/world.js";
import {
  BLINK, CharacterAnimator, IDLE, RUN, RUN_BLEND_SPEED, RUN_STRIDE, runWeight, sampleAnimation,
} from "../src/client/games/pill-street/keyframes.js";

const GAME = "pill-street";
const simOf = (room: Room) => (room as unknown as { activeGame: PillStreetSim }).activeGame;

/** Step a world `ticks` input ticks with one input for every pill. */
const run = (world: ReturnType<typeof createPillWorld>, inputs: Map<string, PillInput>, ticks: number) => {
  for (let i = 0; i < ticks; i++) stepPillWorld(world, inputs, PHYSICS_SUBSTEPS, PHYSICS_STEP_MS);
};

describe("pill-street", () => {
  describe("projection", () => {
    it("squashes the whole field's depth into the screen's height, keeping x", () => {
      assert.strictEqual(DEPTH_SCALE, 9 / 16);
      assert.deepStrictEqual(toScreen(0, 0), { x: 0, y: 0 });
      assert.deepStrictEqual(toScreen(FIELD_WIDTH, FIELD_DEPTH), { x: SCREEN_WIDTH, y: SCREEN_HEIGHT });
      assert.deepStrictEqual(toScreen(500, 960), { x: 500, y: 540 });
    });

    it("draws height straight up the screen, unscaled", () => {
      const ground = toScreen(700, 1000);
      const up = toScreen(700, 1000, 80);
      assert.strictEqual(up.x, ground.x);
      assert.strictEqual(ground.y - up.y, 80);
    });

    it("maps screen points back onto the ground", () => {
      for (const [x, y] of [[0, 0], [123, 456], [1920, 1920], [960, 333.5]]) {
        const s = toScreen(x, y);
        const g = groundAt(s.x, s.y);
        assert.ok(Math.abs(g.x - x) < 1e-9 && Math.abs(g.y - y) < 1e-9, `(${x}, ${y})`);
      }
    });

    it("draws further back first", () => {
      assert.ok(depthOrder(400) < depthOrder(401));
    });
  });

  describe("world", () => {
    it("walks at full speed in every direction on the ground, the same in depth as across", () => {
      for (const [x, y] of [[1, 0], [0, 1], [-1, 0], [0, -1], [Math.SQRT1_2, Math.SQRT1_2]]) {
        const world = createPillWorld([]);
        placePill(world, "a", { x: 960, y: 1100, vx: 0, vy: 0, facing: 0 });
        run(world, new Map([["a", { x, y }]]), 6);
        const speed = pillSpeed(world.pills.get("a"));
        assert.ok(Math.abs(speed - WALK_SPEED) < 1, `(${x}, ${y}): ${speed.toFixed(1)}`);
      }
    });

    it("gets up to speed and stops quickly (snappy), and never faster than full stick", () => {
      const world = createPillWorld([]);
      placePill(world, "a", { x: 960, y: 1100, vx: 0, vy: 0, facing: 0 });
      // A stick pushed past length 1 (stick + D-pad) is cut to 1
      const inputs = new Map([["a", { x: 1, y: 1 }]]);
      run(world, inputs, 3);
      assert.ok(pillSpeed(world.pills.get("a")) > WALK_SPEED * 0.95, "up to speed in 0.1 s");
      run(world, inputs, 10);
      assert.ok(pillSpeed(world.pills.get("a")) <= WALK_SPEED + 1e-6);
      inputs.set("a", { x: 0, y: 0 });
      run(world, inputs, 3);
      assert.ok(pillSpeed(world.pills.get("a")) < 1, "stopped in 0.1 s");
    });

    it("faces where it walks, and keeps facing that way when the stick is let go", () => {
      const world = createPillWorld([]);
      placePill(world, "a", spawnPoint(0));
      assert.ok(Math.abs(readPill(world, "a").facing - Math.PI / 2) < 1e-9, "starts facing the viewer");
      const inputs = new Map([["a", { x: -1, y: 0 }]]);
      run(world, inputs, 2);
      assert.ok(Math.abs(Math.abs(readPill(world, "a").facing) - Math.PI) < 1e-9, "faces left");
      inputs.set("a", { x: 0.05, y: 0.05 });
      run(world, inputs, 2);
      assert.ok(Math.abs(Math.abs(readPill(world, "a").facing) - Math.PI) < 1e-9, "a nudge doesn't turn it");
    });

    it("keeps pills on the street: out of the back wall's facade and inside the field", () => {
      const corners: [number, number][] = [[-1, -1], [1, -1], [-1, 1], [1, 1]];
      for (const [x, y] of corners) {
        const world = createPillWorld([]);
        placePill(world, "a", { x: 960, y: 1100, vx: 0, vy: 0, facing: 0 });
        run(world, new Map([["a", { x, y }]]), 10 * TICK_RATE);
        const p = world.pills.get("a").position;
        assert.ok(p.x >= PILL_RADIUS - 1 && p.x <= FIELD_WIDTH - PILL_RADIUS + 1, `x ${p.x}`);
        assert.ok(p.y >= BACK_WALL_Y + PILL_RADIUS - 1 && p.y <= FIELD_DEPTH - PILL_RADIUS + 1, `y ${p.y}`);
      }
    });

    it("blocks pills with the props' footprints", () => {
      const crate = PROPS[0];
      const world = createPillWorld();
      // Walk straight at the crate from the right
      placePill(world, "a", { x: crate.x + crate.width / 2 + 200, y: crate.y, vx: 0, vy: 0, facing: 0 });
      run(world, new Map([["a", { x: -1, y: 0 }]]), 3 * TICK_RATE);
      const p = world.pills.get("a").position;
      assert.ok(p.x >= crate.x + crate.width / 2 + PILL_RADIUS - 2, `stopped at the crate (${p.x.toFixed(1)})`);
    });

    it("starts every seat apart, on the street, clear of the props", () => {
      for (let seat = 0; seat < 8; seat++) {
        const a = spawnPoint(seat);
        assert.ok(a.y - PILL_RADIUS > BACK_WALL_Y && a.y + PILL_RADIUS < FIELD_DEPTH);
        for (const prop of PROPS) {
          const inside = Math.abs(a.x - prop.x) < prop.width / 2 + PILL_RADIUS && Math.abs(a.y - prop.y) < prop.depth / 2 + PILL_RADIUS;
          assert.ok(!inside, `seat ${seat} in a ${prop.kind}`);
        }
        for (let other = seat + 1; other < 8; other++) {
          const b = spawnPoint(other);
          assert.ok(Math.hypot(a.x - b.x, a.y - b.y) > 2 * PILL_RADIUS, `seats ${seat} and ${other}`);
        }
      }
    });

    it("is deterministic: the same inputs give the same world", () => {
      const play = () => {
        const world = createPillWorld();
        for (let seat = 0; seat < 4; seat++) placePill(world, `p${seat}`, spawnPoint(seat));
        const inputs = new Map<string, PillInput>();
        for (let tick = 0; tick < 120; tick++) {
          for (let seat = 0; seat < 4; seat++) {
            const a = tick * 0.07 + seat * 1.3;
            // Seats 0 and 1 run into each other
            inputs.set(`p${seat}`, seat < 2 ? { x: seat === 0 ? 1 : -1, y: 0 } : { x: Math.cos(a), y: Math.sin(a) });
          }
          stepPillWorld(world, inputs, PHYSICS_SUBSTEPS, PHYSICS_STEP_MS);
        }
        return [...world.pills.keys()].map(id => readPill(world, id));
      };
      assert.deepStrictEqual(play(), play());
    });
  });

  describe("keyframes", () => {
    it("hits each key's pose at its time and wraps the loop", () => {
      for (const anim of [IDLE, RUN, BLINK]) {
        for (const key of anim.keys) {
          const pose = sampleAnimation(anim, key.t);
          for (const [field, value] of Object.entries(key.pose)) {
            assert.ok(Math.abs(pose[field as keyof typeof pose] - value) < 1e-9, `${field} at ${key.t}`);
          }
        }
        const at = sampleAnimation(anim, 0.3);
        for (const phase of [1.3, -0.7, 5.3]) {
          const wrapped = sampleAnimation(anim, phase);
          for (const [field, value] of Object.entries(at)) {
            assert.ok(Math.abs(wrapped[field as keyof typeof wrapped] - value) < 1e-9, `${field} at ${phase}`);
          }
        }
      }
    });

    it("eases between keys, never past them", () => {
      // The run's body rises from contact (-2.5) to passing (6)
      for (let t = 0; t <= 0.25; t += 0.01) {
        const { bodyY } = sampleAnimation(RUN, t);
        assert.ok(bodyY >= -2.5 - 1e-9 && bodyY <= 6 + 1e-9, `t ${t}: ${bodyY}`);
      }
      const mid = sampleAnimation(RUN, 0.125).bodyY;
      assert.ok(mid > -2.5 && mid < 6);
    });

    it("swaps the legs every half stride, arms against them", () => {
      const a = sampleAnimation(RUN, 0);
      const b = sampleAnimation(RUN, 0.5);
      assert.strictEqual(a.nearLeg, b.farLeg);
      assert.strictEqual(a.farLeg, b.nearLeg);
      assert.ok(Math.sign(a.nearLeg) === -Math.sign(a.nearArm), "the near arm swings against the near leg");
    });

    it("blends idle into run by speed, and the stride follows the distance walked", () => {
      assert.strictEqual(runWeight(0), 0);
      assert.strictEqual(runWeight(RUN_BLEND_SPEED), 1);
      assert.ok(runWeight(RUN_BLEND_SPEED / 2) > 0 && runWeight(RUN_BLEND_SPEED / 2) < 1);

      const animator = new CharacterAnimator(0);
      for (let i = 0; i < 60; i++) animator.update(1 / 60, 0);
      assert.ok(animator.runBlend < 0.01, "standing");
      // Running for one stride's distance: back on the same frame of the cycle
      const dt = 1 / 120;
      for (let i = 0; i < 120; i++) animator.update(dt, WALK_SPEED);
      assert.ok(animator.runBlend > 0.99, "running");
      const legBefore = animator.pose.nearLeg;
      // One stride's distance, in 60 frames
      const strideDt = RUN_STRIDE / WALK_SPEED / 60;
      let pose = animator.pose;
      for (let i = 0; i < 60; i++) pose = animator.update(strideDt, WALK_SPEED);
      assert.ok(Math.abs(pose.nearLeg - legBefore) < 0.08, `a stride later (${legBefore.toFixed(2)} → ${pose.nearLeg.toFixed(2)})`);
    });
  });

  describe("room", () => {
    let colyseus: ColyseusTestServer<typeof appConfig>;
    before(async () => colyseus = await testServer());
    beforeEach(async () => await colyseus.cleanup());

    const startGame = async (localPlayers: number[] = [0]) => {
      const room = await colyseus.createRoom<GameSelectionRoomState>("my_room", {});
      const client = await colyseus.connectTo(room, { name: "Tester", localPlayers });
      client.send("selectGame", GAME);
      await room.waitForNextMessage();
      for (const slot of localPlayers) client.send("setReady", { slot, ready: true });
      for (let i = 0; i < localPlayers.length; i++) await room.waitForNextMessage();
      assert.strictEqual(room.state.phase, "playing");
      return { room, client };
    };

    it("gives every player a pill and fills the street with CPU wanderers", async () => {
      const { room, client } = await startGame([0, 2]);
      const ids = [client.sessionId, localPlayerId(client.sessionId, 2)];
      assert.ok(ids.every(id => room.state.pills.has(id)), "one pill per player");
      assert.strictEqual(room.state.pills.size, MIN_PILLS);
      const cpus = [...room.state.pills.keys()].filter(id => simOf(room).isWanderer(id));
      assert.strictEqual(cpus.length, MIN_PILLS - 2);
      assert.ok(cpus.every(id => room.state.pills.get(id).name.startsWith("CPU")));
      assert.strictEqual(new Set([...room.state.pills.values()].map(p => p.seat)).size, MIN_PILLS, "distinct seats");
    });

    it("walks each local player's pill from its slot of the connection's input", async () => {
      const { room, client } = await startGame([0, 1]);
      const pill0 = room.state.pills.get(client.sessionId);
      const pill1 = room.state.pills.get(localPlayerId(client.sessionId, 1));
      const start0 = { x: pill0.x, y: pill0.y };
      const start1 = { x: pill1.x, y: pill1.y };
      const input = client.input();
      input.data.x1 = 0;
      input.data.y1 = -1;
      for (let i = 0; i < 10; i++) {
        input.send();
        await room.waitForNextSimulationTick();
      }
      assert.ok(start1.y - pill1.y > 50, `slot 1 walked up into the screen (${(start1.y - pill1.y).toFixed(1)})`);
      assert.ok(Math.abs(pill1.inY + 1) < 1e-6, "the applied input is replicated");
      assert.ok(Math.abs(Math.sin(pill1.facing) + 1) < 1e-6, "facing away");
      assert.ok(Math.hypot(pill0.x - start0.x, pill0.y - start0.y) < 1, "slot 0 (no input) stays put");
    });

    it("hands a joining player a wanderer's seat, and refills when a player leaves", async () => {
      const { room } = await startGame([0]);
      assert.strictEqual(room.state.pills.size, MIN_PILLS);
      const late = await colyseus.connectTo(room, { name: "Late" });
      await room.waitForNextPatch();
      assert.ok(room.state.pills.has(late.sessionId), "the late joiner walks too");
      assert.strictEqual(room.state.pills.size, MIN_PILLS, "a wanderer made room");
      await late.leave();
      await room.waitForNextPatch();
      assert.ok(!room.state.pills.has(late.sessionId));
      assert.strictEqual(room.state.pills.size, MIN_PILLS, "a wanderer took the seat back");
    });

    it("lets wanderers stroll around on their own", async () => {
      const { room } = await startGame([0]);
      const cpu = [...room.state.pills.keys()].find(id => simOf(room).isWanderer(id));
      const pill = room.state.pills.get(cpu);
      const start = { x: pill.x, y: pill.y };
      let moved = 0;
      for (let i = 0; i < 6 * TICK_RATE && moved < 40; i++) {
        await room.waitForNextSimulationTick();
        moved = Math.hypot(pill.x - start.x, pill.y - start.y);
      }
      assert.ok(moved >= 40, `it walked (${moved.toFixed(1)})`);
    });
  });
});
