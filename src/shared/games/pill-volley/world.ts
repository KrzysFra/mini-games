import Matter from "matter-js";
import { INPUT_BUTTONS } from "../../constants.js";
import { MATTER_BASE_DELTA_MS } from "../pill-street/constants.js";
import {
  createPillWorld, destroyPillWorld, placePill, readPill, removePill, walkPill, wallsAround, writePill,
  type PillSnapshot, type PillWorld, type WallRect,
} from "../pill-street/world.js";
import {
  BALL_EVENT, createBall, heightAtNet, launchWithApex, launchWithSpeed, type BallState, stepBall, type Point3,
} from "./ball.js";
import {
  AIR_CONTROL, AIR_REACH, AIR_REACH_HIGH, AIR_REACH_LOW, ATTACK_ZONE_X, BALL_GRAVITY, BALL_RADIUS, BLOCK_SPEED, CONTACT_COOLDOWN_STEPS,
  CONTACT_MAX_RISE, COURT_HALF_LENGTH, COURT_HALF_WIDTH, DIG_APEX, DIVE_DRAG, DIVE_REACH, DIVE_RECOVER_TICKS, DIVE_SPEED,
  DIVE_TICKS, GROUND_REACH, GROUND_REACH_HIGH, GROUND_REACH_LOW, INTRO_TICKS, JUMP_SPEED, MATCH_OVER_TICKS,
  NET_HEIGHT, NET_THICKNESS, OVER_APEX, PASS_APEX, PILL_GRAVITY, POINT_TICKS, RUNOFF_BACK, RUNOFF_FRONT, RUNOFF_X,
  SERVE_APEX, SERVE_AUTO_TICKS, SERVE_HOLD_Z, SERVE_LINE_OFFSET, SERVE_MIN_TICKS, SERVE_TOSS_SPEED, SERVE_TOSS_TICKS,
  SET_APEX, SET_OVER_TICKS, SET_ZONE_X, SPIKE_SPEED, VOLLEY_WALK,
} from "./constants.js";

const { Body, Engine } = Matter;

/**
 * pill-volley's simulation: pill-street's ground world (one matter circle per pill: walking, bumping
 * into teammates, never through the net) plus what volleyball adds, all pure (a function of world,
 * inputs and the step) so the server and every client's prediction run it identically:
 * - each pill's height (`z`, `vz`: jumps), its dive (X: a lunge, then a moment in the sand), the
 *   buttons it held last tick (presses are edges);
 * - the ball (`ball.ts`): a 3D flight, the net, the sand;
 * - contacts: the ball meeting a pill's reach. Touches on the ground are automatic (pass, set, then
 *   over the net, by the team's touch count); in the air (A jumps) a contact is a spike, or at the net
 *   against the other team's attack, a block. The aim of a serve, a spike or a ball sent over is the
 *   stick (towards the net = short, away = deep, up / down = the far / near side); passes and sets
 *   go to the team's setter / attacker spots on their own. Every touch is a little off, more when the
 *   ball was at the edge of the reach or came in fast (a hash of the tick: deterministic);
 * - the rules (`VolleyRally`): rally scoring, three touches a team, no one touching twice in a row
 *   (a block doesn't count; teams of one may), the serve rotating through a team when it wins it back,
 *   sets to `pointsToWin` (win by two, capped), matches of `setsToWin` sets, then a new match.
 */

export type Team = 0 | 1;
/** Which way a team's half lies: team 0 on the left (−1), team 1 on the right (+1). */
export const teamSide = (team: number): number => (team === 0 ? -1 : 1);

export type VolleyPhase = "intro" | "serve" | "toss" | "rally" | "point" | "setOver" | "matchOver";

/** A contact's kind (`VolleyRally.contactKind`), also the animation the client plays. */
export const CONTACT = {
  NONE: 0,
  PASS: 1,
  SET: 2,
  OVER: 3,
  SPIKE: 4,
  BLOCK: 5,
  SERVE: 6,
  DIG: 7,
} as const;
export type ContactKind = typeof CONTACT[keyof typeof CONTACT];

/** What a pill has beyond its footprint: height, jump, dive, team. */
export interface VolleyPillState {
  /** Height of its feet above the sand, and vertical speed (per second). */
  z: number;
  vz: number;
  team: number;
  seat: number;
  /** The buttons it held last tick (`INPUT_BUTTONS`): a press is a bit set now and not then. */
  held: number;
  /** Ticks left of a dive's lunge, then of lying in the sand. */
  dive: number;
  recover: number;
  /** The lunge's direction (unit). */
  diveX: number;
  diveY: number;
}

export type VolleyPillSnapshot = PillSnapshot & VolleyPillState;

/** A pill's input for one tick: the stick (ground direction, length ≤ 1) and the held buttons. */
export interface VolleyInput {
  x: number;
  y: number;
  buttons: number;
}

/** The match rules (from the room's settings). */
export interface VolleyRules {
  pointsToWin: number;
  setsToWin: number;
}

export const DEFAULT_RULES: VolleyRules = { pointsToWin: 11, setsToWin: 1 };

