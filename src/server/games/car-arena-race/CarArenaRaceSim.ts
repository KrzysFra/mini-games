import type { InputAPI, StepContext } from "colyseus";
import { setBuildingBodies } from "../../../shared/games/car-arena-race/building.js";
import {
  createCircleState, startCircles, stepCircles, type CircleState, type GoalGround, type Point,
} from "../../../shared/games/car-arena-race/circles.js";
import { cpuLevelsFor, type CpuLevel, type CpuMix } from "../../../shared/games/car-arena-race/cpu-mix.js";
import type { ArenaMap } from "../../../shared/games/car-arena-race/map.js";
import {
  COUNTDOWN_TICKS, START_LIVES, stepArenaRound, WIN_FADE_TICKS, WIN_TEXT_TICKS,
} from "../../../shared/games/car-arena-race/round.js";
import { arenaMap } from "../../../shared/games/car-arena-race/maps.js";
import { parseArenaSettings } from "../../../shared/games/car-arena-race/settings.js";
import { MAX_PLAYERS_PER_ROOM } from "../../../shared/constants.js";
import { rollSpawnPoses } from "../../../shared/games/car-arena-race/spawn.js";
import type { CarInput } from "../../../shared/games/cars/controls.js";
import {
  createCarPhysics, destroyCarPhysics, placeCar, readCarState, removeCarBody, type CarPhysics, type CarSnapshot,
} from "../../../shared/games/cars/world.js";
import { CAR_MODELS, carModel } from "../../../shared/games/cars/designs.js";
import { Car, type GameInput, type GameSelectionRoomState } from "../../rooms/schema/MiniGameRoomState.js";
import { endCarPickIfDone, freeSeat, takeCarInputs } from "../cars/playerCars.js";
import type { ServerMiniGame } from "../types.js";
import { CpuDriver, NavGrid, type CpuCarView, type CpuView } from "../../../shared/games/car-arena-race/CpuDriver.js";

/** CPU cars' ids in `state.cars` (they aren't players): never a sessionId. */
const CPU_ID_PREFIX = "cpu:";
/** A CPU's top throttle is somewhere in this range, so they aren't all alike. */
const CPU_SKILL_MIN = 0.85;

/**
 * car-arena-race on the server: the authoritative matter world (`arena.ts`) with one car per
 * player, written to `state.cars` every tick (clients adopt it for prediction), on the map the room's
 * settings pick (`settings.ts`; read once, at game start); the map's buildings are static bodies
 * the cars bump into (`setBuildingBodies`).
 *
 * Rounds (`round.ts`): a countdown with the cars standing on a circle around the map's spawn point
 * (`rollSpawnPoses`, rolled per round), then the circles' rules (`circles.ts`) take lives until one
 * car is left: it wins, and like car-roquelike the round runs on through the win text and the fade,
 * then restarts.
 *
 * With the "Fill with CPUs" setting (on by default), every seat no player takes gets a CPU car
 * (`CpuDriver.ts`, ids `cpu:<n>`, named "CPU <n> (<level>)"), topped up at game start and with every new
 * round, when the CPUs also get their levels from the settings' `cpuMix` (`cpuLevelsFor`, in id
 * order); a player joining a full game takes a CPU's seat.
 *
 * The game starts with the car pick (`car-pick.ts`): the first round waits at tick 0 (no input, no
 * physics) until every player has picked a car (`pickCar`); CPUs drive the default car.
 */
