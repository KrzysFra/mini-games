/**
 * Headless CPU harness for pill-volley: CPU-only matches with the real `PillVolleySim` (both teams CPU
 * pills, seeded randomness) and what they show about the game:
 * - points, and how each was won (`pointReason`: in, out, ace, kill, block, net);
 * - rallies: touches per point (a rally of 1 = an ace or a serve error), the share of points with at
 *   least one exchange over the net, the longest rally;
 * - contacts by kind (passes, digs, sets, balls sent over, spikes, blocks);
 * - matches finished, and how long they take;
 * - stalls: a phase that runs far longer than the rules allow (a bug: the sim stopped progressing).
 *
 * Usage: `npx tsx scripts/pill-volley-harness.ts [--size N] [--skill easy|normal|hard] [--seeds N] [--minutes M] [--points P]`
 * (`npm run cpu-volley`: every team size and skill, 3 seeds × 4 minutes). Used by `test/pill-volley.test.ts`.
 */
import type { InputAPI, StepContext } from "colyseus";
import { pathToFileURL } from "node:url";
import { PillVolleySim } from "../src/server/games/pill-volley/PillVolleySim.js";
import { GameSelectionRoomState, type GameInput } from "../src/server/rooms/schema/MiniGameRoomState.js";
import { TICK_RATE } from "../src/shared/constants.js";
import { PHYSICS_STEP_MS, PHYSICS_SUBSTEPS } from "../src/shared/games/pill-volley/constants.js";
import type { CpuSkill } from "../src/shared/games/pill-volley/settings.js";
import { CONTACT } from "../src/shared/games/pill-volley/world.js";

export interface HarnessOptions {
  teamSize: number;
  skill: CpuSkill;
  seed: number;
  minutes: number;
  pointsToWin?: number;
}

export interface HarnessResult {
  points: number;
  reasons: Record<string, number>;
  /** Touches per point (both teams, the serve not counted). */
  meanTouches: number;
  /** Share of points with the ball crossing the net at least twice (a return). */
  exchangeShare: number;
  longestRally: number;
  contacts: Record<string, number>;
  matches: number;
  meanMatchMinutes: number;
  /** Longest a phase other than the match's end ran (seconds): above the rules' limits = stalled. */
  longestPhaseS: Record<string, number>;
  /** Share of points each team won (they're the same CPUs: near 0.5). */
  team0Share: number;
}

/** Seeded randomness (mulberry32). */
function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const KIND_NAMES: Record<number, string> = Object.fromEntries(Object.entries(CONTACT).map(([name, value]) => [value, name.toLowerCase()]));

export function runVolleyHarness(options: HarnessOptions): HarnessResult {
  const state = new GameSelectionRoomState();
  state.gameSettings.set("pill-volley", JSON.stringify({
    teamSize: options.teamSize, cpus: true, cpuSkill: options.skill, pointsToWin: options.pointsToWin ?? 11, bestOf: 1,
  }));
  const sim = new PillVolleySim(state, seeded(options.seed * 7919 + 13));
  const world = sim.volleyWorld;
  const ctx = { subSteps: PHYSICS_SUBSTEPS, subDtMs: PHYSICS_STEP_MS } as unknown as StepContext;
  const inputs = {} as InputAPI<GameInput>;
  const ticks = Math.round(options.minutes * 60 * TICK_RATE);

  const reasons: Record<string, number> = {};
  const contacts: Record<string, number> = {};
  const longestPhase: Record<string, number> = {};
  let points = 0;
  let touches = 0;
  let exchanges = 0;
  let longest = 0;
  let matches = 0;
  let matchStart = 0;
  let matchTicks = 0;
  let wins0 = 0;
  let lastContacts = world.rally.contacts;
  let crossings = 0;
  let lastSide = Math.sign(world.ball.x);
  let lastPhase = world.rally.phase;
  let phaseStart = 0;

  for (let tick = 0; tick < ticks; tick++) {
    sim.step(ctx, inputs);
    const rally = world.rally;
    if (rally.contacts !== lastContacts) {
      lastContacts = rally.contacts;
      const name = KIND_NAMES[rally.contactKind] ?? "?";
      contacts[name] = (contacts[name] ?? 0) + 1;
    }
    if (rally.phase === "rally") {
      const side = Math.sign(world.ball.x);
      if (side !== 0 && side !== lastSide) crossings++;
      lastSide = side || lastSide;
    }
    if (rally.phase !== lastPhase) {
      const seconds = (tick - phaseStart) / TICK_RATE;
      longestPhase[lastPhase] = Math.max(longestPhase[lastPhase] ?? 0, seconds);
      if (rally.phase === "point") {
        points++;
        reasons[rally.pointReason] = (reasons[rally.pointReason] ?? 0) + 1;
        touches += rally.rallyTouches;
        longest = Math.max(longest, rally.rallyTouches);
        if (crossings >= 2) exchanges++;
        if (rally.pointWinner === 0) wins0++;
      }
      if (rally.phase === "serve" || rally.phase === "toss") { crossings = 0; lastSide = Math.sign(world.ball.x); }
      if (lastPhase === "matchOver") {
        matches++;
        matchTicks += tick - matchStart;
        matchStart = tick;
      }
      lastPhase = rally.phase;
      phaseStart = tick;
    }
  }
  const current = (ticks - phaseStart) / TICK_RATE;
  longestPhase[lastPhase] = Math.max(longestPhase[lastPhase] ?? 0, current);
  sim.dispose();
  return {
    points,
    reasons,
    meanTouches: points ? touches / points : 0,
    exchangeShare: points ? exchanges / points : 0,
    longestRally: longest,
    contacts,
    matches,
    meanMatchMinutes: matches ? matchTicks / matches / TICK_RATE / 60 : 0,
    longestPhaseS: longestPhase,
    team0Share: points ? wins0 / points : 0,
  };
}

