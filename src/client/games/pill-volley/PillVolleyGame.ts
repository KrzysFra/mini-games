import { Predict, type InputHandle, type SimReconciler } from '@colyseus/sdk'
import { GameObjects, Input } from 'phaser'
import { INPUT_BUTTONS, MAX_PLAYERS_PER_ROOM } from '@shared/constants'
import { PILL_RADIUS, DEPTH_SCALE } from '@shared/games/pill-street/constants'
import { depthOrder, inFrontOfPlaneX, project } from '@shared/games/pill-street/projection'
import { BALL_EVENT, copyBall, createBall, stepBall } from '@shared/games/pill-volley/ball'
import {
  CONTACT_MARK_Z, PHYSICS_STEP_S, PHYSICS_SUBSTEPS, VOLLEY_VIEW,
} from '@shared/games/pill-volley/constants'
import {
  CONTACT, copyRally, createVolleyWorld, destroyVolleyWorld, placeVolleyPill, removeVolleyPill, stepVolleyWorld,
  teamSide, writeVolleyPill, type VolleyInput, type VolleyPillSnapshot, type VolleyRally, type VolleyWorld,
} from '@shared/games/pill-volley/world'
import { setSlotInput, slotInput, MAX_LOCAL_PLAYERS, type GameInputLike, type LocalGameInput } from '@shared/local-players'
import { PLAYER_COLOR_SETS, type PlayerColors } from '@shared/player-colors'
import { PAD_A, PAD_BACK, PAD_X, padOfSlot, slotOfPad } from '@core/local-players'
import { PAD } from '@core/pad-glyphs'
import { textStyle } from '@core/ui'
import { MiniGameParent } from '../MiniGameParent'
import type { PlayerPaintView } from '../cars/carShape'
import { readDriveInput } from '../cars/playerInput'
import { localPlayerIds } from '../cars/prediction'
import { PillCharacter } from '../pill-street/PillCharacter'
import {
  AIR, BLOCK, BUMP, CHEER, DIVE, HOLD_BALL, READY, SERVE, SET, SLUMP, SPIKE, TOSS, type Animation,
} from '../pill-street/keyframes'
import { BallView, Effects } from './BallView'
import { CourtView } from './CourtView'
import { sounds } from './sounds'
import { TEAM_COLORS, TEAM_NAMES, VolleyHud } from './VolleyHud'

/** The fields of the server's room state this scene reads. */
interface PillView extends VolleyPillSnapshot {
  inX: number
  inY: number
  inButtons: number
  name: string
}

type VolleyView = VolleyRally & {
  ballX: number, ballY: number, ballZ: number, ballVX: number, ballVY: number, ballVZ: number, ballSpin: number
  pointsToWin: number, setsToWin: number
}

interface RoomStateView {
  phase: string
  players: Map<string, { name: string, owner: string, slot: number } & PlayerPaintView>
  pills: Map<string, PillView>
  volley: VolleyView | undefined
}

/** What the predictor interpolates and smooths: each seat's position, height, facing and speed, and the ball. */
type WorldPose = Record<string, number>

interface SeatFields { x: string, y: string, z: string, fx: string, fy: string, speed: string }
const SEAT_FIELDS: readonly SeatFields[] = Array.from({ length: MAX_PLAYERS_PER_ROOM }, (_, seat) =>
  ({ x: `x${seat}`, y: `y${seat}`, z: `z${seat}`, fx: `fx${seat}`, fy: `fy${seat}`, speed: `s${seat}` }))
const seatFields = (seat: number) => SEAT_FIELDS[seat % SEAT_FIELDS.length]

/** Teleports beyond this are cut instead of smoothed (the server to its spot, the ball to its hands). */
const SNAP_DISTANCE = 220
const FADE_IN_MS = 600
/** Pills are drawn this much bigger than pill-street's (the court is big). */
const PILL_SIZE = 1.2
/** Below this ground speed a pill turns to watch the ball. */
const WATCH_SPEED = 90

const CLIPS: Partial<Record<number, Animation>> = {
  [CONTACT.PASS]: BUMP, [CONTACT.DIG]: BUMP, [CONTACT.OVER]: BUMP, [CONTACT.SET]: SET, [CONTACT.SPIKE]: SPIKE,
  [CONTACT.BLOCK]: BLOCK, [CONTACT.SERVE]: SERVE,
}

