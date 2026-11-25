import { NAME_MAX_LENGTH } from "./constants.js";
import type { GameInputLike } from "./games/car-roquelike/controls.js";

/**
 * Local players: one connection (a browser tab) can carry several players, one per gamepad
 * (keyboard + the first pad = slot 0). Each is a full player in the room, keyed by
 * `localPlayerId(sessionId, slot)`; slot 0's id is the plain sessionId.
 */
export const MAX_LOCAL_PLAYERS = 4;

/** The room-wide id of a connection's local player (the key in `players`, `cars`, ...). */
export const localPlayerId = (sessionId: string, slot: number): string =>
  (slot === 0 ? sessionId : `${sessionId}:${slot}`);

/** Display name of a local player: the tab's name for slot 0, "<name> 2", "<name> 3", ... for the others. */
export const localPlayerName = (name: string, slot: number): string => {
  if (slot === 0) { return name; }
  const suffix = ` ${slot + 1}`;
  return name.slice(0, NAME_MAX_LENGTH - suffix.length).trimEnd() + suffix;
};

/** How many local players a join asks for (`options.localPlayers`), clamped to 1..`MAX_LOCAL_PLAYERS`. */
export const sanitizeLocalPlayerCount = (raw: unknown): number => {
  const n = typeof raw === "number" && Number.isFinite(raw) ? Math.floor(raw) : 1;
  return Math.max(1, Math.min(MAX_LOCAL_PLAYERS, n));
};

/** A slot from a message payload (`{ slot }`); anything else is slot 0. */
export const sanitizeSlot = (raw: unknown): number =>
  (typeof raw === "number" && Number.isInteger(raw) && raw >= 0 && raw < MAX_LOCAL_PLAYERS ? raw : 0);

/**
 * The wire input of a connection with local players (the server's `GameInput`): slot 0 in
 * `x`, `y`, `buttons`, slots 1..3 in the numbered fields.
 */
export interface LocalGameInput extends GameInputLike {
  x1: number;
  y1: number;
  b1: number;
  x2: number;
  y2: number;
  b2: number;
  x3: number;
  y3: number;
  b3: number;
}

type SlotKeys = { x: keyof LocalGameInput, y: keyof LocalGameInput, b: keyof LocalGameInput };
/** Field names of each slot. */
export const SLOT_FIELDS: SlotKeys[] = [
  { x: "x", y: "y", b: "buttons" },
  { x: "x1", y: "y1", b: "b1" },
  { x: "x2", y: "y2", b: "b2" },
  { x: "x3", y: "y3", b: "b3" },
];

/** One slot's input out of a connection's wire input (missing fields = 0). Writes into `out`. */
export const slotInput = (input: Partial<LocalGameInput>, slot: number, out: GameInputLike): GameInputLike => {
  const f = SLOT_FIELDS[slot];
  out.x = input[f.x] ?? 0;
  out.y = input[f.y] ?? 0;
  out.buttons = input[f.b] ?? 0;
  return out;
};

/** Write one slot's input into a connection's wire input. */
export const setSlotInput = (input: Partial<LocalGameInput>, slot: number, value: GameInputLike) => {
  const f = SLOT_FIELDS[slot];
  input[f.x] = value.x;
  input[f.y] = value.y;
  input[f.b] = value.buttons;
};
