import type { GameObjects, Scene } from 'phaser'
import { PAD } from '@core/pad-glyphs'
import { textStyle } from '@core/ui'

/**
 * pill-volley's HUD: the scoreboard (both teams' points, sets won when more than one is played, who
 * serves, the touches the team with the ball has used), a banner in the middle for what just happened
 * (the countdown, the point and why, the set, the match), and the controls along the bottom.
 */

export const TEAM_NAMES = ['Coral', 'Lagoon'] as const
export const TEAM_COLORS = [0xff6b4a, 0x22b8c9] as const
/** The banner's line: over the sea, clear of the net and the court. */
const BANNER_Y = 240
const TEAM_CSS = ['#ff8a6e', '#4fd6e4']

const hex = (color: number) => `#${color.toString(16).padStart(6, '0')}`

/** What the scoreboard shows (from the room state). */
export interface ScoreView {
  score0: number
  score1: number
  sets0: number
  sets1: number
  setsToWin: number
  pointsToWin: number
  servingTeam: number
  /** The team with the ball (−1: none) and its touches so far. */
  touchTeam: number
  touches: number
  /** A serve no one has touched yet (no pips: the serving team's touches are used up). */
  serveInPlay: boolean
  /** Names on each team (players first). */
  names: [string[], string[]]
}

export class VolleyHud {
  private readonly objects: GameObjects.GameObject[] = []
  private readonly scores: GameObjects.Text[]
  private readonly names: GameObjects.Text[]
  private readonly members: GameObjects.Text[]
  private readonly serveDots: GameObjects.Arc[]
  private readonly setPips: GameObjects.Graphics
  private readonly touchPips: GameObjects.Graphics
  private readonly target: GameObjects.Text
  private readonly banner: GameObjects.Text
  private readonly subBanner: GameObjects.Text
  private readonly hint: GameObjects.Text
  private bannerKey = ''
  private readonly cx: number

  constructor(private scene: Scene, layer: GameObjects.Layer) {
    const { width, height } = scene.scale
    this.cx = width / 2
    const cx = this.cx
    const add = <T extends GameObjects.GameObject>(object: T): T => {
      layer.add(object)
      this.objects.push(object)
      return object
    }

    // The board: a dark rounded panel, a team color block each side
    const board = add(scene.add.graphics())
    board.fillStyle(0x0d1b26, 0.78).fillRoundedRect(cx - 300, 14, 600, 104, 22)
    board.fillStyle(TEAM_COLORS[0], 1).fillRoundedRect(cx - 300, 14, 24, 104, { tl: 22, bl: 22, tr: 0, br: 0 })
    board.fillStyle(TEAM_COLORS[1], 1).fillRoundedRect(cx + 276, 14, 24, 104, { tl: 0, bl: 0, tr: 22, br: 22 })
    board.lineStyle(3, 0xffffff, 0.15).strokeRoundedRect(cx - 300, 14, 600, 104, 22)

    const scoreStyle = { ...textStyle(64, '#ffffff'), fontStyle: 'bold', stroke: '#000000', strokeThickness: 4 }
    this.scores = [
      add(scene.add.text(cx - 70, 64, '0', scoreStyle).setOrigin(1, 0.5)),
      add(scene.add.text(cx + 70, 64, '0', scoreStyle).setOrigin(0, 0.5)),
    ]
    add(scene.add.text(cx, 60, '–', { ...textStyle(44, '#9fb6c4') }).setOrigin(0.5))
    this.names = [
      add(scene.add.text(cx - 266, 30, TEAM_NAMES[0], { ...textStyle(26, TEAM_CSS[0]), fontStyle: 'bold' }).setOrigin(0, 0)),
      add(scene.add.text(cx + 266, 30, TEAM_NAMES[1], { ...textStyle(26, TEAM_CSS[1]), fontStyle: 'bold' }).setOrigin(1, 0)),
    ]
    // Who's on each team, outside the board
    const memberStyle = { ...textStyle(22, '#ffffff'), stroke: '#0d1b26', strokeThickness: 5, align: 'right' as const }
    this.members = [
      add(scene.add.text(cx - 318, 22, '', memberStyle).setOrigin(1, 0)),
      add(scene.add.text(cx + 318, 22, '', { ...memberStyle, align: 'left' as const }).setOrigin(0, 0)),
    ]
    this.serveDots = [
      add(scene.add.circle(cx - 250, 92, 9, 0xffcc33).setStrokeStyle(2, 0x000000)),
      add(scene.add.circle(cx + 250, 92, 9, 0xffcc33).setStrokeStyle(2, 0x000000)),
    ]
    this.setPips = add(scene.add.graphics())
    this.touchPips = add(scene.add.graphics())
    this.target = add(scene.add.text(cx, 104, '', textStyle(18, '#9fb6c4')).setOrigin(0.5, 0.5))

    this.banner = add(scene.add.text(cx, BANNER_Y, '', {
      ...textStyle(96, '#ffffff'), fontStyle: 'bold', stroke: '#0d1b26', strokeThickness: 12,
    }).setOrigin(0.5).setAlpha(0))
    this.subBanner = add(scene.add.text(cx, BANNER_Y + 78, '', {
      ...textStyle(42, '#ffffff'), fontStyle: 'bold', stroke: '#0d1b26', strokeThickness: 8,
    }).setOrigin(0.5).setAlpha(0))

    this.hint = add(scene.add.text(cx, height - 14,
      `Move: stick or D-pad   ·   ${PAD.A} jump — spike in the air, block at the net, serve   ·   ${PAD.X} dive   ·   aim with the stick as you hit`,
      { ...textStyle(22, '#3a2a16'), stroke: '#f7e6c4', strokeThickness: 5 }).setOrigin(0.5, 1))
  }

