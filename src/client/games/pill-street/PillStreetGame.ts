import { Predict, type InputHandle, type SimReconciler } from '@colyseus/sdk'
import { GameObjects, Input } from 'phaser'
import { MAX_PLAYERS_PER_ROOM } from '@shared/constants'
import { DEPTH_SCALE, PILL_RADIUS } from '@shared/games/pill-street/constants'
import { depthOrder, toScreen } from '@shared/games/pill-street/projection'
import {
  createPillWorld, destroyPillWorld, pillSpeed, placePill, PROPS, removePill, stepPillWorld, writePill,
  type PillInput, type PillSnapshot, type PillWorld,
} from '@shared/games/pill-street/world'
import { slotInput, type GameInputLike, type LocalGameInput } from '@shared/local-players'
import { PLAYER_COLOR_SETS, type PlayerColors } from '@shared/player-colors'
import { PAD_BACK, PAD_Y, slotOfPad } from '@core/local-players'
import { PAD } from '@core/pad-glyphs'
import { textStyle } from '@core/ui'
import { MiniGameParent } from '../MiniGameParent'
import type { PlayerPaintView } from '../cars/carShape'
import { readLocalInputs } from '../cars/playerInput'
import { localPlayerIds } from '../cars/prediction'
import { PillCharacter } from './PillCharacter'
import { StreetView } from './StreetView'

/** The fields of the server's room state this scene reads. */
interface PillView extends PillSnapshot {
  inX: number
  inY: number
  seat: number
  name: string
}

interface RoomStateView {
  phase: string
  players: Map<string, { name: string, owner: string, slot: number } & PlayerPaintView>
  pills: Map<string, PillView>
}

/** What the predictor interpolates and smooths: each seat's position, facing (as a vector) and speed. */
type WorldPose = Record<string, number>

interface SeatFields { x: string, y: string, fx: string, fy: string, speed: string }
const SEAT_FIELDS: readonly SeatFields[] = Array.from({ length: MAX_PLAYERS_PER_ROOM }, (_, seat) =>
  ({ x: `x${seat}`, y: `y${seat}`, fx: `fx${seat}`, fy: `fy${seat}`, speed: `s${seat}` }))
const seatFields = (seat: number) => SEAT_FIELDS[seat % SEAT_FIELDS.length]

/** Teleports beyond this are cut instead of smoothed. */
const SNAP_DISTANCE = 300
const FADE_IN_MS = 600
const COLOR_FOOTPRINT = 0x5cf2ff

/**
 * pill-street: a 2.5D test bed (see `shared/games/pill-street`). The field is a 1920 × 1920 top-down
 * matter world; the screen shows it through an orthographic oblique projection that squashes depth
 * into 1080 pixels (`projection.ts`), so walking into the screen covers fewer pixels than walking
 * across it, while everything standing on it (pills, props) is drawn upright at full height and
 * depth-sorted by its footprint's ground depth. Each player is a pill in their colors (border =
 * outline, main = top half, accent = bottom half) with keyframed idle and run animations
 * (`keyframes.ts`, `PillCharacter.ts`); CPU wanderers keep the street from being empty.
 *
 * Server-authoritative like the car games (`PillStreetSim`): this scene runs the same world to
 * predict (`predict.sim`), our pills taking our inputs at once, other pills repeating the input the
 * server last applied to them, and draws every pill from the predicted world. Y on a player's pad
 * shows the physics footprints (circles on the ground) to check the projection; Back escapes.
 */
export class PillStreetGame extends MiniGameParent<RoomStateView> {
  private world: PillWorld
  private predict: Predict
  private sim: SimReconciler<LocalGameInput, WorldPose, PillWorld> | undefined
  private gameInput: InputHandle<LocalGameInput>
  /** Our connection's players' ids, by controller slot, and as a set. */
  private localIdBySlot = new Map<number, string>()
  private localIdSet = new Set<string>()
  private stepInputs = new Map<string, PillInput>()
  private worldPose: WorldPose = Object.fromEntries(
    SEAT_FIELDS.flatMap(f => [[f.x, 0], [f.y, 0], [f.fx, 0], [f.fy, 1], [f.speed, 0]]))
  private characters = new Map<string, PillCharacter>()
  private street: StreetView
  private shadowLayer: GameObjects.Layer
  private actorLayer: GameObjects.Layer
  private labelLayer: GameObjects.Layer
  private footprints: GameObjects.Graphics
  private showFootprints = false
  private statusText: GameObjects.Text

  constructor() {
    super('PillStreetGame')
  }

