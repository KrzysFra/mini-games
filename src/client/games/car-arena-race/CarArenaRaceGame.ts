import { Predict, type InputHandle, type SimReconciler } from '@colyseus/sdk'
import { Cameras, GameObjects, Geom, Input } from 'phaser'
import { TICK_RATE } from '@shared/constants'
import { CIRCLE_RADIUS } from '@shared/games/car-arena-race/circles'
import type { ArenaMap } from '@shared/games/car-arena-race/map'
import {
  COUNTDOWN_TICKS, LIFE_LOST_BLINK_HZ, LIFE_LOST_BLINK_TICKS, stepArenaRound, WIN_FADE_TICKS, WIN_TEXT_TICKS,
} from '@shared/games/car-arena-race/round'
import { arenaMapFor } from '@shared/games/car-arena-race/settings'
import { setBuildingBodies } from '@shared/games/car-arena-race/building'
import type { CarInput } from '@shared/games/cars/controls'
import {
  createCarPhysics, destroyCarPhysics, removeCarBody, writeCarState, type CarPhysics, type CarState,
} from '@shared/games/cars/world'
import { carModel, frontDesign } from '@shared/games/cars/designs'
import type { LocalGameInput } from '@shared/local-players'
import { PAD_BACK, slotOfPad } from '@core/local-players'
import { textStyle } from '@core/ui'
import { MiniGameParent } from '../MiniGameParent'
import { carPaint, createCarShape, createTrailerShape, type PlayerPaintView } from '../cars/carShape'
import { COLOR_DIRT } from '../cars/ground'
import { CarMotionBlur } from '../cars/motionBlur'
import { readLocalInputs } from '../cars/playerInput'
import {
  localPlayerIds, repeatRemoteCarInputs, SEAT_FIELDS, seatFields, setLocalCarInputs, type AppliedCarInput,
} from '../cars/prediction'
import { ArenaGroundView } from './ArenaGroundView'
import { CarPickOverlay } from '../cars/CarPickOverlay'

/** The fields of the server's room state this scene reads. */
interface CarView extends CarState, AppliedCarInput {
  seat: number
  eliminated: boolean
  lives: number
  danger: boolean
  picked: boolean
}

interface RoomStateView {
  phase: string
  players: Map<string, { name: string, owner: string, slot: number } & PlayerPaintView>
  cars: Map<string, CarView>
  /** Room settings per mini-game (JSON by id): ours picks the map. */
  gameSettings: Map<string, string>
  carRound: number
  carRoundTick: number
  carPicking: boolean
  carWinner: string
  carWinnerName: string
  carWinTick: number
  greenShown: boolean
  greenX: number
  greenY: number
  orangeShown: boolean
  orangeX: number
  orangeY: number
}

/** What the prediction steps: our copy of the physics world and the round's tick (the countdown). */
interface PredictedWorld {
  physics: CarPhysics
  roundTick: number
  /** The car pick is on (the server's `carPicking`): nothing moves. */
  picking: boolean
}

/** What the predictor interpolates and smooths: every car's pose, in a fixed slot per seat, and the round tick. */
type WorldPose = Record<string, number>

/** A player's car on screen: the car (and its trailer, drawn over it), and the pulsing "!" above it while in danger. */
interface CarSprite {
  /** The model it was made from (`Car.model`): a car pick re-makes it. */
  model: string
  car: GameObjects.Container
  trailer: GameObjects.Container | undefined
  danger: GameObjects.Text
  /** The lives it had last state (a drop starts the blink). */
  lives: number
  eliminated: boolean
  /** Blinking until this time (ms), at `blinkHz`. */
  blinkUntil: number
  blinkHz: number
}

/** Teleports beyond this (a new round) are cut instead of smoothed. */
const SNAP_DISTANCE = 225
/** The world fades in from black this long (ms) at the start of every round. */
const FADE_IN_MS = 1200
/** After a win, the world fades to black this long: a little under the server's `WIN_FADE_TICKS`. */
const WIN_FADE_OUT_MS = WIN_FADE_TICKS / TICK_RATE * 1000 * 0.9
/** A blinking car's alpha in its off phase. */
const BLINK_ALPHA = 0.1
/** During the countdown our own cars blink at this rate (Hz), so each player spots theirs. */
const COUNTDOWN_BLINK_HZ = 3
const COLOR_GREEN = 0x3ddc6a
const COLOR_ORANGE = 0xff9f1c
/** The danger "!": this far above the car's center, pulsing at this rate (Hz). */
const DANGER_OFFSET = 30
const DANGER_PULSE_HZ = 3
const EXPLOSION_MS = 700

