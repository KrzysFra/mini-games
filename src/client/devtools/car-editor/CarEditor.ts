import { Scene, Scenes, type GameObjects, type Input, type Math as PMath } from 'phaser'
import { ARENA_MAP_NAMES, arenaMap, DEFAULT_ARENA_MAP } from '@shared/games/car-arena-race/maps'
import {
  DEFAULT_HITCH_ANGLE, isCombinationSpec, isDesignName, MAX_AXLES, MAX_SHAPES, MAX_SHAPE_COORDINATE,
  sanitizeCarCombinationSpec, sanitizeCarDesign, type CarAxle, type CarCombinationSpec, type CarDesign, type CarShape,
  type ColorSlot, type Point,
} from '@shared/games/cars/car-design'
import {
  CAR_DESIGN_NAMES, CAR_DESIGNS, combinationProblem, DEFAULT_CAR_DESIGN, DEFAULT_CAR_DESIGN_NAME, frontDesign,
  isCombination, resolveCombination, type CarModel,
} from '@shared/games/cars/designs'
import { isSetupName, sanitizeTestCarSetup, type TestCarSetup } from '@shared/games/cars/test-car-setup'
import { PLAYER_COLOR_SETS, type PlayerColors } from '@shared/player-colors'
import { loadPlayerColors } from '@core/player-colors'
import { FONT_FAMILY } from '@core/ui'
import { drawCarDesign } from '../../games/cars/carShape'
import { filesApi } from '../devFiles'
import { CarEditorPanel, type EditMode, type ObjectRow, type SelectionKind } from './CarEditorPanel'
import { CarTestDrive, TEST_DRIVE_SCENE } from './CarTestDrive'
import type { SetupEntry, TestCarsAction } from './TestCarsPanel'
import {
  axleGizmos, axlePartAt, BODY_HANDLES, bodyHandlePoint, dragShapePoint, GRAB_PX, insertPolygonPoint,
  mirrorShape, moveAxle, moveCenterOfMass, moveShape, newShape, nextSlot, polygonMidpoints, powerAxleToward,
  removePolygonPoint, resizeBody, rotateHandlePoint, rotateRectToward, shapeAt, shapeDragOffset, shapeHandleAt,
  shapePoints, steerAxleToward, swatchAt, swatchPoints, toggleSteering, axlePoint, withBodySize, WHEEL_LENGTH,
  hitchPoint, kingpinPoint, moveHitch, moveKingpin, withHitch, withKingpin, swingHandlePoints, swingToward, SWING_WEDGE_PX,
  WHEEL_WIDTH, type AxlePart,
} from './designDrag'

/** The dev server's design file route (`server/devtools/carDesigns.ts`). */
const designs = filesApi<CarDesign | CarCombinationSpec>('/dev/car-designs')
/** The dev server's test car setup route (`server/devtools/testCarSetups.ts`). */
const setups = filesApi<TestCarSetup>('/dev/test-car-setups')

/** sessionStorage: the design being edited (saving into `src/` reloads the page) and the test map. */
const DRAFT_KEY = 'car-editor:draft'
const TEST_MAP_KEY = 'car-editor:testMap'
/** The name the design carries while being edited (the panel's name field is the one saved). */
const WORKING_NAME = 'untitled'
const HISTORY_LIMIT = 200

const DEFAULT_ZOOM = 24
const MIN_ZOOM = 8
const MAX_ZOOM = 48
/**
 * The design view's camera turn: designs face +x, the view shows them facing north (screen up). Every
 * screen → design conversion goes through `toWorld`.
 */
const VIEW_ROTATION = -Math.PI / 2
const VIEW_COS = Math.round(Math.cos(VIEW_ROTATION))
const VIEW_SIN = Math.round(Math.sin(VIEW_ROTATION))
/** A screen offset (px) as a design offset (unzoomed). */
const toWorld = (x: number, y: number) => ({ x: x * VIEW_COS + y * VIEW_SIN, y: -x * VIEW_SIN + y * VIEW_COS })
/**
 * The design view: an inset window in the screen's top left corner, over the test drive. Its bottom
 * right corner drags to resize it (within these sizes), a button collapses it; both remembered.
 */
const INSET_DEFAULT = { width: 760, height: 520, collapsed: false }
const INSET_MIN = { width: 240, height: 160 }
const INSET_MAX = { width: 1920, height: 1080 }
const INSET_KEY = 'car-editor.inset'
/** The inset's frame (right and bottom edges, px), the collapse button and the resize grip. */
const INSET_BORDER = 3
const COLLAPSE_BUTTON = { width: 36, height: 32 }
const COLLAPSED_WIDTH = 130
const RESIZE_GRIP = 22

const COLOR_BACKGROUND = 0x1e2224
const COLOR_GRID = 0x2c3336
const COLOR_GRID_MAJOR = 0x3b4549
const COLOR_AXIS_X = 0x8a4a4a
const COLOR_AXIS_Y = 0x4a8a5a
const COLOR_BODY = 0xffffff
const COLOR_SELECTED = 0xe0c068
const COLOR_HANDLE = 0xffffff
const COLOR_HANDLE_BORDER = 0x000000
const COLOR_AXLE = 0xb0bcc0
const COLOR_WHEEL = 0x202020
const COLOR_STEER = 0x4fd9d0
const COLOR_POWER = 0xe08a3c
const COLOR_MIDPOINT = 0x4fd97a
const COLOR_COUPLING = 0xc77dff

/** What the editor has selected: an axle, the hitch or the kingpin (physics mode), or a shape (shapes mode). */
type Selection = { kind: 'axle' | 'shape' | 'hitch' | 'kingpin', index: number }

/** An undo step: the document as it was (a design, or a combination being edited). */
interface Snapshot {
  design: CarDesign
  combination: CarCombinationSpec | undefined
}

/** The models driven for each combination being edited (one object per spec: the test drive rebuilds on a new one). */
const combinationModels = new WeakMap<CarCombinationSpec, CarModel>()

type Drag =
  | { kind: 'pan', screenX: number, screenY: number, centerX: number, centerY: number }
  | { kind: 'body', handle: readonly [number, number] }
  | { kind: 'com' }
  | { kind: 'hitch' }
  | { kind: 'kingpin' }
  | { kind: 'swing' }
  | { kind: 'axle', index: number, part: Exclude<AxlePart, 'toggle'> }
  | { kind: 'shape', index: number, grab: Point, original: CarShape }
  | { kind: 'shapePoint', index: number, point: number }
  | { kind: 'rotate', index: number }

const radians = (degrees: number) => degrees * Math.PI / 180
const round = (value: number) => Math.round(value * 1000) / 1000
const shapeName = (shape: CarShape) => (shape.kind === 'rect' ? 'Rect' : shape.kind === 'line' ? 'Line' : `Polygon (${shape.points.length} points)`)
const degrees = (radians: number) => radians * 180 / Math.PI

/** The modifier keys of a pointer event. */
const modifiers = (pointer: Input.Pointer) => {
  const event = pointer.event as MouseEvent
  return { shift: !!event?.shiftKey, ctrl: !!(event?.ctrlKey || event?.metaKey), alt: !!event?.altKey }
}

/**
 * Dev tool `car-editor` (`VITE_DEVTOOL`): designs car types for the car games (`car-design.ts`) and
 * saves / loads them as `src/shared/games/cars/designs/<name>.json` through the dev server
 * (`/dev/car-designs`). Two views at once: the test drive (`CarTestDrive`, a car-arena-race map
 * driven with Gamepad 1, full screen at the game's scale) and, over its top left corner, the design
 * view: an inset window in the corner (its bottom right corner resizes it, a button collapses it)
 * zooming in on the car on a pixel grid, turned to face north (`VIEW_ROTATION`).
 *
 * The design view has two modes. Body & axles: drag the invisible body's edges and corners
 * (whole-pixel size), the center of mass, each axle along the car, its steering handle (angle), its
 * power arrow, click its steering icon (on / off). Shapes: select, move, reshape (`designDrag.ts`:
 * rect corners and rotate handle, line ends, polygon points, edge midpoints add points), cycle the
 * fill / outline color slot on the swatches. Every number is also in the side panel (`CarEditorPanel`).
 * Mouse wheel zooms, right / middle drag pans, Ctrl+Z / Ctrl+Y undo / redo.
 */