  protected createGame() {
    this.characters = new Map()
    this.sim = undefined
    this.localIdBySlot = new Map()
    this.localIdSet = new Set()
    this.stepInputs = new Map()
    this.showFootprints = false
    this.world = createPillWorld()

    // Ground, then shadows (never over a pill), then everything standing, sorted by depth, then names
    const groundLayer = this.add.layer()
    this.shadowLayer = this.add.layer()
    this.actorLayer = this.add.layer()
    this.labelLayer = this.add.layer()
    this.street = new StreetView(this, groundLayer, this.actorLayer, PROPS)
    this.footprints = this.add.graphics().setDepth(10_000).setVisible(false)

    const { width, height } = this.scale
    this.statusText = this.add.text(width / 2, height / 2, '', {
      ...textStyle(36, '#ffffff'), stroke: '#000000', strokeThickness: 6,
    }).setOrigin(0.5).setDepth(10_001)
    this.add.text(width / 2, 8,
      `Walk: left stick or D-pad  ·  ${PAD.Y} footprints  ·  Back to leave`,
      { ...textStyle(22, '#f2e6d8'), stroke: '#2a1610', strokeThickness: 5 }).setOrigin(0.5, 0).setDepth(10_001)

    this.cameras.main.setBackgroundColor(0x000000).fadeIn(FADE_IN_MS, 0, 0, 0)

    this.input.gamepad?.on('down', (pad: Input.Gamepad.Gamepad, button: Input.Gamepad.Button) => {
      if (pad === this.menuPad) return
      const slot = slotOfPad(this.input.gamepad, pad)
      if (slot < 0) return
      if (button.index === PAD_BACK && !this.dropped) this.room.send('escape', { slot })
      if (button.index === PAD_Y) {
        this.showFootprints = !this.showFootprints
        this.footprints.setVisible(this.showFootprints)
      }
    })

    // Pills before we predict: interpolated between server updates
    this.predict = Predict.get(this.room)
    this.predict.attachAll('pills', { fields: ['x', 'y'], mode: 'lerp', delay: 100, snap: SNAP_DISTANCE })
    // Same handle for the room's whole life (the SDK caches it); reliable, like the car games
    this.gameInput = this.room.input<LocalGameInput>({ mode: 'reliable' })
  }

  /** Start predicting once the server has given us a pill. */
  private startPrediction() {
    this.sim = this.predict.sim<LocalGameInput, WorldPose, PillWorld>({
      input: this.gameInput,
      world: this.world,
      // Exactly what the server does for one tick
      step: (ctx, world, command) => {
        this.setLocalInputs(command)
        stepPillWorld(world, this.stepInputs, ctx.subSteps, ctx.subDtMs)
      },
      // Server truth for every pill; other pills repeat their last input
      adopt: world => {
        const state = this.state
        if (state) this.adoptServerPills(world, state)
      },
      pose: world => {
        const pills = this.state?.pills
        for (const [id, body] of world.pills) {
          const pill = pills?.get(id)
          if (!pill) continue
          const f = seatFields(pill.seat)
          const facing = world.facing.get(id) ?? 0
          this.worldPose[f.x] = body.position.x
          this.worldPose[f.y] = body.position.y
          this.worldPose[f.fx] = Math.cos(facing)
          this.worldPose[f.fy] = Math.sin(facing)
          this.worldPose[f.speed] = pillSpeed(body)
        }
        return this.worldPose
      },
      smoothMs: 65,
      snap: SNAP_DISTANCE,
    })
  }

  private slotScratch: GameInputLike = { x: 0, y: 0, buttons: 0 }

  /** Each of our pills (by controller slot) takes its slot of a command. */
  private setLocalInputs(command: LocalGameInput) {
    this.localIdBySlot.forEach((id, slot) => {
      const wire = slotInput(command, slot, this.slotScratch)
      const input = this.stepInputs.get(id) ?? { x: 0, y: 0 }
      input.x = wire.x
      input.y = wire.y
      this.stepInputs.set(id, input)
    })
  }

  /** Make the local world match the server's pills; other pills take the input the server last gave them. */
  private adoptServerPills(world: PillWorld, state: RoomStateView) {
    for (const id of [...world.pills.keys()]) {
      if (!state.pills.has(id)) {
        removePill(world, id)
        this.stepInputs.delete(id)
      }
    }
    for (const [id, pill] of state.pills) {
      if (world.pills.has(id)) writePill(world, id, pill)
      else placePill(world, id, pill)
      if (this.localIdSet.has(id)) continue
      const input = this.stepInputs.get(id) ?? { x: 0, y: 0 }
      input.x = pill.inX
      input.y = pill.inY
      this.stepInputs.set(id, input)
    }
  }

