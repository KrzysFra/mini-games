import type { InputAPI, StepContext } from "colyseus";
import { MAX_PLAYERS_PER_ROOM, TICK_RATE } from "../../../shared/constants.js";
import { BACK_WALL_Y, FIELD_DEPTH, FIELD_WIDTH, PILL_RADIUS } from "../../../shared/games/pill-street/constants.js";
import {
  createPillWorld, destroyPillWorld, placePill, readPill, removePill, spawnPoint, stepPillWorld, type PillInput,
  type PillWorld,
} from "../../../shared/games/pill-street/world.js";
import { localPlayerId, MAX_LOCAL_PLAYERS, slotInput, type GameInputLike } from "../../../shared/local-players.js";
import { Pill, type GameInput, type GameSelectionRoomState } from "../../rooms/schema/MiniGameRoomState.js";
import type { ServerMiniGame } from "../types.js";

/** CPU pills' ids in `state.pills` (they aren't players): never a sessionId. */
const CPU_ID_PREFIX = "cpu:";
/** The street always has at least this many pills: CPU wanderers fill up to it. */
export const MIN_PILLS = 4;

/** A CPU wanderer: strolls to a random spot, stands around a while, picks another. */
interface Wanderer {
  input: PillInput;
  /** Where it walks to, while walking. */
  target: { x: number; y: number } | undefined;
  /** Share of full speed it walks at. */
  pace: number;
  /** Ticks left of the current walk (gives up then) or rest. */
  ticksLeft: number;
}

/** A wanderer is there once it's this close to its target. */
const ARRIVE_DISTANCE = 30;

/**
 * pill-street on the server: the authoritative pill world (`world.ts`), one pill per player, written
 * to `state.pills` every tick (clients adopt it for prediction). No rules, no rounds: it's a test bed
 * for the 2.5D movement and drawing. CPU wanderers keep at least `MIN_PILLS` on the street (ids
 * `cpu:<n>`), so a lone tester has company to walk behind and in front of; their inputs are replicated
 * like a player's, so clients predict them the same way.
 */
export class PillStreetSim implements ServerMiniGame {
  private world: PillWorld = createPillWorld();
  private inputs = new Map<string, PillInput>();
  private wanderers = new Map<string, Wanderer>();
  private scratchOwners = new Set<string>();
  private scratchWire: GameInputLike = { x: 0, y: 0, buttons: 0 };

  constructor(private state: GameSelectionRoomState, private random: () => number = Math.random) {
    for (const id of state.players.keys()) { this.addPlayer(id); }
    this.fillWanderers();
  }

  addPlayer(id: string) {
    if (this.state.pills.has(id)) { return; }
    // Make room: a player takes a wanderer's seat
    if (this.wanderers.size > 0) {
      const cpu = [...this.wanderers.keys()].pop();
      if (cpu) { this.removePill(cpu); }
    }
    this.placeNew(id, "");
  }

  removePlayer(id: string) {
    this.removePill(id);
    this.fillWanderers();
  }

  private placeNew(id: string, name: string) {
    const seat = this.freeSeat();
    const spawn = spawnPoint(seat);
    placePill(this.world, id, spawn);
    this.state.pills.set(id, new Pill({ ...spawn, inX: 0, inY: 0, seat, name }));
  }

  private removePill(id: string) {
    removePill(this.world, id);
    this.inputs.delete(id);
    this.wanderers.delete(id);
    this.state.pills.delete(id);
  }

  /** The lowest seat no pill uses. */
  private freeSeat(): number {
    const taken = new Set([...this.state.pills.values()].map(pill => pill.seat));
    for (let seat = 0; seat < MAX_PLAYERS_PER_ROOM; seat++) {
      if (!taken.has(seat)) { return seat; }
    }
    return taken.size;
  }

  /** CPU wanderers until the street has `MIN_PILLS` pills. */
  private fillWanderers() {
    while (this.state.pills.size < MIN_PILLS) {
      let n = 1;
      while (this.state.pills.has(CPU_ID_PREFIX + n)) { n++; }
      const id = CPU_ID_PREFIX + n;
      this.wanderers.set(id, { input: { x: 0, y: 0 }, target: undefined, pace: 0, ticksLeft: Math.floor(this.random() * TICK_RATE) });
      this.placeNew(id, `CPU ${n}`);
    }
  }

  /** The wanderers' inputs for this tick. */
  private driveWanderers() {
    for (const [id, cpu] of this.wanderers) {
      const body = this.world.pills.get(id);
      if (!body) { continue; }
      cpu.ticksLeft--;
      if (cpu.target) {
        const dx = cpu.target.x - body.position.x;
        const dy = cpu.target.y - body.position.y;
        const distance = Math.hypot(dx, dy);
        if (distance < ARRIVE_DISTANCE || cpu.ticksLeft <= 0) {
          // There (or stuck behind something): stand around for 1..4 s
          cpu.target = undefined;
          cpu.ticksLeft = Math.round((1 + 3 * this.random()) * TICK_RATE);
          cpu.input.x = 0;
          cpu.input.y = 0;
        } else {
          // Ease in over the last stretch, so it doesn't overshoot
          const pace = cpu.pace * Math.min(1, distance / 90);
          cpu.input.x = dx / distance * pace;
          cpu.input.y = dy / distance * pace;
        }
      } else if (cpu.ticksLeft <= 0) {
        const margin = PILL_RADIUS * 3;
        cpu.target = {
          x: margin + (FIELD_WIDTH - 2 * margin) * this.random(),
          y: BACK_WALL_Y + margin + (FIELD_DEPTH - BACK_WALL_Y - 2 * margin) * this.random(),
        };
        cpu.pace = 0.35 + 0.65 * this.random();
        cpu.ticksLeft = 8 * TICK_RATE;
      }
      this.inputs.set(id, cpu.input);
    }
  }

  /**
   * One tick: exactly one input per connection (an empty tick repeats the last one), each of its
   * players' pills taking its slot; then the wanderers, then the world.
   */
  step(ctx: StepContext, inputs: InputAPI<GameInput>) {
    const { state, scratchOwners, scratchWire } = this;
    scratchOwners.clear();
    for (const player of state.players.values()) { scratchOwners.add(player.owner); }
    for (const owner of scratchOwners) {
      const input = inputs.get(owner).next();
      for (let slot = 0; slot < MAX_LOCAL_PLAYERS; slot++) {
        const id = localPlayerId(owner, slot);
        const pill = state.pills.get(id);
        if (!pill) { continue; }
        const wire = input ? slotInput(input, slot, scratchWire) : undefined;
        const walk = this.inputs.get(id) ?? { x: 0, y: 0 };
        walk.x = wire?.x ?? 0;
        walk.y = wire?.y ?? 0;
        this.inputs.set(id, walk);
      }
    }
    this.driveWanderers();

    stepPillWorld(this.world, this.inputs, ctx.subSteps, ctx.subDtMs);

    for (const [id, pill] of state.pills) {
      if (!this.world.pills.has(id)) { continue; }
      readPill(this.world, id, pill);
      const input = this.inputs.get(id);
      pill.inX = input?.x ?? 0;
      pill.inY = input?.y ?? 0;
    }
  }

  /** Whether a pill is a CPU wanderer (tests). */
  isWanderer(id: string): boolean {
    return this.wanderers.has(id);
  }

  dispose() {
    destroyPillWorld(this.world);
    this.inputs.clear();
    this.wanderers.clear();
    this.state.pills.clear();
  }
}
