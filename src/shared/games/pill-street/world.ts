import Matter from "matter-js";
import {
  BACK_WALL_Y, FACING_MIN_INPUT, FIELD_DEPTH, FIELD_WIDTH, MATTER_BASE_DELTA_MS, PILL_RADIUS, WALK_ACCEL, WALK_DECEL,
  WALK_SPEED,
} from "./constants.js";

const { Bodies, Body, Composite, Engine } = Matter;

/**
 * pill-street's simulation: a top-down matter world (no gravity) with one circle body per pill
 * (its footprint), the field's walls and the props' footprints as static bodies. Pills walk: the
 * stick sets the wanted ground velocity, reached at `WALK_ACCEL` (stopping at `WALK_DECEL`). Pure: a
 * function of (world, inputs, step size), run identically by the server and the client's prediction.
 */

/** Something standing on the field: a box, by its footprint (center, width × depth) and height. */
export interface Prop {
  x: number;
  y: number;
  /** Footprint along x and along the depth axis, field units. */
  width: number;
  depth: number;
  /** Height above the ground, screen pixels (the projection doesn't scale height). */
  height: number;
  kind: "crate" | "bench" | "post";
}

/** The field's props (fixed for now): crates, a bench and a lamp post to walk around and behind. */
export const PROPS: readonly Prop[] = [
  { x: 330, y: 700, width: 120, depth: 120, height: 92, kind: "crate" },
  { x: 470, y: 770, width: 84, depth: 84, height: 64, kind: "crate" },
  { x: 1450, y: 620, width: 380, depth: 64, height: 44, kind: "bench" },
  { x: 1610, y: 1420, width: 130, depth: 130, height: 104, kind: "crate" },
  { x: 290, y: 1480, width: 104, depth: 104, height: 76, kind: "crate" },
  { x: 960, y: 1820, width: 44, depth: 44, height: 230, kind: "post" },
];

/** A pill's full dynamic state as plain numbers (what the server replicates). */
export interface PillSnapshot {
  x: number;
  y: number;
  /** Velocity in matter units (field units per 1000/60 ms). */
  vx: number;
  vy: number;
  /** The way it faces on the ground, radians (0 = +x, π/2 = towards the viewer). */
  facing: number;
}

/** A pill's input for one tick: the ground direction to walk in, length = speed share (0..1). */
export interface PillInput {
  x: number;
  y: number;
}

export interface PillWorld {
  engine: Matter.Engine;
  /** Pill bodies by id (player id, or a CPU's). */
  pills: Map<string, Matter.Body>;
  /** Each pill's facing (radians), by id. */
  facing: Map<string, number>;
}

/** Walls this thick go round the walkable ground. */
const WALL_THICKNESS = 400;

/** A static wall's footprint: an axis-aligned rectangle by its center and size (field units). */
export interface WallRect {
  x: number;
  y: number;
  width: number;
  depth: number;
}

/** Thick walls round a rectangle of walkable ground (its inner edges on the rectangle's edges). */
export function wallsAround(left: number, top: number, right: number, bottom: number, t = WALL_THICKNESS): WallRect[] {
  const cx = (left + right) / 2;
  const cy = (top + bottom) / 2;
  const w = right - left;
  const d = bottom - top;
  return [
    { x: cx, y: top - t / 2, width: w + 2 * t, depth: t },
    { x: cx, y: bottom + t / 2, width: w + 2 * t, depth: t },
    { x: left - t / 2, y: cy, width: t, depth: d + 2 * t },
    { x: right + t / 2, y: cy, width: t, depth: d + 2 * t },
  ];
}

/** pill-street's walls: the back wall's front face at `BACK_WALL_Y`, the street's bottom edge, the sides. */
export const streetWalls = (): WallRect[] => wallsAround(0, BACK_WALL_Y, FIELD_WIDTH, FIELD_DEPTH);

/** Where each seat stands at the start: two rows of four in the middle of the street. */
export function spawnPoint(seat: number): PillSnapshot {
  const column = seat % 4;
  const row = Math.floor(seat / 4) % 2;
  return {
    x: 600 + column * 240 + row * 120,
    y: 1020 + row * 220,
    vx: 0,
    vy: 0,
    // Everyone starts facing the viewer
    facing: Math.PI / 2,
  };
}

/**
 * A pill world with `props` (default: the street's) and static `walls` (default: round the street;
 * other games give their own ground's).
 */
export function createPillWorld(props: readonly Prop[] = PROPS, wallRects: readonly WallRect[] = streetWalls()): PillWorld {
  const engine = Engine.create({ gravity: { x: 0, y: 0, scale: 0 } });
  const walls = wallRects.map(w => Bodies.rectangle(w.x, w.y, w.width, w.depth, { isStatic: true, label: "wall" }));
  const propBodies = props.map(prop =>
    Bodies.rectangle(prop.x, prop.y, prop.width, prop.depth, { isStatic: true, label: `prop:${prop.kind}` }));
  Composite.add(engine.world, [...walls, ...propBodies]);
  return { engine, pills: new Map(), facing: new Map() };
}

