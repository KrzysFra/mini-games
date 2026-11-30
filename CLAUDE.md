# Mini Games

Browser-based multiplayer mini-games collection. Early development stage.

## Stack
- **Client**: Phaser 4 (TypeScript), bundled by Vite 8
- **Server**: Colyseus 0.18 (`colyseus`, `@colyseus/schema` v5), Express 5
- **Runtime**: Node >= 22, ESM (`"type": "module"`)
- **Deploy**: Colyseus Cloud — client and server ship together as one app (pm2 via `ecosystem.config.cjs`,
  runs `dist/server/server.mjs`). Keep it a single deployable; don't split client/server hosting.

## Commands
- `npm start` / `npm run dev` — Vite dev server; the `colyseus/vite` plugin runs the server in-process
  (one port, rooms hot-reload, client does full reload)
- `npm test` — mocha + `@colyseus/testing` against the real server (`test/*.test.ts`)
- `npm run build` — builds `dist/client` and `dist/server`
- `npm run loadtest` — `@colyseus/loadtest` with `loadtest/example.ts`
- `npm run build:glyphs` — regenerates `public/fonts/pad-glyphs.otf` (committed) from `scripts/build-pad-glyphs.ts`
- `npm run cpu-maps` — the CPU harness (`scripts/cpu-map-harness.ts`) on the `CPU_` car-arena-race maps, once per CPU level
  (see car-arena-race in Notes); `npm run cpu-duel` — head-to-head CPU levels (win shares, one process per map);
  `npm run cpu-volley` — pill-volley's CPU harness (`scripts/pill-volley-harness.ts`: CPU-only matches, every team size and skill)
- Dev-only routes: `/playground`, `/monitor`, `/dev/arena-maps` (disabled when `NODE_ENV=production`)

## Structure
```
src/server/            Colyseus server — app.config.ts (Vite serverEntry), rooms/, rooms/schema/
src/client/            Phaser client — main.ts (entry, game switcher), core/ (shared client services)
src/client/core/network.ts   the single shared Colyseus Client (same-origin endpoint)
src/client/core/player-name.ts   player name persisted in localStorage (load/save, failure-safe)
src/client/core/player-colors.ts   each controller slot's colors persisted in localStorage (`storedColorsBySlot` = the `colors` join option)
src/client/core/color-wheel.ts   the color wheel's pure math (`wheelColor`: stick → color; test/color-wheel.test.ts)
src/client/core/local-players.ts   this tab's controller slots: pad per slot (reconcilePads, vacateSlot),
                        padOfSlot/slotOfPad, PAD_* button indices; see Local players in Notes
src/client/core/gamepad-indicator.ts   top-left box on every scene: controller icon + connected pad count + the `PAD.Y` glyph
src/client/core/fps-counter.ts   tiny FPS label in the very top left of every scene (10 CSS px whatever the scale, above everything)
src/client/core/pad-glyphs.ts   `PAD.A/B/X/Y`, `DPAD.up/right/down/left`: positional glyphs of the `PadGlyphs` font
                        (`loadPadGlyphFont`, awaited in main.ts before the game starts); see Button glyphs in Conventions
src/client/core/ui.ts   shared menu widgets: createButton / setButtonEnabled / setButtonLabel / pressButton /
                        setButtonFocused, FONT_FAMILY, textStyle, titleStyle, createPadGlyph / setPadGlyphLit, HTML
                        ones for panels over the game: createHtmlButton, htmlInputStyle
src/client/core/menu-nav.ts   `MenuNav`: gamepad navigation for menu scenes (see Menu navigation in Notes)
src/client/core/nav-target.ts   `navTarget`: MenuNav's pure "nearest item that way" pick (scale-free: item
                        positions in any units, list indices too; test/menu-nav.test.ts)
src/client/core/text-keyboard.ts   `TextKeyboard`: on-screen QWERTY keyboard overlay for typing with a gamepad
src/client/core/sandbox.ts   `SANDBOX_GAME` from `VITE_SANDBOX` (dev only), see Sandbox mode in Notes
src/client/core/devtool.ts   `DEV_TOOL` from `VITE_DEVTOOL` (dev only), see Dev tools in Notes
src/client/devtools/   dev tools (never in builds): registry.ts (`VITE_DEVTOOL` id → lazy scene config),
                       car-arena-race-editor/ (MapEditor.ts (the scene), EditorPanel.ts (HTML side panel),
                       endDrag.ts (reshaping a piece by dragging one of its ends),
                       roadDrag.ts (solving a `road` piece through its three drag points),
                       selection.ts (moving / turning / snapping a group of pieces, joined ends),
                       buildingDrag.ts (a building's corner resize and rotate handle),
                       mapFiles.ts (the map route, via devFiles.ts)),
                       car-editor/ (CarEditor.ts (the scene: design view), CarTestDrive.ts (the test drive scene),
                       CarEditorPanel.ts (HTML side panel), designDrag.ts (pure: handles, hit tests, drags),
                       TestCars.ts (the test drive's waypoint cars), testCarRoutes.ts (pure: their routes),
                       TestCarsPanel.ts (the panel's Test cars mode), setups/ (saved test car setups)),
                       devFiles.ts (`filesApi(route)`: list / load / save of a dev JSON files route)
src/client/core/session.ts   the game room the player is in (`currentRoom`), outlives scenes; keeps its
                             reconnection token in sessionStorage so the Lobby resumes it after a reload
src/client/sandbox/    experiments & prototypes (examples/, pill-move/) — not real games
src/client/game/scenes Lobby.ts (startup scene: connects to the `lobby` room, name input, live room list,
                       create/join), GameSelectionRoom.ts (after entering a room, gamepad-driven: game card, 8 player bars
                       (color square, name, ready state right; ours have a second row of labeled A / B / X hints; X → ColorPicker.ts, a color wheel around the square) — all rendered from the room state; the creator's
                       gear (or Start) → SettingsPanel.ts, a full-screen HTML panel with the selected game's settings editor)
src/client/games/      mini-game scenes: registry.ts (`MINI_GAMES` id → scene key + lazy `import()`),
                       MiniGameParent.ts (base: room handlers, back to selection/lobby, the Start menu),
                       GameMenu.ts (the in-game menu overlay, see In-game menu in Notes),
                       settings.ts (`MINI_GAMES` id → room settings editor; none = "No settings available"),
                       placeholder/PlaceholderGame.ts (one dot per player, any key → random color),
                       cars/ (client code every car game shares: carShape.ts (car sprite, `carPaint`: the player's colors, `CAR_COLORS` by seat for CPU cars),
                       ground.ts (dirt texture, road colors/lines), roadDrawing.ts (`drawRoadPiece` / `drawRoadAsphalt` /
                       `drawRoadMarkings`: a road piece's look), playerInput.ts (slot pads → `GameInput`),
                       prediction.ts (per-seat pose fields, local/remote car inputs for `predict.sim`),
                       motionBlur.ts (`CarMotionBlur`: faded copies of each car along its on-screen movement
                       since the last frame; on/off and tuning in `MOTION_BLUR`)),
                       car-roquelike/ (see car-roquelike in Notes: CarRoquelikeGame.ts (the scene), RoadView.ts
                       (dirt + road pieces), DestructionView.ts (void + crumbling edge),
                       CpuDrivers.ts, SettingsEditor.ts (obstacle weights table)),
                       car-arena-race/ (CarArenaRaceGame.ts, ArenaGroundView.ts (dirt + a map's pieces),
                       SettingsEditor.ts (CPUs, CPU mix, goal ground, map picker)),
                       pill-street/ (see pill-street in Notes: PillStreetGame.ts (the scene), PillCharacter.ts (the
                       pill rig), keyframes.ts (pure keyframe animation: `RigPose`, `IDLE` / `RUN` / `BLINK`,
                       `CharacterAnimator`; sport poses / clips for pill-volley), StreetView.ts (backdrop + props as oblique boxes)),
                       pill-volley/ (see pill-volley in Notes: PillVolleyGame.ts (the scene), CourtView.ts (beach, court,
                       net; baked into textures), BallView.ts (ball, shadow, trail, landing marker; `Effects`), VolleyHud.ts
                       (scoreboard, banners), sounds.ts (Web Audio synth), SettingsEditor.ts)
src/server/devtools/   dev-only routes: jsonFiles.ts (`jsonFilesRouter`: a folder of named JSON files + generated
                       index.ts), arenaMaps.ts (`/dev/arena-maps`), carDesigns.ts (`/dev/car-designs`),
                       testCarSetups.ts (`/dev/test-car-setups`)
src/server/games/      server side of mini-games that simulate: registry.ts (`MINI_GAMES` id → `ServerMiniGame`
                       factory), types.ts, cars/playerCars.ts (`takeCarInputs`: one input per connection →
                       each player's car; `freeSeat`), car-roquelike/CarRoquelikeSim.ts (authoritative matter
                       world), car-arena-race/ (CarArenaRaceSim.ts; its CPU drivers are in
                       shared/games/car-arena-race/), pill-street/PillStreetSim.ts (pills + CPU
                       wanderers), pill-volley/ (PillVolleySim.ts (teams, CPU fill), VolleyCpu.ts (CPU players)); server/devtools/arenaMaps.ts (dev-only map file route)
src/shared/games/      per-game shared code. cars/ = what every car game shares: constants.ts (car size, top
                       speed, physics step, handling tuning, `DIRT_SPEED_FACTOR`), controls.ts (input →
                       `CarControls`), handling.ts (axle-model tyre forces from the body's design, `driveCar`), world.ts (`CarPhysics`:
                       engine + player car bodies, `CarSnapshot`, `placeCar(…, design?)`, `stepCarPhysics(…, speedFactorAt)`),
                       car-design.ts (`CarDesign`, `sanitizeCarDesign`, `carSpec`), designs/ (`<name>.json` + generated
                       index.ts), designs.ts (`CAR_DESIGNS`, `DEFAULT_CAR_DESIGN`, `carDesign`, `carDesignOf(body)`),
                       road-piece.ts (`RoadPieceShape`: straights and corners, `pointOnPieceShape`, `pieceEnds`,
                       `locateOnPiece` / `isOnPiece` / `distanceToPiece`).
                       car-roquelike/ (constants, physics.ts (`CarWorld` = `CarPhysics` + road, obstacles,
                       rounds), map.ts, destruction.ts, road.ts, obstacles.ts (obstacle cars: kinds, spawn
                       rolls, driving)), car-arena-race/ (arena.ts (`isOnRoad(map, …)`, `stepArena(map, …)`),
                       map.ts (`ArenaMap`, `sanitizeArenaMap`, `snapPiece`), map-piece.ts (`MapPiece`: road
                       pieces + `road` pieces), building.ts (`MapBuilding`, `setBuildingBodies`), maps/ (`<name>.json` + generated
                       index.ts), maps.ts (`ARENA_MAPS`, `arenaMap`), settings.ts (`{ map, cpus, goalGround, cpuMix }`),
                       cpu-mix.ts (CPU levels: `CpuMix`, `cpuLevelsFor`), CpuDriver.ts (CPU cars: `NavGrid` A*, `cpuTarget`;
                       pure, `random` injected; the server's CPUs and the car editor's test cars), CpuStrategy.ts (hard CPUs:
                       orange or green, `strategyValues`, `winChance`), spawn.ts,
                       round.ts (countdown, lives, win timing, `stepArenaRound`), circles.ts (green / orange circle rules)),
                       pill-street/ (constants.ts (field, `DEPTH_SCALE`, walking), projection.ts (`toScreen`,
                       `groundAt`, `depthOrder`; `ObliqueProjection` / `project` with a shear), world.ts (`PillWorld`,
                       `stepPillWorld`, `PROPS`, `spawnPoint`, walls as `WallRect`s, `WalkTuning`)),
                       pill-volley/ (constants.ts (court, net, `VOLLEY_VIEW`, jump, reach, shots), ball.ts (`stepBall`,
                       launches), world.ts (`VolleyWorld`, `stepVolleyWorld`: touches + rules), settings.ts)
src/server/rooms/MainLobbyRoom.ts   built-in LobbyRoom + player names (join option `name`, `setName` msg)
src/server/rooms/GameSelectionRoom.ts   the game room (type `my_room`): selection → playing
src/server/rooms/SandboxRoom.ts   dev-only `sandbox` room (extends GameSelectionRoom)
src/shared/            code used by BOTH sides: constants, player-name sanitizing, player-colors.ts (`PlayerColors`, default sets, sanitizing), games.ts (`MINI_GAMES`
                       list: car-roquelike first/default, car-arena-race, pill-volley, pill-street, then placeholders), game-settings.ts (per-game
                       room settings sanitizers),
                       pure simulation logic
public/                static assets (served at /, e.g. 'assets/block.png'; fonts/pad-glyphs.otf)
scripts/               dev tools run with tsx: build-pad-glyphs.ts (the `PadGlyphs` font, via `opentype.js`),
                       cpu-map-harness.ts, pill-volley-harness.ts (the CPU harnesses)
test/                  server tests; all files share one booted server via `test/server.ts`
```
Target layout as games are added: `server/games/<game>/`, `client/games/<game>/`, `shared/games/<game>/`.