/**
 * car-arena-race: every player drives a car (the same cars as car-roquelike, `../cars`) on a
 * fixed screen: endless dirt with the road pieces of the map the room's settings pick (`arena.ts`,
 * `map.ts`). Each round the world fades in from black during a countdown (cars stand still, no
 * input), then the circles' rules (`circles.ts`) run: reach the green circle first; whoever hasn't
 * reached the orange one yet is in danger (a pulsing red "!" above the car) and may lose a life.
 * Lives aren't shown: a lost one makes the car blink for a second (5 Hz, then 10 Hz), the last one
 * makes it explode. The last car left wins ("<name> has won!!", fade to black, next round).
 *
 * The server runs the authoritative matter.js world (`CarArenaRaceSim`). Like car-roquelike, this
 * scene runs the same world to predict: our cars apply their inputs immediately, each server update
 * is adopted and the unconfirmed inputs replayed (`predict.sim`), other cars repeat the input the
 * server last applied to them, and every car is drawn from the predicted world. Until our own car
 * exists, cars are drawn interpolated between server updates. World and HUD are on separate cameras
 * (the fades are the world's).
 */
export class CarArenaRaceGame extends MiniGameParent<RoomStateView> {
  private carWorld: CarPhysics
  /** The map played: the room's settings can only change during selection, so it holds for the game. */
  private map: ArenaMap
  private ground: ArenaGroundView
  private predict: Predict
  private sim: SimReconciler<LocalGameInput, WorldPose, PredictedWorld> | undefined
  private gameInput: InputHandle<LocalGameInput>
  /** Our connection's players' ids, by controller slot, and as a set. */
  private localIdBySlot = new Map<number, string>()
  private localIdSet = new Set<string>()
  /** Reused input map for stepping: ours from the command, others' last server input (set on adopt). */
  private stepInputs = new Map<string, CarInput>()
  /** Reused pose; a seat's slot keeps its last value while no car is in it. */
  private worldPose: WorldPose = {
    roundTick: 0,
    ...Object.fromEntries(SEAT_FIELDS.flatMap(f => [f.x, f.y, f.angle, f.tx, f.ty, f.ta].map(field => [field, 0]))),
  }
  private cars = new Map<string, CarSprite>()
  private motionBlur: CarMotionBlur
  private worldLayer: GameObjects.Layer
  private uiLayer: GameObjects.Layer
  private uiCamera: Cameras.Scene2D.Camera
  private circles: GameObjects.Graphics
  private statusText: GameObjects.Text
  private countdownText: GameObjects.Text
  private eliminatedText: GameObjects.Text
  private winText: GameObjects.Text
  /** The round drawn last (undefined before the first state): a new one fades in. */
  private lastRound: number | undefined
  /** The world is fading (or faded) to black after a win. */
  private winFadingOut = false
  /** The car pick at the game's start (each local player's panel). */
  private carPick: CarPickOverlay

  constructor() {
    super('CarArenaRaceGame')
  }

  protected createGame() {
    this.cars = new Map()
    this.motionBlur = new CarMotionBlur(this)
    this.sim = undefined
    this.localIdBySlot = new Map()
    this.localIdSet = new Set()
    this.stepInputs = new Map()
    this.carWorld = createCarPhysics()
    this.lastRound = undefined
    this.winFadingOut = false

    // Fixed for the whole game: the origin in the middle of the screen. The map is drawn once the
    // first state is there (`renderState`)
    const { width, height } = this.scale
    this.worldLayer = this.add.layer()
    this.uiLayer = this.add.layer()
    this.map = undefined
    this.ground = new ArenaGroundView(this, new Geom.Rectangle(-width / 2, -height / 2, width, height))
    // (The ground view adds its objects to the scene: move them into the world)
    this.worldLayer.add(this.children.list.filter(child => child !== this.worldLayer && child !== this.uiLayer))
    this.circles = this.add.graphics()
    this.worldLayer.add(this.circles)
    this.createHud()

    const camera = this.cameras.main
    camera.setBackgroundColor(COLOR_DIRT).centerOn(0, 0).ignore(this.uiLayer)
    camera.fadeIn(FADE_IN_MS, 0, 0, 0)
    this.uiCamera = this.cameras.add(0, 0, width, height).ignore(this.worldLayer)

    // Back on the pad in a player's controller slot: that player escapes (no keyboard; Start = the in-game menu)
    this.input.gamepad?.on('down', (pad: Input.Gamepad.Gamepad, button: Input.Gamepad.Button) => {
      if (button.index !== PAD_BACK || pad === this.menuPad) return
      const slot = slotOfPad(this.input.gamepad, pad)
      if (slot >= 0 && !this.dropped) this.room.send('escape', { slot })
    })

    // Cars before we predict: interpolated between server updates (angle separately, so it lerps the short way)
    this.predict = Predict.get(this.room)
    this.predict.attachAll('cars', { fields: ['x', 'y', 'tx', 'ty'], mode: 'lerp', delay: 100, snap: SNAP_DISTANCE })
    this.predict.attachAll('cars', { fields: ['angle', 'ta'], mode: 'lerp', delay: 100, angle: true })
    // Same handle for the room's whole life (the SDK caches it); reliable, see CarRoquelikeGame
    this.gameInput = this.room.input<LocalGameInput>({ mode: 'reliable' })
  }

