import type { GameObjects, Scene } from 'phaser'
import { CpuDriver, NavGrid, WAYPOINT_REACH } from '@shared/games/car-arena-race/CpuDriver'
import type { ArenaMap } from '@shared/games/car-arena-race/map'
import { NEUTRAL_INPUT, type CarInput } from '@shared/games/cars/controls'
import { CAR_MODELS, frontDesign, type CarModel } from '@shared/games/cars/designs'
import { MAX_TEST_CARS, sanitizeTestCars, testCarColors } from '@shared/games/cars/test-car-setup'
import { placeCar, readCar, removeCarBody, type CarPhysics } from '@shared/games/cars/world'
import type { PlayerColors } from '@shared/player-colors'
import { FONT_FAMILY } from '@core/ui'
import { createCarShape, createTrailerShape } from '../../games/cars/carShape'
import {
  insertWaypoint, moveRoutePoint, nextTarget, removeWaypoint, routeHitAt, routeLegs, routePoints, startHeading,
  type Point, type TestCarRoute,
} from './testCarRoutes'

/** Car ids in the physics world: `wp:<serial>`. */
const ID_PREFIX = 'wp:'
/** The test cars on each map, kept between visits and page reloads (localStorage, failure-safe). */
const STORAGE_PREFIX = 'car-editor.testCars.'
/**
 * The drivers think once every this many physics steps, as in the game (whose 30 Hz tick runs two
 * physics sub-steps): their timings (replanning, stuck detection) are counted in ticks.
 */
const DRIVE_EVERY = 2
/** Grab radius (px) of route points and leg middles. */
const GRAB = 14
const POINT_RADIUS = 9
const LABEL_STYLE = { fontFamily: FONT_FAMILY, fontSize: '14px', color: '#ffffff', stroke: '#000000', strokeThickness: 3 }

/** One test car in the panel's list. */
export interface TestCarRow {
  waypoints: number
  design: string
  colors: PlayerColors
  selected: boolean
}

interface TestCar {
  id: string
  route: TestCarRoute
  driver: CpuDriver
  /** The route point it heads for. */
  target: number
  input: CarInput
  sprite: GameObjects.Container
  /** Its trailer's sprite, if it's a combination (drawn over the car's). */
  trailerSprite: GameObjects.Container | undefined
  /** The design and colors its body / sprite were built from (rebuilt when they change). */
  builtFrom: CarModel
  builtColors: PlayerColors
}

/**
 * The car editor's waypoint test cars (in `CarTestDrive`'s physics world, beside the manual car):
 * each drives its route (`testCarRoutes.ts`) like an easy car-arena-race CPU (`CpuDriver`), heading
 * for each point in turn as if it were the green circle, round and round. Play / pause (paused: they
 * brake), reset (all back on their starts). While `editing` (the editor's Test cars mode) the selected
 * cars' routes are drawn and the mouse edits them; the last selected car is the primary one (new
 * waypoints go to it). The cars on each map are kept in localStorage.
 */
export class TestCars {
  private cars: TestCar[] = []
  private grid: NavGrid
  private mapName = ''
  private editedDesign: CarModel
  private overlay: GameObjects.Graphics
  private labels: GameObjects.Text[] = []
  private stepCount = 0
  private serial = 0
  private drag: { car: TestCar, index: number } | undefined
  /** Selected cars, the primary one last. */
  private selection: TestCar[] = []
  private editingRoutes = false
  playing = false
  /** The next click on the arena places a new car. */
  placing = false

  constructor(private scene: Scene, private world: CarPhysics, design: CarModel, private onChange: () => void) {
    this.editedDesign = design
    this.overlay = scene.add.graphics().setDepth(5)
  }

  get sprites(): GameObjects.Container[] {
    return this.cars.flatMap(car => (car.trailerSprite ? [car.sprite, car.trailerSprite] : [car.sprite]))
  }

  /** Every car's route, design and colors (for saving a setup). */
  get routes(): TestCarRoute[] {
    return this.cars.map(car => car.route)
  }

  /** The panel's list. */
  get rows(): TestCarRow[] {
    return this.cars.map(car => ({
      waypoints: car.route.waypoints.length, design: car.route.design, colors: car.route.colors, selected: this.selection.includes(car),
    }))
  }

  /** The primary selected car's index (its colors and design show in the panel). */
  get primary(): number | undefined {
    const car = this.selection[this.selection.length - 1]
    return car ? this.cars.indexOf(car) : undefined
  }

  get editing(): boolean {
    return this.editingRoutes
  }

  /** Test cars mode on / off: routes drawn and edited only then. */
  set editing(on: boolean) {
    this.editingRoutes = on
    if (!on) {
      this.placing = false
      this.drag = undefined
    }
    this.draw()
  }

