import { TICK_RATE } from "../../constants.js";
import type { CarInput } from "../cars/controls.js";
import type { CarPhysics } from "../cars/world.js";
import { stepArena } from "./arena.js";
import type { ArenaMap } from "./map.js";

/**
 * car-arena-race's rounds: the world fades in from black while a countdown (5, 4, 3, 2, 1) runs,
 * during which the cars stand still and take no input; then the match starts (the first green
 * circle appears, `circles.ts`). Every player has `START_LIVES` lives (never shown); losing one
 * makes the car blink for `LIFE_LOST_BLINK_TICKS`, losing the last one makes it explode (out of the
 * round). Once one car is left in a round that had two or more, it has won: like car-roquelike,
 * "<name> has won!!" shows for `WIN_TEXT_TICKS`, the world fades to black for `WIN_FADE_TICKS`
 * and a new round starts. Everyone out with no winner: a new round right away.
 */

/** Ticks before the match starts (no driving meanwhile). */
export const COUNTDOWN_TICKS = 5 * TICK_RATE;
export const START_LIVES = 3;
/** A car that lost a life blinks this long. */
export const LIFE_LOST_BLINK_TICKS = TICK_RATE;
/** How fast it blinks (Hz, full on/off cycles per second), by the lives it has left. */
export const LIFE_LOST_BLINK_HZ: Readonly<Record<number, number>> = { 2: 5, 1: 10 };
export const WIN_TEXT_TICKS = 5 * TICK_RATE;
export const WIN_FADE_TICKS = 1 * TICK_RATE;

const NO_INPUTS: ReadonlyMap<string, CarInput> = new Map();

/**
 * One input tick of a round at `roundTick` (before stepping): nothing moves during the countdown,
 * then every car drives (`stepArena`). Run identically by the server and the client's prediction.
 */
export function stepArenaRound(
  map: ArenaMap,
  physics: CarPhysics,
  inputs: ReadonlyMap<string, CarInput>,
  roundTick: number,
  subSteps: number,
  subDtMs: number,
): void {
  stepArena(map, physics, roundTick < COUNTDOWN_TICKS ? NO_INPUTS : inputs, subSteps, subDtMs);
}