/** Several seeds of one setup, summed / averaged. */
export function runSeeds(teamSize: number, skill: CpuSkill, seeds: number, minutes: number, pointsToWin?: number) {
  const results = Array.from({ length: seeds }, (_, seed) => runVolleyHarness({ teamSize, skill, seed, minutes, pointsToWin }));
  const sum = (f: (r: HarnessResult) => number) => results.reduce((total, r) => total + f(r), 0);
  const points = sum(r => r.points);
  const merge = (f: (r: HarnessResult) => Record<string, number>) => {
    const out: Record<string, number> = {};
    for (const r of results) for (const [k, v] of Object.entries(f(r))) out[k] = (out[k] ?? 0) + v;
    return out;
  };
  const longestPhaseS: Record<string, number> = {};
  for (const r of results) for (const [k, v] of Object.entries(r.longestPhaseS)) longestPhaseS[k] = Math.max(longestPhaseS[k] ?? 0, v);
  const matches = sum(r => r.matches);
  return {
    points,
    pointsPerMinute: points / (seeds * minutes),
    reasons: merge(r => r.reasons),
    meanTouches: points ? sum(r => r.meanTouches * r.points) / points : 0,
    exchangeShare: points ? sum(r => r.exchangeShare * r.points) / points : 0,
    longestRally: Math.max(...results.map(r => r.longestRally)),
    contacts: merge(r => r.contacts),
    matches,
    meanMatchMinutes: matches ? sum(r => r.meanMatchMinutes * r.matches) / matches : 0,
    longestPhaseS,
    team0Share: points ? sum(r => r.team0Share * r.points) / points : 0,
  };
}

function main() {
  const args = process.argv.slice(2);
  const option = (name: string, fallback: string) => {
    const i = args.indexOf(`--${name}`);
    return i >= 0 ? args[i + 1] : fallback;
  };
  const seeds = Number(option("seeds", "3"));
  const minutes = Number(option("minutes", "4"));
  const points = Number(option("points", "11"));
  const sizes = args.includes("--size") ? [Number(option("size", "2"))] : [1, 2, 3, 4];
  const skills = (args.includes("--skill") ? [option("skill", "normal")] : ["easy", "normal", "hard"]) as CpuSkill[];
  for (const skill of skills) {
    for (const size of sizes) {
      const r = runSeeds(size, skill, seeds, minutes, points);
      const fmt = (o: Record<string, number>) => Object.entries(o).map(([k, v]) => `${k} ${v}`).join(", ");
      console.log(`${skill} ${size}v${size}: ${r.points} points (${r.pointsPerMinute.toFixed(1)}/min), ` +
        `touches/point ${r.meanTouches.toFixed(2)}, returns ${(r.exchangeShare * 100).toFixed(0)}%, longest ${r.longestRally}, ` +
        `matches ${r.matches} (${r.meanMatchMinutes.toFixed(1)} min), team 0 ${(r.team0Share * 100).toFixed(0)}%`);
      console.log(`   reasons: ${fmt(r.reasons)}`);
      console.log(`   contacts: ${fmt(r.contacts)}`);
      console.log(`   longest phase (s): ${Object.entries(r.longestPhaseS).map(([k, v]) => `${k} ${v.toFixed(1)}`).join(", ")}`);
    }
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main();