### Import rules
- `client/` and `server/` may import from `shared/`, **never from each other** (keeps server-only
  `colyseus` code out of the browser bundle).
- Client code uses `@colyseus/sdk`; server code uses `colyseus` / `@colyseus/schema`.
- Use the shared `client` from `src/client/core/network.ts` — don't create new `Client` instances.

## Conventions
- **Client switching**: each client game/scene exports a `config<Name>` (`Types.Core.GameConfig`
  partial, at minimum `{ scene }`) and is registered in the `games` array in `src/client/main.ts`.
  `main.ts` provides the common config (1920×1080, `Scale.FIT`, `parent: 'game-container'`).
  Ctrl+←/→ cycles games (ignored while an `<input>` has focus). The first entry is the startup scene.
- **Mini-games**: one persistent Phaser `Game` runs Lobby → GameSelectionRoom → mini-game; don't create a
  new `Game` per mini-game (destroying it leaves the room). A mini-game extends `MiniGameParent`
  (`createGame` / `renderState`, optional `onDroppedChanged` / `disposeGame`) and is listed in
  `src/client/games/registry.ts`; GameSelectionRoom loads and `scene.add`s it when `phase` becomes `"playing"`.
  Physics is per scene: `super({ key, physics: { default: 'arcade' | 'matter', ... } })`, none if omitted;
  external engines are created in `createGame`, stepped in `update`, freed in `disposeGame`.
- **Button glyphs**: player-facing text never names the face buttons A, B, X, Y by letter. It shows their position
  instead: `PAD.A` etc. (`core/pad-glyphs.ts`; four circles in a diamond, the button's one filled: A bottom, B right,
  X left, Y top), inline in any string (`` `Press ${PAD.A} to join` ``). They're characters of the single-color
  `PadGlyphs` font (Private Use Area U+E000..E003, `unicode-range` limited, so they take the text color), so every
  Phaser or HTML font lists it first: use `FONT_FAMILY` / `textStyle` from `core/ui.ts`, never a bare `Arial`. A
  standalone hint that lights up: `createPadGlyph` / `setPadGlyphLit`. The D-pad directions are glyphs too, `DPAD.up`
  etc. (U+E004..E007: a cross, the pressed arm filled; not used yet). Other buttons (Start, Back, L1, …) stay words.
- **HTML inputs in scenes**: append the element to `this.game.domContainer` with absolute positioning in
  game coordinates (the container is game-sized and CSS-scaled with the canvas), set
  `pointer-events: auto`, remove it on scene `shutdown` and `destroy`, and add `dom: { createContainer: true }` to the
  scene's config. Don't use Phaser `DOMElement` (`this.add.dom`) in scenes with extra cameras: it is
  repositioned per camera, and any camera that `ignore`s it sets `display: none` on it.
- **Server rooms**: registered in `src/server/app.config.ts` via `defineRoom`. State is defined with the
  `schema({...})` / `t.*` API plus `SchemaType<>` type exports (not decorators).
- **Player input**: sent through `Room.defineInput()` with a `sanitize` clamp — never trust client values.
  Simulation runs on a fixed timestep (`setFixedTimestep`, `TICK_RATE` in `shared/constants.ts`).
  `GameSelectionRoom` has one input schema for every mini-game, `GameInput`: per connection, one slot per
  local player (`x`, `y`, `buttons` = slot 0, `x1`/`y1`/`b1`..`x3`/`y3`/`b3`; axes clamped to -1..1,
  `buttons` bitmask of held buttons, see `INPUT_BUTTONS`: `ACTION` = A, `SECONDARY` = X; read with `slotInput`); an empty tick repeats the connection's last
  input (`idle`). Its fixed tick steps the running `ServerMiniGame` (created by `startGame()` when `phase`
  becomes `"playing"`, disposed by `stopGame()`), which takes exactly one input per **connection** per tick
  (`inputs.get(sessionId).next()`, then each of its players' slots), never one per player.
- **Physics engines for multiplayer**: use standalone `matter-js` in `src/shared/games/<game>/`, not
  Phaser's Matter plugin (Phaser steps it on its render clock; rollback needs fixed-dt stepping and
  replay, and the server needs the same engine). Phaser only draws.
- **Shared simulation code** (`src/shared/`) must be pure: a function of (state, input, dt) only — no
  clocks, randomness, or outside reads — so client prediction matches the server. Use structural
  interfaces, not schema classes.
- **Code style**:
  - Client: 2-space indent, single quotes, no semicolons, extensionless relative imports.
  - Server/shared/test: 2-space indent, double quotes, semicolons, relative imports with `.js` extension.
- TypeScript: `strict` but `strictNullChecks: false`; `experimentalDecorators` on,
  `useDefineForClassFields: false` (required by Colyseus schema).

## Notes
- The `/api/hello`, `/hi` routes are still from the `create-colyseus-app` template.
- Connection flow: the Lobby joins `lobby` (with `{ name }`) on startup; the server forces the listing
  filter to `my_room`. Create/Join call `client.create('my_room')` / `joinById` with `{ name, localPlayers }`, then
  the Lobby leaves `lobby` and starts `GameSelectionRoom`. `GameSelectionRoom` (server) rejects joins without a valid name
  and puts a display `title` ("<name>'s room") in its metadata — the listing's `name` is the room type.