export class CarEditor extends Scene {
  private design: CarDesign
  /** The design as last loaded / saved (JSON), for "unsaved changes". */
  private baseline: string
  /** The combination being edited (its own file), else undefined: the design is. */
  private combination: CarCombinationSpec | undefined
  private undoStack: Snapshot[] = []
  private redoStack: Snapshot[] = []
  private inset = { ...INSET_DEFAULT }
  private insetFrame: HTMLDivElement
  private collapseButton: HTMLButtonElement
  private resizeGrip: HTMLDivElement
  private mode: EditMode = 'physics'
  private selection: Selection | undefined
  private drag: Drag | undefined
  /** Whether the drag changed the design yet (its undo step is pushed on the first change). */
  private dragPushed = false
  private colors: PlayerColors
  private testMapName: string
  private zoom = DEFAULT_ZOOM
  /** The world point at the screen's center. */
  private center = { x: 0, y: 0 }
  private grid: GameObjects.Graphics
  private car: GameObjects.Graphics
  /** A combination's trailer, its kingpin on the hitch (over the car). */
  private trailerLayer: GameObjects.Graphics
  private overlay: GameObjects.Graphics
  private panel: CarEditorPanel
  private testDrive: CarTestDrive

  constructor() {
    super('CarEditor')
  }

  create() {
    this.cameras.main.setBackgroundColor(COLOR_BACKGROUND)
    this.grid = this.add.graphics()
    this.car = this.add.graphics()
    this.trailerLayer = this.add.graphics()
    this.overlay = this.add.graphics()
    this.input.mouse?.disableContextMenu()

    this.colors = loadPlayerColors(0) ?? PLAYER_COLOR_SETS[0]
    let storedMap: string | undefined
    try { storedMap = sessionStorage.getItem(TEST_MAP_KEY) ?? undefined } catch { /* storage unavailable */ }
    this.testMapName = storedMap && ARENA_MAP_NAMES.includes(storedMap) ? storedMap : DEFAULT_ARENA_MAP

    this.design = { ...DEFAULT_CAR_DESIGN, name: WORKING_NAME }
    this.baseline = JSON.stringify(this.design)
    this.panel = new CarEditorPanel(this.game.domContainer, {
      setMode: mode => this.setMode(mode),
      fieldValue: key => this.fieldValue(key),
      setField: (key, value, live) => this.setField(key, value, live),
      beginEdit: () => this.pushHistory(),
      setPreviewColors: colors => { this.colors = colors; this.changed() },
      setTestMap: name => this.setTestMap(name),
      testCars: {
        action: action => this.testCarsAction(action),
        select: (index, toggle) => this.testDrive?.testCars?.select(index, toggle),
        setDesign: name => this.testDrive?.testCars?.setDesign(name),
        setColor: (part, color) => this.testDrive?.testCars?.setColor(part, color),
        saveSetup: name => void this.saveSetup(name),
        loadSetup: name => void this.loadSetup(name),
      },
      addAxle: () => this.addAxle(),
      addShape: kind => this.addShape(kind),
      selectionAction: action => this.selectionAction(action),
      newDesign: () => this.newDesign(),
      load: name => void this.loadDesign(name),
      save: name => void this.saveDesign(name),
      addHitch: () => this.addCoupling('hitch'),
      addKingpin: () => this.addCoupling('kingpin'),
      selectObject: index => this.select(this.objects()[index]),
      newCombination: () => this.newCombination(),
      editPart: part => this.editPart(part),
    }, this.colors, ARENA_MAP_NAMES, this.testMapName,
    CAR_DESIGN_NAMES.filter(name => CAR_DESIGNS[name].hitch), CAR_DESIGN_NAMES.filter(name => CAR_DESIGNS[name].kingpin))
    this.restoreDraft()

    this.scene.launch(TEST_DRIVE_SCENE, { map: arenaMap(this.testMapName), mapName: this.testMapName, design: this.model, colors: this.colors })
    this.testDrive = this.scene.get(TEST_DRIVE_SCENE) as CarTestDrive
    // The arena's mouse (test car routes) is everywhere but the inset, and not while the design view drags
    this.testDrive.pointerBlocked = pointer => this.drag !== undefined || this.isOverInset(pointer)
    this.testDrive.onTestCarsChange = () => this.showTestCars()
    this.testDrive.events.once(Scenes.Events.CREATE, () => this.testDrive.setCar(this.model, this.colors))
    // The design view's inset is drawn over the test drive
    this.scene.moveAbove(TEST_DRIVE_SCENE)
    this.createInsetFrame()

    this.input.on('pointerdown', (pointer: Input.Pointer) => this.onPointerDown(pointer))
    this.input.on('pointermove', (pointer: Input.Pointer) => this.onPointerMove(pointer))
    this.input.on('pointerup', () => this.onPointerUp())
    this.input.on('wheel', (pointer: Input.Pointer, _over: unknown, _dx: number, dy: number) => this.onWheel(pointer, dy))
    this.input.keyboard?.on('keydown', (event: KeyboardEvent) => this.onKey(event))

    const warnUnsaved = (event: BeforeUnloadEvent) => { if (this.dirty) event.preventDefault() }
    window.addEventListener('beforeunload', warnUnsaved)
    const cleanUp = () => {
      window.removeEventListener('beforeunload', warnUnsaved)
      this.panel.element.remove()
      this.insetFrame.remove()
      this.game.canvas.style.cursor = ''
    }
    this.events.once('shutdown', cleanUp)
    this.events.once('destroy', cleanUp)

    this.layOutInset()
    this.resetView()
    this.panel.setMode(this.mode)
    this.changed()
    void this.refreshDesignNames()
    void this.refreshSetups()
  }

  /** What's being edited and saved: the combination, else the design. */
  private get document(): CarDesign | CarCombinationSpec {
    return this.combination ?? this.design
  }

  private get dirty(): boolean {
    return JSON.stringify(this.document) !== this.baseline
  }

  /**
   * What the test drive drives: the design, or the combination (its saved designs; one that can't be
   * built drives its car alone, or the design last edited).
   */
  private get model(): CarModel {
    const spec = this.combination
    if (!spec) return this.design
    let model = combinationModels.get(spec)
    if (!model) {
      model = resolveCombination(spec) ?? CAR_DESIGNS[spec.car] ?? this.design
      combinationModels.set(spec, model)
    }
    return model
  }

  // --- Views and camera

