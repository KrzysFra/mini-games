import { Predict, type InputHandle, type SimReconciler } from '@colyseus/sdk'
import { Cameras, GameObjects, Input } from 'phaser'
import { TICK_RATE } from '@shared/constants'
import { WIN_FADE_TICKS, WIN_TEXT_TICKS } from '@shared/games/car-roquelike/constants'
import type { CarInput } from '@shared/games/cars/controls'
import { writeCar, writeCarState, type CarSnapshot, type CarState } from '@shared/games/cars/world'
import { COUNTDOWN_TICKS, destructionFrontS } from '@shared/games/car-roquelike/destruction'
import { MAP_BLOCKS } from '@shared/games/car-roquelike/map'
import { obstacleWeightStepsFor, roadStyleFor } from '@shared/games/car-roquelike/settings'
import { MAX_OBSTACLES, OBSTACLE_KINDS, OBSTACLE_SEGMENT, obstacleWeight, type ObstacleKind } from '@shared/games/car-roquelike/obstacles'
import {
  addObstacle, createCarWorld, destroyCarWorld, FIRST_OBSTACLE_SEGMENT, maintainRoad, nextObstacleSegment,
  removeCar, removeObstacle, stepCarRound, useRoadSeed, type CarWorld,
} from '@shared/games/car-roquelike/physics'
import { cameraCenter } from '@shared/games/car-roquelike/camera'
import type { LocalGameInput } from '@shared/local-players'
import { PAD_BACK, slotOfPad } from '@core/local-players'
import { SANDBOX_GAME, SANDBOX_ROOM } from '@core/sandbox'
import { textStyle } from '@core/ui'
import { MiniGameParent } from '../MiniGameParent'
import { CpuDrivers } from './CpuDrivers'
import { DestructionView } from './DestructionView'
import { carPaint, createCarShape, createTrailerShape, type PlayerPaintView } from '../cars/carShape'
import { CarMotionBlur } from '../cars/motionBlur'
import { COLOR_DIRT } from '../cars/ground'
import { readLocalInputs } from '../cars/playerInput'
import {
  localPlayerIds, repeatRemoteCarInputs, SEAT_FIELDS, seatFields, setLocalCarInputs, type PoseFields,
} from '../cars/prediction'
import { RoadView } from './RoadView'
import { CarPickOverlay } from '../cars/CarPickOverlay'
import { carModel, frontDesign } from '@shared/games/cars/designs'

/** The fields of the server's room state this scene reads. */
interface CarView extends CarState {
  seat: number
  eliminated: boolean
  /** The car its player picked (a `CAR_MODELS` name, "" = the default car), and whether it has. */
  model: string
  picked: boolean
  /** The input the server last applied to the car. */
  inX: number
  inY: number
  inButtons: number
}

/** An obstacle car (`ObstacleCar` in the room state). */
interface ObstacleView extends CarSnapshot {
  kind: string
  speed: number
  lane: number
  slot: number
}

interface RoomStateView {
  phase: string
  players: Map<string, { name: string, owner: string, slot: number } & PlayerPaintView>
  cars: Map<string, CarView>
  obstacles: Map<string, ObstacleView>
  carRound: number
  carRoundTick: number
  carPicking: boolean
  carWinner: string
  carWinnerName: string
  carWinTick: number
  roadSeed: number
  /** Room settings per mini-game (JSON by id): ours sets the obstacle weights. */
  gameSettings: Map<string, string>
}

/**
 * What the prediction steps: our own copy of the physics world (opaque to the predictor) and the
 * round's tick count, which drives the countdown and the destruction front.
 */
interface PredictedWorld {
  physics: CarWorld
  roundTick: number
  /** The car pick is on (the server's `carPicking`): nothing moves. */
  picking: boolean
}

/**
 * What the predictor interpolates and smooths: every car's pose, in a fixed slot per seat (the SDK
 * takes the field set from the first pose, so it can't follow cars coming and going), every
 * obstacle's in its slot likewise, plus the round tick, so the front is drawn smoothly at our
 * predicted time.
 */
