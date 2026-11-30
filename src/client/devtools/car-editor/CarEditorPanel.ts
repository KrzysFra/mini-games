import { FONT_FAMILY, htmlInputStyle } from '@core/ui'
import type { PlayerColors } from '@shared/player-colors'
import { button, heading, row, TestCarsPanel, type TestCarsPanelActions } from './TestCarsPanel'

/** The editor's modes: the design view's two, and the test drive's waypoint test cars. */
export type EditMode = 'physics' | 'shapes' | 'testCars'

/** A number field: its key (`CarEditor.fieldValue` / `setField`), label and scrub / arrow step. */
export interface NumberField {
  key: string
  label: string
  step: number
}

/** What the selection's section of the panel shows. */
export type SelectionKind = 'none' | 'axle' | 'hitch' | 'kingpin' | 'rect' | 'line' | 'polygon'

/** What's being edited: a design, or a combination (a car towing a trailer, `CarCombinationSpec`). */
export type DocumentKind = 'design' | 'combination'

/** A row of the object list (the mode's axles and coupling points, or shapes). */
export interface ObjectRow {
  label: string
  selected: boolean
}

/** What the panel asks the editor to do. */
export interface CarEditorPanelActions {
  setMode(mode: EditMode): void
  fieldValue(key: string): number | string | boolean | undefined
  /** A field's new value; `live` = while scrubbing (one undo step per scrub, `beginEdit` first). */
  setField(key: string, value: number | string | boolean, live?: boolean): void
  beginEdit(): void
  setPreviewColors(colors: PlayerColors): void
  setTestMap(name: string): void
  testCars: TestCarsPanelActions
  addAxle(): void
  addHitch(): void
  addKingpin(): void
  /** Select the object list's row `index`. */
  selectObject(index: number): void
  addShape(kind: 'rect' | 'line' | 'polygon'): void
  /** For the selection: 'delete', 'up', 'down', 'duplicate', 'mirror'. */
  selectionAction(action: 'delete' | 'up' | 'down' | 'duplicate' | 'mirror'): void
  newDesign(): void
  newCombination(): void
  /** Edit (load) the combination's car or trailer design. */
  editPart(part: 'car' | 'trailer'): void
  load(name: string): void
  save(name: string): void
}

const PANEL_WIDTH = 400
/** Remembers whether the panel is collapsed (per browser, failure-safe). */
const COLLAPSED_KEY = 'car-editor.panelCollapsed'
/** Scrubbing: screen pixels of mouse movement per step. */
const SCRUB_PX = 4

export const CAR_FIELDS: NumberField[] = [
  { key: 'length', label: 'length', step: 1 },
  { key: 'width', label: 'width', step: 1 },
  { key: 'density', label: 'density', step: 0.0001 },
  { key: 'comX', label: 'center of mass x', step: 0.5 },
  { key: 'comY', label: 'center of mass y', step: 0.5 },
  { key: 'topSpeed', label: 'top speed px/s', step: 5 },
]
const AXLE_FIELDS: NumberField[] = [
  { key: 'axle.x', label: 'x', step: 0.5 },
  { key: 'axle.staticFriction', label: 'static friction', step: 0.01 },
  { key: 'axle.friction', label: 'friction (sliding)', step: 0.01 },
  { key: 'axle.steerAngle', label: 'steering angle °', step: 1 },
  { key: 'axle.power', label: 'motor power', step: 0.001 },
]
const RECT_FIELDS: NumberField[] = [
  { key: 'shape.x', label: 'x', step: 0.5 },
  { key: 'shape.y', label: 'y', step: 0.5 },
  { key: 'shape.w', label: 'width', step: 0.5 },
  { key: 'shape.h', label: 'height', step: 0.5 },
  { key: 'shape.angle', label: 'angle °', step: 1 },
]
const LINE_FIELDS: NumberField[] = [
  { key: 'shape.x1', label: 'x1', step: 0.5 },
  { key: 'shape.y1', label: 'y1', step: 0.5 },
  { key: 'shape.x2', label: 'x2', step: 0.5 },
  { key: 'shape.y2', label: 'y2', step: 0.5 },
]
const HITCH_X: NumberField = { key: 'hitch.x', label: 'x', step: 0.5 }
const KINGPIN_X: NumberField = { key: 'kingpin.x', label: 'x', step: 0.5 }
const MAX_SWING: NumberField = { key: 'combo.maxAngle', label: 'max swing °', step: 1 }
const STROKE_WIDTH: NumberField = { key: 'shape.strokeWidth', label: 'stroke width', step: 0.1 }
const SLOT_OPTIONS: [string, string][] = [['', 'none'], ['border', 'border'], ['main', 'main'], ['accent', 'accent']]

