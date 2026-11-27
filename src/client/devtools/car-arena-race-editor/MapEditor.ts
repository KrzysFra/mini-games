import { Geom, Math as PMath, Scene, type GameObjects, type Input } from 'phaser'
import { ROAD_WIDTH, stepArena } from '@shared/games/car-arena-race/arena'
import { isMapName, sanitizeArenaMap, SNAP_DISTANCE, type ArenaMap } from '@shared/games/car-arena-race/map'
import { SPAWN_RADIUS } from '@shared/games/car-arena-race/spawn'
import {
  buildingCorners, isInBuilding, MAX_BUILDING_SIZE, MIN_BUILDING_SIZE, setBuildingBodies, type MapBuilding,
} from '@shared/games/car-arena-race/building'
import {
  DEFAULT_LANES, locateOnMapPiece, mapPieceEnds, mapPieceLength, mapPieceWidthAlong, pointOnMapPiece, roadJoint,
  withLengths, type MapPiece,
} from '@shared/games/car-arena-race/map-piece'
import { wrapAngle, type PieceEnd } from '@shared/games/cars/road-piece'
import { PHYSICS_STEP_MS } from '@shared/games/cars/constants'
import { toCarInput, type CarInput } from '@shared/games/cars/controls'
import { createCarPhysics, destroyCarPhysics, placeCar, type CarPhysics } from '@shared/games/cars/world'
import type { GameInputLike } from '@shared/local-players'
import { padOfSlot, PAD_START, slotOfPad } from '@core/local-players'
import { ArenaGroundView } from '../../games/car-arena-race/ArenaGroundView'
import { CAR_COLORS, createCarShape } from '../../games/cars/carShape'
import { COLOR_DIRT } from '../../games/cars/ground'
import { CarMotionBlur } from '../../games/cars/motionBlur'
import { readDriveInput } from '../../games/cars/playerInput'
import { EditorPanel, type PieceFields } from './EditorPanel'
import { dragPieceEnd, endAt, type DragPoint, type EndIndex } from './endDrag'
import { listMaps, loadMap, saveMap } from './mapFiles'
import { jointEnds, moveGroup, rotateGroup } from './selection'
import { dragRoadPoint, snappedEnds, type Pose } from './roadDrag'
import {
  buildingHandleAt, CORNER_GRAB, resizeFromCorner, rotateHandle, rotateTowards, ROTATE_HANDLE_RADIUS, type BuildingHandle,
} from './buildingDrag'
import { adoptLanes, LANE_BUTTON_DIAMETER, laneButtonAt, laneButtons, lanesAt, setLanesAt, type LaneButton } from './lanes'

/** sessionStorage key: the map being edited, reopened after a reload (saving into `src/` can cause one). */
const OPEN_MAP_KEY = 'car-arena-race-editor:open'
/** A new `road` piece's points (start, joint, end) are this far apart, in a line. */
const NEW_ROAD_SPACING = 100
/** The spawn is grabbed within this distance of it. */
const SPAWN_GRAB = 30
const ROTATE_STEP = Math.PI / 12
const ROTATE_FINE_STEP = Math.PI / 180
const NUDGE = 1
const NUDGE_FAR = 10
/** A piece is grabbed within half its width of its centerline, or at least within this (narrow lane roads). */
const PIECE_GRAB_MIN = 12
/** Duplicates are placed this far from the originals. */
const DUPLICATE_OFFSET = 40
/** A new building's size. */
const NEW_BUILDING_WIDTH = 160
const NEW_BUILDING_HEIGHT = 100
/** The test car's id in its physics world. */
const TEST_CAR = 'test'
/** At most this many physics steps per frame (after a stall the car skips ahead instead of catching up). */
const MAX_STEPS_PER_FRAME = 8

const COLOR_SELECTED = 0xe0c068
const COLOR_END = 0xffffff
const COLOR_SNAP = 0x4fd9d0
const COLOR_SPAWN = 0x4fd97a
/** The outline of a `road` piece whose snap was refused (it can't be solved). */
const COLOR_REFUSED = 0xe04848
/** The lane buttons: fill, and the border and +/− (dimmed at the lane limit). */
const COLOR_LANE_BUTTON = 0x262b2d
const COLOR_LANE_BUTTON_MARK = 0xffffff
/** A selected building's handles: fill and border. */
const COLOR_HANDLE = 0xffffff
const COLOR_HANDLE_BORDER = 0x000000

/** A piece's point that can be dragged (an end, or a `road` piece's joint), by piece index. */
type PointRef = { index: number, end: DragPoint }

/**
 * Points being dragged (the grabbed one first, then the selected pieces' ends joined to it), each piece
 * as it was when grabbed; a `road` piece also with its ends snapped to the pieces not dragged (`snappedEnds`).
 */
type EndDrag = { kind: 'end', ends: (PointRef & { piece: MapPiece, snapped?: [Pose | undefined, Pose | undefined] })[] }
/** The selected pieces being moved, as they were when grabbed; `moved` once the pointer moved. */
type PiecesDrag = { kind: 'pieces', grabX: number, grabY: number, originals: MapPiece[], clicked: number, moved: boolean }
/** The selected building being moved (by its body), resized (a corner) or turned (the rotate handle), as it was when grabbed. */
type BuildingDrag = { kind: 'building', index: number, handle: BuildingHandle | 'move', grabX: number, grabY: number, original: MapBuilding }
type Drag = PiecesDrag | { kind: 'spawn' } | EndDrag | BuildingDrag

