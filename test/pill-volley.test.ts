import assert from "assert";
import type { ColyseusTestServer } from "@colyseus/testing";
import type { Room } from "colyseus";

import type appConfig from "../src/server/app.config.js";
import { testServer } from "./server.js";
import type { GameSelectionRoomState } from "../src/server/rooms/schema/MiniGameRoomState.js";
import type { PillVolleySim } from "../src/server/games/pill-volley/PillVolleySim.js";
import { INPUT_BUTTONS, TICK_RATE } from "../src/shared/constants.js";
import { localPlayerId } from "../src/shared/local-players.js";
import {
  BALL_EVENT, createBall, heightAtNet, launchWithApex, launchWithSpeed, stepBall, whereDescendsThrough, type BallState,
} from "../src/shared/games/pill-volley/ball.js";
import {
  BALL_RADIUS, COURT_HALF_LENGTH, DIVE_TICKS, INTRO_TICKS, JUMP_APEX, NET_HEIGHT, PHYSICS_STEP_MS, PHYSICS_STEP_S,
  PHYSICS_SUBSTEPS, POINT_TICKS, SERVE_LINE_OFFSET, SERVE_MIN_TICKS, SERVE_TOSS_TICKS, SET_ZONE_X,
} from "../src/shared/games/pill-volley/constants.js";
import {
  DEFAULT_VOLLEY_SETTINGS, parseVolleySettings, rulesOf, sanitizeVolleySettings,
} from "../src/shared/games/pill-volley/settings.js";
import {
  CONTACT, createVolleyWorld, formationSpot, isInCourt, pillAt, placeVolleyPill, readVolleyPill, setWinnerOf,
  startVolleyMatch, stepVolleyWorld, writeVolleyPill, type VolleyInput, type VolleyPillSnapshot, type VolleyWorld,
} from "../src/shared/games/pill-volley/world.js";
import { runSeeds } from "../scripts/pill-volley-harness.js";

const GAME = "pill-volley";
const simOf = (room: Room) => (room as unknown as { activeGame: PillVolleySim }).activeGame;

/** Fly a ball freely until it first lands (or `maxSteps`); its landing point. */
const flyUntilLanding = (ball: BallState, maxSteps = 2000) => {
  for (let i = 0; i < maxSteps; i++) {
    const event = stepBall(ball, PHYSICS_STEP_S);
    if (event === BALL_EVENT.GROUND) return { x: ball.x, y: ball.y, steps: i + 1 };
  }
  return undefined;
};

const tick = (world: VolleyWorld, inputs: Map<string, VolleyInput> = new Map(), n = 1) => {
  for (let i = 0; i < n; i++) stepVolleyWorld(world, inputs, PHYSICS_SUBSTEPS, PHYSICS_STEP_MS);
};

/** A world with pills at spots (id → team and position), the rally under way with the ball where given. */
function rallyWorld(pills: Record<string, [number, number, number]>): VolleyWorld {
  const world = createVolleyWorld();
  let seat = 0;
  for (const [id, [team, x, y]] of Object.entries(pills)) placeVolleyPill(world, id, pillAt(team, seat++, x, y));
  world.rally.phase = "rally";
  world.rally.server = "";
  return world;
}

const move = (world: VolleyWorld, id: string, patch: Partial<VolleyPillSnapshot>) => {
  const snapshot = readVolleyPill(world, id, {} as VolleyPillSnapshot);
  writeVolleyPill(world, id, { ...snapshot, ...patch });
};

