/**
 * Each player's three colors (0xRRGGBB), picked in game selection: the border, the main (fill) and
 * the accent (center dot) of their color square.
 */
export interface PlayerColors {
  border: number;
  main: number;
  accent: number;
}

export type ColorPart = keyof PlayerColors;

/** The parts in the order a player picks them (X in game selection: all three in turn). */
export const COLOR_PARTS: readonly ColorPart[] = ["border", "main", "accent"];

/** Default sets: a new player without stored colors gets the first whose main color isn't taken. */
export const PLAYER_COLOR_SETS: readonly PlayerColors[] = [
  { border: 0x000000, main: 0xd94c4c, accent: 0xffffff },
  { border: 0x000000, main: 0x4c7ad9, accent: 0xffffff },
  { border: 0x000000, main: 0x47ab6f, accent: 0xffffff },
  { border: 0x000000, main: 0xe0c068, accent: 0x000000 },
  { border: 0x000000, main: 0x9a5cd6, accent: 0xffffff },
  { border: 0x000000, main: 0xe08a3c, accent: 0x000000 },
  { border: 0x000000, main: 0x4cc3c9, accent: 0x000000 },
  { border: 0x000000, main: 0xe07ab8, accent: 0xffffff },
];

/** A color: an integer 0..0xFFFFFF; anything else is undefined. */
export const sanitizeColor = (raw: unknown): number | undefined =>
  (typeof raw === "number" && Number.isInteger(raw) && raw >= 0 && raw <= 0xffffff ? raw : undefined);

/** All three colors, each valid; otherwise undefined. */
export const sanitizePlayerColors = (raw: unknown): PlayerColors | undefined => {
  if (typeof raw !== "object" || raw === null) { return undefined; }
  const { border, main, accent } = raw as Record<string, unknown>;
  const colors = { border: sanitizeColor(border), main: sanitizeColor(main), accent: sanitizeColor(accent) };
  return colors.border === undefined || colors.main === undefined || colors.accent === undefined
    ? undefined : colors;
};

/** The first default set whose main color no one has yet (all taken: the first set). */
export const defaultPlayerColors = (usedMains: readonly number[]): PlayerColors =>
  ({ ...(PLAYER_COLOR_SETS.find(set => !usedMains.includes(set.main)) ?? PLAYER_COLOR_SETS[0]) });