const radians = (degrees: number) => degrees * Math.PI / 180

/** The modifier keys of a pointer event. */
const modifiers = (pointer: Input.Pointer) => {
  const event = pointer.event as MouseEvent
  return { shift: !!event?.shiftKey, ctrl: !!(event?.ctrlKey || event?.metaKey) }
}

/**
 * Dev tool `car-arena-race-editor` (`VITE_DEVTOOL`): builds car-arena-race maps (`map.ts`) on the
 * game's fixed view (camera on the origin, no zoom), so what you see is what players get. Mouse and
 * keyboard: click to select a piece, Ctrl+click to add / remove one (Ctrl+A all, Escape none), drag
 * to move the selection (snapping it as a whole onto other pieces' ends, `selection.ts`), drag a
 * selected piece's end (its snapping point) to reshape it with the other end fixed (`endDrag.ts`; the
 * selected pieces' ends joined to it go along; it snaps onto other pieces' ends; Shift bends a
 * straight; a `road` piece's three points are solved together, `roadDrag.ts`), drag the spawn ring; Q / E rotate, arrows nudge, Delete removes, Ctrl+D duplicates, H
 * hides the panel. Buildings (`building.ts`, solid blocks): click one to select it, drag it to move it, drag a
 * corner to resize it (the opposite corner stays), drag the round handle beyond its top edge to turn it (Shift:
 * 15° steps; `buildingDrag.ts`); the same keys work on it. The side panel (`EditorPanel`) adds pieces and buildings, edits a single selected one's
 * properties, and saves / loads maps through the dev server's map route (`mapFiles.ts`).
 *
 * A test car drives on the map as it is being edited, always with the pad in controller slot 0
 * (Gamepad 1: press A on a pad to take it), like in the game (`stepArena`, same handling); loading a map and Start put
 * it on the spawn, facing north. It's the editor's only, never saved.
 */
export class MapEditor extends Scene {
  private name = ''
  private spawn = { x: 0, y: 0 }
  private pieces: MapPiece[] = []
  /** Indices in `pieces` of the selected pieces; the last one is the primary (new pieces follow it). */
  private selected: number[] = []
  /** Buildings (`building.ts`): solid blocks, drawn over the road. */
  private buildings: MapBuilding[] = []
  /** The selected building (only ever one, and never together with pieces). */
  private selectedBuilding: number | undefined
  /** The selected building's handle under the pointer (highlighted). */
  private hoveredHandle: BuildingHandle | undefined
  /** The buildings the test car's world has bodies for (replaced whenever `buildings` is). */
  private syncedBuildings: MapBuilding[] | undefined
  /** Changed since loaded / saved. */
  private dirty = false
  private drag: Drag | undefined
  /** The selected piece's point under the pointer (highlighted, grab cursor). */
  private hovered: PointRef | undefined
  /** The end the dragged pieces snapped to (highlighted). */
  private snapTarget: PieceEnd | undefined
  /** The `road` piece whose snap onto the end under the pointer was refused (outlined red). */
  private refused: number | undefined
  private savedNames: string[] = []
  private ground: ArenaGroundView
  private overlay: GameObjects.Graphics
  private panel: EditorPanel
  private carWorld: CarPhysics
  private carInputs = new Map<string, CarInput>()
  private carSprite: GameObjects.Container
  private motionBlur: CarMotionBlur
  /** Time not yet simulated, in ms (the car steps at the physics step, `PHYSICS_STEP_MS`). */
  private carLag = 0
  private readonly padInput: GameInputLike = { x: 0, y: 0, buttons: 0 }

  constructor() {
    super('MapEditor')
  }

  create() {
    const { width, height } = this.scale
    this.cameras.main.setBackgroundColor(COLOR_DIRT).centerOn(0, 0)
    this.ground = new ArenaGroundView(this, new Geom.Rectangle(-width / 2, -height / 2, width, height))
    this.overlay = this.add.graphics()
    this.createTestCar()

    this.panel = new EditorPanel(this.game.domContainer, {
      addRoad: () => this.addRoad(),
      addBuilding: () => this.addBuilding(),
      editSelected: changes => this.editSelected(changes),
      deleteSelected: () => this.deleteSelected(),
      newMap: () => this.newMap(),
      load: name => void this.loadMap(name),
      save: name => void this.save(name),
    })

    this.input.on('pointerdown', (pointer: Input.Pointer) => this.onPointerDown(pointer.worldX, pointer.worldY, modifiers(pointer).ctrl))
    this.input.on('pointermove', (pointer: Input.Pointer) => this.onPointerMove(pointer.worldX, pointer.worldY, modifiers(pointer).shift))
    this.input.on('pointerup', (pointer: Input.Pointer) => this.onPointerUp(modifiers(pointer).ctrl))
    this.input.keyboard?.on('keydown', (event: KeyboardEvent) => this.onKey(event))

    const warnUnsaved = (event: BeforeUnloadEvent) => { if (this.dirty) event.preventDefault() }
    window.addEventListener('beforeunload', warnUnsaved)
    const cleanUp = () => {
      window.removeEventListener('beforeunload', warnUnsaved)
      this.panel.element.remove()
      this.motionBlur?.destroy()
      this.motionBlur = undefined
      if (this.carWorld) destroyCarPhysics(this.carWorld)
      this.carWorld = undefined
    }
    this.events.once('shutdown', cleanUp)
    this.events.once('destroy', cleanUp)

    this.redraw()
    void this.start()
  }

