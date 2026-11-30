import assert from "assert";

import {
  moveHitch, moveKingpin, swingToward, withBodySize, withHitch, withKingpin,
} from "../src/client/devtools/car-editor/designDrag.js";
import {
  DEFAULT_HITCH_ANGLE, MAX_HITCH_ANGLE, MIN_HITCH_ANGLE, sanitizeCarCombinationSpec, sanitizeCarDesign,
} from "../src/shared/games/cars/car-design.js";
import { PHYSICS_STEP_MS } from "../src/shared/games/cars/constants.js";
import type { CarInput } from "../src/shared/games/cars/controls.js";
import {
  CAR_COMBINATIONS, CAR_DESIGNS, CAR_MODELS, carModel, combinationProblem, DEFAULT_CAR_DESIGN, frontDesign, resolveCombination,
  type CarCombination,
} from "../src/shared/games/cars/designs.js";
import {
  centerlineOffset, createCarPhysics, placeCar, removeCarBody, stepCarPhysics, trailerSwing, writeCarState, type CarPhysics,
} from "../src/shared/games/cars/world.js";
import { CarArenaRaceSim } from "../src/server/games/car-arena-race/CarArenaRaceSim.js";
import { GameSelectionRoomState, Player } from "../src/server/rooms/schema/MiniGameRoomState.js";
import { COUNTDOWN_TICKS } from "../src/shared/games/car-arena-race/round.js";
import { isPickableCar, PICKABLE_CARS } from "../src/shared/games/cars/car-pick.js";
import { carDesignsRouter } from "../src/server/devtools/carDesigns.js";

const TRUCK_TRAILER = CAR_COMBINATIONS["truck-trailer"];

/** The world distance between the car's hitch and its trailer's kingpin. */
function pinGap(physics: CarPhysics, id: string, model: CarCombination = TRUCK_TRAILER): number {
  const car = physics.cars.get(id);
  const trailer = physics.trailers.get(id).body;
  const a = centerlineOffset(model.car, model.car.hitch.x, car.angle);
  const b = centerlineOffset(model.trailer, model.trailer.kingpin.x, trailer.angle);
  return Math.hypot(car.position.x + a.x - trailer.position.x - b.x, car.position.y + a.y - trailer.position.y - b.y);
}

function run(physics: CarPhysics, input: CarInput, steps: number, each?: () => void) {
  const inputs = new Map([["a", input]]);
  for (let i = 0; i < steps; i++) {
    stepCarPhysics(physics, inputs, () => 1, 1, PHYSICS_STEP_MS);
    each?.();
  }
}

