import type Matter from "matter-js";
import { isOnRoad } from "../../../shared/games/car-arena-race/arena.js";
import { worldToBuilding } from "../../../shared/games/car-arena-race/building.js";
import { CIRCLE_RADIUS, type Point } from "../../../shared/games/car-arena-race/circles.js";
import type { ArenaMap } from "../../../shared/games/car-arena-race/map.js";
import {
  CAR_BRAKE, CAR_FORWARD_CONE, CAR_LENGTH, CAR_MAX_SPEED, CAR_REVERSE_CONE, CAR_REVERSING_SPEED, CAR_TURN_RATE, CAR_WIDTH,
  DIRT_SPEED_FACTOR,
} from "../../../shared/games/cars/constants.js";
import { clamp, type CarInput } from "../../../shared/games/cars/controls.js";

/**
 * car-arena-race's CPU drivers (server only; the room's "Fill with CPUs" setting puts one in every
 * seat no player takes). A CPU drives like a player, through a `CarInput`, so clients predict it
 * like any other car (`Car.inX` / `inY`).
 *
 * What it aims for (`cpuTarget`): in danger, the orange circle (else it loses a life); otherwise
 * the green one (whoever gets there first puts everyone else in danger).
 *
 * How it gets there: the cheapest path on a grid over the screen (`NavGrid`: buildings are walls,
 * dirt costs more than road, as cars drive half as fast on it, and cells by a wall cost a little
 * more, so paths keep to the middle of streets), re-planned every `REPLAN_TICKS` and pulled tight
 * into straight legs wherever the way is clear (`NavGrid.clear`, on a finer mask of the buildings).
 * It steers at the furthest point along the path it can see (up to a lookahead that grows with
 * speed), and plans its speed: each corner ahead allows a speed from how sharp it is and how much
 * room there is around it, and it brakes in time for the slowest one (`CpuDriver.allowedSpeed`).
 * Pinned against something, it backs out (turning its nose toward the path), then tries again.
 */

/** Grid cell size (world units = pixels). */
const CELL = 30;
/** The finer mask used for line-of-sight checks. */
const FINE = 6;
/** The grid covers the fixed screen plus this much all round (cars may leave it a little). */
const GRID_MARGIN = 120;
const HALF_WIDTH = 960 + GRID_MARGIN;
const HALF_HEIGHT = 540 + GRID_MARGIN;
/** Cells this close to a building are walls too (a car's half length, and a bit). */
const BUILDING_CLEARANCE = CAR_LENGTH * 0.5 + 8;
/** A straight leg keeps the car's center this far from buildings (half its diagonal, and a bit). */
const SIGHT_CLEARANCE = Math.hypot(CAR_LENGTH, CAR_WIDTH) / 2 + 2;
/** Cost of a cell on dirt, relative to road. */
const DIRT_COST = 2;
/** Extra cost of a cell right by a wall (fading out over `WALL_NEAR` px), so paths keep off walls. */
const WALL_NEAR_COST = 0.6;
const WALL_NEAR = 2 * CELL;
const REPLAN_TICKS = 10;
/** A goal in a wall: open cells this many cells around it are tried instead (a circle's radius, about). */
const GOAL_SEARCH = 2;
/** Steer at the furthest visible point along the path up to this far (+ `LOOKAHEAD_PER_SPEED` × speed). */
const LOOKAHEAD_MIN = 45;
const LOOKAHEAD_PER_SPEED = 22;
/** A straight leg may start by a building (`clear`) if it leaves its clearance within this distance. */
const LEAVE_WALL_DISTANCE = SIGHT_CLEARANCE * 1.5;
/** Corners further than this along the path don't limit the speed yet. */
const SPEED_HORIZON = 450;
/** Deceleration (per physics step²) the speed plan counts on when braking (a share of `CAR_BRAKE`). */
const PLAN_DECEL = CAR_BRAKE * 0.4;
/** How the room around a corner turns into a radius the car may take it at. */
const ROOM_RADIUS = 0.25;
/** The speed plan never asks for less than this (units per physics step). */
const MIN_CORNER_SPEED = 1.6;
/** Brake once this much faster than the plan allows. */
const BRAKE_MARGIN = 0.4;
/** Room beyond this counts as open ground. */
const MAX_ROOM = 400;
/** Lowest throttle it drives with (slower than this, it barely moves). */
const MIN_THROTTLE = 0.25;
/**
 * Backing up: from standing (or slow), with where it is going more than `REVERSE_FROM` off its nose
 * and less than `TIGHT_ROOM` px of room (no room to turn round forward), until it is less than
 * `REVERSE_UNTIL` off.
 */
