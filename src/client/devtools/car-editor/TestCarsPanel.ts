import { FONT_FAMILY, htmlInputStyle } from '@core/ui'
import { CAR_DESIGN_NAMES } from '@shared/games/cars/designs'
import type { PlayerColors } from '@shared/player-colors'
import type { TestCarRow } from './TestCars'

/** The test cars' panel buttons. */
export type TestCarsAction = 'play' | 'reset' | 'add' | 'delete' | 'popWaypoint' | 'clear'

/** What the test cars' part of the panel asks the editor to do. */
export interface TestCarsPanelActions {
  action(action: TestCarsAction): void
  /** Select car `index` (alone, or with `toggle` = Ctrl added to / taken out of the selection). */
  select(index: number, toggle: boolean): void
  /** The selected cars' design ('' = the one being edited). */
  setDesign(name: string): void
  /** One of the selected cars' colors. */
  setColor(part: keyof PlayerColors, color: number): void
  saveSetup(name: string): void
  loadSetup(name: string): void
}

/** What it shows: play state, the cars (list), the primary selected one. */
export interface TestCarsView {
  playing: boolean
  /** Waiting for the click that places a new car. */
  placing: boolean
  cars: TestCarRow[]
  primary?: number
}

/** A saved setup in the load list. */
export interface SetupEntry {
  name: string
  map: string
}

const hex = (color: number) => `#${color.toString(16).padStart(6, '0')}`

/** A button that works with the mouse (the game's own HTML buttons are gamepad only). */
export function button(label: string, onClick: () => void, color = '#3a8f5c'): HTMLButtonElement {
  const element = document.createElement('button')
  element.type = 'button'
  element.textContent = label
  Object.assign(element.style, {
    height: '36px', padding: '0 12px', font: `18px ${FONT_FAMILY}`, color: '#ffffff', background: color,
    border: '3px solid #000000', cursor: 'pointer',
  })
  element.addEventListener('click', () => {
    element.blur()
    onClick()
  })
  return element
}

