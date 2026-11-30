import { INPUT_BUTTONS, TICK_RATE } from "../../../shared/constants.js";
import { copyBall, createBall, stepBall, BALL_EVENT, type BallState } from "../../../shared/games/pill-volley/ball.js";
import {
  BALL_RADIUS, COURT_HALF_LENGTH, COURT_HALF_WIDTH, JUMP_RISE_S, PHYSICS_STEP_S, PHYSICS_SUBSTEPS, SET_ZONE_X,
  VOLLEY_WALK,
} from "../../../shared/games/pill-volley/constants.js";
import type { CpuSkill } from "../../../shared/games/pill-volley/settings.js";
import {
  formationSpot, isInCourt, teamMembers, teamSide, type VolleyInput, type VolleyWorld,
} from "../../../shared/games/pill-volley/world.js";

/**
 * pill-volley's CPU pills (server only): each tick, every CPU's stick and buttons, from the world as
 * the sim has it. They play as a team with whoever else is on it (players included): the ball's flight
 * is forecast (the shared `stepBall`, net and sand included, no touches), the pill that gets to where it
 * comes down first takes it (a CPU walks there; a player is trusted to), the next touch's pill goes where
 * the ball will go (the setter's spot, an attacker's approach), the rest cover. A third touch they can
 * reach high enough near the net is jumped for (a spike), timed on the forecast; at the net they jump to
 * block the other team's set attacker; a ball they'd only reach late they dive for. Aims (serves, spikes,
 * balls sent over) go where the other team isn't. Their skill sets how late they react, how fast they
 * move, how close to the ball they get, how often they spike, block and dive and whether they leave
 * balls going out.
 */

interface CpuTuning {
  /** Ticks before a new flight (a touch, the net) is noticed. */
  reactTicks: number;
  /** Share of full speed it moves at. */
  pace: number;
  /** How far off the ideal spot it stands (field units, rolled per touch). */
  spotError: number;
  /** Chance of misjudging a flight badly (standing ~`MISJUDGE_DISTANCE` off: the ball drops, or a late dash). */
  misjudge: number;
  spikeChance: number;
  blockChance: number;
  diveChance: number;
  /** Leaves a ball alone that will come down at least this far out (Infinity: never). */
  leaveOutBy: number;
  /** Chance of aiming at the biggest gap (else a random aim). */
  smartAim: number;
  /** The jump's timing error, ticks (±). */
  jumpJitter: number;
}

export const CPU_TUNING: Record<CpuSkill, CpuTuning> = {
  easy: { reactTicks: 11, pace: 0.78, spotError: 40, misjudge: 0.16, spikeChance: 0.45, blockChance: 0, diveChance: 0.2, leaveOutBy: Infinity, smartAim: 0.1, jumpJitter: 2 },
  normal: { reactTicks: 7, pace: 0.92, spotError: 14, misjudge: 0.06, spikeChance: 0.85, blockChance: 0.45, diveChance: 0.6, leaveOutBy: 70, smartAim: 0.5, jumpJitter: 1 },
  hard: { reactTicks: 4, pace: 1, spotError: 5, misjudge: 0.015, spikeChance: 1, blockChance: 0.85, diveChance: 0.95, leaveOutBy: 25, smartAim: 0.9, jumpJitter: 0 },
};

/** A player this close to a ball's spot is trusted to take it (further off: only if heading there). */
const PLAYER_TRUSTED_DISTANCE = 90;
/** How far off a misjudged flight puts a CPU. */
const MISJUDGE_DISTANCE = 110;
/** Forecast this many physics steps ahead (4 s). */
const FORECAST_STEPS = 4 * TICK_RATE * PHYSICS_SUBSTEPS;
/** Ground touches are planned at this height (the middle of the reach, a little high). */
const PLAN_CONTACT_Z = 118;
/** Spikes are planned at this height (the jump's reach near its apex). */
const PLAN_SPIKE_Z = 262;
/** Spikes only this close to the net. */
const SPIKE_MAX_NET_DISTANCE = 300;
/** Ticks from pressing jump to the reach meeting a ball at `PLAN_SPIKE_Z`. */
const JUMP_LEAD_TICKS = Math.round(JUMP_RISE_S * 0.72 * TICK_RATE);

