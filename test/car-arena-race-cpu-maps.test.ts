import assert from "assert";

import { failures, formatSummary, levelOf, onlyLevel, runHarness, summarize } from "../scripts/cpu-map-harness.js";
import { CPU_LEVELS } from "../src/shared/games/car-arena-race/cpu-mix.js";
import { isInBuilding, MAX_MAP_BUILDINGS } from "../src/shared/games/car-arena-race/building.js";
import { ARENA_MAP_NAMES, arenaMap } from "../src/shared/games/car-arena-race/maps.js";
import { SPAWN_RADIUS } from "../src/shared/games/car-arena-race/spawn.js";
import { CAR_LENGTH } from "../src/shared/games/cars/constants.js";

/**
 * The CPU_ car-arena-race maps are made for the CPU drivers: each must pass its level's bar in the CPU
 * harness (`scripts/cpu-map-harness.ts`: CPU-only games with the real sim) with CPUs of every difficulty
 * (8 of one level at a time). Here a shorter run than the harness's default (3 seeds × 3 simulated minutes
 * per map and CPU level; seeded, so the result is always the same); `npm run cpu-maps` runs the full one.
 */
const CPU_MAPS = ARENA_MAP_NAMES.filter(name => name.startsWith("CPU_"));

describe("car-arena-race CPU_ maps", () => {
  it("are ten, from easy to hard, each named CPU_<level>_…", () => {
    assert.strictEqual(CPU_MAPS.length, 10);
    const levels = CPU_MAPS.map(name => /^CPU_(easy|medium|hard)_[a-z0-9_]+$/.exec(name)?.[1]);
    assert.ok(levels.every(level => level !== undefined), `names: ${CPU_MAPS.join(", ")}`);
    assert.deepStrictEqual(
      { easy: 3, medium: 4, hard: 3 },
      Object.fromEntries(["easy", "medium", "hard"].map(level => [level, levels.filter(l => l === level).length])),
    );
  });

  for (const name of CPU_MAPS) {
    describe(name, () => {
      it("has room for the cars to spawn, clear of every building", () => {
        const map = arenaMap(name);
        assert.strictEqual(map.name, name);
        assert.ok((map.buildings ?? []).length <= MAX_MAP_BUILDINGS);
        for (let a = 0; a < 2 * Math.PI; a += Math.PI / 32) {
          const x = map.spawn.x + Math.cos(a) * SPAWN_RADIUS;
          const y = map.spawn.y + Math.sin(a) * SPAWN_RADIUS;
          assert.ok(!(map.buildings ?? []).some(b => isInBuilding(b, x, y, CAR_LENGTH)), `spawn spot (${x.toFixed(0)}, ${y.toFixed(0)})`);
        }
      });

      for (const cpuLevel of CPU_LEVELS) {
        it(`passes the CPU harness at its level (${levelOf(name)}) with ${cpuLevel} CPUs`, function () {
          this.timeout(120_000);
          const mix = onlyLevel(cpuLevel);
          const summary = summarize(runHarness(name, 3, 3, mix));
          const failed = failures(summary, levelOf(name), mix);
          assert.deepStrictEqual(failed, [], formatSummary(name, summary));
        });
      }
    });
  }
});
