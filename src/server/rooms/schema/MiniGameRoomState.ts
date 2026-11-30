import { schema, t, type SchemaType } from "@colyseus/schema"
import { DEFAULT_MINI_GAME } from "../../../shared/games.js";
import { DEFAULT_DOT_COLOR } from "../../../shared/constants.js";

export const Player = schema({
  name: t.string().default("no-name"),
  /** Ready to start the selected mini-game. */
  ready: t.boolean().default(false),
  /** The player's dot color (0xRRGGBB) in the placeholder game. */
  color: t.uint32().default(DEFAULT_DOT_COLOR),
  /** Pressed Escape in the placeholder game; when everyone has, the room returns to game selection. */
  escaped: t.boolean().default(false),
  /**
   * Sandbox only: a CPU driver, i.e. an extra connection from a player's tab that sends inputs like
   * any player. Never counts toward "everyone escaped".
   */
  cpu: t.boolean().default(false),
  /**
   * The connection (sessionId) this player plays on: a tab can carry up to `MAX_LOCAL_PLAYERS`,
   * one per gamepad. The player's id (its key in `players`) is `localPlayerId(owner, slot)`.
   */
  owner: t.string().default(""),
  /** Which of its connection's local players this is (0 = keyboard + first pad). */
  slot: t.uint8().default(0),
  /**
   * The player's own colors (0xRRGGBB, `shared/player-colors.ts`), picked in game selection: their
   * color square's border, fill and center dot. Kept across games.
   */
  borderColor: t.uint32().default(0),
  mainColor: t.uint32().default(0),
  accentColor: t.uint32().default(0),
})
export type Player = SchemaType<typeof Player>

/** A car in car-roquelike: its full physics state, so clients can adopt it for prediction. */
export const Car = schema({
  x: t.float32(),
  y: t.float32(),
  angle: t.float32(),
  vx: t.float32(),
  vy: t.float32(),
  /** Angular velocity. */
  av: t.float32(),
  /** The car model it's made from (a `CAR_MODELS` name; "" = the default car). */
  model: t.string().default(""),
  /**
   * Car games: the car's player has picked its model in the car pick at the game's start
   * (`car-pick.ts`; CPU cars and cars joining after the pick: always).
   */
  picked: t.boolean().default(false),
  /**
   * Its trailer's full physics state when the model is a combination (`TrailerSnapshot`, zeros
   * otherwise): `readCarState` / `writeCarState` in `shared/games/cars/world.ts`.
   */
  tx: t.float32().default(0),
  ty: t.float32().default(0),
  ta: t.float32().default(0),
  tvx: t.float32().default(0),
  tvy: t.float32().default(0),
  tav: t.float32().default(0),
  /**
   * The input the server last applied to this car (zeros when none). Clients predict other
   * players' cars with it until the next update.
   */
  inX: t.float32(),
  inY: t.float32(),
  inButtons: t.uint8(),
  /** Seat index: picks the spawn point and the car's color. */
  seat: t.uint8(),
  /**
   * Out of this round (no longer simulated). car-roquelike: caught by the destruction front;
   * car-arena-race: lost its last life (exploded).
   */
  eliminated: t.boolean().default(false),
  /** car-arena-race: lives left (`START_LIVES`; never shown to the players). */
  lives: t.uint8().default(3),
  /** car-arena-race: the round tick it last lost a life at (it blinks a while after). */
  lifeLostTick: t.uint32().default(0),
  /** car-arena-race: hasn't reached the orange circle yet (`circles.ts`). */
  danger: t.boolean().default(false),
})
export type Car = SchemaType<typeof Car>

/**
 * An obstacle car in car-roquelike (computer-driven, see `shared/games/car-roquelike/obstacles.ts`):
 * its full physics state and its traits, so clients can predict it.
 */
export const ObstacleCar = schema({
  x: t.float32(),
  y: t.float32(),
  angle: t.float32(),
  vx: t.float32(),
  vy: t.float32(),
  av: t.float32(),
  /** Its kind (`ObstacleKind`), shown as its color; decides how it drives. */
  kind: t.string().default("brown"),
  /** Share of top speed it drives at. */
  speed: t.float32(),
  /** Offset from the road's centerline it drives at (+ = right). */
  lane: t.float32(),
  /** Pose slot (0..`MAX_OBSTACLES`) clients draw it from. */
  slot: t.uint8(),
})
export type ObstacleCar = SchemaType<typeof ObstacleCar>

/**
 * A pill in pill-street (`shared/games/pill-street/world.ts`): its full state, so clients can adopt
 * it for prediction, and the input the server last applied to it (other pills are predicted with it).
 */
export const Pill = schema({
  x: t.float32(),
  y: t.float32(),
  vx: t.float32(),
  vy: t.float32(),
  /** The way it faces on the ground (radians, 0 = +x). */
  facing: t.float32(),
  inX: t.float32(),
  inY: t.float32(),
  /** Seat index: picks the spawn point (and a CPU's colors). */
  seat: t.uint8(),
  /** CPU pills (not players) are shown under this name; "" for players. */
  name: t.string().default(""),
  /** pill-volley (`VolleyPillState` in `shared/games/pill-volley/world.ts`): height and jump, team, dive, held buttons. */
  z: t.float32().default(0),
  vz: t.float32().default(0),
  team: t.uint8().default(0),
  held: t.uint8().default(0),
  dive: t.uint8().default(0),
  recover: t.uint8().default(0),
  diveX: t.float32().default(0),
  diveY: t.float32().default(0),
  /** pill-volley: the buttons the server last applied (other pills are predicted with them). */
  inButtons: t.uint8().default(0),
})
export type Pill = SchemaType<typeof Pill>

