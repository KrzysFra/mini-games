import { MAX_PLAYERS_PER_ROOM } from '@shared/constants'
import { toCarInput, type CarInput } from '@shared/games/cars/controls'
import { localPlayerId, slotInput, type GameInputLike, type LocalGameInput } from '@shared/local-players'

/**
 * Pieces of the client-side prediction every car game shares (`Predict.sim` from `@colyseus/sdk`):
 * our cars take their slot of each command, other players' cars repeat the input the server last
 * applied to them, and the predicted pose keeps a fixed slot of fields per seat.
 */

/** Names of one car's fields in a predicted pose. */
export interface PoseFields { x: string, y: string, angle: string }

/** A player car's: with its trailer's (`tx` / `ty` / `ta`, if it tows one). */
export interface SeatPoseFields extends PoseFields { tx: string, ty: string, ta: string }

/**
 * Pose field names of each seat: the SDK takes the field set from the first pose, so it can't
 * follow cars coming and going; a fixed slot per seat can.
 */
export const SEAT_FIELDS: readonly SeatPoseFields[] = Array.from({ length: MAX_PLAYERS_PER_ROOM }, (_, seat) => ({
  x: `x${seat}`, y: `y${seat}`, angle: `a${seat}`, tx: `tx${seat}`, ty: `ty${seat}`, ta: `ta${seat}`,
}))
export const seatFields = (seat: number) => SEAT_FIELDS[seat % SEAT_FIELDS.length]

/** Our connection's players (their ids), by controller slot. */
export function localPlayerIds(players: ReadonlyMap<string, { owner: string, slot: number }>, sessionId: string): Map<number, string> {
  const ids = new Map<number, string>()
  for (const player of players.values()) {
    if (player.owner === sessionId) ids.set(player.slot, localPlayerId(sessionId, player.slot))
  }
  return ids
}

const slotScratch: GameInputLike = { x: 0, y: 0, buttons: 0 }

/** Each of our cars (by controller slot) takes its slot of a command, into `carInputs`. */
export function setLocalCarInputs(command: LocalGameInput, localIdBySlot: ReadonlyMap<number, string>, carInputs: Map<string, CarInput>) {
  localIdBySlot.forEach((id, slot) => {
    carInputs.set(id, toCarInput(slotInput(command, slot, slotScratch), carInputs.get(id)))
  })
}

/** The input the server last applied to a car (`Car.inX` etc. in the room state). */
export interface AppliedCarInput {
  inX: number
  inY: number
  inButtons: number
}

const wireScratch: GameInputLike = { x: 0, y: 0, buttons: 0 }

/**
 * Other players' cars repeat the input the server last applied to them until the next update
 * (into `carInputs`; cars that are gone lose theirs). Ours (`localIds`) are left alone.
 */
export function repeatRemoteCarInputs(
  cars: ReadonlyMap<string, AppliedCarInput>,
  localIds: ReadonlySet<string>,
  carInputs: Map<string, CarInput>,
) {
  for (const id of carInputs.keys()) {
    if (!localIds.has(id) && !cars.has(id)) carInputs.delete(id)
  }
  for (const [id, car] of cars) {
    if (localIds.has(id)) continue
    wireScratch.x = car.inX
    wireScratch.y = car.inY
    wireScratch.buttons = car.inButtons
    carInputs.set(id, toCarInput(wireScratch, carInputs.get(id)))
  }
}
