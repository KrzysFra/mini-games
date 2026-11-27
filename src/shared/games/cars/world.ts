import Matter from "matter-js";
import { CAR_LENGTH, CAR_RESTITUTION, CAR_WIDTH } from "./constants.js";
import { resolveDriverControls, type CarControls, type CarInput } from "./controls.js";
import { driveCar } from "./handling.js";

const { Bodies, Body, Composite, Engine } = Matter;

/**
 * The part of a car game's world every car game shares: a top-down (no gravity) matter engine
 * with one car body per player. Games add their own state around it (road, obstacles, ...).
 * Deterministic: a function of (world, inputs, step size) only, so client prediction matches the
 * server.
 */

/** A car's full dynamic state as plain numbers (what the server replicates). */
export interface CarSnapshot {
  x: number;
  y: number;
  angle: number;
  vx: number;
  vy: number;
  av: number;
}

export interface CarPhysics {
  engine: Matter.Engine;
  /** Player car bodies by player id. */
  cars: Map<string, Matter.Body>;
}

/** The top speed of the car with this body where it is now (lower on dirt). */
export type TopSpeedAt = (body: Matter.Body) => number;

export function createCarPhysics(): CarPhysics {
  return { engine: Engine.create({ gravity: { x: 0, y: 0, scale: 0 } }), cars: new Map() };
}

export function destroyCarPhysics(physics: CarPhysics): void {
  Composite.clear(physics.engine.world, false, true);
  Engine.clear(physics.engine);
  physics.cars.clear();
}

/**
 * How far car bodies may overlap before matter pushes them apart. Its default (0.05) suits bodies
 * about twice the cars' size.
 */
const CAR_SLOP = 0.0225;

/** A car body (players' and computer cars alike) in the world, at a snapshot. */
export function createCarBody(physics: CarPhysics, label: string, snapshot: CarSnapshot): Matter.Body {
  const body = Bodies.rectangle(snapshot.x, snapshot.y, CAR_LENGTH, CAR_WIDTH, {
    // Drag, grip and top speed are forces from driveCar
    frictionAir: 0,
    friction: 0.05,
    restitution: CAR_RESTITUTION,
    slop: CAR_SLOP,
    label,
  });
  writeCar(body, snapshot);
  Composite.add(physics.engine.world, body);
  return body;
}

/** Put a player's car in the world at a snapshot (replacing the one it had). */
export function placeCar(physics: CarPhysics, id: string, snapshot: CarSnapshot): Matter.Body {
  removeCarBody(physics, id);
  const body = createCarBody(physics, `car:${id}`, snapshot);
  physics.cars.set(id, body);
  return body;
}

export function removeCarBody(physics: CarPhysics, id: string): void {
  const body = physics.cars.get(id);
  if (!body) return;
  Composite.remove(physics.engine.world, body);
  physics.cars.delete(id);
}

const scratchControls: CarControls = { steer: 0, throttle: 0, brake: false };

/**
 * Apply one physics step's driving forces to every player car (call right before
 * `Engine.update`). Cars without an input coast. A wanted direction behind the car brakes, then
 * backs up (`resolveDriverControls`); obstacle cars don't reverse.
 */
export function drivePlayerCars(
  physics: CarPhysics,
  inputs: ReadonlyMap<string, CarInput>,
  topSpeedAt: TopSpeedAt,
  dtMs: number,
): void {
  for (const [id, body] of physics.cars) {
    const input = inputs.get(id);
    const forward = body.velocity.x * Math.cos(body.angle) + body.velocity.y * Math.sin(body.angle);
    const controls = input ? resolveDriverControls(body.angle, forward, input, scratchControls) : undefined;
    driveCar(body, controls, topSpeedAt(body), dtMs);
  }
}

/** Advance the world by one input tick: `subSteps` physics steps of `subDtMs`, driving every car. */
export function stepCarPhysics(
  physics: CarPhysics,
  inputs: ReadonlyMap<string, CarInput>,
  topSpeedAt: TopSpeedAt,
  subSteps: number,
  subDtMs: number,
): void {
  for (let i = 0; i < subSteps; i++) {
    drivePlayerCars(physics, inputs, topSpeedAt, subDtMs);
    Engine.update(physics.engine, subDtMs);
  }
}

export function readCar(body: Matter.Body, out: CarSnapshot = { x: 0, y: 0, angle: 0, vx: 0, vy: 0, av: 0 }): CarSnapshot {
  out.x = body.position.x;
  out.y = body.position.y;
  out.angle = body.angle;
  out.vx = body.velocity.x;
  out.vy = body.velocity.y;
  out.av = body.angularVelocity;
  return out;
}

export function writeCar(body: Matter.Body, snapshot: CarSnapshot): void {
  Body.setPosition(body, { x: snapshot.x, y: snapshot.y });
  Body.setAngle(body, snapshot.angle);
  Body.setVelocity(body, { x: snapshot.vx, y: snapshot.vy });
  Body.setAngularVelocity(body, snapshot.av);
}
