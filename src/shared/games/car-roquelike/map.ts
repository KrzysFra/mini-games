import { CAR_LENGTH } from "../cars/constants.js";
import { ROAD_WIDTH } from "./constants.js";
import { CHUNK_JITTER, chunkHash } from "./destruction.js";

/** An axis-aligned static rectangle, by its center. */
export interface MapBlock {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface SpawnPoint {
  x: number;
  y: number;
  angle: number;
}

/** A few "buildings" to drive around. */
const BUILDINGS: MapBlock[] = [
  // { x: 800, y: 700, width: 400, height: 300 },
];

/** Everything static in the world. Client draws it, both sides build bodies from it. */
export const MAP_BLOCKS: readonly MapBlock[] = [...BUILDINGS];

/**
 * How far up the road (from its start at the origin, where the destruction front starts) the base
 * slots are: 112.5 beyond the furthest the front's ragged edge reaches (`CHUNK_JITTER`), before the
 * stagger (`spawnPoint`), so a trailer behind its car is clear of it too. During the running start
 * the cars drive at top speed and the front follows at `DESTRUCTION_SPEED`, so they slowly pull
 * away from it.
 */
const SPAWN_HEAD_START = CHUNK_JITTER + 112.5;
/** The spawn columns: one per seat, evenly across the road's full width. */
const SPAWN_COLUMNS = 8;
/** Distance between neighbouring columns (22.5: room for the widest car, 11, beside another). */
export const SPAWN_COLUMN_SPACING = ROAD_WIDTH / SPAWN_COLUMNS;

/**
 * The base slot per seat (`MAX_PLAYERS_PER_ROOM`): a column each, side by side across the road's
 * first piece (always a straight north from the origin, `START_STRAIGHT_LENGTH`), facing north, so
 * no car (or trailer, however long) is ever behind another. Each round staggers them (`spawnPoint`):
 * that is where the running start begins (`runningStartPose` in physics.ts).
 */
export const SPAWN_POINTS: readonly SpawnPoint[] = Array.from({ length: SPAWN_COLUMNS }, (_, i) => ({
  x: (i - (SPAWN_COLUMNS - 1) / 2) * SPAWN_COLUMN_SPACING,
  y: -SPAWN_HEAD_START,
  angle: -Math.PI / 2,
}));

/** Each round every slot moves up the road by a random 1..3 car lengths (its own column: never into another car). */
export const SPAWN_STAGGER_MIN = CAR_LENGTH;
export const SPAWN_STAGGER_MAX = 3 * CAR_LENGTH;

/** The last seed's seat → slot shuffle (`spawnSlot` runs per car per tick in the running start). */
let shuffledSeed: number | undefined;
const shuffledSlots: number[] = [];

/**
 * The `SPAWN_POINTS` slot a seat starts from in the round with road seed `seed`: the seats are
 * shuffled over the slots per round (Fisher–Yates from a hash of the seed), so every race starts
 * from a random grid position and every side agrees on it.
 */
export function spawnSlot(seat: number, seed: number): number {
  if (shuffledSeed !== seed) {
    shuffledSlots.length = 0;
    for (let i = 0; i < SPAWN_POINTS.length; i++) shuffledSlots.push(i);
    for (let i = shuffledSlots.length - 1; i > 0; i--) {
      const j = Math.floor(chunkHash(i, seed, 31) * (i + 1));
      const swap = shuffledSlots[i];
      shuffledSlots[i] = shuffledSlots[j];
      shuffledSlots[j] = swap;
    }
    shuffledSeed = seed;
  }
  return shuffledSlots[seat % SPAWN_POINTS.length];
}

/**
 * A seat's spawn point in the round with road seed `seed`: its slot (`spawnSlot`, shuffled per
 * round) moved up the road (north) by `SPAWN_STAGGER_MIN..MAX`, from a hash of (slot, seed), so
 * the grid isn't lined up and every side agrees on it.
 */
export function spawnPoint(seat: number, seed: number, out: SpawnPoint = { x: 0, y: 0, angle: 0 }): SpawnPoint {
  const slot = spawnSlot(seat, seed);
  const base = SPAWN_POINTS[slot];
  // Whole units: exact in the float32 state
  const stagger = Math.round(SPAWN_STAGGER_MIN + chunkHash(slot, seed, 30) * (SPAWN_STAGGER_MAX - SPAWN_STAGGER_MIN));
  out.x = base.x;
  out.y = base.y - stagger;
  out.angle = base.angle;
  return out;
}