describe("car trailers", () => {
  it("sanitizes hitches, kingpins and combinations", () => {
    const base = { ...DEFAULT_CAR_DESIGN, name: "t" };
    const design = sanitizeCarDesign({ ...base, hitch: { x: -100, extra: 1 }, kingpin: { x: 3 } });
    assert.deepStrictEqual(design.hitch, { x: -design.length / 2 });
    assert.deepStrictEqual(design.kingpin, { x: 3 });
    assert.strictEqual(sanitizeCarDesign({ ...base, kingpin: "no" }).kingpin, undefined);
    const spec = sanitizeCarCombinationSpec({ name: "c", kind: "combination", car: "a", trailer: "b", maxAngle: 10 });
    assert.deepStrictEqual(spec, { name: "c", kind: "combination", car: "a", trailer: "b", maxAngle: MAX_HITCH_ANGLE });
    assert.strictEqual(sanitizeCarCombinationSpec({ ...spec, maxAngle: undefined }).maxAngle, DEFAULT_HITCH_ANGLE);
    assert.strictEqual(sanitizeCarCombinationSpec({ ...spec, kind: undefined }), undefined);
    assert.strictEqual(sanitizeCarCombinationSpec({ ...spec, trailer: "Bad Name" }), undefined);
    // A combination file isn't a design, nor a design a combination
    assert.strictEqual(sanitizeCarDesign(spec), undefined);
    assert.strictEqual(sanitizeCarCombinationSpec(base), undefined);
  });

  it("truck-trailer is the truck towing the trailer", () => {
    assert.ok(TRUCK_TRAILER, "a combination");
    assert.strictEqual(TRUCK_TRAILER.car, CAR_DESIGNS["truck"]);
    assert.strictEqual(TRUCK_TRAILER.trailer, CAR_DESIGNS["trailer"]);
    assert.ok(TRUCK_TRAILER.car.hitch && TRUCK_TRAILER.trailer.kingpin);
    assert.strictEqual(TRUCK_TRAILER.trailer.axles.length, 1, "the trailer's front axle became its kingpin");
    assert.strictEqual(TRUCK_TRAILER.maxAngle, Math.PI / 2);
    assert.strictEqual(CAR_MODELS["truck-trailer"], TRUCK_TRAILER);
    assert.strictEqual(CAR_DESIGNS["truck-trailer"], undefined, "not a design");
    assert.strictEqual(frontDesign(TRUCK_TRAILER), CAR_DESIGNS["truck"]);
  });

  it("only resolves combinations of a car with a hitch and a trailer with a kingpin", () => {
    const spec = { name: "x", kind: "combination" as const, car: "truck", trailer: "trailer", maxAngle: 1 };
    assert.strictEqual(combinationProblem(spec), undefined);
    assert.match(combinationProblem({ ...spec, car: "sedan" }), /no hitch/);
    assert.match(combinationProblem({ ...spec, trailer: "sedan" }), /no kingpin/);
    assert.match(combinationProblem({ ...spec, trailer: "missing" }), /no design/);
    assert.match(combinationProblem({ ...spec, trailer: "truck" }), /same design/);
    assert.strictEqual(resolveCombination({ ...spec, car: "sedan" }), undefined);
  });

  it("places the trailer straight behind on the hitch, and removes it with the car", () => {
    const physics = createCarPhysics();
    placeCar(physics, "a", { x: 100, y: 50, angle: 0.7, vx: 0, vy: 0, av: 0 }, TRUCK_TRAILER);
    const trailer = physics.trailers.get("a");
    assert.ok(trailer);
    assert.ok(pinGap(physics, "a") < 1e-9);
    assert.ok(Math.abs(trailerSwing(physics.cars.get("a"), trailer)) < 1e-9);
    assert.strictEqual(physics.engine.world.bodies.length, 2);
    assert.strictEqual(physics.engine.world.constraints.length, 1);
    // Re-placing replaces both; a single design has no trailer; removing removes both
    placeCar(physics, "a", { x: 0, y: 0, angle: 0, vx: 0, vy: 0, av: 0 }, TRUCK_TRAILER);
    assert.strictEqual(physics.engine.world.bodies.length, 2);
    placeCar(physics, "a", { x: 0, y: 0, angle: 0, vx: 0, vy: 0, av: 0 }, CAR_DESIGNS["truck"]);
    assert.strictEqual(physics.trailers.size, 0);
    assert.strictEqual(physics.engine.world.constraints.length, 0);
    placeCar(physics, "a", { x: 0, y: 0, angle: 0, vx: 0, vy: 0, av: 0 }, TRUCK_TRAILER);
    removeCarBody(physics, "a");
    assert.strictEqual(physics.engine.world.bodies.length, 0);
    assert.strictEqual(physics.engine.world.constraints.length, 0);
  });

  it("pulls the trailer along, the pin holding, the two never pushed apart", () => {
    const physics = createCarPhysics();
    placeCar(physics, "a", { x: 0, y: 0, angle: 0, vx: 0, vy: 0, av: 0 }, TRUCK_TRAILER);
    let maxGap = 0;
    // Full throttle ahead, then a hard turn
    run(physics, { dirX: 1, dirY: 0 }, 120, () => { maxGap = Math.max(maxGap, pinGap(physics, "a")); });
    const car = physics.cars.get("a");
    const trailer = physics.trailers.get("a");
    assert.ok(car.position.x > 50, `drove forward (${car.position.x})`);
    assert.ok(trailer.body.position.x < car.position.x, "trailer behind");
    assert.ok(Math.abs(trailerSwing(car, trailer)) < 0.05, "straight behind");
    run(physics, { dirX: 0, dirY: 1 }, 120, () => { maxGap = Math.max(maxGap, pinGap(physics, "a")); });
    assert.ok(maxGap < 0.5, `pin held (max gap ${maxGap})`);
  });

  it("keeps the trailer within its swing limit, even jackknifing in reverse", () => {
    for (const maxAngle of [Math.PI / 2, Math.PI / 6]) {
      const physics = createCarPhysics();
      placeCar(physics, "a", { x: 0, y: 0, angle: 0, vx: 0, vy: 0, av: 0 }, { ...TRUCK_TRAILER, maxAngle });
      let maxSwing = 0;
      const track = () => { maxSwing = Math.max(maxSwing, Math.abs(trailerSwing(physics.cars.get("a"), physics.trailers.get("a")))); };
      run(physics, { dirX: 1, dirY: 0 }, 60, track);
      // Backing up while steering: the trailer folds in until the limit stops it
      run(physics, { dirX: -1, dirY: 0.4 }, 300, track);
      run(physics, { dirX: -1, dirY: -0.6 }, 300, track);
      assert.ok(maxSwing > maxAngle * 0.8, `it did swing (${maxSwing})`);
      assert.ok(maxSwing < maxAngle + 0.1, `held near ${maxAngle} (${maxSwing})`);
    }
  });

  it("the design route saves combinations as combinations", async () => {
    const express = (await import("express")).default;
    const fs = await import("node:fs/promises");
    const os = await import("node:os");
    const path = await import("node:path");
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "designs-"));
    const app = express().use(carDesignsRouter(dir));
    const server = app.listen(0);
    try {
      const { port } = server.address() as { port: number };
      const put = (name: string, body: unknown) => fetch(`http://localhost:${port}/${name}`, {
        method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
      });
      const saved = await (await put("combo", { kind: "combination", car: "truck", trailer: "trailer", maxAngle: 0 })).json();
      assert.deepStrictEqual(saved, { name: "combo", kind: "combination", car: "truck", trailer: "trailer", maxAngle: MIN_HITCH_ANGLE });
      assert.strictEqual((await put("bad", { kind: "combination", car: "truck" })).status, 400);
      assert.match(await fs.readFile(path.join(dir, "index.ts"), "utf8"), /combo\.json/);
    } finally {
      server.close();
      await fs.rm(dir, { recursive: true, force: true });
    }
  });
});