const REVERSE_FROM = (115 * Math.PI) / 180;
const REVERSE_UNTIL = (60 * Math.PI) / 180;
const TIGHT_ROOM = 50;
const REVERSE_MAX_ENTRY = 1;
/** Below this speed (units per physics step) for `STUCK_TICKS`, it's stuck. */
const STUCK_SPEED = 0.3;
const STUCK_TICKS = 18;
/** Backing out: this long, then forward again (or a random way, if backing out got stuck too). */
const BACK_OUT_TICKS = 22;
const UNSTICK_TICKS = 18;

/** Movement costs per map: walls (Infinity), road (1) and dirt. Built once per map. */
export class NavGrid {
  readonly cols = Math.ceil((2 * HALF_WIDTH) / CELL);
  readonly rows = Math.ceil((2 * HALF_HEIGHT) / CELL);
  readonly cost: Float32Array;
  /** Per cell: distance (px, roughly) from its center to the nearest wall cell's. */
  readonly wallDistance: Float32Array;
  private readonly fineCols = Math.ceil((2 * HALF_WIDTH) / FINE);
  private readonly fineRows = Math.ceil((2 * HALF_HEIGHT) / FINE);
  /** Per cell: 1 road, 0 dirt. */
  private readonly road: Uint8Array;
  /** Per fine cell: 1 too close to a building for a car's center. */
  private readonly fine: Uint8Array;

  constructor(map: ArenaMap) {
    const buildings = map.buildings ?? [];
    const inBuilding = (x: number, y: number, clearance: number) => buildings.some(building => {
      const { u, v } = worldToBuilding(building, x, y);
      return Math.abs(u) <= building.width / 2 + clearance && Math.abs(v) <= building.height / 2 + clearance;
    });
    const n = this.cols * this.rows;
    this.cost = new Float32Array(n);
    this.road = new Uint8Array(n);
    const wall = new Uint8Array(n);
    for (let cell = 0; cell < n; cell++) {
      const { x, y } = this.center(cell);
      wall[cell] = inBuilding(x, y, BUILDING_CLEARANCE) ? 1 : 0;
    }
    this.wallDistance = distanceField(wall, this.cols, this.rows);
    for (let cell = 0; cell < n; cell++) {
      if (wall[cell]) {
        this.cost[cell] = Infinity;
        continue;
      }
      const { x, y } = this.center(cell);
      const near = Math.max(0, 1 - this.wallDistance[cell] / WALL_NEAR);
      const road = isOnRoad(map, x, y);
      this.road[cell] = road ? 1 : 0;
      this.cost[cell] = (road ? 1 : DIRT_COST) + WALL_NEAR_COST * near;
    }
    // Each building marks the fine cells in reach of it (its bounding box, then the exact check)
    this.fine = new Uint8Array(this.fineCols * this.fineRows);
    for (const building of buildings) {
      const reach = Math.hypot(building.width, building.height) / 2 + SIGHT_CLEARANCE;
      const col0 = Math.max(0, Math.floor((building.x - reach + HALF_WIDTH) / FINE));
      const col1 = Math.min(this.fineCols - 1, Math.floor((building.x + reach + HALF_WIDTH) / FINE));
      const row0 = Math.max(0, Math.floor((building.y - reach + HALF_HEIGHT) / FINE));
      const row1 = Math.min(this.fineRows - 1, Math.floor((building.y + reach + HALF_HEIGHT) / FINE));
      for (let row = row0; row <= row1; row++) {
        for (let col = col0; col <= col1; col++) {
          const { u, v } = worldToBuilding(building, -HALF_WIDTH + (col + 0.5) * FINE, -HALF_HEIGHT + (row + 0.5) * FINE);
          if (Math.abs(u) <= building.width / 2 + SIGHT_CLEARANCE && Math.abs(v) <= building.height / 2 + SIGHT_CLEARANCE) {
            this.fine[row * this.fineCols + col] = 1;
          }
        }
      }
    }
  }