const REASONS: Record<string, string> = {
  ace: 'ACE!', kill: 'KILL!', block: 'BLOCKED!', out: 'OUT!', in: 'IN!', net: 'INTO THE NET!',
}

/**
 * pill-volley: beach volleyball for pills (see `shared/games/pill-volley/world.ts` for the rules and
 * the touches). Built on pill-street: the same 2.5D oblique look (`VOLLEY_VIEW` adds a shear, so the
 * net reads as a fence going away from us), the same pill characters and keyframed rig, extended with
 * jumps, a dive and a clip per kind of touch.
 *
 * Server-authoritative like pill-street (`PillVolleySim`): this scene runs the same world to predict
 * (`predict.sim`), our pills taking our inputs at once, the others repeating the input the server last
 * applied to them, the ball and the rules adopted from `state.volley` on every ack. Pills and ball are
 * drawn from the predicted world, in three depth bands: the right team (behind the net), the net, the
 * left team (in front of it); the ball goes to whichever side it's on. Touches, bounces and net hits
 * are counted in the world, so each is animated, sounded and puffed once as the prediction reaches it;
 * the score, banners and HUD follow the server's state.
 */
export class PillVolleyGame extends MiniGameParent<RoomStateView> {
  private world: VolleyWorld
  private predict: Predict
  private sim: SimReconciler<LocalGameInput, WorldPose, VolleyWorld> | undefined
  private gameInput: InputHandle<LocalGameInput>
  private localIdBySlot = new Map<number, string>()
  private localIdSet = new Set<string>()
  private stepInputs = new Map<string, VolleyInput>()
  private worldPose: WorldPose = {}
  private characters = new Map<string, PillCharacter>()
  private rings = new Map<string, GameObjects.Ellipse>()
  private court: CourtView
  private ballView: BallView
  private hud: VolleyHud
  private effects: Effects
  private shadowLayer: GameObjects.Layer
  private backLayer: GameObjects.Layer
  private frontLayer: GameObjects.Layer
  private labelLayer: GameObjects.Layer
  private statusText: GameObjects.Text
  /** Hints over our own pills ("A serve", "Your ball!"), by pill id. */
  private hints = new Map<string, GameObjects.Text>()
  private hintLayer: GameObjects.Layer
  /** The team whose side the landing marker is on (−1: no marker). */
  private markerTeam = -1
  /** The last contact, bounce and net hit animated (the predicted world's counters). */
  private seenContacts = 0
  private seenBounces = 0
  private seenNetHits = 0
  private wasAirborne = new Map<string, boolean>()
  private lastPointKey = ''
  private forecastBall = createBall()

  constructor() {
    super({ key: 'PillVolleyGame' })
  }

  protected createGame() {
    this.characters = new Map()
    this.rings = new Map()
    this.wasAirborne = new Map()
    this.sim = undefined
    this.localIdBySlot = new Map()
    this.localIdSet = new Set()
    this.stepInputs = new Map()
    this.seenContacts = this.seenBounces = this.seenNetHits = -1
    this.lastPointKey = ''
    this.world = createVolleyWorld()
    resetVolleyInputs()
    this.worldPose = Object.fromEntries([
      ...SEAT_FIELDS.flatMap(f => [[f.x, 0], [f.y, 0], [f.z, 0], [f.fx, 1], [f.fy, 0], [f.speed, 0]]),
      ['bx', 0], ['by', 0], ['bz', 0],
    ])

    // Sand, then shadows and rings, then the far team, the net, the near team, names, effects, HUD
    const groundLayer = this.add.layer()
    this.shadowLayer = this.add.layer()
    this.backLayer = this.add.layer()
    const netLayer = this.add.layer()
    this.frontLayer = this.add.layer()
    this.labelLayer = this.add.layer()
    const effectsLayer = this.add.layer()
    const hudLayer = this.add.layer()
    this.court = new CourtView(this, groundLayer, this.backLayer, netLayer)
    this.ballView = new BallView(this)
    this.shadowLayer.add([this.ballView.marker, this.ballView.shadow])
    effectsLayer.add(this.ballView.trail)
    this.backLayer.add(this.ballView.root)
    this.effects = new Effects(this, effectsLayer)
    this.hud = new VolleyHud(this, hudLayer)

    const { width, height } = this.scale
    this.statusText = this.add.text(width / 2, height / 2, '', {
      ...textStyle(36, '#ffffff'), stroke: '#000000', strokeThickness: 6,
    }).setOrigin(0.5)
    this.hints = new Map()
    this.hintLayer = hudLayer
    hudLayer.add(this.statusText)

    this.cameras.main.setBackgroundColor(0x5fb4ea).fadeIn(FADE_IN_MS, 0, 0, 0)

    this.input.gamepad?.on('down', (pad: Input.Gamepad.Gamepad, button: Input.Gamepad.Button) => {
      if (pad === this.menuPad) return
      const slot = slotOfPad(this.input.gamepad, pad)
      if (slot < 0) return
      if (button.index === PAD_BACK && !this.dropped) this.room.send('escape', { slot })
    })

    this.predict = Predict.get(this.room)
    this.predict.attachAll('pills', { fields: ['x', 'y'], mode: 'lerp', delay: 100, snap: SNAP_DISTANCE })
    this.gameInput = this.room.input<LocalGameInput>({ mode: 'reliable' })
  }

