import {
  BEST_OF, CPU_SKILLS, DEFAULT_VOLLEY_SETTINGS, MAX_POINTS, MIN_POINTS, parseVolleySettings, type CpuSkill,
  type PillVolleySettings,
} from '@shared/games/pill-volley/settings'
import { MAX_TEAM_SIZE } from '@shared/games/pill-volley/constants'
import { FONT_FAMILY, createHtmlButton, htmlInputStyle } from '@core/ui'
import type { SettingsControl, SettingsEditor } from '../settings'

const SKILL_LABELS: Record<CpuSkill, string> = { easy: 'Easy', normal: 'Normal', hard: 'Hard' }

/** The number fields: the look of `htmlInputStyle`, the number on the right. */
const FIELD_STYLE: Partial<CSSStyleDeclaration> = {
  ...htmlInputStyle, display: 'flex', alignItems: 'center', justifyContent: 'flex-end', userSelect: 'none', width: '90px',
}

const help = (text: string) => {
  const element = document.createElement('div')
  element.textContent = text
  Object.assign(element.style, { font: `22px ${FONT_FAMILY}`, color: '#9fb3bb', marginBottom: '14px', lineHeight: '1.35', maxWidth: '1400px' })
  return element
}

const row = () => {
  const element = document.createElement('div')
  Object.assign(element.style, {
    display: 'flex', flexDirection: 'row', alignItems: 'center', gap: '14px', marginBottom: '30px',
    font: `24px ${FONT_FAMILY}`, color: '#ffffff',
  })
  return element
}

/**
 * pill-volley's settings: points per set and pills per team (number fields), best of 1 / 3 / 5 sets,
 * whether CPUs fill the teams (a toggle) and how well they play. Every change sends the whole settings.
 */
export function createVolleySettingsEditor(send: (settings: object | null) => void): SettingsEditor {
  let current: PillVolleySettings = DEFAULT_VOLLEY_SETTINGS
  const element = document.createElement('div')
  const change = (patch: Partial<PillVolleySettings>) => send({ ...current, ...patch })

  element.appendChild(help('A set is played to this many points, two clear (at most 6 more).'))
  const pointsRow = row()
  const pointsLabel = document.createElement('span')
  pointsLabel.textContent = 'Points per set'
  const pointsField = document.createElement('div')
  Object.assign(pointsField.style, FIELD_STYLE)
  pointsRow.append(pointsLabel, pointsField)
  element.appendChild(pointsRow)

  element.appendChild(help('A match is the best of this many sets.'))
  const setsRow = row()
  const setButtons = BEST_OF.map(n => {
    const button = createHtmlButton('', () => change({ bestOf: n }))
    setsRow.appendChild(button)
    return { n, button }
  })
  element.appendChild(setsRow)

  element.appendChild(help('Pills per team. Players split between the teams as they come; with CPUs on, CPU pills fill both up to this (more players than that: the teams grow).'))
  const sizeRow = row()
  const sizeLabel = document.createElement('span')
  sizeLabel.textContent = 'Team size'
  const sizeField = document.createElement('div')
  Object.assign(sizeField.style, FIELD_STYLE)
  const cpuButton = createHtmlButton('', () => change({ cpus: !current.cpus }))
  sizeRow.append(sizeLabel, sizeField, cpuButton)
  element.appendChild(sizeRow)

  element.appendChild(help('How well the CPUs play: Easy misjudges balls and rarely spikes; Hard reads every ball, blocks and aims for the gaps.'))
  const skillRow = row()
  const skillButtons = CPU_SKILLS.map(skill => {
    const button = createHtmlButton('', () => change({ cpuSkill: skill }))
    skillRow.appendChild(button)
    return { skill, button }
  })
  element.appendChild(skillRow)

  const stepPoints = (delta: number) => {
    const value = Math.max(MIN_POINTS, Math.min(MAX_POINTS, current.pointsToWin + delta))
    if (value !== current.pointsToWin) change({ pointsToWin: value })
  }
  const stepSize = (delta: number) => {
    const value = Math.max(1, Math.min(MAX_TEAM_SIZE, current.teamSize + delta))
    if (value !== current.teamSize) change({ teamSize: value })
  }

  return {
    element,
    update: json => {
      current = parseVolleySettings(json)
      pointsField.textContent = String(current.pointsToWin)
      sizeField.textContent = String(current.teamSize)
      cpuButton.textContent = `Fill with CPUs: ${current.cpus ? 'On' : 'Off'}`
      for (const { n, button } of setButtons) button.textContent = `${n === current.bestOf ? '● ' : ''}Best of ${n}`
      for (const { skill, button } of skillButtons) button.textContent = `${skill === current.cpuSkill ? '● ' : ''}${SKILL_LABELS[skill]}`
    },
    controls: (): SettingsControl[] => [
      { key: 'points', element: pointsField, large: 5, small: 1, step: stepPoints },
      ...setButtons.map(({ n, button }) => ({ key: `bestOf:${n}`, element: button })),
      { key: 'teamSize', element: sizeField, large: 1, small: 1, step: stepSize },
      { key: 'cpus', element: cpuButton },
      ...skillButtons.map(({ skill, button }) => ({ key: `skill:${skill}`, element: button })),
    ],
  }
}
