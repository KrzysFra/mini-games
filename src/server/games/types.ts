import type { InputAPI, StepContext } from "colyseus";
import type { GameInput, GameSelectionRoomState } from "../rooms/schema/MiniGameRoomState.js";

/**
 * The server side of a running mini-game that simulates something: created when the room's
 * `phase` becomes `"playing"`, stepped on every fixed tick, disposed when the game ends.
 */
export interface ServerMiniGame {
  /** A player joined (by player id, `localPlayerId`; a connection may add several). */
  addPlayer(playerId: string): void;
  removePlayer(playerId: string): void;
  /**
   * One fixed tick. Inputs are per connection (keyed by sessionId = the slot-0 player's id), one
   * slot per local player (`slotInput`): take exactly one per connection (`inputs.get(owner).next()`).
   */
  /**
   * Car games: in the car pick at the game's start (`car-pick.ts`), a player's car becomes `model` (a
   * `CAR_MODELS` name) while it browses, and is picked for good with `done`.
   */
  pickCar?(playerId: string, model: string, done: boolean): void;
  step(ctx: StepContext, inputs: InputAPI<GameInput>): void;
  /** Free the simulation and clear what it put in the room state. */
  dispose(): void;
}

export type ServerMiniGameFactory = (state: GameSelectionRoomState) => ServerMiniGame;
