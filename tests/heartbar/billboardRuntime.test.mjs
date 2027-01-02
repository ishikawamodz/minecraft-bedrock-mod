import assert from "node:assert/strict";
import module from "node:module";
import { describe, it } from "node:test";

const mockState = {
  currentTick: 100,
  players: [],
  entitiesById: new Map(),
  nextIntervalId: 1,
  activeIntervals: new Map(),
  events: {
    playerSpawn: [],
    playerDimensionChange: [],
    entityLoad: [],
    entitySpawn: [],
    entityHealthChanged: [],
    effectAdd: [],
    entityDie: [],
    entityRemove: [],
  },
  dimensions: new Map(),
};

const makeSignal = (key) => ({
  subscribe(fn) {
    mockState.events[key].push(fn);
    return fn;
  },
});

globalThis.__HEARTBAR_MOCK_MC__ = {
  system: {
    get currentTick() {
      return mockState.currentTick;
    },
    runInterval(fn, ticks) {
      const id = mockState.nextIntervalId++;
      mockState.activeIntervals.set(id, { fn, ticks });
      return id;
    },
    clearRun(id) {
      mockState.activeIntervals.delete(id);
    },
  },
  world: {
    getAllPlayers: () => mockState.players,
    getDimension: (id) => mockState.dimensions.get(id) ?? { id: `minecraft:${id}`, getEntities: () => [] },
    getEntity: (id) => mockState.entitiesById.get(id),
    afterEvents: {
      playerSpawn: makeSignal("playerSpawn"),
      playerDimensionChange: makeSignal("playerDimensionChange"),
      entityLoad: makeSignal("entityLoad"),
      entitySpawn: makeSignal("entitySpawn"),
      entityHealthChanged: makeSignal("entityHealthChanged"),
      effectAdd: makeSignal("effectAdd"),
      entityDie: makeSignal("entityDie"),
      entityRemove: makeSignal("entityRemove"),
    },
  },
};

module.registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "@minecraft/server") {
      return { url: "mock:@minecraft/server-heartbar", shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url === "mock:@minecraft/server-heartbar") {
      return {
        format: "module",
        shortCircuit: true,
        source: `
          const m = globalThis.__HEARTBAR_MOCK_MC__;
          export const system = m.system;
          export const world = m.world;
        `,
      };
    }
    return nextLoad(url, context);
  },
});

const { createBillboardController } = await import(
  "../../packs/heartbar/bp/scripts/runtime/billboardController.js"
);

function makeMob(id, dim, loc) {
  return {
    id,
    typeId: "minecraft:zombie",
    isValid: true,
    dimension: dim,
    location: { ...loc },
    getHeadLocation: () => ({ x: loc.x, y: loc.y + 1.6, z: loc.z }),
    getEffect: () => undefined,
    getComponent(name) {
      if (name === "minecraft:health") {
        return { currentValue: 20, effectiveMax: 20 };
      }
      if (name === "minecraft:type_family") {
        return { hasTypeFamily: () => false };
      }
      return undefined;
    },
  };
}

function makePlayer(id, dim, loc) {
  return {
    id,
    isValid: true,
    dimension: dim,
    location: { ...loc },
    getHeadLocation: () => ({ x: loc.x, y: loc.y + 1.62, z: loc.z }),
  };
}

