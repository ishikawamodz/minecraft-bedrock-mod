import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  FOG_USER_ID,
  LEGACY_FOG_USER_ID,
  applyClearerFog,
  resolveFogForDimension,
} from "../../packs/gallium/bp/scripts/runtime/fogManager.js";
import {
  planStackPacking,
  planXpCellClumps,
  splitAmountIntoStacks,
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
});