type WorldPose = Record<string, number>

/** Pose field names of each obstacle slot. */
const OBSTACLE_FIELDS: PoseFields[] = Array.from({ length: MAX_OBSTACLES }, (_, slot) => ({ x: `ox${slot}`, y: `oy${slot}`, angle: `oa${slot}` }))
const obstacleFields = (slot: number) => OBSTACLE_FIELDS[slot % OBSTACLE_FIELDS.length]

/** Our car blinks during the countdown: this long per on/off phase, at this alpha when off. */
const OWN_BLINK_MS = 150
const OWN_BLINK_ALPHA = 0.15
const COLOR_BLOCK = 0x5b6169
/** Teleports beyond this (a round restart) are cut instead of smoothed. */
const SNAP_DISTANCE = 225
/** The world fades in from black this long (ms) at the start of a round, into the running start. */
const FADE_IN_MS = 1200
/**
 * The obstacle weights bar (HUD, top right, vertical): size, corner radius, distance from the
 * screen edges. Its width is per 1 of total weight (the spawn rate): it widens to the left.
 */
const WEIGHT_BAR_WIDTH = 28
const WEIGHT_BAR_HEIGHT = 360
const WEIGHT_BAR_RADIUS = 12
const WEIGHT_BAR_MARGIN = 24
/**
 * After a win, the world fades to black this long (ms): a little under the server's
 * `WIN_FADE_TICKS`, so it's black by the time the next round starts.
 */
const WIN_FADE_OUT_MS = WIN_FADE_TICKS / TICK_RATE * 1000 * 0.9

/**
 * car-roquelike: every player drives a car top-down along a randomly generated road (`road.ts`,
 * a new one each round, from `roadSeed`) surrounded by endless dirt (which halves top speed); cars
 * collide with each other. After a countdown the world collapses into the void from the road's
 * start, moving along the road at 95% of top speed (`destruction.ts`); a car caught by it, or
 * leaving the shared camera's view (`camera.ts`), is eliminated, and once everyone is, the round restarts.
 *
 * The ground is drawn by `RoadView` (dirt, road pieces culled to the view) and `DestructionView`
 * (the void and its crumbling edge, derived from the front).
 *
 * The server runs the authoritative matter.js world (`CarRoquelikeSim`). This scene runs the same
 * shared physics locally to predict its own car: inputs apply immediately, and each server update
 * is adopted and the not-yet-confirmed inputs replayed (`predict.sim`). Other cars are predicted in
 * the same world, repeating the input the server last applied to them (`Car.inX/inY/inButtons`),
 * and every car is drawn from it (interpolated and correction-smoothed by the SDK), so what you see
 * is what you hit. Until our own car exists, other cars are drawn interpolated between server updates.
 */
export class CarRoquelikeGame extends MiniGameParent<RoomStateView> {
  private carWorld: CarWorld
  private predict: Predict
  private sim: SimReconciler<LocalGameInput, WorldPose, PredictedWorld> | undefined
  private gameInput: InputHandle<LocalGameInput>
  /** Our connection's players (from the room state): all predicted with our inputs. */
  private localIds: string[] = []
  /** The same, by controller slot (which of the command's slots drives each; slots may have gaps). */
  private localIdBySlot = new Map<number, string>()
  private localIdSet = new Set<string>()
  /** Reused input map for stepping: ours from the command, others' last server input (set on adopt). */
  private stepInputs = new Map<string, CarInput>()
  private eliminatedScratch: string[] = []
  /** Reused pose; a seat's slot keeps its last value while no car is in it. */
  private worldPose: WorldPose = {
    roundTick: 0,
    ...Object.fromEntries([...SEAT_FIELDS, ...OBSTACLE_FIELDS].flatMap(f => [[f.x, 0], [f.y, 0], [f.angle, 0]])),
    // (A seat's trailer, if its car tows one)
    ...Object.fromEntries(SEAT_FIELDS.flatMap(f => [[f.tx, 0], [f.ty, 0], [f.ta, 0]])),
  }

