import Matter from "matter-js";
import { CAR_RESTITUTION } from "./constants.js";
import type { CarDesign } from "./car-design.js";
import { DEFAULT_CAR_DESIGN, frontDesign, isCombination, setCarDesignOf, type CarModel } from "./designs.js";
import { resolveDriverControls, type CarControls, type CarInput } from "./controls.js";
import { driveCar } from "./handling.js";

const { Bodies, Body, Composite, Constraint, Engine } = Matter;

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

/**
 * A player car's trailer (placed from a combination, `placeCar`): its own body, pinned to the
 * car's hitch by its kingpin (`pin`, a matter constraint), never colliding with the car (a shared
 * non-colliding group), swinging at most `maxAngle` either way from straight behind it.
 */
export interface CarTrailer {
  body: Matter.Body;
  pin: Matter.Constraint;
  maxAngle: number;
}

export interface CarPhysics {
  engine: Matter.Engine;
  /** Player car bodies by player id. */
  cars: Map<string, Matter.Body>;
  /** The trailers of the player cars that tow one, by the car's player id. */
  trailers: Map<string, CarTrailer>;
}

/**
 * The share of its top speed the car with this body may drive where it is now: 1 on road, less on
 * dirt (`DIRT_SPEED_FACTOR`). Each car's top speed is its design's.
 */
export type SpeedFactorAt = (body: Matter.Body) => number;

/** matter's default (2) lets a heavy trailer stretch its pin; nothing else uses constraints. */
const CONSTRAINT_ITERATIONS = 4;

export function createCarPhysics(): CarPhysics {
  const engine = Engine.create({ gravity: { x: 0, y: 0, scale: 0 }, constraintIterations: CONSTRAINT_ITERATIONS });
  return { engine, cars: new Map(), trailers: new Map() };
}

export function destroyCarPhysics(physics: CarPhysics): void {
  Composite.clear(physics.engine.world, false, true);
  Engine.clear(physics.engine);
  physics.cars.clear();
  physics.trailers.clear();
}

/**
 * How far car bodies may overlap before matter pushes them apart. Its default (0.05) suits bodies
 * about twice the cars' size.
 */
const CAR_SLOP = 0.0225;

/**
 * A car body (players' and computer cars alike) in the world, at a snapshot, made from a design
 * (`car-design.ts`; default: today's car): its rectangle and density, with the center of mass moved
 * to the design's (the body's `position`, which snapshots hold, is the center of mass; the inertia
 * grows by the parallel-axis term). `driveCar` reads the design back (`carDesignOf`).
 */
export function createCarBody(
  physics: CarPhysics, label: string, snapshot: CarSnapshot, design: CarDesign = DEFAULT_CAR_DESIGN,
): Matter.Body {
  const body = Bodies.rectangle(0, 0, design.length, design.width, {
    // Drag, grip and top speed are forces from driveCar
    frictionAir: 0,
    friction: 0.05,
    restitution: CAR_RESTITUTION,
    slop: CAR_SLOP,
    density: design.density,
    label,
  });
  const { x, y } = design.centerOfMass;
  if (x !== 0 || y !== 0) {
    Body.setCentre(body, { x, y }, true);
    // matter keeps `_inertiaScale` (4) × the true moment: the same scale for the parallel-axis term
    Body.setInertia(body, body.inertia + 4 * body.mass * (x * x + y * y));
  }
  setCarDesignOf(body, design);
  writeCar(body, snapshot);
  Composite.add(physics.engine.world, body);
  return body;
}

/**
 * A point on a design's centerline (`x` from its rectangle's center) as an offset from its center
 * of mass (the body's position), turned by `angle`.
 */
export function centerlineOffset(design: CarDesign, x: number, angle: number): { x: number; y: number } {
  const lx = x - design.centerOfMass.x;
  const ly = -design.centerOfMass.y;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return { x: lx * cos - ly * sin, y: lx * sin + ly * cos };
}

/** The model each player car body was placed from (`placeCar`; `writeCarState` re-places a car whose model changed). */
const bodyModels = new WeakMap<Matter.Body, CarModel>();

/**
 * Put a player's car in the world at a snapshot (replacing the one it had, and its trailer), made
 * from a model: a design, or a combination (`designs.ts`): its car at the snapshot, its trailer
 * straight behind, the kingpin on the hitch, moving with the hitch. Returns the car's body.
 */

