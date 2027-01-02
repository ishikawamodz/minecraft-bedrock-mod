import assert from "node:assert/strict";
import module from "node:module";
import { describe, it } from "node:test";

// Register a minimal @minecraft/server mock so saturationController.js can be imported directly
module.registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "@minecraft/server") {
      return { url: "mock:@minecraft/server-javasat", shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url === "mock:@minecraft/server-javasat") {
      return {
        format: "module",
        shortCircuit: true,
        source: "export const system = {}; export const world = {};",
      };
    }
    return nextLoad(url, context);
  },
});

const { createSaturationController } = await import(
  "../../packs/java-saturation/bp/scripts/runtime/saturationController.js"
);

function makeHarness() {
  let nextHandle = 1;
  const intervals = new Map();
  const events = {
    playerGameModeChange: [],
    playerSpawn: [],
    playerDimensionChange: [],
    playerLeave: [],
  };
  let players = [];
  const gameRules = { naturalRegeneration: true };

  const systemApi = {
    currentTick: 100,
    runInterval(fn, ticks) {
      const id = nextHandle++;
      intervals.set(id, { fn, ticks });
      return id;
    },
    clearRun(id) {
      intervals.delete(id);
    },
  };

  const makeSignal = (key) => ({
    subscribe(fn) {
      events[key].push(fn);
      return fn;
    },
  });

  const worldApi = {
    gameRules,
    getDifficulty: () => "Normal",
    getAllPlayers: () => players,
    afterEvents: {
      playerGameModeChange: makeSignal("playerGameModeChange"),
      playerSpawn: makeSignal("playerSpawn"),
      playerDimensionChange: makeSignal("playerDimensionChange"),
      playerLeave: makeSignal("playerLeave"),
    },
  };

  return {
    intervals,
    events,
    systemApi,
    worldApi,
    setPlayers(next) {
      players = next;
    },
  };
}

function makePlayer(id, { hp = 20, food = 20, sat = 10, gameMode = "Survival" } = {}) {
  const actionBars = [];
  const comps = {
    "minecraft:health": {
      currentValue: hp,
      effectiveMin: 0,
      effectiveMax: 20,
      setCurrentValue(v) {
        this.currentValue = v;
      },
    },
    "minecraft:player.hunger": {
      currentValue: food,
      effectiveMin: 0,
      effectiveMax: 20,
      setCurrentValue(v) {
        this.currentValue = v;
      },
    },
    "minecraft:player.saturation": {
      currentValue: sat,
      effectiveMin: 0,
      effectiveMax: 20,
      setCurrentValue(v) {
        this.currentValue = v;
      },
    },
  };

  return {
    id,
    isValid: true,
    actionBars,
    getGameMode: () => gameMode,
    getComponent: (k) => comps[k],
    onScreenDisplay: {
      setActionBar(msg) {
        actionBars.push(msg);
      },
    },
  };
}

describe("java-saturation saturationController runtime — 0-player sleep & spawn/dimension HUD resync", () => {
  it("keeps 2-tick poll asleep with 0 players, wakes on playerSpawn, resyncs HUD on dimension change, and sleeps cleanly on disconnect soak", () => {
    const h = makeHarness();
    const ctrl = createSaturationController({ systemApi: h.systemApi, worldApi: h.worldApi });
    ctrl.start();

    assert.equal(h.worldApi.gameRules.naturalRegeneration, false);
    assert.equal(ctrl.isPollRunning(), false, "2-tick poll loop must stay asleep when 0 players are online");
    assert.equal(h.intervals.size, 1, "only the 100-tick naturalRegen watchdog should be registered");

    const p1 = makePlayer("p1", { sat: 12 });
    h.setPlayers([p1]);
    h.events.playerSpawn[0]({ player: p1 });

    assert.equal(ctrl.isPollRunning(), true, "2-tick poll loop must wake on playerSpawn");
    assert.equal(h.intervals.size, 2);

    ctrl.pollTick();
    assert.deepEqual(p1.actionBars, ["!js.12"]);

    // Same tick / within keepalive: no redundant actionbar send
    h.systemApi.currentTick += 2;
    ctrl.pollTick();
    assert.equal(p1.actionBars.length, 1);

    // Dimension change resets lastSentTick -> immediate HUD resync on next pollTick
    h.events.playerDimensionChange[0]({ player: p1 });
    h.systemApi.currentTick += 2;
    ctrl.pollTick();
    assert.deepEqual(p1.actionBars, ["!js.12", "!js.12"]);

    // Multi-player disconnect soak: 10 cycles of join -> poll -> leave must leak 0 intervals/states
    for (let cycle = 0; cycle < 10; cycle++) {
      const p = makePlayer(`soak_${cycle}`, { sat: 8 });
      h.setPlayers([p]);
      h.events.playerSpawn[0]({ player: p });
      assert.equal(ctrl.isPollRunning(), true);
      ctrl.pollTick();
      assert.equal(ctrl.playerStates.size >= 1, true);

      h.setPlayers([]);
      h.events.playerLeave[0]({ playerId: p.id });
      assert.equal(ctrl.isPollRunning(), false, "2-tick poll loop must sleep when last player leaves");
      assert.equal(ctrl.playerStates.size, 0, "playerStates must be empty when 0 players remain");
      assert.equal(h.intervals.size, 1, "only watchdog interval remains across disconnect soak");
    }
  });
});
