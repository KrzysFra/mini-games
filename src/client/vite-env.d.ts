/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Sandbox mode: the mini-game id every client starts in (see `core/sandbox.ts`). */
  readonly VITE_SANDBOX?: string
  /** Dev tool mode: the tool the game starts instead of the Lobby (see `core/devtool.ts`). */
  readonly VITE_DEVTOOL?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