describe("car trailers online (car-arena-race)", () => {
  /** A sim with one player ("p") driving `car` (picked on the sim: the room only offers `PICKABLE_CARS`), past the countdown, and a few CPUs. */
  function arena(car: string) {
    const state = new GameSelectionRoomState();
    state.players.set("p", new Player({ name: "P", owner: "p", slot: 0 }));
    state.gameSettings.set("car-arena-race", JSON.stringify({ cpus: true }));
    const sim = new CarArenaRaceSim(state, () => 0.5);
    sim.pickCar("p", car);
    sim.setRoundTick(COUNTDOWN_TICKS);
    const input = { x: 0.6, y: -0.8, buttons: 0, x1: 0, y1: 0, b1: 0, x2: 0, y2: 0, b2: 0, x3: 0, y3: 0, b3: 0 };
    const inputs = { get: () => ({ next: () => input }) };
    const step = () => sim.step({ subSteps: 2, subDtMs: PHYSICS_STEP_MS } as never, inputs as never);
    return { state, sim, step };
  }

  it("the car pick offers cars and combinations, not lone trailers, the default car first", () => {
    assert.strictEqual(PICKABLE_CARS[0], "default");
    assert.ok(isPickableCar("truck") && isPickableCar("truck-trailer"));
    assert.ok(!isPickableCar("trailer") && !isPickableCar("nope"));
  });

  it("replicates the player's trailer; CPUs drive the default car", () => {
    const { state, step } = arena("truck-trailer");
    for (let i = 0; i < 40; i++) step();
    const car = state.cars.get("p");
    assert.strictEqual(car.model, "truck-trailer");
    for (const [id, cpu] of state.cars) if (id !== "p") assert.strictEqual(cpu.model, "");
    // The trailer hangs off the hitch, roughly its length behind the car, and moves
    const gap = Math.hypot(car.x - car.tx, car.y - car.ty);
    assert.ok(gap > 10 && gap < TRUCK_TRAILER.car.length + TRUCK_TRAILER.trailer.length, `gap ${gap}`);
    assert.ok(Math.hypot(car.tvx, car.tvy) > 0.1, "moving");

    // A client adopting it: the same car, trailer included, pinned; adopting again keeps the bodies
    const client = createCarPhysics();
    writeCarState(client, "p", car, carModel(car.model));
    const trailer = client.trailers.get("p").body;
    assert.ok(Math.abs(trailer.position.x - car.tx) < 1e-3 && Math.abs(trailer.angle - car.ta) < 1e-3);
    assert.ok(pinGap(client, "p") < 0.05, `pin ${pinGap(client, "p")}`);
    writeCarState(client, "p", car, carModel(car.model));
    assert.strictEqual(client.trailers.get("p").body, trailer);
    // A different model re-places it (no trailer now)
    writeCarState(client, "p", car, carModel(""));
    assert.ok(!client.trailers.has("p"));
  });

  it("a plain car has no trailer state", () => {
    const { state, step } = arena("default");
    step();
    const car = state.cars.get("p");
    assert.deepStrictEqual([car.tx, car.ty, car.ta], [0, 0, 0]);
  });
});