/**
 * pill-volley's ball and rules (`VolleyRally` in `shared/games/pill-volley/world.ts`, field by field, and
 * the ball): set while the game runs, so clients adopt it for prediction and draw the score.
 */
export const VolleyState = schema({
  ballX: t.float32(),
  ballY: t.float32(),
  ballZ: t.float32(),
  ballVX: t.float32(),
  ballVY: t.float32(),
  ballVZ: t.float32(),
  ballSpin: t.float32(),
  phase: t.string().default("intro"),
  phaseTick: t.uint32(),
  tick: t.uint32(),
  match: t.int32(),
  servingTeam: t.uint8(),
  server: t.string().default(""),
  touchTeam: t.int8().default(-1),
  touches: t.uint8(),
  lastToucher: t.string().default(""),
  lastBlock: t.boolean().default(false),
  cooldown: t.uint8(),
  serveInPlay: t.boolean().default(false),
  netSinceTouch: t.boolean().default(false),
  score0: t.uint8(),
  score1: t.uint8(),
  sets0: t.uint8(),
  sets1: t.uint8(),
  serveIndex0: t.uint16(),
  serveIndex1: t.uint16(),
  pointWinner: t.int8().default(-1),
  pointReason: t.string().default(""),
  setWinner: t.int8().default(-1),
  matchWinner: t.int8().default(-1),
  rallyTouches: t.uint16(),
  contacts: t.uint32(),
  contactPill: t.string().default(""),
  contactKind: t.uint8(),
  bounces: t.uint32(),
  netHits: t.uint32(),
  /** The rules (from the room's settings), for the HUD and the clients' prediction. */
  pointsToWin: t.uint8().default(11),
  setsToWin: t.uint8().default(1),
})
export type VolleyState = SchemaType<typeof VolleyState>

/**
 * One input per connection per fixed tick (`defineInput`), shared by every mini-game that needs
 * continuous input: two analog axes plus a button bitmask per local player (`LocalGameInput` in
 * `shared/local-players.ts`): slot 0 in `x`, `y`, `buttons`, slots 1..3 in the numbered fields.
 */
export const GameInput = schema({
  /** car-roquelike: (x, y) = the direction to drive in (+y down), its length the throttle; 0 = brake. */
  x: t.float32(),
  y: t.float32(),
  /** Bit flags, see `INPUT_BUTTONS` in `shared/constants.ts`. */
  buttons: t.uint8(),
  x1: t.float32(),
  y1: t.float32(),
  b1: t.uint8(),
  x2: t.float32(),
  y2: t.float32(),
  b2: t.uint8(),
  x3: t.float32(),
  y3: t.float32(),
  b3: t.uint8(),
})
export type GameInput = SchemaType<typeof GameInput>

/** "selection": picking a game in the selection room; "playing": the selected mini-game runs. */
export type RoomPhase = "selection" | "playing"

export const GameSelectionRoomState = schema({
  phase: t.string<RoomPhase>().default("selection"),
  /** Id of the mini-game picked in the selection room (one of `MINI_GAMES`). */
  selectedMiniGame: t.string().default(DEFAULT_MINI_GAME),
  players: t.map(Player),
  /**
   * The connection (sessionId) that created the room (its first joiner; "" in the sandbox). Only it
   * picks the game and changes settings, and the room closes when it leaves.
   */
  creator: t.string().default(""),
  /**
   * Room settings per mini-game (`MINI_GAMES` id → JSON, sanitized by `shared/game-settings.ts`);
   * a game without an entry uses its defaults. Changed with `setGameSettings` during selection.
   */
  gameSettings: t.map("string"),
  /** car-roquelike: one car per player (by player id) while the game runs. */
  cars: t.map(Car),
  /** pill-street: one pill per player (by player id) plus CPU pills (`cpu:<n>`) while the game runs. */
  pills: t.map(Pill),
  /** pill-volley: the ball and the rules' state while the game runs (undefined otherwise). */
  volley: VolleyState,
  /** car-roquelike: obstacle cars on the road, by id; cleared with each new round. */
  obstacles: t.map(ObstacleCar),
  /** Car games (car-roquelike, car-arena-race): rounds played since the game started; goes up on every restart. */
  carRound: t.uint16().default(0),
  /**
   * Car games: the car pick at the game's start is on (`car-pick.ts`): the first round waits at
   * tick 0 until every player's car is `picked`.
   */
  carPicking: t.boolean().default(false),
  /** Car games: ticks this round has run (countdown included); in car-roquelike it drives the destruction front. */
  carRoundTick: t.uint32().default(0),
  /**
   * Car games: the last car left in a round that had two or more (player id; "" = none yet).
   * Its name is copied (the winner may leave); the round tick it won at times the win text and
   * the fade into the next round (`WIN_TEXT_TICKS`, `WIN_FADE_TICKS`).
   */
  carWinner: t.string().default(""),
  carWinnerName: t.string().default(""),
  carWinTick: t.uint32().default(0),
  /**
   * car-arena-race: the circles (`circles.ts`): the green one to reach first and the orange one the
   * cars in danger (`Car.danger`) must reach; each only while its `…Shown` is set.
   */
  greenShown: t.boolean().default(false),
  greenX: t.float32(),
  greenY: t.float32(),
  orangeShown: t.boolean().default(false),
  orangeX: t.float32(),
  orangeY: t.float32(),
  /** car-roquelike: seed of this round's road (`getRoad`); everyone builds the same road from it. */
  roadSeed: t.uint32().default(0),
})
export type GameSelectionRoomState = SchemaType<typeof GameSelectionRoomState>
