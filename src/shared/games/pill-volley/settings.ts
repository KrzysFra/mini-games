import { MAX_TEAM_SIZE } from "./constants.js";
import type { VolleyRules } from "./world.js";

/**
 * pill-volley's room settings (the gear in the game selection room): stored in the room state as JSON
 * (`gameSettings`, see `shared/game-settings.ts`), always sanitized by the server.
 */
export type CpuSkill = "easy" | "normal" | "hard";
export const CPU_SKILLS: readonly CpuSkill[] = ["easy", "normal", "hard"];

export interface PillVolleySettings {
  /** Points a set is played to (win by two; capped at this + 6). */
  pointsToWin: number;
  /** Sets in a match: best of 1, 3 or 5. */
  bestOf: number;
  /** Pills per team when CPUs fill up (more players than that: the teams grow). */
  teamSize: number;
  /** CPU pills fill both teams up to `teamSize` (and keep them even). */
  cpus: boolean;
  cpuSkill: CpuSkill;
}

export const MIN_POINTS = 3;
export const MAX_POINTS = 25;
export const BEST_OF = [1, 3, 5] as const;

export const DEFAULT_VOLLEY_SETTINGS: PillVolleySettings = {
  pointsToWin: 11, bestOf: 1, teamSize: 2, cpus: true, cpuSkill: "normal",
};

/** Settings from untrusted input (a client message), or undefined if invalid; missing fields get their default. */
export function sanitizeVolleySettings(raw: unknown): PillVolleySettings | undefined {
  if (typeof raw !== "object" || raw === null) return undefined;
  const d = DEFAULT_VOLLEY_SETTINGS;
  const {
    pointsToWin = d.pointsToWin, bestOf = d.bestOf, teamSize = d.teamSize, cpus = d.cpus, cpuSkill = d.cpuSkill,
  } = raw as Partial<Record<keyof PillVolleySettings, unknown>>;
  if (!Number.isInteger(pointsToWin) || (pointsToWin as number) < MIN_POINTS || (pointsToWin as number) > MAX_POINTS) return undefined;
  if (!BEST_OF.includes(bestOf as 1)) return undefined;
  if (!Number.isInteger(teamSize) || (teamSize as number) < 1 || (teamSize as number) > MAX_TEAM_SIZE) return undefined;
  if (typeof cpus !== "boolean") return undefined;
  if (!CPU_SKILLS.includes(cpuSkill as CpuSkill)) return undefined;
  return { pointsToWin: pointsToWin as number, bestOf: bestOf as number, teamSize: teamSize as number, cpus, cpuSkill: cpuSkill as CpuSkill };
}

/** The settings in a room state's JSON (missing or broken: the defaults). */
export function parseVolleySettings(json: string | undefined): PillVolleySettings {
  if (!json) return DEFAULT_VOLLEY_SETTINGS;
  try {
    return sanitizeVolleySettings(JSON.parse(json)) ?? DEFAULT_VOLLEY_SETTINGS;
  } catch {
    return DEFAULT_VOLLEY_SETTINGS;
  }
}

export const rulesOf = (settings: PillVolleySettings): VolleyRules => ({
  pointsToWin: settings.pointsToWin, setsToWin: Math.ceil(settings.bestOf / 2),
});