  /** Players' cars; a combination's trailer is the car's data `trailer` (drawn over it). */
  private cars = new Map<string, GameObjects.Container>()
  private obstacleSprites = new Map<string, GameObjects.Container>()
  private motionBlur: CarMotionBlur
  private roadView: RoadView
  private destructionView: DestructionView
  /** The round tick drawn last frame (undefined before the first state): going back = a new round. */
  private lastRoundTick: number | undefined
  /** Scratch point for the camera's spot on the road. */
  private cameraPoint = { x: 0, y: 0, heading: 0, s: 0 }
  private worldLayer: GameObjects.Layer
  private uiLayer: GameObjects.Layer
  private uiCamera: Cameras.Scene2D.Camera
  private statusText: GameObjects.Text
  private countdownText: GameObjects.Text
  private eliminatedText: GameObjects.Text
  /** "<name> has won!!" while a round's winner is shown. */
  private winText: GameObjects.Text
  /** The world is fading (or faded) to black after a win. */
  private winFadingOut = false
  /** Sandbox only: CPU drivers hosted by this tab (extra connections that drive like players). */
  private cpuDrivers: CpuDrivers | undefined
  /** HUD bar (top right): the obstacle kinds' current share of spawns (`OBSTACLE_WEIGHTS`). */
  private weightBar: GameObjects.Graphics
  /** The weights the bar was last drawn for (redrawn only when they change). */
  private weightBarKey: string | undefined
  /** The server's obstacle spawning, followed here: the next segment to roll, on road `weightSeed`. */
  private weightSegment = FIRST_OBSTACLE_SEGMENT
  private weightSeed: number | undefined
  /** The car pick at the game's start (each local player's panel; narrow, so the road shows between them). */
  private carPick: CarPickOverlay

  constructor() {
    super('CarRoquelikeGame')
  }

  protected createGame() {
    this.cars = new Map()
    this.obstacleSprites = new Map()
    this.motionBlur = new CarMotionBlur(this)
    this.sim = undefined
    this.localIds = []
    this.localIdBySlot = new Map()
    this.localIdSet = new Set()
    this.carWorld = createCarWorld()

    // World (scrolling) and HUD (fixed) live on separate cameras
    this.worldLayer = this.add.layer()
    this.uiLayer = this.add.layer()
    // Bottom to top: dirt and road, the void, buildings (cars are added above as they come)
    this.roadView = new RoadView(this, this.worldLayer)
    this.destructionView = new DestructionView(this, this.worldLayer)
    for (const block of MAP_BLOCKS) {
      this.worldLayer.add(this.add.rectangle(block.x, block.y, block.width, block.height, COLOR_BLOCK)
        .setStrokeStyle(4, 0x15171a))
    }
    this.createHud()

    const camera = this.cameras.main
    camera.setBackgroundColor(COLOR_DIRT).ignore(this.uiLayer)
    // The world (not the HUD) fades in from black, into the running start
    camera.fadeIn(FADE_IN_MS, 0, 0, 0)
    this.lastRoundTick = undefined
    this.winFadingOut = false
    this.uiCamera = this.cameras.add(0, 0, this.scale.width, this.scale.height).ignore(this.worldLayer)

    // Back on the pad in a player's controller slot: that player escapes (no keyboard; Start = the in-game menu)
    this.input.gamepad?.on('down', (pad: Input.Gamepad.Gamepad, button: Input.Gamepad.Button) => {
      if (button.index !== PAD_BACK || pad === this.menuPad) return
      const slot = slotOfPad(this.input.gamepad, pad)
      if (slot >= 0) this.sendEscape(slot, `gamepad button ${button.index}`)
    })

    // Remote cars: interpolated between server updates (angle separately, so it lerps the short way)
    this.predict = Predict.get(this.room)
    this.predict.attachAll('cars', { fields: ['x', 'y', 'tx', 'ty'], mode: 'lerp', delay: 100, snap: SNAP_DISTANCE })
    this.predict.attachAll('cars', { fields: ['angle', 'ta'], mode: 'lerp', delay: 100, angle: true })
    this.predict.attachAll('obstacles', { fields: ['x', 'y'], mode: 'lerp', delay: 100, snap: SNAP_DISTANCE })
    this.predict.attachAll('obstacles', { fields: ['angle'], mode: 'lerp', delay: 100, angle: true })
    // Same handle for the room's whole life (the SDK caches it). Reliable: WebSocket has no
    // unreliable channel, so 'unreliable' would only add redundant copies (and a console warning)
    this.gameInput = this.room.input<LocalGameInput>({ mode: 'reliable' })

    if (SANDBOX_GAME && this.room.name === SANDBOX_ROOM) this.cpuDrivers = new CpuDrivers(this.room)
  }