  /**
   * The inset's HTML frame (in the DOM container, game coordinates, under the panel): its right and
   * bottom edges, the collapse button in its top right corner and the resize grip in its bottom right
   * one. Only those two take the mouse.
   */
  private createInsetFrame() {
    try {
      const stored = JSON.parse(localStorage.getItem(INSET_KEY) ?? 'null')
      if (stored) {
        this.inset = {
          width: Number(stored.width) || INSET_DEFAULT.width,
          height: Number(stored.height) || INSET_DEFAULT.height,
          collapsed: stored.collapsed === true,
        }
      }
    } catch { /* nothing (valid) stored */ }
    this.insetFrame = document.createElement('div')
    Object.assign(this.insetFrame.style, {
      position: 'absolute', left: '0', top: '0', boxSizing: 'border-box', pointerEvents: 'none',
      borderRight: `${INSET_BORDER}px solid #000000`, borderBottom: `${INSET_BORDER}px solid #000000`,
      boxShadow: '2px 2px 0 #9fb3bb',
    })

    this.collapseButton = document.createElement('button')
    this.collapseButton.type = 'button'
    Object.assign(this.collapseButton.style, {
      position: 'absolute', top: '0', right: '0', height: `${COLLAPSE_BUTTON.height}px`, padding: '0 8px',
      font: `18px ${FONT_FAMILY}`, color: '#ffffff', background: 'rgba(38, 43, 45, 0.92)',
      border: 'none', borderLeft: '2px solid #000000', borderBottom: '2px solid #000000', cursor: 'pointer',
      pointerEvents: 'auto', whiteSpace: 'nowrap',
    })
    this.collapseButton.addEventListener('click', () => {
      this.inset.collapsed = !this.inset.collapsed
      this.collapseButton.blur()
      this.layOutInset()
      this.saveInset()
    })

    this.resizeGrip = document.createElement('div')
    this.resizeGrip.title = 'Drag to resize the design view'
    Object.assign(this.resizeGrip.style, {
      position: 'absolute', right: '0', bottom: '0', width: `${RESIZE_GRIP}px`, height: `${RESIZE_GRIP}px`,
      cursor: 'nwse-resize', pointerEvents: 'auto',
      background: 'linear-gradient(135deg, transparent 0 45%, #9fb3bb 45% 55%, transparent 55% 65%, #9fb3bb 65% 75%, transparent 75%)',
      backgroundColor: 'rgba(38, 43, 45, 0.85)',
    })
    this.resizeGrip.addEventListener('mousedown', down => {
      down.preventDefault()
      // Screen pixels per game pixel (the DOM container is scaled with the canvas)
      const scale = this.game.domContainer.getBoundingClientRect().width / this.scale.width
      const start = { width: this.inset.width, height: this.inset.height }
      const move = (event: MouseEvent) => {
        this.inset.width = Math.round(start.width + (event.clientX - down.clientX) / scale)
        this.inset.height = Math.round(start.height + (event.clientY - down.clientY) / scale)
        this.layOutInset()
      }
      const up = () => {
        window.removeEventListener('mousemove', move)
        window.removeEventListener('mouseup', up)
        this.saveInset()
      }
      window.addEventListener('mousemove', move)
      window.addEventListener('mouseup', up)
    })

    this.insetFrame.append(this.collapseButton, this.resizeGrip)
    this.panel.element.before(this.insetFrame)
  }

  /**
   * Fit the design view's camera and frame to the inset's size (clamped), or hide it (collapsed: only
   * the button stays). The view keeps its center and zoom.
   */
  private layOutInset() {
    const inset = this.inset
    inset.width = Math.max(INSET_MIN.width, Math.min(INSET_MAX.width, inset.width))
    inset.height = Math.max(INSET_MIN.height, Math.min(INSET_MAX.height, inset.height))
    const camera = this.cameras.main
    camera.setVisible(!inset.collapsed)
    this.resizeGrip.style.display = inset.collapsed ? 'none' : 'block'
    this.collapseButton.textContent = inset.collapsed ? '▸ Design view' : '◂'
    this.collapseButton.title = inset.collapsed ? 'Show the design view' : 'Collapse the design view'
    if (inset.collapsed) {
      Object.assign(this.insetFrame.style, { width: `${COLLAPSED_WIDTH}px`, height: `${COLLAPSE_BUTTON.height}px`, borderWidth: '0' })
      this.drag = undefined
      this.game.canvas.style.cursor = ''
      return
    }
    Object.assign(this.insetFrame.style, {
      width: `${inset.width + INSET_BORDER}px`, height: `${inset.height + INSET_BORDER}px`, borderWidth: '',
    })
    camera.setViewport(0, 0, inset.width, inset.height)
    this.applyCamera()
  }

  private saveInset() {
    try { localStorage.setItem(INSET_KEY, JSON.stringify(this.inset)) } catch { /* storage unavailable */ }
  }

  /** Whether a pointer is over the design view's inset (never while it's collapsed). */
  private isOverInset(pointer: Input.Pointer): boolean {
    if (this.inset.collapsed) return false
    const camera = this.cameras.main
    return pointer.x >= camera.x && pointer.x < camera.x + camera.width && pointer.y >= camera.y && pointer.y < camera.y + camera.height
  }

  private setMode(mode: EditMode) {
    // A combination has no shapes of its own
    if (mode === this.mode || (mode === 'shapes' && this.combination)) return
    this.mode = mode
    this.selection = undefined
    this.panel.setMode(mode)
    if (this.testDrive?.testCars) this.testDrive.testCars.editing = mode === 'testCars'
    this.changed(false)
  }

  /** Drive on this map: with these test cars (a setup), else the ones last on it. */
  private setTestMap(name: string, testCars?: TestCarSetup['cars']) {
    this.testMapName = name
    try { sessionStorage.setItem(TEST_MAP_KEY, name) } catch { /* storage unavailable */ }
    this.panel.setTestMapName(name)
    this.testDrive?.setMap(arenaMap(name), name, testCars)
  }

  private testCarsAction(action: TestCarsAction) {
    const cars = this.testDrive?.testCars
    if (!cars) return
    switch (action) {
      case 'play': cars.setPlaying(!cars.playing); break
      case 'reset': cars.reset(); break
      case 'add': cars.placing = !cars.placing; this.showTestCars(); break
      case 'delete': cars.deleteSelected(); break
      case 'popWaypoint': cars.popWaypoint(); break
      case 'clear': cars.clear(); break
    }
  }

  private showTestCars() {
    const cars = this.testDrive?.testCars
    if (cars) this.panel.testCars.show({ playing: cars.playing, placing: cars.placing, cars: cars.rows, primary: cars.primary })
  }

  /** The saved setups (each loaded for its map) into the panel's list. */
  private async refreshSetups(selected?: string) {
    try {
      const names = await setups.list()
      const entries: SetupEntry[] = []
      for (const name of names) {
        const setup = sanitizeTestCarSetup(await setups.load(name).catch((): undefined => undefined), name)
        if (setup) entries.push({ name, map: setup.map })
      }
      this.panel.testCars.setSetups(entries, selected)
    } catch (error) {
      this.panel.testCars.setSetupStatus(`Can't list the setups: ${(error as Error).message}`)
    }
  }

  /** Save the test cars as a setup on the current test map. */
  private async saveSetup(name: string) {
    const cars = this.testDrive?.testCars
    if (!cars) return
    if (!isSetupName(name)) { this.panel.testCars.setSetupStatus('Name it first (letters, digits, - and _)'); return }
    try {
      await setups.save(name, { name, map: this.testMapName, cars: cars.routes })
      this.panel.testCars.setSetupStatus(`Saved "${name}" (${this.testMapName})`)
      await this.refreshSetups(name)
    } catch (error) {
      this.panel.testCars.setSetupStatus(`Can't save: ${(error as Error).message}`)
    }
  }

  /** Load a setup: its map becomes the test map, with its cars on their starts. */
  private async loadSetup(name: string) {
    try {
      const setup = sanitizeTestCarSetup(await setups.load(name), name)
      if (!setup) throw new Error('not a valid setup')
      if (!ARENA_MAP_NAMES.includes(setup.map)) throw new Error(`its map "${setup.map}" is missing`)
      this.setTestMap(setup.map, setup.cars)
      this.panel.testCars.setSetupName(name)
      this.panel.testCars.setSetupStatus(`Loaded "${name}" (${setup.map})`)
    } catch (error) {
      this.panel.testCars.setSetupStatus(`Can't load: ${(error as Error).message}`)
    }
  }

  /** The car in the middle of the inset, at the default zoom (less if the inset is too small for it). */
  private resetView() {
    const { width, height } = this.cameras.main
    // The car's length runs up the screen
    this.zoom = Math.max(MIN_ZOOM, Math.min(DEFAULT_ZOOM, width / 20, height / 30))
    this.center = { x: 0, y: 0 }
    this.applyCamera()
  }

  private applyCamera() {
    this.cameras.main.setZoom(this.zoom).setRotation(VIEW_ROTATION).centerOn(this.center.x, this.center.y)
    this.redraw()
  }

  private worldPoint(pointer: Input.Pointer): Point {
    const { x, y, width, height } = this.cameras.main
    const offset = toWorld(pointer.x - x - width / 2, pointer.y - y - height / 2)
    return { x: this.center.x + offset.x / this.zoom, y: this.center.y + offset.y / this.zoom }
  }

