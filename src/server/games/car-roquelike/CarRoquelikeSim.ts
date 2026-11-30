import type { InputAPI, StepContext } from "colyseus";
import type { CarInput } from "../../../shared/games/cars/controls.js";
import { readCar, readCarState } from "../../../shared/games/cars/world.js";
import { CAR_MODELS, carModel } from "../../../shared/games/cars/designs.js";
import {
  addCar, clearObstacles, createCarWorld, destroyCarWorld, maintainRoad, removeCar, runningStartPose,
  spawnObstacles, stepCarRound, type CarWorld,
} from "../../../shared/games/car-roquelike/physics.js";
import { destructionFrontS } from "../../../shared/games/car-roquelike/destruction.js";
import { buildRoad, type RoadStyle } from "../../../shared/games/car-roquelike/road.js";
import { obstacleWeightStepsFor, roadStyleFor } from "../../../shared/games/car-roquelike/settings.js";
import { WIN_FADE_TICKS, WIN_TEXT_TICKS } from "../../../shared/games/car-roquelike/constants.js";
import {
  Car, ObstacleCar, type GameInput, type GameSelectionRoomState,
} from "../../rooms/schema/MiniGameRoomState.js";
import { endCarPickIfDone, freeSeat, takeCarInputs } from "../cars/playerCars.js";
import type { ServerMiniGame } from "../types.js";

/**
 * car-roquelike on the server: the authoritative matter world with one car per player.
 * Every tick it applies one input per player, steps the shared round (countdown, physics,
 * destruction front), and writes each car's state to `state.cars` (which clients adopt for
 * prediction). Cars caught by the front are eliminated; the last one left wins (`checkRoundEnd`), then the round restarts.
 *
 * The game starts with the car pick (`car-pick.ts`): the first round waits at tick 0 (no input,
 * physics or front) until every player has picked a car (`pickCar`).
 */
export class CarRoquelikeSim implements ServerMiniGame {
  private world: CarWorld = createCarWorld();
  private inputs = new Map<string, CarInput>();
  private eliminated: string[] = [];
  private isDriving = (id: string) => this.world.cars.has(id);
  /** The most cars this round has had: a winner is only declared in a round of two or more. */
  private roundCars = 0;
  /** What the road is made of (the room's settings). */
  private roadStyle: RoadStyle;

  constructor(private state: GameSelectionRoomState) {
    // The room's settings can only change during selection, so they hold for the whole game
    this.world.obstacleWeights = obstacleWeightStepsFor(state.gameSettings.get("car-roquelike"));
    this.roadStyle = roadStyleFor(state.gameSettings.get("car-roquelike"));
    state.carRound = 0;
    state.carRoundTick = 0;
    state.carPicking = true;
    this.clearWinner();
    this.newRoad();
    for (const sessionId of state.players.keys()) {
      this.addPlayer(sessionId);
    }
    this.checkPickDone();
  }

  addPlayer(sessionId: string) {
    if (this.state.cars.has(sessionId)) { return; }

    const seat = freeSeat(this.state.cars);
    // Joining during the running start: alongside the others (later, where they took over)
    const body = addCar(this.world, sessionId, seat, runningStartPose(seat, this.state.roadSeed, this.state.carRoundTick));
    // Sandbox CPU drivers, and players joining once the pick is over, drive the default car
    const picked = !!this.state.players.get(sessionId)?.cpu || !this.state.carPicking;
    const car = new Car({ ...readCar(body), picked, inX: 0, inY: 0, inButtons: 0, seat });
    readCarState(this.world, sessionId, car);
    this.state.cars.set(sessionId, car);
    this.roundCars = Math.max(this.roundCars, this.state.cars.size);
  }

  removePlayer(sessionId: string) {
    removeCar(this.world, sessionId);
    this.inputs.delete(sessionId);
    this.state.cars.delete(sessionId);
    this.checkPickDone();
    this.checkRoundEnd();
  }

  /**
   * A player's car choice (a `CAR_MODELS` name): its car is re-placed as that model, and picked for good
   * with `done`. Only during the pick, until the player has picked.
   */
  pickCar(id: string, model: string, done = true) {
    const car = this.state.cars.get(id);
    if (!this.state.carPicking || !car || car.picked || !Object.hasOwn(CAR_MODELS, model)) { return; }
    car.picked = done;
    if (car.model === model) { this.checkPickDone(); return; }
    car.model = model;
    const pose = runningStartPose(car.seat, this.state.roadSeed, this.state.carRoundTick);
    addCar(this.world, id, car.seat, pose, carModel(model));
    readCarState(this.world, id, car);
    this.checkPickDone();
  }

  /** The pick is over once every car is picked (`endCarPickIfDone`): the round's countdown starts. */
  private checkPickDone() {
    endCarPickIfDone(this.state);
  }

