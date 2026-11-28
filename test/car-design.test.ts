import assert from "assert";
import express from "express";
import fs from "node:fs/promises";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";

import { carSpec, sanitizeCarDesign, type CarDesign } from "../src/shared/games/cars/car-design.js";
import {
  CAR_ACCEL, CAR_LENGTH, CAR_MAX_SPEED, CAR_WIDTH, PHYSICS_STEP_MS,
} from "../src/shared/games/cars/constants.js";
import type { CarInput } from "../src/shared/games/cars/controls.js";
import { carDesignOf, DEFAULT_CAR_DESIGN } from "../src/shared/games/cars/designs.js";
import {
  CAR_AXLE_GRIP_MAX, CAR_AXLE_OFFSET, CAR_MAX_WHEEL_ANGLE, CAR_SLIDE_GRIP_SHARE,
} from "../src/shared/games/cars/handling.js";
import { createCarPhysics, placeCar, stepCarPhysics } from "../src/shared/games/cars/world.js";
import { carDesignsRouter } from "../src/server/devtools/carDesigns.js";

const close = (a: number, b: number, what: string, tolerance = 1e-9) =>
  assert.ok(Math.abs(a - b) < tolerance, `${what}: ${a} vs ${b}`);

/** The default car with some changes (sanitized, like the editor makes them). */
const variant = (changes: Partial<CarDesign>): CarDesign =>
  sanitizeCarDesign({ ...DEFAULT_CAR_DESIGN, name: "variant", ...changes });

/** Drive a car of this design from rest facing +x for `steps` physics steps; its body after. */
function drive(design: CarDesign, input: CarInput, steps: number) {
  const physics = createCarPhysics();
  const body = placeCar(physics, "a", { x: 0, y: 0, angle: 0, vx: 0, vy: 0, av: 0 }, design);
  const inputs = new Map([["a", input]]);
  for (let i = 0; i < steps; i++) stepCarPhysics(physics, inputs, () => 1, 1, PHYSICS_STEP_MS);
  return body;
}

