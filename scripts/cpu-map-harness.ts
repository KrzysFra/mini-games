/**
 * Headless CPU harness for car-arena-race maps: runs CPU-only games (the real `CarArenaRaceSim`, 8 CPU
 * cars) on each map over several seeds and measures how well the CPUs drive it:
 * - green: how many green circles get reached, and how long each takes (from appearing to reached);
 *   one not reached within `GREEN_TIMEOUT_S` counts as a timeout;
 * - orange: of the cars put in danger, the share that reach the orange circle before it settles
 *   (the last one never can: it loses the life), and how long it takes them;
 * - stuck: the share of driving ticks a CPU spends in stuck recovery (backing out / unsticking)
 *   or nearly standing still, and the mean speed;
 * - rounds: how many end with a winner.
 *
 * Every map passes or fails its level's bar (`HARNESS_THRESHOLDS`, `levelOf`). Seeded: a run always gives the same numbers.
 *
 * Usage: `npx tsx scripts/cpu-map-harness.ts [map-name-prefix…] [--seeds N] [--minutes M] [--hot]`
 * (no names: every map; `npm run cpu-maps` = the CPU_ maps, 8 seeds × 4 min). `--hot` also prints where
 * recovery happens most (20 px cells), and with `HARNESS_DUMP=<dir>` writes them to `<dir>/<map>.hot.json`.
 * Used by `test/car-arena-race-cpu-maps.test.ts` (`runHarness`, `failures`).
 */
import type { InputAPI, StepContext } from "colyseus";
import { writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { CarArenaRaceSim } from "../src/server/games/car-arena-race/CarArenaRaceSim.js";
import type { CpuDriver } from "../src/server/games/car-arena-race/CpuDriver.js";
import { GameSelectionRoomState, type GameInput } from "../src/server/rooms/schema/MiniGameRoomState.js";
import { TICK_RATE } from "../src/shared/constants.js";
import { ARENA_MAP_NAMES } from "../src/shared/games/car-arena-race/maps.js";
import { COUNTDOWN_TICKS } from "../src/shared/games/car-arena-race/round.js";
import { PHYSICS_STEP_MS, PHYSICS_SUBSTEPS } from "../src/shared/games/cars/constants.js";

/** A green circle not reached in this long is a timeout. */
export const GREEN_TIMEOUT_S = 25;
/** Below this speed (px per physics step) a driving car counts as standing. */
const SLOW_SPEED = 0.3;

/**
 * What a CPU_ map must reach to pass, by level (its name: `CPU_<level>_…`). The existing maps' numbers
 * for comparison (3 seeds × 3 min): the worst ones never reach a green (round2), time out on 12% of them
 * (minotaur) or spend 12–18% of the time recovering from being stuck (round2, carcassonne, munich-altstadt);
 * the middle of the pack recovers ~4% of the time and stands still ~6%. Every level must beat that.
 */
export const HARNESS_THRESHOLDS = {
  easy: { greensPerMinute: 10, meanGreenS: 5, greenTimeoutShare: 0, orangeShare: 0.8, meanOrangeS: 2.5, recoveryShare: 0.01, slowShare: 0.02, meanSpeed: 3.3 },
  medium: { greensPerMinute: 9, meanGreenS: 5.5, greenTimeoutShare: 0.005, orangeShare: 0.75, meanOrangeS: 3, recoveryShare: 0.02, slowShare: 0.04, meanSpeed: 2.8 },
  hard: { greensPerMinute: 8, meanGreenS: 6, greenTimeoutShare: 0.005, orangeShare: 0.75, meanOrangeS: 3, recoveryShare: 0.03, slowShare: 0.05, meanSpeed: 2.4 },
};
export type HarnessLevel = keyof typeof HARNESS_THRESHOLDS;

/** A map's level from its name (`CPU_<level>_…`; anything else is held to the hard bar). */
export const levelOf = (map: string): HarnessLevel =>
  (["easy", "medium", "hard"] as const).find(level => map.startsWith(`CPU_${level}_`)) ?? "hard";

const seededRandom = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

export interface HarnessResult {
  map: string;
  minutes: number;
  greens: number;
  greenTimeouts: number;
  greenTimes: number[];
  endangered: number;
  orangeReached: number;
  orangeTimes: number[];
  drivingTicks: number;
  recoveryTicks: number;
  slowTicks: number;
  speedSum: number;
  rounds: number;
  wins: number;
  hot: Map<string, number>;
}

const mean = (values: number[]) => values.length ? values.reduce((a, b) => a + b, 0) / values.length : NaN;
const percentile = (values: number[], p: number) => {
  if (!values.length) return NaN;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))];
};