export class CarArenaRaceSim implements ServerMiniGame {
  private world: CarPhysics = createCarPhysics();
  private inputs = new Map<string, CarInput>();
  private map: ArenaMap;
  /** Start pose per seat, rolled per round. */
  private spawns: CarSnapshot[];
  private circles: CircleState = createCircleState();
  /** The most cars this round has had: a winner is only declared in a round of two or more. */
  private roundCars = 0;
  private isDriving = (id: string) => this.world.cars.has(id);
  /** Reused: the centers of the cars still in the round. */
  private positions = new Map<string, Point>();
  private fillWithCpus: boolean;
  /** Which ground green circles may be placed on (the settings' `goalGround`). */
  private goalGround: GoalGround;
  /** CPU drivers by car id, and their names. */
  private cpus = new Map<string, { driver: CpuDriver, name: string, input: CarInput }>();
  /** The proportions of CPU levels (the settings' `cpuMix`). */
  private cpuMix: CpuMix;
  /** Reused: the cars in the round, for the hard CPUs' strategy. */
  private cpuCars: CpuCarView[] = [];
  private navGrid: NavGrid | undefined;
  private cpuView: CpuView = { green: undefined, orange: undefined, danger: false };

  constructor(private state: GameSelectionRoomState, private random: () => number = Math.random) {
    // The room's settings can only change during selection, so they hold for the whole game
    const settings = parseArenaSettings(state.gameSettings.get("car-arena-race"));
    this.map = arenaMap(settings.map);
    this.fillWithCpus = settings.cpus;
    this.goalGround = settings.goalGround;
    this.cpuMix = settings.cpuMix;
    setBuildingBodies(this.world, this.map.buildings ?? []);
    this.spawns = rollSpawnPoses(this.random, this.map.spawn);
    state.carRound = 0;
    state.carRoundTick = 0;
    state.carPicking = true;
    this.clearWinner();
    this.syncCircles();
    for (const id of state.players.keys()) {
      this.addPlayer(id);
    }
    this.fillCpus();
    this.checkPickDone();
  }

  addPlayer(id: string) {
    if (this.state.cars.has(id)) { return; }
    // A full game: the player takes a CPU's seat (one that's out of the round, if any)
    if (this.state.cars.size >= MAX_PLAYERS_PER_ROOM) {
      const cpuIds = [...this.cpus.keys()];
      const out = cpuIds.find(cpu => this.state.cars.get(cpu)?.eliminated) ?? cpuIds[cpuIds.length - 1];
      if (out) { this.removeCar(out); }
    }
    const seat = freeSeat(this.state.cars);
    // CPUs (and sandbox CPU drivers), and players joining once the pick is over, drive the default car
    const picked = this.cpus.has(id) || !!this.state.players.get(id)?.cpu || !this.state.carPicking;
    const car = new Car({ ...this.spawns[seat % this.spawns.length], model: "", picked, inX: 0, inY: 0, inButtons: 0, seat, lives: START_LIVES });
    this.placeCar(id, car);
    this.state.cars.set(id, car);
    this.roundCars = Math.max(this.roundCars, this.state.cars.size);
  }

  /** A car (back) on its seat's spawn, made from its model (a combination: with its trailer), into its state. */
  private placeCar(id: string, car: Car) {
    placeCar(this.world, id, this.spawns[car.seat % this.spawns.length], carModel(car.model));
    readCarState(this.world, id, car);
  }

  removePlayer(id: string) {
    this.removeCar(id);
    this.syncDanger();
    this.checkPickDone();
    this.checkRoundEnd();
  }

  /**
   * A player's car choice (a `CAR_MODELS` name): its car is re-placed as that model, and picked for good
   * with `done`. Only during the pick, until the player has picked.
   */
  pickCar(id: string, model: string, done = true) {
    const car = this.state.cars.get(id);
    if (!this.state.carPicking || !car || car.picked || this.cpus.has(id) || !Object.hasOwn(CAR_MODELS, model)) { return; }
    car.picked = done;
    if (car.model === model) { this.checkPickDone(); return; }
    car.model = model;
    this.placeCar(id, car);
    this.checkPickDone();
  }

  /** The pick is over once every car is picked (`endCarPickIfDone`): the round's countdown starts. */
  private checkPickDone() {
    endCarPickIfDone(this.state);
  }