  /** The saved maps' names, then the map edited before a reload (if any). */
  private async start() {
    await this.refreshMapNames()
    const open = sessionStorage.getItem(OPEN_MAP_KEY)
    if (open && this.savedNames.includes(open)) await this.loadMap(open)
  }

  private async refreshMapNames() {
    try {
      this.savedNames = await listMaps()
      this.panel.setMapNames(this.savedNames, this.name)
    } catch (error) {
      this.panel.setStatus(`Can't list the maps: ${(error as Error).message}`)
    }
  }

  // --- Test car

  /** The test car, drawn above the map and the editing marks; Start on Gamepad 1 puts it back on the spawn. */
  private createTestCar() {
    this.carWorld = createCarPhysics()
    this.carInputs = new Map()
    this.carLag = 0
    this.syncedBuildings = undefined
    this.carSprite = createCarShape(this, CAR_COLORS[0])
    this.motionBlur = new CarMotionBlur(this)
    this.resetTestCar()
    this.input.gamepad?.on('down', (pad: Input.Gamepad.Gamepad, button: Input.Gamepad.Button) => {
      if (button.index === PAD_START && slotOfPad(this.input.gamepad, pad) === 0) this.resetTestCar()
    })
  }

  /** The test car at rest on the spawn, facing north. */
  private resetTestCar() {
    placeCar(this.carWorld, TEST_CAR, { x: this.spawn.x, y: this.spawn.y, angle: -Math.PI / 2, vx: 0, vy: 0, av: 0 })
  }

  update(_time: number, delta: number) {
    if (!this.carWorld) return
    // The map as it is now (the pieces themselves, not copies: their shapes are memoized per object)
    const map: ArenaMap = { name: this.name, spawn: this.spawn, pieces: this.pieces, buildings: this.buildings }
    if (this.syncedBuildings !== this.buildings) {
      setBuildingBodies(this.carWorld, this.buildings)
      this.syncedBuildings = this.buildings
    }
    this.carLag = Math.min(this.carLag + delta, MAX_STEPS_PER_FRAME * PHYSICS_STEP_MS)
    while (this.carLag >= PHYSICS_STEP_MS) {
      this.carLag -= PHYSICS_STEP_MS
      // Gamepad 1's D-pad and left stick, read every step (no pad: it brakes)
      readDriveInput(padOfSlot(this.input.gamepad, 0), this.padInput)
      this.carInputs.set(TEST_CAR, toCarInput(this.padInput, this.carInputs.get(TEST_CAR)))
      stepArena(map, this.carWorld, this.carInputs, 1, PHYSICS_STEP_MS)
    }
    const body = this.carWorld.cars.get(TEST_CAR)
    this.carSprite.setPosition(body.position.x, body.position.y).setRotation(body.angle)
    this.motionBlur.update([this.carSprite], this.cameras.main)
  }

  // --- Map files

  private toMap(name: string): ArenaMap {
    return {
      name, spawn: { ...this.spawn }, pieces: this.pieces.map(piece => ({ ...piece })),
      buildings: this.buildings.map(building => ({ ...building })),
    }
  }

  private setMap(map: ArenaMap) {
    this.name = map.name
    this.spawn = { ...map.spawn }
    this.pieces = map.pieces.map(piece => ({ ...piece }))
    this.buildings = (map.buildings ?? []).map(building => ({ ...building }))
    this.select([])
    this.dirty = false
    this.panel.setName(map.name)
    this.redraw()
  }

  private discardChanges(): boolean {
    return !this.dirty || window.confirm('Discard the unsaved changes?')
  }

  private newMap() {
    if (!this.discardChanges()) return
    sessionStorage.removeItem(OPEN_MAP_KEY)
    this.setMap({ name: '', spawn: { x: 0, y: 0 }, pieces: [], buildings: [] })
    this.panel.setStatus('New map')
  }

  private async loadMap(name: string) {
    if (!this.discardChanges()) return
    try {
      const map = sanitizeArenaMap(await loadMap(name))
      if (!map) throw new Error('not a valid map')
      this.setMap(map)
      // The test car starts over on the loaded map's spawn
      if (this.carWorld) this.resetTestCar()
      sessionStorage.setItem(OPEN_MAP_KEY, name)
      this.panel.setStatus(`Loaded "${name}"`)
    } catch (error) {
      this.panel.setStatus(`Can't load "${name}": ${(error as Error).message}`)
    }
  }