  update(view: ScoreView) {
    const cx = this.cx
    this.scores[0].setText(String(view.score0))
    this.scores[1].setText(String(view.score1))
    for (const team of [0, 1]) {
      this.members[team].setText(view.names[team].join('\n'))
      this.serveDots[team].setVisible(view.servingTeam === team)
    }
    this.target.setText(view.setsToWin > 1 ? `to ${view.pointsToWin} · first to ${view.setsToWin} sets` : `to ${view.pointsToWin}`)

    const sets = this.setPips.clear()
    if (view.setsToWin > 1) {
      for (const team of [0, 1]) {
        const won = team === 0 ? view.sets0 : view.sets1
        for (let i = 0; i < view.setsToWin; i++) {
          const x = team === 0 ? cx - 200 + i * 22 : cx + 200 - i * 22
          sets.fillStyle(i < won ? TEAM_COLORS[team] : 0x34495a, 1).fillCircle(x, 92, 7)
          sets.lineStyle(2, 0xffffff, 0.4).strokeCircle(x, 92, 7)
        }
      }
    }

    // The team with the ball: its touches as three pips under its side of the board
    const pips = this.touchPips.clear()
    if (view.touchTeam >= 0 && view.touches > 0 && view.touches <= 3 && !view.serveInPlay) {
      const team = view.touchTeam
      for (let i = 0; i < 3; i++) {
        const x = team === 0 ? cx - 150 + i * 30 : cx + 90 + i * 30
        pips.fillStyle(i < view.touches ? 0xffffff : 0x0d1b26, i < view.touches ? 1 : 0.7).fillCircle(x, 136, 9)
        pips.lineStyle(2, TEAM_COLORS[team], 1).strokeCircle(x, 136, 9)
      }
    }
  }

  /**
   * Show a banner (`key` changes = a new one; the same key keeps it), `color` for the sub line. Empty
   * text fades it out.
   */
  showBanner(key: string, text: string, sub = '', color = 0xffffff, hold = true) {
    if (key === this.bannerKey) return
    this.bannerKey = key
    const tweens = this.scene.tweens
    tweens.killTweensOf([this.banner, this.subBanner])
    if (!text) {
      tweens.add({ targets: [this.banner, this.subBanner], alpha: 0, duration: 250 })
      return
    }
    this.banner.setText(text).setScale(0.4).setAlpha(1).setColor('#ffffff')
    this.subBanner.setText(sub).setAlpha(0).setColor(hex(color))
    tweens.add({ targets: this.banner, scale: 1, duration: 380, ease: 'Back.easeOut' })
    tweens.add({ targets: this.subBanner, alpha: 1, duration: 300, delay: 120 })
    if (!hold) tweens.add({ targets: [this.banner, this.subBanner], alpha: 0, duration: 400, delay: 900 })
  }

  /** The controls line (hidden while a banner explains something else? kept). */
  setHintVisible(visible: boolean) {
    this.hint.setVisible(visible)
  }

  destroy() {
    for (const object of this.objects) object.destroy()
    this.objects.length = 0
  }
}