export function row(...children: HTMLElement[]): HTMLDivElement {
  const element = document.createElement('div')
  Object.assign(element.style, { display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' })
  element.append(...children)
  return element
}

export function heading(text: string): HTMLDivElement {
  const element = document.createElement('div')
  element.textContent = text
  Object.assign(element.style, { font: `bold 22px ${FONT_FAMILY}`, marginTop: '8px' })
  return element
}

const column = (...children: HTMLElement[]) => {
  const element = document.createElement('div')
  Object.assign(element.style, { display: 'flex', flexDirection: 'column', gap: '6px' })
  element.append(...children)
  return element
}

/** A car's three colors as a small square: border = outline, main = fill, accent = center dot. */
function swatch(colors: PlayerColors): HTMLDivElement {
  const square = document.createElement('div')
  Object.assign(square.style, {
    width: '22px', height: '22px', boxSizing: 'border-box', border: `4px solid ${hex(colors.border)}`, background: hex(colors.main),
    display: 'flex', alignItems: 'center', justifyContent: 'center', flex: 'none',
  })
  const dot = document.createElement('div')
  Object.assign(dot.style, { width: '6px', height: '6px', borderRadius: '50%', background: hex(colors.accent) })
  square.append(dot)
  return square
}

/**
 * The car editor panel's Test cars mode: setups (name, Save; saved ones with their map, Load), play /
 * pause, reset, add, clear, the list of cars (click selects, Ctrl+click adds to / takes out of the
 * selection), and the selection's colors, design, remove last waypoint, delete.
 */
export class TestCarsPanel {
  readonly element: HTMLDivElement
  private setupName: HTMLInputElement
  private setupSelect: HTMLSelectElement
  private setupStatus: HTMLDivElement
  private playButton: HTMLButtonElement
  private addButton: HTMLButtonElement
  private status: HTMLDivElement
  private list: HTMLDivElement
  private selected: HTMLDivElement
  private selectedTitle: HTMLDivElement
  private design: HTMLSelectElement
  private colorInputs = {} as Record<keyof PlayerColors, HTMLInputElement>

  constructor(private actions: TestCarsPanelActions) {
    this.setupName = document.createElement('input')
    this.setupName.placeholder = 'setup name (a-z A-Z 0-9 - _)'
    Object.assign(this.setupName.style, htmlInputStyle, { width: '100%', height: '38px', font: `18px ${FONT_FAMILY}` })
    this.setupName.addEventListener('input', () => {
      this.setupName.value = this.setupName.value.replace(/[^a-zA-Z0-9_-]/g, '')
    })
    this.setupSelect = document.createElement('select')
    Object.assign(this.setupSelect.style, htmlInputStyle, { flex: '1', height: '38px', font: `18px ${FONT_FAMILY}` })
    this.setupStatus = document.createElement('div')
    Object.assign(this.setupStatus.style, { minHeight: '22px', color: '#e0c068' })

    this.playButton = button('▶ Play', () => this.actions.action('play'))
    this.addButton = button('+ Car', () => this.actions.action('add'))
    this.status = document.createElement('div')
    Object.assign(this.status.style, { color: '#9fb3bb' })
    this.list = column()
    this.list.style.gap = '2px'

    this.design = document.createElement('select')
    Object.assign(this.design.style, htmlInputStyle, { flex: '1', height: '32px', font: `18px ${FONT_FAMILY}` })
    this.design.replaceChildren(new Option('design being edited', ''), ...CAR_DESIGN_NAMES.map(name => new Option(name, name)))
    this.design.addEventListener('change', () => {
      this.actions.setDesign(this.design.value)
      this.design.blur()
    })
    const colorRow = row()
    for (const part of ['border', 'main', 'accent'] as const) {
      const label = document.createElement('label')
      Object.assign(label.style, { display: 'flex', gap: '4px', alignItems: 'center' })
      const input = document.createElement('input')
      input.type = 'color'
      Object.assign(input.style, { width: '44px', height: '30px', padding: '0', border: '2px solid #000000', cursor: 'pointer' })
      input.addEventListener('input', () => this.actions.setColor(part, parseInt(input.value.slice(1), 16)))
      label.append(part, input)
      colorRow.append(label)
      this.colorInputs[part] = input
    }
    this.selectedTitle = heading('')
    this.selected = column(
      this.selectedTitle,
      colorRow,
      row(this.design),
      row(button('Remove last waypoint', () => this.actions.action('popWaypoint')),
        button('Delete', () => this.actions.action('delete'), '#a04040')),
    )

    const help = document.createElement('div')
    help.innerHTML = [
      '<b>Test cars</b> (3): + Car, then click the arena to place one (its start). Click a car (here or on the arena) to select it, Ctrl+click to add it to the selection or take it out; Ctrl+A selects all, Escape none. Only the selected cars\' routes show. Click the arena to add a waypoint to the last selected car, drag a point to move it, drag the middle dot of a leg to insert one, Alt+click a waypoint to remove it; Delete removes the selected cars.',
      'Each drives like an easy CPU to its waypoints in turn and back to its start, round and round. Play / Pause (paused: they brake), Reset puts them back on their starts (Gamepad 1\'s car stays). A setup is saved with the test map it was made on, and loading it switches to that map.',
    ].join('<br><br>')
    Object.assign(help.style, { font: `16px ${FONT_FAMILY}`, color: '#9fb3bb', lineHeight: '1.3' })

    this.element = column(
      heading('Setup'),
      this.setupName,
      row(button('Save', () => this.actions.saveSetup(this.setupName.value))),
      row(this.setupSelect, button('Load', () => this.setupSelect.value && this.actions.loadSetup(this.setupSelect.value))),
      this.setupStatus,
      heading('Test cars'),
      row(this.playButton, button('Reset', () => this.actions.action('reset')), this.addButton,
        button('Clear all', () => this.actions.action('clear'), '#a04040')),
      this.status,
      this.list,
      this.selected,
      help,
    )
  }

  setSetupName(name: string) {
    this.setupName.value = name
  }

  setSetupStatus(text: string) {
    this.setupStatus.textContent = text
  }

  /** The saved setups, each with its map. */
  setSetups(setups: readonly SetupEntry[], selected?: string) {
    this.setupSelect.replaceChildren(...setups.map(({ name, map }) => new Option(`${name} (${map})`, name, false, name === selected)))
  }

  show(view: TestCarsView) {
    this.playButton.textContent = view.playing ? '❚❚ Pause' : '▶ Play'
    this.addButton.style.outline = view.placing ? '2px solid #e0c068' : 'none'
    const count = view.cars.length
    const selectedCount = view.cars.filter(car => car.selected).length
    this.status.textContent = view.placing ? 'Click the arena to place the car'
      : count === 0 ? 'No test cars: + Car to add one' : `${count} car${count === 1 ? '' : 's'}, ${selectedCount} selected`

    this.list.replaceChildren(...view.cars.map((car, i) => {
      const item = row(swatch(car.colors))
      const text = document.createElement('span')
      text.textContent = `Car ${i + 1} · ${car.waypoints} waypoint${car.waypoints === 1 ? '' : 's'} · ${car.design || 'design being edited'}`
      item.append(text)
      Object.assign(item.style, {
        padding: '3px 6px', cursor: 'pointer', flexWrap: 'nowrap', userSelect: 'none',
        background: car.selected ? (i === view.primary ? '#3a8f5c' : '#2f6b48') : 'rgba(0, 0, 0, 0.2)',
        outline: i === view.primary ? '2px solid #e0c068' : 'none',
      })
      item.addEventListener('click', event => this.actions.select(i, event.ctrlKey || event.metaKey))
      return item
    }))

    const primary = view.primary === undefined ? undefined : view.cars[view.primary]
    this.selected.style.display = primary ? 'flex' : 'none'
    if (primary) {
      this.selectedTitle.textContent = selectedCount > 1 ? `${selectedCount} cars (Car ${view.primary + 1} last)` : `Car ${view.primary + 1}`
      if (document.activeElement !== this.design) this.design.value = primary.design
      for (const part of ['border', 'main', 'accent'] as const) {
        if (document.activeElement !== this.colorInputs[part]) this.colorInputs[part].value = hex(primary.colors[part])
      }
    }
  }

}