describe("car editor: coupling points", () => {
  const car = DEFAULT_CAR_DESIGN;

  it("adds a hitch on the rear axle and a kingpin on the front one, removes them", () => {
    const towing = withHitch(car, true);
    assert.deepStrictEqual(towing.hitch, { x: Math.min(...car.axles.map(a => a.x)) });
    assert.strictEqual(withHitch(towing, true), towing, "kept");
    assert.ok(!("hitch" in withHitch(towing, false)));
    const trailer = withKingpin(car, true);
    assert.deepStrictEqual(trailer.kingpin, { x: Math.max(...car.axles.map(a => a.x)) });
    assert.strictEqual(withKingpin(trailer, true), trailer);
    assert.ok(!("kingpin" in withKingpin(trailer, false)));
  });

  it("drags coupling points along the car: snapped, onto axles, inside the body", () => {
    const both = withKingpin(withHitch(car, true), true);
    const rear = Math.min(...car.axles.map(a => a.x));
    assert.strictEqual(moveHitch(both, 1.3, false).hitch.x, 1.5, "half pixels");
    assert.strictEqual(moveHitch(both, 1.3, true).hitch.x, 1.3, "free");
    assert.strictEqual(moveKingpin(both, rear + 0.7, false).kingpin.x, rear, "onto the axle");
    assert.strictEqual(moveHitch(both, 500, false).hitch.x, car.length / 2, "inside");
    const small = withBodySize(moveHitch(both, -car.length / 2, false), 6, car.width);
    assert.strictEqual(small.hitch.x, -3, "kept inside a smaller body");
    assert.strictEqual(moveHitch(car, 3, false), car, "no hitch: unchanged");
  });

  it("sets the swing limit from a wedge edge handle", () => {
    // Straight out to the side of a hitch at x = -5: 90°
    assert.ok(Math.abs(swingToward(-5, { x: -5, y: 10 }, false) - Math.PI / 2) < 1e-9);
    // 30° off straight behind, either side
    const behind = { x: -5 - 10 * Math.cos(Math.PI / 6), y: -10 * Math.sin(Math.PI / 6) };
    assert.ok(Math.abs(swingToward(-5, behind, false) - Math.PI / 6) < 1e-9);
    // Straight behind: the smallest limit; straight ahead: the largest
    assert.strictEqual(swingToward(-5, { x: -20, y: 0 }, false), MIN_HITCH_ANGLE);
    assert.strictEqual(swingToward(-5, { x: 20, y: 0 }, false), MAX_HITCH_ANGLE);
  });
});