  private createHud() {
    const { width, height } = this.scale
    this.statusText = this.add.text(width / 2, 40, '', textStyle(32, '#d9776c')).setOrigin(0.5)
    const help = this.add.text(width / 2, height - 40,
      `Point where to drive: left stick or WASD / arrows (let go to brake)  ·  Start / Escape to stop`,
      textStyle(26, '#9fb3bb')).setOrigin(0.5)
    this.countdownText = this.add.text(width / 2, height / 2 - 160, '',
      { ...textStyle(160, '#ffffff'), stroke: '#000000', strokeThickness: 12 }).setOrigin(0.5)
    this.eliminatedText = this.add.text(width / 2, 110, '',
      { ...textStyle(40, '#d9776c'), stroke: '#000000', strokeThickness: 6 }).setOrigin(0.5)
    this.winText = this.add.text(width / 2, height / 2 - 160, '',
      { ...textStyle(110, '#e0c068'), stroke: '#000000', strokeThickness: 12 }).setOrigin(0.5)
    this.uiLayer.add([this.statusText, help, this.countdownText, this.eliminatedText, this.winText])

    this.weightBar = this.add.graphics()
    this.weightBarKey = undefined
    this.weightSegment = FIRST_OBSTACLE_SEGMENT
    this.weightSeed = undefined
    this.uiLayer.add(this.weightBar)

    this.carPick = new CarPickOverlay(this, this.uiLayer, (slot, car, done) => {
      if (this.dropped) return false
      this.room.send('pickCar', { slot, car, done })
      return true
    }, { narrow: true })
  }

  /**
   * The obstacle weights in use for spawning right now, as a bar: at the last segment rolled
   * (followed with `nextObstacleSegment`, like the server's `spawnObstacles`, at our front).
   */
  private updateWeightBar(frontS: number) {
    const road = this.carWorld.road
    if (road.seed !== this.weightSeed) {
      this.weightSeed = road.seed
      this.weightSegment = FIRST_OBSTACLE_SEGMENT
    }
    this.weightSegment = nextObstacleSegment(road, frontS, this.weightSegment)
    // (Before any obstacle spawns: the weights the first ones will get)
    const distance = Math.max(this.weightSegment - 1, FIRST_OBSTACLE_SEGMENT) * OBSTACLE_SEGMENT
    const kinds = Object.keys(OBSTACLE_KINDS) as ObstacleKind[]
    const steps = obstacleWeightStepsFor(this.state?.gameSettings?.get('car-roquelike'))
    const weights = kinds.map(kind => obstacleWeight(kind, distance, steps))
    const key = weights.join()
    if (key === this.weightBarKey) return
    this.weightBarKey = key

    const total = weights.reduce((sum, w) => sum + w, 0)
    const bar = this.weightBar.clear()
    // As wide as the spawn rate (nothing spawning: no bar)
    const barWidth = total * WEIGHT_BAR_WIDTH
    if (barWidth <= 0) return
    const x0 = this.scale.width - WEIGHT_BAR_MARGIN - barWidth
    const y0 = WEIGHT_BAR_MARGIN
    const bottom = y0 + WEIGHT_BAR_HEIGHT
    const radius = Math.min(WEIGHT_BAR_RADIUS, barWidth / 2)
    bar.fillStyle(0x000000, 0.5).fillRoundedRect(x0, y0, barWidth, WEIGHT_BAR_HEIGHT, radius)
    // Kinds top to bottom. Each one is filled from its top down to the bar's bottom (the next ones
    // paint over the rest), so only the first needs rounded top corners and all share the bottom's.
    let y = y0
    let first = true
    kinds.forEach((kind, i) => {
      const height = total > 0 ? weights[i] / total * WEIGHT_BAR_HEIGHT : 0
      if (height <= 0) return
      const r = Math.min(radius, (bottom - y) / 2)
      bar.fillStyle(OBSTACLE_KINDS[kind].color, 1)
        .fillRoundedRect(x0, y, barWidth, bottom - y, { tl: first ? r : 0, tr: first ? r : 0, bl: r, br: r })
      first = false
      y += height
    })
    bar.lineStyle(4, 0x000000, 1).strokeRoundedRect(x0, y0, barWidth, WEIGHT_BAR_HEIGHT, radius)
  }

