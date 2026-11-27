import type { Input, Scene } from 'phaser'
import { PAD_A } from './local-players'

/** Something the gamepad highlight can land on. */
export interface NavItem {
  /** Stable id: the highlight stays on the item with this key when the items are rebuilt. */
  key: string
  /** Center in screen layout coordinates (for scrolled lists: unscrolled), for spatial movement. */
  x: number
  y: number
  setFocused(focused: boolean): void
  /** A on the highlighted item; `pad` = the gamepad that pressed it. */
  activate?(pad: Input.Gamepad.Gamepad): void
  /** Any other button (not A, not the D-pad) pressed while the item is highlighted. */
  button?(index: number, pad: Input.Gamepad.Gamepad): void
  /** Left / right on the item is its own (e.g. cycling a value) instead of moving the highlight. */
  horizontal?(direction: -1 | 1): void
  /** The highlight just moved onto it (e.g. scroll it into view). */
  onFocus?(): void
}

type Direction = 'up' | 'down' | 'left' | 'right'

const VECTORS: Record<Direction, [number, number]> = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] }
/** Standard-mapping D-pad buttons. */
const DPAD: [Direction, number][] = [['up', 12], ['down', 13], ['left', 14], ['right', 15]]
/** Stick deflection that counts as a direction. */
const STICK_THRESHOLD = 0.5
/** Holding a direction: the first repeat after this long (ms), then every `REPEAT_MS`. */
const REPEAT_DELAY_MS = 400
const REPEAT_MS = 150
/** Sideways distance weighs this much more than distance along the direction when picking a target. */
const SIDEWAYS_WEIGHT = 2

/** A pad's direction from its D-pad or left stick (dominant axis), if any. */
const padDirection = (pad: Input.Gamepad.Gamepad): Direction | undefined => {
  for (const [direction, index] of DPAD) if (pad.buttons[index]?.pressed) return direction
  const x = pad.axes[0]?.value ?? 0
  const y = pad.axes[1]?.value ?? 0
  if (Math.max(Math.abs(x), Math.abs(y)) < STICK_THRESHOLD) return undefined
  return Math.abs(x) > Math.abs(y) ? (x > 0 ? 'right' : 'left') : (y > 0 ? 'down' : 'up')
}

/**
 * Gamepad navigation for a menu scene: one shared highlight that the pads it listens to (all, or
 * those `acceptsPad` lets through) move with their D-pad or left stick (spatially, to the nearest
 * item that way; held = repeats) and A activates. Hidden until a pad is first used (unless
 * `revealed`). Scenes give it their items with `setItems` (again whenever they're rebuilt); it
 * cleans up with the scene, or earlier with `destroy` (a panel's own nav). While `enabled` is false
 * (another nav is on top, e.g. the on-screen keyboard's) it ignores the pads.
 */
export class MenuNav {
  /** Off: the pads do nothing here (held directions are still tracked, so re-enabling fires nothing). */
  enabled = true
  private items: NavItem[] = []
  private focusedKey: string | undefined
  /** Shown once a pad has been used. */
  private visible = false
  /** Per pad index: its held direction and when it repeats next. */
  private held = new Map<number, { direction: Direction | undefined, nextAt: number }>()
  /** Stop listening (also happens on the scene's shutdown / destroy). */
  readonly destroy: () => void

  /** `revealed`: the highlight shows from the start (on the first item), not after the first pad use. */
  constructor(private scene: Scene, private acceptsPad: (pad: Input.Gamepad.Gamepad) => boolean = () => true,
    { revealed = false } = {}) {
    this.visible = revealed
    const onDown = (pad: Input.Gamepad.Gamepad, button: Input.Gamepad.Button) => {
      if (!this.enabled || !this.acceptsPad(pad)) return
      if (button.index === PAD_A) this.onA(pad)
      else if (this.visible && !DPAD.some(([, index]) => index === button.index)) {
        this.focused()?.button?.(button.index, pad)
      }
    }
    const onUpdate = (time: number) => this.update(time)
    scene.input.gamepad?.on('down', onDown)
    scene.events.on('update', onUpdate)
    const dispose = () => {
      scene.input.gamepad?.off('down', onDown)
      scene.events.off('update', onUpdate)
      scene.events.off('shutdown', dispose)
      scene.events.off('destroy', dispose)
    }
    scene.events.once('shutdown', dispose)
    scene.events.once('destroy', dispose)
    this.destroy = dispose
  }

  /** Replace the items; the highlight stays on the same key if it's still there. */
  setItems(items: NavItem[]) {
    this.items = items
    if (!this.visible) return
    const focused = this.focused() ?? items[0]
    this.focusedKey = focused?.key
    for (const item of items) item.setFocused(item === focused)
  }

  private focused(): NavItem | undefined {
    return this.items.find(item => item.key === this.focusedKey)
  }

  private focus(item: NavItem | undefined) {
    const previous = this.focused()
    if (previous && previous !== item) previous.setFocused(false)
    this.focusedKey = item?.key
    item?.setFocused(true)
    if (item && item !== previous) item.onFocus?.()
  }

  /** First pad use: show the highlight where it was (or on the first item) instead of acting. */
  private reveal(): boolean {
    if (this.visible && this.focused()) return false
    this.visible = true
    this.focus(this.focused() ?? this.items[0])
    return true
  }

  private onA(pad: Input.Gamepad.Gamepad) {
    if (this.reveal()) return
    this.focused()?.activate?.(pad)
  }

  private update(time: number) {
    // Input switched off (controller setup screen): pad values are stale
    const gamepad = this.scene.input.gamepad
    if (!gamepad || !this.scene.input.enabled) return
    for (const pad of gamepad.gamepads) {
      if (!pad?.connected) continue
      const direction = this.acceptsPad(pad) ? padDirection(pad) : undefined
      const state = this.held.get(pad.index) ?? { direction: undefined, nextAt: 0 }
      this.held.set(pad.index, state)
      if (direction !== state.direction) {
        state.direction = direction
        state.nextAt = time + REPEAT_DELAY_MS
        if (direction && this.enabled) this.move(direction)
      } else if (direction && this.enabled && time >= state.nextAt) {
        state.nextAt = time + REPEAT_MS
        this.move(direction)
      }
    }
  }

  private move(direction: Direction) {
    if (this.reveal()) return
    const current = this.focused()
    if (!current) return
    if (current.horizontal && (direction === 'left' || direction === 'right')) {
      current.horizontal(direction === 'left' ? -1 : 1)
      return
    }

    // Nearest item that way, preferring ones in line
    const [dx, dy] = VECTORS[direction]
    let best: NavItem | undefined
    let bestScore = Infinity
    for (const item of this.items) {
      if (item === current) continue
      const vx = item.x - current.x
      const vy = item.y - current.y
      const along = vx * dx + vy * dy
      if (along <= 1) continue
      const score = along + Math.abs(vx * dy - vy * dx) * SIDEWAYS_WEIGHT
      if (score < bestScore) {
        bestScore = score
        best = item
      }
    }
    if (best) this.focus(best)
  }
}