  private createHud() {
    const { width, height } = this.scale
    this.statusText = this.add.text(width / 2, 40, '', textStyle(32, '#d9776c')).setOrigin(0.5)
    const help = this.add.text(width / 2, height - 40,
      `Point where to drive: left stick or D-pad (let go to brake)  ·  Start to stop`,
      textStyle(26, '#e8e8e8')).setOrigin(0.5)
    this.countdownText = this.add.text(width / 2, height / 2 - 160, '',
      { ...textStyle(160, '#ffffff'), stroke: '#000000', strokeThickness: 12 }).setOrigin(0.5)
    this.eliminatedText = this.add.text(width / 2, 110, '',
      { ...textStyle(40, '#d9776c'), stroke: '#000000', strokeThickness: 6 }).setOrigin(0.5)
    this.winText = this.add.text(width / 2, height / 2 - 160, '',
      { ...textStyle(110, '#e0c068'), stroke: '#000000', strokeThickness: 12 }).setOrigin(0.5)
    this.uiLayer.add([this.statusText, help, this.countdownText, this.eliminatedText, this.winText])
    this.carPick = new CarPickOverlay(this, this.uiLayer, (slot, car, done) => {
      if (this.dropped) return false
      this.room.send('pickCar', { slot, car, done })
      return true
    })
  }

  /** Start predicting (our cars, and the others with them) once the server has given us a car. */
  private startPrediction() {
    this.sim = this.predict.sim<LocalGameInput, WorldPose, PredictedWorld>({
      input: this.gameInput,
      world: { physics: this.carWorld, roundTick: this.state?.carRoundTick ?? 0, picking: !!this.state?.carPicking },
      // Exactly what the server does for one tick (no driving during the countdown; nothing during the car pick)
      step: (ctx, world, command) => {
        if (world.picking) return
        setLocalCarInputs(command, this.localIdBySlot, this.stepInputs)
        stepArenaRound(this.map, world.physics, this.stepInputs, world.roundTick, ctx.subSteps, ctx.subDtMs)
        world.roundTick++
      },
      // Server truth for every car and the round tick, then the predictor replays our unconfirmed inputs on top
      adopt: world => {
        const state = this.state
        if (!state) return
        this.adoptServerCars(world.physics, state)
        repeatRemoteCarInputs(state.cars, this.localIdSet, this.stepInputs)
        world.roundTick = state.carRoundTick
        world.picking = state.carPicking
      },
      pose: world => {
        const cars = this.state?.cars
        for (const [id, body] of world.physics.cars) {
          const car = cars?.get(id)
          if (!car) continue
          const f = seatFields(car.seat)
          this.worldPose[f.x] = body.position.x
          this.worldPose[f.y] = body.position.y
          this.worldPose[f.angle] = body.angle
          const trailer = world.physics.trailers.get(id)?.body
          if (trailer) {
            this.worldPose[f.tx] = trailer.position.x
            this.worldPose[f.ty] = trailer.position.y
            this.worldPose[f.ta] = trailer.angle
          }
        }
        this.worldPose.roundTick = world.roundTick
        return this.worldPose
      },
      smoothMs: 65,
      snap: SNAP_DISTANCE,
    })
  }

  /** Make the local physics world match the server's cars exactly, trailers included (exploded cars are gone). */
  private adoptServerCars(physics: CarPhysics, state: RoomStateView) {
    for (const id of [...physics.cars.keys()]) {
      if (!state.cars.get(id) || state.cars.get(id).eliminated) removeCarBody(physics, id)
    }
    for (const [id, car] of state.cars) {
      if (car.eliminated) continue
      writeCarState(physics, id, car, carModel(car.model))
    }
  }

