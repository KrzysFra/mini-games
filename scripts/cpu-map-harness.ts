/**
 * Headless CPU harness for car-arena-race maps: runs CPU-only games (the real `CarArenaRaceSim`, 8 CPU
 * cars) on each map over several seeds and measures how well the CPUs drive it:
 * - green: how many green circles get reached, and how long each takes (from appearing to reached);
 *   one not reached within `GREEN_TIMEOUT_S` counts as a timeout;
 * - orange: of the cars put in danger, the share that reach the orange circle before it settles
 *   (the last one never can: it loses the life), and how long it takes them;
 * - stuck: the share of driving ticks a CPU spends in stuck recovery (backing out / unsticking)
 *   or nearly standing still, and the mean speed;
 * - rounds: how many end with a winner;
 * - per CPU level (easy / medium / hard, `cpuMix`): rounds won against the fair share (a level with
 *   half the cars should win half the rounds), the share of driving on road, and lives lost by
 *   choice (a hard CPU skipping the orange circle) or not.
 * The orange share leaves out the orange circles a car chose to skip.
 *
 * Every map passes or fails its level's bar (`HARNESS_THRESHOLDS`, `levelOf`). Seeded: a run always gives the same numbers.
 *
 * Usage: `npx tsx scripts/cpu-map-harness.ts [map-name-prefix…] [--seeds N] [--minutes M] [--mix E,M,H] [--levels] [--duel] [--hot]`
 * (no names: every map; `npm run cpu-maps` = the CPU_ maps, 8 seeds × 4 min). `--hot` also prints where
 * recovery happens most (20 px cells), and with `HARNESS_DUMP=<dir>` writes them to `<dir>/<map>.hot.json`.
 * `--mix`: the CPU levels' proportions (default: the settings' default, 3,2,1); `--levels`: each map once
 * per level, all 8 CPUs of it, each held to the map's bar; `--duel`: head to head, 4 CPUs of one level
 * against 4 of another (and the default mix), win shares per level over all the maps given
 * (`npm run cpu-duel`).
 * Used by `test/car-arena-race-cpu-maps.test.ts` (`runHarness`, `failures`).
 */
import type { InputAPI, StepContext } from "colyseus";
import { execFile } from "node:child_process";
import { writeFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { pathToFileURL } from "node:url";
import { CarArenaRaceSim } from "../src/server/games/car-arena-race/CarArenaRaceSim.js";
import type { CpuDriver } from "../src/shared/games/car-arena-race/CpuDriver.js";
import { GameSelectionRoomState, type GameInput } from "../src/server/rooms/schema/MiniGameRoomState.js";
import { TICK_RATE } from "../src/shared/constants.js";
import { isOnRoad } from "../src/shared/games/car-arena-race/arena.js";
import { CPU_LEVELS, DEFAULT_CPU_MIX, type CpuLevel, type CpuMix } from "../src/shared/games/car-arena-race/cpu-mix.js";
import { ARENA_MAP_NAMES, arenaMap } from "../src/shared/games/car-arena-race/maps.js";
import { COUNTDOWN_TICKS } from "../src/shared/games/car-arena-race/round.js";
import { PHYSICS_STEP_MS, PHYSICS_SUBSTEPS } from "../src/shared/games/cars/constants.js";

/** A green circle not reached in this long is a timeout. */
export const GREEN_TIMEOUT_S = 25;
/** Below this speed (px per physics step) a driving car counts as standing. */
const SLOW_SPEED = 0.3;

/**
 * What a CPU_ map must reach to pass, by level (its name: `CPU_<level>_…`; the map's difficulty, not the
 * CPUs'). The existing maps' numbers for comparison (3 seeds × 3 min): the worst ones never reach a green
 * (round2), time out on 12% of them (minotaur) or spend 12–18% of the time recovering from being stuck
 * (round2, carcassonne, munich-altstadt); the middle of the pack recovers ~4% of the time and stands
 * still ~6%. Every level must beat that.
 */
export const HARNESS_THRESHOLDS = {
  easy: { greensPerMinute: 10, meanGreenS: 5, greenTimeoutShare: 0, orangeShare: 0.8, meanOrangeS: 2.5, recoveryShare: 0.01, slowShare: 0.02, meanSpeed: 3.3 },
  medium: { greensPerMinute: 9, meanGreenS: 5.5, greenTimeoutShare: 0.005, orangeShare: 0.75, meanOrangeS: 3, recoveryShare: 0.02, slowShare: 0.04, meanSpeed: 2.8 },
  hard: { greensPerMinute: 8, meanGreenS: 6, greenTimeoutShare: 0.005, orangeShare: 0.75, meanOrangeS: 3, recoveryShare: 0.03, slowShare: 0.05, meanSpeed: 2.4 },
};
export type HarnessLevel = keyof typeof HARNESS_THRESHOLDS;

/**
 * Easy CPUs take the shortest way, through the gaps between buildings, so they get stuck more (by design):
 * the recovery and slow bars get this much slack, times the share of easy CPUs in the mix.
 */
export const EASY_CPU_SLACK = { recoveryShare: 0.01, slowShare: 0.01 };

/** A map's level from its name (`CPU_<level>_…`; anything else is held to the hard bar). */
export const levelOf = (map: string): HarnessLevel =>
  (["easy", "medium", "hard"] as const).find(level => map.startsWith(`CPU_${level}_`)) ?? "hard";

const seededRandom = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

/** Per CPU level: rounds won, the fair share of them (its share of the round's cars), driving on road, lives lost. */
export interface LevelStats {
  wins: number;
  fairWins: number;
  drivingTicks: number;
  roadTicks: number;
  livesLost: number;
  livesLostByChoice: number;
}

const emptyLevelStats = (): Record<CpuLevel, LevelStats> => Object.fromEntries(CPU_LEVELS.map(level =>
  [level, { wins: 0, fairWins: 0, drivingTicks: 0, roadTicks: 0, livesLost: 0, livesLostByChoice: 0 }])) as Record<CpuLevel, LevelStats>;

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
  /** Orange circles, and how many of them ended with the green one reached (everyone left in danger hit). */
  episodes: number;
  greenHitEpisodes: number;
  levels: Record<CpuLevel, LevelStats>;
  hot: Map<string, number>;
}

