import { createArenaSettingsEditor } from './car-arena-race/SettingsEditor'
import { createCarSettingsEditor } from './car-roquelike/SettingsEditor'
import { createVolleySettingsEditor } from './pill-volley/SettingsEditor'

/**
 * Editors for the mini-games' room settings (the gear in the game selection room), by `MINI_GAMES`
 * id. A game without one shows "No settings available". The server's side of a game's settings
 * (what is valid) is `shared/game-settings.ts`.
 */
export interface SettingsEditor {
  /** The editor's HTML, placed in the settings panel. */
  element: HTMLElement
  /** The room's settings for the game changed (its JSON from the room state; undefined = defaults). */
  update(json: string | undefined): void
  /**
   * What the gamepad highlight can land on, in layout order (the panel's `MenuNav`). Asked again
   * after each `update` and whenever the editor calls `controlsChanged`.
   */
  controls(): SettingsControl[]
}

/** A button: A clicks it. */
export interface SettingsButtonControl {
  key: string
  element: HTMLButtonElement
}

/**
 * A number field (a drawn box, not an input): A / X subtract `large` / `small`, Y / B add them
 * (`step(delta)` applies one; the editor clamps it). A hint next to the field says so while it's
 * highlighted.
 */
export interface SettingsNumberControl {
  key: string
  element: HTMLElement
  large: number
  small: number
  step(delta: number): void
}

export type SettingsControl = SettingsButtonControl | SettingsNumberControl

export const isNumberControl = (control: SettingsControl): control is SettingsNumberControl => 'step' in control

/**
 * `send(settings)` asks the room to change the game's settings (`null` = back to its defaults);
 * `controlsChanged()` tells the panel the editor's controls were rebuilt (e.g. a row added locally).
 */
export type SettingsEditorFactory = (send: (settings: object | null) => void, controlsChanged: () => void) => SettingsEditor

const SETTINGS_EDITORS: Record<string, SettingsEditorFactory> = {
  'car-roquelike': createCarSettingsEditor,
  'car-arena-race': createArenaSettingsEditor,
  'pill-volley': createVolleySettingsEditor,
}

export const settingsEditor = (id: string): SettingsEditorFactory | undefined => SETTINGS_EDITORS[id]