  protected renderState(state: RoomStateView) {
    if (!this.map) {
      this.map = arenaMapFor(state.gameSettings.get('car-arena-race'))
      this.ground.draw(this.map.pieces, this.map.buildings)
      // The server's static buildings, so prediction bumps into them too
      setBuildingBodies(this.carWorld, this.map.buildings ?? [])
    }
    this.localIdBySlot = localPlayerIds(state.players, this.room.sessionId)
    this.localIdSet = new Set(this.localIdBySlot.values())

    // Sprites for cars that appeared, gone for cars that left (positions are set every frame), made again for a picked car
    for (const [id, sprite] of this.cars) {
      if (state.cars.get(id)?.model !== sprite.model) {
        sprite.car.destroy()
        sprite.trailer?.destroy()
        sprite.danger.destroy()
        this.cars.delete(id)
      }
    }
    for (const [id, car] of state.cars) {
      if (!this.cars.has(id)) this.cars.set(id, this.createCarSprite(car, state.players.get(id)))
    }

    if (!this.sim && [...this.localIdSet].some(id => state.cars.has(id))) {
      this.adoptServerCars(this.carWorld, state)
      this.startPrediction()
    }
  }

  /** A car made from its model, painted in its player's colors (CPU cars: their seat's color); a trailer over it. */
  private createCarSprite(car: CarView, player: PlayerPaintView | undefined): CarSprite {
    const paint = carPaint(player, car.seat)
    const model = carModel(car.model)
    const shape = createCarShape(this, paint, frontDesign(model))
    const trailer = createTrailerShape(this, paint, model)
    const danger = this.add.text(0, 0, '!', {
      ...textStyle(44, '#ff2020'), fontStyle: 'bold', stroke: '#000000', strokeThickness: 7,
    }).setOrigin(0.5).setVisible(false)
    this.worldLayer.add(trailer ? [shape, trailer, danger] : [shape, danger])
    return { model: car.model, car: shape, trailer, danger, lives: car.lives, eliminated: car.eliminated, blinkUntil: 0, blinkHz: 0 }
  }

  update(time: number) {
    if (!this.predict) return

    // Send exactly the input steps that are due this frame (each one is predicted as it's sent).
    // Input off (the controller setup screen is open): drive with no input (brake) instead
    const due = this.predict.tick(time)
    const live = this.input.enabled
    for (let i = 0; i < due && !this.dropped; i++) {
      readLocalInputs(live ? this.input.gamepad : undefined, this.gameInput.data, this.menuPad)
      this.gameInput.send()
    }

    const state = this.state
    const pose = this.sim?.pose()
    const roundTick = pose ? pose.roundTick : (state?.carRoundTick ?? 0)
    if (state) {
      // A new round: fade in again
      if (this.lastRound !== undefined && state.carRound !== this.lastRound) {
        this.cameras.main.fadeIn(FADE_IN_MS, 0, 0, 0)
        this.winFadingOut = false
      }
      this.lastRound = state.carRound
      this.updateWinFade(state)
      this.drawCircles(state, time)
      this.positionCars(state, pose, time, roundTick < COUNTDOWN_TICKS)
    }
    this.motionBlur.update([...this.cars.values()].flatMap(sprite => sprite.trailer ? [sprite.car, sprite.trailer] : [sprite.car]), this.cameras.main)
    this.carPick.update(state, this.localIdBySlot, this.input.gamepad, this.menuPad, live)
    this.updateRoundHud(roundTick)
  }

  /** The green circle (reach it first) and the orange one (reach it or lose a life), gently pulsing. */
  private drawCircles(state: RoomStateView, time: number) {
    const g = this.circles.clear()
    const pulse = 0.3 + 0.1 * Math.sin(time / 1000 * 2 * Math.PI)
    if (state.orangeShown) {
      g.fillStyle(COLOR_ORANGE, pulse).fillCircle(state.orangeX, state.orangeY, CIRCLE_RADIUS)
      g.lineStyle(6, COLOR_ORANGE, 1).strokeCircle(state.orangeX, state.orangeY, CIRCLE_RADIUS)
    }
    if (state.greenShown) {
      g.fillStyle(COLOR_GREEN, pulse).fillCircle(state.greenX, state.greenY, CIRCLE_RADIUS)
      g.lineStyle(6, COLOR_GREEN, 1).strokeCircle(state.greenX, state.greenY, CIRCLE_RADIUS)
    }
  }