/** The rules' state: everything numbers and strings, mirrored field by field by the room state (`RALLY_FIELDS`). */
export interface VolleyRally {
  phase: VolleyPhase;
  /** Ticks into the phase, and since the world started (seeds the touches' error). */
  phaseTick: number;
  tick: number;
  /** Matches started (the first serve alternates). */
  match: number;
  servingTeam: number;
  /** The pill serving (or about to: it walks to the serve spot meanwhile); "" = none. */
  server: string;
  /** The team that touched the ball last (−1: nobody yet) and its touches since it got the ball. */
  touchTeam: number;
  touches: number;
  lastToucher: string;
  /** The last touch was a block (the blocker may touch again, the team has three touches). */
  lastBlock: boolean;
  /** No touch for this many physics steps (right after one). */
  cooldown: number;
  /** The ball is a serve no one on the other team has touched yet (an ace if it comes down in). */
  serveInPlay: boolean;
  /** The ball hit the net since the last touch. */
  netSinceTouch: boolean;
  score0: number;
  score1: number;
  sets0: number;
  sets1: number;
  /** How many times each team has won the serve back: its next server (by seat order). */
  serveIndex0: number;
  serveIndex1: number;
  /** The last point's team (−1 = none yet this rally) and why: "in", "out", "ace", "kill", "block", "net". */
  pointWinner: number;
  pointReason: string;
  /** The last set's and match's winner (−1 = none). */
  setWinner: number;
  matchWinner: number;
  /** Touches this rally (both teams). */
  rallyTouches: number;
  /** Contacts since the world started, the last one's pill and kind (the client animates each once). */
  contacts: number;
  contactPill: string;
  contactKind: number;
  /** Bounces on the sand and hits of the net since the world started (the client's thuds). */
  bounces: number;
  netHits: number;
}

/** The fields of `VolleyRally`, for copying it to and from the room state. */
export const RALLY_FIELDS: readonly (keyof VolleyRally)[] = [
  "phase", "phaseTick", "tick", "match", "servingTeam", "server", "touchTeam", "touches", "lastToucher", "lastBlock",
  "cooldown", "serveInPlay", "netSinceTouch", "score0", "score1", "sets0", "sets1", "serveIndex0", "serveIndex1",
  "pointWinner", "pointReason", "setWinner", "matchWinner", "rallyTouches", "contacts", "contactPill", "contactKind",
  "bounces", "netHits",
];

export const createRally = (): VolleyRally => ({
  phase: "intro", phaseTick: 0, tick: 0, match: 0, servingTeam: 0, server: "", touchTeam: -1, touches: 0,
  lastToucher: "", lastBlock: false, cooldown: 0, serveInPlay: false, netSinceTouch: false, score0: 0, score1: 0,
  sets0: 0, sets1: 0, serveIndex0: 0, serveIndex1: 0, pointWinner: -1, pointReason: "", setWinner: -1, matchWinner: -1,
  rallyTouches: 0, contacts: 0, contactPill: "", contactKind: 0, bounces: 0, netHits: 0,
});

export function copyRally(from: VolleyRally, to: VolleyRally): VolleyRally {
  const target = to as unknown as Record<string, unknown>;
  const source = from as unknown as Record<string, unknown>;
  for (const key of RALLY_FIELDS) target[key] = source[key];
  return to;
}

export interface VolleyWorld {
  /** The pills' footprints (matter bodies, walls, the net). */
  ground: PillWorld;
  /** Each pill's volleyball state, by id. */
  pills: Map<string, VolleyPillState>;
  ball: BallState;
  rally: VolleyRally;
  rules: VolleyRules;
}

/** The walls round the run-off, and the net down the middle (all the way across, so no one walks round it). */
export function courtWalls(): WallRect[] {
  return [
    ...wallsAround(-RUNOFF_X, -COURT_HALF_WIDTH - RUNOFF_BACK, RUNOFF_X, COURT_HALF_WIDTH + RUNOFF_FRONT),
    { x: 0, y: (RUNOFF_FRONT - RUNOFF_BACK) / 2, width: NET_THICKNESS, depth: 2 * COURT_HALF_WIDTH + RUNOFF_BACK + RUNOFF_FRONT + 800 },
  ];
}

export function createVolleyWorld(rules: VolleyRules = DEFAULT_RULES): VolleyWorld {
  return { ground: createPillWorld([], courtWalls()), pills: new Map(), ball: createBall(), rally: createRally(), rules: { ...rules } };
}

export function destroyVolleyWorld(world: VolleyWorld): void {
  destroyPillWorld(world.ground);
  world.pills.clear();
}

/** Put a pill in the world at a snapshot (replacing the one it had). */
export function placeVolleyPill(world: VolleyWorld, id: string, snapshot: VolleyPillSnapshot): void {
  placePill(world.ground, id, snapshot);
  world.pills.set(id, {
    z: 0, vz: 0, team: 0, seat: 0, held: 0, dive: 0, recover: 0, diveX: 0, diveY: 0,
  });
  writeVolleyPill(world, id, snapshot);
}

export function removeVolleyPill(world: VolleyWorld, id: string): void {
  removePill(world.ground, id);
  world.pills.delete(id);
}

