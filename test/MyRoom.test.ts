import assert from "assert";
import type { ColyseusTestServer } from "@colyseus/testing";

import type appConfig from "../src/server/app.config.js";
import { testServer } from "./server.js";
import { GameSelectionRoomState } from "../src/server/rooms/schema/MiniGameRoomState.js";
import { DEFAULT_DOT_COLOR, MAX_PLAYERS_PER_ROOM } from "../src/shared/constants.js";
import { localPlayerId, MAX_LOCAL_PLAYERS } from "../src/shared/local-players.js";
import { MINI_GAMES } from "../src/shared/games.js";
import { PLAYER_COLOR_SETS } from "../src/shared/player-colors.js";

describe("testing your Colyseus app", () => {
  let colyseus: ColyseusTestServer<typeof appConfig>;

  before(async () => colyseus = await testServer());

  beforeEach(async () => {
    await colyseus.cleanup();
  });

  it("adds a player with their name on join", async () => {
    const room = await colyseus.createRoom<GameSelectionRoomState>("my_room", {});
    const client1 = await colyseus.connectTo(room, { name: "Tester" });

    const player = room.state.players.get(client1.sessionId);
    assert.ok(player, "a Player is created on join");
    assert.strictEqual(player.name, "Tester", "a single player: no number");
    assert.strictEqual(player.color, DEFAULT_DOT_COLOR);
  });

  it("adds a player per local player (controller slot), named by slot, and removes them all on leave", async () => {
    const room = await colyseus.createRoom<GameSelectionRoomState>("my_room", {});
    // (The creator stays, so the room isn't closed)
    const creator = await colyseus.connectTo(room, { name: "Creator" });
    const client1 = await colyseus.connectTo(room, { name: "Tester", localPlayers: 3 });

    const players = [0, 1, 2].map(slot => room.state.players.get(localPlayerId(client1.sessionId, slot)));
    assert.deepStrictEqual(players.map(p => p?.name), ["Tester 1", "Tester 2", "Tester 3"]);
    assert.deepStrictEqual(players.map(p => [p.owner, p.slot]), [0, 1, 2].map(slot => [client1.sessionId, slot]));
    assert.strictEqual(room.metadata.players, 4, "the listing counts players, not connections");

    await client1.leave();
    await room.waitForNextPatch();
    assert.deepStrictEqual([...room.state.players.keys()], [creator.sessionId], "all of client1's players left");
    assert.strictEqual(room.metadata.players, 1);
  });

  it("joins with the given controller slots, gaps included, named after them", async () => {
    const room = await colyseus.createRoom<GameSelectionRoomState>("my_room", {});
    const client1 = await colyseus.connectTo(room, { name: "Kris", localPlayers: [2, 0, 2, 7, -1, "x"] });

    const mine = [...room.state.players.values()].filter(p => p.owner === client1.sessionId);
    assert.deepStrictEqual(mine.map(p => [p.slot, p.name]).sort(), [[0, "Kris 1"], [2, "Kris 3"]], "invalid / duplicate slots dropped");
    assert.ok(room.state.players.get(localPlayerId(client1.sessionId, 2)), "keyed by slot");
  });

  it("gives a single local player the plain name, whatever its slot", async () => {
    const room = await colyseus.createRoom<GameSelectionRoomState>("my_room", {});
    const client1 = await colyseus.connectTo(room, { name: "Kris", localPlayers: [2] });
    assert.strictEqual(room.state.players.get(localPlayerId(client1.sessionId, 2))?.name, "Kris");
  });

  it("clamps the local player count, and rejects joins the free seats can't take", async () => {
    const room = await colyseus.createRoom<GameSelectionRoomState>("my_room", {});
    await colyseus.connectTo(room, { name: "Tester", localPlayers: 99 });
    assert.strictEqual(room.state.players.size, MAX_LOCAL_PLAYERS);
    await colyseus.connectTo(room, { name: "Tester2", localPlayers: MAX_PLAYERS_PER_ROOM - MAX_LOCAL_PLAYERS - 1 });

    await assert.rejects(colyseus.connectTo(room, { name: "Tester3", localPlayers: 2 }), "2 players don't fit in 1 seat");
    const last = await colyseus.connectTo(room, { name: "Tester3" });
    assert.strictEqual(room.state.players.size, MAX_PLAYERS_PER_ROOM);
    assert.strictEqual(room.locked, true, "locked once every seat is taken");

    await last.leave();
    await room.waitForNextPatch();
    assert.strictEqual(room.locked, false, "open again");
  });

  it("adds another controller slot's player on addLocalPlayer, renaming the connection's players", async () => {
    const room = await colyseus.createRoom<GameSelectionRoomState>("my_room", {});
    const client1 = await colyseus.connectTo(room, { name: "Kris", localPlayers: [1] });
    const id = (slot: number) => localPlayerId(client1.sessionId, slot);
    assert.strictEqual(room.state.players.get(id(1)).name, "Kris", "alone: no number");

    client1.send("addLocalPlayer", { slot: 3 });
    await room.waitForNextMessage();
    assert.deepStrictEqual([id(1), id(3)].map(i => room.state.players.get(i)?.name), ["Kris 2", "Kris 4"]);
    assert.strictEqual(room.state.players.get(id(3)).ready, false);
    assert.strictEqual(room.metadata.players, 2);

    client1.send("addLocalPlayer", { slot: 3 });
    await room.waitForNextMessage();
    assert.strictEqual(room.state.players.size, 2, "a slot already in is ignored");
  });

  it("ignores addLocalPlayer while playing and when the room is full", async () => {
    const room = await colyseus.createRoom<GameSelectionRoomState>("my_room", {});
    const client1 = await colyseus.connectTo(room, { name: "Tester", localPlayers: MAX_LOCAL_PLAYERS - 1 });
    await colyseus.connectTo(room, { name: "Tester2", localPlayers: MAX_PLAYERS_PER_ROOM - MAX_LOCAL_PLAYERS + 1 });
    client1.send("addLocalPlayer", { slot: MAX_LOCAL_PLAYERS - 1 });
    await room.waitForNextMessage();
    assert.strictEqual(room.state.players.size, MAX_PLAYERS_PER_ROOM, "no free seat");

    const room2 = await colyseus.createRoom<GameSelectionRoomState>("my_room", {});
    const client2 = await colyseus.connectTo(room2, { name: "Tester" });
    client2.send("setReady", true);
    await room2.waitForNextMessage();
    assert.strictEqual(room2.state.phase, "playing");
    client2.send("addLocalPlayer", { slot: 1 });
    await room2.waitForNextMessage();
    assert.strictEqual(room2.state.players.size, 1, "not while playing");
  });

  it("removes a local player on removeLocalPlayer, renaming the rest, but never the connection's last", async () => {
    const room = await colyseus.createRoom<GameSelectionRoomState>("my_room", {});
    const client1 = await colyseus.connectTo(room, { name: "Kris", localPlayers: [0, 2] });
    const id = (slot: number) => localPlayerId(client1.sessionId, slot);

    client1.send("setReady", { slot: 0, ready: true });
    await room.waitForNextMessage();
    client1.send("removeLocalPlayer", { slot: 2 });
    await room.waitForNextMessage();
    assert.deepStrictEqual([...room.state.players.keys()], [id(0)]);
    assert.strictEqual(room.state.players.get(id(0)).name, "Kris", "alone again: no number");
    assert.strictEqual(room.metadata.players, 1);
    assert.strictEqual(room.state.phase, "playing", "the one not ready left: everyone left is ready");

    const room2 = await colyseus.createRoom<GameSelectionRoomState>("my_room", {});
    const client2 = await colyseus.connectTo(room2, { name: "Kris" });
    client2.send("removeLocalPlayer", { slot: 0 });
    await room2.waitForNextMessage();
    assert.ok(room2.state.players.get(client2.sessionId), "the last player stays");
  });

  it("toggles each local player's ready flag; the game starts once all are ready", async () => {
    const room = await colyseus.createRoom<GameSelectionRoomState>("my_room", {});
    const client1 = await colyseus.connectTo(room, { name: "Tester", localPlayers: 2 });
    const second = room.state.players.get(localPlayerId(client1.sessionId, 1));

    client1.send("setReady", { slot: 1, ready: true });
    await room.waitForNextMessage();
    assert.strictEqual(second.ready, true);
    assert.strictEqual(room.state.players.get(client1.sessionId).ready, false, "only that slot");
    assert.strictEqual(room.state.phase, "selection");

    client1.send("setReady", true);
    await room.waitForNextMessage();
    assert.strictEqual(room.state.phase, "playing");
  });

  it("keeps a dropped player's seat for a reconnect by token (page reload)", async () => {
    const room = await colyseus.createRoom<GameSelectionRoomState>("my_room", {});
    const client1 = await colyseus.connectTo(room, { name: "Tester" });
    const { sessionId, reconnectionToken } = client1;

    // A reload: the socket closes without consent and the page can't auto-reconnect
    client1.reconnection.enabled = false;
    await client1.leave(false);
    assert.ok(room.state.players.has(sessionId), "the seat is held after the drop");

    const resumed = await colyseus.sdk.reconnect(reconnectionToken);
    assert.strictEqual(resumed.sessionId, sessionId, "the same session is resumed");
    assert.ok(room.state.players.has(sessionId));
    await resumed.leave();
  });

  it("toggles a player's ready flag, ignoring non-boolean values", async () => {
    const room = await colyseus.createRoom<GameSelectionRoomState>("my_room", {});
    const client1 = await colyseus.connectTo(room, { name: "Tester" });
    // A second, unready player keeps the game from starting
    await colyseus.connectTo(room, { name: "Tester2" });
    const player = room.state.players.get(client1.sessionId);
    assert.strictEqual(player.ready, false);

    client1.send("setReady", true);
    await room.waitForNextMessage();
    assert.strictEqual(player.ready, true);

    client1.send("setReady", "no" as any);
    await room.waitForNextMessage();
    assert.strictEqual(player.ready, true, "a non-boolean is ignored");

    client1.send("setReady", false);
    await room.waitForNextMessage();
    assert.strictEqual(player.ready, false);
  });

  it("selects a known mini-game (the creator only) and resets everyone's ready flag", async () => {
    const room = await colyseus.createRoom<GameSelectionRoomState>("my_room", {});
    const client1 = await colyseus.connectTo(room, { name: "Tester" });
    const client2 = await colyseus.connectTo(room, { name: "Tester2" });
    assert.strictEqual(room.state.creator, client1.sessionId, "the first joiner created the room");
    assert.strictEqual(room.state.selectedMiniGame, MINI_GAMES[0].id);

    client2.send("selectGame", MINI_GAMES[1].id);
    await room.waitForNextMessage();
    assert.strictEqual(room.state.selectedMiniGame, MINI_GAMES[0].id, "only the creator picks the game");

    client2.send("setReady", true);
    await room.waitForNextMessage();
    client1.send("selectGame", MINI_GAMES[1].id);
    await room.waitForNextMessage();
    assert.strictEqual(room.state.selectedMiniGame, MINI_GAMES[1].id);
    assert.strictEqual(room.state.players.get(client2.sessionId).ready, false);

    client1.send("selectGame", "not-a-game");
    await room.waitForNextMessage();
    assert.strictEqual(room.state.selectedMiniGame, MINI_GAMES[1].id, "unknown ids are ignored");
  });

  it("changes a game's settings (the creator only, sanitized), resetting everyone's ready flag; null restores the defaults", async () => {
    const room = await colyseus.createRoom<GameSelectionRoomState>("my_room", {});
    const client1 = await colyseus.connectTo(room, { name: "Tester" });
    const client2 = await colyseus.connectTo(room, { name: "Tester2" });
    client2.send("setGameSettings", { game: "car-roquelike", settings: { obstacleWeights: [[0, { brown: 1 }]] } });
    await room.waitForNextMessage();
    assert.ok(!room.state.gameSettings.has("car-roquelike"), "only the creator changes settings");
    client1.send("setReady", true);
    await room.waitForNextMessage();
    assert.strictEqual(room.state.phase, "selection");

    client1.send("setGameSettings", {
      game: "car-roquelike",
      settings: { obstacleWeights: [[-5, { brown: 2, red: -1, nope: 3 }], [1000.4, { black: 99 }]] },
    });
    await room.waitForNextMessage();
    assert.deepStrictEqual(JSON.parse(room.state.gameSettings.get("car-roquelike")),
      { obstacleWeights: [[0, { brown: 2 }], [1000, { black: 10 }]], roadStyle: "classic" }, "clamped, unknown kinds dropped");
    assert.strictEqual(room.state.players.get(client1.sessionId).ready, false);

    client1.send("setGameSettings", { game: "car-roquelike", settings: { obstacleWeights: "lots" } });
    await room.waitForNextMessage();
    client1.send("setGameSettings", { game: "placeholder-1", settings: {} });
    await room.waitForNextMessage();
    assert.ok(room.state.gameSettings.has("car-roquelike"), "invalid settings are ignored");
    assert.ok(!room.state.gameSettings.has("placeholder-1"), "games without settings take none");

    client1.send("setGameSettings", { game: "car-roquelike", settings: null });
    await room.waitForNextMessage();
    assert.ok(!room.state.gameSettings.has("car-roquelike"), "back to the defaults");
  });

  it("closes the room for everyone when its creator leaves", async () => {
    const room = await colyseus.createRoom<GameSelectionRoomState>("my_room", {});
    const creator = await colyseus.connectTo(room, { name: "Tester" });
    const client2 = await colyseus.connectTo(room, { name: "Tester2" });
    const left = new Promise<void>(resolve => client2.onLeave(() => resolve()));

    await creator.leave();
    await left;
    assert.strictEqual(client2.connection.isOpen, false, "the other player was disconnected");
  });

  it("starts the game once every player is ready", async () => {
    const room = await colyseus.createRoom<GameSelectionRoomState>("my_room", {});
    const client1 = await colyseus.connectTo(room, { name: "Tester" });
    const client2 = await colyseus.connectTo(room, { name: "Tester2" });

    client1.send("setReady", true);
    await room.waitForNextMessage();
    assert.strictEqual(room.state.phase, "selection", "one player is still not ready");

    client2.send("setReady", true);
    await room.waitForNextMessage();
    assert.strictEqual(room.state.phase, "playing");
  });

  it("starts the game when the last unready player leaves", async () => {
    const room = await colyseus.createRoom<GameSelectionRoomState>("my_room", {});
    const client1 = await colyseus.connectTo(room, { name: "Tester" });
    const client2 = await colyseus.connectTo(room, { name: "Tester2" });

    client1.send("setReady", true);
    await room.waitForNextMessage();
    assert.strictEqual(room.state.phase, "selection");

    await client2.leave();
    await room.waitForNextPatch();
    assert.strictEqual(room.state.phase, "playing");
  });

  it("changes a player's dot color only while playing", async () => {
    const room = await colyseus.createRoom<GameSelectionRoomState>("my_room", {});
    const client1 = await colyseus.connectTo(room, { name: "Tester" });
    const player = room.state.players.get(client1.sessionId);

    client1.send("changeColor");
    await room.waitForNextMessage();
    assert.strictEqual(player.color, DEFAULT_DOT_COLOR, "ignored in the selection room");

    client1.send("setReady", true);
    await room.waitForNextMessage();
    assert.strictEqual(room.state.phase, "playing");

    // A random color could happen to be red again; a few presses make that vanishingly unlikely
    for (let i = 0; i < 3 && player.color === DEFAULT_DOT_COLOR; i++) {
      client1.send("changeColor");
      await room.waitForNextMessage();
    }
    assert.notStrictEqual(player.color, DEFAULT_DOT_COLOR);
    assert.ok(player.color >= 0 && player.color <= 0xffffff);
  });

  it("returns to game selection once every player has escaped, resetting them", async () => {
    const room = await colyseus.createRoom<GameSelectionRoomState>("my_room", {});
    const client1 = await colyseus.connectTo(room, { name: "Tester" });
    const client2 = await colyseus.connectTo(room, { name: "Tester2" });
    const player1 = room.state.players.get(client1.sessionId);
    const player2 = room.state.players.get(client2.sessionId);

    client1.send("escape");
    await room.waitForNextMessage();
    assert.strictEqual(player1.escaped, false, "ignored in the selection room");

    client1.send("setReady", true);
    await room.waitForNextMessage();
    client2.send("setReady", true);
    await room.waitForNextMessage();
    assert.strictEqual(room.state.phase, "playing");

    client1.send("changeColor");
    await room.waitForNextMessage();
    client1.send("escape");
    await room.waitForNextMessage();
    assert.strictEqual(player1.escaped, true);
    assert.strictEqual(room.state.phase, "playing", "one player is still playing");

    client2.send("escape");
    await room.waitForNextMessage();
    assert.strictEqual(room.state.phase, "selection");
    for (const player of [player1, player2]) {
      assert.strictEqual(player.escaped, false);
      assert.strictEqual(player.ready, false);
      assert.strictEqual(player.color, DEFAULT_DOT_COLOR);
    }
  });

  it("returns to game selection when the creator asks for it, ignoring anyone else", async () => {
    const room = await colyseus.createRoom<GameSelectionRoomState>("my_room", {});
    const creator = await colyseus.connectTo(room, { name: "Creator" });
    const client2 = await colyseus.connectTo(room, { name: "Tester2" });

    creator.send("returnToSelection");
    await room.waitForNextMessage();
    assert.strictEqual(room.state.phase, "selection", "nothing to end yet");

    creator.send("setReady", true);
    await room.waitForNextMessage();
    client2.send("setReady", true);
    await room.waitForNextMessage();
    assert.strictEqual(room.state.phase, "playing");

    client2.send("returnToSelection");
    await room.waitForNextMessage();
    assert.strictEqual(room.state.phase, "playing", "only the creator can end the game");

    creator.send("returnToSelection");
    await room.waitForNextMessage();
    assert.strictEqual(room.state.phase, "selection");
    for (const player of room.state.players.values()) {
      assert.strictEqual(player.ready, false);
    }
  });

  it("returns to game selection when the last player still playing leaves", async () => {
    const room = await colyseus.createRoom<GameSelectionRoomState>("my_room", {});
    const client1 = await colyseus.connectTo(room, { name: "Tester" });
    const client2 = await colyseus.connectTo(room, { name: "Tester2" });

    client1.send("setReady", true);
    await room.waitForNextMessage();
    client2.send("setReady", true);
    await room.waitForNextMessage();
    client1.send("escape");
    await room.waitForNextMessage();
    assert.strictEqual(room.state.phase, "playing");

    await client2.leave();
    await room.waitForNextPatch();
    assert.strictEqual(room.state.phase, "selection");
  });

  const colorsOf = (p: { borderColor: number, mainColor: number, accentColor: number }) =>
    ({ border: p.borderColor, main: p.mainColor, accent: p.accentColor });

  it("gives players without colors distinct default sets", async () => {
    const room = await colyseus.createRoom<GameSelectionRoomState>("my_room", {});
    const client1 = await colyseus.connectTo(room, { name: "Kris", localPlayers: 2 });
    const client2 = await colyseus.connectTo(room, { name: "Other" });
    const players = [localPlayerId(client1.sessionId, 0), localPlayerId(client1.sessionId, 1), client2.sessionId]
      .map(id => colorsOf(room.state.players.get(id)));
    assert.deepStrictEqual(players, PLAYER_COLOR_SETS.slice(0, 3));
  });

  it("takes valid colors brought on join and addLocalPlayer (by slot), defaults for invalid ones", async () => {
    const room = await colyseus.createRoom<GameSelectionRoomState>("my_room", {});
    const mine = { border: 0x112233, main: 0x445566, accent: 0x778899 };
    const client1 = await colyseus.connectTo(room, {
      name: "Kris", localPlayers: [0, 1], colors: [mine, { border: -1, main: 0x100000000, accent: "red" }],
    });
    assert.deepStrictEqual(colorsOf(room.state.players.get(client1.sessionId)), mine);
    assert.deepStrictEqual(colorsOf(room.state.players.get(localPlayerId(client1.sessionId, 1))), PLAYER_COLOR_SETS[0]);

    const other = { border: 1, main: 2, accent: 3 };
    client1.send("addLocalPlayer", { slot: 2, colors: other });
    await room.waitForNextMessage();
    assert.deepStrictEqual(colorsOf(room.state.players.get(localPlayerId(client1.sessionId, 2))), other);
  });

  it("sets all three colors on setPlayerColors (all valid, game selection only), keeping ready", async () => {
    const room = await colyseus.createRoom<GameSelectionRoomState>("my_room", {});
    const client1 = await colyseus.connectTo(room, { name: "Kris", localPlayers: 2 });
    const player = room.state.players.get(client1.sessionId);
    client1.send("setReady", { slot: 0, ready: true });
    await room.waitForNextMessage();
    const picked = { border: 0x010203, main: 0xabcdef, accent: 0xffffff };
    client1.send("setPlayerColors", { slot: 0, colors: picked });
    await room.waitForNextMessage();
    assert.deepStrictEqual(colorsOf(player), picked);
    assert.strictEqual(player.ready, true, "ready kept");

    for (const bad of [{ ...picked, main: 1.5 }, { ...picked, accent: 0x1000000 }, { border: 1, main: 2 }, "red"]) {
      client1.send("setPlayerColors", { slot: 0, colors: bad });
      await room.waitForNextMessage();
    }
    assert.deepStrictEqual(colorsOf(player), picked, "invalid ones ignored, nothing partly applied");

    client1.send("setReady", { slot: 1, ready: true });
    await room.waitForNextMessage();
    assert.strictEqual(room.state.phase, "playing");
    client1.send("setPlayerColors", { slot: 0, colors: { border: 0, main: 0, accent: 0 } });
    await room.waitForNextMessage();
    assert.deepStrictEqual(colorsOf(player), picked, "not while playing");
  });
});
