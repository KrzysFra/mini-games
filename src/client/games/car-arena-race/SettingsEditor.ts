import { ARENA_MAP_NAMES } from '@shared/games/car-arena-race/maps'
import { parseArenaSettings } from '@shared/games/car-arena-race/settings'
import { FONT_FAMILY, createHtmlButton } from '@core/ui'
import type { SettingsEditor } from '../settings'

/**
 * car-arena-race's settings: which map is played, one button per map (`ARENA_MAPS`, made with the
 * map editor dev tool); the room's current one is marked. A picks a map.
 */
export function createArenaSettingsEditor(send: (settings: object | null) => void): SettingsEditor {
  const element = document.createElement('div')

  const help = document.createElement('div')
  help.textContent = 'The map: its roads and where the cars start.'
  Object.assign(help.style, { font: `22px ${FONT_FAMILY}`, color: '#9fb3bb', marginBottom: '16px' })
  element.appendChild(help)

  const list = document.createElement('div')
  Object.assign(list.style, { display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: '12px' })
  element.appendChild(list)

  const buttons = ARENA_MAP_NAMES.map(name => {
    const button = createHtmlButton(name, () => send({ map: name }))
    list.appendChild(button)
    return { name, button }
  })

  return {
    element,
    update: json => {
      const selected = parseArenaSettings(json).map
      for (const { name, button } of buttons) button.textContent = name === selected ? `● ${name}` : name
    },
    controls: () => buttons.map(({ name, button }) => ({ key: `map:${name}`, element: button })),
  }
}
