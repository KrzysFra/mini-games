import { CAR_DESIGNS, CAR_MODEL_NAMES, DEFAULT_CAR_DESIGN_NAME } from "./designs.js";

/**
 * The car pick at the start of a car game (car-roquelike, car-arena-race): every player picks
 * their car before the first round starts (`Car.picked`, `carPicking` in the room state; the
 * client's `CarPickOverlay`).
 */

/**
 * The cars a player can pick (`CAR_MODELS` names), the default first: every design and combination
 * (a car towing a trailer), except a lone trailer (a design with a kingpin).
 */
export const PICKABLE_CARS: readonly string[] = [
  DEFAULT_CAR_DESIGN_NAME,
  ...CAR_MODEL_NAMES.filter(name => name !== DEFAULT_CAR_DESIGN_NAME && !CAR_DESIGNS[name]?.kingpin),
];

export const isPickableCar = (name: unknown): name is string =>
  typeof name === "string" && PICKABLE_CARS.includes(name);