  center(cell: number): Point {
    return {
      x: -HALF_WIDTH + ((cell % this.cols) + 0.5) * CELL,
      y: -HALF_HEIGHT + (Math.floor(cell / this.cols) + 0.5) * CELL,
    };
  }

  /** The cell a point is in (clamped onto the grid). */
  cellAt(x: number, y: number): number {
    const col = Math.max(0, Math.min(this.cols - 1, Math.floor((x + HALF_WIDTH) / CELL)));
    const row = Math.max(0, Math.min(this.rows - 1, Math.floor((y + HALF_HEIGHT) / CELL)));
    return row * this.cols + col;
  }

  /** The ground at a point: 0 road, 1 dirt (both per grid cell), 2 too close to a building (fine mask; off the grid: dirt). */
  ground(x: number, y: number): number {
    const col = Math.floor((x + HALF_WIDTH) / FINE);
    const row = Math.floor((y + HALF_HEIGHT) / FINE);
    if (col < 0 || row < 0 || col >= this.fineCols || row >= this.fineRows) return 1;
    if (this.fine[row * this.fineCols + col]) return 2;
    return this.road[this.cellAt(x, y)] ? 0 : 1;
  }

  /** Room (px, roughly) around a point: the distance from it to the nearest wall cell. */
  room(x: number, y: number): number {
    return Math.min(MAX_ROOM, this.wallDistance[this.cellAt(x, y)]);
  }

