import { Predict, type InputHandle, type SimReconciler } from '@colyseus/sdk'
import { GameObjects, Geom, Input } from 'phaser'
import { stepArena } from '@shared/games/car-arena-race/arena'
import type { ArenaMap } from '@shared/games/car-arena-race/map'
import { arenaMapFor } from '@shared/games/car-arena-race/settings'
import { setBuildingBodies } from '@shared/games/car-arena-race/building'
import type { CarInput } from '@shared/games/cars/controls'
import {
  createCarPhysics, destroyCarPhysics, placeCar, removeCarBody, writeCar, type CarPhysics, type CarSnapshot,
} from '@shared/games/cars/world'
import type { LocalGameInput } from '@shared/local-players'
import { PAD_BACK, PAD_START, slotOfPad } from '@core/local-players'
import { textStyle } from '@core/ui'
import { MiniGameParent } from '../MiniGameScene'
import { CAR_COLORS, createCarShape } from '../cars/carShape'
import { COLOR_DIRT } from '../cars/ground'
import { CarMotionBlur } from '../cars/motionBlur'
import { readLocalInputs } from '../cars/playerInput'
import {
  localPlayerIds, repeatRemoteCarInputs, SEAT_FIELDS, seatFields, setLocalCarInputs, type AppliedCarInput,
} from '../cars/prediction'
import { ArenaGroundView } from './ArenaGroundView'

/** The fields of the server's room state this scene reads. */
interface CarView extends CarSnapshot, AppliedCarInput {
  seat: number
}

interface RoomStateView {
  phase: string
  players: Map<string, { name: string, owner: string, slot: number }>
  cars: Map<string, CarView>
  /** Room settings per mini-game (JSON by id): ours picks the map. */
  gameSettings: Map<string, string>
}

/** What the predictor interpolates and smooths: every car's pose, in a fixed slot per seat. */
type WorldPose = Record<string, number>

/** Teleports beyond this are cut instead of smoothed. */
const SNAP_DISTANCE = 225

/**
 * car-arena-race: every player drives a car (the same cars as car-roquelike, `../cars`) on a
 * fixed screen: endless dirt with the road pieces of the map the room's settings pick (`arena.ts`,
 * `map.ts`). Cars start on a circle around the map's spawn point, each at a random spot, facing a
 * random way (`spawn.ts`). For now they just drive.
 *
 * The server runs the authoritative matter.js world (`CarArenaRaceSim`). Like car-roquelike, this
 * scene runs the same world to predict: our cars apply their inputs immediately, each server update
 * is adopted and the unconfirmed inputs replayed (`predict.sim`), other cars repeat the input the
 * server last applied to them, and every car is drawn from the predicted world. Until our own car
 * exists, cars are drawn interpolated between server updates.
 */
export class CarArenaRaceGame extends MiniGameParent<RoomStateView> {
  private carWorld: CarPhysics
  /** The map played: the room's settings can only change during selection, so it holds for the game. */
  private map: ArenaMap
  private ground: ArenaGroundView
  private predict: Predict
  private sim: SimReconciler<LocalGameInput, WorldPose, CarPhysics> | undefined
  private gameInput: InputHandle<LocalGameInput>
  /** Our connection's players' ids, by controller slot, and as a set. */
  private localIdBySlot = new Map<number, string>()
  private localIdSet = new Set<string>()
  /** Reused input map for stepping: ours from the command, others' last server input (set on adopt). */
  private stepInputs = new Map<string, CarInput>()
  /** Reused pose; a seat's slot keeps its last value while no car is in it. */
  private worldPose: WorldPose = Object.fromEntries(SEAT_FIELDS.flatMap(f => [[f.x, 0], [f.y, 0], [f.angle, 0]]))
  private cars = new Map<string, GameObjects.Container>()
  private motionBlur: CarMotionBlur
  private statusText: GameObjects.Text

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

    // Fixed for the whole game: the origin in the middle of the screen. The map is drawn once the
    // first state is there (`renderState`)
    const { width, height } = this.scale
    const camera = this.cameras.main
    camera.setBackgroundColor(COLOR_DIRT).centerOn(0, 0)
    this.map = undefined
    this.ground = new ArenaGroundView(this, new Geom.Rectangle(-width / 2, -height / 2, width, height))
    this.createHud()

    // Start (or Back) on the pad in a player's controller slot: that player escapes (no keyboard)
    this.input.gamepad?.on('down', (pad: Input.Gamepad.Gamepad, button: Input.Gamepad.Button) => {
      if (button.index !== PAD_START && button.index !== PAD_BACK) return
      const slot = slotOfPad(this.input.gamepad, pad)
      if (slot >= 0 && !this.dropped) this.room.send('escape', { slot })
    })