/** The ball's forecast flight, one entry per physics step from now. */
class Forecast {
  x = new Float64Array(FORECAST_STEPS);
  y = new Float64Array(FORECAST_STEPS);
  z = new Float64Array(FORECAST_STEPS);
  vz = new Float64Array(FORECAST_STEPS);
  /** Entries filled (up to and including the first landing). */
  length = 0;
  /** The first landing's index (−1: none in the window). */
  landing = -1;
  private ball = createBall();

  compute(from: BallState) {
    const ball = copyBall(from, this.ball);
    this.length = 0;
    this.landing = -1;
    for (let i = 0; i < FORECAST_STEPS; i++) {
      const event = stepBall(ball, PHYSICS_STEP_S);
      this.x[i] = ball.x; this.y[i] = ball.y; this.z[i] = ball.z; this.vz[i] = ball.vz;
      this.length = i + 1;
      if (event === BALL_EVENT.GROUND) { this.landing = i; break; }
    }
  }

  /** The first step the ball comes down through height `z` on side `s` (descending), from step `from`; −1 if none. */
  descendsThrough(z: number, s: number, from = 0, maxNetDistance = Infinity): number {
    for (let i = from; i < this.length; i++) {
      if (this.vz[i] < 0 && this.z[i] <= z && s * this.x[i] > BALL_RADIUS && s * this.x[i] < maxNetDistance) return i;
      // Below the height on the wrong side going down: it won't come back up
    }
    return -1;
  }
}

interface CpuMind {
  skill: CpuTuning;
  /** Where it's going, and the error rolled for the current flight. */
  targetX: number;
  targetY: number;
  errX: number;
  errY: number;
  /** The flight (contacts + net hits) it last reacted to, and when that one began. */
  seenFlight: number;
  flightTick: number;
  /** The buttons it held last tick (a press needs a release first). */
  lastButtons: number;
  /** Serve: the tick it means to serve at, and its aim. */
  serveAt: number;
  aimX: number;
  aimY: number;
  /** It means to spike / block the current flight. */
  willSpike: boolean;
  willBlock: boolean;
  willDive: boolean;
}

export class VolleyCpus {
  readonly inputs = new Map<string, VolleyInput>();
  private minds = new Map<string, CpuMind>();
  private forecast = new Forecast();

  constructor(private random: () => number = Math.random) {}

  add(id: string, skill: CpuSkill) {
    this.minds.set(id, {
      skill: CPU_TUNING[skill], targetX: 0, targetY: 0, errX: 0, errY: 0, seenFlight: -1, flightTick: 0,
      lastButtons: 0, serveAt: -1, aimX: 0, aimY: 0, willSpike: false, willBlock: false, willDive: false,
    });
    this.inputs.set(id, { x: 0, y: 0, buttons: 0 });
  }

  remove(id: string) {
    this.minds.delete(id);
    this.inputs.delete(id);
  }

  has(id: string): boolean {
    return this.minds.has(id);
  }

  ids(): IterableIterator<string> {
    return this.minds.keys();
  }

  setSkill(skill: CpuSkill) {
    for (const mind of this.minds.values()) mind.skill = CPU_TUNING[skill];
  }

  /** Every CPU's input for the next tick. */
  think(world: VolleyWorld) {
    if (this.minds.size === 0) return;
    const { rally } = world;
    this.forecast.compute(world.ball);
    const flight = rally.contacts * 1000 + rally.netHits;
    for (const [id, mind] of this.minds) {
      if (mind.seenFlight !== flight) {
        mind.seenFlight = flight;
        mind.flightTick = rally.tick;
        mind.errX = (this.random() * 2 - 1) * mind.skill.spotError;
        mind.errY = (this.random() * 2 - 1) * mind.skill.spotError;
        if (this.random() < mind.skill.misjudge) {
          const a = this.random() * 2 * Math.PI;
          mind.errX += Math.cos(a) * MISJUDGE_DISTANCE;
          mind.errY += Math.sin(a) * MISJUDGE_DISTANCE;
        }
        mind.willSpike = this.random() < mind.skill.spikeChance;
        mind.willBlock = this.random() < mind.skill.blockChance;
        mind.willDive = this.random() < mind.skill.diveChance;
        mind.aimX = 0;
        mind.aimY = 0;
      }
      const input = this.inputs.get(id);
      const body = world.ground.pills.get(id);
      const pill = world.pills.get(id);
      if (!body || !pill) continue;
      let buttons = 0;
      let stickX = 0;
      let stickY = 0;
      const plan = this.plan(world, id, mind);
      if (plan.press) buttons = plan.press;
      if (plan.aim) {
        stickX = mind.aimX;
        stickY = mind.aimY;
      } else {
        const dx = mind.targetX - body.position.x;
        const dy = mind.targetY - body.position.y;
        const d = Math.hypot(dx, dy);
        const pace = mind.skill.pace * Math.min(1, d / 45);
        if (d > 5) { stickX = dx / d * pace; stickY = dy / d * pace; }
        if (plan.diveX !== undefined) { stickX = plan.diveX; stickY = plan.diveY; }
      }
      // A press needs the button up the tick before
      if (buttons & mind.lastButtons) buttons = 0;
      mind.lastButtons = buttons;
      input.x = stickX;
      input.y = stickY;
      input.buttons = buttons;
    }
  }