  private removeCar(id: string) {
    this.cpus.delete(id);
    removeCarBody(this.world, id);
    this.inputs.delete(id);
    this.state.cars.delete(id);
    this.circles.danger.delete(id);
  }

  /** A CPU car in every free seat (if the setting is on). */
  private fillCpus() {
    if (!this.fillWithCpus) { return; }
    this.navGrid ??= new NavGrid(this.map);
    while (this.state.cars.size < MAX_PLAYERS_PER_ROOM) {
      let n = 1;
      while (this.state.cars.has(CPU_ID_PREFIX + n)) { n++; }
      const id = CPU_ID_PREFIX + n;
      const skill = CPU_SKILL_MIN + (1 - CPU_SKILL_MIN) * this.random();
      this.cpus.set(id, { driver: new CpuDriver(this.navGrid, this.random, skill), name: `CPU ${n}`, input: { dirX: 0, dirY: 0 } });
      this.addPlayer(id);
    }
    this.assignCpuLevels();
  }

  /** The CPUs' levels from the mix, in id order (easy first). */
  private assignCpuLevels() {
    const ids = [...this.cpus.keys()].sort((a, b) => Number(a.slice(CPU_ID_PREFIX.length)) - Number(b.slice(CPU_ID_PREFIX.length)));
    const levels = cpuLevelsFor(this.cpuMix, ids.length);
    ids.forEach((id, i) => {
      const cpu = this.cpus.get(id);
      cpu.driver.level = levels[i];
      cpu.name = `CPU ${id.slice(CPU_ID_PREFIX.length)} (${levels[i]})`;
    });
  }

  /** A CPU's level (undefined: not a CPU). */
  cpuLevel(id: string): CpuLevel | undefined {
    return this.cpus.get(id)?.driver.level;
  }

  /** Every CPU in the round picks its input, like a player's (replicated so clients predict it). */
  private driveCpus() {
    const { state, cpuView } = this;
    cpuView.green = state.greenShown ? { x: state.greenX, y: state.greenY } : undefined;
    cpuView.orange = state.orangeShown ? { x: state.orangeX, y: state.orangeY } : undefined;
    this.cpuCars.length = 0;
    for (const [id, body] of this.world.cars) {
      const car = state.cars.get(id);
      if (car && !car.eliminated) {
        this.cpuCars.push({ id, x: body.position.x, y: body.position.y, lives: car.lives, danger: car.danger });
      }
    }
    cpuView.cars = this.cpuCars;
    for (const [id, cpu] of this.cpus) {
      const body = this.world.cars.get(id);
      const car = state.cars.get(id);
      if (!body || !car) { continue; }
      cpuView.danger = car.danger;
      cpuView.self = id;
      const input = cpu.driver.drive(body, cpuView, cpu.input);
      this.inputs.set(id, input);
      car.inX = input.dirX;
      car.inY = input.dirY;
      car.inButtons = 0;
    }
  }

  step(ctx: StepContext, inputs: InputAPI<GameInput>) {
    // The car pick: everything waits (the inputs are still taken, so their acks advance)
    if (this.state.carPicking) {
      takeCarInputs(this.state, inputs, this.inputs, () => false);
      return;
    }
    // Exploded cars (out of the world) get no input
    takeCarInputs(this.state, inputs, this.inputs, this.isDriving);
    this.driveCpus();
    const roundTick = this.state.carRoundTick;
    stepArenaRound(this.map, this.world, this.inputs, roundTick, ctx.subSteps, ctx.subDtMs);
    this.state.carRoundTick++;
    for (const id of this.world.cars.keys()) {
      const car = this.state.cars.get(id);
      if (car) { readCarState(this.world, id, car); }
    }

    // The circles run from the match's start until there's a winner
    if (this.state.carWinner === "" && this.state.carRoundTick >= COUNTDOWN_TICKS) {
      if (!this.circles.green) { startCircles(this.circles, this.map, this.random, this.goalGround); }
      this.positions.clear();
      for (const [id, body] of this.world.cars) { this.positions.set(id, body.position); }
      for (const id of stepCircles(this.circles, this.map, this.positions, this.random, this.goalGround)) { this.loseLife(id); }
      this.syncCircles();
      this.syncDanger();
    }
    this.checkRoundEnd();
  }