describe("HeartBar billboardController runtime — clustered scans, demand-driven 1-tick sleep & soak", () => {
  it("keeps 1-tick tickSync asleep when idle, wakes on mob spawn, clusters 15.9b-apart players into 1 query, and leaks zero intervals across disconnect soak", () => {
    let queryCount = 0;
    let nextBbId = 1;
    let mobsInDim = [];
    const spawnedBillboards = new Map();

    const overworld = {
      id: "minecraft:overworld",
      heightRange: { min: -64, max: 320 },
      getEntities(opts) {
        if (opts?.type === "ishihb:health_billboard") {
          return [];
        }
        queryCount += 1;
        const maxD = opts.maxDistance;
        const maxDSq = maxD * maxD;
        return mobsInDim.filter((m) => {
          const dx = m.location.x - opts.location.x;
          const dy = m.location.y - opts.location.y;
          const dz = m.location.z - opts.location.z;
          return dx * dx + dy * dy + dz * dz <= maxDSq;
        });
      },
      getBlockFromRay: () => null,
      spawnEntity(_typeId, pos) {
        const bbId = `bb_${nextBbId++}`;
        const bb = {
          id: bbId,
          isValid: true,
          location: { ...pos },
          props: {},
          teleport(next) {
            this.location = { ...next };
          },
          setProperty(k, v) {
            this.props[k] = v;
          },
          triggerEvent() {},
          remove() {
            this.isValid = false;
            spawnedBillboards.delete(bbId);
          },
        };
        spawnedBillboards.set(bbId, bb);
        return bb;
      },
    };
    mockState.dimensions.set("overworld", overworld);

    const controller = createBillboardController();
    controller.start();

    // Cold start with 0 players: ONLY the 10-tick range scan is active (0 1-tick intervals)
    assert.equal(mockState.activeIntervals.size, 1);
    const [rangeScanEntry] = [...mockState.activeIntervals.values()];
    assert.equal(rangeScanEntry.ticks, 10);

    // Two players 15.9b apart + mob 31.8b past Player B -> 1 clustered query finds it and wakes 1-tick sync
    const pA = makePlayer("pA", overworld, { x: 0, y: 64, z: 0 });
    const pB = makePlayer("pB", overworld, { x: 15.9, y: 64, z: 0 });
    const farMob = makeMob("mob_far", overworld, { x: 15.9 + 31.8, y: 64, z: 0 });
    mockState.players = [pA, pB];
    mobsInDim = [farMob];
    mockState.entitiesById.set(farMob.id, farMob);

    mockState.currentTick += 10;
    queryCount = 0;
    rangeScanEntry.fn();

    assert.equal(queryCount, 1, "two players 15.9b apart must collapse into 1 getEntities query");
    assert.equal(spawnedBillboards.size, 1, "far-side mob at 31.8b past Player B must spawn a billboard");
    assert.equal(mockState.activeIntervals.size, 2, "1-tick sync loop must wake when activeByMobId.size > 0");

    // Multi-player disconnect & invalid-entity soak: 15 cycles of connect -> spawn -> invalidate/disconnect
    for (let cycle = 0; cycle < 15; cycle++) {
      mockState.currentTick += 10;
      const m = makeMob(`mob_${cycle}`, overworld, { x: 4, y: 64, z: 0 });
      mobsInDim = [m];
      mockState.entitiesById.set(m.id, m);
      mockState.players = [pA, pB];
      rangeScanEntry.fn();
      assert.equal(mockState.activeIntervals.size, 2);

      // Invalidate mob and disconnect all players -> tickSync + rangeScan must clean up and sleep
      m.isValid = false;
      mobsInDim = [];
      mockState.players = [];
      mockState.currentTick += 10;
      rangeScanEntry.fn();

      assert.equal(spawnedBillboards.size, 0, "all billboards must despawn cleanly");
      assert.equal(
        mockState.activeIntervals.size,
        1,
        "1-tick sync interval must sleep cleanly via clearRun when 0 billboards remain",
      );
    }
  });

  it("rejects out-of-range mobs in the padded cluster ring (-40, 64, 0) with 0 billboards, 0 LOS raycasts, and tickSync asleep", () => {
    mockState.activeIntervals.clear();
    mockState.players = [];
    mockState.entitiesById.clear();

    let queryCount = 0;
    let rayCount = 0;
    const spawnedBillboards = new Map();
    const paddedMob = makeMob("mob_padded_ring", null, { x: -40, y: 64, z: 0 });

    const overworld = {
      id: "minecraft:overworld",
      heightRange: { min: -64, max: 320 },
      getEntities(opts) {
        if (opts?.type === "ishihb:health_billboard") {
          return [];
        }
        queryCount += 1;
        const maxD = opts.maxDistance;
        const maxDSq = maxD * maxD;
        const dx = paddedMob.location.x - opts.location.x;
        const dy = paddedMob.location.y - opts.location.y;
        const dz = paddedMob.location.z - opts.location.z;
        return dx * dx + dy * dy + dz * dz <= maxDSq ? [paddedMob] : [];
      },
      getBlockFromRay() {
        rayCount += 1;
        return null;
      },
      spawnEntity(_typeId, pos) {
        const bb = {
          id: "bb_unexpected",
          isValid: true,
          location: { ...pos },
          teleport() {},
          setProperty() {},
          triggerEvent() {},
          remove() {},
        };
        spawnedBillboards.set(bb.id, bb);
        return bb;
      },
    };
    paddedMob.dimension = overworld;
    mockState.dimensions.set("overworld", overworld);

    const controller = createBillboardController();
    controller.start();

    const [rangeScanEntry] = [...mockState.activeIntervals.values()];
    assert.equal(rangeScanEntry.ticks, 10);

    const pA = makePlayer("pA", overworld, { x: 0, y: 64, z: 0 });
    const pB = makePlayer("pB", overworld, { x: 15.9, y: 64, z: 0 });
    mockState.players = [pA, pB];
    mockState.currentTick += 10;
    queryCount = 0;
    rayCount = 0;

    rangeScanEntry.fn();

    assert.equal(queryCount, 1, "two players 15.9b apart must issue exactly 1 padded cluster query");
    assert.equal(spawnedBillboards.size, 0, "mob at (-40, 64, 0) in padded ring must not spawn a billboard");
    assert.equal(rayCount, 0, "out-of-range padded-ring mob must be rejected before LOS raycasts");
    assert.equal(mockState.activeIntervals.size, 1, "1-tick tickSync loop must stay asleep");
  });

  it("playerController keeps 2-tick poll asleep with 0 players, wakes on playerSpawn, and sleeps cleanly on disconnect soak", async () => {
    const { createPlayerController } = await import(
      "../../packs/heartbar/bp/scripts/runtime/playerController.js"
    );

    let nextId = 1;
    const intervals = new Map();
    const events = {
      playerSpawn: [],
      playerLeave: [],
      entityHealthChanged: [],
      playerGameModeChange: [],
      effectAdd: [],
      entityDie: [],
    };
    const sig = (k) => ({
      subscribe(fn) {
        events[k].push(fn);
        return fn;
      },
    });
    let players = [];
    const systemApi = {
      runInterval(fn, ticks) {
        const id = nextId++;
        intervals.set(id, { fn, ticks });
        return id;
      },
      clearRun(id) {
        intervals.delete(id);
      },
    };
    const worldApi = {
      getAllPlayers: () => players,
      afterEvents: {
        playerSpawn: sig("playerSpawn"),
        playerLeave: sig("playerLeave"),
        entityHealthChanged: sig("entityHealthChanged"),
        playerGameModeChange: sig("playerGameModeChange"),
        effectAdd: sig("effectAdd"),
        entityDie: sig("entityDie"),
      },
    };

    const ctrl = createPlayerController({ systemApi, worldApi });
    ctrl.start();
    assert.equal(ctrl.isPollRunning(), false, "playerController 2-tick poll must stay asleep at 0 players");
    assert.equal(intervals.size, 0);

    for (let cycle = 0; cycle < 5; cycle++) {
      const p = {
        id: `hb_p_${cycle}`,
        name: `Player${cycle}`,
        nameTag: `Player${cycle}`,
        isValid: true,
        isSneaking: false,
        getGameMode: () => "Survival",
        getEffect: () => undefined,
        getComponent: (k) => (k === "minecraft:health" ? { currentValue: 20, effectiveMax: 20 } : undefined),
      };
      players = [p];
      events.playerSpawn[0]({ player: p });
      assert.equal(ctrl.isPollRunning(), true, "playerController must wake on playerSpawn");
      assert.equal(intervals.size, 1);

      players = [];
      events.playerLeave[0]({ playerId: p.id });
      assert.equal(ctrl.isPollRunning(), false, "playerController must sleep when last player leaves");
      assert.equal(ctrl.playerState.size, 0, "playerState must be empty when 0 players remain");
      assert.equal(intervals.size, 0);
    }
  });
});