const mean = (values: number[]) => values.length ? values.reduce((a, b) => a + b, 0) / values.length : NaN;
const percentile = (values: number[], p: number) => {
  if (!values.length) return NaN;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))];
};

/** Run CPU-only games on `map`: `seeds` seeds × `minutes` simulated minutes each, CPU levels by `mix`. */
export function runHarness(map: string, seeds: number, minutes: number, mix: CpuMix = DEFAULT_CPU_MIX, firstSeed = 1): HarnessResult {
  const result: HarnessResult = {
    map, minutes: 0, greens: 0, greenTimeouts: 0, greenTimes: [], endangered: 0, orangeReached: 0, orangeTimes: [],
    drivingTicks: 0, recoveryTicks: 0, slowTicks: 0, speedSum: 0, rounds: 0, wins: 0, episodes: 0, greenHitEpisodes: 0, levels: emptyLevelStats(), hot: new Map(),
  };
  const arena = arenaMap(map);
  const ctx = { subSteps: PHYSICS_SUBSTEPS, subDtMs: PHYSICS_STEP_MS } as unknown as StepContext;
  const inputs = {} as InputAPI<GameInput>;
  for (let seed = firstSeed; seed < firstSeed + seeds; seed++) {
    const state = new GameSelectionRoomState();
    state.gameSettings.set("car-arena-race", JSON.stringify({ map, cpus: true, cpuMix: mix }));
    const sim = new CarArenaRaceSim(state, seededRandom(seed * 7919 + map.length));
    const internals = sim as unknown as {
      cpus: Map<string, { driver: CpuDriver }>,
      world: { cars: Map<string, { position: { x: number, y: number }, velocity: { x: number, y: number } }> },
    };
    const levelOfCar = (id: string) => sim.cpuLevel(id);
    let round = state.carRound;
    let green: string | undefined;
    let greenSince = 0;
    let orange: string | undefined;
    let orangeSince = 0;
    let danger = new Set<string>();
    /**
     * This orange circle's episode: how many were put in danger, how many reached it, and who skipped it
     * on purpose (an episode with a skipper is left out: its green hit isn't the others' driving).
     */
    let episodeSize = 0;
    let episodeReached = 0;
    const skippers = new Set<string>();
    const closeEpisode = () => {
      if (skippers.size > 0) result.orangeReached -= episodeReached;
      else if (episodeSize > 0) result.endangered += episodeSize - 1;
      episodeSize = 0;
      episodeReached = 0;
      skippers.clear();
    };
    const lives = new Map<string, number>();
    let hadWinner = false;
    for (let tick = 0; tick < minutes * 60 * TICK_RATE; tick++) {
      // Who was skipping before this step (a life lost in it counts as by choice)
      const skippingBefore = new Set([...internals.cpus].filter(([, cpu]) => cpu.driver.skipping).map(([id]) => id));
      sim.step(ctx, inputs);
      const roundTick = state.carRoundTick;
      if (state.carRound !== round) {
        round = state.carRound;
        result.rounds++;
        green = undefined;
        orange = undefined;
        danger = new Set();
        episodeSize = 0;
        skippers.clear();
        lives.clear();
        hadWinner = false;
        continue;
      }
      if (state.carWinner !== "") {
        if (!hadWinner) {
          result.wins++;
          const winnerLevel = levelOfCar(state.carWinner);
          if (winnerLevel) result.levels[winnerLevel].wins++;
          const counts = [...state.cars.keys()].map(levelOfCar).filter(level => level !== undefined);
          for (const level of counts) result.levels[level].fairWins += 1 / counts.length;
          closeEpisode();
        }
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
          episodeReached++;
          result.orangeTimes.push((roundTick - orangeSince) / TICK_RATE);
        }
      }
      for (const [id, car] of state.cars) {
        const before = lives.get(id);
        const level = levelOfCar(id);
        if (before !== undefined && car.lives < before && level) {
          result.levels[level].livesLost++;
          if (skippingBefore.has(id)) result.levels[level].livesLostByChoice++;
        }
      }
      if (orangeKey !== orange) {
        if (orange !== undefined) {
          result.episodes++;
          if (orangeKey !== undefined) result.greenHitEpisodes++;
        }
        closeEpisode();
        orange = orangeKey;
        orangeSince = roundTick;
        // Everyone in danger but the last has a chance to get out of it (unless some skip it on purpose)
        if (orange !== undefined) episodeSize = nowDanger.size;
      }
      for (const [id, cpu] of internals.cpus) if (cpu.driver.skipping && nowDanger.has(id)) skippers.add(id);
      for (const [id, car] of state.cars) lives.set(id, car.lives);
      danger = nowDanger;

      for (const [id, cpu] of internals.cpus) {
        const body = internals.world.cars.get(id);
        if (!body) continue;
        const driver = cpu.driver as unknown as { backOutTicks: number, unstickTicks: number };
        const speed = Math.hypot(body.velocity.x, body.velocity.y);
        result.drivingTicks++;
        result.speedSum += speed;
        const level = levelOfCar(id);
        if (speed >= SLOW_SPEED) {
          result.levels[level].drivingTicks++;
          if (isOnRoad(arena, body.position.x, body.position.y)) result.levels[level].roadTicks++;
        }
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

/** The thresholds a summary fails (empty: passes), for a map's level and the CPUs' mix (`EASY_CPU_SLACK`). */
export function failures(s: HarnessSummary, level: HarnessLevel, mix: CpuMix = DEFAULT_CPU_MIX): string[] {
  const easyShare = mix.easy / (mix.easy + mix.medium + mix.hard);
  const bar = HARNESS_THRESHOLDS[level];
  const t = {
    ...bar,
    recoveryShare: bar.recoveryShare + EASY_CPU_SLACK.recoveryShare * easyShare,
    slowShare: bar.slowShare + EASY_CPU_SLACK.slowShare * easyShare,
  };
  const out: string[] = [];
  if (!(s.greensPerMinute >= t.greensPerMinute)) out.push(`greens/min ${s.greensPerMinute.toFixed(1)} < ${t.greensPerMinute}`);
  if (!(s.meanGreenS <= t.meanGreenS)) out.push(`mean green ${s.meanGreenS.toFixed(1)}s > ${t.meanGreenS}`);
  if (!(s.greenTimeoutShare <= t.greenTimeoutShare)) out.push(`green timeouts ${(100 * s.greenTimeoutShare).toFixed(1)}%`);
  if (!(s.orangeShare >= t.orangeShare)) out.push(`orange reached ${(100 * s.orangeShare).toFixed(0)}% < ${100 * t.orangeShare}%`);
  if (!(s.meanOrangeS <= t.meanOrangeS)) out.push(`mean orange ${s.meanOrangeS.toFixed(1)}s > ${t.meanOrangeS}`);
  if (!(s.recoveryShare <= t.recoveryShare)) out.push(`recovery ${(100 * s.recoveryShare).toFixed(1)}% > ${(100 * t.recoveryShare).toFixed(1)}%`);
  if (!(s.slowShare <= t.slowShare)) out.push(`slow ${(100 * s.slowShare).toFixed(1)}% > ${(100 * t.slowShare).toFixed(1)}%`);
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

/** All 8 CPUs of one level. */
export const onlyLevel = (level: CpuLevel): CpuMix => ({ easy: 0, medium: 0, hard: 0, [level]: 1 });

/** Level stats summed over several results. */
export function sumLevels(results: readonly HarnessResult[]): Record<CpuLevel, LevelStats> {
  const total = emptyLevelStats();
  for (const r of results) {
    for (const level of CPU_LEVELS) {
      for (const key of Object.keys(total[level]) as (keyof LevelStats)[]) total[level][key] += r.levels[level][key];
    }
  }
  return total;
}

export const formatLevels = (levels: Record<CpuLevel, LevelStats>, only: readonly CpuLevel[] = CPU_LEVELS): string =>
  only.map(level => {
    const s = levels[level];
    return `${level.padEnd(6)} wins ${String(s.wins).padStart(4)} / fair ${s.fairWins.toFixed(1).padStart(6)}` +
      ` (×${(s.wins / Math.max(1e-9, s.fairWins)).toFixed(2)})` +
      `  on road ${(100 * s.roadTicks / Math.max(1, s.drivingTicks)).toFixed(1).padStart(5)}%` +
      `  lives lost ${String(s.livesLost).padStart(5)} (by choice ${s.livesLostByChoice})`;
  }).join("\n");

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const option = (name: string, fallback: string) => {
    const i = args.indexOf(name);
    if (i < 0) return fallback;
    const value = args[i + 1];
    args.splice(i, 2);
    return value;
  };
  const seeds = Number(option("--seeds", "4"));
  const minutes = Number(option("--minutes", "4"));
  const [easy, medium, hard] = option("--mix", `${DEFAULT_CPU_MIX.easy},${DEFAULT_CPU_MIX.medium},${DEFAULT_CPU_MIX.hard}`).split(",").map(Number);
  const mix: CpuMix = { easy, medium, hard };
  const hot = args.includes("--hot");
  const prefixes = args.filter(arg => !arg.startsWith("--"));
  const maps = ARENA_MAP_NAMES.filter(name => !prefixes.length || prefixes.some(p => name.startsWith(p)));

  if (args.includes("--level-stats")) {
    // One map, the level stats as JSON (the duel's worker processes)
    console.log(JSON.stringify(runHarness(maps[0], seeds, minutes, mix).levels));
  } else if (args.includes("--duel")) {
    const duels: [string, CpuMix, CpuLevel[]][] = [
      ["easy vs medium", { easy: 1, medium: 1, hard: 0 }, ["easy", "medium"]],
      ["medium vs hard", { easy: 0, medium: 1, hard: 1 }, ["medium", "hard"]],
      ["easy vs hard", { easy: 1, medium: 0, hard: 1 }, ["easy", "hard"]],
      ["default mix 3:2:1", DEFAULT_CPU_MIX, [...CPU_LEVELS]],
    ];
    // Every (duel, map) in a process of its own, as many at once as there are cores
    const jobs = duels.flatMap(([, duelMix]) => maps.map(map => ({ map, duelMix })));
    const results: Record<CpuLevel, LevelStats>[] = [];
    let next = 0;
    const worker = async () => {
      while (next < jobs.length) {
        const i = next++;
        const { map, duelMix } = jobs[i];
        const stdout = await new Promise<string>((resolve, reject) => execFile(process.execPath, [
          ...process.execArgv, process.argv[1], map, "--level-stats", "--seeds", String(seeds), "--minutes", String(minutes),
          "--mix", `${duelMix.easy},${duelMix.medium},${duelMix.hard}`,
        ], { maxBuffer: 1 << 20 }, (error, out) => (error ? reject(error) : resolve(out))));
        results[i] = JSON.parse(stdout.trim().split("\n").pop());
      }
    };
    await Promise.all(Array.from({ length: Math.min(jobs.length, availableParallelism()) }, worker));
    duels.forEach(([name, , levels], d) => {
      const levelStats = results.slice(d * maps.length, (d + 1) * maps.length);
      const total = sumLevels(levelStats.map(stats => ({ levels: stats }) as HarnessResult));
      const rounds = CPU_LEVELS.reduce((sum, level) => sum + total[level].wins, 0);
      console.log(`== ${name} (${maps.length} maps × ${seeds} seeds × ${minutes} min, ${rounds} rounds won)`);
      console.log(formatLevels(total, levels));
    });
  } else {
    const runs: [string, CpuMix][] = args.includes("--levels")
      ? CPU_LEVELS.map(level => [level, onlyLevel(level)])
      : [[`mix ${mix.easy},${mix.medium},${mix.hard}`, mix]];
    let failed = 0;
    let total = 0;
    for (const [name, runMix] of runs) {
      console.log(`== CPUs: ${name}`);
      const results: HarnessResult[] = [];
      for (const map of maps) {
        const result = runHarness(map, seeds, minutes, runMix);
        results.push(result);
        const summary = summarize(result);
        const fails = failures(summary, levelOf(map), runMix);
        total++;
        if (fails.length) failed++;
        console.log(`${formatSummary(map, summary)}  ${fails.length ? "FAIL: " + fails.join("; ") : "ok"}`);
        if (hot) {
          const top = [...result.hot].sort((a, b) => b[1] - a[1]).slice(0, 8);
          if (top.length) console.log("    recovery hot spots:", top.map(([k, v]) => `(${k})×${v}`).join(" "));
          if (process.env.HARNESS_DUMP) writeFileSync(`${process.env.HARNESS_DUMP}/${map}.hot.json`, JSON.stringify([...result.hot]));
        }
      }
      console.log(formatLevels(sumLevels(results), CPU_LEVELS.filter(level => runMix[level] > 0)));
    }
    console.log(`${total - failed}/${total} pass`);
  }
}