  protected renderState(state: RoomStateView) {
    this.localIdBySlot = localPlayerIds(state.players, this.room.sessionId)
    this.localIdSet = new Set(this.localIdBySlot.values())

    for (const [id, pill] of state.pills) {
      const player = state.players.get(id)
      const colors = this.colorsOf(player, pill.seat)
      const name = player?.name ?? pill.name
      const character = this.characters.get(id)
      if (!character) {
        const created = new PillCharacter(this, colors, name, this.localIdSet.has(id), (pill.seat * 0.137 + 0.21) % 1)
        this.shadowLayer.add(created.shadow)
        this.actorLayer.add(created.root)
        this.labelLayer.add(created.label)
        this.characters.set(id, created)
      } else {
        character.setColors(colors)
        character.setName(name)
      }
    }
    for (const [id, character] of this.characters) {
      if (!state.pills.has(id)) {
        character.destroy()
        this.characters.delete(id)
      }
    }

    if (!this.sim && [...this.localIdSet].some(id => state.pills.has(id))) {
      this.adoptServerPills(this.world, state)
      this.startPrediction()
    }
  }

  /** A player's colors; a CPU pill's: the default set of its seat. */
  private colorsOf(player: PlayerPaintView | undefined, seat: number): PlayerColors {
    return player
      ? { border: player.borderColor, main: player.mainColor, accent: player.accentColor }
      : PLAYER_COLOR_SETS[(seat + 3) % PLAYER_COLOR_SETS.length]
  }

  private screen = { x: 0, y: 0 }

  update(time: number, delta: number) {
    if (!this.predict) return

    // Send exactly the input steps due this frame (each is predicted as it's sent); input off
    // (the controller setup screen is open): stand still
    const due = this.predict.tick(time)
    const live = this.input.enabled
    for (let i = 0; i < due && !this.dropped; i++) {
      readLocalInputs(live ? this.input.gamepad : undefined, this.gameInput.data, this.menuPad)
      this.gameInput.send()
    }

    const state = this.state
    if (!state) return
    const pose = this.sim?.pose()
    const dt = Math.min(0.1, delta / 1000)
    const footprints = this.footprints.clear()

    for (const [id, character] of this.characters) {
      const pill = state.pills.get(id)
      if (!pill) continue
      let x: number, y: number, fx: number, fy: number, speed: number
      if (pose && this.world.pills.has(id)) {
        const f = seatFields(pill.seat)
        x = pose[f.x]; y = pose[f.y]; fx = pose[f.fx]; fy = pose[f.fy]; speed = pose[f.speed]
      } else {
        x = this.predict.value(pill, 'x')
        y = this.predict.value(pill, 'y')
        fx = Math.cos(pill.facing)
        fy = Math.sin(pill.facing)
        speed = Math.hypot(pill.vx, pill.vy) * 60
      }
      const foot = toScreen(x, y, 0, this.screen)
      character.place(foot.x, foot.y, depthOrder(y))
      character.update(dt, speed, fx, fy)
      if (this.showFootprints) {
        footprints.lineStyle(2, COLOR_FOOTPRINT, 0.9)
          .strokeEllipse(foot.x, foot.y, PILL_RADIUS * 2, PILL_RADIUS * 2 * DEPTH_SCALE)
          .lineBetween(foot.x, foot.y, foot.x + fx * PILL_RADIUS, foot.y + fy * PILL_RADIUS * DEPTH_SCALE)
      }
    }
    if (this.showFootprints) {
      for (const prop of PROPS) {
        const c = toScreen(prop.x, prop.y, 0, this.screen)
        footprints.lineStyle(2, COLOR_FOOTPRINT, 0.9)
          .strokeRect(c.x - prop.width / 2, c.y - prop.depth / 2 * DEPTH_SCALE, prop.width, prop.depth * DEPTH_SCALE)
      }
    }
  }

  protected onDroppedChanged(dropped: boolean) {
    this.statusText.setText(dropped ? 'Connection lost, reconnecting…' : '')
  }

  protected disposeGame() {
    for (const character of this.characters.values()) character.destroy()
    this.characters.clear()
    this.street?.destroy()
    this.street = undefined
    this.sim?.dispose()
    this.sim = undefined
    this.predict?.dispose()
    this.predict = undefined
    if (this.world) destroyPillWorld(this.world)
    this.world = undefined
  }
}