  /** Start predicting (our cars, and the others with them) once the server has given us a car. */
  private startPrediction() {
    this.sim = this.predict.sim<LocalGameInput, WorldPose, PredictedWorld>({
      input: this.gameInput,
      world: { physics: this.carWorld, roundTick: this.state?.carRoundTick ?? 0, picking: !!this.state?.carPicking },
      // Exactly what the server does for one tick (countdown, physics, elimination): each of our
      // local cars takes its slot of the command, other cars repeat their last known input. The
      // round tick is predicted along with the inputs.
      step: (ctx, world, command) => {
        // The car pick: the server holds everything still
        if (world.picking) return
        setLocalCarInputs(command, this.localIdBySlot, this.stepInputs)
        stepCarRound(world.physics, this.stepInputs, world.roundTick, ctx.subSteps, ctx.subDtMs, this.eliminatedScratch)
        world.roundTick++
      },
      // Server truth for every car and the round tick, then the predictor replays our
      // unconfirmed inputs on top
      adopt: world => {
        this.adoptServerCars(world.physics) // (the road too: a new one comes with each round)
        if (this.state) repeatRemoteCarInputs(this.state.cars, this.localIdSet, this.stepInputs)
        world.roundTick = this.state?.carRoundTick ?? 0
        world.picking = !!this.state?.carPicking
      },
      pose: world => {
        const pose = this.worldPose
        const cars = this.state?.cars
        for (const [id, body] of world.physics.cars) {
          const car = cars?.get(id)
          if (!car) continue
          const f = seatFields(car.seat)
          pose[f.x] = body.position.x
          pose[f.y] = body.position.y
          pose[f.angle] = body.angle
          const trailer = world.physics.trailers.get(id)?.body
          if (trailer) {
            pose[f.tx] = trailer.position.x
            pose[f.ty] = trailer.position.y
            pose[f.ta] = trailer.angle
          }
        }
        for (const obstacle of world.physics.obstacles.values()) {
          const f = obstacleFields(obstacle.slot)
          pose[f.x] = obstacle.body.position.x
          pose[f.y] = obstacle.body.position.y
          pose[f.angle] = obstacle.body.angle
        }
        pose.roundTick = world.roundTick
        return pose
      },
      smoothMs: 65,
      // A round restart (or a car joining) moves a car across the map: cut, don't glide
      snap: SNAP_DISTANCE,
    })
  }