  step(ctx: StepContext, inputs: InputAPI<GameInput>) {
    // The car pick: everything waits (the inputs are still taken, so their acks advance)
    if (this.state.carPicking) {
      takeCarInputs(this.state, inputs, this.inputs, () => false);
      return;
    }
    // Eliminated cars (out of the world) get no input
    takeCarInputs(this.state, inputs, this.inputs, this.isDriving);

    const frontS = destructionFrontS(this.state.carRoundTick);
    maintainRoad(this.world, frontS);
    spawnObstacles(this.world, frontS);
    stepCarRound(this.world, this.inputs, this.state.carRoundTick, ctx.subSteps, ctx.subDtMs, this.eliminated);
    this.state.carRoundTick++;

    for (const sessionId of this.eliminated) {
      this.inputs.delete(sessionId);
      const car = this.state.cars.get(sessionId);
      if (car) { car.eliminated = true; }
    }
    for (const sessionId of this.world.cars.keys()) {
      const car = this.state.cars.get(sessionId);
      if (car) { readCarState(this.world, sessionId, car); }
    }
    this.syncObstacles();

    this.checkRoundEnd();
  }

  /** Mirror the world's obstacles into `state.obstacles` (spawned, moved, gone). */
  private syncObstacles() {
    const { obstacles } = this.world;
    for (const id of this.state.obstacles.keys()) {
      if (!obstacles.has(id)) { this.state.obstacles.delete(id); }
    }
    for (const [id, obstacle] of obstacles) {
      let car = this.state.obstacles.get(id);
      if (!car) {
        const { kind, speed, lane, slot } = obstacle;
        this.state.obstacles.set(id, new ObstacleCar({ ...readCar(obstacle.body), kind, speed, lane, slot }));
      } else {
        readCar(obstacle.body, car);
      }
    }
  }

  /**
   * Jump the round to `roundTick` (tests skip the car pick, unpicked cars keeping theirs, and the
   * countdown with it): the front follows from the tick, and every car is put where the running
   * start has it by then.
   */
  setRoundTick(roundTick: number) {
    this.state.carPicking = false;
    this.state.carRoundTick = roundTick;
    // (a copy of the ids: addCar re-inserts each one)
    for (const sessionId of [...this.world.cars.keys()]) {
      const car = this.state.cars.get(sessionId);
      if (car) {
        addCar(this.world, sessionId, car.seat, runningStartPose(car.seat, this.state.roadSeed, roundTick), carModel(car.model));
        readCarState(this.world, sessionId, car);
      }
    }
  }

  dispose() {
    destroyCarWorld(this.world);
    this.inputs.clear();
    this.state.cars.clear();
    this.state.obstacles.clear();
    this.state.carRound = 0;
    this.state.carRoundTick = 0;
    this.state.carPicking = false;
    this.clearWinner();
  }

  /**
   * The end of a round. Once only one car is left in a round that had two or more, it has won:
   * the round runs on through the win text and the fade (`WIN_TEXT_TICKS` + `WIN_FADE_TICKS`),
   * then restarts. If everyone is out with no winner (all out at once, or playing alone), it
   * restarts right away.
   */
  private checkRoundEnd() {
    if (this.state.cars.size === 0) { return; }
    const { state } = this;

    if (state.carWinner !== "") {
      if (state.carRoundTick >= state.carWinTick + WIN_TEXT_TICKS + WIN_FADE_TICKS) { this.restartRound(); }
      return;
    }

    const left: string[] = [];
    for (const [sessionId, car] of state.cars) {
      if (!car.eliminated) { left.push(sessionId); }
    }
    if (left.length === 0) {
      this.restartRound();
    } else if (left.length === 1 && this.roundCars >= 2) {
      state.carWinner = left[0];
      state.carWinnerName = state.players.get(left[0])?.name ?? "";
      state.carWinTick = state.carRoundTick;
    }
  }

  /** Start a new round (countdown again), every car back at its seat's spawn. */
  private restartRound() {
    this.inputs.clear();
    this.clearWinner();
    this.roundCars = this.state.cars.size;
    // The new road first: its seed staggers the spawns
    this.newRoad();
    for (const [sessionId, car] of this.state.cars) {
      addCar(this.world, sessionId, car.seat, undefined, carModel(car.model));
      readCarState(this.world, sessionId, car);
      car.eliminated = false;
    }
    this.state.carRoundTick = 0;
    this.state.carRound++;
  }

  private clearWinner() {
    this.state.carWinner = "";
    this.state.carWinnerName = "";
    this.state.carWinTick = 0;
  }

  /** A fresh random road for the round (clients build the same one from `roadSeed`). */
  private newRoad() {
    this.state.roadSeed = Math.floor(Math.random() * 0x100000000) >>> 0;
    // Its own instance (not the shared `getRoad` cache): the road grows and prunes with this room's front
    this.world.road = buildRoad(this.state.roadSeed, this.roadStyle);
    // The old road's obstacles go with it; the new road's spawn as it comes into play
    clearObstacles(this.world);
    this.state.obstacles.clear();
  }
}