  /**
   * Whether a car can drive straight from `a` to `b`: no building in the way and, unless
   * `dirtOk`, no dirt either (a leg that leaves the road is only fine where the path did).
   */
  clear(a: Point, b: Point, dirtOk: boolean): boolean {
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    const steps = Math.max(1, Math.ceil(length / (FINE * 0.75)));
    // Starting by a building (a car scraping along it) is fine as long as the way leads out of it soon
    let leaving = this.ground(a.x, a.y) === 2;
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const ground = this.ground(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t);
      if (ground === 2) {
        if (!leaving || length * t > LEAVE_WALL_DISTANCE) return false;
        continue;
      }
      leaving = false;
      if (ground === 1 && !dirtOk) return false;
    }
    return true;
  }

  /**
   * The cheapest path (A*, 8 neighbours, no cutting past wall corners) from `from` to `to`, as cell
   * centers ending at `to` itself. Undefined if there is none. Starting in a wall is allowed; a `to` in a wall
   * (a circle by a building) is reached through the nearest open cell within `GOAL_SEARCH` cells of it.
   * With `nearest`, an unreachable `to` gets the path to the reachable cell nearest to it instead.
   */
  path(from: Point, to: Point, nearest = false): Point[] | undefined {
    const start = this.cellAt(from.x, from.y);
    let goal = this.openCellNear(to) ?? (nearest ? this.cellAt(to.x, to.y) : undefined);
    if (goal === undefined) return undefined;
    const goalCenter = this.center(goal);
    const n = this.cols * this.rows;
    const g = new Float32Array(n).fill(Infinity);
    const parent = new Int32Array(n).fill(-1);
    const closed = new Uint8Array(n);
    const heap = new MinHeap();
    const h = (cell: number) => {
      const c = this.center(cell);
      return Math.hypot(c.x - goalCenter.x, c.y - goalCenter.y) / CELL;
    };
    g[start] = 0;
    heap.push(start, h(start));
    let closest = start;
    let closestH = h(start);
    while (heap.size > 0) {
      const cell = heap.pop();
      if (closed[cell]) continue;
      closed[cell] = 1;
      if (cell === goal) break;
      const hCell = h(cell);
      if (hCell < closestH) {
        closestH = hCell;
        closest = cell;
      }
      const col = cell % this.cols;
      const row = Math.floor(cell / this.cols);
      for (let dr = -1; dr <= 1; dr++) {
        for (let dc = -1; dc <= 1; dc++) {
          if (dr === 0 && dc === 0) continue;
          const r = row + dr;
          const c = col + dc;
          if (r < 0 || c < 0 || r >= this.rows || c >= this.cols) continue;
          const next = r * this.cols + c;
          const cost = this.cost[next];
          if (cost === Infinity || closed[next]) continue;
          if (dr !== 0 && dc !== 0 && (this.cost[row * this.cols + c] === Infinity || this.cost[r * this.cols + col] === Infinity)) continue;
          const tentative = g[cell] + cost * (dr !== 0 && dc !== 0 ? Math.SQRT2 : 1);
          if (tentative < g[next]) {
            g[next] = tentative;
            parent[next] = cell;
            heap.push(next, tentative + h(next));
          }
        }
      }
    }
    const reached = g[goal] !== Infinity;
    if (!reached && !nearest) return undefined;
    if (!reached) goal = closest;
    const cells: number[] = [];
    for (let cell = goal; cell !== -1; cell = parent[cell]) cells.push(cell);
    cells.reverse();
    const points = cells.map(cell => this.center(cell));
    if (reached) points[points.length - 1] = { x: to.x, y: to.y };
    return points;
  }

  /**
   * `path` pulled tight: from `from`, each leg goes straight to the furthest point of the path it
   * can (`clear`; over dirt only where the path between went over dirt too). Starts at `from`; `to`
   * out of reach: ends as near to it as the car can get.
   */
  smoothPath(from: Point, to: Point): Point[] | undefined {
    const raw = this.path(from, to, true);
    if (!raw) return undefined;
    const points = [{ x: from.x, y: from.y }, ...raw.slice(1)];
    const dirt = points.map(p => this.ground(p.x, p.y) !== 0);
    const out = [points[0]];
    let i = 0;
    while (i < points.length - 1) {
      let best = i + 1;
      let dirtSoFar = dirt[i] || dirt[i + 1];
      for (let j = i + 2; j < points.length; j++) {
        dirtSoFar ||= dirt[j];
        if (this.clear(points[i], points[j], dirtSoFar)) best = j;
      }
      out.push(points[best]);
      i = best;
    }
    return out;
  }

  /** The cell `to` is in, or if that's a wall the open cell nearest to `to` within `GOAL_SEARCH` cells (none: undefined). */
  openCellNear(to: Point): number | undefined {
    const cell = this.cellAt(to.x, to.y);
    if (this.cost[cell] !== Infinity) return cell;
    const col = cell % this.cols;
    const row = Math.floor(cell / this.cols);
    let best: number | undefined;
    let bestDistance = Infinity;
    for (let r = Math.max(0, row - GOAL_SEARCH); r <= Math.min(this.rows - 1, row + GOAL_SEARCH); r++) {
      for (let c = Math.max(0, col - GOAL_SEARCH); c <= Math.min(this.cols - 1, col + GOAL_SEARCH); c++) {
        const next = r * this.cols + c;
        if (this.cost[next] === Infinity) continue;
        const center = this.center(next);
        const distance = Math.hypot(center.x - to.x, center.y - to.y);
        if (distance < bestDistance) {
          bestDistance = distance;
          best = next;
        }
      }
    }
    return best;
  }
}

/** Distance (px) from each cell's center to the nearest wall cell's (two-pass chamfer); no walls: far. */
function distanceField(wall: Uint8Array, cols: number, rows: number): Float32Array {
  const d = new Float32Array(cols * rows);
  for (let i = 0; i < d.length; i++) d[i] = wall[i] ? 0 : 1e6;
  const diagonal = CELL * Math.SQRT2;
  const relax = (i: number, r: number, c: number, step: number) => {
    if (r < 0 || c < 0 || r >= rows || c >= cols) return;
    const via = d[r * cols + c] + step;
    if (via < d[i]) d[i] = via;
  };
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const i = r * cols + c;
      relax(i, r, c - 1, CELL); relax(i, r - 1, c, CELL); relax(i, r - 1, c - 1, diagonal); relax(i, r - 1, c + 1, diagonal);
    }
  }
  for (let r = rows - 1; r >= 0; r--) {
    for (let c = cols - 1; c >= 0; c--) {
      const i = r * cols + c;
      relax(i, r, c + 1, CELL); relax(i, r + 1, c, CELL); relax(i, r + 1, c + 1, diagonal); relax(i, r + 1, c - 1, diagonal);
    }
  }
  return d;
}