const hex = (color: number) => `#${color.toString(16).padStart(6, '0')}`

const round = (value: number) => Math.round(value * 10000) / 10000

/**
 * The car editor's HTML side panel (right edge, over the game, in its DOM container; collapses to a
 * tab): the mode tabs, the test drive's map, then either the Test cars mode's part (`TestCarsPanel`) or the design's file (name, Save / New / Load), the preview colors, the
 * car's numbers, the selected axle's or shape's numbers and buttons. A
 * plain view: it reports what the user does to `actions` and shows the values `actions.fieldValue`
 * gives (`refresh`). A number field's label can be dragged left / right to scrub its value.
 */
export class CarEditorPanel {
  readonly element: HTMLDivElement
  private body: HTMLDivElement
  private collapseTab: HTMLButtonElement
  private modeTabs: Record<EditMode, HTMLButtonElement>
  private modeRow: HTMLDivElement
  private nameInput: HTMLInputElement
  private designSelect: HTMLSelectElement
  private mapSelect: HTMLSelectElement
  /** The test map's heading and picker: in the design modes above the help, in Test cars mode at the top. */
  private arenaBlock: HTMLDivElement
  private designHelp: HTMLDivElement
  private status: HTMLDivElement
  private axleSection: HTMLDivElement
  private shapeSection: HTMLDivElement
  private selectionFields: HTMLDivElement
  private selectionKind: SelectionKind | undefined
  /** The mode's objects (click selects), under its add buttons. */
  private objectList: HTMLDivElement
  /** A design's fields, and a combination's (one of the two shows). */
  private designFields: HTMLDivElement
  private combinationFields: HTMLDivElement
  private combinationStatus: HTMLDivElement
  private documentKind: DocumentKind = 'design'
  private colorInputs: Record<keyof PlayerColors, HTMLInputElement>
  /** The design modes' part of the panel, and the Test cars mode's. */
  private designPart: HTMLDivElement
  readonly testCars: TestCarsPanel
  /** Every number / select / checkbox field shown, by key (for `refresh`). */
  private fields = new Map<string, HTMLInputElement | HTMLSelectElement>()