  private async save(name: string) {
    if (!isMapName(name)) {
      this.panel.setStatus('Name it first: a-z, 0-9, - and _ (at most 40)')
      return
    }
    if (name !== this.name && this.savedNames.includes(name) && !window.confirm(`Replace the saved map "${name}"?`)) return
    try {
      // Before saving: the save may make Vite reload the page
      sessionStorage.setItem(OPEN_MAP_KEY, name)
      this.setMap(await saveMap(this.toMap(name)))
      this.panel.setStatus(`Saved "${name}"`)
      await this.refreshMapNames()
    } catch (error) {
      this.panel.setStatus(`Can't save "${name}": ${(error as Error).message}`)
    }
  }

  // --- Selection

  /** Select these pieces (the last one primary), no building; the hover highlight is dropped. */
  private select(indices: number[]) {
    this.selected = indices
    this.selectedBuilding = undefined
    this.hovered = undefined
    this.hoveredHandle = undefined
    if (this.drag?.kind !== 'end' && this.drag?.kind !== 'building') this.game.canvas.style.cursor = ''
  }

  /** Select this building alone (no pieces). */
  private selectBuilding(index: number) {
    this.select([])
    this.selectedBuilding = index
  }

  /** The selected building, if any. */
  private get building(): MapBuilding | undefined {
    return this.selectedBuilding === undefined ? undefined : this.buildings[this.selectedBuilding]
  }

  private isSelected(index: number): boolean {
    return this.selected.includes(index)
  }

  /** The primary selected piece (the last selected), if any. */
  private primaryPiece(): MapPiece | undefined {
    return this.selected.length === 0 ? undefined : this.pieces[this.selected[this.selected.length - 1]]
  }

  /** The single selected piece; undefined with none or several. */
  private singlePiece(): MapPiece | undefined {
    return this.selected.length === 1 ? this.pieces[this.selected[0]] : undefined
  }

  // --- Editing

  /**
   * Replace pieces (by index) and redraw: every piece edit goes through here. Changed road pieces' ends joined
   * to another road take over its lanes there (`adoptLanes`), except with `adopt` false (lane edits).
   */
  private setPieces(changes: ReadonlyMap<number, MapPiece>, adopt = true) {
    // A corner's length follows its radius and turn
    for (const [index, piece] of adopt ? adoptLanes(this.pieces, changes) : changes) this.pieces[index] = withLengths(piece)
    this.changed()
  }

  /** The selected pieces replaced by `pieces` (in `selected` order). */
  private setSelectedPieces(pieces: readonly MapPiece[]) {
    this.setPieces(new Map(this.selected.map((index, i) => [index, pieces[i]])))
  }

  private changed() {
    this.dirty = true
    this.redraw()
  }

  /**
   * A new `road` piece, carrying on from the primary selected piece's end, or at the center facing east. It
   * starts straight: its three points in a line along that direction, `NEW_ROAD_SPACING` apart.
   */
  private addRoad() {
    const from = this.primaryPiece()
    const start = from
      ? (() => { const end = mapPieceEnds(from)[1]; return { x: end.x, y: end.y, heading: end.outHeading } })()
      : { x: 0, y: 0, heading: 0 }
    const part = { kind: 'straight' as const, length: NEW_ROAD_SPACING }
    // Its lanes: those of the road it carries on from (at its end), else the default
    const lanes = from?.kind === 'road' ? from.endLanes ?? from.lanes ?? DEFAULT_LANES : DEFAULT_LANES
    this.pieces.push({ kind: 'road', ...start, parts: [part, { ...part }], lanes, endLanes: lanes })
    this.select([this.pieces.length - 1])
    this.changed()
  }

  /** Replace building `index` (in a new array: the test car's world follows it) and redraw. */
  private setBuilding(index: number, building: MapBuilding) {
    this.buildings = this.buildings.map((old, i) => i === index ? building : old)
    this.changed()
  }

  /** A new building in the middle of the view, selected. */
  private addBuilding() {
    this.buildings = [...this.buildings, { x: 0, y: 0, width: NEW_BUILDING_WIDTH, height: NEW_BUILDING_HEIGHT, angle: 0 }]
    this.selectBuilding(this.buildings.length - 1)
    this.changed()
  }

  /** The panel's fields: only with a single piece (or a building) selected. */
  private editSelected(changes: PieceFields) {
    const building = this.building
    if (building) {
      const next = { ...building }
      const size = (value: number) => Math.max(MIN_BUILDING_SIZE, Math.min(MAX_BUILDING_SIZE, value))
      if (changes.x !== undefined) next.x = changes.x
      if (changes.y !== undefined) next.y = changes.y
      if (changes.width !== undefined) next.width = size(changes.width)
      if (changes.height !== undefined) next.height = size(changes.height)
      if (changes.angle !== undefined) next.angle = wrapAngle(radians(changes.angle))
      this.setBuilding(this.selectedBuilding, next)
      return
    }
    const piece = this.singlePiece()
    if (!piece) return
    const next = { ...piece }
    if (changes.x !== undefined) next.x = changes.x
    if (changes.y !== undefined) next.y = changes.y
    if (changes.heading !== undefined) next.heading = wrapAngle(radians(changes.heading))
    if (next.kind === 'straight' && changes.length !== undefined) next.length = Math.max(1, changes.length)
    if (next.kind === 'corner') {
      if (changes.radius !== undefined) next.radius = Math.max(1, changes.radius)
      if (changes.turn !== undefined && changes.turn !== 0) next.turn = radians(Math.max(-360, Math.min(360, changes.turn)))
    }
    if (next.kind === 'road' && (changes.lanes !== undefined || changes.endLanes !== undefined)) {
      // Lanes: also at the ends of the roads joined there
      const pieces = [...this.pieces]
      const all = new Map<number, MapPiece>([[this.selected[0], next]])
      pieces[this.selected[0]] = next
      for (const [end, count] of [[0, changes.lanes], [1, changes.endLanes]] as const) {
        if (count === undefined) continue
        for (const [index, piece] of setLanesAt(pieces, { index: this.selected[0], end }, count)) {
          pieces[index] = piece
          all.set(index, piece)
        }
      }
      this.setPieces(all, false)
      return
    }
    this.setSelectedPieces([next])
  }

