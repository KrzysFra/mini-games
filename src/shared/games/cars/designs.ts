import { sanitizeCarDesign, type CarDesign } from "./car-design.js";
import { DESIGN_FILES } from "./designs/index.js";

/**
 * The car designs there are: the files in `designs/` (made with the `car-editor` dev tool, listed
 * by the generated `designs/index.ts`), by name. Files that aren't valid designs are left out.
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
