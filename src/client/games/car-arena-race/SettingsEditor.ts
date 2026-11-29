import { ARENA_MAP_NAMES } from '@shared/games/car-arena-race/maps'
import { DEFAULT_ARENA_SETTINGS, parseArenaSettings, type CarArenaRaceSettings } from '@shared/games/car-arena-race/settings'
import { FONT_FAMILY, createHtmlButton, htmlInputStyle } from '@core/ui'
import type { GoalGround } from '@shared/games/car-arena-race/circles'
import { CPU_LEVELS, MAX_CPU_WEIGHT, cpuLevelsFor, type CpuLevel } from '@shared/games/car-arena-race/cpu-mix'
import { MAX_PLAYERS_PER_ROOM } from '@shared/constants'
import type { SettingsControl, SettingsEditor } from '../settings'

/** The goal ground check boxes, in order. "None" = dirt: neither road nor building. */
const GROUND_KINDS: { key: keyof GoalGround, label: string }[] = [
  { key: 'road', label: 'Road' },
  { key: 'building', label: 'Building' },
  { key: 'dirt', label: 'None' },
]

const LEVEL_LABELS: Record<CpuLevel, string> = { easy: 'Easy', medium: 'Medium', hard: 'Hard' }

/** Gamepad steps of the CPU mix fields (A / X subtract, Y / B add). */
const MIX_STEPS = { large: 2, small: 1 }

/** The CPU mix fields: the look of `htmlInputStyle`, the number on the right. */
const FIELD_STYLE: Partial<CSSStyleDeclaration> = {
  ...htmlInputStyle, display: 'flex', alignItems: 'center', justifyContent: 'flex-end', userSelect: 'none', width: '90px',
}

/**
 * car-arena-race's settings: whether CPUs fill the free seats (a toggle button), the mix of CPU
 * difficulty levels (a proportion per level, number fields; what that gives with one player next to
 * them), which ground the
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
  cpuButton.style.marginBottom = '24px'
  element.appendChild(cpuButton)

  const mixHelp = document.createElement('div')
  mixHelp.textContent = 'CPU difficulty mix (proportions). Easy: the shortest way to the circles. Medium: the ' +
    'fastest way (keeps to the road). Hard: the fastest way, and may skip the orange circle to cost the others a life.'
  Object.assign(mixHelp.style, {
    font: `22px ${FONT_FAMILY}`, color: '#9fb3bb', marginBottom: '16px', lineHeight: '1.35', maxWidth: '1400px',
  })
  element.appendChild(mixHelp)
  const mixRow = document.createElement('div')
  Object.assign(mixRow.style, {
    display: 'flex', flexDirection: 'row', alignItems: 'center', gap: '16px', marginBottom: '32px',
    font: `24px ${FONT_FAMILY}`, color: '#ffffff',
  })
  element.appendChild(mixRow)
  const mixFields = CPU_LEVELS.map(level => {
    const label = document.createElement('span')
    label.textContent = LEVEL_LABELS[level]
    const field = document.createElement('div')
    Object.assign(field.style, FIELD_STYLE)
    mixRow.append(label, field)
    return { level, field }
  })
  const mixExample = document.createElement('span')
  Object.assign(mixExample.style, { color: '#9fb3bb', marginLeft: '16px' })
  mixRow.appendChild(mixExample)
  const stepMix = (level: CpuLevel, delta: number) => {
    const value = Math.max(0, Math.min(MAX_CPU_WEIGHT, current.cpuMix[level] + delta))
    const cpuMix = { ...current.cpuMix, [level]: value }
    // At least one level stays above 0 (the server would ignore all 0 anyway)
    if (value === current.cpuMix[level] || cpuMix.easy + cpuMix.medium + cpuMix.hard === 0) return
    send({ ...current, cpuMix })
  }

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
      for (const { level, field } of mixFields) field.textContent = String(current.cpuMix[level])
      const cpus = MAX_PLAYERS_PER_ROOM - 1
      const levels = cpuLevelsFor(current.cpuMix, cpus)
      mixExample.textContent = `${cpus} CPUs (one player): ` +
        CPU_LEVELS.map(level => `${levels.filter(l => l === level).length} ${level}`).join(' · ')
      for (const { key, label, button } of groundBoxes) button.textContent = `${current.goalGround[key] ? '☑' : '☐'} ${label}`
      for (const { name, button } of buttons) button.textContent = name === current.map ? `● ${name}` : name
    },
    controls: (): SettingsControl[] => [
      { key: 'cpus', element: cpuButton },
      ...mixFields.map(({ level, field }) => ({
        key: `mix:${level}`, element: field, ...MIX_STEPS, step: (delta: number) => stepMix(level, delta),
      })),
      ...groundBoxes.map(({ key, button }) => ({ key: `ground:${key}`, element: button })),
      ...buttons.map(({ name, button }) => ({ key: `map:${name}`, element: button })),
    ],
  }
}