  /** Make the local physics world match the server's cars exactly (eliminated cars are gone). */
  private adoptServerCars(physics: CarWorld) {
    const state = this.state
    if (!state) return
    useRoadSeed(physics, state.roadSeed, roadStyleFor(state.gameSettings?.get('car-roquelike')))
    for (const id of physics.cars.keys()) {
      if (!state.cars.get(id) || state.cars.get(id).eliminated) removeCar(physics, id)
    }
    for (const [id, car] of state.cars) {
      if (car.eliminated) continue
      // (Made again from its model when that changed: a car pick; a combination's trailer too)
      physics.seats.set(id, car.seat)
      writeCarState(physics, id, car, carModel(car.model))
    }
    for (const id of physics.obstacles.keys()) {
      if (!state.obstacles.has(id)) removeObstacle(physics, id)
    }
    for (const [id, car] of state.obstacles) {
      const obstacle = physics.obstacles.get(id)
      // (Ids repeat from round to round: a different obstacle may come under a known id)
      if (obstacle && obstacle.slot === car.slot && obstacle.kind === car.kind && obstacle.lane === car.lane) {
        writeCar(obstacle.body, car)
        obstacle.speed = car.speed
      } else {
        addObstacle(physics, id, { kind: car.kind as ObstacleKind, speed: car.speed, lane: car.lane }, car.slot, car)
      }
    }
  }

  protected renderState(state: RoomStateView) {
    this.updateLocalIds(state)

    // Sprites for cars that appeared, gone for cars that left (positions are set every frame), made again for a picked car
    for (const [id, sprite] of this.cars) {
      if (state.cars.get(id)?.model !== sprite.getData('model')) {
        sprite.getData('trailer')?.destroy()
        sprite.destroy()
        this.cars.delete(id)
      }
    }
    for (const [id, car] of state.cars) {
      if (!this.cars.has(id)) this.cars.set(id, this.createCarSprite(car, state.players.get(id)))
    }

    for (const [id, sprite] of this.obstacleSprites) {
      if (state.obstacles.get(id)?.kind !== sprite.getData('kind')) {
        sprite.destroy()
        this.obstacleSprites.delete(id)
      }
    }
    for (const [id, obstacle] of state.obstacles) {
      if (!this.obstacleSprites.has(id)) this.obstacleSprites.set(id, this.createObstacleSprite(obstacle.kind as ObstacleKind))
    }

    if (!this.sim && state.cars.has(this.room.sessionId)) {
      this.adoptServerCars(this.carWorld)
      this.startPrediction()
    }
  }

  /** Our connection's players, by controller slot (the server has them; one per slot we joined with). */
  private updateLocalIds(state: RoomStateView) {
    this.localIdBySlot = localPlayerIds(state.players, this.room.sessionId)
    this.localIds = [...this.localIdBySlot.values()]
    this.localIdSet = new Set(this.localIds)
  }

  /**
   * Whether a car is out of the round: the server says so, or the prediction already dropped it
   * into the void.
   */
  private isOut(id: string, car: CarView): boolean {
    return car.eliminated || (!!this.sim && !this.carWorld.cars.has(id))
  }

  /** An obstacle car: colored by its kind, no name. */
  private createObstacleSprite(kind: ObstacleKind): GameObjects.Container {
    const container = createCarShape(this, OBSTACLE_KINDS[kind]?.color ?? 0x808080)
      .setData('kind', kind).setVisible(false)
    this.worldLayer.add(container)
    return container
  }

  /** A player's car, made from its model, in the colors they picked in game selection (none: its seat's color). */
  private createCarSprite(car: CarView, player: PlayerPaintView | undefined): GameObjects.Container {
    const paint = carPaint(player, car.seat)
    const model = carModel(car.model)
    const container = createCarShape(this, paint, frontDesign(model)).setData('model', car.model)
    // (A trailer is drawn over its car)
    const trailer = createTrailerShape(this, paint, model)
    this.worldLayer.add(container)
    if (trailer) this.worldLayer.add(trailer)
    return container.setData('trailer', trailer)
  }

