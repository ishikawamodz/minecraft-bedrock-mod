import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  FOG_USER_ID,
  LEGACY_FOG_USER_ID,
  applyClearerFog,
  createFogManager,
  resolveFogForDimension,
} from "../../packs/gallium/bp/scripts/runtime/fogManager.js";
import {
  XP_SPAWN_MAX,
  XP_SPAWN_MIN,
  clampXpSpawnAmount,
  clusterPlayersZeroMiss,
  distSq,
  planStackPacking,
  planXpCellClumps,
  safeSpawnXp,
  splitAmountIntoStacks,
  splitXpSpawnAmounts,
} from "../../packs/gallium/bp/scripts/core/stackUtil.js";
import { createItemManager } from "../../packs/gallium/bp/scripts/runtime/itemManager.js";
import { createXpClumper } from "../../packs/gallium/bp/scripts/runtime/xpClumper.js";

function createMockMc(players = []) {
  let tick = 100;
  return {
    system: {
      get currentTick() {
        return tick;
      },
      setTick(t) {
        tick = t;
      },
      run: (fn) => { fn(); return 1; },
      runTimeout: () => 1,
      clearRun: () => {},
      clearJob: () => {},
      runJob(gen) {
        let step = gen.next();
        while (!step.done) step = gen.next();
        return 1;
      },
    },
    world: {
      getAllPlayers: () => players,
    },
  };
}

