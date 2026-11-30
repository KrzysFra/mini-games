import type { InputAPI, StepContext } from "colyseus";
import { MAX_PLAYERS_PER_ROOM } from "../../../shared/constants.js";
import { MAX_TEAM_SIZE } from "../../../shared/games/pill-volley/constants.js";
import { parseVolleySettings, rulesOf, type PillVolleySettings } from "../../../shared/games/pill-volley/settings.js";
import {
  copyRally, createVolleyWorld, destroyVolleyWorld, formationSpot, pillAt, placeVolleyPill, readVolleyPill,
  removeVolleyPill, startVolleyMatch, stepVolleyWorld, teamMembers, type VolleyInput, type VolleyPillSnapshot,
  type VolleyRally, type VolleyWorld,
} from "../../../shared/games/pill-volley/world.js";
import { localPlayerId, MAX_LOCAL_PLAYERS, slotInput, type GameInputLike } from "../../../shared/local-players.js";
import { Pill, VolleyState, type GameInput, type GameSelectionRoomState } from "../../rooms/schema/MiniGameRoomState.js";
import type { ServerMiniGame } from "../types.js";
import { VolleyCpus } from "./VolleyCpu.js";

/** CPU pills' ids in `state.pills` (they aren't players): never a sessionId. */
export const CPU_ID_PREFIX = "cpu:";

/**
 * pill-volley on the server: the authoritative volleyball world (`shared/games/pill-volley/world.ts`),
 * one pill per player, written to `state.pills` and the ball and rules to `state.volley` every tick
 * (clients adopt both for prediction). Teams: players alternate between the two sides as they come
 * (join order), so a couch splits up; with `cpus` on, CPU pills (`VolleyCpu.ts`, ids `cpu:<n>`) fill
 * both teams up to the settings' `teamSize` (or the bigger team's players). A player joining a running
 * game takes a CPU's place on the team with fewer players; one leaving is replaced by a CPU.
 */
export class PillVolleySim implements ServerMiniGame {
  private world: VolleyWorld;
  private settings: PillVolleySettings;
  private inputs = new Map<string, VolleyInput>();
  private cpus: VolleyCpus;
  private scratchOwners = new Set<string>();
  private scratchWire: GameInputLike = { x: 0, y: 0, buttons: 0 };
  private scratchPill = {} as VolleyPillSnapshot;

  constructor(private state: GameSelectionRoomState, private random: () => number = Math.random) {
    this.settings = parseVolleySettings(state.gameSettings.get("pill-volley"));
    this.world = createVolleyWorld(rulesOf(this.settings));
    this.cpus = new VolleyCpus(random);
    state.volley = new VolleyState();
    state.volley.pointsToWin = this.world.rules.pointsToWin;
    state.volley.setsToWin = this.world.rules.setsToWin;
    for (const id of state.players.keys()) this.placeNew(id, this.teamForPlayer(), "");
    this.fillCpus();
    startVolleyMatch(this.world);
    this.writeState();
  }

  /** The team a new player joins: the one with fewer players (then fewer pills; ties: the left). */
  private teamForPlayer(): number {
    const humans = [0, 0];
    const pills = [0, 0];
    for (const [id, pill] of this.world.pills) {
      pills[pill.team]++;
      if (!this.cpus.has(id)) humans[pill.team]++;
    }
    if (humans[0] !== humans[1]) return humans[0] < humans[1] ? 0 : 1;
    return pills[0] <= pills[1] ? 0 : 1;
  }

  /** Pills per team: the settings' size, or the bigger team's players. */
  private teamSize(): number {
    const humans = [0, 0];
    for (const [id, pill] of this.world.pills) if (!this.cpus.has(id)) humans[pill.team]++;
    return Math.min(MAX_TEAM_SIZE, Math.max(this.settings.teamSize, humans[0], humans[1]));
  }

  addPlayer(id: string) {
    if (this.world.pills.has(id)) return;
    const team = this.teamForPlayer();
    // Take a CPU's place on that team (its spot too)
    const cpu = teamMembers(this.world, team).reverse().find(other => this.cpus.has(other));
    if (cpu) {
      const body = this.world.ground.pills.get(cpu);
      const at = { x: body.position.x, y: body.position.y };
      const seat = this.world.pills.get(cpu).seat;
      this.removePill(cpu);
      this.placeAt(id, team, seat, at.x, at.y, "");
    } else {
      this.placeNew(id, team, "");
    }
    this.fillCpus();
  }

  removePlayer(id: string) {
    this.removePill(id);
    this.fillCpus();
  }

  private placeNew(id: string, team: number, name: string) {
    const size = teamMembers(this.world, team).length;
    const spot = formationSpot(team, size, Math.max(size + 1, this.settings.teamSize));
    this.placeAt(id, team, this.freeSeat(), spot.x, spot.y, name);
  }

