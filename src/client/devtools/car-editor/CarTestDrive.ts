import { Geom, Scene, type GameObjects, type Input } from 'phaser'
import { stepArena } from '@shared/games/car-arena-race/arena'
import { setBuildingBodies } from '@shared/games/car-arena-race/building'
import type { ArenaMap } from '@shared/games/car-arena-race/map'
import { carSpec, type CarDesign } from '@shared/games/cars/car-design'
import { PHYSICS_STEP_MS } from '@shared/games/cars/constants'
import { toCarInput, type CarInput } from '@shared/games/cars/controls'
import { createCarPhysics, destroyCarPhysics, placeCar, readCar, type CarPhysics, type CarSnapshot } from '@shared/games/cars/world'
import type { GameInputLike } from '@shared/local-players'
import type { PlayerColors } from '@shared/player-colors'
import { FONT_FAMILY } from '@core/ui'
import { padOfSlot, PAD_START, slotOfPad } from '@core/local-players'
import { ArenaGroundView } from '../../games/car-arena-race/ArenaGroundView'
import { createCarShape } from '../../games/cars/carShape'
import { COLOR_DIRT } from '../../games/cars/ground'
import { CarMotionBlur } from '../../games/cars/motionBlur'
import { readDriveInput } from '../../games/cars/playerInput'

export const TEST_DRIVE_SCENE = 'CarTestDrive'
const TEST_CAR = 'test'
/** At most this many physics steps per frame (after a stall the car skips ahead instead of catching up). */
const MAX_STEPS_PER_FRAME = 8

/**
 * The car editor's test drive (runs all the time under `CarEditor`, whose design view is an inset
 * over its top left corner): the car being designed on a car-arena-race map, on the game's fixed
 * view, driven by Gamepad 1 (the pad in controller slot 0) exactly as in the game (`stepArena`);
 * Start puts it back on the spawn. A design change (`setCar`) rebuilds the car where it is, keeping
 * its speed.
 */
export class CarTestDrive extends Scene {
  private map: ArenaMap
  private design: CarDesign
  private colors: PlayerColors
  private ground: ArenaGroundView
  private world: CarPhysics
  private inputs = new Map<string, CarInput>()
  private sprite: GameObjects.Container
  private motionBlur: CarMotionBlur
  private hud: GameObjects.Text
  private lag = 0
  private readonly padInput: GameInputLike = { x: 0, y: 0, buttons: 0 }

  constructor() {
    super(TEST_DRIVE_SCENE)
  }

  init(data: { map: ArenaMap, design: CarDesign, colors: PlayerColors }) {
    this.map = data.map
    this.design = data.design
    this.colors = data.colors
  }

  create() {
    const { width, height } = this.scale
    this.cameras.main.setBackgroundColor(COLOR_DIRT).centerOn(0, 0)
    this.ground = new ArenaGroundView(this, new Geom.Rectangle(-width / 2, -height / 2, width, height))
    this.world = createCarPhysics()
    this.motionBlur = new CarMotionBlur(this)
    this.hud = this.add.text(-width / 2 + 24, height / 2 - 24, '', {
      fontFamily: FONT_FAMILY, fontSize: '24px', color: '#ffffff', stroke: '#000000', strokeThickness: 4,
    }).setOrigin(0, 1).setDepth(10)
    this.setMap(this.map)
    this.input.gamepad?.on('down', (pad: Input.Gamepad.Gamepad, button: Input.Gamepad.Button) => {
      if (button.index === PAD_START && slotOfPad(this.input.gamepad, pad) === 0) this.resetCar()
    })
    const cleanUp = () => {
      this.motionBlur?.destroy()
      this.motionBlur = undefined
      if (this.world) destroyCarPhysics(this.world)
      this.world = undefined
    }
    this.events.once('shutdown', cleanUp)
    this.events.once('destroy', cleanUp)
  }

  /** Drive on this map (the car back on its spawn). */
  setMap(map: ArenaMap) {
    this.map = map
    this.ground.draw(map.pieces, map.buildings)
    setBuildingBodies(this.world, map.buildings)
    this.resetCar()
  }

  /** The car (or its preview colors) changed: rebuild it where it is, at its speed. */
  setCar(design: CarDesign, colors: PlayerColors) {
    const changed = design !== this.design
    this.design = design
    this.colors = colors
    const body = this.world?.cars.get(TEST_CAR)
    if (changed && body) this.placeCar(readCar(body))
    else this.createSprite()
  }

  /** The car at rest on the spawn, facing north. */
  resetCar() {
    this.placeCar({ x: this.map.spawn.x, y: this.map.spawn.y, angle: -Math.PI / 2, vx: 0, vy: 0, av: 0 })
  }

  private placeCar(snapshot: CarSnapshot) {
    if (!this.world) return
    placeCar(this.world, TEST_CAR, snapshot, this.design)
    this.createSprite()
  }

  private createSprite() {
    this.sprite?.destroy()
    this.sprite = createCarShape(this, this.colors, this.design)
    this.syncSprite()
  }

  private syncSprite() {
    const body = this.world?.cars.get(TEST_CAR)
    if (body && this.sprite) this.sprite.setPosition(body.position.x, body.position.y).setRotation(body.angle)
  }

  update(_time: number, delta: number) {
    if (!this.world) return
    this.lag = Math.min(this.lag + delta, MAX_STEPS_PER_FRAME * PHYSICS_STEP_MS)
    while (this.lag >= PHYSICS_STEP_MS) {
      this.lag -= PHYSICS_STEP_MS
      // Gamepad 1's D-pad and left stick, read every step (no pad: it brakes)
      readDriveInput(padOfSlot(this.input.gamepad, 0), this.padInput)
      this.inputs.set(TEST_CAR, toCarInput(this.padInput, this.inputs.get(TEST_CAR)))
      stepArena(this.map, this.world, this.inputs, 1, PHYSICS_STEP_MS)
    }
    this.syncSprite()
    this.motionBlur.update([this.sprite], this.cameras.main)

    const body = this.world.cars.get(TEST_CAR)
    const forward = body.velocity.x * Math.cos(body.angle) + body.velocity.y * Math.sin(body.angle)
    const perSecond = 1000 / PHYSICS_STEP_MS
    const top = carSpec(this.design).topSpeed
    const pad = padOfSlot(this.input.gamepad, 0) ? '' : '   (no Gamepad 1: press A on a pad)'
    this.hud.setText(`${Math.round(forward * perSecond)} px/s   ${Math.round(forward / top * 100)}% of top speed${pad}`)
  }
}