describe("car designs", () => {
  it("the default design is today's car", () => {
    const design = DEFAULT_CAR_DESIGN;
    assert.strictEqual(design.length, CAR_LENGTH);
    assert.strictEqual(design.width, CAR_WIDTH);
    assert.deepStrictEqual(design.centerOfMass, { x: 0, y: 0 });
    const spec = carSpec(design);
    close(spec.topSpeed, CAR_MAX_SPEED, "top speed");
    close(spec.power, CAR_ACCEL, "engine");
    close(spec.wheelbase, 2 * CAR_AXLE_OFFSET, "wheelbase");
    const [front, rear] = design.axles;
    close(front.x, CAR_AXLE_OFFSET, "front axle");
    close(rear.x, -CAR_AXLE_OFFSET, "rear axle");
    for (const axle of design.axles) {
      close(axle.staticFriction, CAR_AXLE_GRIP_MAX, "grip");
      close(axle.friction, CAR_AXLE_GRIP_MAX * CAR_SLIDE_GRIP_SHARE, "sliding grip");
    }
    assert.ok(front.steers && !rear.steers, "front steering");
    close(front.steerAngle, CAR_MAX_WHEEL_ANGLE, "full lock");
  });

  it("bodies without a design drive as the default car", () => {
    assert.strictEqual(carDesignOf({}), DEFAULT_CAR_DESIGN);
  });

  describe("sanitizing", () => {
    it("rounds the body to whole pixels and clamps every number", () => {
      const design = variant({ length: 20.6, width: 1, density: 5, topSpeed: -3, centerOfMass: { x: 50, y: -50 } });
      assert.strictEqual(design.length, 21);
      assert.strictEqual(design.width, 2);
      assert.ok(design.density <= 0.02 && design.topSpeed >= 30);
      assert.deepStrictEqual(design.centerOfMass, { x: 10.5, y: -1 }, "inside the body");
    });

    it("drops invalid shapes and axles, rejects a design without axles or name", () => {
      const design = variant({
        shapes: [
          { kind: "polygon", points: [{ x: 0, y: 0 }, { x: 1, y: 0 }], strokeWidth: 1 },
          { kind: "line", x1: 0, y1: 0, x2: 500, y2: 0, fill: "main", stroke: "accent", strokeWidth: 1 },
          { kind: "circle" } as never,
        ],
      });
      assert.strictEqual(design.shapes.length, 1, "only the line");
      const line = design.shapes[0];
      assert.ok(line.kind === "line" && line.x2 === 100 && line.fill === undefined, "clamped, never filled");
      assert.strictEqual(variant({ axles: [] }), undefined);
      assert.strictEqual(sanitizeCarDesign({ ...DEFAULT_CAR_DESIGN, name: "Bad Name" }), undefined);
    });
  });

  describe("physics", () => {
    it("moves the center of mass: the body's position, and more inertia", () => {
      const physics = createCarPhysics();
      const plain = placeCar(physics, "a", { x: 0, y: 0, angle: 0, vx: 0, vy: 0, av: 0 });
      const shifted = placeCar(physics, "b", { x: 0, y: 0, angle: 0, vx: 0, vy: 0, av: 0 },
        variant({ centerOfMass: { x: 4, y: 0 } }));
      close(shifted.position.x, 0, "position is the center of mass");
      const minX = Math.min(...shifted.vertices.map(v => v.x));
      close(minX, -CAR_LENGTH / 2 - 4, "the rectangle sits behind it");
      close(shifted.mass, plain.mass, "same mass");
      close(shifted.inertia, plain.inertia + 4 * plain.mass * 16, "parallel axis");
    });

    it("density sets the mass", () => {
      const physics = createCarPhysics();
      const body = placeCar(physics, "a", { x: 0, y: 0, angle: 0, vx: 0, vy: 0, av: 0 }, variant({ density: 0.002 }));
      close(body.mass, 0.002 * CAR_LENGTH * CAR_WIDTH, "mass");
    });

    it("a rear-driven car accelerates like a front-driven one, and goes straight", () => {
      const rearDriven = variant({
        axles: DEFAULT_CAR_DESIGN.axles.map(axle => ({ ...axle, power: axle.x < 0 ? CAR_ACCEL : 0 })),
      });
      const front = drive(DEFAULT_CAR_DESIGN, { dirX: 1, dirY: 0 }, 60);
      const rear = drive(rearDriven, { dirX: 1, dirY: 0 }, 60);
      close(rear.velocity.x, front.velocity.x, "same speed", 1e-6);
      close(rear.angle, 0, "straight", 1e-6);
    });

    it("its own top speed", () => {
      const slow = variant({ topSpeed: 200 });
      const body = drive(slow, { dirX: 1, dirY: 0 }, 600);
      close(body.velocity.x, 200 * PHYSICS_STEP_MS / 1000, "at its top speed", 1e-3);
    });

    it("steers only with a steering axle, and against the stick with a negative angle", () => {
      const turnRight = { dirX: 0.5, dirY: 0.8 };
      const normal = drive(DEFAULT_CAR_DESIGN, turnRight, 90);
      assert.ok(normal.angle > 0.3, `turned right (${normal.angle})`);
      const noSteering = variant({ axles: DEFAULT_CAR_DESIGN.axles.map(axle => ({ ...axle, steers: false })) });
      close(drive(noSteering, turnRight, 90).angle, 0, "no steering", 1e-6);
      const rearSteering = variant({
        axles: DEFAULT_CAR_DESIGN.axles.map(axle => ({ ...axle, steers: true, steerAngle: axle.x < 0 ? -0.5 : 0.5 })),
      });
      assert.ok(drive(rearSteering, turnRight, 90).angle > normal.angle, "turns tighter with counter-steering rear wheels");
    });

    it("an off-center center of mass sideways makes the engine turn the car", () => {
      const lopsided = variant({ centerOfMass: { x: 0, y: 3 } });
      const body = drive(lopsided, { dirX: 1, dirY: 0 }, 10);
      assert.ok(Math.abs(body.angularVelocity) > 0 || Math.abs(body.angle) > 0, "turned a little");
    });
  });

  describe("dev route", () => {
    let dir: string;
    let base: string;
    let server: ReturnType<express.Express["listen"]>;

    before(async () => {
      dir = await fs.mkdtemp(path.join(os.tmpdir(), "car-designs-"));
      const app = express();
      app.use("/designs", carDesignsRouter(dir));
      await new Promise<void>(resolve => { server = app.listen(0, () => resolve()); });
      base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/designs`;
    });

    after(async () => {
      server.close();
      await fs.rm(dir, { recursive: true, force: true });
    });

    it("saves a design as <name>.json, lists it, loads it, and regenerates the index", async () => {
      const saved = await fetch(`${base}/racer`, {
        method: "PUT", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...DEFAULT_CAR_DESIGN, name: "ignored", length: 24.4 }),
      });
      assert.strictEqual(saved.status, 200);
      const body = await saved.json();
      assert.strictEqual(body.name, "racer", "named by the URL");
      assert.strictEqual(body.length, 24, "sanitized");
      assert.deepStrictEqual(await (await fetch(base)).json(), ["racer"]);
      assert.strictEqual((await (await fetch(`${base}/racer`)).json()).length, 24);
      const index = await fs.readFile(path.join(dir, "index.ts"), "utf8");
      assert.ok(index.includes(`import design0 from "./racer.json";`) && index.includes("DESIGN_FILES"), index);
    });

    it("refuses invalid designs and names", async () => {
      const put = (name: string, body: unknown) => fetch(`${base}/${name}`, {
        method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
      });
      assert.strictEqual((await put("no-axles", { ...DEFAULT_CAR_DESIGN, axles: [] })).status, 400);
      assert.strictEqual((await put("Bad%20Name", DEFAULT_CAR_DESIGN)).status, 400);
      assert.strictEqual((await fetch(`${base}/missing`)).status, 404);
    });
  });
});
