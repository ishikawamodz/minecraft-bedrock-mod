import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
  ACTIVE_LIGHTS_PROPERTY,
  CLEANUP_OUTCOME,
  ICICLE_BLOCK_ID,
  ICICLE_MAX_MELT_RADIUS,
  ICICLE_MELT_LIGHT_THRESHOLD,
  ICICLE_SAFE_LIGHT_LEVEL,
  LIGHT_LEVELS,
  LIGHT_YIELD_TICKS,
  LightRegistry,
  MAX_PERSISTED_COORDS,
  PERSIST_INTERVAL_TICKS,
  POLL_INTERVAL_TICKS,
  POWDER_SNOW_BLOCK_ID,
  PendingCleanupQueue,
  SELF_HEAL_INTERVAL_TICKS,
  attemptLightBlockCleanup,
  buildOffhandReplaceItemCommand,
  buildPersistedLightCoords,
  clampYToRange,
  classifyGetBlockError,
  computeIcicleMeltVolumeBounds,
  deserializeLightCoords,
  getDimensionFallbackYBounds,
  getItemLightLevel,
  hasProtectedMetadata,
  isCoordWithinHeightRange,
  isLightBlockTypeId,
  isReplaceableForLightBlock,
  isSpectatorMode,
  isValidEquippableItemId,
  isValidOffhandSwapAmount,
  lightBlockIdForLevel,
  offsetLocationByBlockFace,
  resolveHeldLightLevel,
  resolveIcicleSafeLightLevel,
  resolveInclusiveBlockYBounds,
  serializeLightCoords,
  serializePersistedLightCoords,
  shouldRetainPendingCleanup,
} from "../../packs/torch-offhand/bp/scripts/core/torchLightLogic.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const TORCH_BP_DIR = path.resolve(__dirname, "../../packs/torch-offhand/bp");

