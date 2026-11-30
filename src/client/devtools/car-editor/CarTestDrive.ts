import { Geom, Scene, type GameObjects, type Input } from 'phaser'
import { stepArena } from '@shared/games/car-arena-race/arena'
import { setBuildingBodies } from '@shared/games/car-arena-race/building'
import type { ArenaMap } from '@shared/games/car-arena-race/map'
import { carSpec } from '@shared/games/cars/car-design'
import { frontDesign, type CarModel } from '@shared/games/cars/designs'
import { PHYSICS_STEP_MS } from '@shared/games/cars/constants'
import { toCarInput, type CarInput } from '@shared/games/cars/controls'
import {
  createCarPhysics, destroyCarPhysics, placeCar, readCar, trailerSwing, type CarPhysics, type CarSnapshot,
} from '@shared/games/cars/world'
import type { GameInputLike } from '@shared/local-players'
import type { PlayerColors } from '@shared/player-colors'
import { FONT_FAMILY } from '@core/ui'
import { padOfSlot, PAD_START, slotOfPad } from '@core/local-players'
import { ArenaGroundView } from '../../games/car-arena-race/ArenaGroundView'
import { createCarShape, createTrailerShape } from '../../games/cars/carShape'
import { COLOR_DIRT } from '../../games/cars/ground'
import { CarMotionBlur } from '../../games/cars/motionBlur'
import { readDriveInput } from '../../games/cars/playerInput'
import { TestCars } from './TestCars'
import type { TestCarRoute } from './testCarRoutes'

export const TEST_DRIVE_SCENE = 'CarTestDrive'
const TEST_CAR = 'test'
/** At most this many physics steps per frame (after a stall the car skips ahead instead of catching up). */
const MAX_STEPS_PER_FRAME = 8

/**
 * The car editor's test drive (runs all the time under `CarEditor`, whose design view is an inset
 * over its top left corner): the car being designed on a car-arena-race map, on the game's fixed
 * view, driven by Gamepad 1 (the pad in controller slot 0) exactly as in the game (`stepArena`);
 * Start puts it back on the spawn. A design change (`setCar`) rebuilds the car where it is, keeping
 * its speed. Beside it, the waypoint test cars (`TestCars`), whose routes the mouse edits on the arena
 * in the editor's Test cars mode (except where `pointerBlocked`: the design view's inset).
 */
export class CarTestDrive extends Scene {
  private map: ArenaMap
  private mapName: string
  /** What's driven: the design being edited, or the combination. */
  private design: CarModel
  private colors: PlayerColors
  private ground: ArenaGroundView
  private world: CarPhysics
  private inputs = new Map<string, CarInput>()
  private sprite: GameObjects.Container
  /** The trailer's sprite, if it's a combination (drawn over the car's). */
  private trailerSprite: GameObjects.Container | undefined
  private motionBlur: CarMotionBlur
  private hud: GameObjects.Text
  private lag = 0
  private readonly padInput: GameInputLike = { x: 0, y: 0, buttons: 0 }
  testCars: TestCars
  /** Pointers the arena leaves alone (set by `CarEditor`: over its inset, or while it drags). */
  pointerBlocked: (pointer: Input.Pointer) => boolean = () => false
  /** The test cars changed (selection, routes, play state): for the panel. */
  onTestCarsChange: () => void = () => {}

  constructor() {
    super(TEST_DRIVE_SCENE)
  }

  init(data: { map: ArenaMap, mapName: string, design: CarModel, colors: PlayerColors }) {
    this.map = data.map
    this.mapName = data.mapName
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
    this.testCars = new TestCars(this, this.world, this.design, () => this.onTestCarsChange())
    this.setMap(this.map, this.mapName)
    this.input.on('pointerdown', (pointer: Input.Pointer) => this.onPointerDown(pointer))
    this.input.on('pointermove', (pointer: Input.Pointer) => this.onPointerMove(pointer))
    this.input.on('pointerup', () => this.testCars?.pointerUp())
    this.input.gamepad?.on('down', (pad: Input.Gamepad.Gamepad, button: Input.Gamepad.Button) => {
      if (button.index === PAD_START && slotOfPad(this.input.gamepad, pad) === 0) this.resetCar()
    })
    const cleanUp = () => {
      this.testCars?.destroy()
      this.testCars = undefined
      this.motionBlur?.destroy()
      this.motionBlur = undefined
      if (this.world) destroyCarPhysics(this.world)
      this.world = undefined
    }
    this.events.once('shutdown', cleanUp)
    this.events.once('destroy', cleanUp)
  }