  /** Sets the mind's target (and aim); returns what to press this tick. */
  private plan(world: VolleyWorld, id: string, mind: CpuMind): { press?: number, aim?: boolean, diveX?: number, diveY?: number } {
    const { rally } = world;
    const pill = world.pills.get(id);
    const body = world.ground.pills.get(id);
    const team = pill.team;
    const s = teamSide(team);
    const members = teamMembers(world, team);
    const index = members.indexOf(id);
    const base = formationSpot(team, index, members.length);
    const reacting = rally.tick - mind.flightTick < mind.skill.reactTicks;

    switch (rally.phase) {
      case "intro":
        return {};
      case "serve":
      case "toss": {
        if (id === rally.server) {
          if (rally.phase === "serve") {
            if (mind.serveAt < 0) {
              mind.serveAt = rally.tick + Math.round((0.7 + 0.9 * this.random()) * TICK_RATE);
              this.chooseAim(world, team, mind);
            }
            mind.targetX = body.position.x;
            mind.targetY = body.position.y;
            if (rally.tick >= mind.serveAt) { mind.serveAt = -1; return { press: INPUT_BUTTONS.ACTION, aim: true }; }
            return {};
          }
          return { aim: true };
        }
        mind.serveAt = -1;
        // Receiving: a little deeper; serving: the formation
        const receiving = rally.servingTeam !== team;
        mind.targetX = base.x + (receiving ? s * 60 : 0);
        mind.targetY = base.y;
        return {};
      }
      case "point":
      case "setOver":
      case "matchOver": {
        mind.serveAt = -1;
        if (id === rally.server) return {};
        mind.targetX = base.x;
        mind.targetY = base.y;
        // Winners hop about
        const won = rally.phase === "matchOver" ? rally.matchWinner === team : rally.pointWinner === team;
        if (won && pill.z === 0 && this.random() < (rally.phase === "point" ? 0.06 : 0.1)) return { press: INPUT_BUTTONS.ACTION };
        return {};
      }
    }

    // The rally
    if (reacting) return {};
    const f = this.forecast;
    const ownBall = rally.touchTeam === team;
    const nextTouch = ownBall ? rally.touches : 0;
    const mayTouch = !ownBall || rally.touches < 3;

    // Where it comes down on our side (ground touch height)
    const ground = mayTouch ? f.descendsThrough(PLAN_CONTACT_Z, s) : -1;
    if (ground >= 0) {
      const landing = f.landing >= 0 ? f.landing : f.length - 1;
      const landX = f.x[landing];
      const landY = f.y[landing];
      const outBy = Math.max(Math.abs(landX) - COURT_HALF_LENGTH, Math.abs(landY) - COURT_HALF_WIDTH);
      // Going out: leave it (only balls from the other team)
      if (nextTouch === 0 && !isInCourt(landX, landY) && outBy > mind.skill.leaveOutBy && s * landX > 0) {
        mind.targetX = base.x;
        mind.targetY = base.y;
        // Out of its way
        const dx = body.position.x - f.x[ground];
        const dy = body.position.y - f.y[ground];
        const d = Math.hypot(dx, dy);
        if (d < 110) { mind.targetX = body.position.x + dx / (d || 1) * 120; mind.targetY = body.position.y + dy / (d || 1) * 120; }
        return {};
      }

      // A spike on the third touch: the ball high enough near the net
      if (nextTouch === 2 && mind.willSpike) {
        const high = f.descendsThrough(PLAN_SPIKE_Z, s, 0, SPIKE_MAX_NET_DISTANCE);
        if (high >= 0 && this.takes(world, id, f.x[high], f.y[high])) {
          // Stand a little behind the ball (on our side) so it meets the hands in front
          mind.targetX = f.x[high] + s * 14 + mind.errX * 0.5;
          mind.targetY = f.y[high] + mind.errY * 0.5;
          const ticks = high / PHYSICS_SUBSTEPS;
          const near = Math.hypot(mind.targetX - body.position.x, mind.targetY - body.position.y) < 60;
          const lead = JUMP_LEAD_TICKS + Math.round((this.random() * 2 - 1) * mind.skill.jumpJitter);
          if (pill.z > 0) {
            if (mind.aimX === 0 && mind.aimY === 0) this.chooseAim(world, team, mind);
            return { aim: true };
          }
          if (near && ticks <= lead && pill.dive === 0 && pill.recover === 0) {
            this.chooseAim(world, team, mind);
            return { press: INPUT_BUTTONS.ACTION, aim: true };
          }
          return {};
        }
      }

      if (this.takes(world, id, f.x[ground], f.y[ground])) {
        mind.targetX = f.x[ground] + mind.errX;
        mind.targetY = f.y[ground] + mind.errY;
        const ticks = ground / PHYSICS_SUBSTEPS;
        // About to touch: the stick aims (sent over on the third touch)
        if (nextTouch === 2 && ticks <= 2) {
          if (mind.aimX === 0 && mind.aimY === 0) this.chooseAim(world, team, mind);
          return { aim: true };
        }
        // Too far to get there walking: dive at the end
        const distance = Math.hypot(f.x[ground] - body.position.x, f.y[ground] - body.position.y);
        const walkable = VOLLEY_WALK.speed * mind.skill.pace * ticks / TICK_RATE;
        if (mind.willDive && distance > walkable + 30 && distance < walkable + 150 && ticks <= 8 && ticks >= 3 && pill.z === 0) {
          const d = distance || 1;
          return {
            press: INPUT_BUTTONS.SECONDARY,
            diveX: (f.x[ground] - body.position.x) / d,
            diveY: (f.y[ground] - body.position.y) / d,
          };
        }
        return {};
      }

      // Not ours to take: get ready for the next touch
      this.support(world, id, mind, nextTouch, f.x[ground], f.y[ground]);
      return {};
    }

    // The ball is (or is going) on the other side: defend; maybe block their attack
    if (!ownBall && rally.touchTeam >= 0 || ownBall && rally.touches >= 3) {
      const theirs = rally.touchTeam === 1 - team && rally.touches === 2;
      const front = index === 0 && members.length >= 2 || members.length === 1;
      if (theirs && front && mind.willBlock) {
        const attack = f.descendsThrough(PLAN_SPIKE_Z + 10, -s, 0, 220);
        if (attack >= 0) {
          mind.targetX = s * 40;
          mind.targetY = Math.max(-COURT_HALF_WIDTH, Math.min(COURT_HALF_WIDTH, f.y[attack]));
          const ticks = attack / PHYSICS_SUBSTEPS;
          const near = Math.hypot(mind.targetX - body.position.x, mind.targetY - body.position.y) < 70;
          if (near && pill.z === 0 && ticks <= JUMP_LEAD_TICKS + 3) return { press: INPUT_BUTTONS.ACTION };
          return {};
        }
      }
      this.defend(world, mind, index, members.length, team);
      return {};
    }

    mind.targetX = base.x;
    mind.targetY = base.y;
    return {};
  }

