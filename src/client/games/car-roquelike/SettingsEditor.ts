import { KIND_LIST, OBSTACLE_CHANCE, OBSTACLE_KINDS, OBSTACLE_SEGMENT, type ObstacleKind } from '@shared/games/car-roquelike/obstacles'
import {
  MAX_WEIGHT, MAX_WEIGHT_DISTANCE, MAX_WEIGHT_ROWS, parseCarSettings, sanitizeCarSettings, type CarRoquelikeSettings,
} from '@shared/games/car-roquelike/settings'
import type { SettingsControl, SettingsEditor } from '../settings'
import { FONT_FAMILY, createHtmlButton, htmlInputStyle } from '@core/ui'

type Row = CarRoquelikeSettings['obstacleWeights'][number]

/** Distance a new row starts after the last one. */
const NEW_ROW_DISTANCE = 11250

interface RowView {
  tr: HTMLTableRowElement
  startsAt: HTMLTableCellElement
  distance: NumberField
  weights: Record<ObstacleKind, NumberField>
  remove: HTMLButtonElement
}

/** A drawn number box and the value it shows. */
interface NumberField {
  element: HTMLDivElement
  value: number
  max: number
}

/** The number boxes: the look of `htmlInputStyle`, the number on the right. */
const FIELD_STYLE: Partial<CSSStyleDeclaration> = {
  ...htmlInputStyle, display: 'flex', alignItems: 'center', justifyContent: 'flex-end', userSelect: 'none',
}

/** Gamepad steps of the number fields (A / X subtract, Y / B add): distance, weights. */
const DISTANCE_STEPS = { large: 500, small: 50 }
const WEIGHT_STEPS = { large: 1, small: 0.1 }

const hex = (color: number) => `#${color.toString(16).padStart(6, '0')}`

/**
 * car-roquelike's settings: the road style (a toggle button), and the obstacle weights table (`OBSTACLE_WEIGHTS`), one row per step:
 * its distance (from the previous row's start) and each kind's weight. Rows can be added and
 * deleted. Every change sends the whole table; the room state's copy is what's shown.
 */
