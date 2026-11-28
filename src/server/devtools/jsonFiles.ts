import express, { type Router } from "express";
import fs from "node:fs/promises";
import path from "node:path";

/**
 * Dev only: a dev tool's access to a folder of named JSON files in the working copy (the
 * car-arena-race maps, the car designs), with a generated `index.ts` importing them all:
 * - `GET /` → the files' names, alphabetically;
 * - `GET /:name` → one file (404 if there's none);
 * - `PUT /:name` (JSON) → saved as `<name>.json` (sanitized, named by the URL), and `index.ts`
 *   rewritten, so the games pick it up.
 */
export interface JsonFilesOptions {
  dir: string;
  /** What a file is called in errors ("map", "car design"). */
  noun: string;
  isName: (name: unknown) => name is string;
  /** The value to save for a PUT body named `name`, or undefined if it isn't valid. */
  sanitize: (body: unknown, name: string) => unknown;
  /** `index.ts`: its first line, each import's variable prefix, and the exported list's name. */
  indexComment: string;
  importPrefix: string;
  exportName: string;
}

/** The names of the JSON files in `dir`, alphabetically. */
async function fileNames(dir: string, isName: (name: unknown) => name is string): Promise<string[]> {
  const files = await fs.readdir(dir);
  return files.filter(file => file.endsWith(".json")).map(file => file.slice(0, -".json".length)).filter(isName).sort();
}

/** Rewrite `index.ts`: one import per file. */
async function writeIndex(options: JsonFilesOptions): Promise<void> {
  const names = await fileNames(options.dir, options.isName);
  const lines = [
    options.indexComment,
    ...names.map((name, i) => `import ${options.importPrefix}${i} from "./${name}.json";`),
    "",
    `export const ${options.exportName}: unknown[] = [${names.map((_, i) => `${options.importPrefix}${i}`).join(", ")}];`,
    "",
  ];
  await fs.writeFile(path.join(options.dir, "index.ts"), lines.join("\n"));
}

export function jsonFilesRouter(options: JsonFilesOptions): Router {
  const { dir, noun, isName, sanitize } = options;
  const router = express.Router();

  router.get("/", async (_req, res) => {
    res.json(await fileNames(dir, isName));
  });

  router.get("/:name", async (req, res) => {
    const { name } = req.params;
    if (!isName(name)) { res.status(400).json({ error: `Invalid ${noun} name` }); return; }
    try {
      res.json(JSON.parse(await fs.readFile(path.join(dir, `${name}.json`), "utf8")));
    } catch {
      res.status(404).json({ error: `No ${noun} "${name}"` });
    }
  });

  router.put("/:name", express.json({ limit: "1mb" }), async (req, res) => {
    const { name } = req.params;
    const value = isName(name) ? sanitize(req.body, name) : undefined;
    if (!value) { res.status(400).json({ error: `Not a valid ${noun} (names: a-z, 0-9, - and _)` }); return; }
    await fs.writeFile(path.join(dir, `${name}.json`), `${JSON.stringify(value, null, 2)}\n`);
    await writeIndex(options);
    res.json(value);
  });

  return router;
}