  /**
   * Whether pill `id` is the one of its team to take the ball at (x, y) in `steps` physics steps: the
   * one who gets there first (players move at full speed), never the last toucher (teams of one aside).
   */
  private takes(world: VolleyWorld, id: string, x: number, y: number): boolean {
    const { rally } = world;
    const team = world.pills.get(id).team;
    const members = teamMembers(world, team);
    let best = "";
    let bestTime = Infinity;
    for (const other of members) {
      if (members.length > 1 && rally.touchTeam === team && other === rally.lastToucher && !rally.lastBlock) continue;
      const body = world.ground.pills.get(other);
      const p = body.position;
      const mind = this.minds.get(other);
      const distance = Math.hypot(p.x - x, p.y - y);
      let time = distance / (VOLLEY_WALK.speed * (mind?.skill.pace ?? 1));
      // A player not yet there and not heading there may not go for it: the CPUs cover (slower counts double)
      if (!mind && distance > PLAYER_TRUSTED_DISTANCE) {
        const towards = (body.velocity.x * (x - p.x) + body.velocity.y * (y - p.y)) / distance;
        const speed = Math.hypot(body.velocity.x, body.velocity.y);
        if (towards < 0.5 * speed || speed < 1) time *= 2;
      }
      if (time < bestTime - 1e-6) { bestTime = time; best = other; }
    }
    return best === id;
  }

