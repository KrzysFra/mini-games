import { LANE_STEP, MAX_LANES, MIN_LANES, roadLanes, type MapPiece } from '@shared/games/car-arena-race/map-piece'
import type { MapBuilding } from '@shared/games/car-arena-race/building'
import { FONT_FAMILY, htmlInputStyle } from '@core/ui'

/** What the panel asks the editor to do. */
export interface EditorPanelActions {
  addRoad(): void
  addBuilding(): void
  /** Change the selected piece's properties (angles in degrees, from the fields). */
  editSelected(changes: PieceFields): void
  deleteSelected(): void
  newMap(): void
  load(name: string): void
  save(name: string): void
}

/** A piece's editable properties as the fields show them (angles in degrees). */
export interface PieceFields {
  x?: number
  y?: number
  heading?: number
  length?: number
  radius?: number
  turn?: number
  /** A `road` piece's lanes at its start (and up to the joint) and at its end. */
  lanes?: number
  endLanes?: number
  /** A building's size and angle. */
  width?: number
  height?: number
  angle?: number
}

const PANEL_WIDTH = 400
/** Remembers whether the panel is collapsed (per browser, failure-safe). */
const COLLAPSED_KEY = 'car-arena-race-editor.panelCollapsed'
const FIELD_LABELS: Record<keyof PieceFields, string> = {
  x: 'x', y: 'y', heading: 'heading °', length: 'length', radius: 'radius', turn: 'turn ° (+ right)',
  lanes: 'lanes at start', endLanes: 'lanes at end', width: 'width', height: 'height', angle: 'angle °',
}
/** Lane counts: even numbers in `MIN_LANES..MAX_LANES`. */
const LANE_FIELDS: (keyof PieceFields)[] = ['lanes', 'endLanes']
const STRAIGHT_FIELDS: (keyof PieceFields)[] = ['x', 'y', 'heading', 'length']
const CORNER_FIELDS: (keyof PieceFields)[] = ['x', 'y', 'heading', 'radius', 'turn']
/** A `road` piece's shape is set by dragging its points: only its start's pose and its lanes are fields. */
const ROAD_FIELDS: (keyof PieceFields)[] = ['x', 'y', 'heading', ...LANE_FIELDS]
/** A building's center, size and angle. */
const BUILDING_FIELDS: (keyof PieceFields)[] = ['x', 'y', 'width', 'height', 'angle']

const degrees = (radians: number) => Math.round(radians * 180 / Math.PI * 100) / 100
const round = (value: number) => Math.round(value * 100) / 100

/** A button that works with the mouse (the game's own HTML buttons are gamepad only). */
function button(label: string, onClick: () => void): HTMLButtonElement {
  const element = document.createElement('button')
  element.type = 'button'
  element.textContent = label
  Object.assign(element.style, {
    height: '40px', padding: '0 14px', font: `20px ${FONT_FAMILY}`, color: '#ffffff', background: '#3a8f5c',
    border: '3px solid #000000', cursor: 'pointer',
  })
  element.addEventListener('click', onClick)
  return element
}

