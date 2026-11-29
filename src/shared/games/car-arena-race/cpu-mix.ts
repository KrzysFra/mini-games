/**
 * car-arena-race's CPU difficulty levels and the room settings' mix of them (`CarArenaRaceSettings.cpuMix`).
 * - easy: heads for the orange circle while in danger (else the green one), by the shortest way;
 * - medium: the same targets, by the fastest way (road over dirt, fewer sharp turns);
 * - hard: drives like medium, and while in danger may skip the orange circle for the green one
 *   (taking the lost life) when that improves its odds of winning.
 * The drivers themselves are server only (`server/games/car-arena-race/CpuDriver.ts`).
 */

export const CPU_LEVELS = ["easy", "medium", "hard"] as const;
export type CpuLevel = typeof CPU_LEVELS[number];

/** How many CPUs of each level, as proportions (whole numbers `0..MAX_CPU_WEIGHT`, at least one above 0). */
export type CpuMix = Record<CpuLevel, number>;

export const MAX_CPU_WEIGHT = 8;
export const DEFAULT_CPU_MIX: CpuMix = { easy: 3, medium: 2, hard: 1 };

/** `cpuMix` from untrusted input (missing = the default, a missing level = 0), or undefined if invalid. */
export function sanitizeCpuMix(raw: unknown): CpuMix | undefined {
  if (raw === undefined) return { ...DEFAULT_CPU_MIX };
  if (typeof raw !== "object" || raw === null) return undefined;
  const mix: CpuMix = { easy: 0, medium: 0, hard: 0 };
  for (const level of CPU_LEVELS) {
    const value = (raw as Record<string, unknown>)[level];
    if (value === undefined) continue;
    if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > MAX_CPU_WEIGHT) return undefined;
    mix[level] = value;
  }
  return mix.easy + mix.medium + mix.hard > 0 ? mix : undefined;
}

/**
 * The levels of `count` CPUs for a mix: each level's share of `count` by its weight, rounded by largest
 * remainder (ties: the larger weight, then the easier level), listed easy first. Deterministic.
 */
export function cpuLevelsFor(mix: CpuMix, count: number): CpuLevel[] {
  const total = mix.easy + mix.medium + mix.hard;
  if (count <= 0 || total <= 0) return [];
  const exact = CPU_LEVELS.map(level => (count * mix[level]) / total);
  const counts = exact.map(Math.floor);
  let left = count - counts.reduce((a, b) => a + b, 0);
  const order = CPU_LEVELS.map((level, i) => i).sort((a, b) =>
    (exact[b] - counts[b]) - (exact[a] - counts[a]) || mix[CPU_LEVELS[b]] - mix[CPU_LEVELS[a]] || a - b);
  for (const i of order) {
    if (left <= 0) break;
    counts[i]++;
    left--;
  }
  return CPU_LEVELS.flatMap((level, i) => Array<CpuLevel>(counts[i]).fill(level));
}