  /** A new map: these cars (else the ones last on it, stored), every car on its start. */
  setMap(map: ArenaMap, name: string, cars?: TestCarRoute[]) {
    this.mapName = name
    this.grid = new NavGrid(map)
    let routes = cars
    if (!routes) {
      try { routes = sanitizeTestCars(JSON.parse(localStorage.getItem(STORAGE_PREFIX + name) ?? '[]')) } catch { routes = [] }
    }
    this.setCars(routes)
  }

  /** Replace every car (each on its start). */
  setCars(routes: TestCarRoute[]) {
    for (const car of this.cars) this.removeCar(car)
    this.cars = routes.slice(0, MAX_TEST_CARS).map(route => this.createCar(route))
    this.selection = []
    this.drag = undefined
    this.placing = false
    this.changed()
  }

  /** The design being edited changed: cars driving it are rebuilt where they are. */
  setEditedDesign(design: CarModel) {
    this.editedDesign = design
    for (const car of this.cars) this.rebuild(car)
  }

  setPlaying(playing: boolean) {
    this.playing = playing
    this.draw()
    this.onChange()
  }

  /** Every car back on its start, at rest, heading for its first waypoint (fresh drivers). */
  reset() {
    for (const car of this.cars) this.placeOnStart(car)
    this.draw()
  }

  /** A new car starting at `at` (selected, alone). */
  addCar(at: Point) {
    this.placing = false
    if (this.cars.length < MAX_TEST_CARS) {
      const car = this.createCar({ start: { x: at.x, y: at.y }, waypoints: [], design: '', colors: this.freeColors() })
      this.cars.push(car)
      this.selection = [car]
    }
    this.changed()
  }

  /** The selected cars are removed. */
  deleteSelected() {
    if (this.selection.length === 0) return
    for (const car of this.selection) this.removeCar(car)
    this.cars = this.cars.filter(car => !this.selection.includes(car))
    this.selection = []
    this.changed()
  }

  clear() {
    this.setCars([])
  }

  /** The primary selected car loses its last waypoint. */
  popWaypoint() {
    const car = this.selection[this.selection.length - 1]
    if (!car) return
    this.setRoute(car, removeWaypoint(car.route, car.route.waypoints.length))
    this.changed()
  }

  /** The selected cars' design: '' = the one being edited, else a saved design's name. */
  setDesign(name: string) {
    for (const car of this.selection) {
      car.route = { ...car.route, design: CAR_MODELS[name] ? name : '' }
      this.rebuild(car)
    }
    this.changed()
  }

  /** One of the selected cars' colors. */
  setColor(part: keyof PlayerColors, color: number) {
    for (const car of this.selection) {
      car.route = { ...car.route, colors: { ...car.route.colors, [part]: color } }
      this.rebuild(car)
    }
    this.changed()
  }

  /**
   * Select car `index` (undefined: none). `toggle` (Ctrl): add it to the selection, or take it out if
   * it's in it; otherwise it's selected alone.
   */
  select(index: number | undefined, toggle = false) {
    const car = index === undefined ? undefined : this.cars[index]
    this.placing = false
    if (!car) {
      if (!toggle) this.selection = []
    } else if (toggle) {
      this.selection = this.selection.includes(car) ? this.selection.filter(c => c !== car) : [...this.selection, car]
    } else {
      this.selection = [car]
    }
    this.draw()
    this.onChange()
  }

  selectAll() {
    this.selection = [...this.cars]
    this.draw()
    this.onChange()
  }

  /** This physics step's inputs of every test car, into `inputs`. */
  step(inputs: Map<string, CarInput>) {
    const think = this.stepCount++ % DRIVE_EVERY === 0
    for (const car of this.cars) {
      const body = this.world.cars.get(car.id)
      const points = routePoints(car.route)
      if (!this.playing || !body || points.length < 2) {
        inputs.set(car.id, NEUTRAL_INPUT)
        continue
      }
      if (think) {
        if (car.target >= points.length) car.target = 0
        let target = points[car.target]
        if (Math.hypot(target.x - body.position.x, target.y - body.position.y) <= WAYPOINT_REACH) {
          car.target = nextTarget(car.target, points.length)
          target = points[car.target]
        }
        car.driver.drive(body, { green: target, orange: undefined, danger: false }, car.input)
      }
      inputs.set(car.id, car.input)
    }
  }

  /** Sprites onto their bodies, the routes redrawn. */
  sync() {
    for (const car of this.cars) {
      const body = this.world.cars.get(car.id)
      if (body) car.sprite.setPosition(body.position.x, body.position.y).setRotation(body.angle)
      const trailer = this.world.trailers.get(car.id)?.body
      if (trailer) car.trailerSprite?.setPosition(trailer.position.x, trailer.position.y).setRotation(trailer.angle)
    }
    this.draw()
  }

