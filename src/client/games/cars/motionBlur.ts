import type { Cameras, GameObjects, Scene } from 'phaser'
import type { CarDesign } from '@shared/games/cars/car-design'
import { createCarShape, type CarPaint } from './carShape'

/**
 * Motion blur for car sprites (every car game). Tune or switch it off here: `enabled: false`
 * creates no ghosts at all, and the games draw exactly as without it.
 */
export const MOTION_BLUR = {
  enabled: true,
  /** Faded copies drawn between where a car was last frame and where it is now. */
  ghosts: 3,
  /** How much of the last frame's movement the trail spans (1 = all of it; more = longer streak). */
  shutter: 1,
  /** Opacity of the ghost nearest the car; the others fade out toward the old position. */
  opacity: 0.5,
  /** Below this on-screen movement per frame (px), no blur. */
  minMove: 1,
  /** Beyond this movement per frame (px) it's a teleport (respawn, correction): no blur. */
  maxMove: 120,
}

interface Track {
  ghosts: GameObjects.Container[]
  /** Last frame's on-screen position and angle (world position minus camera scroll). */
  x: number
  y: number
  angle: number
  seen: boolean
}

const wrapAngle = (a: number) => Math.atan2(Math.sin(a), Math.cos(a))

/**
 * Smears each car over its on-screen movement since the last frame: `ghosts` copies of its shape,
 * just below it, spread back toward where it was drawn the previous frame and fading out. The
 * movement is measured on screen (camera scroll taken out), so a car the camera follows isn't
 * blurred. Call `update` once per frame after the cars and the camera are positioned. Sprites
 * must come from `createCarShape` (their paint is read from it).
 */
export class CarMotionBlur {
  private tracks = new Map<GameObjects.Container, Track>()

  constructor(private scene: Scene) {}

  update(sprites: Iterable<GameObjects.Container>, camera: Cameras.Scene2D.Camera) {
    if (!MOTION_BLUR.enabled) return
    for (const track of this.tracks.values()) track.seen = false

    for (const sprite of sprites) {
      const sx = sprite.x - camera.scrollX
      const sy = sprite.y - camera.scrollY
      let track = this.tracks.get(sprite)
      if (!track) {
        track = this.createTrack(sprite, sx, sy)
        if (!track) continue
      }
      track.seen = true

      const dx = sx - track.x
      const dy = sy - track.y
      const dAngle = wrapAngle(sprite.rotation - track.angle)
      track.x = sx
      track.y = sy
      track.angle = sprite.rotation

      const move = Math.hypot(dx, dy)
      const blur = sprite.visible && move >= MOTION_BLUR.minMove && move <= MOTION_BLUR.maxMove
      const n = track.ghosts.length
      track.ghosts.forEach((ghost, i) => {
        ghost.setVisible(blur)
        if (!blur) return
        // Ghost 0 is nearest the car; t = how far back along last frame's movement
        const t = (i + 1) / (n + 1) * MOTION_BLUR.shutter
        ghost.setPosition(sprite.x - dx * t, sprite.y - dy * t)
          .setRotation(sprite.rotation - dAngle * t)
          .setAlpha(sprite.alpha * MOTION_BLUR.opacity * (1 - i / n))
      })
    }

    // Sprites not drawn this frame: no trail (and a fresh start when they come back)
    for (const [sprite, track] of this.tracks) {
      if (track.seen) continue
      for (const ghost of track.ghosts) ghost.destroy()
      this.tracks.delete(sprite)
    }
  }

  private createTrack(sprite: GameObjects.Container, x: number, y: number): Track | undefined {
    const paint = sprite.getData('paint') as CarPaint | undefined
    const design = sprite.getData('design') as CarDesign | undefined
    const list = sprite.displayList as GameObjects.Layer | GameObjects.DisplayList
    if (paint === undefined || !list) return undefined

    const ghosts: GameObjects.Container[] = []
    for (let i = 0; i < MOTION_BLUR.ghosts; i++) {
      const ghost = createCarShape(this.scene, paint, design).setVisible(false)
      if (ghost.displayList !== list) list.add(ghost)
      // Ghost 0 directly below the car, each further one below the previous
      list.moveBelow(ghost, ghosts[i - 1] ?? sprite)
      ghosts.push(ghost)
    }
    const track: Track = { ghosts, x, y, angle: sprite.rotation, seen: true }
    this.tracks.set(sprite, track)
    sprite.once('destroy', () => {
      if (this.tracks.get(sprite) !== track) return
      for (const ghost of ghosts) ghost.destroy()
      this.tracks.delete(sprite)
    })
    return track
  }

  destroy() {
    for (const track of this.tracks.values()) for (const ghost of track.ghosts) ghost.destroy()
    this.tracks.clear()
  }
}