export function placeCar(
  physics: CarPhysics, id: string, snapshot: CarSnapshot, model: CarModel = DEFAULT_CAR_DESIGN,
): Matter.Body {
  removeCarBody(physics, id);
  const design = frontDesign(model);
  const body = createCarBody(physics, `car:${id}`, snapshot, design);
  physics.cars.set(id, body);
  bodyModels.set(body, model);
  if (isCombination(model)) attachTrailer(physics, id, body, design, model.trailer, model.maxAngle);
  return body;
}

/** A trailer straight behind its car, its kingpin on the hitch, moving with the hitch. */
function trailerBehind(car: Matter.Body, design: CarDesign, trailerDesign: CarDesign): CarSnapshot {
  const angle = car.angle;
  const pointA = centerlineOffset(design, design.hitch.x, angle);
  const pointB = centerlineOffset(trailerDesign, trailerDesign.kingpin.x, angle);
  // The hitch's velocity (v + ω × r), which the trailer moves with
  const av = car.angularVelocity;
  return {
    x: car.position.x + pointA.x - pointB.x,
    y: car.position.y + pointA.y - pointB.y,
    angle,
    vx: car.velocity.x - av * pointA.y,
    vy: car.velocity.y + av * pointA.x,
    av: 0,
  };
}

/**
 * Put a car's trailer (if it tows one) straight behind it again, moving with the hitch: after the car
 * was moved directly (`writeCar`), e.g. car-roquelike's running start.
 */
export function alignTrailer(physics: CarPhysics, id: string): void {
  const car = physics.cars.get(id);
  const trailer = physics.trailers.get(id);
  const model = car && bodyModels.get(car);
  if (!trailer || !model || !isCombination(model)) return;
  writeCar(trailer.body, trailerBehind(car, model.car, model.trailer));
}

function attachTrailer(
  physics: CarPhysics, id: string, car: Matter.Body, design: CarDesign, trailerDesign: CarDesign, maxAngle: number,
): void {
  // matter's constraint points are offsets from the bodies' positions, turned as the bodies are now
  const pointA = centerlineOffset(design, design.hitch.x, car.angle);
  const pointB = centerlineOffset(trailerDesign, trailerDesign.kingpin.x, car.angle);
  const body = createCarBody(physics, `trailer:${id}`, trailerBehind(car, design, trailerDesign), trailerDesign);
  // The car and its trailer never collide (a negative group of their own)
  const group = Body.nextGroup(true);
  car.collisionFilter.group = group;
  body.collisionFilter.group = group;
  const pin = Constraint.create({
    bodyA: car, pointA, bodyB: body, pointB, length: 0, stiffness: 1, damping: 0, label: `hitch:${id}`,
  });
  Composite.add(physics.engine.world, pin);
  physics.trailers.set(id, { body, pin, maxAngle });
}

export function removeCarBody(physics: CarPhysics, id: string): void {
  const trailer = physics.trailers.get(id);
  if (trailer) {
    Composite.remove(physics.engine.world, trailer.pin);
    Composite.remove(physics.engine.world, trailer.body);
    physics.trailers.delete(id);
  }
  const body = physics.cars.get(id);
  if (!body) return;
  Composite.remove(physics.engine.world, body);
  physics.cars.delete(id);
}

/**
 * How hard the swing limit pushes a trailer back once past it: this share of the excess angle per
 * step (the rest of the stop is taking away the relative spin that swings it further).
 */
const HITCH_LIMIT_PUSH = 0.2;

const wrapAngle = (angle: number) => Math.atan2(Math.sin(angle), Math.cos(angle));

/** The trailer's angle from straight behind its car (+ = turned clockwise on screen relative to it). */
export const trailerSwing = (car: Matter.Body, trailer: CarTrailer): number => wrapAngle(trailer.body.angle - car.angle);

/**
 * Keep a trailer within its swing limit (call right before `Engine.update`): when this step's
 * relative spin would take it past the limit, an equal and opposite angular impulse on car and
 * trailer takes away the part that does (already past it: turns it back by `HITCH_LIMIT_PUSH` of
 * the excess). Nothing while it swings freely within the limit.
 */