describe("Gallium fog stack manager, lossless item stack-packer, and zero-loss XP clumper", () => {
  it("resolves ishiga:clearer_* fogs and deduplicates both ishiga and legacy ishirv fog entries", () => {
    assert.equal(resolveFogForDimension("minecraft:overworld"), "ishiga:clearer_overworld");
    assert.equal(resolveFogForDimension("minecraft:nether"), "ishiga:clearer_nether");
    assert.equal(resolveFogForDimension("minecraft:the_end"), "ishiga:clearer_end");
    assert.equal(resolveFogForDimension("custom:dim"), null);

    const cmds = [];
    const player = { isValid: true, runCommand: (c) => cmds.push(c) };
    applyClearerFog(player, "minecraft:overworld");
    assert.deepEqual(cmds, [
      `fog @s remove ${FOG_USER_ID}`,
      `fog @s remove ${LEGACY_FOG_USER_ID}`,
      `fog @s push "ishiga:clearer_overworld" ${FOG_USER_ID}`,
    ]);
  });

  it("supports live fogManager.setEnabled(false/true) removing and re-pushing ishiga_clear_fog across online players", () => {
    const cmds = [];
    const spawnHandlers = [];
    const dimHandlers = [];
    const player = {
      isValid: true,
      dimension: { id: "minecraft:overworld" },
      runCommand: (c) => cmds.push(c),
    };
    const mc = createMockMc([player]);
    mc.world.afterEvents = {
      playerSpawn: {
        subscribe: (fn) => spawnHandlers.push(fn),
        unsubscribe: () => {},
      },
      playerDimensionChange: {
        subscribe: (fn) => dimHandlers.push(fn),
        unsubscribe: () => {},
      },
    };

    const fogMgr = createFogManager(mc);
    fogMgr.start();
    assert.equal(fogMgr.isEnabled(), true);
    assert.equal(cmds.at(-1), `fog @s push "ishiga:clearer_overworld" ${FOG_USER_ID}`);

    cmds.length = 0;
    fogMgr.setEnabled(false);
    assert.equal(fogMgr.isEnabled(), false);
    assert.deepEqual(cmds, [
      `fog @s remove ${FOG_USER_ID}`,
      `fog @s remove ${LEGACY_FOG_USER_ID}`,
    ]);

    // While disabled, playerSpawn / playerDimensionChange must not push fog
    cmds.length = 0;
    spawnHandlers[0]({ player });
    dimHandlers[0]({ player, toDimension: { id: "minecraft:nether" } });
    assert.equal(cmds.length, 0);

    // Re-enabling immediately re-pushes current dimension fog
    fogMgr.setEnabled(true);
    assert.equal(fogMgr.isEnabled(), true);
    assert.deepEqual(cmds, [
      `fog @s remove ${FOG_USER_ID}`,
      `fog @s remove ${LEGACY_FOG_USER_ID}`,
      `fog @s push "ishiga:clearer_overworld" ${FOG_USER_ID}`,
    ]);
    fogMgr.stop();
  });

  it("plans strictly entity-reducing lossless stack packing and avoids churn", () => {
    assert.equal(planStackPacking([40, 40], 64), null);
    const plan = planStackPacking([30, 30, 30], 64);
    assert.deepEqual(plan?.outputAmounts, [64, 26]);
    assert.deepEqual(splitAmountIntoStacks(130, 64), [64, 64, 2]);
  });

  it("packs partial drops losslessly outside playerSafeRadius and clears velocity", () => {
    const spawned = [];
    let removed = 0;
    const makeDrop = (id, amount) => {
      let valid = true;
      const stack = {
        typeId: "minecraft:cobblestone",
        amount,
        maxAmount: 64,
        isStackableWith: (o) => o.typeId === "minecraft:cobblestone",
        clone() {
          return { ...this };
        },
      };
      return {
        id,
        get isValid() { return valid; },
        dimension: { id: "minecraft:overworld" },
        location: { x: 20, y: 64, z: 20 },
        getComponent: () => ({ itemStack: stack }),
        remove() { valid = false; removed += 1; },
      };
    };

    const drops = [makeDrop("a", 20), makeDrop("b", 20), makeDrop("c", 20)];
    const dim = {
      id: "minecraft:overworld",
      getEntities: () => drops,
      spawnItem(stack, loc) {
        let cleared = false;
        const e = { isValid: true, stack, loc, clearVelocity() { cleared = true; }, get cleared() { return cleared; } };
        spawned.push(e);
        return e;
      },
    };
    const player = { isValid: true, dimension: dim, location: { x: 0, y: 64, z: 0 } };
    const mc = createMockMc([player]);
    const manager = createItemManager(mc, {
      calmIntervalTicks: 120,
      busyIntervalTicks: 40,
      busyThreshold: 48,
      minItems: 2,
      scanRadius: 48,
      cellSize: 4,
      playerSafeRadius: 4,
      sliceSize: 24,
      maxBucket: 64,
    });

    manager.tryTick([player], 100);
    assert.equal(removed, 3);
    assert.equal(spawned.length, 1);
    assert.equal(spawned[0].stack.amount, 60);
    assert.equal(spawned[0].cleared, true);
  });

  it("clumps XP orbs onto centroid anchor without deleting any orb and respects 8-block safe radius", () => {
    const plan = planXpCellClumps(
      [
        { id: "1", x: 10, y: 64, z: 10 },
        { id: "2", x: 11, y: 64, z: 10 },
        { id: "3", x: 12, y: 64, z: 10 },
      ],
      { nowTick: 100, cooldownTicks: 40 },
    );
    assert.equal(plan?.anchor.id, "2");
    assert.equal(plan?.movers.length, 2);

    const teleports = [];
    const makeOrb = (id, x) => ({
      id,
      isValid: true,
      dimension: { id: "minecraft:overworld" },
      location: { x, y: 64, z: 20 },
      teleport(loc) { teleports.push({ id, loc }); },
    });
    const orbs = [makeOrb("1", 21), makeOrb("2", 22), makeOrb("3", 23)];
    const dim = { id: "minecraft:overworld", getEntities: () => orbs };
    const player = { isValid: true, dimension: dim, location: { x: 0, y: 64, z: 0 } };
    const mc = createMockMc([player]);
    const clumper = createXpClumper(mc, {
      calmIntervalTicks: 80,
      busyIntervalTicks: 30,
      busyThreshold: 32,
      minOrbs: 2,
      scanRadius: 32,
      cellSize: 3,
      playerSafeRadius: 8,
      minClumpDistance: 0.5,
      maxClumpDistance: 4,
      maxMovedPerPass: 24,
      cooldownTicks: 40,
      sliceSize: 24,
      maxBucket: 48,
    });

    clumper.tryTick([player], 100);
    assert.equal(teleports.length, 2);
  });

  it("rolls back exact remaining amount when itemManager spawnItem throws mid-loop and reuses players in tryTick", () => {
    const spawnedAmounts = [];
    let getAllPlayersCalls = 0;
    const makeDrop = (id, amount) => {
      let valid = true;
      const stack = {
        typeId: "minecraft:cobblestone",
        amount,
        maxAmount: 64,
        isStackableWith: (o) => o.typeId === "minecraft:cobblestone",
        clone() {
          return { ...this };
        },
      };
      return {
        id,
        get isValid() { return valid; },
        dimension: { id: "minecraft:overworld" },
        location: { x: 20, y: 64, z: 20 },
        getComponent: () => ({ itemStack: stack }),
        remove() { valid = false; },
      };
    };

    // 3 drops totaling 100 -> plans [64, 36]. Throw on the 2nd spawnItem, then succeed on rollback.
    const drops = [makeDrop("a", 40), makeDrop("b", 40), makeDrop("c", 20)];
    let spawnCall = 0;
    const dim = {
      id: "minecraft:overworld",
      getEntities: () => drops,
      spawnItem(stack) {
        spawnCall += 1;
        if (spawnCall === 2) {
          throw new Error("Simulated mid-spawn failure");
        }
        spawnedAmounts.push(stack.amount);
        return { isValid: true, clearVelocity() {} };
      },
    };
    const player = { isValid: true, dimension: dim, location: { x: 0, y: 64, z: 0 } };
    const mc = createMockMc([player]);
    mc.world.getAllPlayers = () => {
      getAllPlayersCalls += 1;
      return [player];
    };

    const manager = createItemManager(mc, {
      calmIntervalTicks: 120,
      busyIntervalTicks: 40,
      busyThreshold: 48,
      minItems: 2,
      scanRadius: 48,
      cellSize: 4,
      playerSafeRadius: 4,
      sliceSize: 24,
      maxBucket: 64,
    });

    manager.tryTick([player], 100);
    assert.equal(getAllPlayersCalls, 0, "tryTick must reuse passed players without calling world.getAllPlayers()");
    assert.deepEqual(spawnedAmounts, [64, 36], "rollback must restore exact remaining 36 items");
  });

  it("clears xpClumper cooldown map on resetIdle() and reuses players in tryTick", () => {
    let getAllPlayersCalls = 0;
    const teleports = [];
    const makeOrb = (id, x) => ({
      id,
      isValid: true,
      dimension: { id: "minecraft:overworld" },
      location: { x, y: 64, z: 20 },
      teleport(loc) { teleports.push({ id, loc }); },
    });
    const orbs = [makeOrb("1", 21), makeOrb("2", 22), makeOrb("3", 23)];
    const dim = { id: "minecraft:overworld", getEntities: () => orbs };
    const player = { isValid: true, dimension: dim, location: { x: 0, y: 64, z: 0 } };
    const mc = createMockMc([player]);
    mc.world.getAllPlayers = () => {
      getAllPlayersCalls += 1;
      return [player];
    };

    const clumper = createXpClumper(mc, {
      calmIntervalTicks: 10,
      busyIntervalTicks: 10,
      busyThreshold: 32,
      minOrbs: 2,
      scanRadius: 32,
      cellSize: 3,
      playerSafeRadius: 8,
      minClumpDistance: 0.5,
      maxClumpDistance: 4,
      maxMovedPerPass: 24,
      cooldownTicks: 100,
      sliceSize: 24,
      maxBucket: 48,
    });

    clumper.tryTick([player], 100);
    assert.equal(getAllPlayersCalls, 0, "tryTick must reuse passed players without calling world.getAllPlayers()");
    assert.equal(teleports.length, 2);

    // Within cooldownTicks (115 - 100 = 15 < 100): should NOT clump again
    mc.system.setTick(115);
    clumper.tryTick([player], 115);
    assert.equal(teleports.length, 2);

    // After resetIdle(), cooldown map is cleared so next due tick clumps immediately
    clumper.resetIdle();
    mc.system.setTick(130);
    clumper.tryTick([player], 130);
    assert.equal(teleports.length, 4);
  });

  it("proves exact set equality vs naive per-player scans across 500 randomized 8-player + 100-entity layouts and collapses stacked players to 1 query", () => {
    let seed = 0x51a7c0de;
    const rng = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 0x100000000;
    };

    const dims = ["minecraft:overworld", "minecraft:nether"];
    for (const { R, D_merge } of [
      { R: 48, D_merge: 24 },
      { R: 32, D_merge: 16 },
    ]) {
      const rSq = R * R;
      for (let trial = 0; trial < 500; trial++) {
        const players = [];
        for (let i = 0; i < 8; i++) {
          players.push({
            dimId: dims[i < 6 ? 0 : 1],
            x: (rng() - 0.5) * 120,
            y: 40 + rng() * 60,
            z: (rng() - 0.5) * 120,
          });
        }
        const entities = [];
        for (let j = 0; j < 100; j++) {
          entities.push({
            id: `e_${j}`,
            dimId: dims[j < 75 ? 0 : 1],
            x: (rng() - 0.5) * 160,
            y: 30 + rng() * 80,
            z: (rng() - 0.5) * 160,
          });
        }

        // Naive per-player scan set
        const naiveSet = new Set();
        for (const p of players) {
          for (const e of entities) {
            if (e.dimId === p.dimId && distSq(e, p) <= rSq) {
              naiveSet.add(e.id);
            }
          }
        }

        // Clustered zero-miss scan set
        const clusters = clusterPlayersZeroMiss(players, D_merge);
        const clusteredSet = new Set();
        for (const c of clusters) {
          const queryR = R + Math.ceil(c.maxOffset);
          const queryRSq = queryR * queryR;
          for (const e of entities) {
            if (e.dimId !== c.anchor.dimId) continue;
            if (distSq(e, c.anchor) > queryRSq) continue;
            if (c.members.some((m) => distSq(e, m) <= rSq)) {
              clusteredSet.add(e.id);
            }
          }
        }

        assert.deepEqual([...clusteredSet].sort(), [...naiveSet].sort(), `Mismatch on R=${R} trial=${trial}`);
      }
    }

    // 8 players within D_merge collapse to exactly 1 getEntities call in itemManager & xpClumper
    let itemQueries = 0;
    let xpQueries = 0;
    const itemDim = {
      id: "minecraft:overworld",
      getEntities() {
        itemQueries += 1;
        return [];
      },
    };
    const xpDim = {
      id: "minecraft:overworld",
      getEntities() {
        xpQueries += 1;
        return [];
      },
    };
    const itemPlayers = Array.from({ length: 8 }, (_, i) => ({
      isValid: true,
      dimension: itemDim,
      location: { x: i * 2, y: 64, z: 0 },
    }));
    const xpPlayers = Array.from({ length: 8 }, (_, i) => ({
      isValid: true,
      dimension: xpDim,
      location: { x: i * 2, y: 64, z: 0 },
    }));
    const mc = createMockMc([]);
    const itemMgr = createItemManager(mc, {
      calmIntervalTicks: 120,
      busyIntervalTicks: 40,
      busyThreshold: 48,
      minItems: 2,
      scanRadius: 48,
      cellSize: 4,
      playerSafeRadius: 4,
      sliceSize: 24,
      maxBucket: 64,
    });
    const xpMgr = createXpClumper(mc, {
      calmIntervalTicks: 80,
      busyIntervalTicks: 30,
      busyThreshold: 32,
      minOrbs: 2,
      scanRadius: 32,
      cellSize: 3,
      playerSafeRadius: 8,
      minClumpDistance: 0.5,
      maxClumpDistance: 4,
      maxMovedPerPass: 24,
      cooldownTicks: 40,
      sliceSize: 24,
      maxBucket: 48,
    });

    itemMgr.tryTick(itemPlayers, 100);
    xpMgr.tryTick(xpPlayers, 100);
    assert.equal(itemQueries, 1, "8 stacked players within 24b must collapse to 1 item getEntities query");
    assert.equal(xpQueries, 1, "8 stacked players within 16b must collapse to 1 XP getEntities query");
  });

  it("clamps and splits dimension.spawnXp calls strictly into Bedrock 26.70 [1, 12000] bounds", () => {
    assert.equal(XP_SPAWN_MIN, 1);
    assert.equal(XP_SPAWN_MAX, 12000);
    assert.equal(clampXpSpawnAmount(0), 0);
    assert.equal(clampXpSpawnAmount(-10), 0);
    assert.equal(clampXpSpawnAmount(Number.NaN), 0);
    assert.equal(clampXpSpawnAmount(0.4), 1);
    assert.equal(clampXpSpawnAmount(500.9), 500);
    assert.equal(clampXpSpawnAmount(25000), 12000);

    assert.deepEqual(splitXpSpawnAmounts(0), []);
    assert.deepEqual(splitXpSpawnAmounts(-5), []);
    assert.deepEqual(splitXpSpawnAmounts(12000), [12000]);
    assert.deepEqual(splitXpSpawnAmounts(25000), [12000, 12000, 1000]);

    const calls = [];
    const dim = {
      spawnXp(loc, amount) {
        assert.equal(typeof loc, "object", "first arg to dimension.spawnXp must be location Vector3");
        assert.equal(typeof amount, "number", "second arg to dimension.spawnXp must be amount number");
        assert.ok(amount >= 1 && amount <= 12000, `spawnXp out of range: ${amount}`);
        calls.push({ loc, amount });
      },
    };
    const spawnLoc = { x: 10, y: 64, z: 10 };
    const spawned = safeSpawnXp(dim, 25000, spawnLoc);
    assert.equal(spawned, 25000);
    assert.deepEqual(calls.map((c) => c.amount), [12000, 12000, 1000]);
    assert.deepEqual(calls[0].loc, spawnLoc);

    // Guards invalid coords and throwing spawnXp cleanly
    assert.equal(safeSpawnXp(dim, 100, { x: Number.NaN, y: 64, z: 0 }), 0);
    const throwingDim = {
      spawnXp() {
        throw new Error("LocationInUnloadedChunkError");
      },
    };
    assert.equal(safeSpawnXp(throwingDim, 100, { x: 0, y: 64, z: 0 }), 0);
  });
});