/** Run CPU-only games on `map`: `seeds` seeds × `minutes` simulated minutes each. */
export function runHarness(map: string, seeds: number, minutes: number): HarnessResult {
  const result: HarnessResult = {
    map, minutes: 0, greens: 0, greenTimeouts: 0, greenTimes: [], endangered: 0, orangeReached: 0, orangeTimes: [],
    drivingTicks: 0, recoveryTicks: 0, slowTicks: 0, speedSum: 0, rounds: 0, wins: 0, hot: new Map(),
  };
  const ctx = { subSteps: PHYSICS_SUBSTEPS, subDtMs: PHYSICS_STEP_MS } as unknown as StepContext;
  const inputs = {} as InputAPI<GameInput>;
  for (let seed = 1; seed <= seeds; seed++) {
    const state = new GameSelectionRoomState();
    state.gameSettings.set("car-arena-race", JSON.stringify({ map, cpus: true }));
    const sim = new CarArenaRaceSim(state, seededRandom(seed * 7919 + map.length));
    const internals = sim as unknown as {
      cpus: Map<string, { driver: CpuDriver }>,
      world: { cars: Map<string, { position: { x: number, y: number }, velocity: { x: number, y: number } }> },
    };
    let round = state.carRound;
    let green: string | undefined;
    let greenSince = 0;
    let orange: string | undefined;
    let orangeSince = 0;
    let danger = new Set<string>();
    const lives = new Map<string, number>();
    let hadWinner = false;
    for (let tick = 0; tick < minutes * 60 * TICK_RATE; tick++) {
      sim.step(ctx, inputs);
      const roundTick = state.carRoundTick;
      if (state.carRound !== round) {
        round = state.carRound;
        result.rounds++;
        green = undefined;
        orange = undefined;
        danger = new Set();
        hadWinner = false;
        continue;
      }
      if (state.carWinner !== "") {
        if (!hadWinner) result.wins++;
        hadWinner = true;
        continue;
      }
      if (roundTick < COUNTDOWN_TICKS) continue;
      result.minutes += 1 / (60 * TICK_RATE);

      // Green: a new position means the last one was reached (or the match just started)
      const greenKey = state.greenShown ? `${state.greenX},${state.greenY}` : undefined;
      if (greenKey !== green) {
        if (green !== undefined) {
          result.greens++;
          result.greenTimes.push((roundTick - greenSince) / TICK_RATE);
        }
        green = greenKey;
        greenSince = roundTick;
      } else if (green !== undefined && roundTick - greenSince === GREEN_TIMEOUT_S * TICK_RATE) {
        result.greenTimeouts++;
      }

      // Orange: who was put in danger, and who got out of it by reaching the circle
      const orangeKey = state.orangeShown ? `${state.orangeX},${state.orangeY}` : undefined;
      const nowDanger = new Set([...state.cars].filter(([, car]) => car.danger && !car.eliminated).map(([id]) => id));
      // Out of danger without losing a life (whatever happened to the circle this tick): it reached it
      for (const id of danger) {
        const car = state.cars.get(id);
        if (!nowDanger.has(id) && car && car.lives === lives.get(id)) {
          result.orangeReached++;
          result.orangeTimes.push((roundTick - orangeSince) / TICK_RATE);
        }
      }
      if (orangeKey !== orange) {
        orange = orangeKey;
        orangeSince = roundTick;
        // Everyone in danger but the last has a chance to get out of it
        if (orange !== undefined) result.endangered += Math.max(0, nowDanger.size - 1);
      }
      for (const [id, car] of state.cars) lives.set(id, car.lives);
      danger = nowDanger;

      for (const [id, cpu] of internals.cpus) {
        const body = internals.world.cars.get(id);
        if (!body) continue;
        const driver = cpu.driver as unknown as { backOutTicks: number, unstickTicks: number };
        const speed = Math.hypot(body.velocity.x, body.velocity.y);
        result.drivingTicks++;
        result.speedSum += speed;
        if (speed < SLOW_SPEED) result.slowTicks++;
        if (driver.backOutTicks > 0 || driver.unstickTicks > 0) {
          result.recoveryTicks++;
          const key = `${Math.round(body.position.x / 20) * 20},${Math.round(body.position.y / 20) * 20}`;
          result.hot.set(key, (result.hot.get(key) ?? 0) + 1);
        }
      }
    }
    sim.dispose();
  }
  return result;
}

export interface HarnessSummary {
  greensPerMinute: number;
  meanGreenS: number;
  p90GreenS: number;
  greenTimeoutShare: number;
  orangeShare: number;
  meanOrangeS: number;
  recoveryShare: number;
  slowShare: number;
  meanSpeed: number;
  wins: number;
  rounds: number;
}