  /** A lane button: one lane more or less at that end, and at the end of the road joined there. */
  private pressLaneButton(button: LaneButton) {
    const piece = this.pieces[button.index]
    if (!button.enabled || piece.kind !== 'road') return
    this.setPieces(setLanesAt(this.pieces, button, lanesAt(piece, button.end) + button.delta), false)
  }

  private deleteSelected() {
    if (this.selectedBuilding !== undefined) {
      this.buildings = this.buildings.filter((_, index) => index !== this.selectedBuilding)
      this.select([])
      this.changed()
      return
    }
    if (this.selected.length === 0) return
    this.pieces = this.pieces.filter((_, index) => !this.isSelected(index))
    this.select([])
    this.changed()
  }

  /** Copies of the selected pieces, a bit off, selected instead. */
  private duplicateSelected() {
    const building = this.building
    if (building) {
      this.buildings = [...this.buildings, { ...building, x: building.x + DUPLICATE_OFFSET, y: building.y + DUPLICATE_OFFSET }]
      this.selectBuilding(this.buildings.length - 1)
      this.changed()
      return
    }
    if (this.selected.length === 0) return
    const first = this.pieces.length
    for (const index of this.selected) {
      const piece = this.pieces[index]
      this.pieces.push({ ...piece, x: piece.x + DUPLICATE_OFFSET, y: piece.y + DUPLICATE_OFFSET })
    }
    this.select(this.selected.map((_, i) => first + i))
    this.changed()
  }

  /** Turn the selection about its middle. */
  private rotateSelected(by: number) {
    const building = this.building
    if (building) {
      this.setBuilding(this.selectedBuilding, { ...building, angle: wrapAngle(building.angle + by) })
      return
    }
    if (this.selected.length === 0) return
    this.setSelectedPieces(rotateGroup(this.selected.map(index => this.pieces[index]), by))
  }

  private nudgeSelected(dx: number, dy: number) {
    const building = this.building
    if (building) {
      this.setBuilding(this.selectedBuilding, { ...building, x: building.x + dx, y: building.y + dy })
      return
    }
    this.setSelectedPieces(this.selected.map(index => ({ ...this.pieces[index], x: this.pieces[index].x + dx, y: this.pieces[index].y + dy })))
  }

  // --- Input

  /** A selected piece's point at (x, y), the primary piece's first (only selected pieces' points can be dragged). */
  private endAt(x: number, y: number): PointRef | undefined {
    for (const index of [...this.selected].reverse()) {
      const end = endAt(this.pieces[index], x, y)
      if (end !== undefined) return { index, end }
    }
    return undefined
  }

  /** The lane buttons of the selected road pieces. */
  private laneButtons(): LaneButton[] {
    return this.selected.flatMap(index => {
      const piece = this.pieces[index]
      return piece.kind === 'road' ? laneButtons(piece, index) : []
    })
  }