describe("pill-volley", () => {
  describe("ball", () => {
    it("lands where a launch by apex aims, after peaking at that height", () => {
      const ball = createBall();
      launchWithApex(ball, { x: -300, y: 50, z: 100 }, 250, -120, 340);
      let top = 0;
      const probe = { ...ball };
      for (let i = 0; i < 400; i++) { stepBall(probe, PHYSICS_STEP_S); top = Math.max(top, probe.z); }
      assert.ok(Math.abs(top - 340) < 6, `apex ${top.toFixed(1)}`);
      const landing = flyUntilLanding(ball);
      assert.ok(landing && Math.hypot(landing.x - 250, landing.y + 120) < 12, `landed at ${landing?.x.toFixed(1)}, ${landing?.y.toFixed(1)}`);
    });

    it("lands where a spike by speed aims, fast and flat", () => {
      const ball = createBall();
      launchWithSpeed(ball, { x: -60, y: 0, z: 290 }, 430, 100, 1400);
      assert.ok(ball.vz < 0, "already going down");
      const at = heightAtNet({ x: -60, y: 0, z: 290 }, ball.vx, ball.vz);
      assert.ok(at > NET_HEIGHT + BALL_RADIUS, `clears the net (${at.toFixed(1)})`);
      const landing = flyUntilLanding(ball);
      assert.ok(landing && Math.hypot(landing.x - 430, landing.y - 100) < 12);
      assert.ok(landing.steps * PHYSICS_STEP_S < 0.45, "under half a second");
    });

    it("bounces off the net below the tape, back onto its own side", () => {
      const ball = createBall();
      launchWithSpeed(ball, { x: -200, y: 0, z: 120 }, 200, 0, 700);
      let netHit = false;
      for (let i = 0; i < 400 && !netHit; i++) netHit = stepBall(ball, PHYSICS_STEP_S) === BALL_EVENT.NET;
      assert.ok(netHit);
      const landing = flyUntilLanding(ball);
      assert.ok(landing && landing.x < 0, `back on its side (${landing?.x.toFixed(1)})`);
    });

    it("rolls over the tape, and flies over a net it clears", () => {
      const tape = createBall();
      tape.x = -40; tape.z = NET_HEIGHT - 2; tape.vx = 500;
      let event: number = BALL_EVENT.NONE;
      for (let i = 0; i < 20 && event === BALL_EVENT.NONE; i++) event = stepBall(tape, PHYSICS_STEP_S);
      assert.strictEqual(event, BALL_EVENT.TAPE);
      assert.ok(tape.vx > 0 && tape.vz > 0, "slowed, popped up, still going over");

      const high = createBall();
      launchWithApex(high, { x: -300, y: 0, z: 100 }, 300, 0, 330);
      for (let i = 0; i < 300; i++) assert.notStrictEqual(stepBall(high, PHYSICS_STEP_S), BALL_EVENT.NET);
    });

    it("bounces lower each time on the sand and rolls to a stop", () => {
      const ball = createBall();
      ball.z = 300; ball.vx = 200;
      let bounces = 0;
      for (let i = 0; i < 60 * 8; i++) if (stepBall(ball, PHYSICS_STEP_S) === BALL_EVENT.GROUND) bounces++;
      assert.ok(bounces >= 2);
      assert.ok(Math.abs(ball.z - BALL_RADIUS) < 1e-9 && Math.hypot(ball.vx, ball.vy) < 1, "at rest");
    });

    it("tells where a flight comes down through a height", () => {
      const ball = createBall();
      launchWithApex(ball, { x: 0, y: 0, z: 100 }, 400, 0, 300);
      const mark = whereDescendsThrough(ball, 100);
      for (let i = 0; i < 1000; i++) {
        stepBall(ball, PHYSICS_STEP_S);
        if (ball.vz < 0 && ball.z <= 100) break;
      }
      assert.ok(Math.abs(ball.x - mark.x) < 10, `${ball.x.toFixed(1)} vs ${mark.x.toFixed(1)}`);
    });
  });

  describe("rules", () => {
    it("wins a set at the target two clear, or at the cap", () => {
      assert.strictEqual(setWinnerOf(11, 9, 11), 0);
      assert.strictEqual(setWinnerOf(11, 10, 11), -1);
      assert.strictEqual(setWinnerOf(12, 14, 11), 1);
      assert.strictEqual(setWinnerOf(16, 17, 11), 1, "capped at 17");
      assert.strictEqual(setWinnerOf(4, 2, 5), -1);
    });

    it("knows the court's lines are in", () => {
      assert.ok(isInCourt(COURT_HALF_LENGTH, 0));
      assert.ok(isInCourt(-COURT_HALF_LENGTH - BALL_RADIUS + 1, 0));
      assert.ok(!isInCourt(COURT_HALF_LENGTH + BALL_RADIUS + 1, 0));
    });

    it("serves from behind the line: A tosses, the ball goes over, untouched it's an ace", () => {
      const world = createVolleyWorld();
      placeVolleyPill(world, "a", pillAt(0, 0, -300, 0));
      // The receiver stands far off in a corner, never reaching it
      placeVolleyPill(world, "b", pillAt(1, 1, 780, 400));
      startVolleyMatch(world);
      assert.strictEqual(world.rally.phase, "intro");
      tick(world, new Map(), INTRO_TICKS);
      assert.strictEqual(world.rally.phase, "serve");
      assert.strictEqual(world.rally.server, "a");
      const server = world.ground.pills.get("a").position;
      assert.ok(Math.abs(server.x + COURT_HALF_LENGTH + SERVE_LINE_OFFSET) < 1, `behind the line (${server.x})`);
      move(world, "b", { x: 780, y: 400 });

      // Too early a press does nothing; then A
      const inputs = new Map<string, VolleyInput>([["a", { x: 0, y: 0, buttons: INPUT_BUTTONS.ACTION }]]);
      tick(world, inputs);
      assert.strictEqual(world.rally.phase, "serve");
      inputs.get("a").buttons = 0;
      tick(world, inputs, SERVE_MIN_TICKS);
      inputs.get("a").buttons = INPUT_BUTTONS.ACTION;
      tick(world, inputs);
      assert.strictEqual(world.rally.phase, "toss");
      tick(world, inputs, SERVE_TOSS_TICKS);
      assert.strictEqual(world.rally.phase, "rally");
      assert.strictEqual(world.rally.contactKind, CONTACT.SERVE);
      for (let i = 0; i < 5 * TICK_RATE && world.rally.phase === "rally"; i++) tick(world);
      assert.strictEqual(world.rally.phase, "point");
      assert.strictEqual(world.rally.pointWinner, 0);
      assert.strictEqual(world.rally.pointReason, "ace");
      assert.strictEqual(world.rally.score0, 1);
    });

    it("passes a ball coming down on a standing pill on its own: up to the setter's spot", () => {
      const world = rallyWorld({ a: [0, -300, 0], b: [1, 300, 50], c: [1, 450, -100] });
      const ball = world.ball;
      launchWithApex(ball, { x: -250, y: 0, z: 150 }, 0, 0, 330);
      // Where it comes down to reach height on team 1's side: b stands there
      launchWithApex(ball, { x: -250, y: 0, z: 150 }, 320, 50, 330);
      world.rally.touchTeam = 0;
      world.rally.touches = 1;
      const mark = whereDescendsThrough(ball, 100);
      move(world, "b", { x: mark.x, y: mark.y });
      const contacts = world.rally.contacts;
      for (let i = 0; i < 3 * TICK_RATE && world.rally.contacts === contacts; i++) tick(world);
      assert.strictEqual(world.rally.contactPill, "b");
      assert.ok(world.rally.contactKind === CONTACT.PASS || world.rally.contactKind === CONTACT.DIG);
      assert.strictEqual(world.rally.touchTeam, 1);
      assert.strictEqual(world.rally.touches, 1, "the other team's touches start again");
      assert.ok(world.ball.vz > 0, "up");
      const landing = flyUntilLanding({ ...world.ball });
      assert.ok(landing.x > 0, "stays on its side");
      assert.ok(Math.abs(landing.x - SET_ZONE_X) < 260, `near the setter's spot (${landing.x.toFixed(0)})`);
    });

    it("never lets a team touch four times, nor a pill twice in a row (a team of one may)", () => {
      const dropOn = (world: VolleyWorld, x: number, y: number) => {
        const ball = world.ball;
        ball.x = x; ball.y = y; ball.z = 250; ball.vx = 0; ball.vy = 0; ball.vz = -10;
      };
      // Three touches used: it drops through
      let world = rallyWorld({ a: [0, -300, 0], b: [0, -300, 200], c: [1, 300, 0] });
      Object.assign(world.rally, { touchTeam: 0, touches: 3, lastToucher: "b" });
      dropOn(world, -300, 0);
      tick(world, new Map(), TICK_RATE);
      assert.strictEqual(world.rally.contacts, 0);
      assert.strictEqual(world.rally.pointWinner, 1, "it fell: their point");

      // a just touched it: it drops through a, but b would take it
      world = rallyWorld({ a: [0, -300, 0], b: [0, -300, 200], c: [1, 300, 0] });
      Object.assign(world.rally, { touchTeam: 0, touches: 1, lastToucher: "a" });
      dropOn(world, -300, 0);
      tick(world, new Map(), TICK_RATE);
      assert.strictEqual(world.rally.contacts, 0, "not a again");

      // Alone on a team: twice in a row is fine
      world = rallyWorld({ a: [0, -300, 0], c: [1, 300, 0] });
      Object.assign(world.rally, { touchTeam: 0, touches: 1, lastToucher: "a" });
      dropOn(world, -300, 0);
      tick(world, new Map(), TICK_RATE);
      assert.strictEqual(world.rally.contacts, 1);
      assert.strictEqual(world.rally.contactKind, CONTACT.SET);
    });

    it("spikes a ball met in the air: hard over the net, a kill if it comes down in", () => {
      const world = rallyWorld({ a: [0, -70, 0], b: [0, -400, 0], c: [1, 500, 250] });
      Object.assign(world.rally, { touchTeam: 0, touches: 2, lastToucher: "b" });
      move(world, "a", { z: JUMP_APEX, vz: 0 });
      const ball = world.ball;
      ball.x = -55; ball.y = 0; ball.z = JUMP_APEX + 150; ball.vx = 0; ball.vy = 0; ball.vz = -50;
      tick(world);
      assert.strictEqual(world.rally.contactKind, CONTACT.SPIKE);
      assert.ok(world.ball.vx > 1000, `fast (${world.ball.vx.toFixed(0)})`);
      for (let i = 0; i < 2 * TICK_RATE && world.rally.phase === "rally"; i++) tick(world);
      assert.strictEqual(world.rally.pointWinner, 0);
      assert.ok(["kill", "out"].includes(world.rally.pointReason), world.rally.pointReason);
    });

    it("blocks the other team's ball coming over the net: straight back down, not a touch", () => {
      const world = rallyWorld({ a: [0, -300, 0], b: [1, 50, 0] });
      Object.assign(world.rally, { touchTeam: 0, touches: 3, lastToucher: "a" });
      move(world, "b", { z: 90, vz: 0 });
      const ball = world.ball;
      ball.x = -20; ball.y = 0; ball.z = 90 + 160; ball.vx = 500; ball.vy = 0; ball.vz = -100;
      tick(world);
      assert.strictEqual(world.rally.contactKind, CONTACT.BLOCK);
      assert.strictEqual(world.rally.touchTeam, 1);
      assert.strictEqual(world.rally.touches, 0, "a block isn't one of the three");
      assert.ok(world.ball.vx < 0, "back where it came from");
    });

    it("gives the point to the other team when a touched ball comes down out", () => {
      const world = rallyWorld({ a: [0, -300, 0], c: [1, 300, 0] });
      Object.assign(world.rally, { touchTeam: 0, touches: 1, lastToucher: "a" });
      launchWithApex(world.ball, { x: -300, y: 0, z: 120 }, 900, 0, 300);
      for (let i = 0; i < 4 * TICK_RATE && world.rally.phase === "rally"; i++) tick(world);
      assert.strictEqual(world.rally.pointWinner, 1);
      assert.strictEqual(world.rally.pointReason, "out");
    });

    it("calls a ball into the net that falls on the hitter's side 'net', and side-outs the serve", () => {
      const world = rallyWorld({ a: [0, -500, 250], c: [1, 300, 0] });
      Object.assign(world.rally, { servingTeam: 1, touchTeam: 0, touches: 1, lastToucher: "a" });
      launchWithSpeed(world.ball, { x: -200, y: 0, z: 120 }, 200, 0, 700);
      for (let i = 0; i < 4 * TICK_RATE && world.rally.phase === "rally"; i++) tick(world);
      assert.strictEqual(world.rally.pointWinner, 1);
      assert.strictEqual(world.rally.pointReason, "net");
      assert.strictEqual(world.rally.servingTeam, 1, "the winner keeps serving");
      // The point phase walks the next server to its spot, then the serve
      tick(world, new Map(), POINT_TICKS + 1);
      assert.strictEqual(world.rally.phase, "serve");
      assert.strictEqual(world.rally.server, "c");
    });

    it("dives along the stick: a lunge, then a moment in the sand", () => {
      const world = rallyWorld({ a: [0, -300, 0], c: [1, 300, 0] });
      const ball = world.ball;
      ball.x = 300; ball.z = BALL_RADIUS;
      const inputs = new Map([["a", { x: 0, y: 1, buttons: INPUT_BUTTONS.SECONDARY }]]);
      tick(world, inputs);
      const pill = world.pills.get("a");
      assert.ok(pill.dive > 0);
      const start = world.ground.pills.get("a").position.y;
      tick(world, inputs, DIVE_TICKS);
      assert.ok(world.ground.pills.get("a").position.y - start > 120, "lunged");
      assert.ok(pill.recover > 0, "down in the sand");
      // No control while down
      const lying = { ...world.ground.pills.get("a").position };
      tick(world, new Map([["a", { x: 1, y: 0, buttons: 0 }]]), 3);
      assert.ok(world.ground.pills.get("a").position.x - lying.x < 15, "can't walk off yet");
    });

    it("jumps on a press of A (not while it's held), and lands again", () => {
      const world = rallyWorld({ a: [0, -300, 0], c: [1, 300, 0] });
      world.ball.x = 300; world.ball.z = BALL_RADIUS;
      const inputs = new Map([["a", { x: 0, y: 0, buttons: INPUT_BUTTONS.ACTION }]]);
      tick(world, inputs, 5);
      const pill = world.pills.get("a");
      assert.ok(pill.z > 50, "up");
      tick(world, inputs, TICK_RATE);
      assert.strictEqual(pill.z, 0, "down, and A still held doesn't jump again");
    });

    it("lines teams up apart on their own halves", () => {
      for (let size = 1; size <= 4; size++) {
        for (const team of [0, 1]) {
          const spots = Array.from({ length: size }, (_, i) => formationSpot(team, i, size));
          assert.ok(spots.every(s => Math.sign(s.x) === (team === 0 ? -1 : 1) && isInCourt(s.x, s.y)));
          for (let i = 0; i < size; i++) for (let j = i + 1; j < size; j++) {
            assert.ok(Math.hypot(spots[i].x - spots[j].x, spots[i].y - spots[j].y) > 100);
          }
        }
      }
    });

    it("is deterministic: the same inputs give the same world", () => {
      const play = () => {
        const world = createVolleyWorld();
        for (let seat = 0; seat < 4; seat++) {
          const team = seat % 2;
          const spot = formationSpot(team, seat >> 1, 2);
          placeVolleyPill(world, `p${seat}`, pillAt(team, seat, spot.x, spot.y));
        }
        startVolleyMatch(world);
        const inputs = new Map<string, VolleyInput>();
        for (let t = 0; t < 8 * TICK_RATE; t++) {
          for (let seat = 0; seat < 4; seat++) {
            const a = t * 0.05 + seat;
            inputs.set(`p${seat}`, { x: Math.cos(a), y: Math.sin(a), buttons: (t + seat) % 17 === 0 ? 1 : (t % 23 === seat ? 2 : 0) });
          }
          tick(world, inputs);
        }
        return { pills: [...world.pills.keys()].map(id => readVolleyPill(world, id, {} as VolleyPillSnapshot)), ball: { ...world.ball }, rally: { ...world.rally } };
      };
      assert.deepStrictEqual(play(), play());
    });
  });

  describe("settings", () => {
    it("fills in defaults and refuses nonsense", () => {
      assert.deepStrictEqual(sanitizeVolleySettings({}), DEFAULT_VOLLEY_SETTINGS);
      assert.deepStrictEqual(sanitizeVolleySettings({ pointsToWin: 15, bestOf: 3 }), { ...DEFAULT_VOLLEY_SETTINGS, pointsToWin: 15, bestOf: 3 });
      for (const bad of [{ pointsToWin: 2 }, { pointsToWin: 7.5 }, { bestOf: 2 }, { teamSize: 5 }, { cpus: "yes" }, { cpuSkill: "god" }, null, 3]) {
        assert.strictEqual(sanitizeVolleySettings(bad), undefined, JSON.stringify(bad));
      }
      assert.deepStrictEqual(parseVolleySettings("{broken"), DEFAULT_VOLLEY_SETTINGS);
      assert.deepStrictEqual(rulesOf({ ...DEFAULT_VOLLEY_SETTINGS, bestOf: 5 }), { pointsToWin: 11, setsToWin: 3 });
    });
  });

  describe("room", () => {
    let colyseus: ColyseusTestServer<typeof appConfig>;
    before(async () => colyseus = await testServer());
    beforeEach(async () => await colyseus.cleanup());

    const startGame = async (localPlayers: number[] = [0], settings?: object) => {
      const room = await colyseus.createRoom<GameSelectionRoomState>("my_room", {});
      const client = await colyseus.connectTo(room, { name: "Tester", localPlayers });
      client.send("selectGame", GAME);
      await room.waitForNextMessage();
      if (settings) {
        client.send("setGameSettings", { game: GAME, settings });
        await room.waitForNextMessage();
      }
      for (const slot of localPlayers) client.send("setReady", { slot, ready: true });
      for (let i = 0; i < localPlayers.length; i++) await room.waitForNextMessage();
      assert.strictEqual(room.state.phase, "playing");
      return { room, client };
    };

    it("splits a couch between the teams and fills both with CPUs", async () => {
      const { room, client } = await startGame([0, 1]);
      const p0 = room.state.pills.get(client.sessionId);
      const p1 = room.state.pills.get(localPlayerId(client.sessionId, 1));
      assert.notStrictEqual(p0.team, p1.team, "one each side");
      assert.strictEqual(room.state.pills.size, 4, "2 v 2 by default");
      const teams = [...room.state.pills.values()].map(p => p.team);
      assert.strictEqual(teams.filter(t => t === 0).length, 2);
      assert.ok(room.state.volley, "the ball and rules are in the state");
      assert.strictEqual(room.state.volley.phase, "intro");
      assert.strictEqual(room.state.volley.pointsToWin, 11);
    });

    it("plays to the settings: team size, points, CPUs off", async () => {
      const { room } = await startGame([0], { teamSize: 3, pointsToWin: 5, bestOf: 3 });
      assert.strictEqual(room.state.pills.size, 6);
      assert.strictEqual(room.state.volley.pointsToWin, 5);
      assert.strictEqual(room.state.volley.setsToWin, 2);
      const alone = await startGame([0], { cpus: false });
      assert.strictEqual(alone.room.state.pills.size, 1);
    });

    it("hands a joining player a CPU's place on the team with fewer players, and a CPU takes a leaver's", async () => {
      const { room, client } = await startGame([0]);
      const mine = room.state.pills.get(client.sessionId).team;
      const late = await colyseus.connectTo(room, { name: "Late" });
      await room.waitForNextPatch();
      const theirs = room.state.pills.get(late.sessionId);
      assert.ok(theirs, "the late joiner plays");
      assert.strictEqual(theirs.team, 1 - mine, "on the other team");
      assert.strictEqual(room.state.pills.size, 4, "a CPU made room");
      await late.leave();
      await room.waitForNextPatch();
      assert.ok(!room.state.pills.has(late.sessionId));
      assert.strictEqual(room.state.pills.size, 4, "a CPU took the place back");
      assert.ok([...room.state.pills.keys()].filter(id => simOf(room).isCpu(id)).length === 3);
    });

    it("moves and jumps each local player's pill from its slot of the input", async () => {
      const { room, client } = await startGame([0, 1]);
      // Past the intro
      for (let i = 0; i < INTRO_TICKS + 2; i++) await room.waitForNextSimulationTick();
      const id1 = localPlayerId(client.sessionId, 1);
      const pill1 = room.state.pills.get(id1);
      if (room.state.volley.server === id1) return; // the server can't walk off its line; nothing to check
      const start = { x: pill1.x, y: pill1.y };
      const input = client.input();
      input.data.y1 = 1;
      input.data.b1 = 0;
      for (let i = 0; i < 8; i++) { input.send(); await room.waitForNextSimulationTick(); }
      assert.ok(pill1.y - start.y > 40, `walked towards the viewer (${(pill1.y - start.y).toFixed(1)})`);
      input.data.y1 = 0;
      input.data.b1 = INPUT_BUTTONS.ACTION;
      let top = 0;
      for (let i = 0; i < 8; i++) { input.send(); await room.waitForNextSimulationTick(); top = Math.max(top, pill1.z); }
      assert.ok(top > 50, `jumped (${top.toFixed(1)})`);
      assert.strictEqual(pill1.inButtons, INPUT_BUTTONS.ACTION, "the applied buttons are replicated");
    });

    it("clears the court when the game ends", async () => {
      const { room, client } = await startGame([0]);
      client.send("escape", { slot: 0 });
      await room.waitForNextMessage();
      assert.strictEqual(room.state.phase, "selection");
      assert.strictEqual(room.state.pills.size, 0);
      assert.strictEqual(room.state.volley, undefined);
    });
  });

  describe("CPUs (headless matches)", function () {
    this.timeout(120_000);

    for (const [size, skill] of [[1, "normal"], [2, "easy"], [2, "normal"], [2, "hard"], [3, "normal"], [4, "normal"]] as const) {
      it(`${size} v ${size}, ${skill}: real rallies, points both ways, matches that end`, () => {
        const r = runSeeds(size, skill, 2, 4, 7);
        assert.ok(r.points >= 20, `points: ${r.points}`);
        assert.ok(r.meanTouches >= 3, `touches per point: ${r.meanTouches.toFixed(2)}`);
        assert.ok(r.meanTouches <= 14, `rallies don't drag on: ${r.meanTouches.toFixed(2)}`);
        assert.ok(r.exchangeShare >= 0.5, `the ball comes back over: ${(r.exchangeShare * 100).toFixed(0)}%`);
        assert.ok(r.team0Share > 0.25 && r.team0Share < 0.75, `even sides: ${(r.team0Share * 100).toFixed(0)}%`);
        assert.ok(r.matches >= 1, `matches finished: ${r.matches}`);
        assert.ok((r.contacts.spike ?? 0) > 0 && (r.contacts.set ?? 0) > 0, "they set and spike");
        // A phase stuck far beyond its time is a sim that stopped going on
        assert.ok((r.longestPhaseS.serve ?? 0) <= 7.5 && (r.longestPhaseS.rally ?? 0) < 60, JSON.stringify(r.longestPhaseS));
      });
    }
  });
});