  /** Not taking this touch: where to stand for the next one. */
  private support(world: VolleyWorld, id: string, mind: CpuMind, nextTouch: number, ballX: number, ballY: number) {
    const pill = world.pills.get(id);
    const team = pill.team;
    const s = teamSide(team);
    if (nextTouch === 0) {
      // The pass goes to the setter's spot: whoever (not taking the ball) is nearest it goes there
      const spotX = s * SET_ZONE_X;
      const spotY = Math.max(-150, Math.min(150, ballY * 0.35));
      if (this.nearestTo(world, team, spotX, spotY, ballX, ballY) === id) {
        mind.targetX = spotX;
        mind.targetY = spotY;
        return;
      }
    }
    // Attackers wait off the net, on the far side of the ball from their teammates
    const body = world.ground.pills.get(id);
    const lane = body.position.y >= ballY ? 1 : -1;
    mind.targetX = s * (nextTouch === 2 ? 380 : 330);
    mind.targetY = Math.max(-COURT_HALF_WIDTH + 40, Math.min(COURT_HALF_WIDTH - 40, ballY + lane * 170));
  }

  /** The pill (of `team`, besides whoever is nearest the ball at (bx, by)) nearest a spot. */
  private nearestTo(world: VolleyWorld, team: number, x: number, y: number, bx: number, by: number): string {
    const members = teamMembers(world, team);
    let taker = "";
    let takerD = Infinity;
    for (const id of members) {
      const p = world.ground.pills.get(id).position;
      const d = Math.hypot(p.x - bx, p.y - by);
      if (d < takerD) { takerD = d; taker = id; }
    }
    let best = "";
    let bestD = Infinity;
    for (const id of members) {
      if (id === taker && members.length > 1) continue;
      const p = world.ground.pills.get(id).position;
      const d = Math.hypot(p.x - x, p.y - y);
      if (d < bestD) { bestD = d; best = id; }
    }
    return best;
  }

  /** The ball on the other side: spread out to cover the half (the front pill near the net). */
  private defend(world: VolleyWorld, mind: CpuMind, index: number, size: number, team: number) {
    const s = teamSide(team);
    const spots: [number, number][][] = [
      [[340, 0]],
      [[250, -140], [360, 140]],
      [[150, 0], [400, -160], [400, 160]],
      [[130, -140], [130, 140], [420, -170], [420, 170]],
    ];
    const row = spots[Math.max(0, Math.min(3, size - 1))];
    const [x, y] = row[index % row.length];
    mind.targetX = s * x;
    mind.targetY = y;
    // Lean towards the ball's side
    mind.targetY += Math.max(-60, Math.min(60, world.ball.y * 0.25));
  }

  /** Pick a stick aim for a shot over the net: the biggest gap in the other team's half (smart), else random. */
  private chooseAim(world: VolleyWorld, team: number, mind: CpuMind) {
    const s = teamSide(team);
    const choices: [number, number, number, number][] = [];
    // forward (+ short), across, and the ground point it roughly aims at
    for (const forward of [1, 0, -1]) {
      for (const across of [-0.9, 0, 0.9]) {
        const d = forward > 0 ? 230 : forward < 0 ? 545 : 430;
        choices.push([forward, across, -s * d, across * 255]);
      }
    }
    let pick = choices[Math.floor(this.random() * choices.length)];
    if (this.random() < mind.skill.smartAim) {
      let best = -Infinity;
      for (const choice of choices) {
        let nearest = Infinity;
        for (const other of teamMembers(world, 1 - team)) {
          const p = world.ground.pills.get(other).position;
          nearest = Math.min(nearest, Math.hypot(p.x - choice[2], p.y - choice[3]));
        }
        // A little randomness so it isn't the same spot every time
        const value = nearest + this.random() * 60;
        if (value > best) { best = value; pick = choice; }
      }
    }
    // The stick: forward is towards the net (−s along x)
    mind.aimX = -s * pick[0];
    mind.aimY = pick[1];
    if (mind.aimX === 0 && mind.aimY === 0) mind.aimY = 0.01;
  }
}