  private onPointerDown(x: number, y: number, ctrl: boolean) {
    const laneButton = ctrl ? undefined : laneButtonAt(this.laneButtons(), x, y)
    if (laneButton) {
      this.pressLaneButton(laneButton)
      return
    }
    // A selected piece's point: reshape it, with the selected pieces' ends joined to it (a `road` piece's joint: alone)
    const grabbed = ctrl ? undefined : this.endAt(x, y)
    if (grabbed) {
      const refs: PointRef[] = grabbed.end === 'mid' ? [grabbed] : jointEnds(this.pieces, this.selected, { index: grabbed.index, end: grabbed.end })
      const dragged = (index: number) => refs.some(ref => ref.index === index)
      const ends = refs.map(ref => {
        const piece = { ...this.pieces[ref.index] }
        return piece.kind === 'road' ? { ...ref, piece, snapped: snappedEnds(this.pieces, ref.index, dragged) } : { ...ref, piece }
      })
      this.drag = { kind: 'end', ends }
      this.game.canvas.style.cursor = 'grabbing'
      this.redraw()
      return
    }
    // The selected building's handles: a corner resizes it, the round one turns it
    const building = this.building
    const handle = building && !ctrl ? buildingHandleAt(building, x, y) : undefined
    if (handle !== undefined) {
      this.drag = { kind: 'building', index: this.selectedBuilding, handle, grabX: x, grabY: y, original: { ...building } }
      this.game.canvas.style.cursor = 'grabbing'
      this.redraw()
      return
    }
    if (!ctrl && Math.hypot(x - this.spawn.x, y - this.spawn.y) < SPAWN_GRAB) {
      this.drag = { kind: 'spawn' }
      return
    }
    // A building (drawn over the road, so before the pieces; the topmost first): select it and move it
    if (!ctrl) {
      for (let i = this.buildings.length - 1; i >= 0; i--) {
        if (!isInBuilding(this.buildings[i], x, y)) continue
        this.selectBuilding(i)
        this.drag = { kind: 'building', index: i, handle: 'move', grabX: x, grabY: y, original: { ...this.buildings[i] } }
        this.redraw()
        return
      }
    }
    // The topmost (last drawn) piece under the pointer
    let hit: number | undefined
    for (let i = this.pieces.length - 1; i >= 0 && hit === undefined; i--) {
      const { side, beyond, width } = locateOnMapPiece(this.pieces[i], x, y, ROAD_WIDTH)
      if (Math.hypot(side, beyond) <= Math.max(width / 2, PIECE_GRAB_MIN)) hit = i
    }
    if (ctrl) {
      // Add it to the selection or take it out
      if (hit !== undefined) this.select(this.isSelected(hit) ? this.selected.filter(index => index !== hit) : [...this.selected, hit])
      this.redraw()
      return
    }
    if (hit === undefined) {
      this.select([])
      this.drag = undefined
      this.redraw()
      return
    }
    // A selected piece: the whole selection moves (it becomes the primary); another: only it is selected
    this.select(this.isSelected(hit) ? [...this.selected.filter(index => index !== hit), hit] : [hit])
    this.drag = { kind: 'pieces', grabX: x, grabY: y, originals: this.selected.map(index => ({ ...this.pieces[index] })), clicked: hit, moved: false }
    this.redraw()
  }

  private onPointerMove(x: number, y: number, shift: boolean) {
    if (!this.drag) {
      this.updateHover(x, y)
      return
    }
    if (this.drag.kind === 'end') {
      this.dragEnds(this.drag, x, y, shift)
      return
    }
    if (this.drag.kind === 'building') {
      const { index, handle, grabX, grabY, original } = this.drag
      this.setBuilding(index, handle === 'move' ? { ...original, x: Math.round(original.x + x - grabX), y: Math.round(original.y + y - grabY) }
        : handle === 'rotate' ? rotateTowards(original, x, y, shift)
          : resizeFromCorner(original, handle, x, y))
      return
    }
    if (this.drag.kind === 'spawn') {
      this.spawn = { x: Math.round(x), y: Math.round(y) }
      this.changed()
      return
    }
    this.drag.moved = true
    const moved = moveGroup(this.drag.originals, x - this.drag.grabX, y - this.drag.grabY, this.pieces.filter((_, index) => !this.isSelected(index)))
    this.snapTarget = moved.target
    this.setSelectedPieces(moved.pieces)
  }

  /**
   * Reshape the dragged points' pieces to put those points at (x, y), or the ends on another piece's end
   * close to it. Corners bend; straights swing, or bend with Shift (`dragPieceEnd`); `road` pieces are
   * solved through their three points (`dragRoadPoint`). If a `road` piece can't be solved snapped, nothing
   * snaps: the ends follow the pointer and that piece is outlined red.
   */
  private dragEnds(drag: EndDrag, x: number, y: number, shift: boolean) {
    let target: PieceEnd | undefined
    if (drag.ends[0].end !== 'mid') {
      let gap = SNAP_DISTANCE
      this.pieces.forEach((other, index) => {
        if (drag.ends.some(end => end.index === index)) return
        for (const end of mapPieceEnds(other)) {
          const distance = Math.hypot(end.x - x, end.y - y)
          if (distance < gap) { gap = distance; target = end }
        }
      })
    }
    const solve = (target: PieceEnd | undefined) => {
      const changes = new Map<number, MapPiece>()
      let refused: number | undefined
      for (const { index, end, piece, snapped } of drag.ends) {
        if (piece.kind === 'road') {
          const result = dragRoadPoint(piece, end, x, y, { snapped, target })
          if (result.refused) refused ??= index
          // (None fits: it stays as it was last)
          if (result.piece) changes.set(index, result.piece)
        } else {
          changes.set(index, dragPieceEnd(piece, end as EndIndex, target?.x ?? x, target?.y ?? y, piece.kind === 'corner' || shift))
        }
      }
      return { changes, refused }
    }
    let solved = solve(target)
    this.refused = solved.refused
    if (solved.refused !== undefined) {
      target = undefined
      solved = solve(undefined)
    }
    this.snapTarget = target
    this.setPieces(solved.changes)
  }

