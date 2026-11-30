import type { InputAPI } from "colyseus";
import { MAX_PLAYERS_PER_ROOM } from "../../../shared/constants.js";
import { toCarInput, type CarInput } from "../../../shared/games/cars/controls.js";
import { localPlayerId, MAX_LOCAL_PLAYERS, slotInput, type GameInputLike } from "../../../shared/local-players.js";
import type { Car, GameInput, GameSelectionRoomState } from "../../rooms/schema/MiniGameRoomState.js";

/** Server helpers every car game shares: the players' cars in `state.cars`. */

const scratchOwners = new Set<string>();
const scratchWire: GameInputLike = { x: 0, y: 0, buttons: 0 };

/**
 * One tick's car inputs. Takes exactly one input per connection (an empty tick repeats the last
 * one, see the room's `idle` policy), so the server's ack matches what it simulated, and hands each
 * of its players' cars its slot: into `carInputs` (by player id) and the car's `inX`/`inY`/`inButtons`
 * (clients predict other players' cars with them). Cars that aren't `driving` (e.g. eliminated) get
 * no input, but their connection's input is still consumed so its acks keep advancing.
 */
export function takeCarInputs(
  state: GameSelectionRoomState,
  inputs: InputAPI<GameInput>,
  carInputs: Map<string, CarInput>,
  driving: (playerId: string) => boolean,
): void {
  scratchOwners.clear();
  for (const player of state.players.values()) { scratchOwners.add(player.owner); }

  for (const owner of scratchOwners) {
    const input = inputs.get(owner).next();
    for (let slot = 0; slot < MAX_LOCAL_PLAYERS; slot++) {
      const id = localPlayerId(owner, slot);
      const car = state.cars.get(id);
      if (!car) { continue; }
      if (input && driving(id)) {
        const wire = slotInput(input, slot, scratchWire);
        carInputs.set(id, toCarInput(wire, carInputs.get(id)));
        car.inX = wire.x;
        car.inY = wire.y;
        car.inButtons = wire.buttons;
      } else {
        carInputs.delete(id);
        car.inX = 0;
        car.inY = 0;
        car.inButtons = 0;
      }
    }
  }
}

/**
 * End the car pick (`car-pick.ts`) once it's done: every car is picked, and at least one is a
 * player's (not a CPU's). Until a player is there (the sandbox starts its game before anyone joins;
 * car-arena-race's CPU cars come picked) it waits.
 */
export function endCarPickIfDone(state: GameSelectionRoomState): void {
  if (!state.carPicking) { return; }
  let players = 0;
  for (const [id, car] of state.cars) {
    if (!car.picked) { return; }
    const player = state.players.get(id);
    if (player && !player.cpu) { players++; }
  }
  if (players > 0) { state.carPicking = false; }
}

/** The lowest seat no car uses (seats pick spawn points and colors). */
export function freeSeat(cars: ReadonlyMap<string, Car>): number {
  const taken = new Set([...cars.values()].map(car => car.seat));
  for (let seat = 0; seat < MAX_PLAYERS_PER_ROOM; seat++) {
    if (!taken.has(seat)) { return seat; }
  }
  return taken.size;
}
