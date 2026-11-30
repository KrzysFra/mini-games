/**
 * The hard CPUs' strategy (`CpuDriver`, level "hard"): while in danger, go for the orange circle (the
 * rule) or skip it and race for the green one, taking the lost life. Pure, deterministic.
 *
 * The rules it reasons with (`shared/games/car-arena-race/circles.ts`): a car in danger that never
 * reaches the orange circle always loses a life, either as the last one left in danger, or when
 * anyone reaches the green circle while the orange one is still there, which costs a life to *every*
 * car still in danger. Whoever reaches the green circle is out of the next danger (the green circle
 * turns into the next orange one, with everybody else in danger).
 *
 * The value of an outcome is a win chance from lives alone (`winChance`: a model where every event
 * costs a uniformly random car in the round a life), so a lost life of ours is weighed against the
 * lives it costs the others (eliminating a car is worth more than just a life: one rival less).
 * Arrival times come from the driver (seconds, per car and circle), uncertain: "a before b" is a soft
 * probability (`before`), and each option's outcomes are enumerated over who loses a life.
 */

/** A car in the round as the strategy sees it: lives, danger and estimated seconds to each circle. */
export interface StrategyCar {
  id: string;
  lives: number;
  danger: boolean;
  /** Seconds to the orange circle (Infinity: no way there / no circle). */
  toOrange: number;
  /** Seconds to the green circle. */
  toGreen: number;
}

/** Uncertainty of the arrival estimates: seconds, plus a share of the time. */
const SIGMA_S = 0.2;
const SIGMA_SHARE = 0.1;

/** The chance that something taking `a` seconds happens before one taking `b` (logistic in the gap). */
export function before(a: number, b: number): number {
  if (a === b) return 0.5;
  if (!Number.isFinite(a)) return 0;
  if (!Number.isFinite(b)) return 1;
  const sigma = SIGMA_S + SIGMA_SHARE * (a + b) / 2;
  return 1 / (1 + Math.exp((a - b) / sigma));
}

const winMemo = new Map<string, number>();

/**
 * Our chance to win with `mine` lives against cars with `others` lives, when every event from now
 * on costs a uniformly random car still in the round one life (equal drivers, so only lives count).
 */
export function winChance(mine: number, others: readonly number[]): number {
  if (mine <= 0) return 0;
  const alive = others.filter(lives => lives > 0).sort((a, b) => a - b);
  if (alive.length === 0) return 1;
  const key = `${mine}|${alive.join(",")}`;
  const memo = winMemo.get(key);
  if (memo !== undefined) return memo;
  const n = alive.length + 1;
  let chance = winChance(mine - 1, alive) / n;
  for (let i = 0; i < alive.length; i++) chance += winChanceAfter(mine, alive, i) / n;
  winMemo.set(key, chance);
  return chance;
}

const winChanceAfter = (mine: number, others: readonly number[], loser: number) =>
  winChance(mine, others.map((lives, i) => (i === loser ? lives - 1 : lives)));

/** `winChance` after one more event that can't cost us a life (we reached the green circle: safe from the next danger). */
export function winChanceSafeNext(mine: number, others: readonly number[]): number {
  if (mine <= 0) return 0;
  const alive = others.filter(lives => lives > 0);
  if (alive.length === 0) return 1;
  let chance = 0;
  for (let i = 0; i < alive.length; i++) chance += winChanceAfter(mine, alive, i);
  return chance / alive.length;
}

/** Cars whose loss is as good as certain either way aren't branched on. */
const SURE = 1e-3;

/**
 * The expected win chance when each car `i` loses a life with chance `loss[i]` (independently), us
 * (index `self`) included; with chance `safeNext` we are also out of the next danger.
 */
function expectedWin(lives: readonly number[], loss: readonly number[], self: number, safeNext: number): number {
  const branching: number[] = [];
  const base = [...lives];
  for (let i = 0; i < lives.length; i++) {
    if (loss[i] >= 1 - SURE) base[i]--;
    else if (loss[i] > SURE) branching.push(i);
  }
  let total = 0;
  const after = [...base];
  for (let mask = 0; mask < 1 << branching.length; mask++) {
    let chance = 1;
    for (let b = 0; b < branching.length; b++) {
      const i = branching[b];
      const lost = (mask >> b) & 1;
      after[i] = base[i] - lost;
      chance *= lost ? loss[i] : 1 - loss[i];
    }
    const mine = after[self];
    const others = after.filter((_, i) => i !== self);
    const win = safeNext > 0
      ? safeNext * winChanceSafeNext(mine, others) + (1 - safeNext) * winChance(mine, others)
      : winChance(mine, others);
    total += chance * win;
  }
  return total;
}

/** Each option's expected win chance for car `selfId` (in danger, with an orange circle out). */
export interface StrategyValues {
  orange: number;
  green: number;
}

export function strategyValues(selfId: string, cars: readonly StrategyCar[]): StrategyValues {
  const self = cars.findIndex(car => car.id === selfId);
  const me = cars[self];
  const lives = cars.map(car => car.lives);
  const inDanger = cars.map((car, i) => i).filter(i => cars[i].danger);
  const others = inDanger.filter(i => i !== self);
  // The first car out of danger to reach the green circle (every car in danger then loses a life)
  const safeToGreen = Math.min(Infinity, ...cars.filter(car => !car.danger).map(car => car.toGreen));

  // Orange: the last of the cars in danger to get there loses a life, and so does everyone in danger
  // when a car out of danger reaches the green circle first
  const orangeLoss = cars.map((car, i) => {
    if (!car.danger) return 0;
    let last = 1;
    for (const j of inDanger) if (j !== i) last *= before(cars[j].toOrange, car.toOrange);
    const greenFirst = before(safeToGreen, car.toOrange);
    return 1 - (1 - last) * (1 - greenFirst);
  });
  const orange = expectedWin(lives, orangeLoss, self, 0);

  // Green: we lose a life for sure (as the last in danger, or hit when we reach the green circle);
  // the others in danger lose one if the green circle is reached (by us or a car out of danger)
  // before they reach the orange one
  const greenLoss = cars.map((car, i) => {
    if (i === self) return 1;
    if (!car.danger) return 0;
    return 1 - (1 - before(safeToGreen, car.toOrange)) * (1 - before(me.toGreen, car.toOrange));
  });
  // Out of the next danger if we get to the green circle first, while the orange one is still there
  let othersSettled = 1;
  for (const j of others) othersSettled *= before(cars[j].toOrange, me.toGreen);
  const safeNext = (others.length ? 1 - othersSettled : 0) * before(me.toGreen, safeToGreen);
  const green = expectedWin(lives, greenLoss, self, safeNext);
  return { orange, green };
}