export function writeVolleyPill(world: VolleyWorld, id: string, snapshot: VolleyPillSnapshot): void {
  writePill(world.ground, id, snapshot);
  const pill = world.pills.get(id);
  if (!pill) return;
  pill.z = snapshot.z; pill.vz = snapshot.vz; pill.team = snapshot.team; pill.seat = snapshot.seat;
  pill.held = snapshot.held; pill.dive = snapshot.dive; pill.recover = snapshot.recover;
  pill.diveX = snapshot.diveX; pill.diveY = snapshot.diveY;
}

export function readVolleyPill(world: VolleyWorld, id: string, out: VolleyPillSnapshot): VolleyPillSnapshot {
  readPill(world.ground, id, out);
  const pill = world.pills.get(id);
  out.z = pill.z; out.vz = pill.vz; out.team = pill.team; out.seat = pill.seat;
  out.held = pill.held; out.dive = pill.dive; out.recover = pill.recover;
  out.diveX = pill.diveX; out.diveY = pill.diveY;
  return out;
}

/** A team's pills' ids, by seat. */
export function teamMembers(world: VolleyWorld, team: number): string[] {
  const ids: string[] = [];
  for (const [id, pill] of world.pills) if (pill.team === team) ids.push(id);
  return ids.sort((a, b) => world.pills.get(a).seat - world.pills.get(b).seat || (a < b ? -1 : 1));
}

/**
 * Where a team's `index`-th pill (of `size`) lines up at the start of a match: spread over its half,
 * the first ones nearer the net.
 */
export function formationSpot(team: number, index: number, size: number): { x: number, y: number } {
  const s = teamSide(team);
  const spots: [number, number][][] = [
    [[300, 0]],
    [[300, -150], [300, 150]],
    [[190, 0], [420, -170], [420, 170]],
    [[180, -150], [180, 150], [430, -150], [430, 150]],
  ];
  const row = spots[Math.max(0, Math.min(spots.length - 1, size - 1))];
  const [x, y] = row[index % row.length];
  return { x: s * x, y };
}

/** A new pill's snapshot at a spot, facing the net. */
export function pillAt(team: number, seat: number, x: number, y: number): VolleyPillSnapshot {
  return {
    x, y, vx: 0, vy: 0, facing: team === 0 ? 0 : Math.PI,
    z: 0, vz: 0, team, seat, held: 0, dive: 0, recover: 0, diveX: 0, diveY: 0,
  };
}

/** Where a team serves from (behind its baseline), at depth `y`. */
export const serveSpot = (team: number, y: number): { x: number, y: number } => ({
  x: teamSide(team) * (COURT_HALF_LENGTH + SERVE_LINE_OFFSET),
  y: Math.max(-COURT_HALF_WIDTH * 0.85, Math.min(COURT_HALF_WIDTH * 0.85, y)),
});

/** Whether a ground point is in the court (the lines are in: the ball touching one counts). */
export const isInCourt = (x: number, y: number): boolean =>
  Math.abs(x) <= COURT_HALF_LENGTH + BALL_RADIUS && Math.abs(y) <= COURT_HALF_WIDTH + BALL_RADIUS;

// ---------------------------------------------------------------------------------------------