  /** Start predicting once the server has given us a pill and the ball. */
  private startPrediction() {
    this.sim = this.predict.sim<LocalGameInput, WorldPose, VolleyWorld>({
      input: this.gameInput,
      world: this.world,
      step: (ctx, world, command) => {
        this.setLocalInputs(command)
        stepVolleyWorld(world, this.stepInputs, ctx.subSteps, ctx.subDtMs)
      },
      adopt: world => {
        const state = this.state
        if (state?.volley) this.adoptServer(world, state)
      },
      pose: world => {
        const pose = this.worldPose
        for (const [id, body] of world.ground.pills) {
          const pill = world.pills.get(id)
          const f = seatFields(pill.seat)
          const facing = world.ground.facing.get(id) ?? 0
          pose[f.x] = body.position.x
          pose[f.y] = body.position.y
          pose[f.z] = pill.z
          pose[f.fx] = Math.cos(facing)
          pose[f.fy] = Math.sin(facing)
          pose[f.speed] = Math.hypot(body.velocity.x, body.velocity.y) * 60
        }
        pose.bx = world.ball.x
        pose.by = world.ball.y
        pose.bz = world.ball.z
        return pose
      },
      smoothMs: 60,
      snap: SNAP_DISTANCE,
    })
  }

  private slotScratch: GameInputLike = { x: 0, y: 0, buttons: 0 }

  /** Each of our pills (by controller slot) takes its slot of a command. */
  private setLocalInputs(command: LocalGameInput) {
    this.localIdBySlot.forEach((id, slot) => {
      const wire = slotInput(command, slot, this.slotScratch)
      const input = this.stepInputs.get(id) ?? { x: 0, y: 0, buttons: 0 }
      input.x = wire.x
      input.y = wire.y
      input.buttons = wire.buttons
      this.stepInputs.set(id, input)
    })
  }

  /** Make the local world match the server's: pills, ball, rules; other pills repeat their last input. */
  private adoptServer(world: VolleyWorld, state: RoomStateView) {
    for (const id of [...world.pills.keys()]) {
      if (!state.pills.has(id)) {
        removeVolleyPill(world, id)
        this.stepInputs.delete(id)
      }
    }
    for (const [id, pill] of state.pills) {
      if (world.pills.has(id)) writeVolleyPill(world, id, pill)
      else placeVolleyPill(world, id, pill)
      if (this.localIdSet.has(id)) continue
      const input = this.stepInputs.get(id) ?? { x: 0, y: 0, buttons: 0 }
      input.x = pill.inX
      input.y = pill.inY
      input.buttons = pill.inButtons
      this.stepInputs.set(id, input)
    }
    const v = state.volley
    const ball = world.ball
    ball.x = v.ballX; ball.y = v.ballY; ball.z = v.ballZ
    ball.vx = v.ballVX; ball.vy = v.ballVY; ball.vz = v.ballVZ; ball.spin = v.ballSpin
    copyRally(v, world.rally)
    world.rules.pointsToWin = v.pointsToWin
    world.rules.setsToWin = v.setsToWin
  }

