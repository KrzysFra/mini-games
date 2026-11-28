import { ARENA_MAP_NAMES } from '@shared/games/car-arena-race/maps'
import { DEFAULT_ARENA_SETTINGS, parseArenaSettings, type CarArenaRaceSettings } from '@shared/games/car-arena-race/settings'
import { FONT_FAMILY, createHtmlButton } from '@core/ui'
import type { GoalGround } from '@shared/games/car-arena-race/circles'
import type { SettingsEditor } from '../settings'

/** The goal ground check boxes, in order. "None" = dirt: neither road nor building. */
const GROUND_KINDS: { key: keyof GoalGround, label: string }[] = [
  { key: 'road', label: 'Road' },
  { key: 'building', label: 'Building' },
  { key: 'dirt', label: 'None' },
]

/**
 * car-arena-race's settings: whether CPUs fill the free seats (a toggle button), which ground the
 * goal circles may be placed on (three check boxes, at least one on), and which map is
 * played, one button per map (`ARENA_MAPS`, made with the map editor dev tool); the room's current
 * one is marked. A presses a button. Every change sends the whole settings.
 */
export function createArenaSettingsEditor(send: (settings: object | null) => void): SettingsEditor {
  let current: CarArenaRaceSettings = DEFAULT_ARENA_SETTINGS
  const element = document.createElement('div')

  const cpuHelp = document.createElement('div')
  cpuHelp.textContent = 'CPU drivers take every seat no player takes.'
  Object.assign(cpuHelp.style, { font: `22px ${FONT_FAMILY}`, color: '#9fb3bb', marginBottom: '16px' })
  element.appendChild(cpuHelp)
  const cpuButton = createHtmlButton('', () => send({ ...current, cpus: !current.cpus }))
  cpuButton.style.marginBottom = '32px'
  element.appendChild(cpuButton)

  const groundHelp = document.createElement('div')
  groundHelp.textContent = 'Goal circles are placed on (at least one):'
  Object.assign(groundHelp.style, { font: `22px ${FONT_FAMILY}`, color: '#9fb3bb', marginBottom: '16px' })
  element.appendChild(groundHelp)
  const groundRow = document.createElement('div')
  Object.assign(groundRow.style, { display: 'flex', flexDirection: 'row', gap: '12px', marginBottom: '32px' })
  element.appendChild(groundRow)
  const groundBoxes = GROUND_KINDS.map(({ key, label }) => {
    const button = createHtmlButton('', () => {
      const goalGround = { ...current.goalGround, [key]: !current.goalGround[key] }
      // The last one on stays on (the server would ignore all off anyway)
      if (!goalGround.road && !goalGround.building && !goalGround.dirt) return
      send({ ...current, goalGround })
    })
    groundRow.appendChild(button)
    return { key, label, button }
  })

  const help = document.createElement('div')
  help.textContent = 'The map: its roads and where the cars start.'
  Object.assign(help.style, { font: `22px ${FONT_FAMILY}`, color: '#9fb3bb', marginBottom: '16px' })
  element.appendChild(help)

  const list = document.createElement('div')
  // Many maps: they wrap into rows (MenuNav moves through them as a grid)
  Object.assign(list.style, { display: 'flex', flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-start', gap: '12px', maxWidth: '1600px' })
  element.appendChild(list)

  const buttons = ARENA_MAP_NAMES.map(name => {
    const button = createHtmlButton(name, () => send({ ...current, map: name }))
    list.appendChild(button)
    return { name, button }
  })

  return {
    element,
    update: json => {
      current = parseArenaSettings(json)
      cpuButton.textContent = `Fill with CPUs: ${current.cpus ? 'On' : 'Off'}`
      for (const { key, label, button } of groundBoxes) button.textContent = `${current.goalGround[key] ? '☑' : '☐'} ${label}`
      for (const { name, button } of buttons) button.textContent = name === current.map ? `● ${name}` : name
    },
    controls: () => [
      { key: 'cpus', element: cpuButton },
      ...groundBoxes.map(({ key, button }) => ({ key: `ground:${key}`, element: button })),
      ...buttons.map(({ name, button }) => ({ key: `map:${name}`, element: button })),
    ],
  }
}