  /** Drive on this map (the car back on its spawn; these test cars, else the map's last ones, on their starts). */
  setMap(map: ArenaMap, name: string, testCars?: TestCarRoute[]) {
    this.map = map
    this.mapName = name
    this.ground.draw(map.pieces, map.buildings)
    setBuildingBodies(this.world, map.buildings)
    this.resetCar()
    this.testCars?.setMap(map, name, testCars)
  }

  /** The car (or its preview colors) changed: rebuild it where it is, at its speed. */
  setCar(design: CarModel, colors: PlayerColors) {
    const changed = design !== this.design
    this.design = design
    this.colors = colors
    if (changed) this.testCars?.setEditedDesign(design)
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
    this.trailerSprite?.destroy()
    // The trailer after the car: drawn over it
    this.sprite = createCarShape(this, this.colors, frontDesign(this.design))
    this.trailerSprite = createTrailerShape(this, this.colors, this.design)
    this.syncSprite()
  }

  private syncSprite() {
    const body = this.world?.cars.get(TEST_CAR)
    if (body && this.sprite) this.sprite.setPosition(body.position.x, body.position.y).setRotation(body.angle)
    const trailer = this.world?.trailers.get(TEST_CAR)?.body
    if (trailer && this.trailerSprite) this.trailerSprite.setPosition(trailer.position.x, trailer.position.y).setRotation(trailer.angle)
  }

  private worldPoint(pointer: Input.Pointer) {
    const point = this.cameras.main.getWorldPoint(pointer.x, pointer.y)
    return { x: point.x, y: point.y }
  }

  private onPointerDown(pointer: Input.Pointer) {
    if (!this.testCars || pointer.button !== 0 || this.pointerBlocked(pointer)) return
    const event = pointer.event as MouseEvent
    this.testCars.pointerDown(this.worldPoint(pointer), event.ctrlKey || event.metaKey, event.altKey)
    this.updateCursor(pointer)
  }

  private onPointerMove(pointer: Input.Pointer) {
    if (!this.testCars) return
    if (this.testCars.pointerMove(this.worldPoint(pointer))) return
    if (!this.pointerBlocked(pointer)) this.updateCursor(pointer)
  }

  private updateCursor(pointer: Input.Pointer) {
    const hover = this.testCars.dragging ? 'grabbing' : this.testCars.hover(this.worldPoint(pointer))
    this.game.canvas.style.cursor = hover === 'add' ? 'crosshair' : hover === 'grab' ? 'pointer' : hover ?? ''
  }

  update(_time: number, delta: number) {
    if (!this.world) return
    this.lag = Math.min(this.lag + delta, MAX_STEPS_PER_FRAME * PHYSICS_STEP_MS)
    while (this.lag >= PHYSICS_STEP_MS) {
      this.lag -= PHYSICS_STEP_MS
      // Gamepad 1's D-pad and left stick, read every step (no pad: it brakes)
      readDriveInput(padOfSlot(this.input.gamepad, 0), this.padInput)
      this.inputs.set(TEST_CAR, toCarInput(this.padInput, this.inputs.get(TEST_CAR)))
      this.testCars.step(this.inputs)
      stepArena(this.map, this.world, this.inputs, 1, PHYSICS_STEP_MS)
    }
    this.syncSprite()
    this.testCars.sync()
    const own = this.trailerSprite ? [this.sprite, this.trailerSprite] : [this.sprite]
    this.motionBlur.update([...own, ...this.testCars.sprites], this.cameras.main)

    const body = this.world.cars.get(TEST_CAR)
    const forward = body.velocity.x * Math.cos(body.angle) + body.velocity.y * Math.sin(body.angle)
    const perSecond = 1000 / PHYSICS_STEP_MS
    const top = carSpec(frontDesign(this.design)).topSpeed
    const trailer = this.world.trailers.get(TEST_CAR)
    const swing = trailer ? `   trailer ${Math.round(trailerSwing(body, trailer) * 180 / Math.PI)}°` : ''
    const pad = padOfSlot(this.input.gamepad, 0) ? '' : '   (no Gamepad 1: press A on a pad)'
    this.hud.setText(`${Math.round(forward * perSecond)} px/s   ${Math.round(forward / top * 100)}% of top speed${swing}${pad}`)
  }
}