  protected renderState(state: RoomStateView) {
    this.localIdBySlot = localPlayerIds(state.players, this.room.sessionId)
    this.localIdSet = new Set(this.localIdBySlot.values())

    for (const [id, pill] of state.pills) {
      const player = state.players.get(id)
      const colors = this.colorsOf(player, pill.seat)
      const name = player?.name ?? pill.name
      const local = this.localIdSet.has(id)
      let character = this.characters.get(id)
      if (!character) {
        character = new PillCharacter(this, colors, name, local, (pill.seat * 0.137 + 0.21) % 1, PILL_SIZE)
        const ring = this.add.ellipse(0, 0, PILL_RADIUS * 2.5 * PILL_SIZE, PILL_RADIUS * 2.5 * DEPTH_SCALE * PILL_SIZE)
        this.shadowLayer.add([ring, character.shadow])
        this.rings.set(id, ring)
        this.labelLayer.add(character.label)
        this.characters.set(id, character)
      } else {
        character.setColors(colors)
        character.setName(name)
      }
      // The team's side picks the band; local players get a bright ring, everyone a team one
      const layer = inFrontOfPlaneX(VOLLEY_VIEW, teamSide(pill.team), 0) ? this.frontLayer : this.backLayer
      if (character.root.displayList !== layer) layer.add(character.root)
      const ring = this.rings.get(id)
      ring.setFillStyle(TEAM_COLORS[pill.team] ?? 0xffffff, local ? 0.35 : 0.18)
      ring.setStrokeStyle(local ? 4 : 2.5, local ? 0xffffff : TEAM_COLORS[pill.team] ?? 0xffffff, local ? 0.95 : 0.7)
    }
    for (const [id, character] of this.characters) {
      if (!state.pills.has(id)) {
        character.destroy()
        this.characters.delete(id)
        this.rings.get(id)?.destroy()
        this.rings.delete(id)
        this.wasAirborne.delete(id)
        this.hints.get(id)?.destroy()
        this.hints.delete(id)
      }
    }

    if (!this.sim && state.volley && [...this.localIdSet].some(id => state.pills.has(id))) {
      this.adoptServer(this.world, state)
      this.seenContacts = this.world.rally.contacts
      this.seenBounces = this.world.rally.bounces
      this.seenNetHits = this.world.rally.netHits
      this.startPrediction()
    }
  }

  /** A player's colors; a CPU pill's: the default set of its seat. */
  private colorsOf(player: PlayerPaintView | undefined, seat: number): PlayerColors {
    return player
      ? { border: player.borderColor, main: player.mainColor, accent: player.accentColor }
      : PLAYER_COLOR_SETS[(seat + 3) % PLAYER_COLOR_SETS.length]
  }

  private screen = { x: 0, y: 0 }

