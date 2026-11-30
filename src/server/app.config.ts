import {
  defineServer,
  defineRoom,
  monitor,
  playground,
  createRouter,
  createEndpoint,
} from "colyseus";

/**
 * Import your Room files
 */
import { GameSelectionRoom } from "./rooms/GameSelectionRoom.js";
import { MainLobbyRoom } from "./rooms/MainLobbyRoom.js";
import { SandboxRoom } from "./rooms/SandboxRoom.js";
import { arenaMapsRouter } from "./devtools/arenaMaps.js";
import { carDesignsRouter } from "./devtools/carDesigns.js";
import { testCarSetupsRouter } from "./devtools/testCarSetups.js";

const server = defineServer({

  /**
   * Define your room handlers:
   */
  rooms: {
    my_room: defineRoom(GameSelectionRoom).enableRealtimeListing(),
    lobby: defineRoom(MainLobbyRoom),
    // Dev-only: clients with VITE_SANDBOX set join this room straight into a mini-game
    ...(process.env.NODE_ENV !== "production"
      ? { sandbox: defineRoom(SandboxRoom).filterBy(["game"]) }
      : {}),
  },

  /**
   * Experimental: Define API routes. Built-in integration with the "playground" and SDK.
   *
   * Usage from SDK:
   *   client.http.get("/api/hello").then((response) => {})
   *
   */
  routes: createRouter({
    api_hello: createEndpoint("/api/hello", { method: "GET" }, async (ctx) => {
      return { message: "Hello World" };
    }),
  }),

  /**
   * Bind your custom express routes here:
   * Read more: https://expressjs.com/en/starter/basic-routing.html
   */
  express: (app) => {

    app.get("/hi", (req, res) => {
      res.send("It's time to kick ass and chew bubblegum!");
    });

    /**
     * Use @colyseus/monitor
     * If you expose it in production, make sure to protect it with a password:
     * https://docs.colyseus.io/tools/monitoring#password-protection
     */
    if (process.env.NODE_ENV !== "production") {
      app.use("/monitor", monitor());
    }

    /**
     * Use @colyseus/playground
     * (It is not recommended to expose this route in a production environment)
     */
    if (process.env.NODE_ENV !== "production") {
      app.use("/playground", playground());
    }

    // Dev tools (`VITE_DEVTOOL`): the car-arena-race map editor reads and writes the map files,
    // the car editor the car design files and its test car setups
    if (process.env.NODE_ENV !== "production") {
      app.use("/dev/arena-maps", arenaMapsRouter());
      app.use("/dev/car-designs", carDesignsRouter());
      app.use("/dev/test-car-setups", testCarSetupsRouter());
    }
  }
});

export default server;

/** Named export read by the `colyseus/vite` plugin's `serverEntry`. */
export { server };