describe("torch-offhand torchLightLogic (v1.3.0 sneak+hit/break offhand auto-equip + Deep Freeze dynamic lighting)", () => {
  it("exports locked constants, manifest v1.3.0 / [1, 26, 70], and all 40 verified Bedrock 26.70 Deep Freeze light items", () => {
    assert.equal(POLL_INTERVAL_TICKS, 2);
    assert.equal(SELF_HEAL_INTERVAL_TICKS, 40);
    assert.equal(PERSIST_INTERVAL_TICKS, 20);
    assert.equal(MAX_PERSISTED_COORDS, 256);
    assert.equal(ACTIVE_LIGHTS_PROPERTY, "ishito:active_lights");

    assert.equal(Object.keys(LIGHT_LEVELS).length, 40);

    // Fixed & Deep Freeze 26.70 IDs present
    assert.equal(getItemLightLevel("minecraft:pearlescent_froglight"), 15);
    assert.equal(getItemLightLevel("minecraft:lit_pumpkin"), 15);
    assert.equal(getItemLightLevel("minecraft:ice_crystal"), 4);

    // Dead IDs absent
    assert.equal(getItemLightLevel("minecraft:pear_froglight"), 0);
    assert.equal(getItemLightLevel("minecraft:jack_o_lantern"), 0);

    // All 8 Bedrock 26.70 Copper Lanterns present at level 15
    for (const id of [
      "minecraft:copper_lantern",
      "minecraft:exposed_copper_lantern",
      "minecraft:weathered_copper_lantern",
      "minecraft:oxidized_copper_lantern",
      "minecraft:waxed_copper_lantern",
      "minecraft:waxed_exposed_copper_lantern",
      "minecraft:waxed_weathered_copper_lantern",
      "minecraft:waxed_oxidized_copper_lantern",
    ]) {
      assert.equal(getItemLightLevel(id), 15, `${id} must be level 15`);
    }

    // Prototype keys never leak
    assert.equal(getItemLightLevel("toString"), 0);
    assert.equal(getItemLightLevel(undefined), 0);

    // Verify v1.3.0 manifest contract
    const manifest = JSON.parse(
      fs.readFileSync(path.join(TORCH_BP_DIR, "manifest.json"), "utf8"),
    );
    assert.deepEqual(manifest.header.version, [1, 3, 0]);
    assert.deepEqual(manifest.header.min_engine_version, [1, 26, 70]);
    assert.deepEqual(manifest.modules[0].version, [1, 3, 0]);
    assert.equal(manifest.dependencies[0].module_name, "@minecraft/server");
    assert.equal(manifest.dependencies[0].version, "2.12.0");
  });

  it("validates equippable light IDs, protected metadata, stack amounts, and replaceitem commands strictly", () => {
    assert.equal(isValidEquippableItemId("minecraft:torch"), true);
    assert.equal(isValidEquippableItemId("minecraft:ice_crystal"), true);
    assert.equal(isValidEquippableItemId("minecraft:copper_lantern"), true);
    assert.equal(isValidEquippableItemId("minecraft:diamond_pickaxe"), false);
    assert.equal(isValidEquippableItemId("minecraft:torch 1; say hi"), false);
    assert.equal(isValidEquippableItemId("custom:torch"), false);
    assert.equal(isValidEquippableItemId(null), false);

    // Plain stack has no protected metadata
    const plainStack = {
      typeId: "minecraft:torch",
      amount: 16,
      maxAmount: 64,
      nameTag: undefined,
      keepOnDeath: false,
      lockMode: "none",
      getLore: () => [],
      getDynamicPropertyIds: () => [],
      getCanPlaceOn: () => [],
      getCanDestroy: () => [],
      getComponent: () => undefined,
    };
    assert.equal(hasProtectedMetadata(plainStack), false);
    assert.equal(isValidOffhandSwapAmount(plainStack), true);

    // Each protected metadata signal blocks swap
    assert.equal(hasProtectedMetadata({ ...plainStack, nameTag: "Lucky Torch" }), true);
    assert.equal(hasProtectedMetadata({ ...plainStack, keepOnDeath: true }), true);
    assert.equal(hasProtectedMetadata({ ...plainStack, lockMode: "slot" }), true);
    assert.equal(hasProtectedMetadata({ ...plainStack, lockMode: "inventory" }), true);
    assert.equal(hasProtectedMetadata({ ...plainStack, getLore: () => ["Quest item"] }), true);
    assert.equal(hasProtectedMetadata({ ...plainStack, getDynamicPropertyIds: () => ["custom:id"] }), true);
    assert.equal(hasProtectedMetadata({ ...plainStack, getCanPlaceOn: () => ["minecraft:stone"] }), true);
    assert.equal(hasProtectedMetadata({ ...plainStack, getCanDestroy: () => ["minecraft:stone"] }), true);
    assert.equal(
      hasProtectedMetadata({
        ...plainStack,
        getComponent: (id) =>
          id === "minecraft:enchantable" ? { getEnchantments: () => [{ type: "unbreaking", level: 1 }] } : undefined,
      }),
      true,
    );
    // Throwing metadata readers fail closed
    assert.equal(
      hasProtectedMetadata({
        ...plainStack,
        getLore: () => {
          throw new Error("boom");
        },
      }),
      true,
    );
    assert.equal(hasProtectedMetadata(null), true);

    // Non-enchantable throwing getComponent is treated as no enchantments
    assert.equal(
      hasProtectedMetadata({
        ...plainStack,
        getComponent: () => {
          throw new Error("not enchantable");
        },
      }),
      false,
    );

    // Amount validation & maxAmount cap
    assert.equal(isValidOffhandSwapAmount({ amount: 1, maxAmount: 1 }), true);
    assert.equal(isValidOffhandSwapAmount({ amount: 2, maxAmount: 1 }), false);
    assert.equal(isValidOffhandSwapAmount({ amount: 0, maxAmount: 64 }), false);
    assert.equal(isValidOffhandSwapAmount({ amount: 65, maxAmount: 64 }), false);
    assert.equal(isValidOffhandSwapAmount({ amount: 1.5, maxAmount: 64 }), false);

    // Command builder
    assert.equal(
      buildOffhandReplaceItemCommand("minecraft:ice_crystal", 12),
      "replaceitem entity @s slot.weapon.offhand 0 keep minecraft:ice_crystal 12",
    );
    assert.equal(buildOffhandReplaceItemCommand("minecraft:stone", 1), null);
    assert.equal(buildOffhandReplaceItemCommand("minecraft:torch", 0), null);
    assert.equal(buildOffhandReplaceItemCommand("minecraft:torch", 65), null);
  });

  it("maps light levels to flattened light_block IDs and recognizes light_block_0..15 + legacy light_block", () => {
    assert.equal(lightBlockIdForLevel(1), "minecraft:light_block_1");
    assert.equal(lightBlockIdForLevel(14), "minecraft:light_block_14");
    assert.equal(lightBlockIdForLevel(15), "minecraft:light_block_15");
    assert.equal(lightBlockIdForLevel(0), "minecraft:light_block_1");
    assert.equal(lightBlockIdForLevel(99), "minecraft:light_block_15");

    assert.equal(isLightBlockTypeId("minecraft:light_block"), true);
    for (let lvl = 0; lvl <= 15; lvl++) {
      assert.equal(isLightBlockTypeId(`minecraft:light_block_${lvl}`), true);
    }
    for (const nonLight of [
      "minecraft:light_block_16",
      "minecraft:light_block_-1",
      "minecraft:air",
      "minecraft:water",
      "minecraft:torch",
      "",
      null,
    ]) {
      assert.equal(isLightBlockTypeId(nonLight), false);
    }
  });

  it("resolves held light level (brighter hand wins; Spectator and dead return 0) and clamps Y", () => {
    assert.equal(isSpectatorMode("Spectator"), true);
    assert.equal(isSpectatorMode("spectator"), true);
    assert.equal(isSpectatorMode("Survival"), false);

    assert.equal(
      resolveHeldLightLevel({
        mainhandTypeId: "minecraft:redstone_torch",
        offhandTypeId: "minecraft:torch",
        isSpectator: false,
        isAlive: true,
      }),
      14,
    );
    assert.equal(
      resolveHeldLightLevel({
        mainhandTypeId: "minecraft:lantern",
        offhandTypeId: "minecraft:soul_torch",
        isSpectator: false,
        isAlive: true,
      }),
      15,
    );
    assert.equal(
      resolveHeldLightLevel({
        mainhandTypeId: "minecraft:lantern",
        offhandTypeId: undefined,
        isSpectator: true,
        isAlive: true,
      }),
      0,
    );
    assert.equal(
      resolveHeldLightLevel({
        mainhandTypeId: "minecraft:lantern",
        offhandTypeId: undefined,
        isSpectator: false,
        isAlive: false,
      }),
      0,
    );

    assert.equal(clampYToRange(-100.2, -64, 319), -64);
    assert.equal(clampYToRange(400.9, -64, 319), 319);
    assert.equal(clampYToRange(64.8, -64, 319), 64);
  });

  it("tracks single-player move, same-cell level change, and removal cleanly in LightRegistry", () => {
    const reg = new LightRegistry();
    const posA = { dimId: "minecraft:overworld", x: 10, y: 64, z: -5 };
    const posB = { dimId: "minecraft:overworld", x: 11, y: 64, z: -5 };

    assert.equal(reg.hasHolder("p1"), false);
    assert.equal(reg.getHolder("p1"), null);

    assert.deepEqual(reg.setHolderLight("p1", posA, 14), {
      oldOp: null,
      newOp: { action: "place", coord: posA, level: 14 },
    });
    assert.equal(reg.hasHolder("p1"), true);

    assert.deepEqual(reg.setHolderLight("p1", posA, 14), { oldOp: null, newOp: null });

    assert.deepEqual(reg.setHolderLight("p1", posA, 15), {
      oldOp: null,
      newOp: { action: "place", coord: posA, level: 15 },
    });

    assert.deepEqual(reg.setHolderLight("p1", posB, 15), {
      oldOp: { action: "clear", coord: posA },
      newOp: { action: "place", coord: posB, level: 15 },
    });

    assert.deepEqual(reg.removeHolder("p1"), { action: "clear", coord: posB });
    assert.equal(reg.hasHolder("p1"), false);
    assert.equal(reg.removeHolder("p1"), null);
    assert.deepEqual(reg.getAllActiveCoords(), []);
  });

  it("handles multiplayer overlap in LightRegistry without brightness downgrades or premature clears", () => {
    const reg = new LightRegistry();
    const shared = { dimId: "minecraft:overworld", x: 0, y: 70, z: 0 };
    const other = { dimId: "minecraft:overworld", x: 1, y: 70, z: 0 };

    assert.deepEqual(reg.setHolderLight("p1", shared, 14), {
      oldOp: null,
      newOp: { action: "place", coord: shared, level: 14 },
    });
    assert.deepEqual(reg.setHolderLight("p2", shared, 10), {
      oldOp: null,
      newOp: null,
    });
    assert.equal(reg.getAllActiveCoords().length, 1);

    assert.deepEqual(reg.setHolderLight("p3", shared, 15), {
      oldOp: null,
      newOp: { action: "place", coord: shared, level: 15 },
    });

    assert.deepEqual(reg.removeHolder("p3"), {
      action: "update",
      coord: shared,
      level: 14,
    });

    assert.deepEqual(reg.setHolderLight("p1", other, 14), {
      oldOp: { action: "update", coord: shared, level: 10 },
      newOp: { action: "place", coord: other, level: 14 },
    });

    assert.deepEqual(reg.removeHolder("p2"), { action: "clear", coord: shared });
    assert.deepEqual(reg.getAllActiveCoords(), [other]);
  });

  it("classifies Bedrock 2.0.0 getBlock/setType outcomes strictly (unloaded retained, out-of-bounds evicted, non-light dropped)", () => {
    const unloadedErr = Object.assign(new Error("chunk unloaded"), { name: "LocationInUnloadedChunkError" });
    const oobErr = Object.assign(new Error("out of bounds"), { name: "LocationOutOfWorldBoundariesError" });

    assert.equal(classifyGetBlockError(unloadedErr), CLEANUP_OUTCOME.RETRY_UNLOADED);
    assert.equal(classifyGetBlockError(oobErr), CLEANUP_OUTCOME.OUT_OF_BOUNDS);
    assert.equal(shouldRetainPendingCleanup(CLEANUP_OUTCOME.RETRY_UNLOADED), true);
    assert.equal(shouldRetainPendingCleanup(CLEANUP_OUTCOME.OUT_OF_BOUNDS), false);
    assert.equal(shouldRetainPendingCleanup(CLEANUP_OUTCOME.CLEARED), false);
    assert.equal(shouldRetainPendingCleanup(CLEANUP_OUTCOME.NOT_LIGHT), false);

    assert.equal(isCoordWithinHeightRange(64, { min: -64, max: 320 }), true);
    assert.equal(isCoordWithinHeightRange(-64, { min: -64, max: 320 }), true);
    assert.equal(isCoordWithinHeightRange(319, { min: -64, max: 320 }), true);
    assert.equal(isCoordWithinHeightRange(320, { min: -64, max: 320 }), false);
    assert.equal(isCoordWithinHeightRange(-65, { min: -64, max: 320 }), false);
    assert.equal(isCoordWithinHeightRange(321, { min: -64, max: 320 }), false);
    assert.equal(isCoordWithinHeightRange(127, { min: 0, max: 128 }), true);
    assert.equal(isCoordWithinHeightRange(128, { min: 0, max: 128 }), false);

    assert.deepEqual(resolveInclusiveBlockYBounds({ min: -64, max: 320 }), { min: -64, max: 319 });
    assert.deepEqual(resolveInclusiveBlockYBounds({ min: 0, max: 128 }), { min: 0, max: 127 });
    assert.deepEqual(resolveInclusiveBlockYBounds({ min: 0, max: 256 }), { min: 0, max: 255 });
    assert.deepEqual(resolveInclusiveBlockYBounds(null), { min: -64, max: 319 });

    const coord = { dimId: "minecraft:overworld", x: 10, y: 64, z: 20 };

    // 1. undefined block -> unloaded -> retain
    assert.equal(
      attemptLightBlockCleanup(coord, {
        getDimension: () => ({ heightRange: { min: -64, max: 320 }, getBlock: () => undefined }),
      }),
      CLEANUP_OUTCOME.RETRY_UNLOADED,
    );

    // 2. LocationInUnloadedChunkError -> unloaded -> retain
    assert.equal(
      attemptLightBlockCleanup(coord, {
        getDimension: () => ({
          heightRange: { min: -64, max: 320 },
          getBlock: () => {
            throw unloadedErr;
          },
        }),
      }),
      CLEANUP_OUTCOME.RETRY_UNLOADED,
    );

    // 3. LocationOutOfWorldBoundariesError -> out_of_bounds -> evict immediately
    assert.equal(
      attemptLightBlockCleanup(coord, {
        getDimension: () => ({
          heightRange: { min: -64, max: 320 },
          getBlock: () => {
            throw oobErr;
          },
        }),
      }),
      CLEANUP_OUTCOME.OUT_OF_BOUNDS,
    );

    // 4. Invalid dimension or Y outside height bounds -> out_of_bounds -> evict immediately
    assert.equal(
      attemptLightBlockCleanup(coord, {
        getDimension: () => {
          throw new Error("unknown dim");
        },
      }),
      CLEANUP_OUTCOME.OUT_OF_BOUNDS,
    );
    assert.equal(
      attemptLightBlockCleanup({ dimId: "minecraft:overworld", x: 0, y: -100, z: 0 }, {
        getDimension: () => ({ heightRange: { min: -64, max: 320 }, getBlock: () => undefined }),
      }),
      CLEANUP_OUTCOME.OUT_OF_BOUNDS,
    );

    // 5. Loaded light block -> setType("minecraft:air") succeeds -> CLEARED
    let writtenType = null;
    assert.equal(
      attemptLightBlockCleanup(coord, {
        getDimension: () => ({
          heightRange: { min: -64, max: 320 },
          getBlock: () => ({
            isValid: true,
            typeId: "minecraft:light_block_14",
            setType(t) {
              writtenType = t;
            },
          }),
        }),
      }),
      CLEANUP_OUTCOME.CLEARED,
    );
    assert.equal(writtenType, "minecraft:air");

    // 6. Loaded light block where setType throws unloaded -> RETRY_UNLOADED (must NOT drop!)
    assert.equal(
      attemptLightBlockCleanup(coord, {
        getDimension: () => ({
          heightRange: { min: -64, max: 320 },
          getBlock: () => ({
            isValid: true,
            typeId: "minecraft:light_block",
            setType() {
              throw unloadedErr;
            },
          }),
        }),
      }),
      CLEANUP_OUTCOME.RETRY_UNLOADED,
    );

    // 7. Loaded non-light block (e.g. stone or air) -> NOT_LIGHT (drop cleanly without calling setType)
    let setCalled = false;
    assert.equal(
      attemptLightBlockCleanup(coord, {
        getDimension: () => ({
          heightRange: { min: -64, max: 320 },
          getBlock: () => ({
            isValid: true,
            typeId: "minecraft:stone",
            setType() {
              setCalled = true;
            },
          }),
        }),
      }),
      CLEANUP_OUTCOME.NOT_LIGHT,
    );
    assert.equal(setCalled, false);
  });

  it("retains unloaded coords across restarts, evicts OOB, and protects active LightRegistry coords during retryAll", () => {
    const reg = new LightRegistry();
    const queue = new PendingCleanupQueue();

    const cUnloaded = { dimId: "minecraft:overworld", x: 1000, y: 70, z: 1000 };
    const cOob = { dimId: "minecraft:overworld", x: 0, y: -999, z: 0 };
    const cLoadedLight = { dimId: "minecraft:overworld", x: 5, y: 64, z: 5 };
    const cActive = { dimId: "minecraft:overworld", x: 8, y: 64, z: 8 };

    // Simulate worldLoad seeding from persisted ishito:active_lights
    const persistedRaw = serializePersistedLightCoords([], [cUnloaded, cOob, cLoadedLight, cActive]);
    queue.seed(deserializeLightCoords(persistedRaw));
    assert.equal(queue.size, 4);

    // Active player re-acquires cActive
    reg.setHolderLight("p1", cActive, 15);
    assert.equal(queue.delete(cActive), true);
    assert.equal(queue.has(cActive), false);

    // Even if an active coord is still present in queue, retryAll MUST skip it without clearing
    queue.add(cActive);
    const probed = [];
    const pass1 = queue.retryAll(reg, (coord) => {
      probed.push(`${coord.x},${coord.y},${coord.z}`);
      if (coord.x === 1000) return CLEANUP_OUTCOME.RETRY_UNLOADED;
      if (coord.y === -999) return CLEANUP_OUTCOME.OUT_OF_BOUNDS;
      return CLEANUP_OUTCOME.CLEARED;
    });

    assert.equal(probed.includes("8,64,8"), false, "active LightRegistry coord must NEVER be cleared");
    assert.equal(pass1.skippedActive, 1);
    assert.equal(pass1.cleared, 1);
    assert.equal(pass1.dropped, 1);
    assert.equal(pass1.retained, 1);
    assert.equal(queue.size, 1);
    assert.equal(queue.has(cUnloaded), true, "unloaded coord must remain in pendingCleanups");

    // Re-serialize after restart sweep -> still persists both active cActive AND unloaded cUnloaded
    const afterSweep = deserializeLightCoords(
      serializePersistedLightCoords(reg.getAllActiveCoords(), queue.values()),
    );
    assert.deepEqual(afterSweep, [cActive, cUnloaded]);

    // Later, chunk loads -> retryAll clears cUnloaded and empties queue
    const pass2 = queue.retryAll(reg, () => CLEANUP_OUTCOME.CLEARED);
    assert.equal(pass2.cleared, 1);
    assert.equal(queue.size, 0);

    // Empty queue retryAll is strictly a no-op
    let called = false;
    const noop = queue.retryAll(reg, () => {
      called = true;
      return CLEANUP_OUTCOME.CLEARED;
    });
    assert.equal(called, false);
    assert.deepEqual(noop, {
      attempted: 0,
      cleared: 0,
      dropped: 0,
      retained: 0,
      skippedActive: 0,
      changed: false,
    });
  });

  it("enforces 256-coord active-first persistence priority and retains the most recent pendingCleanups", () => {
    const active = Array.from({ length: 10 }, (_, i) => ({
      dimId: "minecraft:overworld",
      x: i,
      y: 64,
      z: 0,
    }));
    const pending = Array.from({ length: 300 }, (_, i) => ({
      dimId: "minecraft:nether",
      x: i,
      y: 50,
      z: 0,
    }));

    const combined = buildPersistedLightCoords(active, pending);
    assert.equal(combined.length, MAX_PERSISTED_COORDS);

    // All 10 active coordinates appear first
    assert.deepEqual(combined.slice(0, 10), active);
    // Remaining 246 slots hold the MOST RECENT pending coordinates (indices 54..299)
    assert.deepEqual(combined[10], pending[54]);
    assert.deepEqual(combined[MAX_PERSISTED_COORDS - 1], pending[299]);

    // PendingCleanupQueue bounds in-memory entries to maxEntries, keeping most recent
    const bounded = new PendingCleanupQueue(3);
    const p0 = { dimId: "minecraft:overworld", x: 0, y: 64, z: 0 };
    const p1 = { dimId: "minecraft:overworld", x: 1, y: 64, z: 0 };
    const p2 = { dimId: "minecraft:overworld", x: 2, y: 64, z: 0 };
    const p3 = { dimId: "minecraft:overworld", x: 3, y: 64, z: 0 };
    bounded.add(p0);
    bounded.add(p1);
    bounded.add(p2);
    // Refresh p0 to most recent, then add p3 -> evicts oldest (p1), retains [p2, p0, p3]
    bounded.add(p0);
    bounded.add(p3);
    assert.equal(bounded.size, 3);
    assert.deepEqual(bounded.values(), [p2, p0, p3]);

    // Round-trip safety on malformed inputs
    const a = { dimId: "minecraft:overworld", x: 1, y: 64, z: 2 };
    const b = { dimId: "minecraft:nether", x: -3, y: 40, z: 8 };
    assert.deepEqual(deserializeLightCoords(serializeLightCoords([a, a, b, { bad: true }])), [a, b]);
    assert.deepEqual(deserializeLightCoords("not-json"), []);
    assert.deepEqual(deserializeLightCoords("{}"), []);
    assert.deepEqual(deserializeLightCoords(undefined), []);
  });

  it("enforces powder_snow/isWaterlogged/liquid guards, waterlogged cleanup restoration, icicle cap, blockFace offsets, invisibility suppression, fail-closed metadata, and dimension fallbacks", () => {
    assert.equal(LIGHT_YIELD_TICKS, 4);
    assert.equal(ICICLE_BLOCK_ID, "minecraft:icicle");
    assert.equal(POWDER_SNOW_BLOCK_ID, "minecraft:powder_snow");
    assert.equal(ICICLE_MELT_LIGHT_THRESHOLD, 5);
    assert.equal(ICICLE_SAFE_LIGHT_LEVEL, 4);
    assert.equal(ICICLE_MAX_MELT_RADIUS, 10);

    // Full melt-radius BlockVolume bounds computation
    assert.equal(computeIcicleMeltVolumeBounds({ x: 0, y: 65, z: 0 }, 4, -64, 319), null);
    assert.deepEqual(computeIcicleMeltVolumeBounds({ x: 0, y: 65, z: 0 }, 15, -64, 319), {
      radius: 10,
      from: { x: -10, y: 55, z: -10 },
      to: { x: 10, y: 75, z: 10 },
    });
    assert.deepEqual(computeIcicleMeltVolumeBounds({ x: 0, y: 315, z: 0 }, 14, -64, 319), {
      radius: 9,
      from: { x: -9, y: 306, z: -9 },
      to: { x: 9, y: 319, z: 9 },
    });
    assert.deepEqual(computeIcicleMeltVolumeBounds({ x: 0, y: 2, z: 0 }, 5, 0, 127), {
      radius: 1,
      from: { x: -1, y: 1, z: -1 },
      to: { x: 1, y: 3, z: 1 },
    });

    // Replaceable block guards
    assert.equal(isReplaceableForLightBlock({ isValid: true, isAir: true, typeId: "minecraft:air" }), true);
    assert.equal(
      isReplaceableForLightBlock({ isValid: true, isAir: false, typeId: "minecraft:light_block_14", isWaterlogged: false }),
      true,
    );
    assert.equal(
      isReplaceableForLightBlock({ isValid: true, isAir: false, typeId: "minecraft:powder_snow" }),
      false,
    );
    assert.equal(
      isReplaceableForLightBlock({ isValid: true, isAir: false, typeId: "minecraft:light_block_14", isWaterlogged: true }),
      false,
    );
    assert.equal(
      isReplaceableForLightBlock({ isValid: true, isAir: false, typeId: "minecraft:water", isLiquid: true }),
      false,
    );
    assert.equal(isReplaceableForLightBlock({ isValid: false, isAir: true }), false);

    // Waterlogged light block cleanup restores minecraft:water instead of minecraft:air
    let restoredType = null;
    assert.equal(
      attemptLightBlockCleanup(
        { dimId: "minecraft:overworld", x: 1, y: 64, z: 1 },
        {
          getDimension: () => ({
            heightRange: { min: -64, max: 320 },
            getBlock: () => ({
              isValid: true,
              typeId: "minecraft:light_block_14",
              isWaterlogged: true,
              setType(t) {
                restoredType = t;
              },
            }),
          }),
        },
      ),
      CLEANUP_OUTCOME.CLEARED,
    );
    assert.equal(restoredType, "minecraft:water");

    // BlockFace offsets
    const origin = { x: 10, y: 64, z: -5 };
    assert.deepEqual(offsetLocationByBlockFace(origin, "Up"), { x: 10, y: 65, z: -5 });
    assert.deepEqual(offsetLocationByBlockFace(origin, "Down"), { x: 10, y: 63, z: -5 });
    assert.deepEqual(offsetLocationByBlockFace(origin, "North"), { x: 10, y: 64, z: -6 });
    assert.deepEqual(offsetLocationByBlockFace(origin, "South"), { x: 10, y: 64, z: -4 });
    assert.deepEqual(offsetLocationByBlockFace(origin, "East"), { x: 11, y: 64, z: -5 });
    assert.deepEqual(offsetLocationByBlockFace(origin, "West"), { x: 9, y: 64, z: -5 });
    assert.equal(offsetLocationByBlockFace(origin, "Unknown"), null);

    // Icicle melt guard capping
    assert.equal(resolveIcicleSafeLightLevel(15, true), 4);
    assert.equal(resolveIcicleSafeLightLevel(5, true), 4);
    assert.equal(resolveIcicleSafeLightLevel(4, true), 4);
    assert.equal(resolveIcicleSafeLightLevel(3, true), 3);
    assert.equal(resolveIcicleSafeLightLevel(15, false), 15);
    assert.equal(resolveIcicleSafeLightLevel(0, true), 0);

    // Invisibility suppression in resolveHeldLightLevel
    assert.equal(
      resolveHeldLightLevel({
        mainhandTypeId: "minecraft:torch",
        offhandTypeId: "minecraft:lantern",
        isSpectator: false,
        isAlive: true,
        isInvisible: true,
      }),
      0,
    );

    // Fail-closed throwing metadata property getters & throwing enchantments reader
    const throwingNameTag = {
      get nameTag() {
        throw new Error("invalid proxy");
      },
    };
    assert.equal(hasProtectedMetadata(throwingNameTag), true);
    assert.equal(
      hasProtectedMetadata({
        getComponent: (id) =>
          id === "minecraft:enchantable"
            ? {
                getEnchantments() {
                  throw new Error("corrupt enchantments");
                },
              }
            : undefined,
      }),
      true,
    );
    assert.equal(
      hasProtectedMetadata({
        getComponent: (id) => (id === "minecraft:durability" ? { damage: 0, maxDurability: 100 } : undefined),
      }),
      false,
    );
    assert.equal(
      hasProtectedMetadata({
        getComponent: (id) => (id === "minecraft:durability" ? { damage: 5, maxDurability: 100 } : undefined),
      }),
      true,
    );
    assert.equal(
      hasProtectedMetadata({
        getComponent: (id) =>
          id === "minecraft:durability"
            ? {
                get damage() {
                  throw new Error("corrupt durability");
                },
              }
            : undefined,
      }),
      true,
    );

    // Dimension-aware heightRange fallbacks & NaN guard
    assert.deepEqual(getDimensionFallbackYBounds("minecraft:overworld"), { min: -64, max: 319 });
    assert.deepEqual(getDimensionFallbackYBounds("minecraft:nether"), { min: 0, max: 127 });
    assert.deepEqual(getDimensionFallbackYBounds("minecraft:the_end"), { min: 0, max: 255 });
    assert.deepEqual(resolveInclusiveBlockYBounds(null, "minecraft:nether"), { min: 0, max: 127 });
    assert.deepEqual(resolveInclusiveBlockYBounds(undefined, "minecraft:the_end"), { min: 0, max: 255 });
    assert.equal(isCoordWithinHeightRange(Number.NaN, { min: -64, max: 320 }), false);
  });
});