export function summarize(r: HarnessResult): HarnessSummary {
  return {
    greensPerMinute: r.greens / r.minutes,
    meanGreenS: mean(r.greenTimes),
    p90GreenS: percentile(r.greenTimes, 0.9),
    greenTimeoutShare: r.greenTimeouts / Math.max(1, r.greens + r.greenTimeouts),
    orangeShare: r.orangeReached / Math.max(1, r.endangered),
    meanOrangeS: mean(r.orangeTimes),
    recoveryShare: r.recoveryTicks / Math.max(1, r.drivingTicks),
    slowShare: r.slowTicks / Math.max(1, r.drivingTicks),
    meanSpeed: r.speedSum / Math.max(1, r.drivingTicks),
    wins: r.wins,
    rounds: r.rounds,
  };
}

/** The thresholds a summary fails (empty: passes). */
export function failures(s: HarnessSummary, level: HarnessLevel): string[] {
  const t = HARNESS_THRESHOLDS[level];
  const out: string[] = [];
  if (!(s.greensPerMinute >= t.greensPerMinute)) out.push(`greens/min ${s.greensPerMinute.toFixed(1)} < ${t.greensPerMinute}`);
  if (!(s.meanGreenS <= t.meanGreenS)) out.push(`mean green ${s.meanGreenS.toFixed(1)}s > ${t.meanGreenS}`);
  if (!(s.greenTimeoutShare <= t.greenTimeoutShare)) out.push(`green timeouts ${(100 * s.greenTimeoutShare).toFixed(1)}%`);
  if (!(s.orangeShare >= t.orangeShare)) out.push(`orange reached ${(100 * s.orangeShare).toFixed(0)}% < ${100 * t.orangeShare}%`);
  if (!(s.meanOrangeS <= t.meanOrangeS)) out.push(`mean orange ${s.meanOrangeS.toFixed(1)}s > ${t.meanOrangeS}`);
  if (!(s.recoveryShare <= t.recoveryShare)) out.push(`recovery ${(100 * s.recoveryShare).toFixed(1)}% > ${100 * t.recoveryShare}%`);
  if (!(s.slowShare <= t.slowShare)) out.push(`slow ${(100 * s.slowShare).toFixed(1)}% > ${100 * t.slowShare}%`);
  if (!(s.meanSpeed >= t.meanSpeed)) out.push(`speed ${s.meanSpeed.toFixed(2)} < ${t.meanSpeed}`);
  return out;
}

export const formatSummary = (map: string, s: HarnessSummary): string => [
  map.padEnd(28),
  `greens/min ${s.greensPerMinute.toFixed(1).padStart(5)}`,
  `green ${s.meanGreenS.toFixed(1).padStart(4)}s (p90 ${s.p90GreenS.toFixed(1).padStart(4)})`,
  `tmo ${(100 * s.greenTimeoutShare).toFixed(1).padStart(4)}%`,
  `orange ${(100 * s.orangeShare).toFixed(0).padStart(3)}% ${s.meanOrangeS.toFixed(1).padStart(4)}s`,
  `recov ${(100 * s.recoveryShare).toFixed(1).padStart(4)}%`,
  `slow ${(100 * s.slowShare).toFixed(1).padStart(4)}%`,
  `speed ${s.meanSpeed.toFixed(2)}`,
  `rounds won ${s.wins}`,
].join("  ");

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const option = (name: string, fallback: number) => {
    const i = args.indexOf(name);
    if (i < 0) return fallback;
    const value = Number(args[i + 1]);
    args.splice(i, 2);
    return value;
  };
  const seeds = option("--seeds", 4);
  const minutes = option("--minutes", 4);
  const hot = args.includes("--hot");
  const prefixes = args.filter(arg => !arg.startsWith("--"));
  const maps = ARENA_MAP_NAMES.filter(name => !prefixes.length || prefixes.some(p => name.startsWith(p)));
  let failed = 0;
  for (const map of maps) {
    const result = runHarness(map, seeds, minutes);
    const summary = summarize(result);
    const fails = failures(summary, levelOf(map));
    if (fails.length) failed++;
    console.log(`${formatSummary(map, summary)}  ${fails.length ? "FAIL: " + fails.join("; ") : "ok"}`);
    if (hot) {
      const top = [...result.hot].sort((a, b) => b[1] - a[1]).slice(0, 8);
      if (top.length) console.log("    recovery hot spots:", top.map(([k, v]) => `(${k})×${v}`).join(" "));
      if (process.env.HARNESS_DUMP) writeFileSync(`${process.env.HARNESS_DUMP}/${map}.hot.json`, JSON.stringify([...result.hot]));
    }
  }
  console.log(`${maps.length - failed}/${maps.length} pass`);
}
