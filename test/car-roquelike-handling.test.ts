import assert from "assert";

import { CAR_LENGTH, CAR_MAX_SPEED, PHYSICS_STEP_MS, PHYSICS_SUBSTEPS } from "../src/shared/games/cars/constants.js";
import { resolveCarControls, resolveDriverControls, type CarInput } from "../src/shared/games/cars/controls.js";
import { CAR_AXLE_GRIP_MAX } from "../src/shared/games/cars/handling.js";
import { readCar, writeCar } from "../src/shared/games/cars/world.js";
import {
  addCar, createCarWorld, destroyCarWorld, stepCarWorld, type CarWorld,
} from "../src/shared/games/car-roquelike/physics.js";

/** The most sideways speed change per step the tyres give (both axles together). */
const GRIP = 2 * CAR_AXLE_GRIP_MAX;

const step = (world: CarWorld, inputs: Map<string, CarInput>, ticks: number) => {
  for (let i = 0; i < ticks; i++) {
    stepCarWorld(world, inputs, PHYSICS_SUBSTEPS, PHYSICS_STEP_MS);
  }
};

/** Wanted direction (+y down). */
const toward = (dirX: number, dirY: number): CarInput => ({ dirX, dirY });
const deg = (degrees: number) => (degrees * Math.PI) / 180;
const direction = (degrees: number, length = 1) => toward(Math.cos(deg(degrees)) * length, Math.sin(deg(degrees)) * length);
/** Sideways speed of a body, in its own frame. */
const sideways = (car: { angle: number; velocity: { x: number; y: number } }) =>
  -car.velocity.x * Math.sin(car.angle) + car.velocity.y * Math.cos(car.angle);

/** A world with one car "a" in open space, facing +x. */
const openWorld = () => {
  const world = createCarWorld();
  const car = addCar(world, "a", 0);
  writeCar(car, { x: 720, y: 540, angle: 0, vx: 0, vy: 0, av: 0 });
  return { world, car };
};