  update(time: number) {
    if (!this.predict) return

    // Send exactly the input steps that are due this frame (each one is predicted as it's sent),
    // then read render positions
    const due = this.predict.tick(time)
    // Input off (the controller setup screen is open): the pads would hold their last state, so
    // drive with no input (brake) instead
    const live = this.input.enabled
    for (let i = 0; i < due && !this.dropped; i++) {
      readLocalInputs(live ? this.input.gamepad : undefined, this.gameInput.data, this.menuPad)
      this.gameInput.send()
    }

    // Once predicting, everything is drawn at our predicted time: the round tick (so the front)
    // and every car (where our physics world has it: what we collide with). Else the server's.
    const state = this.state
    const pose = this.sim?.pose()
    const roundTick = pose ? pose.roundTick : (state?.carRoundTick ?? 0)
    const frontS = destructionFrontS(roundTick)
    if (state) {
      // A new round (the tick went back): fade in again. (Small steps back are prediction corrections.)
      if (this.lastRoundTick !== undefined && roundTick < this.lastRoundTick - TICK_RATE) {
        this.cameras.main.fadeIn(FADE_IN_MS, 0, 0, 0)
      }
      this.lastRoundTick = roundTick
      this.updateWinFade(state)
      // This round's road, generated ahead of the leading car (the predicted world has every car)
      useRoadSeed(this.carWorld, state.roadSeed, roadStyleFor(state.gameSettings?.get('car-roquelike')))
      maintainRoad(this.carWorld, frontS)
      this.roadView.sync(this.carWorld.road, frontS)
      this.positionObstacles(state, pose)
      this.positionCars(state, pose, roundTick < COUNTDOWN_TICKS && Math.floor(time / OWN_BLINK_MS) % 2 === 1)
      this.updateCamera(frontS)
      const trailers = [...this.cars.values()].map(car => car.getData('trailer')).filter(trailer => trailer)
      this.motionBlur.update([...this.cars.values(), ...trailers, ...this.obstacleSprites.values()], this.cameras.main)
      this.updateWeightBar(frontS)
      // (The bar would be under a panel)
      this.weightBar.setVisible(!state.carPicking)
    }
    this.carPick.update(state, this.localIdBySlot, this.input.gamepad, this.menuPad, live)
    const view = this.cameras.main.worldView
    this.roadView.updateView(view)
    if (state) this.destructionView.update(this.carWorld.road, frontS, view)

    this.updateRoundHud(roundTick)
    this.cpuDrivers?.update(time)
  }

  /**
   * A round with a winner: once its text has shown `WIN_TEXT_TICKS` (server time, so everyone
   * fades together), the world fades to black until the server restarts the round. If the
   * winner is cleared and the new round's tick jump went unnoticed, fade back in anyway.
   */
  private updateWinFade(state: RoomStateView) {
    const fading = state.carWinner !== '' && state.carRoundTick >= state.carWinTick + WIN_TEXT_TICKS
    if (fading && !this.winFadingOut) this.cameras.main.fadeOut(WIN_FADE_OUT_MS, 0, 0, 0)
    else if (!fading && this.winFadingOut && state.carWinner === '') this.cameras.main.fadeIn(FADE_IN_MS, 0, 0, 0)
    this.winFadingOut = fading
  }

  /** The countdown (5, 4, 3, 2, 1, GO!), the winner, and whether we're out of the round. */
  private updateRoundHud(roundTick: number) {
    // (No countdown while the car pick waits)
    const left = COUNTDOWN_TICKS - roundTick
    const countdown = this.state?.carPicking ? '' : left > 0 ? String(Math.ceil(left / TICK_RATE)) : left > -TICK_RATE ? 'GO!' : ''
    if (this.countdownText.text !== countdown) this.countdownText.setText(countdown)

    const state = this.state
    const hasWinner = !!state?.carWinner
    const win = hasWinner && !this.winFadingOut ? `${state.carWinnerName} has won!!` : ''
    if (this.winText.text !== win) this.winText.setText(win)

    const out = hasWinner || !state ? '' : this.eliminatedMessage(state)
    if (this.eliminatedText.text !== out) this.eliminatedText.setText(out)
  }

