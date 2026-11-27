import type { InputAPI, StepContext } from "colyseus";
import { stepArena } from "../../../shared/games/car-arena-race/arena.js";
import { rollSpawnPoses } from "../../../shared/games/car-arena-race/spawn.js";
import type { CarInput } from "../../../shared/games/cars/controls.js";
import {
  createCarPhysics, destroyCarPhysics, placeCar, readCar, removeCarBody, type CarPhysics, type CarSnapshot,
} from "../../../shared/games/cars/world.js";
import { Car, type GameInput, type GameSelectionRoomState } from "../../rooms/schema/MiniGameRoomState.js";
import { freeSeat, takeCarInputs } from "../cars/playerCars.js";
import type { ServerMiniGame } from "../types.js";

/**
 * car-arena-race on the server: the authoritative matter world (`arena.ts`) with one car per
 * player, written to `state.cars` every tick (clients adopt it for prediction). Cars start on a
 * circle around the crossroads (`rollSpawnPoses`, rolled once per game); for now they just drive.
 */
export class CarArenaRaceSim implements ServerMiniGame {
  private world: CarPhysics = createCarPhysics();
  private inputs = new Map<string, CarInput>();
  /** Start pose per seat. */
  private spawns: CarSnapshot[] = rollSpawnPoses(Math.random);
  private isDriving = (id: string) => this.world.cars.has(id);

  constructor(private state: GameSelectionRoomState) {
    for (const id of state.players.keys()) {
      this.addPlayer(id);
    }
  }

  addPlayer(id: string) {
    if (this.state.cars.has(id)) { return; }
    const seat = freeSeat(this.state.cars);
    const body = placeCar(this.world, id, this.spawns[seat % this.spawns.length]);
    this.state.cars.set(id, new Car({ ...readCar(body), inX: 0, inY: 0, inButtons: 0, seat }));
  }

  removePlayer(id: string) {
    removeCarBody(this.world, id);
    this.inputs.delete(id);
    this.state.cars.delete(id);
  }

  step(ctx: StepContext, inputs: InputAPI<GameInput>) {
    takeCarInputs(this.state, inputs, this.inputs, this.isDriving);
    stepArena(this.world, this.inputs, ctx.subSteps, ctx.subDtMs);
    for (const [id, body] of this.world.cars) {
      const car = this.state.cars.get(id);
      if (car) { readCar(body, car); }
    }
  }

  dispose() {
    destroyCarPhysics(this.world);
    this.inputs.clear();
    this.state.cars.clear();
  }
}
