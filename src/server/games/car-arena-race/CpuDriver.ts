import type Matter from "matter-js";
import { isOnRoad } from "../../../shared/games/car-arena-race/arena.js";
import { worldToBuilding } from "../../../shared/games/car-arena-race/building.js";
import { CIRCLE_RADIUS, type Point } from "../../../shared/games/car-arena-race/circles.js";
import type { ArenaMap } from "../../../shared/games/car-arena-race/map.js";
import { CAR_LENGTH, CAR_MAX_SPEED } from "../../../shared/games/cars/constants.js";
import type { CarInput } from "../../../shared/games/cars/controls.js";

/**
 * car-arena-race's CPU drivers (server only; the room's "Fill with CPUs" setting puts one in every
 * seat no player takes). A CPU drives like a player, through a `CarInput`, so clients predict it
 * like any other car (`Car.inX` / `inY`).
 *
 * What it aims for (`cpuTarget`): in danger, the orange circle (else it loses a life); otherwise
 * the green one (whoever gets there first puts everyone else in danger). It gets there along the
 * cheapest path on a grid over the screen (`NavGrid`: buildings are walls, dirt costs twice what
 * road does, as cars drive half as fast on it), re-planned every `REPLAN_TICKS`, steering at a
 * point `LOOKAHEAD` along it. A car that hasn't moved for a while (pinned against something) drives
 * off in a random direction for a moment.
 */

/** Grid cell size (world units = pixels). */
const CELL = 30;
/** The grid covers the fixed screen plus this much all round (cars may leave it a little). */
const GRID_MARGIN = 120;
const HALF_WIDTH = 960 + GRID_MARGIN;
const HALF_HEIGHT = 540 + GRID_MARGIN;
/** Cells this close to a building are walls too (a car's half length, and a bit). */
const BUILDING_CLEARANCE = CAR_LENGTH * 0.5 + 8;
/** Cost of a cell on dirt, relative to road. */
const DIRT_COST = 2;
const REPLAN_TICKS = 10;
/** A goal in a wall: open cells this many cells around it are tried instead (a circle's radius, about). */
const GOAL_SEARCH = 2;
/** Steer at the point this far along the path. */
const LOOKAHEAD = 90;
/** Below this speed (units per physics step) for `STUCK_TICKS`, it's stuck. */
const STUCK_SPEED = 0.3;
const STUCK_TICKS = 45;
const UNSTICK_TICKS = 25;

/** Movement costs per map: walls (Infinity), road (1) and dirt. Built once per map. */
export class NavGrid {
  readonly cols = Math.ceil((2 * HALF_WIDTH) / CELL);
  readonly rows = Math.ceil((2 * HALF_HEIGHT) / CELL);
  readonly cost: Float32Array;

  constructor(map: ArenaMap) {
    this.cost = new Float32Array(this.cols * this.rows);
    for (let row = 0; row < this.rows; row++) {
      for (let col = 0; col < this.cols; col++) {
        const { x, y } = this.center(row * this.cols + col);
        const wall = (map.buildings ?? []).some(building => {
          const { u, v } = worldToBuilding(building, x, y);
          return Math.abs(u) <= building.width / 2 + BUILDING_CLEARANCE && Math.abs(v) <= building.height / 2 + BUILDING_CLEARANCE;
        });
        this.cost[row * this.cols + col] = wall ? Infinity : isOnRoad(map, x, y) ? 1 : DIRT_COST;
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

  /**
   * The cheapest path (A*, 8 neighbours, no cutting past wall corners) from `from` to `to`, as cell
   * centers ending at `to` itself. Undefined if there is none. Starting in a wall is allowed; a `to` in a wall
   * (a circle by a building) is reached through the nearest open cell within `GOAL_SEARCH` cells of it.
   */
  path(from: Point, to: Point): Point[] | undefined {
    const start = this.cellAt(from.x, from.y);
    const goal = this.openCellNear(to);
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
    while (heap.size > 0) {
      const cell = heap.pop();
      if (closed[cell]) continue;
      closed[cell] = 1;
      if (cell === goal) break;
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
    if (g[goal] === Infinity) return undefined;
    const cells: number[] = [];
    for (let cell = goal; cell !== -1; cell = parent[cell]) cells.push(cell);
    cells.reverse();
    const points = cells.map(cell => this.center(cell));
    points[points.length - 1] = { x: to.x, y: to.y };
    return points;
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

/** One CPU car's driving: its plan and its input each tick. */
export class CpuDriver {
  private path: Point[] | undefined;
  private target: Point | undefined;
  private replanIn = 0;
  private stuckTicks = 0;
  private unstickTicks = 0;
  private unstickDir: Point = { x: 0, y: 0 };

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

    const { position, velocity } = body;
    const speed = Math.hypot(velocity.x, velocity.y);
    if (this.unstickTicks > 0) {
      this.unstickTicks--;
      out.dirX = this.unstickDir.x;
      out.dirY = this.unstickDir.y;
      return out;
    }
    this.stuckTicks = speed < STUCK_SPEED ? this.stuckTicks + 1 : 0;
    if (this.stuckTicks >= STUCK_TICKS) {
      this.stuckTicks = 0;
      this.unstickTicks = UNSTICK_TICKS;
      const angle = this.random() * 2 * Math.PI;
      this.unstickDir = { x: Math.cos(angle), y: Math.sin(angle) };
      this.replanIn = 0;
    }

    const targetMoved = !this.target || this.target.x !== target.x || this.target.y !== target.y;
    if (targetMoved || --this.replanIn <= 0 || !this.path) {
      this.target = { ...target };
      this.path = this.grid.path(position, target) ?? [target];
      this.replanIn = REPLAN_TICKS;
    }

    const aim = this.aimPoint(position, target);
    const dx = aim.x - position.x;
    const dy = aim.y - position.y;
    const length = Math.hypot(dx, dy);
    if (length < 1e-6) return out;
    // Sharp turns at speed: ease off, so it turns tighter
    const offset = Math.abs(Math.atan2(Math.sin(Math.atan2(dy, dx) - body.angle), Math.cos(Math.atan2(dy, dx) - body.angle)));
    const throttle = this.skill * (offset > Math.PI / 2 && speed > CAR_MAX_SPEED * 0.3 ? 0.4 : 1);
    out.dirX = (dx / length) * throttle;
    out.dirY = (dy / length) * throttle;
    return out;
  }

  /** The point to steer at: the target once close, else `LOOKAHEAD` along the path from the nearest point. */
  private aimPoint(position: Point, target: Point): Point {
    if (Math.hypot(target.x - position.x, target.y - position.y) < CIRCLE_RADIUS + LOOKAHEAD) return target;
    const path = this.path;
    let nearest = 0;
    let nearestDistance = Infinity;
    for (let i = 0; i < path.length; i++) {
      const d = Math.hypot(path[i].x - position.x, path[i].y - position.y);
      if (d < nearestDistance) {
        nearestDistance = d;
        nearest = i;
      }
    }
    for (let i = nearest; i < path.length; i++) {
      if (Math.hypot(path[i].x - position.x, path[i].y - position.y) >= LOOKAHEAD) return path[i];
    }
    return path[path.length - 1];
  }
}