/** A binary min-heap of grid cells by priority. */
class MinHeap {
  private cells: number[] = [];
  private priorities: number[] = [];

  get size() { return this.cells.length; }

  push(cell: number, priority: number) {
    const { cells, priorities } = this;
    let i = cells.length;
    cells.push(cell);
    priorities.push(priority);
    while (i > 0) {
      const up = (i - 1) >> 1;
      if (priorities[up] <= priorities[i]) break;
      [cells[up], cells[i]] = [cells[i], cells[up]];
      [priorities[up], priorities[i]] = [priorities[i], priorities[up]];
      i = up;
    }
  }

  pop(): number {
    const { cells, priorities } = this;
    const top = cells[0];
    const lastCell = cells.pop();
    const lastPriority = priorities.pop();
    if (cells.length > 0) {
      cells[0] = lastCell;
      priorities[0] = lastPriority;
      let i = 0;
      for (;;) {
        const left = 2 * i + 1;
        const right = left + 1;
        let least = i;
        if (left < cells.length && priorities[left] < priorities[least]) least = left;
        if (right < cells.length && priorities[right] < priorities[least]) least = right;
        if (least === i) break;
        [cells[least], cells[i]] = [cells[i], cells[least]];
        [priorities[least], priorities[i]] = [priorities[i], priorities[least]];
        i = least;
      }
    }
    return top;
  }
}

/** The circles as the room state has them, and whether this CPU is in danger. */
export interface CpuView {
  green: Point | undefined;
  orange: Point | undefined;
  danger: boolean;
}

/** Where a CPU heads: the orange circle while in danger, else the green one (none: stay put). */
export function cpuTarget(view: CpuView): Point | undefined {
  return view.danger && view.orange ? view.orange : view.green;
}

const wrapAngle = (angle: number) => Math.atan2(Math.sin(angle), Math.cos(angle));

/** The speed (units per physics step) a corner turning by `turn` (radians) allows with `room` px around it. */
function cornerSpeed(turn: number, room: number): number {
  const sharpness = 1 - Math.cos(Math.min(Math.PI, Math.abs(turn)) / 2);
  if (sharpness < 1e-3) return Infinity;
  return Math.max(MIN_CORNER_SPEED, CAR_TURN_RATE * (ROOM_RADIUS * room) / sharpness);
}

/** One CPU car's driving: its plan and its input each tick. */
export class CpuDriver {
  private path: Point[] | undefined;
  private target: Point | undefined;
  private replanIn = 0;
  private stuckTicks = 0;
  private backOutTicks = 0;
  private unstickTicks = 0;
  private unstickDir: Point = { x: 0, y: 0 };
  /** Whether its last input backed up (stuck doing that: it gets out forward). */
  private backingUp = false;
  private backOutForward = false;

  /** `skill` (0..1]: its top throttle, so CPUs differ a little. */
  constructor(private grid: NavGrid, private random: () => number, private skill = 1) {}

