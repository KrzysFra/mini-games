import { CarArenaRaceSim } from "./car-arena-race/CarArenaRaceSim.js";
import { CarRoquelikeSim } from "./car-roquelike/CarRoquelikeSim.js";
import type { ServerMiniGameFactory } from "./types.js";

/**
 * Server side of the `MINI_GAMES` entries (`src/shared/games.ts`) that simulate something, by id.
 * Games without an entry (the placeholders) run on room messages alone.
 */
const SERVER_MINI_GAMES: Record<string, ServerMiniGameFactory> = {
  "car-roquelike": state => new CarRoquelikeSim(state),
  "car-arena-race": state => new CarArenaRaceSim(state),
};

export const serverMiniGame = (id: string): ServerMiniGameFactory | undefined => SERVER_MINI_GAMES[id];