  private onWheel(pointer: Input.Pointer, dy: number) {
    if (!this.isOverInset(pointer)) return
    const at = this.worldPoint(pointer)
    const zoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, this.zoom * Math.pow(1.0015, -dy)))
    // Zoom about the pointer: the world point under it stays there
    const keep = this.zoom / zoom
    this.center = { x: at.x - (at.x - this.center.x) * keep, y: at.y - (at.y - this.center.y) * keep }
    this.zoom = zoom
    this.applyCamera()
  }

  // --- Changing the design

  /** Remember the design as it is now for undo (before a change). */
  private pushHistory() {
    this.undoStack.push(this.snapshot())
    if (this.undoStack.length > HISTORY_LIMIT) this.undoStack.shift()
    this.redoStack = []
  }

  /**
   * Make `next` the design (sanitized; refused if it can't be one). `live`: part of a drag or scrub
   * whose undo step was already pushed; otherwise this change is an undo step of its own.
   */
  private apply(next: CarDesign, live = false): boolean {
    const design = sanitizeCarDesign({ ...next, name: WORKING_NAME })
    if (!design) return false
    if (!live) this.pushHistory()
    this.design = design
    this.changed()
    return true
  }

  /** During a drag: the first change pushes its undo step, the rest are live. */
  private applyDrag(next: CarDesign) {
    this.apply(next, this.dragPushed)
    this.dragPushed = true
  }

  /** Make `next` the combination being edited (sanitized), like `apply`. */
  private applyCombination(next: CarCombinationSpec, live = false): boolean {
    const spec = sanitizeCarCombinationSpec({ ...next, name: WORKING_NAME })
    if (!spec) return false
    if (!live) this.pushHistory()
    this.combination = spec
    this.changed()
    return true
  }

  private snapshot(): Snapshot {
    return { design: this.design, combination: this.combination }
  }

  private restore(snapshot: Snapshot) {
    this.design = snapshot.design
    this.combination = snapshot.combination
    this.panel.setDocumentKind(this.combination ? 'combination' : 'design')
    this.changed()
  }

  /** After any change: keep the selection valid, save the draft, update the views and the panel. */
  private changed(designChanged = true) {
    const { selection } = this
    if (selection) {
      const count = selection.kind === 'axle' ? this.design.axles.length
        : selection.kind === 'shape' ? this.design.shapes.length
          : this.design[selection.kind] ? 1 : 0
      if (this.combination || selection.index >= count) this.selection = undefined
    }
    if (designChanged) this.saveDraft()
    this.testDrive?.setCar(this.model, this.colors)
    const problem = this.combination ? combinationProblem(this.combination) : undefined
    this.panel.setCombinationStatus(problem ? `Can't drive it: ${problem}` : '')
    this.showSelection()
    this.panel.setStatus(this.dirty ? 'Unsaved changes' : '')
    this.redraw()
  }

  private undo() {
    const previous = this.undoStack.pop()
    if (!previous) return
    this.redoStack.push(this.snapshot())
    this.restore(previous)
  }

  private redo() {
    const next = this.redoStack.pop()
    if (!next) return
    this.undoStack.push(this.snapshot())
    this.restore(next)
  }

  private saveDraft() {
    try {
      sessionStorage.setItem(DRAFT_KEY, JSON.stringify({
        name: this.panel.name, design: this.design, combination: this.combination, baseline: this.baseline,
      }))
    } catch { /* storage unavailable */ }
  }

  private restoreDraft() {
    try {
      const draft = JSON.parse(sessionStorage.getItem(DRAFT_KEY) ?? 'null')
      const design = sanitizeCarDesign({ ...draft?.design, name: WORKING_NAME })
      if (!design) return
      this.design = design
      this.combination = sanitizeCarCombinationSpec({ ...draft.combination, name: WORKING_NAME })
      this.baseline = typeof draft.baseline === 'string' ? draft.baseline : JSON.stringify(this.document)
      this.panel.setName(typeof draft.name === 'string' ? draft.name : '')
      this.panel.setDocumentKind(this.combination ? 'combination' : 'design')
    } catch { /* nothing (valid) stored */ }
  }

  private get selectedAxle(): CarAxle | undefined {
    return this.selection?.kind === 'axle' ? this.design.axles[this.selection.index] : undefined
  }

  private get selectedShape(): CarShape | undefined {
    return this.selection?.kind === 'shape' ? this.design.shapes[this.selection.index] : undefined
  }

  private replaceAxle(axle: CarAxle): CarDesign {
    const index = this.selection.index
    return { ...this.design, axles: this.design.axles.map((other, i) => (i === index ? axle : other)) }
  }

  private replaceShape(index: number, shape: CarShape): CarDesign {
    return { ...this.design, shapes: this.design.shapes.map((other, i) => (i === index ? shape : other)) }
  }

  private select(selection: Selection | undefined) {
    this.selection = selection
    this.showSelection()
    this.redraw()
  }

  private showSelection() {
    const axle = this.selectedAxle
    const shape = this.selectedShape
    const coupling = this.selection?.kind === 'hitch' || this.selection?.kind === 'kingpin' ? this.selection.kind : undefined
    const kind: SelectionKind = axle ? 'axle' : shape ? shape.kind : coupling ?? 'none'
    const label = axle ? `Axle ${this.selection.index + 1}`
      : shape ? `${shapeName(shape)} ${this.selection.index + 1}`
        : coupling === 'hitch' ? 'Hitch' : coupling === 'kingpin' ? 'Kingpin'
          : this.mode === 'physics' ? 'Nothing selected' : 'No shape selected'
    this.panel.showSelection(kind, label)
    this.showObjects()
  }

  /** The mode's objects, in the object list's order: the axles, hitch and kingpin, or the shapes. */
  private objects(): Selection[] {
    const { design } = this
    if (this.combination) return []
    if (this.mode === 'shapes') return design.shapes.map((_, index) => ({ kind: 'shape', index }))
    if (this.mode !== 'physics') return []
    const objects: Selection[] = design.axles.map((_, index) => ({ kind: 'axle', index }))
    if (design.hitch) objects.push({ kind: 'hitch', index: 0 })
    if (design.kingpin) objects.push({ kind: 'kingpin', index: 0 })
    return objects
  }

  /** The object list: each object with a short summary, the selected one highlighted. */
  private showObjects() {
    const { design, selection } = this
    const rows: ObjectRow[] = this.objects().map(object => {
      const selected = selection?.kind === object.kind && selection.index === object.index
      const n = object.index + 1
      switch (object.kind) {
        case 'axle': {
          const axle = design.axles[object.index]
          const parts = [`Axle ${n}`, `x ${round(axle.x)}`]
          if (axle.steers) parts.push(`steers ${Math.round(degrees(axle.steerAngle))}°`)
          if (axle.power > 0) parts.push(`power ${round(axle.power)}`)
          return { label: parts.join(' · '), selected }
        }
        case 'hitch': return { label: `Hitch · x ${round(design.hitch.x)}`, selected }
        case 'kingpin': return { label: `Kingpin · x ${round(design.kingpin.x)}`, selected }
        case 'shape': {
          const shape = design.shapes[object.index]
          const paint = [shape.fill && `fill ${shape.fill}`, shape.stroke && `outline ${shape.stroke}`].filter(Boolean)
          return { label: [`${shapeName(shape)} ${n}`, ...paint].join(' · '), selected }
        }
      }
    })
    this.panel.showObjects(rows)
  }

  // --- The panel's fields

  private fieldValue(key: string): number | string | boolean | undefined {
    const { design } = this
    switch (key) {
      case 'length': case 'width': case 'density': case 'topSpeed': return design[key]
      case 'comX': return design.centerOfMass.x
      case 'comY': return design.centerOfMass.y
      case 'hitch.x': return design.hitch?.x
      case 'kingpin.x': return design.kingpin?.x
      case 'combo.car': return this.combination?.car
      case 'combo.trailer': return this.combination?.trailer
      case 'combo.maxAngle': return this.combination ? degrees(this.combination.maxAngle) : undefined
    }
    const [group, field] = key.split('.')
    if (group === 'axle') {
      const axle = this.selectedAxle
      if (!axle) return undefined
      return field === 'steerAngle' ? degrees(axle.steerAngle) : axle[field as keyof CarAxle]
    }
    const shape = this.selectedShape as unknown as Record<string, unknown>
    if (!shape) return undefined
    if (field === 'fill' || field === 'stroke') return (shape[field] as string) ?? ''
    if (field === 'angle') return degrees(shape.angle as number)
    return shape[field] as number
  }

  private setField(key: string, value: number | string | boolean, live = false) {
    const { design } = this
    switch (key) {
      case 'length': this.apply(withBodySize(design, value as number, design.width), live); return
      case 'width': this.apply(withBodySize(design, design.length, value as number), live); return
      case 'density': case 'topSpeed': this.apply({ ...design, [key]: value }, live); return
      case 'comX': this.apply({ ...design, centerOfMass: { ...design.centerOfMass, x: value as number } }, live); return
      case 'comY': this.apply({ ...design, centerOfMass: { ...design.centerOfMass, y: value as number } }, live); return
      case 'hitch.x': if (design.hitch) this.apply({ ...design, hitch: { x: value as number } }, live); return
      case 'kingpin.x': if (design.kingpin) this.apply({ ...design, kingpin: { x: value as number } }, live); return
      case 'combo.car': case 'combo.trailer':
        if (this.combination) this.applyCombination({ ...this.combination, [key.slice('combo.'.length)]: value as string }, live)
        return
      case 'combo.maxAngle':
        if (this.combination) this.applyCombination({ ...this.combination, maxAngle: radians(value as number) }, live)
        return
    }
    const [group, field] = key.split('.')
    if (group === 'axle') {
      const axle = this.selectedAxle
      if (!axle) return
      this.apply(this.replaceAxle({ ...axle, [field]: field === 'steerAngle' ? radians(value as number) : value }), live)
      return
    }
    const shape = this.selectedShape
    if (!shape) return
    const next = { ...shape } as unknown as Record<string, unknown>
    if (field === 'fill' || field === 'stroke') {
      if (value) next[field] = value as ColorSlot
      else delete next[field]
    } else {
      next[field] = field === 'angle' ? radians(value as number) : value
    }
    this.apply(this.replaceShape(this.selection.index, next as unknown as CarShape), live)
  }

  // --- Adding, removing, reordering

  private addAxle() {
    if (this.design.axles.length >= MAX_AXLES) { this.panel.setStatus(`At most ${MAX_AXLES} axles`); return }
    const axle: CarAxle = { x: 0, staticFriction: 0.27, friction: 0.0945, steers: false, steerAngle: 0, power: 0 }
    if (this.apply({ ...this.design, axles: [...this.design.axles, axle] })) {
      this.setMode('physics')
      this.select({ kind: 'axle', index: this.design.axles.length - 1 })
    }
  }

  private addShape(kind: CarShape['kind']) {
    this.insertShape(newShape(kind), this.design.shapes.length)
  }

  /** Put a shape in the drawing order at `index` and select it. */
  private insertShape(shape: CarShape, index: number) {
    if (this.design.shapes.length >= MAX_SHAPES) { this.panel.setStatus(`At most ${MAX_SHAPES} shapes`); return }
    const shapes = [...this.design.shapes]
    shapes.splice(index, 0, shape)
    if (this.apply({ ...this.design, shapes })) {
      this.setMode('shapes')
      this.select({ kind: 'shape', index })
    }
  }

  /** Give the design a hitch / kingpin (if it has none) and select it. */
  private addCoupling(kind: 'hitch' | 'kingpin') {
    if (this.combination) return
    if (!this.design[kind]) this.apply(kind === 'hitch' ? withHitch(this.design, true) : withKingpin(this.design, true))
    this.setMode('physics')
    this.select({ kind, index: 0 })
  }

  private selectionAction(action: 'delete' | 'up' | 'down' | 'duplicate' | 'mirror') {
    const { selection } = this
    if (!selection) return
    if (selection.kind === 'hitch' || selection.kind === 'kingpin') {
      if (action !== 'delete') return
      this.apply(selection.kind === 'hitch' ? withHitch(this.design, false) : withKingpin(this.design, false))
      this.select(undefined)
      return
    }
    if (selection.kind === 'axle') {
      if (action !== 'delete') return
      if (this.design.axles.length <= 1) { this.panel.setStatus('A car needs at least one axle'); return }
      this.apply({ ...this.design, axles: this.design.axles.filter((_, i) => i !== selection.index) })
      this.select(undefined)
      return
    }
    const shape = this.design.shapes[selection.index]
    if (!shape) return
    switch (action) {
      case 'delete':
        this.apply({ ...this.design, shapes: this.design.shapes.filter((_, i) => i !== selection.index) })
        this.select(undefined)
        break
      case 'up': case 'down': {
        const to = selection.index + (action === 'up' ? 1 : -1)
        if (to < 0 || to >= this.design.shapes.length) return
        const shapes = [...this.design.shapes]
        shapes.splice(selection.index, 1)
        shapes.splice(to, 0, shape)
        this.apply({ ...this.design, shapes })
        this.select({ kind: 'shape', index: to })
        break
      }
      case 'duplicate': this.insertShape(moveShape(shape, 1, 1), selection.index + 1); break
      case 'mirror': this.insertShape(mirrorShape(shape), selection.index + 1); break
    }
  }

  // --- Files

  private async refreshDesignNames() {
    try {
      this.panel.setDesignNames(await designs.list(), this.panel.name)
    } catch (error) {
      this.panel.setStatus(`Can't list the designs: ${(error as Error).message}`)
    }
  }

  private confirmDiscard(): boolean {
    return !this.dirty || window.confirm('Discard the unsaved changes?')
  }

  private newDesign() {
    if (!this.confirmDiscard()) return
    this.startEditing({ ...DEFAULT_CAR_DESIGN, name: WORKING_NAME }, '')
  }

  /** A new combination: the first saved designs with a hitch and with a kingpin. */
  private newCombination() {
    if (!this.confirmDiscard()) return
    const car = CAR_DESIGN_NAMES.find(name => CAR_DESIGNS[name].hitch) ?? DEFAULT_CAR_DESIGN_NAME
    const trailer = CAR_DESIGN_NAMES.find(name => CAR_DESIGNS[name].kingpin && name !== car) ?? DEFAULT_CAR_DESIGN_NAME
    this.startEditing({ name: WORKING_NAME, kind: 'combination', car, trailer, maxAngle: DEFAULT_HITCH_ANGLE }, '')
  }

  /** Load the combination's car or trailer design to edit it. */
  private editPart(part: 'car' | 'trailer') {
    const name = this.combination?.[part]
    if (name) void this.loadDesign(name)
  }

  /**
   * Edit this design or combination from now on, as saved / loaded (no unsaved changes, a fresh undo
   * history). A combination keeps the design last edited for when a design is loaded again.
   */
  private startEditing(document: CarDesign | CarCombinationSpec, name: string) {
    if (isCombinationSpec(document)) {
      this.combination = sanitizeCarCombinationSpec({ ...document, name: WORKING_NAME })
      if (this.mode === 'shapes') this.setMode('physics')
    } else {
      this.combination = undefined
      this.design = sanitizeCarDesign({ ...document, name: WORKING_NAME })
    }
    this.panel.setDocumentKind(this.combination ? 'combination' : 'design')
    this.baseline = JSON.stringify(this.document)
    this.undoStack = []
    this.redoStack = []
    this.selection = undefined
    this.panel.setName(name)
    this.resetView()
    this.changed()
  }

  private async loadDesign(name: string) {
    if (!this.confirmDiscard()) return
    try {
      const raw = await designs.load(name)
      const document = isCombinationSpec(raw) ? sanitizeCarCombinationSpec(raw) : sanitizeCarDesign(raw)
      if (!document) throw new Error('not a valid car design or combination')
      this.startEditing(document, name)
      this.panel.setStatus(`Loaded "${name}"`)
    } catch (error) {
      this.panel.setStatus(`Can't load "${name}": ${(error as Error).message}`)
    }
  }

  private async saveDesign(name: string) {
    if (!isDesignName(name)) { this.panel.setStatus('Name it first (a-z, 0-9, - and _)'); return }
    try {
      const saved = await designs.save(name, { ...this.document, name })
      this.startEditing(saved, name)
      this.panel.setStatus(`Saved "${name}"`)
      await this.refreshDesignNames()
    } catch (error) {
      this.panel.setStatus(`Can't save: ${(error as Error).message}`)
    }
  }

  // --- Pointer

  private onPointerDown(pointer: Input.Pointer) {
    if (!this.isOverInset(pointer)) return
    if (pointer.button === 1 || pointer.button === 2) {
      this.drag = { kind: 'pan', screenX: pointer.x, screenY: pointer.y, centerX: this.center.x, centerY: this.center.y }
      return
    }
    const at = this.worldPoint(pointer)
    const { alt } = modifiers(pointer)
    this.dragPushed = false
    if (this.combination) {
      if (this.swingHandleAt(at)) this.drag = { kind: 'swing' }
    } else if (this.mode === 'physics') this.pointerDownPhysics(at)
    else if (this.mode === 'shapes') this.pointerDownShapes(at, alt)
    this.updateCursor(at)
  }

  private pointerDownPhysics(at: Point) {
    const { design, zoom } = this
    const grab = GRAB_PX / zoom
    // The axles' icons (the selected one's first), then the center of mass, the body's handles, the axles' lines
    const order = design.axles.map((_, i) => i)
    if (this.selection?.kind === 'axle') order.sort((a, b) => (a === this.selection.index ? -1 : b === this.selection.index ? 1 : 0))
    for (const index of order) {
      const part = axlePartAt(design, design.axles[index], at, zoom)
      if (!part || part === 'axle') continue
      this.select({ kind: 'axle', index })
      if (part === 'toggle') this.apply(toggleSteering(design, index))
      else this.drag = { kind: 'axle', index, part }
      return
    }
    const coupling = this.couplingAt(at)
    if (coupling) {
      this.select({ kind: coupling, index: 0 })
      this.drag = { kind: coupling }
      return
    }
    if (Math.hypot(at.x - design.centerOfMass.x, at.y - design.centerOfMass.y) <= grab) {
      this.drag = { kind: 'com' }
      return
    }
    const handle = BODY_HANDLES.find(handle => {
      const point = bodyHandlePoint(design, handle)
      return Math.hypot(point.x - at.x, point.y - at.y) <= grab
    })
    if (handle) {
      this.drag = { kind: 'body', handle }
      return
    }
    const axle = order.find(index => axlePartAt(design, design.axles[index], at, zoom) === 'axle')
    if (axle !== undefined) {
      this.select({ kind: 'axle', index: axle })
      this.drag = { kind: 'axle', index: axle, part: 'axle' }
      return
    }
    this.select(undefined)
  }

  /** Whether the pointer is on one of a combination's swing wedge edge handles. */
  private swingHandleAt(at: Point): boolean {
    const hitch = this.combinationCar()?.hitch
    if (!hitch || !this.combination) return false
    const grab = GRAB_PX / this.zoom
    return swingHandlePoints(hitch.x, this.combination.maxAngle, this.zoom)
      .some(point => Math.hypot(point.x - at.x, point.y - at.y) <= grab)
  }

  /** The combination's car design (shown at the origin), if it exists. */
  private combinationCar(): CarDesign | undefined {
    return this.combination ? CAR_DESIGNS[this.combination.car] : undefined
  }

  /** The hitch or kingpin under the pointer (Body & axles mode). */
  private couplingAt(at: Point): 'hitch' | 'kingpin' | undefined {
    const grab = GRAB_PX / this.zoom
    const near = (point: Point | undefined) => point !== undefined && Math.hypot(point.x - at.x, point.y - at.y) <= grab
    return near(hitchPoint(this.design)) ? 'hitch' : near(kingpinPoint(this.design)) ? 'kingpin' : undefined
  }

  private pointerDownShapes(at: Point, alt: boolean) {
    const { design, zoom } = this
    const selected = this.selectedShape
    if (selected) {
      const index = this.selection.index
      const swatch = swatchAt(selected, at, zoom)
      if (swatch) {
        if (swatch === 'fill' && selected.kind !== 'line') this.apply(this.replaceShape(index, { ...selected, fill: nextSlot(selected.fill) }))
        else if (swatch === 'stroke') this.apply(this.replaceShape(index, { ...selected, stroke: nextSlot(selected.stroke) }))
        return
      }
      const handle = shapeHandleAt(selected, at, zoom)
      if (handle?.kind === 'point') {
        if (alt && selected.kind === 'polygon') {
          this.apply(this.replaceShape(index, removePolygonPoint(selected, handle.index)))
          return
        }
        this.drag = { kind: 'shapePoint', index, point: handle.index }
        return
      }
      if (handle?.kind === 'midpoint' && selected.kind === 'polygon') {
        this.applyDrag(this.replaceShape(index, insertPolygonPoint(selected, handle.index)))
        this.drag = { kind: 'shapePoint', index, point: handle.index + 1 }
        return
      }
      if (handle?.kind === 'rotate') {
        this.drag = { kind: 'rotate', index }
        return
      }
    }
    const index = shapeAt(design, at, zoom)
    if (index < 0) {
      this.select(undefined)
      return
    }
    this.select({ kind: 'shape', index })
    this.drag = { kind: 'shape', index, grab: at, original: design.shapes[index] }
  }

  private onPointerMove(pointer: Input.Pointer) {
    const at = this.worldPoint(pointer)
    const { drag } = this
    if (!drag) {
      // (A drag carries on outside the inset)
      // (Elsewhere the test drive sets the cursor: test car routes)
      if (this.isOverInset(pointer)) this.updateCursor(at)
      return
    }
    const { shift, alt } = modifiers(pointer)
    const { design } = this
    switch (drag.kind) {
      case 'pan':
        const moved = toWorld(pointer.x - drag.screenX, pointer.y - drag.screenY)
        this.center = { x: drag.centerX - moved.x / this.zoom, y: drag.centerY - moved.y / this.zoom }
        this.applyCamera()
        return
      case 'body': this.applyDrag(resizeBody(design, drag.handle, at)); break
      case 'com': this.applyDrag(moveCenterOfMass(design, at, alt)); break
      case 'hitch': this.applyDrag(moveHitch(design, at.x, alt)); break
      case 'kingpin': this.applyDrag(moveKingpin(design, at.x, alt)); break
      case 'swing': {
        const hitch = this.combinationCar()?.hitch
        if (!hitch || !this.combination) break
        this.applyCombination({ ...this.combination, maxAngle: swingToward(hitch.x, at, shift) }, this.dragPushed)
        this.dragPushed = true
        break
      }
      case 'axle':
        if (drag.part === 'axle') this.applyDrag(moveAxle(design, drag.index, at.x, alt))
        else if (drag.part === 'steer') this.applyDrag(steerAxleToward(design, drag.index, at, shift))
        else this.applyDrag(powerAxleToward(design, drag.index, at))
        break
      case 'shape': {
        const offset = shapeDragOffset(drag.original, drag.grab, at, alt)
        this.applyDrag(this.replaceShape(drag.index, moveShape(drag.original, offset.x, offset.y)))
        break
      }
      case 'shapePoint':
        this.applyDrag(this.replaceShape(drag.index, dragShapePoint(design.shapes[drag.index], drag.point, at, alt)))
        break
      case 'rotate': {
        const shape = design.shapes[drag.index]
        if (shape.kind === 'rect') this.applyDrag(this.replaceShape(drag.index, rotateRectToward(shape, at, shift)))
        break
      }
    }
  }

  private onPointerUp() {
    this.drag = undefined
  }

  /** A hand over something that can be clicked or dragged. */
  private updateCursor(at: Point) {
    const { design, zoom } = this
    let hit: boolean
    if (this.drag) {
      hit = true
    } else if (this.combination) {
      hit = this.swingHandleAt(at)
    } else if (this.mode === 'physics') {
      const grab = GRAB_PX / zoom
      hit = design.axles.some(axle => axlePartAt(design, axle, at, zoom) !== undefined)
        || this.couplingAt(at) !== undefined
        || Math.hypot(at.x - design.centerOfMass.x, at.y - design.centerOfMass.y) <= grab
        || BODY_HANDLES.some(handle => {
          const point = bodyHandlePoint(design, handle)
          return Math.hypot(point.x - at.x, point.y - at.y) <= grab
        })
    } else if (this.mode === 'testCars') {
      hit = false
    } else {
      const selected = this.selectedShape
      hit = (selected && (swatchAt(selected, at, zoom) !== undefined || shapeHandleAt(selected, at, zoom) !== undefined))
        || shapeAt(design, at, zoom) >= 0
    }
    this.game.canvas.style.cursor = this.drag ? 'grabbing' : hit ? 'pointer' : ''
  }

  // --- Keys

  private onKey(event: KeyboardEvent) {
    if (this.panel.typing) return
    const ctrl = event.ctrlKey || event.metaKey
    if (event.code === 'KeyH') { this.panel.toggle(); return }
    if (ctrl && event.code === 'KeyZ') { event.preventDefault(); if (event.shiftKey) this.redo(); else this.undo(); return }
    if (ctrl && event.code === 'KeyY') { event.preventDefault(); this.redo(); return }
    const nudge = event.shiftKey ? 1 : 0.5
    if (event.code === 'Digit3') { this.setMode('testCars'); return }
    const testCars = this.testDrive?.testCars
    if (this.mode === 'testCars' && testCars) {
      switch (event.code) {
        case 'Digit1': this.setMode('physics'); break
        case 'Digit2': this.setMode('shapes'); break
        case 'KeyF': this.resetView(); break
        case 'Escape': testCars.select(undefined); break
        case 'Delete': case 'Backspace': testCars.deleteSelected(); break
        case 'KeyA': if (ctrl) { event.preventDefault(); testCars.selectAll() } break
      }
      return
    }
    switch (event.code) {
      case 'Digit1': this.setMode('physics'); break
      case 'Digit2': this.setMode('shapes'); break
      case 'KeyF': this.resetView(); break
      case 'Escape': this.select(undefined); break
      case 'Delete': case 'Backspace': this.selectionAction('delete'); break
      case 'PageUp': event.preventDefault(); this.selectionAction('up'); break
      case 'PageDown': event.preventDefault(); this.selectionAction('down'); break
      case 'KeyD': if (ctrl) { event.preventDefault(); this.selectionAction('duplicate') } break
      case 'KeyM': if (ctrl) { event.preventDefault(); this.selectionAction('mirror') } break
      case 'ArrowLeft': this.nudge(-nudge, 0); break
      case 'ArrowRight': this.nudge(nudge, 0); break
      case 'ArrowUp': this.nudge(0, -nudge); break
      case 'ArrowDown': this.nudge(0, nudge); break
    }
  }

  /** Move the selected shape, or the selected axle along the car, by a screen direction. */
  private nudge(screenX: number, screenY: number) {
    const { x: dx, y: dy } = toWorld(screenX, screenY)
    const shape = this.selectedShape
    if (shape) this.apply(this.replaceShape(this.selection.index, moveShape(shape, dx, dy)))
    const axle = this.selectedAxle
    if (axle && dx !== 0) this.apply(this.replaceAxle({ ...axle, x: axle.x + dx }))
    const coupling = this.selection?.kind
    if ((coupling === 'hitch' || coupling === 'kingpin') && this.design[coupling] && dx !== 0) {
      this.apply({ ...this.design, [coupling]: { x: this.design[coupling].x + dx } })
    }
  }

  // --- Drawing

  private redraw() {
    if (!this.overlay) return
    this.drawGrid()
    this.overlay.clear()
    if (this.combination) {
      this.drawCombination()
      return
    }
    this.trailerLayer.clear()
    drawCarDesign(this.car, this.design, this.colors)
    this.car.setAlpha(this.mode === 'physics' ? 0.55 : 1)
    this.drawPhysics(this.mode === 'physics')
    if (this.mode === 'shapes') this.drawShapeGizmos()
  }

  /**
   * A combination: its car at the origin, its trailer over it with the kingpin on the hitch, straight
   * behind; the swing wedge (how far the trailer may swing either way) with its edge handles.
   */
  private drawCombination() {
    const model = this.model
    const car = frontDesign(model)
    drawCarDesign(this.car, car, this.colors)
    this.car.setAlpha(1)
    if (isCombination(model)) {
      drawCarDesign(this.trailerLayer, model.trailer, this.colors, { x: car.hitch.x - model.trailer.kingpin.x, y: 0 })
      this.trailerLayer.setAlpha(1)
    } else {
      this.trailerLayer.clear()
    }
    if (!car.hitch) return
    const g = this.overlay
    const px = 1 / this.zoom
    const { maxAngle } = this.combination
    const r = SWING_WEDGE_PX * px
    g.fillStyle(COLOR_COUPLING, 0.2).slice(car.hitch.x, 0, r, Math.PI - maxAngle, Math.PI + maxAngle).fillPath()
    g.lineStyle(1.5 * px, COLOR_COUPLING)
    for (const point of swingHandlePoints(car.hitch.x, maxAngle, this.zoom)) {
      g.lineBetween(car.hitch.x, 0, point.x, point.y)
      this.circleHandle(point, COLOR_COUPLING)
    }
    this.drawHitch(car.hitch.x, 1, false)
  }

  private drawGrid() {
    const g = this.grid.clear()
    // The view's extent in design units (turned with the view)
    const extent = toWorld(this.cameras.main.width, this.cameras.main.height)
    const width = Math.abs(extent.x)
    const height = Math.abs(extent.y)
    const px = 1 / this.zoom
    const limit = MAX_SHAPE_COORDINATE
    const left = Math.max(-limit, Math.floor(this.center.x - width / 2 * px))
    const right = Math.min(limit, Math.ceil(this.center.x + width / 2 * px))
    const top = Math.max(-limit, Math.floor(this.center.y - height / 2 * px))
    const bottom = Math.min(limit, Math.ceil(this.center.y + height / 2 * px))
    for (let x = left; x <= right; x++) {
      g.lineStyle(px, x % 5 === 0 ? COLOR_GRID_MAJOR : COLOR_GRID).lineBetween(x, top, x, bottom)
    }
    for (let y = top; y <= bottom; y++) {
      g.lineStyle(px, y % 5 === 0 ? COLOR_GRID_MAJOR : COLOR_GRID).lineBetween(left, y, right, y)
    }
    g.lineStyle(2 * px, COLOR_AXIS_X).lineBetween(left, 0, right, 0)
    g.lineStyle(2 * px, COLOR_AXIS_Y).lineBetween(0, top, 0, bottom)
  }

  /** A square handle of `size` screen pixels. */
  private handle(at: Point, color = COLOR_HANDLE, size = 9) {
    const s = size / this.zoom
    this.overlay.fillStyle(color).fillRect(at.x - s / 2, at.y - s / 2, s, s)
      .lineStyle(1.5 / this.zoom, COLOR_HANDLE_BORDER).strokeRect(at.x - s / 2, at.y - s / 2, s, s)
  }

  private circleHandle(at: Point, color: number, radius = 6) {
    this.overlay.fillStyle(color).fillCircle(at.x, at.y, radius / this.zoom)
      .lineStyle(1.5 / this.zoom, COLOR_HANDLE_BORDER).strokeCircle(at.x, at.y, radius / this.zoom)
  }

  /** The body (dashed), the center of mass and the axles; with their handles and icons when `active`. */
  private drawPhysics(active: boolean) {
    const g = this.overlay
    const { design, zoom } = this
    const px = 1 / zoom
    const alpha = active ? 1 : 0.35
    g.setAlpha(1)

    // The body: a dashed outline
    const corners = [
      { x: -design.length / 2, y: -design.width / 2 }, { x: design.length / 2, y: -design.width / 2 },
      { x: design.length / 2, y: design.width / 2 }, { x: -design.length / 2, y: design.width / 2 },
    ]
    g.lineStyle(2 * px, COLOR_BODY, alpha)
    const dash = 6 * px
    corners.forEach((a, i) => {
      const b = corners[(i + 1) % 4]
      const length = Math.hypot(b.x - a.x, b.y - a.y)
      for (let s = 0; s < length; s += 2 * dash) {
        const e = Math.min(length, s + dash)
        g.lineBetween(a.x + (b.x - a.x) * s / length, a.y + (b.y - a.y) * s / length,
          a.x + (b.x - a.x) * e / length, a.y + (b.y - a.y) * e / length)
      }
    })

    // The axles: one wheel where the physics applies the axle's grip and engine force (on the centerline)
    design.axles.forEach((axle, index) => {
      const selected = active && this.selection?.kind === 'axle' && this.selection.index === index
      const color = selected ? COLOR_SELECTED : COLOR_AXLE
      const wheel = axlePoint(axle)
      this.drawWheel(wheel, 0, color, alpha, selected ? 3 : 1.5)
      if (!active) return
      const gizmos = axleGizmos(design, axle, zoom)
      // Steering: the handle off the wheel, a translucent wedge from straight ahead to its angle
      if (axle.steers) {
        const reach = Math.hypot(gizmos.steerHandle.x - wheel.x, gizmos.steerHandle.y - wheel.y)
        if (axle.steerAngle !== 0) {
          g.fillStyle(COLOR_STEER, 0.25)
          g.slice(wheel.x, wheel.y, reach, 0, axle.steerAngle, axle.steerAngle < 0).fillPath()
        }
        g.lineStyle(1.5 * px, COLOR_STEER).lineBetween(wheel.x, wheel.y, gizmos.steerHandle.x, gizmos.steerHandle.y)
        this.circleHandle(gizmos.steerHandle, COLOR_STEER)
      }
      // Power: an arrow forward from the axle, its tip the handle
      const { powerStart: start, powerTip: tip } = gizmos
      g.lineStyle(1 * px, COLOR_POWER, 0.5).lineBetween(axle.x, -WHEEL_WIDTH / 2, start.x, start.y)
      if (tip.x - start.x > 0.01) {
        const head = Math.min(8 * px, tip.x - start.x)
        g.lineStyle(3 * px, COLOR_POWER).lineBetween(start.x, start.y, tip.x, tip.y)
        g.fillStyle(COLOR_POWER).fillTriangle(tip.x + head, tip.y, tip.x - head * 0.2, tip.y - head * 0.7, tip.x - head * 0.2, tip.y + head * 0.7)
      }
      this.circleHandle(tip, COLOR_POWER, 5)
      // Steering on / off: a steering wheel icon above
      const t = gizmos.steerToggle
      const r = 9 * px
      g.fillStyle(axle.steers ? COLOR_STEER : 0x333a3d).fillCircle(t.x, t.y, r)
      g.lineStyle(2 * px, axle.steers ? 0x000000 : COLOR_STEER).strokeCircle(t.x, t.y, r * 0.75)
      g.lineBetween(t.x - r * 0.75, t.y, t.x + r * 0.75, t.y).lineBetween(t.x, t.y, t.x, t.y + r * 0.75)
    })

    this.drawCoupling(alpha)

    // The center of mass: a quartered circle
    const com = design.centerOfMass
    const r = 7 * px
    g.fillStyle(0xffffff, alpha).fillCircle(com.x, com.y, r)
    g.fillStyle(0x000000, alpha)
    g.slice(com.x, com.y, r, 0, Math.PI / 2).fillPath()
    g.slice(com.x, com.y, r, Math.PI, Math.PI * 1.5).fillPath()
    g.lineStyle(1.5 * px, 0x000000, alpha).strokeCircle(com.x, com.y, r)

    if (active) for (const handle of BODY_HANDLES) this.handle(bodyHandlePoint(design, handle))
  }

  /** The hitch (a ring) and the kingpin (a diamond), both on the centerline; the selected one outlined. */
  private drawCoupling(alpha: number) {
    const { hitch, kingpin } = this.design
    if (hitch) this.drawHitch(hitch.x, alpha, this.selection?.kind === 'hitch')
    if (kingpin) {
      const g = this.overlay
      const px = 1 / this.zoom
      const s = 7 * px
      const points = [{ x: kingpin.x + s, y: 0 }, { x: kingpin.x, y: s }, { x: kingpin.x - s, y: 0 }, { x: kingpin.x, y: -s }]
      g.fillStyle(COLOR_COUPLING, alpha).fillPoints(points as PMath.Vector2[], true)
      const selected = this.selection?.kind === 'kingpin'
      g.lineStyle((selected ? 3 : 1.5) * px, selected ? COLOR_SELECTED : 0x000000, alpha).strokePoints(points as PMath.Vector2[], true, true)
    }
  }

  private drawHitch(x: number, alpha: number, selected: boolean) {
    const g = this.overlay
    const px = 1 / this.zoom
    g.fillStyle(0x000000, alpha).fillCircle(x, 0, 7 * px)
    g.lineStyle(3 * px, selected ? COLOR_SELECTED : COLOR_COUPLING, alpha).strokeCircle(x, 0, 6 * px)
  }

  private drawWheel(at: Point, angle: number, color: number, alpha: number, outline: number) {
    const g = this.overlay
    const cos = Math.cos(angle)
    const sin = Math.sin(angle)
    const points = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([sx, sy]) => {
      const lx = sx * WHEEL_LENGTH / 2
      const ly = sy * WHEEL_WIDTH / 2
      return { x: at.x + lx * cos - ly * sin, y: at.y + lx * sin + ly * cos }
    })
    g.fillStyle(COLOR_WHEEL, alpha).fillPoints(points as PMath.Vector2[], true)
    g.lineStyle(outline / this.zoom, color, alpha).strokePoints(points as PMath.Vector2[], true, true)
  }

  /** The selected shape's outline, handles and color swatches. */
  private drawShapeGizmos() {
    const shape = this.selectedShape
    if (!shape) return
    const g = this.overlay
    const px = 1 / this.zoom
    const points = shapePoints(shape)
    g.lineStyle(2 * px, COLOR_SELECTED)
    if (shape.kind === 'line') g.lineBetween(points[0].x, points[0].y, points[1].x, points[1].y)
    else g.strokePoints(points as PMath.Vector2[], true, true)
    if (shape.kind === 'polygon') for (const mid of polygonMidpoints(shape)) this.circleHandle(mid, COLOR_MIDPOINT, 4)
    if (shape.kind === 'rect') {
      const handle = rotateHandlePoint(shape, this.zoom)
      g.lineStyle(1.5 * px, COLOR_STEER).lineBetween(shape.x, shape.y, handle.x, handle.y)
      this.circleHandle(handle, COLOR_STEER)
    }
    for (const point of points) this.handle(point)

    // Swatches: fill (a filled square) and outline (a ring), crossed out when unset
    const swatches = swatchPoints(shape, this.zoom)
    const s = 16 * px
    const swatch = (at: Point, slot: ColorSlot | undefined, ring: boolean) => {
      g.fillStyle(0x262b2d).fillRect(at.x - s / 2, at.y - s / 2, s, s)
      if (slot && !ring) g.fillStyle(this.colors[slot]).fillRect(at.x - s / 2, at.y - s / 2, s, s)
      if (slot && ring) g.lineStyle(4 * px, this.colors[slot]).strokeRect(at.x - s / 2 + 2 * px, at.y - s / 2 + 2 * px, s - 4 * px, s - 4 * px)
      if (!slot) g.lineStyle(2 * px, 0xe04848).lineBetween(at.x - s / 2, at.y + s / 2, at.x + s / 2, at.y - s / 2)
      g.lineStyle(1.5 * px, 0xffffff).strokeRect(at.x - s / 2, at.y - s / 2, s, s)
    }
    if (swatches.fill && shape.kind !== 'line') swatch(swatches.fill, shape.fill, false)
    swatch(swatches.stroke, shape.stroke, true)
  }
}

export const configCarEditor = {
  scene: [CarEditor, CarTestDrive],
  dom: { createContainer: true },
}