  update(time: number, delta: number) {
    if (!this.predict) return

    const due = this.predict.tick(time)
    const live = this.input.enabled
    for (let i = 0; i < due && !this.dropped; i++) {
      readVolleyInputs(live ? this.input.gamepad : undefined, this.gameInput.data, this.menuPad)
      this.gameInput.send()
    }

    const state = this.state
    if (!state?.volley) return
    const pose = this.sim?.pose()
    const dt = Math.min(0.1, delta / 1000)
    const rally = this.sim ? this.world.rally : state.volley
    const v = state.volley

    // The ball
    let bx: number, by: number, bz: number
    if (pose) { bx = pose.bx; by = pose.by; bz = pose.bz } else { bx = v.ballX; by = v.ballY; bz = v.ballZ }
    const ballSpeed = this.sim ? Math.hypot(this.world.ball.vx, this.world.ball.vy, this.world.ball.vz) : 0
    // Off the court while the teams line up
    const ballShown = rally.phase !== 'intro'
    this.ballView.update(bx, by, bz, this.sim ? this.world.ball.spin : v.ballSpin, ballSpeed, dt, ballShown)
    const ballLayer = inFrontOfPlaneX(VOLLEY_VIEW, bx, 0) ? this.frontLayer : this.backLayer
    if (this.ballView.root.displayList !== ballLayer) ballLayer.add(this.ballView.root)
    this.ballView.root.setDepth(depthOrder(by) + 0.5)
    this.updateMarker(rally.phase, dt)

    // Pills
    for (const [id, character] of this.characters) {
      const pill = state.pills.get(id)
      if (!pill) continue
      const simPill = this.world.pills.get(id)
      let x: number, y: number, z: number, fx: number, fy: number, speed: number
      if (pose && simPill) {
        const f = seatFields(simPill.seat)
        x = pose[f.x]; y = pose[f.y]; z = pose[f.z]; fx = pose[f.fx]; fy = pose[f.fy]; speed = pose[f.speed]
      } else {
        x = this.predict.value(pill, 'x')
        y = this.predict.value(pill, 'y')
        z = pill.z
        fx = Math.cos(pill.facing)
        fy = Math.sin(pill.facing)
        speed = Math.hypot(pill.vx, pill.vy) * 60
      }
      const dive = (simPill ?? pill).dive > 0 || (simPill ?? pill).recover > 0
      // Standing (or in the air): watch the ball
      if ((speed < WATCH_SPEED || z > 0) && !dive) {
        const dx = bx - x
        const dy = by - y
        const d = Math.hypot(dx, dy)
        if (d > 1) { fx = dx / d; fy = dy / d }
      }
      const foot = project(VOLLEY_VIEW, x, y, 0, this.screen)
      character.place(foot.x, foot.y, depthOrder(y), z)
      this.rings.get(id)?.setPosition(foot.x, foot.y)
      character.setHold(this.holdFor(id, pill.team, z, dive, speed, rally))
      character.update(dt, z > 0 || dive ? 0 : speed, fx, fy)

      // Landing from a jump: a puff
      const airborne = z > 0
      if (this.wasAirborne.get(id) && !airborne) {
        this.effects.puff(foot.x, foot.y, 0.5)
        sounds.jump()
      }
      this.wasAirborne.set(id, airborne)
    }

    this.playEvents(bx, by, bz)
    this.updateHints(rally)
    this.updateHud(state, v)
  }

  /** The pose a pill holds now: in the air, diving, serving, the point's mood, ready in a rally. */
  private holdFor(id: string, team: number, z: number, dive: boolean, speed: number, rally: VolleyRally): Animation | undefined {
    if (dive) return DIVE
    if (z > 0) return AIR
    if (id === rally.server && rally.phase === 'serve') return HOLD_BALL
    if (id === rally.server && rally.phase === 'toss') return TOSS
    if (rally.phase === 'point' || rally.phase === 'setOver' || rally.phase === 'matchOver') {
      const winner = rally.phase === 'matchOver' ? rally.matchWinner : rally.phase === 'setOver' ? rally.setWinner : rally.pointWinner
      if (winner < 0) return undefined
      if (winner === team) return rally.phase === 'point' && rally.phaseTick > 40 ? undefined : CHEER
      return rally.phase === 'point' && rally.phaseTick > 30 ? undefined : SLUMP
    }
    if (rally.phase === 'rally' && speed < WATCH_SPEED) return READY
    return undefined
  }

  /** Touches, bounces and net hits the prediction reached since last frame: a clip, a sound, a puff. */
  private playEvents(bx: number, by: number, bz: number) {
    if (!this.sim) return
    const rally = this.world.rally
    const ballScreen = project(VOLLEY_VIEW, bx, by, bz, { x: 0, y: 0 })
    if (rally.contacts > this.seenContacts) {
      this.seenContacts = rally.contacts
      const character = this.characters.get(rally.contactPill)
      const clip = CLIPS[rally.contactKind]
      if (character && clip) character.play(clip)
      const team = this.world.pills.get(rally.contactPill)?.team ?? 0
      const color = TEAM_COLORS[team] ?? 0xffffff
      switch (rally.contactKind) {
        case CONTACT.SPIKE:
          sounds.spike()
          this.effects.burst(ballScreen.x, ballScreen.y, color, 2)
          this.effects.shake(0.7)
          break
        case CONTACT.BLOCK:
          sounds.block()
          this.effects.burst(ballScreen.x, ballScreen.y, 0xffffff, 1.6)
          this.effects.shake(0.5)
          break
        case CONTACT.SET:
          sounds.set()
          this.effects.burst(ballScreen.x, ballScreen.y, color, 0.6)
          break
        case CONTACT.SERVE:
          sounds.serve()
          this.effects.burst(ballScreen.x, ballScreen.y, color, 1)
          break
        default:
          sounds.bump()
          this.effects.burst(ballScreen.x, ballScreen.y, color, 0.8)
      }
    }
    if (rally.bounces > this.seenBounces) {
      this.seenBounces = rally.bounces
      const ground = project(VOLLEY_VIEW, bx, by, 0, { x: 0, y: 0 })
      const strength = Math.min(1.4, Math.abs(this.world.ball.vz) / 300 + 0.3)
      this.effects.puff(ground.x, ground.y, strength)
      sounds.sand(Math.min(1, strength))
    }
    if (rally.netHits > this.seenNetHits) {
      this.seenNetHits = rally.netHits
      sounds.net()
    }
    if (rally.contacts < this.seenContacts - 50) this.seenContacts = rally.contacts
  }