- **Local players** (couch multiplayer, up to `MAX_LOCAL_PLAYERS` = 4 per tab, XInput's limit): only gamepads,
  the keyboard never controls a player. **No mouse or keyboard input at all**, except in the HTML text fields (the Lobby name input, `TextKeyboard`'s field) and in dev tools (see Dev tools): Phaser's keyboard / mouse / touch input is off (`main.ts`), `createButton` / `createHtmlButton` are gamepad only (`pressButton` / `pressHtmlButton`; HTML buttons have no pointer events). A tab has 4 **controller slots** (0-based in code, shown 1..4;
  `core/local-players.ts`): a connected pad without a slot takes the lowest free slot when A is
  pressed on it (only A; that press does nothing else), a pad that disconnects frees its slot; nothing remembers
  devices (`reconcilePads`, every `POST_STEP`, after the scenes saw the pad slotless; `trackLocalPads` in
  `main.ts`). The only way to give up a slot while connected is A + X + L1 + R1 in the controller setup screen
  (`vacateSlot`): the pad is slotless until its next A press. Players are slots, not
  pads: one connection carries all of a tab's players, one per slot in the room (may have gaps: slots 0 and 2 =
  "Kris 1" and "Kris 3"; a connection with a single player is just "Kris" whatever its slot; `localPlayerName`, the
  server renames on every add, from the name it joined with, `connectionName`). A tab enters a room (Create / Join
  / sandbox) with one slot (`localPlayers: [slot]`, `sanitizeLocalSlots`; a count n = slots 0..n-1 is accepted
  too): the slot of the pad whose A pressed the button, else the lowest slot with a pad (`firstFilledSlot`). Games read each player's input from the pad currently in its
  slot (`padOfSlot` / `slotOfPad`), so when a pad drops its player stays in, with no input, until another pad
  fills that slot. Player ids are `localPlayerId(sessionId, slot)` (`shared/local-players.ts`; slot 0 = the plain
  sessionId, others `"<sessionId>:<slot>"`); `players`, `cars`, winners etc. are keyed by player id, and
  `Player.owner`/`slot` say which connection and slot. Our other slots with a pad join in the game selection room: their empty
  bars say "Press A to join", A sends `addLocalPlayer`. B in the Lobby does nothing. In the game selection room, our players whose slot has no pad (disconnected or vacated) are removed (`removeLocalPlayer`; A joins again), except the connection's last player, which stays and shows "No controller" on its bar; elsewhere (in a game) they stay, and the
  gamepad box shows its count + "!" in red. Seats are players: the server rejects a join that
  doesn't fit (`players + localPlayers > MAX_PLAYERS_PER_ROOM`), locks the room when full (`updateCapacity`;
  not in the sandbox) and lists `metadata.players`. Gamepads are enabled game-wide (`input: { gamepad: true }`
  in `main.ts`); `PAD_A`/`PAD_B`/`PAD_BACK`/`PAD_START` are standard-mapping indices. On every scene, a box
  in the top left shows a controller icon and the number of pads in a slot (`core/gamepad-indicator.ts`, HTML
  in `game.domContainer`, attached per `Game` in `main.ts`, checked every step); with none it also covers the game
  with a "connect a gamepad and press A" overlay (blocks clicks; the box stays on top). **Not in mini-games**: while any
  `MiniGameParent` scene runs, the box is hidden (`mini-game-running` class on the DOM container, `style.css`) and Y is
  claimed on every pad (`claimPadY`), so the setup screen can't open; games get this by extending the base, nothing
  per game. Y on any pad (polled from `navigator.getGamepads()`
  each game step, `installControllerButtonIndicator` in `main.ts`) opens `scenes/ControllerButtonIndicator.ts`
  on top of whatever runs: 4 quarters (controller slots = Gamepad 1..4; pads only, no players), a controller graphic each
  lighting up the inputs of the pad in it, "Disconnect: A, X, L1, R1" (held together: `vacateSlot`); every slot's pad holding Start + Back closes it. While open, the other scenes keep running with their
  input off (`scene.input.enabled` / `keyboard.enabled`, re-applied every frame; pad buttons are synced
  without events on the way back so the held Start/Back don't fire), and the `controller-setup-open` class
  on the DOM container hides the HTML over the game, the gamepad box included (`style.css`). The car game drives with no input then.
- **Menu navigation** (`core/menu-nav.ts`): the Lobby makes a `MenuNav` and give it
  `NavItem`s (key, layout center, `setFocused`, optional `activate(pad)` / `button(index, pad)` (other buttons) / `horizontal(dir)` / `onFocus`),
  again whenever they're rebuilt (the highlight stays on the same key). The pads it accepts (Lobby: only
  Gamepad 1 = slot 0) move one shared highlight with D-pad / left stick to the nearest item that way (held = repeats; items with an
  optional `width` / `height` are compared by edges, and one overlapping the current item across the move, i.e. same row /
  column, always wins: the settings panel passes its elements' sizes, for wrapped rows of different-width buttons), A activates; hidden until a pad is first used
  (`revealed` option: shown from the start). `enabled = false` pauses a nav while another is on top; `destroy()` ends one early.
  Lobby: the name input, Create room, Retry, each room's Join (focusing a row scrolls it into view; Create / Join
  enter with the slot of the pad whose A pressed it, i.e. slot 0). A on the name input opens `core/text-keyboard.ts`
  (`TextKeyboard`): an HTML overlay with an on-screen QWERTY keyboard (digits, letters, Shift: off → next letter →
  caps lock, Space, ⌫, Done) and its own revealed `MenuNav` (the Lobby's is disabled meanwhile); A presses a key,
  B deletes, X cycles Shift, Start/Back/Done close it. Its text field keeps the focus, so the physical keyboard
  (Enter/Escape close) and mouse work in it too; edits go through `Lobby.onNameInput`. Y opens the
  controller setup screen from every pad, slot or not.
- **Game selection controls** (no buttons): A on a local player's pad toggles their ready (A on
  our slot that isn't in the room yet: it joins); B on Gamepad 1 leaves the room (the connection, all its players), B on Gamepad 2..4 removes that player again (`removeLocalPlayer`; the connection's last one: leaves the room); B lights on our
  players' bars while held. X picks that player's three colors (see Player colors). The room's creator (`state.creator`, its first
  joiner; none in the sandbox) picks the game with left / right (D-pad or stick, once per push) on the pad
  of its first (lowest slot) player and opens / closes the settings with its Start (the gear icon, shown to the creator only, is just a hint).
  When the creator leaves for good (on purpose, or its reconnection window ran out), the server
  `disconnect()`s the room; the others land in the Lobby with "The room was closed" (`notice`).
- Game selection room messages: `setReady` (`{ slot, ready }`, or a boolean for slot 0) , `selectGame`
  (a `MINI_GAMES` id; the creator only; switching resets everyone's `ready`), `setPlayerColors` (`{ slot, colors }`: all three, each 0..0xFFFFFF, else ignored; doesn't reset ready), `addLocalPlayer` (`{ slot, colors? }`:
  another of the connection's slots joins, not ready; ignored if already in or no free seat) and `removeLocalPlayer` (`{ slot }`: that player leaves, the others are renamed; ignored for the connection's last player). All only apply while `phase`
  is `"selection"`.
- **Player colors**: every player has three (`Player.borderColor` / `mainColor` / `accentColor`, kept across games; the car
  games paint each player's car with them: border = outline, main = body, accent = both windows, `carPaint`), shown on its bar as a square: border = stroke, main = fill, accent = center dot. A join brings them per
  slot (`colors`: an array by slot, from localStorage, `core/player-colors.ts`; `addLocalPlayer` `colors`); missing or
  invalid = the first `PLAYER_COLOR_SETS` set whose main no one has. X on a local player's pad opens a wheel around its
  square (`ColorPicker.ts`) and goes through all three colors in turn (border → main → accent), each opening on its current
  color (marker at its nearest wheel spot, `wheelStickFor`). The left stick's absolute position picks the color
  (`core/color-wheel.ts`: angle = hue, distance = lightness, white at the 20% deadzone's edge, the pure hue halfway, black
  at the edge; a gray band straight up), but only once the stick has moved (0.1 from where it was when that color opened);
  back in the deadzone the selection stays. Previewed on the square; A sets the color and opens the next, after the
  accent all three are sent (`setPlayerColors`) and saved for the slot; no cancel: meanwhile that pad does nothing else
  (no B, the creator's stick doesn't change the game). While its wheel is open, the bar's text moves right of it
  (`PICKING_INDENT`) and its hint row is just "Set <part>".
- Room settings (the creator's gear / Start; `setGameSettings` is creator only): `state.gameSettings` maps a `MINI_GAMES` id → its settings as JSON
  (missing = the game's defaults). `setGameSettings` (`{ game, settings }`, `settings: null` = defaults;
  `"selection"` only) sanitizes via `shared/game-settings.ts` (ignored if invalid or the game has none) and
  resets everyone's `ready`. A game gets settings with a sanitizer there plus an editor in
  `client/games/settings.ts`, which lists its gamepad `controls()` (buttons; number fields with a large / small
  step; drawn boxes, not `<input>`s, so gamepad only). The panel (full screen; the `settings-open` class on the DOM
  container hides the gamepad box meanwhile, `style.css`) navigates them and ✕ with its own revealed `MenuNav` on the creator's pad (whose other
  game selection actions pause meanwhile, except Start = close): A clicks a button; on a number field Y / B add the
  large / small step, A / X subtract them, with a button hint floating by the field (and `claimPadY` keeps Y from
  opening the controller setup screen); elsewhere B / Back close it. car-roquelike's steps: distance 500 / 50,
  weights 1 / 0.1. car-roquelike: `{ obstacleWeights }` (`games/car-roquelike/settings.ts`,
  the `OBSTACLE_WEIGHTS` format, the default); the sim reads it at game start into `CarWorld.obstacleWeights`
  (`obstacleWeightSteps`), and the HUD bar follows it (`obstacleWeightStepsFor`). Also `roadStyle` (a toggle button;
  default `"classic"`): `"lanes"` builds the road (`buildRoad(seed, style)` / `getRoad(seed, style)`, `useRoadSeed`;
  `roadStyleFor`) from car-arena-race's `road` segments chained, two pieces each (odd index: first part, keeps the lanes;
  even: second part, `LANE_CHANGE_CHANCE` of going to another even count `LANE_ROAD_MIN_LANES` (4)..`MAX_LANES` (10 =
  `ROAD_WIDTH`), by index so backtracking keeps it); `RoadPiece.lanes` `{ from, to }`, start straight 10 lanes. Width is
  per sample (`RoadSample.halfWidth`, `isOnRoad`; `roadHalfWidthAt`); obstacle and sandbox CPU lanes scale with it
  (`laneOffset`: ×1 on a full-width road); `RoadView` draws lane pieces with the lane look (`drawRoadPiece` `lanes`).