export function createCarSettingsEditor(send: (settings: object | null) => void,
  controlsChanged: () => void): SettingsEditor {
  const element = document.createElement('div')

  const roadHelp = document.createElement('div')
  roadHelp.textContent = 'The road: plain straights and corners, or lane roads (as in car arena race) whose lane count ' +
    'changes as you go.'
  Object.assign(roadHelp.style, { font: `22px ${FONT_FAMILY}`, color: '#9fb3bb', marginBottom: '16px', lineHeight: '1.35' })
  element.appendChild(roadHelp)
  const roadButton = createHtmlButton('', () => {
    const settings = { ...shown, roadStyle: shown.roadStyle === 'lanes' ? 'classic' : 'lanes' } as const
    render(settings)
    send(settings)
  })
  roadButton.style.marginBottom = '32px'
  element.appendChild(roadButton)

  const help = document.createElement('div')
  help.textContent = 'Obstacle spawn weights along the road. Each row applies from its start until the next one ' +
    '(the last for good). Distance: from the previous row\'s start (the first: from the road\'s start; ' +
    `the camera covers about 50000 a minute). Weight 1 = a ${Math.round(OBSTACLE_CHANCE * 100)}% chance per ` +
    `${OBSTACLE_SEGMENT} of road; a kind's share of spawns is its share of the row's total.`
  Object.assign(help.style, { font: `22px ${FONT_FAMILY}`, color: '#9fb3bb', marginBottom: '16px', lineHeight: '1.35' })
  element.appendChild(help)

  const table = document.createElement('table')
  Object.assign(table.style, { borderCollapse: 'collapse', font: `24px ${FONT_FAMILY}`, color: '#ffffff' })
  const head = table.createTHead().insertRow()
  const headCell = (content: string | HTMLElement) => {
    const th = document.createElement('th')
    Object.assign(th.style, { padding: '6px 10px', textAlign: 'right', fontWeight: 'normal', color: '#9fb3bb' })
    th.append(content)
    head.appendChild(th)
  }
  headCell('#')
  headCell('Starts at')
  headCell('Distance')
  for (const kind of KIND_LIST) {
    const label = document.createElement('span')
    const swatch = document.createElement('span')
    Object.assign(swatch.style, {
      display: 'inline-block', width: '22px', height: '22px', marginRight: '8px', verticalAlign: '-3px',
      background: hex(OBSTACLE_KINDS[kind].color), border: '2px solid #000000',
    })
    label.append(swatch, kind)
    headCell(label)
  }
  headCell('')
  const body = table.createTBody()
  element.appendChild(table)

  const footer = document.createElement('div')
  Object.assign(footer.style, { display: 'flex', gap: '16px', marginTop: '20px' })
  const addButton = createHtmlButton('+ Add row', () => {
    const rows = [...shown.obstacleWeights]
    const last = rows[rows.length - 1]
    rows.push(last ? [NEW_ROW_DISTANCE, { ...last[1] }] : [0, { brown: 1 }])
    commit(rows)
  })
  const resetButton = createHtmlButton('Reset to defaults', () => send(null))
  footer.append(addButton, resetButton)
  element.appendChild(footer)

  const views: RowView[] = []
  /** The settings on display (the room's, or our last change until the room echoes it). */
  let shown = parseCarSettings(undefined)

  /** The table as shown. */
  const readRows = (): Row[] => views.map(view => {
    const weights: Partial<Record<ObstacleKind, number>> = {}
    for (const kind of KIND_LIST) weights[kind] = view.weights[kind].value
    return [view.distance.value, weights] as const
  })

  /** Show a changed table right away (as the server will sanitize it) and send it. */
  const commit = (rows: Row[]) => {
    const settings = sanitizeCarSettings({ ...shown, obstacleWeights: rows })
    if (!settings) return
    render(settings)
    send(settings)
  }

  /** A number in a box (not an input: it's changed with the gamepad, see `controls`). */
  const numberField = (max: number, width: number): NumberField => {
    const element = document.createElement('div')
    Object.assign(element.style, FIELD_STYLE, { width: `${width}px` })
    element.textContent = '0'
    return { element, value: 0, max }
  }

  const setField = (field: NumberField, value: number) => {
    field.value = value
    field.element.textContent = String(value)
  }

  const createRow = (): RowView => {
    const tr = body.insertRow()
    const cell = (content?: HTMLElement) => {
      const td = tr.insertCell()
      td.style.padding = '6px 10px'
      td.style.textAlign = 'right'
      if (content) td.appendChild(content)
      return td
    }
    const index = cell()
    index.style.color = '#9fb3bb'
    const startsAt = cell()
    startsAt.style.color = '#9fb3bb'
    const distance = numberField(MAX_WEIGHT_DISTANCE, 150)
    cell(distance.element)
    const weights = {} as Record<ObstacleKind, NumberField>
    for (const kind of KIND_LIST) {
      weights[kind] = numberField(MAX_WEIGHT, 120)
      cell(weights[kind].element)
    }
    const remove = createHtmlButton('✕', () => {
      const rows = readRows()
      rows.splice(views.indexOf(view), 1)
      commit(rows)
    })
    remove.title = 'Delete row'
    remove.style.background = '#a84a42'
    cell(remove)
    const view: RowView = { tr, startsAt, distance, weights, remove }
    return view
  }

  /** Bring the table in line with `settings`. */
  const render = (settings: CarRoquelikeSettings) => {
    shown = settings
    roadButton.textContent = `Road: ${settings.roadStyle === 'lanes' ? 'Lane roads' : 'Classic'}`
    const rows = settings.obstacleWeights
    const rowCount = views.length
    while (views.length < rows.length) views.push(createRow())
    while (views.length > rows.length) views.pop().tr.remove()

    let startsAt = 0
    rows.forEach(([distance, weights], i) => {
      const view = views[i]
      startsAt += distance
      view.tr.cells[0].textContent = String(i + 1)
      view.startsAt.textContent = String(startsAt)
      setField(view.distance, distance)
      for (const kind of KIND_LIST) setField(view.weights[kind], weights[kind] ?? 0)
    })
    addButton.disabled = rows.length >= MAX_WEIGHT_ROWS
    addButton.style.opacity = addButton.disabled ? '0.5' : '1'
    if (views.length !== rowCount) controlsChanged()
  }

  /** A gamepad step on a number field: its value + `delta`, clamped, then the table is sent. */
  const stepField = (field: NumberField, delta: number) => {
    const value = Math.max(0, Math.min(field.max, field.value + delta))
    setField(field, Math.round(value * 1000) / 1000)
    commit(readRows())
  }

  const controls = (): SettingsControl[] => {
    const numberControl = (key: string, field: NumberField, steps: typeof WEIGHT_STEPS) =>
      ({ key, element: field.element, ...steps, step: (delta: number) => stepField(field, delta) })
    return [
      { key: 'road', element: roadButton },
      ...views.flatMap((view, i) => [
        numberControl(`${i}.distance`, view.distance, DISTANCE_STEPS),
        ...KIND_LIST.map(kind => numberControl(`${i}.${kind}`, view.weights[kind], WEIGHT_STEPS)),
        { key: `${i}.remove`, element: view.remove },
      ]),
      { key: 'add', element: addButton },
      { key: 'reset', element: resetButton },
    ]
  }

  return { element, update: json => render(parseCarSettings(json)), controls }
}