  // --- Mouse (only while editing)

  /** A press on the arena (world point); `toggle` = Ctrl, `remove` = Alt. */
  pointerDown(at: Point, toggle: boolean, remove: boolean) {
    if (!this.editingRoutes) return
    if (this.placing) {
      this.addCar(at)
      return
    }
    const routes = this.cars.map(car => car.route)
    const hit = toggle ? undefined : routeHitAt(routes, at, GRAB, this.selectedIndices())
    if (hit && 'index' in hit) {
      const car = this.cars[hit.car]
      if (remove && hit.index > 0) {
        this.setRoute(car, removeWaypoint(car.route, hit.index))
        this.changed()
        return
      }
      // The car whose point it is becomes the primary one
      this.selection = [...this.selection.filter(c => c !== car), car]
      this.drag = { car, index: hit.index }
      this.draw()
      this.onChange()
      return
    }
    if (hit && 'insertAt' in hit) {
      const car = this.cars[hit.car]
      this.setRoute(car, insertWaypoint(car.route, hit.insertAt, at))
      this.drag = { car, index: hit.insertAt }
      this.changed()
      return
    }
    const clicked = this.carAt(at)
    if (clicked !== undefined) {
      this.select(clicked, toggle)
      return
    }
    const primary = this.selection[this.selection.length - 1]
    if (primary && !toggle) {
      const before = primary.route.waypoints.length
      this.setRoute(primary, insertWaypoint(primary.route, before + 1, at))
      if (primary.route.waypoints.length > before) this.drag = { car: primary, index: before + 1 }
      this.changed()
    }
  }

  /** Dragging a route point: true while it does. */
  pointerMove(at: Point): boolean {
    const drag = this.drag
    if (!drag) return false
    this.setRoute(drag.car, moveRoutePoint(drag.car.route, drag.index, at))
    this.draw()
    return true
  }

  pointerUp() {
    if (this.drag) this.changed()
    this.drag = undefined
  }

  /** What the pointer would do, for the cursor. */
  hover(at: Point): 'grab' | 'add' | undefined {
    if (!this.editingRoutes) return undefined
    if (this.placing) return 'add'
    if (routeHitAt(this.cars.map(car => car.route), at, GRAB, this.selectedIndices()) || this.carAt(at) !== undefined) return 'grab'
    return this.selection.length > 0 ? 'add' : undefined
  }

  get dragging(): boolean {
    return this.drag !== undefined
  }

  destroy() {
    this.overlay.destroy()
    for (const label of this.labels) label.destroy()
    for (const car of this.cars) {
      car.sprite.destroy()
      car.trailerSprite?.destroy()
    }
  }

  // --- Internals

  /** The selected cars' indices, the primary one first (`routeHitAt`'s order). */
  private selectedIndices(): number[] {
    return [...this.selection].reverse().map(car => this.cars.indexOf(car))
  }

  /** The first default color set no car has yet. */
  private freeColors(): PlayerColors {
    for (let i = 0; i < 8; i++) {
      const colors = testCarColors(i)
      if (!this.cars.some(car => car.route.colors.main === colors.main)) return colors
    }
    return testCarColors(this.cars.length)
  }

  private designOf(route: TestCarRoute): CarModel {
    return (route.design && CAR_MODELS[route.design]) || this.editedDesign
  }

  private createCar(route: TestCarRoute): TestCar {
    const design = this.designOf(route)
    const car: TestCar = {
      id: ID_PREFIX + this.serial++,
      route,
      driver: undefined,
      target: 1,
      input: { ...NEUTRAL_INPUT },
      // The trailer after the car: drawn over it
      sprite: createCarShape(this.scene, route.colors, frontDesign(design)),
      trailerSprite: createTrailerShape(this.scene, route.colors, design),
      builtFrom: design,
      builtColors: route.colors,
    }
    this.placeOnStart(car)
    return car
  }

  private placeOnStart(car: TestCar) {
    const { start } = car.route
    placeCar(this.world, car.id, { x: start.x, y: start.y, angle: startHeading(car.route), vx: 0, vy: 0, av: 0 }, car.builtFrom)
    car.driver = new CpuDriver(this.grid, Math.random, 1, 'easy')
    car.target = car.route.waypoints.length > 0 ? 1 : 0
    car.input = { ...NEUTRAL_INPUT }
  }

