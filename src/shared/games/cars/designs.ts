import {
  sanitizeCarCombinationSpec, sanitizeCarDesign, type CarCombinationSpec, type CarDesign,
} from "./car-design.js";
import { DESIGN_FILES } from "./designs/index.js";

/**
 * The car designs there are: the files in `designs/` (made with the `car-editor` dev tool, listed
 * by the generated `designs/index.ts`), by name. Files that aren't valid designs (combinations
 * included) are left out.
 */
export const CAR_DESIGNS: Readonly<Record<string, CarDesign>> = Object.fromEntries(
  DESIGN_FILES.map(sanitizeCarDesign).filter(design => design !== undefined).map(design => [design.name, design]),
);

export const DEFAULT_CAR_DESIGN_NAME = "default";

/** The car every car game drives (until there's a car selection): today's car, `designs/default.json`. */
export const DEFAULT_CAR_DESIGN: CarDesign = CAR_DESIGNS[DEFAULT_CAR_DESIGN_NAME];
if (!DEFAULT_CAR_DESIGN) throw new Error("designs/default.json is missing or not a valid car design");

/** Every design's name, alphabetically. */
export const CAR_DESIGN_NAMES: readonly string[] = Object.keys(CAR_DESIGNS).sort();

/** A design by name; unknown names get the default. */
export const carDesign = (name: string | undefined): CarDesign => CAR_DESIGNS[name] ?? DEFAULT_CAR_DESIGN;

/** Each car body's design (set by `createCarBody`); bodies without one drive as the default car. */
const bodyDesigns = new WeakMap<object, CarDesign>();

export const setCarDesignOf = (body: object, design: CarDesign): void => {
  bodyDesigns.set(body, design);
};

/** The design a car body was made from (`createCarBody`), else the default. */
export const carDesignOf = (body: object): CarDesign => bodyDesigns.get(body) ?? DEFAULT_CAR_DESIGN;

// --- Combinations: a car towing a trailer, driven as one

/** A combination with its designs resolved (`resolveCombination`): what `placeCar` builds. */
export interface CarCombination {
  name: string;
  kind: "combination";
  car: CarDesign;
  trailer: CarDesign;
  maxAngle: number;
}

/** What a player can drive: one design, or a combination (a car towing a trailer). */
export type CarModel = CarDesign | CarCombination;

export const isCombination = (model: CarModel): model is CarCombination =>
  (model as CarCombination).kind === "combination";

/** The model's front unit: the design itself, or the combination's (towing) car. */
export const frontDesign = (model: CarModel): CarDesign => (isCombination(model) ? model.car : model);

/**
 * Why a combination can't be built from these designs (a message), or undefined if it can: both
 * designs exist, the car has a hitch, the trailer a kingpin, and they are two different designs.
 */
export function combinationProblem(
  spec: CarCombinationSpec, designs: Readonly<Record<string, CarDesign>> = CAR_DESIGNS,
): string | undefined {
  const car = designs[spec.car];
  const trailer = designs[spec.trailer];
  if (!car) return `no design "${spec.car}"`;
  if (!trailer) return `no design "${spec.trailer}"`;
  if (spec.car === spec.trailer) return "the car and the trailer are the same design";
  if (!car.hitch) return `"${spec.car}" has no hitch`;
  if (!trailer.kingpin) return `"${spec.trailer}" has no kingpin`;
  return undefined;
}

/** A combination with its designs (from `designs`, default: the saved ones), or undefined if it can't be built. */
export function resolveCombination(
  spec: CarCombinationSpec, designs: Readonly<Record<string, CarDesign>> = CAR_DESIGNS,
): CarCombination | undefined {
  if (combinationProblem(spec, designs)) return undefined;
  return { name: spec.name, kind: "combination", car: designs[spec.car], trailer: designs[spec.trailer], maxAngle: spec.maxAngle };
}

/** The combinations there are (the `kind: "combination"` files in `designs/` that resolve), by name. */
export const CAR_COMBINATIONS: Readonly<Record<string, CarCombination>> = Object.fromEntries(
  DESIGN_FILES.map(sanitizeCarCombinationSpec).filter(spec => spec !== undefined)
    .map(spec => resolveCombination(spec)).filter(combination => combination !== undefined)
    .map(combination => [combination.name, combination]),
);

/** Everything drivable by name: the designs and the combinations. */
export const CAR_MODELS: Readonly<Record<string, CarModel>> = { ...CAR_DESIGNS, ...CAR_COMBINATIONS };

/** Every model's name, alphabetically. */
export const CAR_MODEL_NAMES: readonly string[] = Object.keys(CAR_MODELS).sort();

/** A model by name (unknown or "": the default car). */
export const carModel = (name: string | undefined): CarModel => CAR_MODELS[name] ?? DEFAULT_CAR_DESIGN;