function row(...children: HTMLElement[]): HTMLDivElement {
  const element = document.createElement('div')
  Object.assign(element.style, { display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' })
  element.append(...children)
  return element
}

function heading(text: string): HTMLDivElement {
  const element = document.createElement('div')
  element.textContent = text
  Object.assign(element.style, { font: `bold 22px ${FONT_FAMILY}`, marginTop: '10px' })
  return element
}

/**
 * The map editor's HTML side panel (right edge, over the game, in its DOM container; collapses to a tab): add pieces,
 * the selected piece's properties as number fields, and the map's name with New / Load / Save.
 * A plain view: it reports what the user does to `actions` and shows what it's given.
 */
export class EditorPanel {
  /** The whole panel: the collapse tab and the body beside it. */
  readonly element: HTMLDivElement
  private body: HTMLDivElement
  private collapseTab: HTMLButtonElement
  private pieceFields: HTMLDivElement
  private nameInput: HTMLInputElement
  private mapSelect: HTMLSelectElement
  private status: HTMLDivElement

  constructor(container: HTMLElement, private actions: EditorPanelActions) {
    // The wrapper lets clicks through (only the tab and the body take them), so the map stays editable
    // around the tab when the body is collapsed.
    this.element = document.createElement('div')
    Object.assign(this.element.style, {
      position: 'absolute', right: '0', top: '0', height: '1080px', display: 'flex', alignItems: 'flex-start',
      pointerEvents: 'none',
    })

    this.collapseTab = document.createElement('button')
    this.collapseTab.type = 'button'
    Object.assign(this.collapseTab.style, {
      width: '36px', height: '72px', marginTop: '16px', padding: '0', font: `22px ${FONT_FAMILY}`, color: '#ffffff',
      background: 'rgba(38, 43, 45, 0.92)', border: '3px solid #000000', borderRight: 'none', cursor: 'pointer',
      pointerEvents: 'auto',
    })
    this.collapseTab.addEventListener('click', () => this.toggle())

    this.body = document.createElement('div')
    Object.assign(this.body.style, {
      width: `${PANEL_WIDTH}px`, height: '1080px', boxSizing: 'border-box',
      padding: '16px 20px', display: 'flex', flexDirection: 'column', gap: '10px', overflowY: 'auto',
      background: 'rgba(38, 43, 45, 0.92)', color: '#ffffff', font: `20px ${FONT_FAMILY}`, pointerEvents: 'auto',
    })

    const title = document.createElement('div')
    title.textContent = 'car-arena-race map editor'
    title.style.font = `bold 26px ${FONT_FAMILY}`

    this.nameInput = document.createElement('input')
    this.nameInput.placeholder = 'map name (a-z 0-9 - _)'
    Object.assign(this.nameInput.style, htmlInputStyle, { width: '100%', height: '40px', font: `20px ${FONT_FAMILY}` })
    this.nameInput.addEventListener('input', () => {
      this.nameInput.value = this.nameInput.value.toLowerCase().replace(/[^a-z0-9_-]/g, '')
    })

    this.mapSelect = document.createElement('select')
    Object.assign(this.mapSelect.style, htmlInputStyle, { flex: '1', height: '40px', font: `20px ${FONT_FAMILY}` })

    this.pieceFields = document.createElement('div')
    Object.assign(this.pieceFields.style, { display: 'flex', flexDirection: 'column', gap: '6px' })

    this.status = document.createElement('div')
    Object.assign(this.status.style, { minHeight: '24px', color: '#e0c068' })

    const help = document.createElement('div')
    help.innerHTML = [
      'Click a piece to select it, Ctrl+click to add or remove pieces (Ctrl+A all, Escape none). Drag to move the selection: an end near another piece\'s end snaps to it.',
      'Drag an end (the circles) of a selected piece to reshape it: the other end stays where it is. A straight turns and stretches (hold Shift to bend it into a curve), a curve changes its radius and turn to reach the point and becomes a straight when dragged straight ahead. Selected pieces joined at that end go along. Dropped near another piece\'s end, it snaps onto it.',
      'A road piece is two curves joined smoothly, with three points to drag (both ends and the small circle where the curves meet): the other two stay put. An end snapped to another road keeps its place and direction (with both ends snapped the middle moves to fit). Dropped on another road\'s end, an end takes its direction too; if the piece can\'t be solved that way it doesn\'t snap and turns red.',
      `A road piece has ${MIN_LANES} to ${MAX_LANES} lanes, an even number (as many each way): its start's up to the small circle, then it narrows or widens to its end's (the fields above, or the − / + buttons by each end of a selected road piece). An end snapped onto another road takes its lanes, and changing the lanes at an end changes the road joined there too.`,
      'Drag the spawn (the ring) to move it.',
      'A building (red block) is solid: cars bump into it and can\'t push it. Click it to select it and drag it to move it. Drag one of its corners to resize it (the opposite corner stays put), hold Ctrl while dragging a corner to pivot the building around the opposite corner, scaling it evenly. The keys below work on it too.',
      'Q / E rotate the selection 15° (Shift: 1°), arrows nudge it 1 (Shift: 10), Delete removes it, Ctrl+D duplicates it.',
      'H or the ▶ tab collapses this panel (◀ opens it again).',
    ].join('<br><br>')
    Object.assign(help.style, { font: `17px ${FONT_FAMILY}`, color: '#9fb3bb', lineHeight: '1.3' })

    this.body.append(
      title,
      heading('Map'),
      this.nameInput,
      row(button('Save', () => this.actions.save(this.nameInput.value)), button('New', () => this.actions.newMap())),
      row(this.mapSelect, button('Load', () => this.mapSelect.value && this.actions.load(this.mapSelect.value))),
      this.status,
      heading('Add'),
      row(button('+ Road', () => this.actions.addRoad()), button('+ Building', () => this.actions.addBuilding())),
      heading('Selected'),
      this.pieceFields,
      help,
    )
    this.element.append(this.collapseTab, this.body)
    container.appendChild(this.element)
    let collapsed = false
    try { collapsed = localStorage.getItem(COLLAPSED_KEY) === '1' } catch { /* storage unavailable */ }
    this.setCollapsed(collapsed)
    this.showPiece(undefined, 0)
  }

  /** Whether a text field of the panel has the keyboard (the editor's keys are off then). */
  get typing(): boolean {
    const active = document.activeElement
    return (active instanceof HTMLInputElement || active instanceof HTMLSelectElement) && this.element.contains(active)
  }

  get collapsed(): boolean {
    return this.body.style.display === 'none'
  }

  /** Collapse the panel to its tab at the right edge (or open it again), so the map under it can be edited. */
  toggle() {
    this.setCollapsed(!this.collapsed)
  }

  private setCollapsed(collapsed: boolean) {
    this.body.style.display = collapsed ? 'none' : 'flex'
    this.collapseTab.textContent = collapsed ? '◀' : '▶'
    this.collapseTab.title = collapsed ? 'Show the panel (H)' : 'Hide the panel (H)'
    // A collapsed panel can't keep the keyboard (its fields would swallow the editor's keys)
    if (collapsed && this.typing) (document.activeElement as HTMLElement).blur()
    try { localStorage.setItem(COLLAPSED_KEY, collapsed ? '1' : '0') } catch { /* storage unavailable */ }
  }

  setName(name: string) {
    this.nameInput.value = name
  }

  setMapNames(names: readonly string[], selected?: string) {
    this.mapSelect.replaceChildren(...names.map(name => new Option(name, name, false, name === selected)))
  }

  setStatus(text: string) {
    this.status.textContent = text
  }

  /**
   * Show the single selected piece's fields; with several selected, how many (and Delete); with
   * none, "None". Rebuilt only when the kind changes or on `undefined`.
   */
  showPiece(piece: MapPiece | undefined, selectedCount: number) {
    if (!piece) {
      const text = selectedCount > 1 ? `${selectedCount} pieces` : 'None'
      if (this.pieceFields.dataset.kind === 'none' && this.pieceFields.firstChild?.textContent === text) return
      const label = Object.assign(document.createElement('div'), { textContent: text })
      this.pieceFields.replaceChildren(
        label,
        ...(selectedCount > 1 ? [row(button('Delete', () => this.actions.deleteSelected()))] : []),
      )
      this.pieceFields.dataset.kind = 'none'
      return
    }
    const names = piece.kind === 'straight' ? STRAIGHT_FIELDS : piece.kind === 'corner' ? CORNER_FIELDS : ROAD_FIELDS
    if (this.pieceFields.dataset.kind !== piece.kind) {
      this.pieceFields.dataset.kind = piece.kind
      this.pieceFields.replaceChildren(
        ...names.map(name => row(this.numberField(name))),
        row(button('Delete', () => this.actions.deleteSelected())),
      )
    }
    const pose = { x: round(piece.x), y: round(piece.y), heading: degrees(piece.heading) }
    const values: PieceFields = piece.kind === 'straight' ? { ...pose, length: round(piece.length) }
      : piece.kind === 'corner' ? { ...pose, radius: round(piece.radius), turn: degrees(piece.turn) }
        : { ...pose, lanes: roadLanes(piece)[0], endLanes: roadLanes(piece)[1] }
    this.setFieldValues(names, values)
  }

  /** Show the selected building's fields (rebuilt only when it wasn't a building shown before). */
  showBuilding(building: MapBuilding) {
    if (this.pieceFields.dataset.kind !== 'building') {
      this.pieceFields.dataset.kind = 'building'
      this.pieceFields.replaceChildren(
        ...BUILDING_FIELDS.map(name => row(this.numberField(name))),
        row(button('Delete', () => this.actions.deleteSelected())),
      )
    }
    const values: PieceFields = {
      x: round(building.x), y: round(building.y), width: round(building.width), height: round(building.height),
      angle: degrees(building.angle),
    }
    this.setFieldValues(BUILDING_FIELDS, values)
  }

  private setFieldValues(names: readonly (keyof PieceFields)[], values: PieceFields) {
    for (const name of names) {
      const input = this.pieceFields.querySelector<HTMLInputElement>(`input[name="${name}"]`)
      // (Not the field being typed in)
      if (input && document.activeElement !== input) input.value = String(values[name])
    }
  }

  private numberField(name: keyof PieceFields): HTMLLabelElement {
    const label = document.createElement('label')
    Object.assign(label.style, { display: 'flex', justifyContent: 'space-between', alignItems: 'center', width: '100%' })
    label.append(FIELD_LABELS[name])
    const input = document.createElement('input')
    input.type = 'number'
    input.name = name
    if (LANE_FIELDS.includes(name)) Object.assign(input, { step: String(LANE_STEP), min: String(MIN_LANES), max: String(MAX_LANES) })
    else input.step = 'any'
    Object.assign(input.style, htmlInputStyle, { width: '160px', height: '36px', font: `20px ${FONT_FAMILY}` })
    input.addEventListener('change', () => {
      const value = Number(input.value)
      if (input.value !== '' && Number.isFinite(value)) this.actions.editSelected({ [name]: value })
    })
    label.appendChild(input)
    return label
  }
}