  /** The car rebuilt where it is if its design changed (body and sprite), or its colors (sprite). */
  private rebuild(car: TestCar) {
    const design = this.designOf(car.route)
    if (design === car.builtFrom && car.route.colors === car.builtColors) return
    if (design !== car.builtFrom) {
      const body = this.world.cars.get(car.id)
      if (body) placeCar(this.world, car.id, readCar(body), design)
    }
    car.builtFrom = design
    car.builtColors = car.route.colors
    car.sprite.destroy()
    car.trailerSprite?.destroy()
    car.sprite = createCarShape(this.scene, car.route.colors, frontDesign(design))
    car.trailerSprite = createTrailerShape(this.scene, car.route.colors, design)
  }

  private removeCar(car: TestCar) {
    removeCarBody(this.world, car.id)
    car.sprite.destroy()
    car.trailerSprite?.destroy()
  }

  /** A route changed: a target past its end goes back to the start; a first waypoint is the target. */
  private setRoute(car: TestCar, route: TestCarRoute) {
    const hadWaypoints = car.route.waypoints.length > 0
    car.route = route
    if (car.target > route.waypoints.length) car.target = 0
    if (!hadWaypoints && route.waypoints.length > 0) car.target = 1
  }

  /** The car whose body is under `at` (roughly: within its half length). */
  private carAt(at: Point): number | undefined {
    for (let i = this.cars.length - 1; i >= 0; i--) {
      const body = this.world.cars.get(this.cars[i].id)
      const reach = frontDesign(this.cars[i].builtFrom).length / 2 + 4
      if (body && Math.hypot(body.position.x - at.x, body.position.y - at.y) <= reach) return i
    }
    return undefined
  }

  private changed() {
    this.save()
    this.draw()
    this.onChange()
  }

  private save() {
    if (!this.mapName) return
    try { localStorage.setItem(STORAGE_PREFIX + this.mapName, JSON.stringify(this.routes)) } catch { /* storage unavailable */ }
  }

  /**
   * While editing, the selected cars' routes: their loop of legs, the start (ring with the car's
   * number and a tick toward the first waypoint), numbered waypoints; the primary one also shows its
   * legs' middle dots; a ring round each selected car.
   */
  private draw() {
    const g = this.overlay.clear()
    let label = 0
    const text = (x: number, y: number, value: string) => {
      const t = this.labels[label] ?? (this.labels[label] = this.scene.add.text(0, 0, '', LABEL_STYLE).setOrigin(0.5).setDepth(6))
      t.setPosition(x, y).setText(value).setVisible(true)
      label++
    }
    if (this.editingRoutes) {
      const primary = this.selection[this.selection.length - 1]
      for (const car of this.selection) {
        const number = this.cars.indexOf(car) + 1
        const color = car.route.colors.main
        const points = routePoints(car.route)
        const legs = routeLegs(car.route)
        g.lineStyle(car === primary ? 3 : 2, color, 0.85)
        for (const [a, b] of legs) g.lineBetween(points[a].x, points[a].y, points[b].x, points[b].y)
        if (car === primary) {
          g.fillStyle(0xffffff, 0.7)
          for (const [a, b] of legs) g.fillCircle((points[a].x + points[b].x) / 2, (points[a].y + points[b].y) / 2, 3)
        }
        const { start } = car.route
        const heading = startHeading(car.route)
        g.lineStyle(5, 0x000000, 1)
        g.strokeCircle(start.x, start.y, POINT_RADIUS + 3)
        g.lineStyle(3, color, 1)
        g.strokeCircle(start.x, start.y, POINT_RADIUS + 3)
        g.lineBetween(start.x, start.y, start.x + Math.cos(heading) * (POINT_RADIUS + 12), start.y + Math.sin(heading) * (POINT_RADIUS + 12))
        text(start.x, start.y, `${number}`)
        car.route.waypoints.forEach((p, w) => {
          g.fillStyle(color, 1)
          g.lineStyle(2, 0x000000, 1)
          g.fillCircle(p.x, p.y, POINT_RADIUS)
          g.strokeCircle(p.x, p.y, POINT_RADIUS)
          text(p.x, p.y, `${w + 1}`)
        })
        // Where it's heading now
        if (this.playing && points.length >= 2) {
          const target = points[Math.min(car.target, points.length - 1)]
          g.lineStyle(2, 0xffffff, 0.8)
          g.strokeCircle(target.x, target.y, WAYPOINT_REACH)
        }
        const body = this.world.cars.get(car.id)
        if (body) {
          g.lineStyle(car === primary ? 3 : 2, 0xffffff, 0.9)
          g.strokeCircle(body.position.x, body.position.y, frontDesign(car.builtFrom).length * 0.75)
        }
      }
    }
    for (let i = label; i < this.labels.length; i++) this.labels[i].setVisible(false)
  }
}