  /** Which of our local players are out of the round ("" = none). */
  private eliminatedMessage(state: RoomStateView): string {
    const out = this.localIds.filter(id => {
      const car = state.cars.get(id)
      return car && this.isOut(id, car)
    })
    if (out.length === 0) return ''
    if (out.length === this.localIds.length) return 'Eliminated! Spectating until everyone is out'
    return `Eliminated: ${out.map(id => state.players.get(id)?.name ?? '?').join(', ')}`
  }

  /** A local player leaves the game; in the sandbox, once everyone has, all cars respawn. Logged with its source. */
  private sendEscape(slot: number, source: string) {
    if (this.dropped) return
    console.info(`[car-roquelike] escape sent for P${slot + 1} (${source})`)
    this.room.send('escape', { slot })
  }

  /** Obstacles, like the cars: from the predicted world once predicting (gone once it drops them). */
  private positionObstacles(state: RoomStateView, pose: WorldPose | undefined) {
    for (const [id, sprite] of this.obstacleSprites) {
      const obstacle = state.obstacles.get(id)
      const visible = !!obstacle && (!this.sim || this.carWorld.obstacles.has(id))
      sprite.setVisible(visible)
      if (!visible) continue
      if (pose) {
        const f = obstacleFields(obstacle.slot)
        sprite.setPosition(pose[f.x], pose[f.y]).setRotation(pose[f.angle])
      } else {
        sprite.setPosition(this.predict.value(obstacle, 'x'), this.predict.value(obstacle, 'y'))
          .setRotation(this.predict.value(obstacle, 'angle'))
      }
    }
  }

  /** `blinkOff`: our cars are in the off phase of their countdown blink. */
  private positionCars(state: RoomStateView, pose: WorldPose | undefined, blinkOff: boolean) {
    for (const [id, sprite] of this.cars) {
      const car = state.cars.get(id)
      if (!car) continue
      // Eliminated cars have fallen into the void
      const visible = !this.isOut(id, car)
      const trailer: GameObjects.Container | undefined = sprite.getData('trailer')
      sprite.setVisible(visible)
      trailer?.setVisible(visible)
      if (!visible) continue

      let x: number, y: number, angle: number, tx: number, ty: number, ta: number
      if (pose) {
        const f = seatFields(car.seat)
        x = pose[f.x]; y = pose[f.y]; angle = pose[f.angle]
        tx = pose[f.tx]; ty = pose[f.ty]; ta = pose[f.ta]
      } else {
        x = this.predict.value(car, 'x')
        y = this.predict.value(car, 'y')
        angle = this.predict.value(car, 'angle')
        tx = this.predict.value(car, 'tx')
        ty = this.predict.value(car, 'ty')
        ta = this.predict.value(car, 'ta')
      }
      const alpha = blinkOff && this.localIdSet.has(id) ? OWN_BLINK_ALPHA : 1
      sprite.setPosition(x, y).setRotation(angle).setAlpha(alpha)
      trailer?.setPosition(tx, ty).setRotation(ta).setAlpha(alpha)
    }
  }

  /**
   * The same view for every player: north-up, no zoom, centered on the road
   * `CAMERA_AHEAD_OF_FRONT` ahead of the destruction front (at the predicted time the front is
   * drawn at, so it moves smoothly; through corners it follows the road). A new round's road
   * starts it back at the beginning. A car whose center leaves it is eliminated (`camera.ts`).
   */
  private updateCamera(frontS: number) {
    const point = cameraCenter(this.carWorld.road, frontS, this.cameraPoint)
    this.cameras.main.centerOn(point.x, point.y)
  }

  protected onDroppedChanged(dropped: boolean) {
    this.statusText.setText(dropped ? 'Connection lost, reconnecting…' : '')
  }

  protected disposeGame() {
    this.carPick?.destroy()
    this.motionBlur?.destroy()
    this.motionBlur = undefined
    this.sim?.dispose()
    this.sim = undefined
    this.predict?.dispose()
    this.predict = undefined
    this.cpuDrivers?.dispose()
    this.cpuDrivers = undefined
    if (this.carWorld) destroyCarWorld(this.carWorld)
    this.carWorld = undefined
  }
}