    // Cars before we predict: interpolated between server updates (angle separately, so it lerps the short way)
    this.predict = Predict.get(this.room)
    this.predict.attachAll('cars', { fields: ['x', 'y'], mode: 'lerp', delay: 100, snap: SNAP_DISTANCE })
    this.predict.attachAll('cars', { fields: ['angle'], mode: 'lerp', delay: 100, angle: true })
    // Same handle for the room's whole life (the SDK caches it); reliable, see CarRoquelikeGame
    this.gameInput = this.room.input<LocalGameInput>({ mode: 'reliable' })
  }

  /** On a fixed camera without zoom the HUD can live in the world, pinned to the screen. */
  private createHud() {
    const { width, height } = this.scale
    this.statusText = this.add.text(width / 2, 40, '', textStyle(32, '#d9776c')).setOrigin(0.5).setScrollFactor(0)
    this.add.text(width / 2, height - 40,
      `Point where to drive: left stick or D-pad (let go to brake)  ·  Start to stop`,
      textStyle(26, '#e8e8e8')).setOrigin(0.5).setScrollFactor(0)
  }

  /** Start predicting (our cars, and the others with them) once the server has given us a car. */
  private startPrediction() {
    this.sim = this.predict.sim<LocalGameInput, WorldPose, CarPhysics>({
      input: this.gameInput,
      world: this.carWorld,
      // Exactly what the server does for one tick
      step: (ctx, physics, command) => {
        setLocalCarInputs(command, this.localIdBySlot, this.stepInputs)
        stepArena(this.map, physics, this.stepInputs, ctx.subSteps, ctx.subDtMs)
      },
      // Server truth for every car, then the predictor replays our unconfirmed inputs on top
      adopt: physics => {
        const state = this.state
        if (!state) return
        this.adoptServerCars(physics, state)
        repeatRemoteCarInputs(state.cars, this.localIdSet, this.stepInputs)
      },
      pose: physics => {
        const cars = this.state?.cars
        for (const [id, body] of physics.cars) {
          const car = cars?.get(id)
          if (!car) continue
          const f = seatFields(car.seat)
          this.worldPose[f.x] = body.position.x
          this.worldPose[f.y] = body.position.y
          this.worldPose[f.angle] = body.angle
        }
        return this.worldPose
      },
      smoothMs: 65,
      snap: SNAP_DISTANCE,
    })
  }

  /** Make the local physics world match the server's cars exactly. */
  private adoptServerCars(physics: CarPhysics, state: RoomStateView) {
    for (const id of [...physics.cars.keys()]) {
      if (!state.cars.has(id)) removeCarBody(physics, id)
    }
    for (const [id, car] of state.cars) {
      const body = physics.cars.get(id)
      if (body) writeCar(body, car)
      else placeCar(physics, id, car)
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

    // Sprites for cars that appeared, gone for cars that left (positions are set every frame)
    for (const [id, car] of state.cars) {
      if (!this.cars.has(id)) this.cars.set(id, createCarShape(this, CAR_COLORS[car.seat % CAR_COLORS.length]))
    }
    for (const [id, sprite] of this.cars) {
      if (!state.cars.has(id)) {
        sprite.destroy()
        this.cars.delete(id)
      }
    }

    if (!this.sim && [...this.localIdSet].some(id => state.cars.has(id))) {
      this.adoptServerCars(this.carWorld, state)
      this.startPrediction()
    }
  }

  update(time: number) {
    if (!this.predict) return

    // Send exactly the input steps that are due this frame (each one is predicted as it's sent).
    // Input off (the controller setup screen is open): drive with no input (brake) instead
    const due = this.predict.tick(time)
    const live = this.input.enabled
    for (let i = 0; i < due && !this.dropped; i++) {
      readLocalInputs(live ? this.input.gamepad : undefined, this.gameInput.data)
      this.gameInput.send()
    }

    const state = this.state
    if (state) this.positionCars(state, this.sim?.pose())
    this.motionBlur.update(this.cars.values(), this.cameras.main)
  }

  /** Every car where our predicted world has it once predicting, else interpolated from the server. */
  private positionCars(state: RoomStateView, pose: WorldPose | undefined) {
    for (const [id, sprite] of this.cars) {
      const car = state.cars.get(id)
      if (!car) continue
      if (pose) {
        const f = seatFields(car.seat)
        sprite.setPosition(pose[f.x], pose[f.y]).setRotation(pose[f.angle])
      } else {
        sprite.setPosition(this.predict.value(car, 'x'), this.predict.value(car, 'y'))
          .setRotation(this.predict.value(car, 'angle'))
      }
    }
  }

  protected onDroppedChanged(dropped: boolean) {
    this.statusText.setText(dropped ? 'Connection lost, reconnecting…' : '')
  }

  protected disposeGame() {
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