- **In-game menu** (`MiniGameParent` + `games/GameMenu.ts`, every mini-game, nothing per game): Start on the pad in
  one of our controller slots opens an HTML overlay over the game, which keeps running: Continue, and Back to lobby
  (leaves the room, no "room was closed" notice) or, for the room's creator (`state.creator`; none in the sandbox),
  Return to game selection (`returnToSelection` message: creator only, `"playing"` only, `endGame()` for everyone).
  Only that pad navigates it (its own revealed `MenuNav`; B / Back / Start = Continue), and while it's open games
  ignore that pad (`menuPad`: `readLocalInputs(…, muted)`, button handlers skip it). Games never use Start themselves.
- Room `phase`: `"selection"` → `"playing"` once every player is ready (checked on `setReady` and on leave).
  Clients follow it: GameSelectionRoom starts the selected game's scene via the registry (`car-roquelike` →
  `CarRoquelikeGame`, the placeholder entries → `PlaceholderGame`), which goes back if the phase returns to `"selection"`.
- Placeholder game messages (`{ slot }` or no payload = slot 0, `"playing"` only; the pad in a player's slot sends them,
  no keyboard): `changeColor` (any button) — the server picks a random
  `Player.color`; dots start at `DEFAULT_DOT_COLOR` (red). `escape` (Back) — sets `Player.escaped`
  ("ESC" in the dot); once every player has escaped (checked on `escape` and on leave) the phase returns
  to `"selection"` and everyone's `ready`/`escaped`/`color` reset.