export function limitTrailerSwing(car: Matter.Body, trailer: CarTrailer): void {
  const { body } = trailer;
  const relative = trailerSwing(car, trailer);
  const spin = body.angularVelocity - car.angularVelocity;
  const side = Math.sign(relative + spin);
  const excess = Math.abs(relative) - trailer.maxAngle;
  // The angle to end this step at: the limit, or back toward it from past it
  const target = excess > 0 && Math.sign(relative) === side
    ? relative - side * excess * HITCH_LIMIT_PUSH
    : side * trailer.maxAngle;
  const wanted = target - relative;
  // Only ever hold it back at the limit, never swing it
  if (side * spin <= side * wanted) return;
  const resistance = body.inverseInertia + car.inverseInertia;
  if (!(resistance > 0)) return;
  const impulse = (wanted - spin) / resistance;
  Body.setAngularVelocity(body, body.angularVelocity + impulse * body.inverseInertia);
  Body.setAngularVelocity(car, car.angularVelocity - impulse * car.inverseInertia);
}

const scratchControls: CarControls = { steer: 0, throttle: 0, brake: false };

/**
 * Apply one physics step's driving forces to every player car (call right before
 * `Engine.update`). Cars without an input coast. A wanted direction behind the car brakes, then
 * backs up (`resolveDriverControls`); obstacle cars don't reverse. A trailer rolls with its car's
 * controls (its steering axles steer, it brakes with the car, no engine) and is kept within its swing.
 */
export function drivePlayerCars(
  physics: CarPhysics,
  inputs: ReadonlyMap<string, CarInput>,
  speedFactorAt: SpeedFactorAt,
  dtMs: number,
): void {
  for (const [id, body] of physics.cars) {
    const input = inputs.get(id);
    const forward = body.velocity.x * Math.cos(body.angle) + body.velocity.y * Math.sin(body.angle);
    const controls = input ? resolveDriverControls(body.angle, forward, input, scratchControls) : undefined;
    driveCar(body, controls, speedFactorAt(body), dtMs);
    const trailer = physics.trailers.get(id);
    if (trailer) {
      driveCar(trailer.body, controls, speedFactorAt(trailer.body), dtMs, true);
      limitTrailerSwing(body, trailer);
    }
  }
}

/** Advance the world by one input tick: `subSteps` physics steps of `subDtMs`, driving every car. */
export function stepCarPhysics(
  physics: CarPhysics,
  inputs: ReadonlyMap<string, CarInput>,
  speedFactorAt: SpeedFactorAt,
  subSteps: number,
  subDtMs: number,
): void {
  for (let i = 0; i < subSteps; i++) {
    drivePlayerCars(physics, inputs, speedFactorAt, subDtMs);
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

/**
 * A trailer's full dynamic state as plain numbers, beside its car's in the replicated car (`t…`:
 * zeros for a car without one).
 */
export interface TrailerSnapshot {
  tx: number;
  ty: number;
  ta: number;
  tvx: number;
  tvy: number;
  tav: number;
}

/** A replicated car: its snapshot, the model it's made from (a `CAR_MODELS` name) and its trailer's snapshot. */
export interface CarState extends CarSnapshot, TrailerSnapshot {
  model: string;
}

/** Read a car (by id) and its trailer, if it tows one, into a replicated car. */
export function readCarState(physics: CarPhysics, id: string, out: CarState): void {
  const body = physics.cars.get(id);
  if (body) readCar(body, out);
  const trailer = physics.trailers.get(id)?.body;
  out.tx = trailer ? trailer.position.x : 0;
  out.ty = trailer ? trailer.position.y : 0;
  out.ta = trailer ? trailer.angle : 0;
  out.tvx = trailer ? trailer.velocity.x : 0;
  out.tvy = trailer ? trailer.velocity.y : 0;
  out.tav = trailer ? trailer.angularVelocity : 0;
}

/**
 * Make a car (by id) in the world match a replicated one (`readCarState`), placing it from its model
 * first if it isn't there yet or tows the wrong thing.
 */
export function writeCarState(physics: CarPhysics, id: string, state: CarState, model: CarModel): void {
  const body = physics.cars.get(id);
  if (!body || bodyModels.get(body) !== model) placeCar(physics, id, state, model);
  else writeCar(body, state);
  const placed = physics.trailers.get(id);
  if (!placed) return;
  const t = placed.body;
  Body.setPosition(t, { x: state.tx, y: state.ty });
  Body.setAngle(t, state.ta);
  Body.setVelocity(t, { x: state.tvx, y: state.tvy });
  Body.setAngularVelocity(t, state.tav);
}