  /** The landing marker: where the forecast flight comes down to a pill's reach. */
  private updateMarker(phase: string, dt: number) {
    this.markerTeam = -1
    if (!this.sim || phase !== 'rally') { this.ballView.showMarker(undefined, 0, 0, 0, dt); return }
    const ball = copyBall(this.world.ball, this.forecastBall)
    for (let i = 0; i < 4 * 60 * PHYSICS_SUBSTEPS / 2; i++) {
      const event = stepBall(ball, PHYSICS_STEP_S)
      if (ball.vz < 0 && ball.z <= CONTACT_MARK_Z) {
        const t = (i + 1) * PHYSICS_STEP_S
        this.markerTeam = ball.x < 0 ? 0 : 1
        this.ballView.showMarker(ball.x, ball.y, t, TEAM_COLORS[this.markerTeam], dt)
        return
      }
      if (event === BALL_EVENT.GROUND) break
    }
    this.ballView.showMarker(undefined, 0, 0, 0, dt)
  }

  /**
   * Hints over our pills: "A serve" while ours may serve; "Your ball!" when the ball is coming down on
   * our side and this pill is the only one of its team allowed to play it (its teammate just touched).
   */
  private updateHints(rally: VolleyRally) {
    for (const id of this.localIdSet) {
      const pill = this.world.pills.get(id)
      const character = this.characters.get(id)
      let text = ''
      if (pill && character) {
        if (rally.phase === 'serve' && rally.server === id && rally.phaseTick > 10) {
          text = `${PAD.A} serve`
        } else if (rally.phase === 'rally' && this.markerTeam === pill.team && rally.touchTeam === pill.team &&
          rally.touches < 3 && !rally.lastBlock) {
          const others = [...this.world.pills].filter(([other, p]) => p.team === pill.team && other !== id)
          if (others.length > 0 && others.every(([other]) => other === rally.lastToucher)) text = 'Your ball!'
        }
      }
      let hint = this.hints.get(id)
      if (!text) { hint?.setVisible(false); continue }
      if (!hint) {
        hint = this.add.text(0, 0, '', { ...textStyle(26, '#ffe066'), fontStyle: 'bold', stroke: '#0d1b26', strokeThickness: 6 })
          .setOrigin(0.5, 1)
        this.hintLayer.add(hint)
        this.hints.set(id, hint)
      }
      hint.setText(text).setColor(text === 'Your ball!' ? '#ffe066' : '#ffffff').setVisible(true)
        .setPosition(character.root.x, character.label.y - 28)
    }
  }