  /**
   * Every car where our predicted world has it once predicting, else interpolated from the server;
   * blinking after a lost life, exploding on the last one, with the "!" above it while in danger.
   * During the countdown our local players' cars blink.
   */
  private positionCars(state: RoomStateView, pose: WorldPose | undefined, time: number, countdown: boolean) {
    for (const [id, sprite] of this.cars) {
      const car = state.cars.get(id)
      if (!car) continue

      let x: number, y: number, angle: number, tx: number, ty: number, ta: number
      if (pose && this.carWorld.cars.has(id)) {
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

      // A lost life (not a new round's lives coming back): blink, faster the fewer are left
      if (car.lives < sprite.lives && car.lives > 0) {
        sprite.blinkUntil = time + LIFE_LOST_BLINK_TICKS / TICK_RATE * 1000
        sprite.blinkHz = LIFE_LOST_BLINK_HZ[car.lives] ?? 10
      }
      if (car.lives > sprite.lives) sprite.blinkUntil = 0
      sprite.lives = car.lives
      if (car.eliminated && !sprite.eliminated) this.explode(sprite.car.x, sprite.car.y, sprite.car.getData('color'))
      sprite.eliminated = car.eliminated

      const visible = !car.eliminated
      sprite.car.setVisible(visible)
      sprite.trailer?.setVisible(visible)
      sprite.danger.setVisible(visible && car.danger)
      if (!visible) continue

      const blinkHz = time < sprite.blinkUntil ? sprite.blinkHz
        : countdown && this.localIdSet.has(id) ? COUNTDOWN_BLINK_HZ : 0
      const blinkOff = blinkHz > 0 && Math.floor(time / 1000 * blinkHz * 2) % 2 === 1
      sprite.car.setPosition(x, y).setRotation(angle).setAlpha(blinkOff ? BLINK_ALPHA : 1)
      sprite.trailer?.setPosition(tx, ty).setRotation(ta).setAlpha(blinkOff ? BLINK_ALPHA : 1)
      if (car.danger) {
        const beat = (Math.sin(time / 1000 * DANGER_PULSE_HZ * 2 * Math.PI) + 1) / 2
        sprite.danger.setPosition(x, y - DANGER_OFFSET).setScale(0.85 + 0.35 * beat).setAlpha(0.6 + 0.4 * beat)
      }
    }
  }

  /** A car's last life: a flash, a fireball and its pieces flying off. */
  private explode(x: number, y: number, color: number) {
    const flash = this.add.circle(x, y, 40, 0xfff3b0).setScale(0.2)
    const fire = this.add.circle(x, y, 30, 0xff6a1c).setScale(0.3)
    this.worldLayer.add([fire, flash])
    this.tweens.add({ targets: flash, scale: 2.2, alpha: 0, duration: EXPLOSION_MS * 0.5, ease: 'Cubic.easeOut', onComplete: () => flash.destroy() })
    this.tweens.add({ targets: fire, scale: 1.8, alpha: 0, duration: EXPLOSION_MS, ease: 'Cubic.easeOut', onComplete: () => fire.destroy() })
    const pieces = 14
    for (let i = 0; i < pieces; i++) {
      const direction = (i / pieces + Math.random() * 0.05) * 2 * Math.PI
      const distance = 50 + Math.random() * 70
      const piece = this.add.rectangle(x, y, 4 + Math.random() * 5, 3 + Math.random() * 3, i % 3 === 0 ? 0x222222 : color)
      this.worldLayer.add(piece)
      this.tweens.add({
        targets: piece,
        x: x + Math.cos(direction) * distance,
        y: y + Math.sin(direction) * distance,
        rotation: (Math.random() * 2 - 1) * 4 * Math.PI,
        alpha: 0,
        duration: EXPLOSION_MS * (0.8 + Math.random() * 0.6),
        ease: 'Cubic.easeOut',
        onComplete: () => piece.destroy(),
      })
    }
  }

  /**
   * A round with a winner: once its text has shown `WIN_TEXT_TICKS` (server time, so everyone
   * fades together), the world fades to black until the server starts the next round.
   */
  private updateWinFade(state: RoomStateView) {
    const fading = state.carWinner !== '' && state.carRoundTick >= state.carWinTick + WIN_TEXT_TICKS
    if (fading && !this.winFadingOut) this.cameras.main.fadeOut(WIN_FADE_OUT_MS, 0, 0, 0)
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

  /** Which of our local players have exploded ("" = none). */
  private eliminatedMessage(state: RoomStateView): string {
    const ids = [...this.localIdSet]
    const out = ids.filter(id => state.cars.get(id)?.eliminated)
    if (out.length === 0) return ''
    if (out.length === ids.length) return 'Exploded! Spectating until the round is over'
    return `Exploded: ${out.map(id => state.players.get(id)?.name ?? '?').join(', ')}`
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
    if (this.carWorld) destroyCarPhysics(this.carWorld)
    this.carWorld = undefined
  }
}