  /** Highlight the selected piece end under the pointer, with a grab cursor (a lane button: a pointer). */
  private updateHover(x: number, y: number) {
    if (laneButtonAt(this.laneButtons(), x, y)) {
      this.game.canvas.style.cursor = 'pointer'
      if (this.hovered) { this.hovered = undefined; this.redraw() }
      return
    }
    if (this.game.canvas.style.cursor === 'pointer') this.game.canvas.style.cursor = this.hovered ? 'grab' : ''
    const building = this.building
    if (building) {
      const handle = buildingHandleAt(building, x, y)
      if (handle !== this.hoveredHandle) {
        this.hoveredHandle = handle
        this.game.canvas.style.cursor = handle !== undefined ? 'grab' : ''
        this.redraw()
      }
      return
    }
    const hovered = this.endAt(x, y)
    if (hovered?.index === this.hovered?.index && hovered?.end === this.hovered?.end) return
    this.hovered = hovered
    this.game.canvas.style.cursor = hovered ? 'grab' : ''
    this.redraw()
  }

  private onPointerUp(ctrl: boolean) {
    const drag = this.drag
    this.drag = undefined
    this.snapTarget = undefined
    this.refused = undefined
    if (drag?.kind === 'end') this.game.canvas.style.cursor = this.hovered ? 'grab' : ''
    if (drag?.kind === 'building') this.game.canvas.style.cursor = this.hoveredHandle !== undefined ? 'grab' : ''
    // A click (no drag) on a piece of a larger selection: just that piece
    if (drag?.kind === 'pieces' && !drag.moved && !ctrl) this.select([drag.clicked])
    this.redraw()
  }

  private onKey(event: KeyboardEvent) {
    if (this.panel.typing) return
    const step = event.shiftKey ? NUDGE_FAR : NUDGE
    switch (event.code) {
      case 'KeyQ': this.rotateSelected(-(event.shiftKey ? ROTATE_FINE_STEP : ROTATE_STEP)); break
      case 'KeyE': this.rotateSelected(event.shiftKey ? ROTATE_FINE_STEP : ROTATE_STEP); break
      case 'Delete': case 'Backspace': this.deleteSelected(); break
      case 'KeyH': this.panel.toggle(); break
      case 'Escape': this.select([]); this.redraw(); break
      case 'KeyA':
        if (!event.ctrlKey && !event.metaKey) return
        this.select([...this.pieces.keys()])
        this.redraw()
        break
      case 'KeyD':
        if (!event.ctrlKey && !event.metaKey) return
        this.duplicateSelected()
        break
      // (Ctrl + arrows are the game switcher's, main.ts)
      case 'ArrowLeft': if (!event.ctrlKey) this.nudgeSelected(-step, 0); break
      case 'ArrowRight': if (!event.ctrlKey) this.nudgeSelected(step, 0); break
      case 'ArrowUp': if (!event.ctrlKey) this.nudgeSelected(0, -step); break
      case 'ArrowDown': if (!event.ctrlKey) this.nudgeSelected(0, step); break
      default: return
    }
    event.preventDefault()
  }

  // --- Drawing

  private redraw() {
    this.ground.draw(this.pieces, this.buildings)
    const g = this.overlay.clear()

    // Every piece's ends (where pieces snap together; drag a selected piece's to reshape it) and road
    // pieces' joints: the ones under the pointer or being dragged filled
    const active: PointRef[] = this.drag?.kind === 'end' ? this.drag.ends
      : this.hovered && this.isSelected(this.hovered.index) ? [this.hovered] : []
    this.pieces.forEach((piece, index) => {
      const points: [DragPoint, { x: number, y: number }][] = mapPieceEnds(piece).map((end, i) => [i as EndIndex, end])
      if (piece.kind === 'road') points.push(['mid', roadJoint(piece)])
      for (const [point, at] of points) {
        if (active.some(ref => ref.index === index && ref.end === point)) g.fillStyle(COLOR_END).fillCircle(at.x, at.y, 10)
        else g.lineStyle(3, COLOR_END, 0.8).strokeCircle(at.x, at.y, point === 'mid' ? 6 : 8)
      }
    })

    for (const index of this.selected) {
      if (index !== this.refused) this.drawSelected(g, this.pieces[index], COLOR_SELECTED)
    }
    if (this.refused !== undefined) this.drawSelected(g, this.pieces[this.refused], COLOR_REFUSED)

    if (!this.drag) this.drawLaneButtons(g)
    if (this.building) this.drawBuildingHandles(g, this.building)

    if (this.snapTarget) g.fillStyle(COLOR_SNAP).fillCircle(this.snapTarget.x, this.snapTarget.y, 12)

    // The spawn: where the cars' circle is
    g.lineStyle(3, COLOR_SPAWN).strokeCircle(this.spawn.x, this.spawn.y, SPAWN_RADIUS)
      .fillStyle(COLOR_SPAWN).fillCircle(this.spawn.x, this.spawn.y, 10)

    if (this.building) this.panel.showBuilding(this.building)
    else this.panel.showPiece(this.singlePiece(), this.selected.length)
  }