export function destroyPillWorld(world: PillWorld): void {
  Composite.clear(world.engine.world, false, true);
  Engine.clear(world.engine);
  world.pills.clear();
  world.facing.clear();
}

/** Put a pill in the world at a snapshot (replacing the one it had). */
export function placePill(world: PillWorld, id: string, snapshot: PillSnapshot): Matter.Body {
  removePill(world, id);
  const body = Bodies.circle(snapshot.x, snapshot.y, PILL_RADIUS, {
    // Walking is velocity control: no drag, no bounce, no sticking to walls
    frictionAir: 0,
    friction: 0,
    frictionStatic: 0,
    restitution: 0,
    label: `pill:${id}`,
  });
  // A footprint never spins
  Body.setInertia(body, Infinity);
  Composite.add(world.engine.world, body);
  world.pills.set(id, body);
  writePill(world, id, snapshot);
  return body;
}

export function removePill(world: PillWorld, id: string): void {
  const body = world.pills.get(id);
  if (!body) { return; }
  Composite.remove(world.engine.world, body);
  world.pills.delete(id);
  world.facing.delete(id);
}

export function writePill(world: PillWorld, id: string, snapshot: PillSnapshot): void {
  const body = world.pills.get(id);
  if (!body) { return; }
  Body.setPosition(body, { x: snapshot.x, y: snapshot.y });
  Body.setVelocity(body, { x: snapshot.vx, y: snapshot.vy });
  Body.setAngle(body, 0);
  Body.setAngularVelocity(body, 0);
  world.facing.set(id, snapshot.facing);
}

export function readPill(world: PillWorld, id: string, out: PillSnapshot = { x: 0, y: 0, vx: 0, vy: 0, facing: 0 }): PillSnapshot {
  const body = world.pills.get(id);
  out.x = body.position.x;
  out.y = body.position.y;
  out.vx = body.velocity.x;
  out.vy = body.velocity.y;
  out.facing = world.facing.get(id) ?? 0;
  return out;
}

/** An input's direction, at most length 1 (anything not a finite number = 0). */
function clampInput(input: PillInput | undefined, out: PillInput): PillInput {
  const x = Number.isFinite(input?.x) ? input.x : 0;
  const y = Number.isFinite(input?.y) ? input.y : 0;
  const length = Math.hypot(x, y);
  out.x = length > 1 ? x / length : x;
  out.y = length > 1 ? y / length : y;
  return out;
}

const scratchInput: PillInput = { x: 0, y: 0 };

/** How a pill walks: full-stick speed, and how fast it gets there / stops (field units per second, per second²). */
export interface WalkTuning {
  speed: number;
  accel: number;
  decel: number;
}

/** pill-street's walking. */
export const STREET_WALK: WalkTuning = { speed: WALK_SPEED, accel: WALK_ACCEL, decel: WALK_DECEL };

/**
 * One physics step's walking for one pill (before `Engine.update`): its velocity moves towards the
 * wanted one by at most the step's acceleration (deceleration while slowing down), and it turns to
 * face the stick at once (the client smooths the turn on screen). `tuning`: the street's by default.
 */
export function walkPill(world: PillWorld, id: string, body: Matter.Body, input: PillInput | undefined, dtMs: number,
  tuning: WalkTuning = STREET_WALK): void {
  const wanted = clampInput(input, scratchInput);
  // Field units per second → matter's velocity unit
  const perStep = MATTER_BASE_DELTA_MS / 1000;
  const targetX = wanted.x * tuning.speed * perStep;
  const targetY = wanted.y * tuning.speed * perStep;
  const dx = targetX - body.velocity.x;
  const dy = targetY - body.velocity.y;
  const change = Math.hypot(dx, dy);
  if (change > 0) {
    const slowing = Math.hypot(targetX, targetY) < Math.hypot(body.velocity.x, body.velocity.y);
    // Velocity change allowed this step, in matter units
    const limit = (slowing ? tuning.decel : tuning.accel) * (dtMs / 1000) * perStep;
    const k = change > limit ? limit / change : 1;
    Body.setVelocity(body, { x: body.velocity.x + dx * k, y: body.velocity.y + dy * k });
  }
  if (Math.hypot(wanted.x, wanted.y) >= FACING_MIN_INPUT) { world.facing.set(id, Math.atan2(wanted.y, wanted.x)); }
}

/** Advance the world by one input tick: `subSteps` physics steps of `subDtMs`, every pill walking. */
export function stepPillWorld(
  world: PillWorld,
  inputs: ReadonlyMap<string, PillInput>,
  subSteps: number,
  subDtMs: number,
): void {
  for (let i = 0; i < subSteps; i++) {
    for (const [id, body] of world.pills) { walkPill(world, id, body, inputs.get(id), subDtMs); }
    Engine.update(world.engine, subDtMs);
    // Collisions may give a footprint some spin or overlap velocity; it never turns
    for (const body of world.pills.values()) { if (body.angle !== 0) { Body.setAngle(body, 0); } }
  }
}

/** A pill's ground speed, field units per second. */
export const pillSpeed = (body: Matter.Body): number =>
  Math.hypot(body.velocity.x, body.velocity.y) * 1000 / MATTER_BASE_DELTA_MS;