  /** `hitchNames` / `kingpinNames`: the saved designs with a hitch / a kingpin (a combination's car / trailer). */
  constructor(
    container: HTMLElement, private actions: CarEditorPanelActions, colors: PlayerColors, mapNames: readonly string[], map: string,
    hitchNames: readonly string[], kingpinNames: readonly string[],
  ) {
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
      padding: '14px 18px', display: 'flex', flexDirection: 'column', gap: '8px', overflowY: 'auto',
      background: 'rgba(38, 43, 45, 0.94)', color: '#ffffff', font: `18px ${FONT_FAMILY}`, pointerEvents: 'auto',
    })

    const title = document.createElement('div')
    title.textContent = 'car editor'
    title.style.font = `bold 26px ${FONT_FAMILY}`

    this.modeTabs = {
      physics: button('Body & axles', () => this.actions.setMode('physics')),
      shapes: button('Shapes', () => this.actions.setMode('shapes')),
      testCars: button('Test cars', () => this.actions.setMode('testCars')),
    }
    this.modeRow = row(this.modeTabs.physics, this.modeTabs.shapes, this.modeTabs.testCars)

    this.nameInput = document.createElement('input')
    this.nameInput.placeholder = 'car name (a-z 0-9 - _)'
    Object.assign(this.nameInput.style, htmlInputStyle, { width: '100%', height: '38px', font: `18px ${FONT_FAMILY}` })
    this.nameInput.addEventListener('input', () => {
      this.nameInput.value = this.nameInput.value.toLowerCase().replace(/[^a-z0-9_-]/g, '')
    })
    this.designSelect = document.createElement('select')
    Object.assign(this.designSelect.style, htmlInputStyle, { flex: '1', height: '38px', font: `18px ${FONT_FAMILY}` })
    this.status = document.createElement('div')
    Object.assign(this.status.style, { minHeight: '22px', color: '#e0c068' })

    const colorRow = row()
    this.colorInputs = {} as Record<keyof PlayerColors, HTMLInputElement>
    for (const part of ['border', 'main', 'accent'] as const) {
      const label = document.createElement('label')
      Object.assign(label.style, { display: 'flex', gap: '4px', alignItems: 'center' })
      const input = document.createElement('input')
      input.type = 'color'
      input.value = hex(colors[part])
      Object.assign(input.style, { width: '44px', height: '30px', padding: '0', border: '2px solid #000000', cursor: 'pointer' })
      input.addEventListener('input', () => this.actions.setPreviewColors(this.previewColors()))
      label.append(part, input)
      colorRow.append(label)
      this.colorInputs[part] = input
    }

    const carFields = document.createElement('div')
    Object.assign(carFields.style, { display: 'flex', flexDirection: 'column', gap: '4px' })
    carFields.append(...CAR_FIELDS.map(field => this.numberField(field)))

    this.axleSection = document.createElement('div')
    Object.assign(this.axleSection.style, { display: 'flex', flexDirection: 'column', gap: '6px' })
    this.axleSection.append(heading('Axles & coupling'), row(
      button('+ Axle', () => this.actions.addAxle()),
      button('+ Hitch', () => this.actions.addHitch()),
      button('+ Kingpin', () => this.actions.addKingpin()),
    ))
    this.shapeSection = document.createElement('div')
    Object.assign(this.shapeSection.style, { display: 'flex', flexDirection: 'column', gap: '6px' })
    this.shapeSection.append(heading('Shapes'), row(
      button('+ Rect', () => this.actions.addShape('rect')),
      button('+ Line', () => this.actions.addShape('line')),
      button('+ Polygon', () => this.actions.addShape('polygon')),
    ))
    this.objectList = document.createElement('div')
    Object.assign(this.objectList.style, { display: 'flex', flexDirection: 'column', gap: '2px' })
    this.selectionFields = document.createElement('div')
    Object.assign(this.selectionFields.style, { display: 'flex', flexDirection: 'column', gap: '4px' })

    // A combination: which car tows which trailer, how far it swings
    this.combinationStatus = document.createElement('div')
    Object.assign(this.combinationStatus.style, { minHeight: '22px', color: '#e0c068' })
    const options = (names: readonly string[]): [string, string][] => names.map(name => [name, name])
    this.combinationFields = document.createElement('div')
    Object.assign(this.combinationFields.style, { display: 'flex', flexDirection: 'column', gap: '4px' })
    this.combinationFields.append(
      heading('Combination'),
      this.slotField('combo.car', 'car (hitch)', options(hitchNames)),
      this.slotField('combo.trailer', 'trailer (kingpin)', options(kingpinNames)),
      this.numberField(MAX_SWING),
      row(button('Edit car', () => this.actions.editPart('car')), button('Edit trailer', () => this.actions.editPart('trailer'))),
      this.combinationStatus,
    )

    this.mapSelect = document.createElement('select')
    Object.assign(this.mapSelect.style, htmlInputStyle, { flex: '1', height: '38px', font: `18px ${FONT_FAMILY}` })
    this.mapSelect.replaceChildren(...mapNames.map(name => new Option(name, name, false, name === map)))
    this.mapSelect.addEventListener('change', () => this.actions.setTestMap(this.mapSelect.value))

    const help = document.createElement('div')
    help.innerHTML = [
      'The design view (top left) and the test drive (behind it) run together: Gamepad 1 drives the car as it is being designed, Start puts it back on the spawn. In the design view the mouse wheel zooms, right or middle drag pans, F resets the view; drag its bottom right corner to resize it, the ◂ button collapses it. Ctrl+Z / Ctrl+Y undo / redo, H hides this panel.',
      '<b>Body & axles</b> (1): drag the dashed body\'s edges and corners to resize it (whole pixels, it stays centered), drag the center of mass (the quartered circle). Drag an axle along the car; drag the handle off its wheel to set the steering angle (to the left side: the wheels turn against the stick, for rear steering), click the steering wheel icon above it to turn steering on / off, drag the tip of the orange arrow to set its motor power. Delete removes the selected axle.',
      'The list under the buttons has every axle and coupling point (Body & axles) or shape (Shapes): click one to select it.',
      '<b>Coupling</b>: + Hitch gives the car a hitch (purple ring, on its rear axle: a fifth wheel), + Kingpin makes it a trailer (purple diamond: its coupling point, in place of a front axle). Drag them along the car (they snap onto axles; Alt: freely).',
      '<b>Combinations</b> (New combination): one drivable unit, a car with a hitch towing a trailer with a kingpin (both saved designs), the trailer drawn over the car. Drag the purple wedge\'s edges (Shift: 15° steps) or type "max swing" for how far the trailer may swing either way. The two never collide; the trailer has no engine and brakes with its car. Edit car / Edit trailer load that design.',
      '<b>Shapes</b> (2): click a shape to select it, drag to move it. Drag its points: a rect\'s corners resize it, the handle off its front turns it (Shift: 15° steps); a polygon\'s vertices move, dragging an edge\'s middle adds a point, Alt+click a point removes it. Click the swatches above it to cycle its fill / outline color (none, border, main, accent). Points snap to half pixels; hold Alt to drag freely. Arrows nudge (Shift: 1), PageUp / PageDown change the drawing order, Ctrl+D duplicates, Ctrl+M adds a mirrored copy, Delete removes.',
      'Number labels can be dragged left / right to change their value.',
      '<b>Test cars</b> (3): see that mode.',
    ].join('<br><br>')
    Object.assign(help.style, { font: `16px ${FONT_FAMILY}`, color: '#9fb3bb', lineHeight: '1.3' })

    this.designFields = document.createElement('div')
    Object.assign(this.designFields.style, { display: 'flex', flexDirection: 'column', gap: '8px' })
    this.designFields.append(carFields, this.axleSection, this.shapeSection, this.objectList, this.selectionFields)

    this.testCars = new TestCarsPanel(this.actions.testCars)
    this.designPart = document.createElement('div')
    Object.assign(this.designPart.style, { display: 'flex', flexDirection: 'column', gap: '8px' })
    this.designPart.append(
      heading('Car'),
      this.nameInput,
      row(button('Save', () => this.actions.save(this.nameInput.value)), button('New', () => this.actions.newDesign()),
        button('New combination', () => this.actions.newCombination())),
      row(this.designSelect, button('Load', () => this.designSelect.value && this.actions.load(this.designSelect.value))),
      this.status,
      heading('Preview colors'),
      colorRow,
      this.designFields,
      this.combinationFields,
      help,
    )
    this.designHelp = help
    this.arenaBlock = document.createElement('div')
    Object.assign(this.arenaBlock.style, { display: 'flex', flexDirection: 'column', gap: '8px' })
    this.arenaBlock.append(heading('Test arena'), row(this.mapSelect))
    this.body.append(title, this.modeRow, this.designPart, this.testCars.element)
    this.element.append(this.collapseTab, this.body)
    container.appendChild(this.element)
    let collapsed = false
    try { collapsed = localStorage.getItem(COLLAPSED_KEY) === '1' } catch { /* storage unavailable */ }
    this.setCollapsed(collapsed)
  }

  /** Whether a field of the panel has the keyboard (the editor's keys are off then). */
  get typing(): boolean {
    const active = document.activeElement
    return (active instanceof HTMLInputElement || active instanceof HTMLSelectElement) && this.element.contains(active)
      && !(active instanceof HTMLInputElement && (active.type === 'checkbox' || active.type === 'color'))
  }

  get collapsed(): boolean {
    return this.body.style.display === 'none'
  }

  toggle() {
    this.setCollapsed(!this.collapsed)
  }

  private setCollapsed(collapsed: boolean) {
    this.body.style.display = collapsed ? 'none' : 'flex'
    this.collapseTab.textContent = collapsed ? '◀' : '▶'
    this.collapseTab.title = collapsed ? 'Show the panel (H)' : 'Hide the panel (H)'
    if (collapsed && this.typing) (document.activeElement as HTMLElement).blur()
    try { localStorage.setItem(COLLAPSED_KEY, collapsed ? '1' : '0') } catch { /* storage unavailable */ }
  }

  previewColors(): PlayerColors {
    const read = (part: keyof PlayerColors) => parseInt(this.colorInputs[part].value.slice(1), 16)
    return { border: read('border'), main: read('main'), accent: read('accent') }
  }

  setName(name: string) {
    this.nameInput.value = name
  }

  get name(): string {
    return this.nameInput.value
  }

  setDesignNames(names: readonly string[], selected?: string) {
    this.designSelect.replaceChildren(...names.map(name => new Option(name, name, false, name === selected)))
  }

  /** Show this test map as picked (a setup loaded on its map). */
  setTestMapName(name: string) {
    this.mapSelect.value = name
  }

  setStatus(text: string) {
    this.status.textContent = text
  }

  /** Highlight the mode; its part of the panel is shown (test cars, or the design with its axles or shapes section). */
  setMode(mode: EditMode) {
    const highlight = (element: HTMLButtonElement, on: boolean) => {
      element.style.background = on ? '#3a8f5c' : '#4a5357'
      element.style.outline = on ? '2px solid #e0c068' : 'none'
    }
    highlight(this.modeTabs.physics, mode === 'physics')
    highlight(this.modeTabs.shapes, mode === 'shapes')
    highlight(this.modeTabs.testCars, mode === 'testCars')
    this.designPart.style.display = mode === 'testCars' ? 'none' : 'flex'
    this.testCars.element.style.display = mode === 'testCars' ? 'flex' : 'none'
    if (mode === 'testCars') this.testCars.element.before(this.arenaBlock)
    else this.designHelp.before(this.arenaBlock)
    this.axleSection.style.display = mode === 'physics' ? 'flex' : 'none'
    this.shapeSection.style.display = mode === 'shapes' ? 'flex' : 'none'
    this.showDocument()
  }

  /** A design or a combination is being edited: its fields show (a combination has no Shapes mode). */
  setDocumentKind(kind: DocumentKind) {
    this.documentKind = kind
    this.showDocument()
  }

  private showDocument() {
    const combination = this.documentKind === 'combination'
    this.designFields.style.display = combination ? 'none' : 'flex'
    this.combinationFields.style.display = combination ? 'flex' : 'none'
    this.modeTabs.physics.textContent = combination ? 'Combination' : 'Body & axles'
    this.modeTabs.shapes.style.display = combination ? 'none' : ''
    this.nameInput.placeholder = combination ? 'combination name (a-z 0-9 - _)' : 'car name (a-z 0-9 - _)'
  }

  /** Why the combination can't be driven ('' = it can). */
  setCombinationStatus(text: string) {
    this.combinationStatus.textContent = text
  }

  /** The mode's objects, as rows to click. */
  showObjects(rows: readonly ObjectRow[]) {
    this.objectList.replaceChildren(...rows.map((object, i) => {
      const item = row()
      item.textContent = object.label
      Object.assign(item.style, {
        padding: '3px 6px', cursor: 'pointer', flexWrap: 'nowrap', userSelect: 'none', whiteSpace: 'nowrap', overflow: 'hidden',
        background: object.selected ? '#3a8f5c' : 'rgba(0, 0, 0, 0.2)', outline: object.selected ? '2px solid #e0c068' : 'none',
      })
      item.addEventListener('click', () => this.actions.selectObject(i))
      return item
    }))
  }

  /** Show the selected axle's or shape's fields (rebuilt when the kind changes), then every field's value. */
  showSelection(kind: SelectionKind, label: string) {
    if (kind !== this.selectionKind) {
      this.selectionKind = kind
      const selectionKey = (key: string) => ['axle.', 'shape.', 'hitch.', 'kingpin.'].some(prefix => key.startsWith(prefix))
      for (const key of [...this.fields.keys()]) if (selectionKey(key)) this.fields.delete(key)
      const title = heading(label)
      title.dataset.role = 'label'
      const children: HTMLElement[] = []
      const action = (text: string, name: Parameters<CarEditorPanelActions['selectionAction']>[0], color?: string) =>
        button(text, () => this.actions.selectionAction(name), color)
      if (kind === 'axle') {
        children.push(title, ...AXLE_FIELDS.slice(0, 3).map(f => this.numberField(f)), this.checkboxField('axle.steers', 'steers'),
          ...AXLE_FIELDS.slice(3).map(f => this.numberField(f)), row(action('Delete', 'delete', '#a04040')))
      } else if (kind === 'hitch' || kind === 'kingpin') {
        children.push(title, this.numberField(kind === 'hitch' ? HITCH_X : KINGPIN_X), row(action('Delete', 'delete', '#a04040')))
      } else if (kind !== 'none') {
        const numbers = kind === 'rect' ? RECT_FIELDS : kind === 'line' ? LINE_FIELDS : []
        children.push(
          title,
          ...(kind === 'line' ? [] : [this.slotField('shape.fill', 'fill')]),
          this.slotField('shape.stroke', 'outline'),
          this.numberField(STROKE_WIDTH),
          ...numbers.map(f => this.numberField(f)),
          row(action('Up', 'up'), action('Down', 'down'), action('Duplicate', 'duplicate'), action('Mirror', 'mirror')),
          row(action('Delete', 'delete', '#a04040')),
        )
      } else {
        children.push(title)
      }
      this.selectionFields.replaceChildren(...children)
    }
    const title = this.selectionFields.querySelector<HTMLElement>('[data-role="label"]')
    if (title) title.textContent = label
    this.refresh()
  }

  /** Show every field's current value (not the one being typed in). */
  refresh() {
    for (const [key, input] of this.fields) {
      if (document.activeElement === input && input instanceof HTMLInputElement && input.type === 'number') continue
      const value = this.actions.fieldValue(key)
      if (input instanceof HTMLInputElement && input.type === 'checkbox') input.checked = value === true
      else if (input instanceof HTMLSelectElement) input.value = typeof value === 'string' ? value : ''
      else input.value = typeof value === 'number' ? String(round(value)) : ''
    }
  }

  private fieldRow(labelText: string, input: HTMLElement): { label: HTMLLabelElement, name: HTMLSpanElement } {
    const label = document.createElement('label')
    Object.assign(label.style, { display: 'flex', justifyContent: 'space-between', alignItems: 'center', width: '100%' })
    const name = document.createElement('span')
    name.textContent = labelText
    label.append(name, input)
    return { label, name }
  }

  private numberField(field: NumberField): HTMLLabelElement {
    const input = document.createElement('input')
    input.type = 'number'
    input.step = String(field.step)
    Object.assign(input.style, htmlInputStyle, { width: '150px', height: '32px', font: `18px ${FONT_FAMILY}` })
    input.addEventListener('change', () => {
      const value = Number(input.value)
      if (input.value !== '' && Number.isFinite(value)) this.actions.setField(field.key, value)
      this.refresh()
    })
    const { label, name } = this.fieldRow(field.label, input)
    // Scrub: drag the label left / right (one undo step per drag)
    Object.assign(name.style, { cursor: 'ew-resize', userSelect: 'none' })
    name.addEventListener('mousedown', down => {
      down.preventDefault()
      const start = this.actions.fieldValue(field.key)
      if (typeof start !== 'number') return
      this.actions.beginEdit()
      const move = (event: MouseEvent) => {
        const steps = Math.round((event.clientX - down.clientX) / SCRUB_PX) * (event.shiftKey ? 10 : 1)
        this.actions.setField(field.key, round(start + steps * field.step), true)
        this.refresh()
      }
      const up = () => {
        window.removeEventListener('mousemove', move)
        window.removeEventListener('mouseup', up)
      }
      window.addEventListener('mousemove', move)
      window.addEventListener('mouseup', up)
    })
    this.fields.set(field.key, input)
    return label
  }

  private checkboxField(key: string, text: string): HTMLLabelElement {
    const input = document.createElement('input')
    input.type = 'checkbox'
    Object.assign(input.style, { width: '24px', height: '24px', cursor: 'pointer' })
    input.addEventListener('change', () => {
      this.actions.setField(key, input.checked)
      input.blur()
    })
    this.fields.set(key, input)
    return this.fieldRow(text, input).label
  }

  private slotField(key: string, text: string, options: [string, string][] = SLOT_OPTIONS): HTMLLabelElement {
    const select = document.createElement('select')
    Object.assign(select.style, htmlInputStyle, { width: '150px', height: '32px', font: `18px ${FONT_FAMILY}` })
    select.replaceChildren(...options.map(([value, name]) => new Option(name, value)))
    select.addEventListener('change', () => {
      this.actions.setField(key, select.value)
      select.blur()
    })
    this.fields.set(key, select)
    return this.fieldRow(text, select).label
  }
}
