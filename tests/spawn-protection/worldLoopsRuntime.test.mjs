import assert from "node:assert/strict";
import module from "node:module";
import { describe, it } from "node:test";

const mockState = {
  currentTick: 100,
  players: [],
  nextHandle: 1,
  activeIntervals: new Map(),
  events: {
    entitySpawn: [],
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

globalThis.__SP_MOCK_MC__ = {
  Player: MockPlayer,
  GameMode: { Survival: "Survival", Adventure: "Adventure", Creative: "Creative", Spectator: "Spectator" },
  PlayerPermissionLevel: { Visitor: 0, Member: 1, Operator: 2 },
  system: {
    get currentTick() {
      return mockState.currentTick;
    },
    run(fn) {
      fn();
      return mockState.nextHandle++;
    },
    runTimeout() {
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
    getDefaultSpawnLocation: () => ({ x: 0, y: 64, z: 0 }),
    afterEvents: {
      entitySpawn: makeSignal("entitySpawn"),
      playerSpawn: makeSignal("playerSpawn"),
      playerDimensionChange: makeSignal("playerDimensionChange"),
      playerLeave: makeSignal("playerLeave"),
    },
  },
};

module.registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "@minecraft/server") {
      return { url: "mock:@minecraft/server-sp", shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url === "mock:@minecraft/server-sp") {
      return {
        format: "module",
        shortCircuit: true,
        source: `
          const m = globalThis.__SP_MOCK_MC__;
          export const Player = m.Player;
          export const GameMode = m.GameMode;
          export const PlayerPermissionLevel = m.PlayerPermissionLevel;
          export const system = m.system;
          export const world = m.world;
        `,
      };
    }
    return nextLoad(url, context);
  },
});

const { CONFIG } = await import("../../packs/spawn-protection/bp/scripts/config.js");
const { SpawnProtectionStateStore } = await import(
  "../../packs/spawn-protection/bp/scripts/runtime/stateStore.js"
);
const { registerWorldLoops } = await import(
  "../../packs/spawn-protection/bp/scripts/runtime/worldLoops.js"
);

function makePlayer(id, dim, loc) {
  let mode = "Survival";
  const props = new Map();
  return Object.assign(new MockPlayer(), {
    id,
    isValid: true,
    dimension: dim,
    location: { ...loc },
    playerPermissionLevel: 1,
    getGameMode: () => mode,
    setGameMode(m) {
      mode = m;
    },
    getDynamicProperty: (k) => props.get(k),
    setDynamicProperty(k, v) {
      if (v === undefined) props.delete(k);
      else props.set(k, v);
    },
    getEffect: () => undefined,
    addEffect() {},
    onScreenDisplay: { setActionBar() {} },
    playSound() {},
    sendMessage() {},
  });
}

describe("Spawn Protection worldLoops runtime — 0-player sleep, clustered hostile sweep & soak", () => {
  it("stays asleep at 0 players, wakes idempotently on playerSpawn, clusters 8 stacked players into 1 sweep query, and leaks zero intervals/state on disconnect soak", () => {
    let sweepQueries = 0;
    const overworld = {
      id: "minecraft:overworld",
      heightRange: { min: -64, max: 320 },
      getEntities() {
        sweepQueries += 1;
        return [];
      },
      spawnParticle() {},
    };

    const store = new SpawnProtectionStateStore();
    mockState.players = [];
    registerWorldLoops(store, CONFIG);

    // Cold boot with 0 players -> 0 active intervals
    assert.equal(mockState.activeIntervals.size, 0, "0 players at worldLoad must leave all periodic intervals asleep");

    const onSpawn = mockState.events.playerSpawn[0];
    const onLeave = mockState.events.playerLeave[0];

    // 8 stacked players spawn inside Overworld spawn
    const players = Array.from({ length: 8 }, (_, i) =>
      makePlayer(`sp_${i}`, overworld, { x: i * 2, y: 64, z: 0 }),
    );
    mockState.players = players;
    for (const p of players) {
      onSpawn({ player: p, initialSpawn: false });
    }

    // Active intervals: playerPoll (5t), primaryBorder (20t), hostileSweep (40t), buffLoop (400t) = 4
    assert.equal(mockState.activeIntervals.size, 4, "idempotent wake must create exactly 4 active intervals");

    // Run hostile sweep (40t interval) -> 8 stacked players collapse into 1 getEntities query
    const sweepEntry = [...mockState.activeIntervals.values()].find((e) => e.ticks === 40);
    assert.ok(sweepEntry, "hostile sweep interval must be active");
    sweepQueries = 0;
    sweepEntry.fn();
    assert.equal(sweepQueries, 1, "8 stacked players within 24b must collapse to 1 hostile-sweep getEntities call");

    // Disconnect all players -> all intervals sleep & all Sets/Maps clean
    for (let cycle = 0; cycle < 10; cycle++) {
      const p = makePlayer(`soak_${cycle}`, overworld, { x: 0, y: 64, z: 0 });
      mockState.players = [p];
      onSpawn({ player: p, initialSpawn: false });
      assert.equal(mockState.activeIntervals.size, 4);

      mockState.players = [];
      for (const existing of players) {
        onLeave({ playerId: existing.id });
      }
      onLeave({ playerId: p.id });

      assert.equal(mockState.activeIntervals.size, 0, "all intervals must sleep cleanly at 0 players");
      assert.equal(store.activeZonePlayerIds.size, 0);
      assert.equal(store.insideSpawnPlayerIds.size, 0);
      assert.equal(store.nearBorderPlayerIds.size, 0);
      assert.equal(store.zoneState.size, 0);
      assert.equal(store.hudState.size, 0);
    }
  });
});