  private updateHud(state: RoomStateView, v: VolleyView) {
    const names: [string[], string[]] = [[], []]
    for (const [id, pill] of state.pills) {
      const player = state.players.get(id)
      names[pill.team]?.push(player?.name ?? pill.name)
    }
    this.hud.update({
      score0: v.score0, score1: v.score1, sets0: v.sets0, sets1: v.sets1, setsToWin: v.setsToWin,
      pointsToWin: v.pointsToWin, servingTeam: v.servingTeam, touchTeam: v.touchTeam, touches: v.touches, serveInPlay: v.serveInPlay, names,
    })

    // The banner, by the server's phase
    const key = `${v.match}:${v.phase}:${v.score0}:${v.score1}:${v.sets0}:${v.sets1}`
    switch (v.phase) {
      case 'intro': {
        const left = Math.max(1, Math.ceil((90 - v.phaseTick) / 30))
        this.hud.showBanner(`${key}:${left}`, String(left), v.match === 0 ? 'Get ready!' : 'New match!')
        break
      }
      case 'point': {
        const winner = v.pointWinner
        this.hud.showBanner(key, REASONS[v.pointReason] ?? 'POINT!', `Point ${TEAM_NAMES[winner] ?? ''}`, TEAM_COLORS[winner] ?? 0xffffff)
        if (this.lastPointKey !== key) {
          this.lastPointKey = key
          sounds.whistle()
          if (v.pointReason === 'kill' || v.pointReason === 'ace' || v.pointReason === 'block') this.effects.shake(1)
        }
        break
      }
      case 'setOver':
        this.hud.showBanner(key, `${TEAM_NAMES[v.setWinner] ?? ''} wins the set!`, `Sets ${v.sets0} – ${v.sets1}`, TEAM_COLORS[v.setWinner] ?? 0xffffff)
        break
      case 'matchOver':
        if (this.lastPointKey !== key) { this.lastPointKey = key; sounds.cheer() }
        this.hud.showBanner(key, `${TEAM_NAMES[v.matchWinner] ?? ''} win!`, `${v.score0} – ${v.score1}  ·  a new match starts soon`, TEAM_COLORS[v.matchWinner] ?? 0xffffff)
        break
      case 'serve':
        this.hud.showBanner(`${key}:serve`, '')
        break
      default:
        this.hud.showBanner(`${key}:${v.phase}`, '')
    }
  }

  protected onDroppedChanged(dropped: boolean) {
    this.statusText.setText(dropped ? 'Connection lost, reconnecting…' : '')
  }

  protected disposeGame() {
    for (const character of this.characters.values()) character.destroy()
    this.characters.clear()
    for (const ring of this.rings.values()) ring.destroy()
    this.rings.clear()
    for (const hint of this.hints.values()) hint.destroy()
    this.hints.clear()
    this.court?.destroy()
    this.court = undefined
    this.ballView?.destroy()
    this.ballView = undefined
    this.hud?.destroy()
    this.hud = undefined
    this.sim?.dispose()
    this.sim = undefined
    this.predict?.dispose()
    this.predict = undefined
    if (this.world) destroyVolleyWorld(this.world)
    this.world = undefined
  }
}

const padScratch: GameInputLike = { x: 0, y: 0, buttons: 0 }
/** Each slot's pad when last read (its index), and whether its buttons wait to be let go first. */
const padIndexBySlot: (number | undefined)[] = []
const waitForRelease: boolean[] = []

/**
 * Every slot's buttons count only once they've all been let go: at the start (the A that readied up)
 * and whenever a slot's pad changes (the A that took the slot does nothing else).
 */
function resetVolleyInputs() {
  for (let slot = 0; slot < MAX_LOCAL_PLAYERS; slot++) {
    padIndexBySlot[slot] = undefined
    waitForRelease[slot] = true
  }
}

/**
 * Every controller slot's input into the connection's wire input: the stick / D-pad (as the car games
 * read it) and A / X held (`INPUT_BUTTONS.ACTION` / `SECONDARY`); `muted`: the pad in the in-game menu.
 */
function readVolleyInputs(gamepad: Input.Gamepad.GamepadPlugin | undefined, out: LocalGameInput, muted?: Input.Gamepad.Gamepad) {
  for (let slot = 0; slot < MAX_LOCAL_PLAYERS; slot++) {
    const pad = padOfSlot(gamepad, slot)
    const usable = pad && pad !== muted && pad.connected ? pad : undefined
    readDriveInput(usable, padScratch)
    if (usable?.index !== padIndexBySlot[slot]) {
      padIndexBySlot[slot] = usable?.index
      waitForRelease[slot] = true
    }
    let buttons = usable
      ? (usable.buttons[PAD_A]?.pressed ? INPUT_BUTTONS.ACTION : 0) | (usable.buttons[PAD_X]?.pressed ? INPUT_BUTTONS.SECONDARY : 0)
      : 0
    if (waitForRelease[slot]) {
      if (buttons === 0) waitForRelease[slot] = false
      buttons = 0
    }
    padScratch.buttons = buttons
    setSlotInput(out, slot, padScratch)
  }
}