  private placeAt(id: string, team: number, seat: number, x: number, y: number, name: string) {
    const snapshot = pillAt(team, seat, x, y);
    placeVolleyPill(this.world, id, snapshot);
    this.state.pills.set(id, new Pill({ ...snapshot, inX: 0, inY: 0, inButtons: 0, name }));
  }

  private removePill(id: string) {
    removeVolleyPill(this.world, id);
    this.inputs.delete(id);
    this.cpus.remove(id);
    this.state.pills.delete(id);
  }

  /** The lowest seat no pill uses. */
  private freeSeat(): number {
    const taken = new Set([...this.world.pills.values()].map(pill => pill.seat));
    for (let seat = 0; seat < MAX_PLAYERS_PER_ROOM; seat++) if (!taken.has(seat)) return seat;
    return taken.size;
  }

  /** CPUs up to the team size on both sides (none with `cpus` off); extra CPUs leave. */
  private fillCpus() {
    const size = this.settings.cpus ? this.teamSize() : 0;
    for (const team of [0, 1]) {
      let members = teamMembers(this.world, team);
      // Too many (a player took a seat on a full team): CPUs go
      while (members.length > Math.max(size, 1) || (!this.settings.cpus && members.some(id => this.cpus.has(id)))) {
        const cpu = [...members].reverse().find(id => this.cpus.has(id));
        if (!cpu) break;
        this.removePill(cpu);
        members = teamMembers(this.world, team);
      }
      while (members.length < size && this.world.pills.size < MAX_PLAYERS_PER_ROOM) {
        let n = 1;
        while (this.world.pills.has(CPU_ID_PREFIX + n)) n++;
        const id = CPU_ID_PREFIX + n;
        this.cpus.add(id, this.settings.cpuSkill);
        this.placeNew(id, team, `CPU ${n}`);
        members = teamMembers(this.world, team);
      }
    }
  }

  /**
   * One tick: exactly one input per connection (an empty tick repeats the last one), each of its
   * players' pills taking its slot; the CPUs think; then the world.
   */
  step(ctx: StepContext, inputs: InputAPI<GameInput>) {
    const { state, scratchOwners, scratchWire } = this;
    scratchOwners.clear();
    for (const player of state.players.values()) scratchOwners.add(player.owner);
    for (const owner of scratchOwners) {
      const input = inputs.get(owner).next();
      for (let slot = 0; slot < MAX_LOCAL_PLAYERS; slot++) {
        const id = localPlayerId(owner, slot);
        if (!this.world.pills.has(id)) continue;
        const wire = input ? slotInput(input, slot, scratchWire) : undefined;
        const own = this.inputs.get(id) ?? { x: 0, y: 0, buttons: 0 };
        own.x = wire?.x ?? 0;
        own.y = wire?.y ?? 0;
        own.buttons = wire?.buttons ?? 0;
        this.inputs.set(id, own);
      }
    }
    this.cpus.think(this.world);
    for (const [id, input] of this.cpus.inputs) this.inputs.set(id, input);

    stepVolleyWorld(this.world, this.inputs, ctx.subSteps, ctx.subDtMs);
    this.writeState();
  }

  private writeState() {
    const { state, world } = this;
    for (const [id, pill] of state.pills) {
      if (!world.pills.has(id)) continue;
      const snapshot = readVolleyPill(world, id, this.scratchPill);
      pill.x = snapshot.x; pill.y = snapshot.y; pill.vx = snapshot.vx; pill.vy = snapshot.vy; pill.facing = snapshot.facing;
      pill.z = snapshot.z; pill.vz = snapshot.vz; pill.team = snapshot.team; pill.seat = snapshot.seat;
      pill.held = snapshot.held; pill.dive = snapshot.dive; pill.recover = snapshot.recover;
      pill.diveX = snapshot.diveX; pill.diveY = snapshot.diveY;
      const input = this.inputs.get(id);
      pill.inX = input?.x ?? 0;
      pill.inY = input?.y ?? 0;
      pill.inButtons = input?.buttons ?? 0;
    }
    const volley = state.volley;
    const ball = world.ball;
    volley.ballX = ball.x; volley.ballY = ball.y; volley.ballZ = ball.z;
    volley.ballVX = ball.vx; volley.ballVY = ball.vy; volley.ballVZ = ball.vz; volley.ballSpin = ball.spin;
    copyRally(world.rally, volley as unknown as VolleyRally);
  }

  /** The world (tests, the CPU harness). */
  get volleyWorld(): VolleyWorld {
    return this.world;
  }

  isCpu(id: string): boolean {
    return this.cpus.has(id);
  }

  dispose() {
    destroyVolleyWorld(this.world);
    this.inputs.clear();
    for (const id of [...this.cpus.ids()]) this.cpus.remove(id);
    this.state.pills.clear();
    this.state.volley = undefined;
  }
}