  /** A car loses a life (it blinks a while); its last one: it explodes, out of the round. */
  loseLife(id: string) {
    const car = this.state.cars.get(id);
    if (!car || car.eliminated) { return; }
    car.lives = Math.max(0, car.lives - 1);
    car.lifeLostTick = this.state.carRoundTick;
    if (car.lives > 0) { return; }
    car.eliminated = true;
    car.danger = false;
    removeCarBody(this.world, id);
    this.inputs.delete(id);
    this.circles.danger.delete(id);
  }

  /** Jump the round to `roundTick` (tests skip the car pick, unpicked cars keeping theirs, and the countdown with it). */
  setRoundTick(roundTick: number) {
    this.state.carPicking = false;
    this.state.carRoundTick = roundTick;
  }

  dispose() {
    destroyCarPhysics(this.world);
    this.inputs.clear();
    this.cpus.clear();
    this.state.cars.clear();
    this.state.carRound = 0;
    this.state.carRoundTick = 0;
    this.state.carPicking = false;
    this.clearWinner();
    this.circles = createCircleState();
    this.syncCircles();
  }

  /**
   * The end of a round, as in car-roquelike: once only one car is left in a round that had two or
   * more, it has won; the round runs on through the win text and the fade (`WIN_TEXT_TICKS` +
   * `WIN_FADE_TICKS`), then restarts. Everyone out with no winner: it restarts right away.
   */
  private checkRoundEnd() {
    if (this.state.cars.size === 0) { return; }
    const { state } = this;

    if (state.carWinner !== "") {
      if (state.carRoundTick >= state.carWinTick + WIN_TEXT_TICKS + WIN_FADE_TICKS) { this.restartRound(); }
      return;
    }

    const left: string[] = [];
    for (const [id, car] of state.cars) {
      if (!car.eliminated) { left.push(id); }
    }
    if (left.length === 0) {
      this.restartRound();
    } else if (left.length === 1 && this.roundCars >= 2) {
      state.carWinner = left[0];
      state.carWinnerName = state.players.get(left[0])?.name ?? this.cpus.get(left[0])?.name ?? "";
      state.carWinTick = state.carRoundTick;
      // No more circles or danger once the round is won
      this.circles = createCircleState();
      this.syncCircles();
      this.syncDanger();
    }
  }

  /** A new round (countdown again): every car back on a freshly rolled spawn circle, all lives back. */
  private restartRound() {
    this.inputs.clear();
    this.clearWinner();
    this.circles = createCircleState();
    this.syncCircles();
    this.fillCpus();
    this.roundCars = this.state.cars.size;
    this.spawns = rollSpawnPoses(this.random, this.map.spawn);
    for (const [id, car] of this.state.cars) {
      this.placeCar(id, car);
      car.eliminated = false;
      car.lives = START_LIVES;
      car.lifeLostTick = 0;
      car.danger = false;
      car.inX = 0;
      car.inY = 0;
      car.inButtons = 0;
    }
    this.state.carRoundTick = 0;
    this.state.carRound++;
  }

  private clearWinner() {
    this.state.carWinner = "";
    this.state.carWinnerName = "";
    this.state.carWinTick = 0;
  }

  private syncCircles() {
    const { green, orange } = this.circles;
    this.state.greenShown = !!green;
    if (green) {
      this.state.greenX = green.x;
      this.state.greenY = green.y;
    }
    this.state.orangeShown = !!orange;
    if (orange) {
      this.state.orangeX = orange.x;
      this.state.orangeY = orange.y;
    }
  }

  private syncDanger() {
    for (const [id, car] of this.state.cars) { car.danger = this.circles.danger.has(id); }
  }
}
