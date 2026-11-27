/**
 * Dev tools (dev only): set `VITE_DEVTOOL=<tool id>` in `.env.local` and restart `npm run dev`; the
 * game then starts that tool instead of the Lobby (the ids: `devtools/registry.ts`). Unset or
 * empty: off. Outside `npm run dev` it's always off, and builds leave the tools out entirely.
 */
export const DEV_TOOL: string | undefined = import.meta.env.DEV
  ? import.meta.env.VITE_DEVTOOL?.trim() || undefined
  : undefined