  /** This tick's input for the CPU's car (`body`), into `out`. */
  drive(body: Matter.Body, view: CpuView, out: CarInput): CarInput {
    const target = cpuTarget(view);
    out.dirX = 0;
    out.dirY = 0;
    if (!target) {
      this.path = undefined;
      this.target = undefined;
      return out;
    }

    const { position, velocity, angle } = body;
    const speed = Math.hypot(velocity.x, velocity.y);
    const headingX = Math.cos(angle);
    const headingY = Math.sin(angle);
    if (this.backOutTicks > 0) {
      this.backOutTicks--;
      // Backing out stuck as well: try a random way instead
      if (this.backOutTicks < BACK_OUT_TICKS - 8 && speed < STUCK_SPEED) {
        this.backOutTicks = 0;
        this.unstickTicks = UNSTICK_TICKS;
        const turn = this.random() * 2 * Math.PI;
        this.unstickDir = { x: Math.cos(turn), y: Math.sin(turn) };
      } else {
        // The other way from how it got stuck: back, the rear swung away from where the path goes
        // (so the nose turns to it), or (stuck backing up) forward, turning toward it
        const aim = this.path ? this.aimPoint(position, speed) : target;
        const side = Math.sign(wrapAngle(Math.atan2(aim.y - position.y, aim.x - position.x) - angle)) || 1;
        const away = this.backOutForward ? angle + side * 0.8 : angle + Math.PI + side * 0.3;
        out.dirX = Math.cos(away);
        out.dirY = Math.sin(away);
        if (this.backOutTicks === 0) this.replanIn = 0;
        return out;
      }
    }
    if (this.unstickTicks > 0) {
      this.unstickTicks--;
      out.dirX = this.unstickDir.x;
      out.dirY = this.unstickDir.y;
      if (this.unstickTicks === 0) this.replanIn = 0;
      return out;
    }
    this.stuckTicks = speed < STUCK_SPEED ? this.stuckTicks + 1 : 0;
    if (this.stuckTicks >= STUCK_TICKS) {
      this.stuckTicks = 0;
      this.backOutTicks = BACK_OUT_TICKS;
      this.backOutForward = this.backingUp;
      return this.drive(body, view, out);
    }

    const targetMoved = !this.target || this.target.x !== target.x || this.target.y !== target.y;
    if (targetMoved || --this.replanIn <= 0 || !this.path) {
      this.target = { ...target };
      this.path = this.grid.smoothPath(position, target) ?? [{ x: position.x, y: position.y }, target];
      this.replanIn = REPLAN_TICKS;
    }

    const aim = Math.hypot(target.x - position.x, target.y - position.y) < CIRCLE_RADIUS * 0.6
      ? target : this.aimPoint(position, speed);
    const dx = aim.x - position.x;
    const dy = aim.y - position.y;
    const length = Math.hypot(dx, dy);
    if (length < 1e-6) {
      out.dirX = headingX * 0.3;
      out.dirY = headingY * 0.3;
      return out;
    }
    const aimAngle = Math.atan2(dy, dx);
    const offset = wrapAngle(aimAngle - angle);
    const room = this.grid.room(position.x, position.y);
    const forward = velocity.x * headingX + velocity.y * headingY;

    // Where it's going is behind it: in a tight spot back up toward it (until it's well ahead
    // again), else turn round forward. Never point into the controls' reverse cone by accident.
    const reversing = forward < -CAR_REVERSING_SPEED;
    const backUp = reversing
      ? Math.abs(offset) > REVERSE_UNTIL
      : Math.abs(offset) > REVERSE_FROM && forward < REVERSE_MAX_ENTRY && this.cornerRoom(position) < TIGHT_ROOM;
    this.backingUp = backUp;
    if (backUp) {
      const rearOffset = wrapAngle(aimAngle - angle - Math.PI);
      const limit = reversing ? Math.PI / 2 - 0.2 : CAR_REVERSE_CONE * 0.8;
      const back = angle + Math.PI + clamp(rearOffset, -limit, limit);
      out.dirX = Math.cos(back) * this.skill;
      out.dirY = Math.sin(back) * this.skill;
      return out;
    }

    const allowed = Math.min(this.allowedSpeed(position), cornerSpeed(offset, room));
    if (forward > allowed + BRAKE_MARGIN && Math.abs(offset) < 0.5) {
      // Too fast for what's ahead: brake (wheels straight, so only while nearly lined up)
      return out;
    }
    const top = CAR_MAX_SPEED * (this.grid.ground(position.x, position.y) === 0 ? 1 : DIRT_SPEED_FACTOR);
    const throttle = Math.min(this.skill, Math.max(MIN_THROTTLE, allowed / top));
    const maxOffset = reversing ? CAR_FORWARD_CONE - 0.1 : Math.PI - CAR_REVERSE_CONE - 0.1;
    const drive = angle + clamp(offset, -maxOffset, maxOffset);
    out.dirX = Math.cos(drive) * throttle;
    out.dirY = Math.sin(drive) * throttle;
    return out;
  }

