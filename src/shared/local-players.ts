import { NAME_MAX_LENGTH } from "./constants.js";

/**
 * Local players: one connection (a browser tab) has `MAX_LOCAL_PLAYERS` controller slots
 * (0-based here, shown as 1..4), each filled by a gamepad on the client. It joins a room with some
 * of them (not necessarily consecutive: slots 0 and 2 = "Kris 1" and "Kris 3"; a single one = "Kris"); each is a full
 * player in the room, keyed by `localPlayerId(sessionId, slot)` (slot 0's id is the plain sessionId).
 * Games are tied to the slot, not to a pad: whichever pad fills the slot controls that player.
 */
export const MAX_LOCAL_PLAYERS = 4;

/** One player's slot of the wire input every mini-game shares (the server's `GameInput`), structurally. */
export interface GameInputLike {
  x: number;
  y: number;
  buttons: number;
}

/** The room-wide id of a connection's local player (the key in `players`, `cars`, ...). */
export const localPlayerId = (sessionId: string, slot: number): string =>
  (slot === 0 ? sessionId : `${sessionId}:${slot}`);

/**
 * Display name of a local player: the plain name when the connection has just one player (whatever
 * its slot), otherwise "<name> <slot number>" ("Kris 1", "Kris 3", ...).
 */
export const localPlayerName = (name: string, slot: number, players: number): string => {
  if (players <= 1) { return name; }
  const suffix = ` ${slot + 1}`;
  return name.slice(0, NAME_MAX_LENGTH - suffix.length).trimEnd() + suffix;
};

/**
 * The slots a join asks for (`options.localPlayers`): a list of slots (distinct, sorted, invalid ones
 * dropped), or a count n = slots 0..n-1; never empty (slot 0 by default).
 */
export const sanitizeLocalSlots = (raw: unknown): number[] => {
  if (typeof raw === "number" && Number.isFinite(raw)) {
    const n = Math.max(1, Math.min(MAX_LOCAL_PLAYERS, Math.floor(raw)));
    return Array.from({ length: n }, (_, slot) => slot);
  }
  const slots = Array.isArray(raw)
    ? [...new Set(raw.filter(s => Number.isInteger(s) && s >= 0 && s < MAX_LOCAL_PLAYERS) as number[])].sort()
    : [];
  return slots.length > 0 ? slots : [0];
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