- **car-roquelike**: server-authoritative matter world (`CarRoquelikeSim`, 30 inputs/s, physics
  sub-stepped ×2 = 60 Hz, `patchRate` = one tick); every car's full state is in `state.cars` (by player id,
  `seat` picks spawn/color; cleared when the game ends). The client runs the same `physics.ts` world and
  predicts its own car with `predict.sim` (`@colyseus/sdk` `Predict`): it adopts all server cars on each
  ack and replays unacked inputs. Other cars are predicted in the same world with the input the server
  last applied to them (`Car.inX`/`inY`/`inButtons`), and every car is drawn from the predicted world:
  the sim's pose has a fixed x/y/angle slot per seat, so the SDK interpolates and smooths all of them
  (`attachAll('cars', lerp)` is only the fallback before our car exists). Steering is
  directional: input (`x`, `y`) is the world/screen direction to drive in (+y down; length = throttle,
  0 = brake), and `resolveCarControls` steers toward it (proportional to the angle off, full at
  `CAR_STEER_FULL_ANGLE`). Reverse (player and CPU cars, `resolveDriverControls`; not obstacle cars): a
  direction within `CAR_REVERSE_CONE` (25°) of straight behind brakes like a centered stick while the car rolls forward
  faster than `CAR_REVERSE_ENGAGE_SPEED`, then backs up toward it (negative throttle, up to `CAR_REVERSE_SPEED_FACTOR`
  of top speed), steering its rear at it; once backing up faster than `CAR_REVERSING_SPEED` the cone widens to all but
  `CAR_FORWARD_CONE` (90°) around straight ahead (the whole rear half, 180° in total), so it keeps reversing until the stick points into the front half; no extra state. No handbrake (buttons don't drive). Per controller slot (`readLocalInputs`): the D-pad of the pad in it
  and left stick (round deadzone), summed and capped at length 1;
  Back = escape (that player). All local cars are predicted with their slot of the
  command; only the other connections' cars repeat `inX`/`inY`/`inButtons`.
  Cars without an input coast (wheels straight). Handling (`handling.ts`, `driveCar`, called by
  `stepCarWorld` before each matter update with the resolved controls and the top speed there): an axle
  ("bicycle") model driven by matter forces. `forwardSpeedChange` at the center (engine only below
  `throttle × top speed`, drag above it, brake), plus `applyAxleGrip` at the front axle
  (wheels turned by steer × full lock) and the rear axle (`±CAR_AXLE_OFFSET`). Each cancels
  `CAR_TYRE_GAIN` of the axle's sideways speed (v + ω × r) via an impulse with the effective mass at that
  point, capped at `CAR_AXLE_GRIP_MAX` (lowered while that axle slides, `CAR_SLIDE_*`), applied as `Body.applyForce` at the axle (matter adds
  `F/m·dt²`), so matter turns the car from it; a hit that overpowers the grip makes the car slide and
  spin, with no extra state. Full lock is speed-sensitive: the wheel angle that turns at
  `CAR_TURN_RATE` (`speed × tan(angle) / wheelbase`), at most `CAR_MAX_WHEEL_ANGLE`. World: an endless random road (`road.ts`):
  `ROAD_WIDTH` 180 wide, straights 180..900 and corners of radius 180..900 turning 0..120°, from
  `state.roadSeed` (new per round). It starts at the origin with a fixed straight north (`START_STRAIGHT_LENGTH`, the running start plus 1080; the 8
  spawn columns are on it), then may go any direction. It is one fixed sequence per seed, generated on
  demand: `maintainRoad` (server each tick, client each frame) runs `ensureRoadAround`, and prunes old
  data. The road in play is measured along the road from the camera center (pure functions of
  `frontS`, so every side agrees): ahead, every piece starting within `ROAD_AHEAD` (2475;
  `piecesInPlay`, `roadEnd`), behind, up to `ROAD_BEHIND` (2250; `roadTail(road, frontS)`, never
  decreasing; road before it is deleted, dirt again, for good). Generator guarantees (`hasClearance`):
  stretches `VIEW_SEPARATION` (2025) or more apart along the road are never in the same view (+road
  half width +67.5), so pieces come into play and are deleted off screen; and road keeps 540 clear of
  all road that can be in play with it (`CLEARANCE_WINDOW` = ahead + behind + longest piece), so the
  road in play never crosses itself (long-deleted ground is reused). Determinism however far/when each
  side generated: the generator runs `COMMIT_BUFFER` (6750) beyond the committed road it hands out,
  backtracking out of dead ends only within that; road is committed only up to an open piece end (a
  straight on from it passes the checks for the whole window, `isOpenEnd`), so stuck at committed road
  a straight always fits (never forced into a crossing). Only committed road is generated for good;
  lookups only see the road in play.
  Lookups: centerline samples (absolute indices, `sampleBase` after pruning) in a spatial
  grid: `isOnRoad(road, x, y, frontS)`, `roadDistanceAt`, `chunkOwnerS` (a chunk's owner = nearest
  sample within `ownerWindowStart`, deleted road included; memoized, updated incrementally). The server
  builds its own `buildRoad` per room; the client uses `getRoad` (cached per seed). Endless dirt
  everywhere else (no walls, no camera bounds); on dirt the top speed is ×`DIRT_SPEED_FACTOR` (0.5) and
  faster cars roll down to it. `CarWorld.road`/`frontS` carry the road into the physics. The client
  draws the dirt as a TileSprite re-fitted to the view each frame, and the road as one Graphics per
  piece in play (added as it comes into play, destroyed once deleted, the tail piece redrawn cut at the tail),
  culled to the view.
  Rounds: `state.carRoundTick` counts ticks; the first `COUNTDOWN_TICKS` are a countdown, the running start: inputs are ignored and every car drives
  straight north from its spawn at `CAR_MAX_SPEED` (`runningStartPose(seat, seed, tick)`, written directly, no
  physics or elimination; cars spawn already at that speed; `CarWorld.seats` maps ids to seats). The
  base slots are 8 columns side by side across the road's full width (`SPAWN_COLUMN_SPACING` 22.5, room for the widest
  car; no car or trailer is ever behind another), `CHUNK_JITTER` + 112.5 up the road (a trailer stays clear of the
  void's edge); each round the seats are shuffled over the slots (`spawnSlot(seat, roadSeed)`, hashed, so a random grid position per race) and every slot moves up
  a further `SPAWN_STAGGER_MIN..MAX` (`spawnPoint(seat, roadSeed)`, hashed, so not lined up). The destruction front
  (`destruction.ts`) moves along the road from its start at `DESTRUCTION_SPEED` from tick 0 (countdown
  included), so the cars slowly pull away from it during the countdown: a chunk is void once the front passes its owner's distance along the road (dirt
  goes with the stretch of road beside it), and restored once its owner is deleted, so the void is a
  band following the front. The front edge is ragged: per-`CHUNK_SIZE`-chunk break points
  (`chunkBreakS`, integer-hash noise). A car whose center is over a void chunk, or outside the shared
  camera's view (`isOutOfView`, `camera.ts`), is eliminated (`stepCarRound` removes its body; `Car.eliminated`). Round end (`checkRoundEnd`): once
  one car is left in a round that has had 2+ cars (a leaver counts as out), it wins (`carWinner`,
  `carWinnerName`, `carWinTick`); the round runs on, clients show "<name> has won!!" for `WIN_TEXT_TICKS`,
  then fade the world to black (`WIN_FADE_TICKS`, timed by the server's `carRoundTick`), and the sim
  restarts. When every car is out with no winner (all at once, or alone), it restarts right away
  (`carRound++`, new road, cars back at their spawns). Eliminated players' inputs are still consumed so
  their acks advance. The client predicts the round tick with its inputs (in the sim world, adopted from
  `carRoundTick`), draws the front at that predicted time (fallen chunks as merged void runs,
  cracking/falling chunks at the edge). The client's world camera fades in from black (`FADE_IN_MS`)
  when the scene starts and whenever the drawn round tick jumps back (a new round).
  Room tests skip the countdown with the sim's `setRoundTick` (also moves the cars to the end of the running start). Camera: the same for everyone, north-up, no zoom (see Car game scale), centered on the road `CAMERA_AHEAD_OF_FRONT` (450) ahead of the predicted front
  (`cameraCenter`); its geometry is shared (`shared/games/car-roquelike/camera.ts`, re-exporting the view size from
  `constants.ts`, `SCREEN_WIDTH/HEIGHT` = the 1920×1080 logical screen) so the server eliminates cars off it;
  the HUD is on a second camera (world and HUD in separate layers, each camera ignores the other).
  Obstacle cars (`obstacles.ts`): computer-driven cars in the same matter world (`CarWorld.obstacles`,
  replicated in `state.obstacles`, cleared with each new road); their behavior is their kind = color.
  Only the server spawns them (`spawnObstacles`, each tick after `maintainRoad`): road after the first
  straight is rolled once per `OBSTACLE_SEGMENT` (45) as it comes within `ROAD_RADIUS` of the camera,
  `OBSTACLE_CHANCE` (30%) each, from a hash of (seed, segment) (`rollObstacle`), at most `MAX_OBSTACLES`
  (48) at once, each in a pose slot. Kinds are one table, `OBSTACLE_KINDS` (tune there): per kind
  `color`, `minSpeed..maxSpeed`
  (each car's `speed` = throttle, rolled in it), `direction` (1 along the road, -1 the wrong way)
  `avoidsCars` and `playerAttackDistance` (> 0: rams a player car next to it, i.e. level with it along the road
  (`ATTACK_ALONGSIDE`) and within that distance to its side, at its own speed, ahead of everything else; <= 0: never). How often each kind spawns: `OBSTACLE_WEIGHTS` (the default; the room's settings may replace it) (a list of `[distance, { kind → weight }]`, the distance relative to the previous entry's start, the first from the road's start; an entry applies from its start on, a step, not gradual, the last for good; a kind left out = 0). A weight is a spawn rate: a segment spawns with `OBSTACLE_CHANCE` × the total weight there (at most 1), its kind by share. The HUD shows the weights in use for spawning (the last segment rolled, followed client-side with `nextObstacleSegment`) as a vertical bar (top right, as wide as the total weight, kind colors, top to bottom in `OBSTACLE_KINDS` order).
  Every obstacle always drives at its own speed in its own `lane` (+ = right of
  the road's direction), aiming `OBSTACLE_LOOKAHEAD` along the road its way; it generates the road
  ahead of itself (`ensureRoad`), as it can outrun the road around the camera. `brown` (90%,
  0.5..0.9) avoids cars: it keeps `OBSTACLE_KEEP_GAP` (one car length) from every car, players' too,
  by steering only: in the road's frame (turned its way), a car whose path comes within that (now,
  or within `DODGE_TIME` at the closing speed) makes it swerve aside (around the other side if the
  road's edge is in the way; aiming closer for a car ahead); it won't move toward a car alongside
  (hemmed in: holds its line), unless that leaves it in the way of a car coming at it (head-ons
  stall both cars). In heavy traffic they still graze now and then. `red` (10%, 0.2) drives the
  wrong way, keeping to its lane whatever is in the way; it doesn't spawn with a car coming at it
  within `ONCOMING_SPAWN_CLEARANCE` (225) in its lane (tries a few other lanes first).
  `obstacleInput` is pure, so `stepCarWorld` drives them on both sides (also during the countdown,
  where the players' running start is written over the step); the client adopts them on each ack
  and draws them from the predicted world via per-slot pose fields. They're removed over the void.
  Velocities are matter units (px per 1000/60 ms), which is also the physics step.
- **Car designs** (`shared/games/cars/car-design.ts`): a car type = an invisible physics rectangle (`length` ×
  `width`, whole px, facing +x), `density`, `centerOfMass` (offset from the rectangle's center; the body's `position`,
  and so every snapshot, is the center of mass, `Body.setCentre` + parallel-axis inertia), `topSpeed` (px/s on road),
  `axles` (each: `x`, `staticFriction` = grip cap while gripping and `friction` = while fully sliding, both per physics
  step, `steers` + `steerAngle` (radians, max wheel angle; negative = turns against the stick), `power` = engine
  acceleration per step, the engine force put down at the driven axles) and `shapes` (rect / line / polygon, drawn in
  order, each with an optional `fill` / `stroke` slot: border / main / accent of the player's colors, `strokeWidth`).
  Files: `shared/games/cars/designs/<name>.json` (made with the `car-editor` dev tool, committed), listed by the
  generated `designs/index.ts`. `default.json` is the car every game drives (`DEFAULT_CAR_DESIGN`; it must stay today's
  car: the handling constants in `handling.ts` mirror it). `createCarBody` / `placeCar` take an optional design (kept
  per body, `carDesignOf`, read by `driveCar`); `createCarShape(scene, paint, design?)` draws it (`drawCarDesign`,
  offset by −center of mass); `SpeedFactorAt` gives 1 on road / `DIRT_SPEED_FACTOR`, times the car's own top speed. Players
  pick their car in the car pick (see below; CPU and obstacle cars drive the default); spawn spacing, CPU clearance and obstacle logic still assume
  the default size (`CAR_LENGTH` / `CAR_WIDTH`). Tests: `car-design.test.ts`, `car-editor-drag.test.ts`.
  **Trailers**: a design may have a `hitch` `{ x }` (a centerline point, e.g. a fifth wheel over the rear axle) and / or
  a `kingpin` `{ x }` (a trailer's coupling point, in place of a front axle). A **combination** (`CarCombinationSpec`, a
  file in `designs/` beside the designs: `{ name, kind: "combination", car, trailer, maxAngle }`, design names, the swing
  limit either way, default 90°; `truck-trailer` = `truck` towing `trailer`) is one drivable unit. `designs.ts`:
  `CAR_COMBINATIONS` (resolved, `CarCombination`: needs the car's hitch and the trailer's kingpin, `combinationProblem`),
  `CarModel` = design or combination (`CAR_MODELS` / `CAR_MODEL_NAMES`, `isCombination`, `frontDesign`); the save route
  takes either. `placeCar(…, model)` adds a combination's trailer (`CarPhysics.trailers` by car id, `CarTrailer`: body +
  a matter pin constraint, the pair in a shared non-colliding group) straight behind; `removeCarBody` removes it.
  `drivePlayerCars` drives it with its car's controls but no engine (`driveCar(…, towed)`) and `limitTrailerSwing` (an
  opposing angular impulse pair, predictive) holds `maxAngle`. Replicated: the schema `Car` has `model` (a `CAR_MODELS`
  name, "" = default) and the trailer's state (`tx` / `ty` / `ta` / `tvx` / `tvy` / `tav`, `TrailerSnapshot`; `CarState`);
  the server writes it with `readCarState`, clients adopt it with `writeCarState` (re-places a car whose model changed)
  and predict / draw the trailer from the seat's `tx` / `ty` / `ta` pose fields (`SeatPoseFields`). Client: `createTrailerShape`, made
  after the car's sprite (the trailer is drawn over the truck). Editor: + Hitch / + Kingpin and the object list (Body &
  axles: axles, hitch, kingpin; Shapes: shapes; click selects); hitch ring / kingpin diamond dragged along the car (snap
  onto axles). New combination / loading one switches the panel to its fields (car, trailer, max swing, Edit car / Edit
  trailer) and the view to car + trailer with the swing wedge, whose edge handles set `maxAngle` (`swingToward`); the
  test drive and test cars drive combinations too. Both car games drive them (picked in the car pick); car-roquelike's
  running start puts the trailer back straight behind its written car pose each tick (`alignTrailer`); its spawn columns keep trailers clear of other cars. Tests: `car-trailer.test.ts`.
- **Car pick** (car-roquelike and car-arena-race, `shared/games/cars/car-pick.ts`): every game starts with it. The sim
  sets `state.carPicking` and holds the first round at tick 0 (`step` only takes the inputs: no physics, front or
  circles) until every car is `Car.picked` and at least one is a player's (`endCarPickIfDone`, `server/games/cars/playerCars.ts`;
  so the sandbox, whose game starts before anyone joins, waits for its first player). CPU cars, sandbox CPU drivers
  (`Player.cpu`, set as the player is made: `joinsAsCpu`) and cars joining after the pick come picked, with the default car. `pickCar` message (`{ slot, car, done }`, `car` in `PICKABLE_CARS`: every `CAR_MODELS` name, combinations
  included, but lone trailers (a kingpin), the default first; `"playing"` only, until that car is picked) → the optional `ServerMiniGame.pickCar`: sets
  `Car.model` and re-places the car as it (`done: false`: browsing, shown in the game; else picked); a player leaving can end the pick too. Tests' `setRoundTick` ends it as well (unpicked cars
  keep the default). Client: `cars/CarPickOverlay.ts` on the HUD layer, a panel per local player (one centered, two
  side by side, 3-4 in their controller slot's quarter; car-roquelike's are `narrow`, so the road shows between
  them, and a single one sits where the first of two would): its name and colors, the car's preview facing north (every
  car at one scale, so sizes compare), left / right (D-pad or stick, once per push) cycle, each choice sent with
  `done: false` so the game's car changes too, A picks (whatever is held when it appears must be let go first; each slot's last pick is
  remembered in localStorage), then "Ready! Waiting for the others…". Prediction skips steps while `carPicking`
  (`PredictedWorld.picking`, from adopt); the countdown text is hidden; car sprites and prediction bodies are made again
  when `Car.model` changes.