  /**
   * The selected building: its outline, a square handle on every corner (drag to resize) and the rotate
   * handle beyond its top edge (a round button with a turning arrow, joined to the edge). The handle under
   * the pointer or being dragged is filled in the selection color.
   */
  private drawBuildingHandles(g: GameObjects.Graphics, building: MapBuilding) {
    const corners = buildingCorners(building).map(({ x, y }) => new PMath.Vector2(x, y))
    g.lineStyle(3, COLOR_SELECTED).strokePoints(corners, true, true)
    const active = this.drag?.kind === 'building' ? this.drag.handle : this.hoveredHandle
    const half = CORNER_GRAB * 0.6
    corners.forEach((corner, i) => {
      g.fillStyle(active === i ? COLOR_SELECTED : COLOR_HANDLE).fillRect(corner.x - half, corner.y - half, half * 2, half * 2)
        .lineStyle(2, COLOR_HANDLE_BORDER).strokeRect(corner.x - half, corner.y - half, half * 2, half * 2)
    })

    const handle = rotateHandle(building)
    const edge = { x: (corners[0].x + corners[1].x) / 2, y: (corners[0].y + corners[1].y) / 2 }
    const toHandle = Math.atan2(handle.y - edge.y, handle.x - edge.x)
    g.lineStyle(2, COLOR_SELECTED).lineBetween(edge.x, edge.y,
      handle.x - Math.cos(toHandle) * ROTATE_HANDLE_RADIUS, handle.y - Math.sin(toHandle) * ROTATE_HANDLE_RADIUS)
    g.fillStyle(active === 'rotate' ? COLOR_SELECTED : COLOR_HANDLE).fillCircle(handle.x, handle.y, ROTATE_HANDLE_RADIUS)
      .lineStyle(2, COLOR_HANDLE_BORDER).strokeCircle(handle.x, handle.y, ROTATE_HANDLE_RADIUS)
    // The icon: an open circular arrow (three quarters of a turn, clockwise) with its head at the end
    const r = ROTATE_HANDLE_RADIUS * 0.55
    const from = building.angle - Math.PI / 2 + 0.6
    const to = from + Math.PI * 1.5
    g.lineStyle(3, COLOR_HANDLE_BORDER).beginPath().arc(handle.x, handle.y, r, from, to).strokePath()
    const tip = { x: handle.x + Math.cos(to) * r, y: handle.y + Math.sin(to) * r }
    const along = to + Math.PI / 2
    const head = 6
    g.fillStyle(COLOR_HANDLE_BORDER).fillTriangle(
      tip.x + Math.cos(along) * head, tip.y + Math.sin(along) * head,
      tip.x + Math.cos(to) * head * 0.8, tip.y + Math.sin(to) * head * 0.8,
      tip.x - Math.cos(to) * head * 0.8, tip.y - Math.sin(to) * head * 0.8,
    )
  }

  /** The selected road pieces' lane buttons (not while dragging): a circle with − or +, dimmed at the lane limit. */
  private drawLaneButtons(g: GameObjects.Graphics) {
    const radius = LANE_BUTTON_DIAMETER / 2
    const arm = radius * 0.5
    for (const button of this.laneButtons()) {
      const alpha = button.enabled ? 1 : 0.35
      g.fillStyle(COLOR_LANE_BUTTON, 0.9 * alpha).fillCircle(button.x, button.y, radius)
        .lineStyle(2, COLOR_LANE_BUTTON_MARK, alpha).strokeCircle(button.x, button.y, radius)
        .lineStyle(3, COLOR_LANE_BUTTON_MARK, alpha).lineBetween(button.x - arm, button.y, button.x + arm, button.y)
      if (button.delta > 0) g.lineBetween(button.x, button.y - arm, button.x, button.y + arm)
    }
  }

  /** A piece's outline (a selected one's, or a refused one's), and an arrow along its heading in the middle. */
  private drawSelected(g: GameObjects.Graphics, piece: MapPiece, color: number) {
    const outline: PMath.Vector2[] = []
    const length = mapPieceLength(piece)
    const steps = Math.max(1, Math.ceil(length / 10))
    const point = { x: 0, y: 0, heading: 0 }
    for (const side of [-1, 1]) {
      for (let k = 0; k <= steps; k++) {
        const s = (side < 0 ? k : steps - k) * length / steps
        pointOnMapPiece(piece, s, point)
        const offset = side * (mapPieceWidthAlong(piece, s, ROAD_WIDTH) / 2 + 2)
        outline.push(new PMath.Vector2(point.x - Math.sin(point.heading) * offset, point.y + Math.cos(point.heading) * offset))
      }
    }
    g.lineStyle(4, color).strokePoints(outline, true)
    pointOnMapPiece(piece, length / 2, point)
    const tip = { x: point.x + Math.cos(point.heading) * 30, y: point.y + Math.sin(point.heading) * 30 }
    g.lineBetween(point.x, point.y, tip.x, tip.y)
      .fillStyle(color).fillTriangle(
        tip.x + Math.cos(point.heading) * 14, tip.y + Math.sin(point.heading) * 14,
        tip.x + Math.cos(point.heading + Math.PI / 2) * 10, tip.y + Math.sin(point.heading + Math.PI / 2) * 10,
        tip.x + Math.cos(point.heading - Math.PI / 2) * 10, tip.y + Math.sin(point.heading - Math.PI / 2) * 10,
      )
  }
}

export const configMapEditor = {
  scene: MapEditor,
  dom: { createContainer: true },
}