  /**
   * The point to steer at: the furthest point along the path, up to the lookahead, that the car can
   * drive straight to.
   */
  private aimPoint(position: Point, speed: number): Point {
    const path = this.path;
    const lookahead = LOOKAHEAD_MIN + LOOKAHEAD_PER_SPEED * speed;
    // The leg the car is on: the one nearest to it
    let leg = 0;
    let legDistance = Infinity;
    let along = 0;
    for (let i = 0; i < path.length - 1; i++) {
      const { distance, t } = toSegment(position, path[i], path[i + 1]);
      if (distance < legDistance) {
        legDistance = distance;
        leg = i;
        along = t;
      }
    }
    let from = lerp(path[leg], path[leg + 1] ?? path[leg], along);
    // Nothing in sight: a little ahead on the leg it is on
    const legEnd = path[Math.min(leg + 1, path.length - 1)];
    const toEnd = Math.hypot(legEnd.x - from.x, legEnd.y - from.y);
    let best: Point = toEnd > LOOKAHEAD_MIN ? lerp(from, legEnd, LOOKAHEAD_MIN / toEnd) : legEnd;
    let travelled = 0;
    const step = 8;
    for (let i = leg; i < path.length - 1; i++) {
      const a = i === leg ? from : path[i];
      const b = path[i + 1];
      const segment = Math.hypot(b.x - a.x, b.y - a.y);
      for (let s = step; s < segment + step; s += step) {
        const point = lerp(a, b, Math.min(1, s / Math.max(segment, 1e-6)));
        if (travelled + Math.min(s, segment) > lookahead) return best;
        if (!this.grid.clear(position, point, true)) return best;
        best = point;
      }
      travelled += segment;
      from = b;
    }
    return best;
  }

  /** The fastest the car may go now and still slow down in time for every corner within `SPEED_HORIZON`. */
  private allowedSpeed(position: Point): number {
    const path = this.path;
    let allowed = Infinity;
    let distance = 0;
    let previous = position;
    let nearest = 0;
    let nearestDistance = Infinity;
    for (let i = 1; i < path.length; i++) {
      const d = Math.hypot(path[i].x - position.x, path[i].y - position.y);
      if (d < nearestDistance) {
        nearestDistance = d;
        nearest = i;
      }
    }
    // The corners from the next path point on (one behind the nearest point is passed already)
    const start = Math.max(1, nearest);
    for (let i = start; i < path.length - 1 && distance < SPEED_HORIZON; i++) {
      distance += Math.hypot(path[i].x - previous.x, path[i].y - previous.y);
      previous = path[i];
      const inX = path[i].x - path[i - 1].x;
      const inY = path[i].y - path[i - 1].y;
      const outX = path[i + 1].x - path[i].x;
      const outY = path[i + 1].y - path[i].y;
      const turn = wrapAngle(Math.atan2(outY, outX) - Math.atan2(inY, inX));
      const corner = cornerSpeed(turn, this.cornerRoom(path[i]));
      allowed = Math.min(allowed, Math.sqrt(corner * corner + 2 * PLAN_DECEL * distance));
    }
    return allowed;
  }

  /** Room to take a corner in: the most room in the cells around it. */
  private cornerRoom(point: Point): number {
    let room = 0;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) room = Math.max(room, this.grid.room(point.x + dx * CELL, point.y + dy * CELL));
    }
    return room;
  }
}

const lerp = (a: Point, b: Point, t: number): Point => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });

/** Distance from `p` to segment a–b, and where along it (0..1) the nearest point is. */
function toSegment(p: Point, a: Point, b: Point): { distance: number, t: number } {
  const abx = b.x - a.x;
  const aby = b.y - a.y;
  const lengthSq = abx * abx + aby * aby;
  const t = lengthSq < 1e-9 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * abx + (p.y - a.y) * aby) / lengthSq));
  return { distance: Math.hypot(a.x + abx * t - p.x, a.y + aby * t - p.y), t };
}