- **Car game scale**: car games have no camera zoom (no `CAMERA_ZOOM`, no `setZoom`): 1 world unit = 1 screen
  pixel, for every car game. The car world was shrunk ×0.45 to get there (cars 18 × 9; car-roquelike looks and plays
  as it did at zoom 0.45), so lengths, speeds, accelerations and grip caps are all in these units; tune the
  numbers directly. Car bodies' matter `slop` is scaled with them (`CAR_SLOP`, `cars/world.ts`). The dirt
  texture is drawn at 256 px and tiled every `DIRT_TILE` (115.2) units (`DIRT_TILE_SCALE`).
  Physics tests: `car-roquelike-physics.test.ts` (controls, road, destruction, rounds) and
  `car-roquelike-handling.test.ts` (driving, grip, collisions).
- **car-arena-race**: the same cars (`shared/games/cars`) on a fixed screen: camera centered on the
  origin, no zoom, never moving; endless dirt with the road pieces of a map (`ArenaMap`, `map.ts`: straights
  and corners, `RoadPieceShape` like car-roquelike's, placed freely, `ROAD_WIDTH` 180, square ends; dirt halves
  top speed; `isOnRoad(map, x, y)`) and a spawn point. Maps are `shared/games/car-arena-race/maps/<name>.json`
  (made with the map editor dev tool, committed, so they deploy), listed by the generated `maps/index.ts`
  (`MAP_FILES`), sanitized into `ARENA_MAPS` (`maps.ts`); default `crossroads` (two 4000 straights crossing at
  the origin). The room's settings (`{ map, cpus, goalGround, cpuMix }`, `settings.ts`; missing fields = defaults) pick the map (a name in `ARENA_MAPS`; the editor is
  one button per map, every change sends the whole settings) and "Fill with CPUs" (`cpus`, default on, a toggle button):
  every seat no player takes gets a server-side CPU car (`CpuDriver.ts`; car id `cpu:<n>`, named "CPU <n> (<level>)", not a
  player; topped up at game start and each new round; a player joining a full game takes a CPU's seat). CPU levels
  (`cpu-mix.ts`): `cpuMix` = proportions `{ easy, medium, hard }` (whole numbers 0..`MAX_CPU_WEIGHT` (8), at least one
  above 0, a missing level = 0; default 3 / 2 / 1; three number fields in the editor, large / small step 2 / 1, next to
  what the mix gives 7 CPUs); `cpuLevelsFor(mix, count)` splits the CPUs by largest remainder (easy first), assigned in
  id order whenever CPUs are topped up (`assignCpuLevels`; `sim.cpuLevel(id)`). A CPU heads for the orange circle while
  in danger, else the green one (`cpuTarget`); a hard one in danger rethinks every 10 ticks whether skipping the orange
  circle for the green one (taking the lost life) gives better odds (`CpuStrategy.ts`: every car's seconds to each circle
  from per-circle Dijkstra fields, `NavGrid.timeField` / `secondsTo`; soft "a before b" chances, `before`; each option's
  life losses (orange: the last one there, or everyone in danger when a car out of danger reaches the green one first;
  green: itself for sure, plus everyone still in danger when it gets there) enumerated and valued with `winChance` (lives
  only: every event costs a uniformly random car a life; reaching the green one also makes it safe from the next danger,
  `winChanceSafeNext`); it switches only for 1% better odds; `CpuDriver.skipping`). It drives along an A* path on a 30 px
  grid over the screen (`NavGrid.path`: over (cell, direction) in 16 directions, turning costs `TURN_COST` × (1 − cos
  turn), from the car's own heading scaled by its speed; buildings + clearance are walls; easy measures by distance (dirt =
  road, the shortest way), medium / hard by time (dirt 2× road, the fastest way: they keep to roads); a circle centered in
  a wall cell is reached through the nearest open cell, `openCellNear`; cells by a wall cost a bit more, so paths keep
  mid-street; no way there at all: to the reachable cell nearest it), replanned every 10 ticks, pulled tight into straight
  legs that are no slower than the path they cut (`smoothPath`, `legCost` on a 6 px building mask; `clear`), and ended
  where it comes within 0.6 × the radius of a circle's center (`trimToCircle`); it steers at the furthest point along it in sight
  (lookahead grows with speed) and plans its speed: every corner within 450 allows a speed from its turn and the room
  around it (`cornerSpeed`), and it brakes in time for the slowest. Target behind it: in a tight spot it backs up
  toward it, else turns round forward (its input never falls into the controls' reverse cone by accident). Its input
  goes into `Car.inX`/`inY` like a player's, so clients predict it the same way; stuck (slow for 0.6 s) it backs out the
  other way from how it got stuck, then, if that's stuck too, a random way briefly. The sim and the client read the map at game start (`arenaMapFor`). Server-authoritative like
  car-roquelike (`CarArenaRaceSim`, `state.cars`, client predicts with `predict.sim`). Cars start at rest on a
  circle of `SPAWN_RADIUS` (4 car lengths) around the map's spawn point, at a random spot and heading each
  (`rollSpawnPoses`, server only, once per round: 8 evenly spaced slots shuffled over the seats, the
  circle turned randomly, each slot jittered by `SPOT_JITTER`, which keeps cars from overlapping).
  Rounds (`round.ts`, `CarArenaRaceSim`): the world fades in from black (`FADE_IN_MS`, also on every `carRound`
  change) during a `COUNTDOWN_TICKS` (5 s) countdown in which `stepArenaRound` ignores all inputs (each client blinks
  its own local players' cars meanwhile, `COUNTDOWN_BLINK_HZ`, so players spot theirs). Then the circles
  (`circles.ts`, server only, `state.greenShown/X/Y`, `orangeShown/X/Y`, `Car.danger`): a green circle
  (`CIRCLE_RADIUS` 70) at a random on-screen spot with >= 50% goal ground (`rollCircle`, away from the orange one).
  Goal ground is the settings' `goalGround` (`GoalGround` `{ road, building, dirt }`, check boxes Road / Building /
  None, at least one on; default road only): each point is building (inside one, even over road), else road, else
  dirt (`isGoalGround`, `goalGroundShare`). The first car to reach it (center inside) turns it orange and a new green one appears;
  every other car is in danger (red pulsing "!" above it) until it reaches the orange one. Once one car is left in
  danger it loses a life and the orange circle goes (so with two cars the one left behind loses right away); the
  green one reached while the orange one is there: everyone in danger loses a life. At most one life per tick.
  `START_LIVES` 3 (`Car.lives`, never shown); a lost life blinks the car for 1 s (5 Hz, then 10 Hz, local time from
  the drop in `lives`), the last one explodes it (`Car.eliminated`, body removed; client tween explosion). Round
  end as car-roquelike (`carWinner`, `WIN_TEXT_TICKS` then `WIN_FADE_TICKS`, restart with new spawn poses and full
  lives; everyone out = restart at once); HUD on its own camera so the fades are the world's only. Room tests
  skip the countdown with the sim's `setRoundTick` and take lives with `loseLife`. Back = escape. A map's pieces are `MapPiece`s
  (`map-piece.ts`): a `RoadPieceShape`, or a `road` piece: two parts (corners, or a straight when dead straight;
  radius up to `MAX_PART_RADIUS`) joined smoothly, stored as the start pose + `parts` relative to it (so moving /
  turning one is just its pose) and lanes: `lanes` (start, kept up to the joint) and `endLanes`, an even number 2..10 each (`LANE_STEP` 2; default 2,
  `roadLanes`), `LANE_WIDTH` (2 car widths, `cars/constants.ts`) per lane, the second part narrowing / widening evenly
  about the centerline (`mapPieceWidthAt`; `isOnMapPiece` uses it; plain pieces stay `ROAD_WIDTH`; drawn with no lane
  lines but lanes in alternating grays (`COLOR_ROAD` by the center, then `COLOR_ROAD_LANE_ALT`, `drawRoadAsphalt`) and a
  solid double yellow center line, `lanes` in `drawRoadMarkings`); `mapPieceShapes` gives its two posed road pieces (memoized per object, pieces are
  never changed in place), `mapPieceEnds` / `roadJoint` / `pointOnMapPiece` / `isOnMapPiece` work on any piece.
  Buildings (`building.ts`): a map's optional `buildings` (missing = none), each `MapBuilding` = center, `width` /
  `height` (`MIN_BUILDING_SIZE`..`MAX_BUILDING_SIZE`) and `angle`; static matter rectangles cars bounce off and can't
  move, put in the car world by `setBuildingBodies` (server sim at game start, the client's prediction world once it
  has the map, the editor's test car whenever they change); drawn by `ArenaGroundView` over the road: red with a black
  outline (all outlines first, then all fills: overlapping buildings read as one shape, e.g. a block with its corners cut
  off). They don't change the road / dirt top speed.
  `CPU_<easy|medium|hard>_…` maps (10; map names may have capitals) are made for the CPU drivers and proven with the CPU
  harness (`scripts/cpu-map-harness.ts`: CPU-only games with the real `CarArenaRaceSim` over seeded rounds; greens reached
  and how fast, the share of endangered cars reaching the orange circle, time spent in stuck recovery / standing, mean
  speed; per-level bars `HARNESS_THRESHOLDS` (by the map's level; easy CPUs get `EASY_CPU_SLACK` on the stuck bars, times
  their share; an orange circle a hard CPU skipped is left out of the orange share); per CPU level: rounds won against the
  fair share, driving on road, lives lost by choice; `--mix E,M,H`, `--levels` (8 CPUs of each level in turn), `--duel`
  (4 v 4 per pair of levels, and the default mix; one process per map and duel); `--hot` / `HARNESS_DUMP` show where cars get stuck). What the CPUs need:
  a spawn in open ground (8 cars jam if buildings are near it), building corners cut off at 45° (cars hook on square
  ones), ~220 px to U-turn at speed (they don't brake for it: narrow corridors between long walls make them hit),
  few isolated buildings in the middle of the traffic.
  Tests: `car-arena-race.test.ts`, `car-arena-race-cpu-maps.test.ts` (the `CPU_` maps pass the harness at every CPU level), `car-arena-race-map.test.ts` (piece geometry, `road` pieces, snapping,
  sanitizing, the map route), `car-arena-race-building.test.ts` (buildings: sanitizing, collision, editor resize / pivot).
- **pill-street** (a 2.5D test bed, no rules or rounds): a top-down 1920 × 1920 matter field (`FIELD_WIDTH` /
  `FIELD_DEPTH`, +y towards the viewer) drawn through an orthographic oblique projection (`projection.ts`): screen x =
  field x, screen y = field y × `DEPTH_SCALE` (1080 / 1920) − height, so the whole depth fills the 1080 screen, height
  is unscaled and everything standing (pills, props) is upright and depth-sorted by its footprint's ground y
  (`depthOrder`; layers: ground, shadows, standing things, name labels). The strip above `BACK_WALL_Y` (300) is the back
  wall's facade, not walkable. A pill is a circle footprint (`PILL_RADIUS`, no spin) walking by velocity control (stick =
  wanted ground velocity, `WALK_SPEED` in every ground direction, so depth covers fewer pixels; `WALK_ACCEL` /
  `WALK_DECEL`), facing the stick (`facing`, kept below `FACING_MIN_INPUT`); the walls and `PROPS` (crates, a bench, a
  lamp post: boxes with a height, drawn as a squashed top face + a full-height front face) are static bodies.
  Server-authoritative (`PillStreetSim`, `state.pills` by player id, `Pill.inX`/`inY` = the last applied input); the
  client predicts with `predict.sim` like the car games (pose per seat: x, y, facing vector, speed). CPU wanderers
  (`cpu:<n>`, `Pill.name`) keep at least `MIN_PILLS` (4) on the street (a joining player takes one's seat), colored by
  seat. `PillCharacter` draws each pill: border = outline and limbs, main = top half (and hands), accent = bottom half
  (and shoes), two eyes; a side-on rig mirrored to face left, the eyes sliding to the front when it faces the viewer and
  hidden when it faces away, shoulders / hips spreading apart seen from the front. Animation is keyframed
  (`keyframes.ts`, no Phaser, tested): `RigPose` numbers per key, eased key to key; idle loops on time, run on distance
  walked (`RUN_STRIDE`, so the feet keep up), cross-faded by speed (`runWeight`), a blink on its own clock. Y toggles a
  physics footprint overlay, Back escapes. Tests: `pill-street.test.ts`. Its pieces are built to be reused (pill-volley):
  `createPillWorld(props, walls)`, `walkPill(…, tuning)`, `project(ObliqueProjection, …)` (a shear: screen x += y × shear),
  `CharacterAnimator.setHold(loop)` (a held pose eased in / out) and `play(clip)` (a one-shot over everything),
  `PillCharacter.place(x, y, depth, lift)` (in the air: the shadow stays down) and its `size`.
- **pill-volley** (beach volleyball, built on pill-street): a top-down court centered on the net (`constants.ts`: x along
  it, team 0 left / x < 0, team 1 right; y across, +y towards the viewer; z height), drawn through `VOLLEY_VIEW`:
  pill-street's depth squash plus a shear of 0.3, so the net (the plane x = 0, which pill-street's projection would show
  edge-on) reads as a fence going away from us. With the shear the viewer looks from the left: the right team is behind
  the net, the left in front (`inFrontOfPlaneX`); layers: ground, shadows / rings / landing marker, right team, net, left
  team (the ball moves between those two bands by its side), names, effects, HUD. The court, beach and net are drawn
  once into textures (`CourtView`). The world (`world.ts`, pure, tested) is pill-street's ground world (matter circles,
  walls round the run-off, the net a wall all the way across) plus per pill `z` / `vz` (A jumps, `PILL_GRAVITY`), a dive
  (X: a lunge along the stick, `DIVE_TICKS`, then `DIVE_RECOVER_TICKS` in the sand, no control), the held buttons
  (`held`: presses are edges); the ball (`ball.ts`: a 3D point flight, exact under gravity, net below the tape bounces it
  back, the tape pops it over, sand bounces and rolls; landing pulled back to where it met the sand); and the rules
  (`VolleyRally`, mirrored field by field by `state.volley`, `RALLY_FIELDS`). Touches: the ball meeting a pill's reach
  (standing: `GROUND_REACH` round, `GROUND_REACH_LOW..HIGH` up, coming down; diving: wider and lower; in the air:
  `AIR_REACH`, `AIR_REACH_LOW..HIGH` above the feet); the first pill by seat that may touch it does. On the ground it's
  automatic, by the team's touch count: pass (or dig: a hard-hit ball) to the setter's spot (`SET_ZONE_X` off the net),
  set to the teammate nearest the attack line (`ATTACK_ZONE_X`), then over the net (a lob). In the air it's a spike
  (`SPIKE_SPEED`, the flattest shot at the aim that clears the net, else into it; below the net's height: a tip), or at
  the net against the other team's ball coming over, a block (not one of the three touches). The stick aims serves,
  spikes and balls sent over (towards the net = short, away = deep, up / down = far / near side; neutral = cross court);
  passes and sets aim themselves. Every touch scatters from its target (more off the reach's center, more against a
  hard ball) and may be a mishit (`shankChance`), all from a hash of the contact count and seat (deterministic). Rules:
  rally scoring; three touches a team, nobody twice in a row (a team of one may; after a block the blocker may); the
  serving team can't touch its own serve; a ball coming down in = the other side's point (`ace` untouched, `kill` a
  spike, `block`, `net` off the net, else `in`), out = the last touching team loses it; a side-out passes the serve to
  the next pill of the winning team (`serveIndex*`, by seat). Phases: `intro` (3 s, everyone lined up, `formationSpot`)
  → `serve` (the server behind its line, walks along it; A after `SERVE_MIN_TICKS`, or on its own after
  `SERVE_AUTO_TICKS`) → `toss` → `rally` → `point` (2.2 s; the next server walks to its spot) → next serve, or `setOver`
  (sets to `pointsToWin`, two clear, capped at +6) / `matchOver` (best of `bestOf`), then a new match. Settings
  (`settings.ts`): `pointsToWin` 3..25 (11), `bestOf` 1 / 3 / 5, `teamSize` 1..4 (2), `cpus` (on), `cpuSkill` easy /
  normal / hard. Server (`PillVolleySim`): players alternate between the teams as they come (a couch splits up), CPU
  pills (`cpu:<n>`) fill both teams to `teamSize` (or the bigger team's players); a joiner takes a CPU's place on the
  team with fewer players, a leaver's place goes to a CPU. CPUs (`VolleyCpu.ts`): forecast the ball (`stepBall`), the
  team's pill that gets there first takes it (players are trusted if near or heading there), the others go to the
  next touch's spot or cover; a third touch near the net is jumped for (timed on the forecast), the front CPU blocks
  the other team's set, late balls are dived for, shots aim for the biggest gap; skill = reaction, pace, spot error,
  misjudged balls, spike / block / dive chances, leaving balls going out. The CPU harness (`scripts/pill-volley-harness.ts`,
  `npm run cpu-volley`, used by the tests) plays CPU-only matches and reports points, reasons, touches per point,
  returns, contacts by kind, matches and stalled phases. Client (`PillVolleyGame`): predicts with `predict.sim` like
  pill-street (pose per seat: x, y, z, facing, speed; the ball), adopts pills, ball and rules on every ack; touches,
  bounces and net hits are counters in the world, so each plays its clip (`BUMP`, `SET`, `SPIKE`, `BLOCK`, `SERVE`),
  sound and burst / sand puff once; held poses for the air, a dive, holding / tossing the serve, cheering / slumping
  after a point, ready in a rally; standing pills turn to watch the ball. The landing marker is where the forecast
  flight comes down to `CONTACT_MARK_Z` (stand on it to play the ball), in the color of that side's team; hints over our
  pills: "A serve", "Your ball!" (the only teammate allowed the next touch). A / X held are read from the pads; a slot's
  buttons count only once let go (the A that took the slot, or readied up, does nothing). Back escapes. Tests:
  `pill-volley.test.ts` (ball, touches, rules, settings, room, CPU harness).
- **Dev tools** (local only): put `VITE_DEVTOOL=<tool id>` in `.env.local` and restart `npm run dev`; `main.ts`
  starts that tool (`devtools/registry.ts`, lazy) instead of the Lobby. Builds leave them out: `DEV_TOOL` and the
  registry import sit behind `import.meta.env.DEV` (false in builds), and their server routes are only mounted
  outside production. **Mouse and keyboard are on in dev tools** (the one exception to gamepads only), and they
  get none of the gamepad helpers (no gamepad box or overlay, no controller setup screen; pads still take controller slots with A, `trackLocalPads`); Ctrl+←/→ doesn't
  switch games then. A tool is a scene config like a game's (`dom: { createContainer: true }` for HTML panels);
  register it in the registry. Tools:
  - `car-arena-race-editor` (`devtools/car-arena-race-editor/`): edits car-arena-race maps on the game's fixed
    view. Several pieces can be selected: click selects one, Ctrl+click adds / removes one, Ctrl+A all, Escape
    none (a click without dragging on a piece of a larger selection: just it). Dragging a selected piece moves the
    whole selection rigidly (`selection.ts`, `moveGroup`; the group's end closest to another piece's end within
    `SNAP_DISTANCE` (30) snaps to it, `snapPiece`: turned so the ends point opposite ways, then moved onto it, the
    rest of the group following). Drag a selected piece's end (its snapping point; unselected pieces' ends can't be
    grabbed) to reshape it while the other end keeps its place; the selected pieces' ends joined to it
    (`jointEnds`, within `JOINT_TOLERANCE`) are dragged too, each piece reshaped on its own (`endDrag.ts`,
    `dragPieceEnd`, pure; tests: `map-editor-end-drag.test.ts`, `map-editor-selection.test.ts`). A straight swings
    (turns and stretches from the fixed end); a corner, or a straight with Shift held, bends: keeps the fixed
    end's direction and takes the circle touching it there through the point (radius, side, turn and, dragging
    the start, heading), or becomes a straight when the point is (nearly) dead ahead (`STRAIGHT_SNAP` (3) to the
    side, or a radius over `MAX_PIECE_SIZE`), so the drag changes the kind both ways. The dragged end snaps onto
    unreshaped pieces' ends within `SNAP_DISTANCE`. A `road` piece (`roadDrag.ts`, pure; tests:
    `map-editor-road-piece.test.ts`) has three drag points, its ends and its joint (small circle): the dragged one
    goes to the pointer, the other two stay, and the piece is solved through all three; the open choice is a
    direction: an end snapped to another piece (same place, opposite heading; `snappedEnds`, worked out at grab
    time, nothing stored) keeps its place and direction, else the end not dragged keeps its direction (dragging the
    joint: the start's). An end dropped on another piece's end takes its direction too; with the other end snapped
    as well, the joint moves (`roadBiarc`: the biarc family, the joint nearest the old one / the pointer). A snap
    that can't be solved (radius under `MIN_PIECE_SIZE`, no biarc) is refused: nothing snaps, the end follows the
    pointer, the piece is outlined red. Dragging a whole `road` piece snaps it rigidly like any piece. Buildings (panel:
    + Building, in the middle of the view): one at a time, never together with pieces (`selectedBuilding`); clicked
    before pieces (they're on top); drag one to move it, a corner handle (squares) to resize it with the opposite corner
    fixed (Ctrl held: pivots it about the opposite corner instead, the dragged corner on the pointer, scaled evenly, `pivotFromCorner`) (`buildingDrag.ts`, pure); Q / E,
    arrows, Delete, Ctrl+D work on it too, and the panel edits its x / y / width / height / angle. Drag the spawn ring;
    Q / E rotate the selection about its middle 15° (Shift 1°), arrows nudge 1 (Shift 10), Delete removes,
    Ctrl+D duplicates, H (or the ▶ / ◀ tab on its left edge) collapses the panel to that tab, remembered in localStorage. The panel adds `road` pieces only (straight, its points 100 apart; after the primary (last) selected
    piece's end, or at the center; its lanes carried on from a `road` piece's end), edits a single selected piece's numbers
    (a `road` piece's: its start pose and its two lane counts; reshaping keeps the lanes). Lanes (`lanes.ts`, pure; tests:
    `map-editor-lanes.test.ts`): a selected `road` piece shows − / + buttons at each end (across the end's outward
    direction, 0.6 × `LANE_BUTTON_DIAMETER` ahead of it and to each side; − left, + right looking out); a road end
    joined to another road's end (same place, opposite way, `joinedRoadEnd`) takes its lanes whenever the piece is moved
    or reshaped (`adoptLanes`, in `setPieces`), and a lane change (button or field) also changes the joined road's end (`setLanesAt`), and saves / loads / starts maps by name through
    `/dev/arena-maps` (`server/devtools/arenaMaps.ts`: GET list, GET / PUT `:name`; PUT sanitizes, writes
    `<name>.json` and regenerates `maps/index.ts`). Saving writes into `src/`, which may reload the page: the
    open map's name is kept in sessionStorage and reopened.
    A test car (Gamepad 1 = the pad in slot 0, always; D-pad / left stick like in the game, Start = back on the
    spawn facing north; loading a map puts it there too) drives on the map as edited: its own `CarPhysics`, stepped with `stepArena` once per
    `PHYSICS_STEP_MS` in the scene's `update`; never saved.
  - `car-editor` (`devtools/car-editor/`): designs car types (see Car designs). Two views at once: the test
    drive (`CarTestDrive`, full screen at game scale, always running: the car on a car-arena-race map picked in the panel,
    driven with Gamepad 1 via `stepArena`, Start = back on the spawn, rebuilt in place on every change) and, over its top
    left corner, the design view (`CarEditor`, rendered above it: its camera's viewport is an inset window in the
    very corner; an HTML frame over it has a collapse button (top right) and a resize grip (bottom right), size and
    collapsed state remembered in localStorage; the car zoomed in on a pixel grid, facing north (the camera turned −90°, `VIEW_ROTATION`; pointer, pan and arrow nudges go through `toWorld`); wheel zooms, right / middle drag pans, F resets; pointer
    input only starts inside the inset, a drag carries on outside it). Design view
    modes: Body & axles (1): drag the body's edges / corners (whole px, stays centered), the center of mass, an axle
    along the car, its steering handle (angle), its orange power arrow's tip, click its steering icon; Shapes (2): click
    selects, drag moves, rect corners resize / its front handle turns, line ends, polygon points (edge midpoints add one,
    Alt+click removes one), swatches above the shape cycle fill / outline slots; snapping to 0.5 px (Alt: free). Keys:
    Delete, Ctrl+D, Ctrl+M (mirrored copy), PageUp / PageDown (order), arrows, Ctrl+Z / Ctrl+Y, H (panel). The panel has
    every number (labels drag to scrub), preview colors (from slot 0's stored colors, not saved), and Save / New / Load
    through `/dev/car-designs`. Edits go through `sanitizeCarDesign`; the draft is kept in sessionStorage (saving into
    `src/` reloads the page).
    Test cars mode (3; panel tab "Test cars", `TestCarsPanel.ts`; the panel's design part is hidden, the inset only
    pans / zooms): waypoint test cars (`TestCars.ts`, routes in `testCarRoutes.ts`, pure; the data and its sanitizer in
    `shared/games/cars/test-car-setup.ts`; tests: `car-editor-test-cars.test.ts`), extra cars in the test drive's world
    (always driving, whatever the mode), each with a route (start + waypoints), a design (the one being edited, or a saved
    one) and its own colors, driven like an easy CPU (`CpuDriver`, the next point as its green circle, reached within
    `WAYPOINT_REACH`; it thinks every other physics step, the game's tick) to each waypoint in turn, then back to its
    start, looping. Panel: setups (name, Save, Load: `/dev/test-car-setups`, `server/devtools/testCarSetups.ts`, files in
    `devtools/car-editor/setups/`, nothing imports them; a setup keeps the test map it was made on, loading one switches
    to it), Play / Pause (paused: they brake; starts paused), Reset (them back on their starts; the manual car stays),
    + Car (the next click on the arena places one's start), Clear all, the list of cars (click selects, Ctrl+click adds
    to / takes out of the selection), and the selection's colors (per part, to all selected), design, Remove last
    waypoint, Delete. Only selected cars' routes are drawn (and only in this mode). Mouse on the arena (outside the
    inset, `pointerBlocked`): click a car selects it (Ctrl: toggles), drag a selected car's point moves it, click the
    ground adds a waypoint to the primary (last selected) car, drag the middle dot of its leg inserts one, Alt+click
    removes one; Escape deselects, Ctrl+A selects all, Delete removes the selected. The cars on each map are also kept
    in localStorage (`car-editor.testCars.<map>`).
- **Sandbox mode** (for developing a mini-game): put `VITE_SANDBOX=<MINI_GAMES id>` (or `true` for the
  default game) in `.env.local` (git-ignored) and restart `npm run dev`. Every client then skips the lobby:
  the Lobby scene `joinOrCreate`s the `sandbox` room (`filterBy(["game"])`, so all clients share one room)
  and starts the game scene directly. `SandboxRoom` starts in `"playing"` and stays there (all escaped →
  players reset and the game restarts, no return to selection). Its `onCreate` must not call
  `super.onCreate` (that breaks the `filterBy` matchmaking); it calls `startSimulationLoop()` instead. Max `MAX_PLAYERS_PER_ROOM` players; more are rejected with
  "Sandbox is full" (enforced in `onJoin`; `maxClients` is unlimited so joinOrCreate never opens a second
  room). Players without a valid name become "Player N". CPU drivers (car-roquelike): `CpuDrivers.ts` in
  the car scene keeps `SANDBOX_CPU_PLAYERS` (2) of them in the room. Each is an extra connection from
  that tab (`client.joinById(roomId, { cpu: true })`) that sends `GameInput` through `room.input()` at
  `TICK_RATE`, steering from its own copy of the state, so it gets the same network path and latency as a
  player. They aim at a point clamped inside the camera's view (less `VIEW_MARGIN`) and ease off the
  throttle near its edge (`stayInView`). The server names them "CPU N", sets `Player.cpu`, caps them (another tab tops up when the host
  tab leaves), holds no seat when one drops, and ignores them for "everyone escaped". The room is only registered when
  `NODE_ENV !== "production"`, and the client ignores `VITE_SANDBOX` outside `import.meta.env.DEV`.
- Player names: `sanitizePlayerName` / `isValidPlayerName` in `src/shared/player-name.ts`
  (`NAME_MIN_LENGTH` / `NAME_MAX_LENGTH` in `shared/constants.ts`); the server re-sanitizes everything.
- Right after `create`/`join`/`reconnect` resolves, `room.state` is an empty instance (fields undefined)
  until the first full state arrives. Locally it arrives before the next scene starts, on a real network it
  doesn't, so scenes' `state` getters return `undefined` until then (an exception in `create` kills the
  Phaser loop: frozen screen).
- Scenes must clean up on `destroy` as well as `shutdown`: Ctrl+←/→ destroys the whole game, which
  doesn't emit `shutdown`.
- Don't `boot()` a second test server in one mocha run (matchmaking breaks); use `testServer()`.
- `tsc --noEmit` currently reports implicit-any errors in `src/client/sandbox/pill-move/stick-man.ts`.
