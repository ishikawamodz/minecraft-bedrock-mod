import assert from "node:assert/strict";
import module from "node:module";
import { describe, it } from "node:test";

const mockState = {
  currentTick: 100,
  players: [],
  nextHandle: 1,
  activeIntervals: new Map(),
  events: {
    playerSpawn: [],
    playerDimensionChange: [],
    playerLeave: [],
  },
};

const makeSignal = (key) => ({
  subscribe(fn) {
    mockState.events[key].push(fn);
    return fn;
  },
});

class MockPlayer {}

globalThis.__WB_MOCK_MC__ = {
  Player: MockPlayer,
  GameMode: { Survival: "Survival", Adventure: "Adventure", Creative: "Creative", Spectator: "Spectator" },
  system: {
    get currentTick() {
      return mockState.currentTick;
    },
    run(fn) {
      fn();
      return mockState.nextHandle++;
    },
    runInterval(fn, ticks) {
      const id = mockState.nextHandle++;
      mockState.activeIntervals.set(id, { fn, ticks });
      return id;
    },
    clearRun(id) {
      mockState.activeIntervals.delete(id);
    },
  },
  world: {
    getAllPlayers: () => mockState.players,
    getDynamicProperty: () => undefined,
    setDynamicProperty() {},
    afterEvents: {
      playerSpawn: makeSignal("playerSpawn"),
      playerDimensionChange: makeSignal("playerDimensionChange"),
      playerLeave: makeSignal("playerLeave"),
    },
  },
};

module.registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "@minecraft/server") {
      return { url: "mock:@minecraft/server-wb", shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url === "mock:@minecraft/server-wb") {
      return {
        format: "module",
        shortCircuit: true,
        source: `
          const m = globalThis.__WB_MOCK_MC__;
          export const Player = m.Player;
          export const GameMode = m.GameMode;
          export const system = m.system;
          export const world = m.world;
        `,
      };
    }
    return nextLoad(url, context);
  },
});

const { WorldBorderStore } = await import(
  "../../packs/world-border/bp/scripts/runtime/borderStore.js"
);
const { startBorderLoops } = await import(
  "../../packs/world-border/bp/scripts/runtime/borderLoops.js"
);

function makePlayer(id, x, z) {
  return {
    id,
    isValid: true,
    dimension: { id: "minecraft:overworld", heightRange: { min: -64, max: 320 } },
    location: { x, y: 64, z },
    getGameMode: () => "Survival",
    getComponent: () => undefined,
    teleport() {},
    sendMessage() {},
    playSound() {},
    spawnParticle() {},
  };
}

describe("World Border borderLoops runtime — 0-player sleep, playerSpawn wake & disconnect soak", () => {
  it("sleeps at 0 players, wakes idempotently on playerSpawn and /reload, cleans nearBorderPlayerIds, and leaks zero intervals across soak cycles", () => {
    const store = new WorldBorderStore();
    mockState.players = [];
    startBorderLoops(store);

    // Cold boot with 0 players -> 0 intervals
    assert.equal(mockState.activeIntervals.size, 0, "0 players at worldLoad must leave border loops asleep");

    const onSpawn = mockState.events.playerSpawn[0];
    const onLeave = mockState.events.playerLeave[0];

    for (let cycle = 0; cycle < 15; cycle++) {
      // Spawn player right next to +X border (11995) so nearBorderPlayerIds tracks them
      const p1 = makePlayer(`wb_a_${cycle}`, 11995, 0);
      const p2 = makePlayer(`wb_b_${cycle}`, 11996, 0);
      mockState.players = [p1, p2];
      onSpawn({ player: p1 });
      onSpawn({ player: p2 });

      // Idempotent wake: exactly 2 intervals (5-tick enforcement + 20-tick primary visual border)
      assert.equal(mockState.activeIntervals.size, 2);
      assert.equal(store.nearBorderPlayerIds.has(p1.id), true);
      assert.equal(store.nearBorderPlayerIds.has(p2.id), true);

      // Disconnect p1 -> p1 deleted, loops remain awake for p2
      mockState.players = [p2];
      onLeave({ playerId: p1.id });
      assert.equal(store.nearBorderPlayerIds.has(p1.id), false);
      assert.equal(mockState.activeIntervals.size, 2);

      // Disconnect p2 -> 0 players, all intervals sleep and nearBorderPlayerIds is empty
      mockState.players = [];
      onLeave({ playerId: p2.id });
      assert.equal(store.nearBorderPlayerIds.size, 0);
      assert.equal(mockState.activeIntervals.size, 0, "all border loops must sleep cleanly at 0 players");
    }

    // /reload with players already online -> wakes immediately on startBorderLoops
    mockState.events.playerSpawn.length = 0;
    mockState.events.playerLeave.length = 0;
    mockState.players = [makePlayer("wb_reload", 0, 0)];
    startBorderLoops(store);
    assert.equal(mockState.activeIntervals.size, 2, "must wake immediately on worldLoad when players are already online");
  });
});