/** Deterministic noise in 0..1 from a few integers (a touch's error, a serve's spread). */
export function hash01(a: number, b: number, c: number): number {
  let h = Math.imul((a | 0) ^ 0x9e3779b9, 0x85ebca6b);
  h = Math.imul(h ^ (b | 0) ^ (h >>> 15), 0xc2b2ae35);
  h = Math.imul(h ^ (c | 0) ^ (h >>> 13), 0x27d4eb2f);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
/** Per second → matter's velocity unit (per `MATTER_BASE_DELTA_MS`). */
const toMatter = MATTER_BASE_DELTA_MS / 1000;

/** The stick along a team's attack direction (towards the net and beyond: + ) and across. */
function aimOf(team: number, input: VolleyInput | undefined): { forward: number, across: number } {
  const x = input?.x ?? 0;
  const y = input?.y ?? 0;
  return { forward: -teamSide(team) * x, across: y };
}

/**
 * The distance past the net a stick aims a shot (serve, spike, over): `forward` (+ = towards the net)
 * pushes it short, back pushes it deep.
 */
function aimDistance(forward: number, short: number, normal: number, deep: number): number {
  if (forward > 0.4) return short;
  if (forward < -0.4) return deep;
  return normal;
}

/** How far a mishit goes off target (on top of the touch's usual error). */
const SHANK_RADIUS = 240;

/**
 * The chance a touch is a mishit: some always, much more at the edge of the reach (`miss` 0..1) and
 * against a hard-hit ball (`hard` 0..1).
 */
export const shankChance = (miss: number, hard: number): number => 0.03 + 0.3 * miss * miss + 0.4 * hard;

/**
 * Off-target by up to `radius`; with chance `shank` a mishit, off by about `SHANK_RADIUS` more
 * (deterministic: the contact's number and the pill's seat).
 */
function scatter(world: VolleyWorld, seat: number, radius: number, out: { x: number, y: number }, shank = 0) {
  const n = world.rally.contacts;
  const mishit = hash01(n, seat, 53) < shank;
  const r = radius * Math.sqrt(hash01(n, seat, 11)) + (mishit ? SHANK_RADIUS * (0.6 + 0.4 * hash01(n, seat, 59)) : 0);
  const a = 2 * Math.PI * hash01(n, seat, 23);
  out.x += Math.cos(a) * r;
  out.y += Math.sin(a) * r * 0.75;
}

const scratchTarget = { x: 0, y: 0 };
const scratchFrom: Point3 = { x: 0, y: 0, z: 0 };

/** A shot over the net from the ball's position, high enough to clear it (raised until it does). */
function lobOver(world: VolleyWorld, tx: number, ty: number, apex: number) {
  const ball = world.ball;
  const from = { x: ball.x, y: ball.y, z: ball.z };
  for (let i = 0; i < 6; i++) {
    launchWithApex(ball, from, tx, ty, apex + i * 45);
    const atNet = heightAtNet(from, ball.vx, ball.vz);
    if (atNet === undefined || atNet > NET_HEIGHT + BALL_RADIUS + 25) return;
  }
}

/**
 * The pill `id` touches the ball (`kind`): the rules' bookkeeping, then the ball's new flight.
 * `quality` 0..1 (1 = dead center of the reach, a slow ball): how far off target it goes.
 */
function touchBall(world: VolleyWorld, id: string, kind: ContactKind, input: VolleyInput | undefined, quality: number) {
  const { rally, ball } = world;
  const pill = world.pills.get(id);
  const body = world.ground.pills.get(id);
  const team = pill.team;
  const s = teamSide(team);
  const incoming = Math.hypot(ball.vx, ball.vy);

  rally.contacts++;
  rally.contactPill = id;
  rally.rallyTouches++;
  rally.cooldown = CONTACT_COOLDOWN_STEPS;
  rally.netSinceTouch = false;
  if (rally.touchTeam !== team) {
    // A serve's first touch by the other team: no ace any more
    rally.serveInPlay = false;
    rally.touchTeam = team;
    rally.touches = 0;
  }
  rally.lastToucher = id;
  rally.lastBlock = kind === CONTACT.BLOCK;
  if (kind === CONTACT.BLOCK) rally.touches = 0;
  else rally.touches++;

  // Error: grows with the square of how far off center, and with a hard-hit ball
  const miss = 1 - clamp(quality, 0, 1);
  const hard = clamp((incoming - 600) / 700, 0, 1);
  const aim = aimOf(team, input);
  const target = scratchTarget;
  const others = teamMembers(world, team).filter(other => other !== id);

  switch (kind) {
    case CONTACT.PASS:
    case CONTACT.DIG: {
      const dig = kind === CONTACT.DIG || hard > 0.3;
      if (dig) kind = CONTACT.DIG;
      target.x = s * SET_ZONE_X;
      target.y = clamp(body.position.y * 0.35, -150, 150);
      scatter(world, pill.seat, 30 + 90 * miss * miss + 170 * hard + (pill.dive > 0 ? 60 : 0), target, shankChance(miss, hard) + (pill.dive > 0 ? 0.1 : 0));
      launchWithApex(ball, ball, target.x, target.y, dig ? DIG_APEX : PASS_APEX);
      break;
    }
    case CONTACT.SET: {
      // To the teammate nearest the attack line (or straight up the net for a team of one)
      let ty = clamp(body.position.y, -200, 200);
      let best = Infinity;
      for (const other of others) {
        const p = world.ground.pills.get(other).position;
        const d = Math.abs(p.x - s * 260) + Math.abs(p.y - body.position.y) * 0.15;
        if (d < best) { best = d; ty = clamp(p.y, -240, 240); }
      }
      if (Math.abs(aim.across) > 0.6) ty = Math.sign(aim.across) * 200;
      target.x = s * ATTACK_ZONE_X;
      target.y = ty;
      scatter(world, pill.seat, 18 + 70 * miss * miss + 40 * hard, target, shankChance(miss, hard) * 0.6);
      launchWithApex(ball, ball, target.x, target.y, SET_APEX);
      break;
    }
    case CONTACT.OVER: {
      const d = aimDistance(aim.forward, 170, 400, 540);
      target.x = -s * d;
      target.y = Math.abs(aim.across) > 0.25 ? aim.across * 250 : -clamp(body.position.y, -200, 200) * 0.6;
      scatter(world, pill.seat, 40 + 90 * miss * miss + 50 * hard, target, shankChance(miss, hard));
      lobOver(world, target.x, target.y, OVER_APEX);
      break;
    }
    case CONTACT.SPIKE: {
      if (ball.z < NET_HEIGHT + 12) {
        // Too low to hit down over the net: a tip, lobbed just over
        target.x = -s * aimDistance(aim.forward, 130, 230, 420);
        target.y = Math.abs(aim.across) > 0.25 ? aim.across * 240 : -clamp(body.position.y, -200, 200) * 0.7;
        scatter(world, pill.seat, 30 + 60 * miss * miss, target, shankChance(miss, 0) * 0.5);
        lobOver(world, target.x, target.y, ball.z + 110);
        break;
      }
      const height = clamp((ball.z - NET_HEIGHT) / 120, 0, 1);
      const speed = SPIKE_SPEED * (0.8 + 0.2 * height);
      const d = aimDistance(aim.forward, 230, 430, 560);
      target.y = Math.abs(aim.across) > 0.25 ? aim.across * 270 : -clamp(body.position.y, -200, 200) * 0.9;
      target.x = -s * d;
      scatter(world, pill.seat, 14 + 50 * miss * miss, target, shankChance(miss, 0) * 0.6);
      const from = scratchFrom;
      from.x = ball.x; from.y = ball.y; from.z = ball.z;
      // The flattest shot at the aim that clears the net: further back until it does (into the net if none does)
      const baseX = target.x;
      for (let extra = 0; extra <= 360; extra += 40) {
        launchWithSpeed(ball, from, baseX - s * extra, target.y, speed);
        const atNet = heightAtNet(from, ball.vx, ball.vz);
        if (atNet === undefined || atNet > NET_HEIGHT + BALL_RADIUS + 6) break;
        if (extra === 360) launchWithSpeed(ball, from, baseX, target.y, speed);
      }
      break;
    }
    case CONTACT.BLOCK: {
      target.x = -s * (150 + 90 * hash01(rally.contacts, pill.seat, 31));
      target.y = ball.y + (hash01(rally.contacts, pill.seat, 37) - 0.5) * 180;
      const from = scratchFrom;
      from.x = s * ball.x > 0 ? -s * (BALL_RADIUS + 1) : ball.x;
      from.y = ball.y; from.z = Math.max(ball.z, NET_HEIGHT + BALL_RADIUS + 4);
      launchWithSpeed(ball, from, target.x, target.y, BLOCK_SPEED);
      break;
    }
  }
  rally.contactKind = kind;
}

/** The ball comes down on the sand in a rally: the point. */
function ballLanded(world: VolleyWorld) {
  const { rally, ball } = world;
  const landedTeam = ball.x < 0 ? 0 : 1;
  let winner: number;
  let reason: string;
  if (isInCourt(ball.x, ball.y)) {
    winner = 1 - landedTeam;
    if (rally.serveInPlay && winner === rally.servingTeam) reason = "ace";
    else if (rally.netSinceTouch && rally.touchTeam === landedTeam) reason = "net";
    else if (rally.touchTeam === winner && rally.contactKind === CONTACT.BLOCK) reason = "block";
    else if (rally.touchTeam === winner && rally.contactKind === CONTACT.SPIKE) reason = "kill";
    else reason = "in";
  } else {
    // Out: the team that touched it last loses the point
    winner = rally.touchTeam < 0 ? 1 - rally.servingTeam : 1 - rally.touchTeam;
    reason = rally.netSinceTouch && rally.touchTeam === landedTeam ? "net" : "out";
  }
  awardPoint(world, winner, reason);
}

function awardPoint(world: VolleyWorld, winner: number, reason: string) {
  const { rally } = world;
  if (winner === 0) rally.score0++;
  else rally.score1++;
  rally.pointWinner = winner;
  rally.pointReason = reason;
  if (winner !== rally.servingTeam) {
    // Side-out: the serve goes over, to that team's next pill
    rally.servingTeam = winner;
    if (winner === 0) rally.serveIndex0++;
    else rally.serveIndex1++;
  }
  rally.server = nextServer(world, rally.servingTeam);
  setPhase(rally, "point");
}

/** The pill whose turn it is to serve for `team` ("" if it has none). */
function nextServer(world: VolleyWorld, team: number): string {
  const members = teamMembers(world, team);
  if (members.length === 0) return "";
  const index = team === 0 ? world.rally.serveIndex0 : world.rally.serveIndex1;
  return members[index % members.length];
}

function setPhase(rally: VolleyRally, phase: VolleyPhase) {
  rally.phase = phase;
  rally.phaseTick = 0;
}

/** A set is over when its leader has `pointsToWin`, two clear, or reached the cap (`pointsToWin` + 6). */
export function setWinnerOf(score0: number, score1: number, pointsToWin: number): number {
  const cap = pointsToWin + 6;
  for (const [team, mine, theirs] of [[0, score0, score1], [1, score1, score0]] as const) {
    if (mine >= cap || (mine >= pointsToWin && mine - theirs >= 2)) return team;
  }
  return -1;
}

/** Serve time: the server to its spot behind the line, the ball in its hands, the touches cleared. */
function startServe(world: VolleyWorld) {
  const { rally } = world;
  let server = rally.server && world.pills.get(rally.server)?.team === rally.servingTeam ? rally.server : nextServer(world, rally.servingTeam);
  if (!server) {
    // The serving team is empty: the other one serves
    rally.servingTeam = 1 - rally.servingTeam;
    server = nextServer(world, rally.servingTeam);
  }
  rally.server = server;
  rally.touchTeam = -1;
  rally.touches = 0;
  rally.lastToucher = "";
  rally.lastBlock = false;
  rally.cooldown = 0;
  rally.serveInPlay = false;
  rally.netSinceTouch = false;
  rally.rallyTouches = 0;
  rally.pointWinner = -1;
  rally.pointReason = "";
  setPhase(rally, "serve");
  if (!server) return;
  const body = world.ground.pills.get(server);
  const spot = serveSpot(rally.servingTeam, body.position.y);
  Body.setPosition(body, spot);
  Body.setVelocity(body, { x: 0, y: 0 });
  const pill = world.pills.get(server);
  pill.z = 0; pill.vz = 0; pill.dive = 0; pill.recover = 0;
  holdBall(world, server);
}

/** The ball in the server's hands (in front of it, towards the net). */
function holdBall(world: VolleyWorld, server: string) {
  const body = world.ground.pills.get(server);
  const pill = world.pills.get(server);
  const s = teamSide(pill.team);
  const ball = world.ball;
  ball.x = body.position.x - s * 26;
  ball.y = body.position.y + 6;
  if (world.rally.phase === "serve") {
    ball.z = SERVE_HOLD_Z;
    ball.vz = 0;
  }
  ball.vx = 0;
  ball.vy = 0;
  ball.spin = 0;
}

/** A new match: scores and sets back to 0, everyone to their formation spot. */
function startMatch(world: VolleyWorld) {
  const { rally } = world;
  rally.match++;
  rally.score0 = rally.score1 = rally.sets0 = rally.sets1 = 0;
  rally.serveIndex0 = rally.serveIndex1 = 0;
  rally.servingTeam = rally.match % 2;
  rally.server = "";
  rally.setWinner = rally.matchWinner = -1;
  rally.pointWinner = -1;
  rally.pointReason = "";
  lineUp(world);
  setPhase(rally, "intro");
}

/** Every pill to its formation spot, standing, facing the net. */
export function lineUp(world: VolleyWorld) {
  for (const team of [0, 1]) {
    const members = teamMembers(world, team);
    members.forEach((id, index) => {
      const pill = world.pills.get(id);
      const spot = formationSpot(team, index, members.length);
      const body = world.ground.pills.get(id);
      Body.setPosition(body, spot);
      Body.setVelocity(body, { x: 0, y: 0 });
      world.ground.facing.set(id, team === 0 ? 0 : Math.PI);
      pill.z = 0; pill.vz = 0; pill.dive = 0; pill.recover = 0;
    });
  }
  const ball = world.ball;
  ball.x = 0; ball.y = 0; ball.z = NET_HEIGHT + 120; ball.vx = ball.vy = ball.vz = 0; ball.spin = 0;
}

/** The rules' clock: phases that end on time. */
function stepPhase(world: VolleyWorld, presses: ReadonlyMap<string, number>, inputs: ReadonlyMap<string, VolleyInput>) {
  const { rally } = world;
  switch (rally.phase) {
    case "intro":
      if (rally.phaseTick >= INTRO_TICKS) startServe(world);
      break;
    case "serve": {
      if (!rally.server || !world.pills.has(rally.server)) { startServe(world); break; }
      const pressed = (presses.get(rally.server) ?? 0) & INPUT_BUTTONS.ACTION;
      if ((pressed && rally.phaseTick >= SERVE_MIN_TICKS) || rally.phaseTick >= SERVE_AUTO_TICKS) {
        setPhase(rally, "toss");
        world.ball.vz = SERVE_TOSS_SPEED;
      }
      break;
    }
    case "toss":
      if (!rally.server || !world.pills.has(rally.server)) { startServe(world); break; }
      if (rally.phaseTick >= SERVE_TOSS_TICKS) serve(world, inputs.get(rally.server));
      break;
    case "point": {
      if (rally.phaseTick < POINT_TICKS) break;
      const setWinner = setWinnerOf(rally.score0, rally.score1, world.rules.pointsToWin);
      if (setWinner < 0) { startServe(world); break; }
      rally.setWinner = setWinner;
      if (setWinner === 0) rally.sets0++;
      else rally.sets1++;
      const sets = setWinner === 0 ? rally.sets0 : rally.sets1;
      if (sets >= world.rules.setsToWin) {
        rally.matchWinner = setWinner;
        setPhase(rally, "matchOver");
      } else {
        setPhase(rally, "setOver");
      }
      break;
    }
    case "setOver":
      if (rally.phaseTick >= SET_OVER_TICKS) {
        // The set's loser serves the next one
        rally.score0 = rally.score1 = 0;
        rally.servingTeam = 1 - rally.setWinner;
        rally.server = nextServer(world, rally.servingTeam);
        startServe(world);
      }
      break;
    case "matchOver":
      if (rally.phaseTick >= MATCH_OVER_TICKS) startMatch(world);
      break;
  }
}

/** The tossed ball is hit: over the net to where the server's stick aims. */
function serve(world: VolleyWorld, input: VolleyInput | undefined) {
  const { rally, ball } = world;
  const server = rally.server;
  const pill = world.pills.get(server);
  const s = teamSide(pill.team);
  const aim = aimOf(pill.team, input);
  const target = scratchTarget;
  target.x = -s * aimDistance(aim.forward, 260, 430, 545);
  target.y = Math.abs(aim.across) > 0.25 ? aim.across * 240 : (hash01(rally.tick, pill.seat, 41) - 0.5) * 260;
  rally.contacts++;
  scatter(world, pill.seat, 45, target);
  lobOver(world, target.x, target.y, SERVE_APEX);
  rally.contactPill = server;
  rally.contactKind = CONTACT.SERVE;
  rally.touchTeam = pill.team;
  // The serving team can't play its own serve (into the net: the other team's point)
  rally.touches = 3;
  rally.lastToucher = server;
  rally.lastBlock = false;
  rally.cooldown = CONTACT_COOLDOWN_STEPS;
  rally.serveInPlay = true;
  rally.netSinceTouch = false;
  setPhase(rally, "rally");
}

/** Contacts this physics step: the first pill (by seat) the ball is in reach of and may touch it. */
function checkContacts(world: VolleyWorld, order: readonly string[], inputs: ReadonlyMap<string, VolleyInput>) {
  const { rally, ball } = world;
  if (rally.cooldown > 0) { rally.cooldown--; return; }
  for (const id of order) {
    const pill = world.pills.get(id);
    const body = world.ground.pills.get(id);
    if (pill.recover > 0) continue;
    const team = pill.team;
    const s = teamSide(team);
    const ownBall = rally.touchTeam === team;
    if (ownBall && rally.touches >= 3) continue;
    if (ownBall && rally.lastToucher === id && !rally.lastBlock && teamMembers(world, team).length > 1) continue;
    const dx = ball.x - body.position.x;
    const dy = ball.y - body.position.y;
    const distance = Math.hypot(dx, dy);
    const airborne = pill.z > 1;
    if (airborne) {
      const up = ball.z - pill.z;
      if (distance > AIR_REACH || up < AIR_REACH_LOW || up > AIR_REACH_HIGH) continue;
      const quality = 1 - distance / AIR_REACH;
      // A block: at the net, against the other team's ball coming over
      if (!ownBall && rally.touchTeam >= 0 && s * ball.x < 30 && Math.abs(ball.x) < 70 && s * ball.vx > 0 &&
        Math.abs(body.position.x) < 95) {
        touchBall(world, id, CONTACT.BLOCK, inputs.get(id), quality);
        return;
      }
      if (s * ball.x < -BALL_RADIUS) continue;
      touchBall(world, id, CONTACT.SPIKE, inputs.get(id), quality);
      return;
    }
    if (s * ball.x < -BALL_RADIUS || ball.vz > CONTACT_MAX_RISE) continue;
    const diving = pill.dive > 0;
    const reach = diving ? DIVE_REACH : GROUND_REACH;
    const low = diving ? 6 : GROUND_REACH_LOW;
    const high = diving ? 115 : GROUND_REACH_HIGH;
    if (distance > reach || ball.z < low || ball.z > high) continue;
    const quality = 1 - distance / reach;
    const touches = ownBall ? rally.touches : 0;
    const kind = touches === 0 ? (diving ? CONTACT.DIG : CONTACT.PASS) : touches === 1 ? CONTACT.SET : CONTACT.OVER;
    touchBall(world, id, kind, inputs.get(id), quality);
    return;
  }
}

const scratchInput: VolleyInput = { x: 0, y: 0, buttons: 0 };
const scratchPresses = new Map<string, number>();
const IDLE: VolleyInput = { x: 0, y: 0, buttons: 0 };

/** Which pills may move and act right now. */
function canAct(world: VolleyWorld, id: string): boolean {
  const { rally } = world;
  if (rally.phase === "intro") return false;
  if ((rally.phase === "serve" || rally.phase === "toss") && id === rally.server) return false;
  return true;
}

/** A pill's walking input this step (the rules may override it: the server, the intro). */
function movementOf(world: VolleyWorld, id: string, input: VolleyInput | undefined, out: VolleyInput): VolleyInput {
  const { rally } = world;
  out.x = input?.x ?? 0;
  out.y = input?.y ?? 0;
  out.buttons = 0;
  if (rally.phase === "intro" || (rally.phase === "toss" && id === rally.server)) {
    out.x = out.y = 0;
  } else if (rally.phase === "serve" && id === rally.server) {
    // Along the line only
    out.x = 0;
  } else if (rally.phase === "point" && id === rally.server) {
    // The next server walks to its spot on its own
    const body = world.ground.pills.get(id);
    const spot = serveSpot(rally.servingTeam, body.position.y);
    const dx = spot.x - body.position.x;
    const dy = spot.y - body.position.y;
    const d = Math.hypot(dx, dy);
    const pace = rally.phaseTick < 8 ? 0 : Math.min(1, d / 80);
    out.x = d > 4 ? dx / d * pace : 0;
    out.y = d > 4 ? dy / d * pace : 0;
  }
  return out;
}

const airTuning = { speed: VOLLEY_WALK.speed, accel: VOLLEY_WALK.accel * AIR_CONTROL, decel: VOLLEY_WALK.decel * AIR_CONTROL };
const recoverTuning = { speed: 0, accel: VOLLEY_WALK.accel, decel: VOLLEY_WALK.decel * 0.5 };

/**
 * Advance the world by one input tick: the rules' clock, presses (A jumps, or serves; X dives), then
 * `subSteps` physics steps of walking, jumping, the ball and its contacts.
 */
export function stepVolleyWorld(world: VolleyWorld, inputs: ReadonlyMap<string, VolleyInput>, subSteps: number, subDtMs: number): void {
  const { rally, ground } = world;
  rally.tick++;
  rally.phaseTick++;

  // Presses (a button down now and not last tick)
  const presses = scratchPresses;
  presses.clear();
  for (const [id, pill] of world.pills) {
    const buttons = inputs.get(id)?.buttons ?? 0;
    presses.set(id, buttons & ~pill.held);
    pill.held = buttons;
  }

  stepPhase(world, presses, inputs);

  const order = [...world.pills.keys()].sort((a, b) => world.pills.get(a).seat - world.pills.get(b).seat || (a < b ? -1 : 1));

  // Actions: jump (A), dive (X); the server's A serves instead (above)
  const live = rally.phase !== "intro";
  for (const id of order) {
    const pill = world.pills.get(id);
    const pressed = presses.get(id) ?? 0;
    if (!live || !canAct(world, id) || pill.z > 0 || pill.dive > 0 || pill.recover > 0) continue;
    if (pressed & INPUT_BUTTONS.ACTION) {
      pill.vz = JUMP_SPEED;
    } else if (pressed & INPUT_BUTTONS.SECONDARY) {
      const input = inputs.get(id) ?? IDLE;
      let dx = input.x;
      let dy = input.y;
      if (Math.hypot(dx, dy) < 0.25) {
        const facing = ground.facing.get(id) ?? 0;
        dx = Math.cos(facing); dy = Math.sin(facing);
      }
      const length = Math.hypot(dx, dy);
      pill.diveX = dx / length;
      pill.diveY = dy / length;
      pill.dive = DIVE_TICKS;
      ground.facing.set(id, Math.atan2(pill.diveY, pill.diveX));
      Body.setVelocity(ground.pills.get(id), { x: pill.diveX * DIVE_SPEED * toMatter, y: pill.diveY * DIVE_SPEED * toMatter });
    }
  }

  const dt = subDtMs / 1000;
  for (let step = 0; step < subSteps; step++) {
    for (const id of order) {
      const pill = world.pills.get(id);
      const body = ground.pills.get(id);
      if (pill.dive > 0) {
        const k = Math.max(0, 1 - DIVE_DRAG * dt);
        Body.setVelocity(body, { x: body.velocity.x * k, y: body.velocity.y * k });
        continue;
      }
      const move = movementOf(world, id, inputs.get(id), scratchInput);
      if (pill.recover > 0) walkPill(ground, id, body, IDLE, subDtMs, recoverTuning);
      else if (pill.z > 0) walkPill(ground, id, body, move, subDtMs, airTuning);
      else walkPill(ground, id, body, move, subDtMs, VOLLEY_WALK);
    }
    Engine.update(ground.engine, subDtMs);
    for (const id of order) {
      const pill = world.pills.get(id);
      const body = ground.pills.get(id);
      if (body.angle !== 0) Body.setAngle(body, 0);
      // The server holds its line; during the toss, its spot
      if ((rally.phase === "serve" || rally.phase === "toss") && id === rally.server) {
        const spot = serveSpot(pill.team, body.position.y);
        Body.setPosition(body, spot);
        Body.setVelocity(body, { x: 0, y: rally.phase === "toss" ? 0 : body.velocity.y });
        ground.facing.set(id, pill.team === 0 ? 0 : Math.PI);
      }
      if (pill.z > 0 || pill.vz > 0) {
        pill.z += pill.vz * dt;
        pill.vz -= PILL_GRAVITY * dt;
        if (pill.z <= 0) { pill.z = 0; pill.vz = 0; }
      }
    }

    // The ball
    const ball = world.ball;
    if (rally.phase === "serve" && rally.server) {
      holdBall(world, rally.server);
    } else if (rally.phase === "toss" && rally.server) {
      holdBall(world, rally.server);
      ball.vz -= BALL_GRAVITY * dt;
      ball.z = Math.max(SERVE_HOLD_Z - 20, ball.z + ball.vz * dt);
    } else if (rally.phase !== "intro") {
      const event = stepBall(ball, dt);
      if (event === BALL_EVENT.GROUND) rally.bounces++;
      if (event === BALL_EVENT.NET || event === BALL_EVENT.TAPE) {
        rally.netHits++;
        rally.netSinceTouch = true;
      }
      if (rally.phase === "rally") {
        if (event === BALL_EVENT.GROUND) ballLanded(world);
        else checkContacts(world, order, inputs);
      }
    }
  }

  // Tick counters: the lunge, then lying in the sand
  for (const pill of world.pills.values()) {
    if (pill.dive > 0) {
      pill.dive--;
      if (pill.dive === 0) pill.recover = DIVE_RECOVER_TICKS;
    } else if (pill.recover > 0) {
      pill.recover--;
    }
  }
}

/** Start the world's first match (pills lined up, the intro countdown). */
export function startVolleyMatch(world: VolleyWorld): void {
  world.rally.match = -1;
  startMatch(world);
}