/** The car handling (axle model, handling.ts); the world, road and destruction are in car-roquelike-physics.test.ts. */
describe("car-roquelike handling", () => {
  it("steers toward the wanted direction", () => {
    assert.ok(resolveCarControls(0, direction(40)).steer > resolveCarControls(0, direction(15)).steer);
    assert.strictEqual(resolveCarControls(0, toward(0, 0)).brake, true);
  });

  it("brakes, then reverses, for a direction behind it", () => {
    const moving = resolveDriverControls(0, 3, direction(160));
    assert.deepStrictEqual(moving, { steer: 0, throttle: 0, brake: true }, "rolling forward: brakes");
    const stopped = resolveDriverControls(0, 0, direction(160));
    assert.ok(stopped.throttle < 0 && !stopped.brake, "stopped: backs up");
    assert.ok(stopped.steer > 0, "rear turns clockwise to 160°: wheels to the right");
    assert.ok(resolveDriverControls(0, 0, direction(150)).throttle > 0, "outside the cone: drives forward");
    // Already backing up: the whole rear half (±90° about straight behind) keeps reversing
    assert.ok(resolveDriverControls(0, -1, direction(100)).throttle < 0, "backing up, 80° off behind: keeps reversing");
    assert.ok(resolveDriverControls(0, -1, direction(30)).throttle > 0, "backing up, 30° off ahead: drives forward");
    assert.ok(resolveDriverControls(0, -1, direction(80)).throttle > 0, "backing up, 80° off ahead: drives forward");
    assert.ok(resolveDriverControls(0, -0.05, direction(100)).throttle > 0, "barely rolling back: the normal cone");
  });

  it("backs up toward a direction behind it and turns its rear to it", () => {
    const { world, car } = openWorld();
    step(world, new Map([["a", direction(0)]]), 20);
    // Wanted: behind and a bit down (+y): brake, then back up with the rear swinging toward it
    const inputs = new Map([["a", direction(165)]]);
    step(world, inputs, 10);
    const forward = () => car.velocity.x * Math.cos(car.angle) + car.velocity.y * Math.sin(car.angle);
    assert.ok(forward() < 0.5, `braked (forward ${forward()})`);
    const x = car.position.x;
    step(world, inputs, 60);
    assert.ok(forward() < -0.5, `backing up (forward ${forward()})`);
    assert.ok(car.position.x < x - 20, "moved backwards (-x)");
    assert.ok(car.angle < 0, `rear turned toward +y (angle ${car.angle})`);
    destroyCarWorld(world);
  });

  it("is deterministic: the same inputs give the same result", () => {
    const run = () => {
      const world = createCarWorld();
      addCar(world, "a", 0);
      addCar(world, "b", 1);
      const inputs = new Map([["a", direction(30)], ["b", direction(200, 0.7)]]);
      step(world, inputs, 90);
      const result = [readCar(world.cars.get("a")), readCar(world.cars.get("b"))];
      destroyCarWorld(world);
      return result;
    };
    assert.deepStrictEqual(run(), run());
  });

  it("drives straight when pointed where it faces", () => {
    const { world, car } = openWorld();
    step(world, new Map([["a", direction(0)]]), 30);
    assert.ok(car.position.x > 765, `moved along +x (x = ${car.position.x})`);
    assert.ok(Math.abs(car.position.y - 540) < 0.45, "no sideways drift");
  });

  it("turns to face the wanted direction and settles there", () => {
    const { world, car } = openWorld();
    step(world, new Map([["a", direction(90)]]), 90);
    assert.ok(Math.abs(car.angle - deg(90)) < deg(10), `faces down (angle = ${(car.angle * 180 / Math.PI).toFixed(1)}°)`);
    assert.ok(car.position.y > 585, "and drives that way");
  });

  it("turns around when pointed behind it, outside the reverse cone", () => {
    const { world, car } = openWorld();
    step(world, new Map([["a", direction(140)]]), 120);
    const heading = Math.atan2(Math.sin(car.angle), Math.cos(car.angle));
    assert.ok(Math.abs(heading - deg(140)) < deg(15), `faces 140° (heading = ${(heading * 180 / Math.PI).toFixed(1)}°)`);
  });

  it("brakes to a stop (without reversing) when the stick is let go", () => {
    const { world, car } = openWorld();
    writeCar(car, { x: 720, y: 540, angle: 0, vx: CAR_MAX_SPEED, vy: 0, av: 0 });
    step(world, new Map([["a", toward(0, 0)]]), 20);
    assert.ok(Math.hypot(car.velocity.x, car.velocity.y) < 0.0045, "stopped");
    const stoppedAt = car.position.x;
    step(world, new Map([["a", toward(0, 0)]]), 10);
    assert.ok(Math.abs(car.position.x - stoppedAt) < 0.0045, "stays put, no reverse");
  });

  it("holds a full-speed corner within its grip", () => {
    const { world, car } = openWorld();
    writeCar(car, { x: 720, y: 540, angle: 0, vx: CAR_MAX_SPEED, vy: 0, av: 0 });
    // Stay 60° right of the heading: full steer
    let most = 0;
    for (let tick = 0; tick < 60; tick++) {
      step(world, new Map([["a", direction((car.angle * 180) / Math.PI + 60)]]), 1);
      if (tick > 20) most = Math.max(most, Math.abs(sideways(car)));
    }
    destroyCarWorld(world);
    assert.ok(most < GRIP, `barely slides sideways (up to ${most.toFixed(2)})`);
  });

  it("cars driving into each other collide instead of passing through", () => {
    const world = createCarWorld();
    const a = addCar(world, "a", 0);
    const b = addCar(world, "b", 1);
    writeCar(a, { x: 585, y: 540, angle: 0, vx: 0, vy: 0, av: 0 });
    writeCar(b, { x: 855, y: 540, angle: Math.PI, vx: 0, vy: 0, av: 0 });

    const inputs = new Map([["a", direction(0)], ["b", direction(180)]]);
    let closest = Infinity;
    for (let tick = 0; tick < 90; tick++) {
      step(world, inputs, 1);
      closest = Math.min(closest, Math.abs(b.position.x - a.position.x));
    }
    assert.ok(a.position.x < b.position.x, "they never swap sides");
    assert.ok(closest > CAR_LENGTH * 0.8, `centers stayed apart (closest = ${closest.toFixed(1)})`);
  });

  it("a car hit in the side overpowers its grip: shoved off its line and turned, then grips again", () => {
    const world = createCarWorld();
    const a = addCar(world, "a", 0);
    const b = addCar(world, "b", 1);
    writeCar(a, { x: 720, y: 607.5, angle: -Math.PI / 2, vx: 0, vy: -6.3, av: 0 });
    writeCar(b, { x: 659.25, y: 540, angle: 0, vx: 6.3, vy: 0, av: 0 });
    const inputs = new Map([["a", direction(-90)], ["b", direction(0)]]);
    let maxTurn = 0;
    let maxSide = 0;
    for (let tick = 0; tick < 40; tick++) {
      step(world, inputs, 1);
      maxTurn = Math.max(maxTurn, Math.abs(b.angle));
      maxSide = Math.max(maxSide, Math.abs(sideways(b)));
    }
    destroyCarWorld(world);
    assert.ok(maxSide > GRIP * 2, `slid (sideways up to ${maxSide.toFixed(2)})`);
    assert.ok(Math.abs(b.position.y - 540) > 9, `shoved sideways (y = ${b.position.y.toFixed(1)})`);
    assert.ok(maxTurn > deg(10), `turned (up to ${(maxTurn * 180 / Math.PI).toFixed(1)}°)`);
    assert.ok(Math.abs(sideways(b)) < 0.225, `grips again (sideways ${sideways(b).toFixed(2)})`);
  });
});
