import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  BILLBOARD_CLUSTER_MERGE_DISTANCE,
  BILLBOARD_ENTITY_ID,
  BOSS_HEIGHT_OFFSETS,
  CACHE_REFRESH_INTERVAL_TICKS,
  CLOSE_SYNC_DISTANCE,
  CLOSE_SYNC_DIST_SQ,
  HEARTBEAT_INTERVAL_TICKS,
  LOS_GRACE_SCANS,
  LOS_MELEE_BYPASS_DIST_SQ,
  MAX_ACTIVE_BILLBOARDS,
  MAX_BILLBOARD_HP,
  MOB_BILLBOARD_MAX_DISTANCE,
  RANGE_SCAN_EXCLUDE_FAMILIES,
  RANGE_SCAN_EXCLUDE_TYPES,
  RANGE_SCAN_INTERVAL_TICKS,
  RECONCILE_INTERVAL_TICKS,
  STATIONARY_IDLE_TICKS,
  STATIONARY_SYNC_INTERVAL_TICKS,
  TELEPORT_EPSILON_SQ,
  clampBillboardHealth,
  clampLosRayMaxDistance,
  clusterPlayersZeroMiss,
  MAX_LOS_RAY_DISTANCE,
  MIN_LOS_RAY_DISTANCE,
  computeAnchorFromHeightOffset,
  computeAnchorY,
  computeBillboardAnchor,
  computeLosRayParams,
  hasMovedEnough,
  isTransparentLosBlock,
  nextHeartbeatEvent,
  packBillboardGlyphSlots,
  resolveMobHeightOffset,
  selectBillboardsWithinCap,
  shouldEvictBillboard,
  shouldMobHaveBillboard,
  shouldRetainAfterLosMiss,
  shouldSyncBillboardOnTick,
  sortBillboardCandidates,
} from "../../packs/heartbar/bp/scripts/core/billboardLogic.js";
import { isEntityInanimate } from "../../packs/heartbar/bp/scripts/runtime/healthReader.js";

describe("billboardLogic", () => {
  it("exports expected billboard constants, LOS constants, stationary backoff constants, and boss height offsets", () => {
    assert.equal(BILLBOARD_ENTITY_ID, "ishihb:health_billboard");
    assert.equal(MOB_BILLBOARD_MAX_DISTANCE, 32);
    assert.equal(CLOSE_SYNC_DISTANCE, 16);
    assert.equal(CLOSE_SYNC_DIST_SQ, 256);
    assert.equal(RANGE_SCAN_INTERVAL_TICKS, 10);
    assert.equal(CACHE_REFRESH_INTERVAL_TICKS, 20);
    assert.equal(HEARTBEAT_INTERVAL_TICKS, 20);
    assert.equal(RECONCILE_INTERVAL_TICKS, 40);
    assert.equal(MAX_ACTIVE_BILLBOARDS, 20);
    assert.equal(MAX_BILLBOARD_HP, 9999);
    assert.equal(TELEPORT_EPSILON_SQ, 0.0004);
    assert.equal(STATIONARY_IDLE_TICKS, 20);
    assert.equal(STATIONARY_SYNC_INTERVAL_TICKS, 4);
    assert.equal(LOS_GRACE_SCANS, 2);
    assert.equal(LOS_MELEE_BYPASS_DIST_SQ, 16);
    assert.equal(BOSS_HEIGHT_OFFSETS["minecraft:ender_dragon"], 4.5);
    assert.equal(BOSS_HEIGHT_OFFSETS["minecraft:ghast"], 4.1);
    assert.equal(BOSS_HEIGHT_OFFSETS["minecraft:wither"], 3.1);
    assert.equal(BOSS_HEIGHT_OFFSETS["minecraft:warden"], 2.8);
  });

  it("exports frozen RANGE_SCAN_EXCLUDE_FAMILIES containing inanimate and detects inanimate entities safely via isEntityInanimate", () => {
    assert.equal(Object.isFrozen(RANGE_SCAN_EXCLUDE_FAMILIES), true);
    assert.deepEqual([...RANGE_SCAN_EXCLUDE_FAMILIES], ["inanimate"]);

    // Villager News 1.1 companion entity carrying minecraft:type_family "inanimate"
    const companion = {
      isValid: true,
      getComponent(id) {
        assert.equal(id, "minecraft:type_family");
        return { hasTypeFamily: (family) => family === "inanimate" };
      },
    };
    const villager = {
      isValid: true,
      getComponent() {
        return { hasTypeFamily: (family) => family === "villager" };
      },
    };
    const invalidEntity = {
      isValid: false,
      getComponent() {
        throw new Error("should not call getComponent on invalid entity");
      },
    };
    const throwingEntity = {
      isValid: true,
      getComponent() {
        throw new Error("transient bridge error");
      },
    };
    const noTypeFamily = {
      isValid: true,
      getComponent() {
        return undefined;
      },
    };

    assert.equal(isEntityInanimate(companion), true);
    assert.equal(isEntityInanimate(villager), false);
    assert.equal(isEntityInanimate(invalidEntity), false);
    assert.equal(isEntityInanimate(throwingEntity), false);
    assert.equal(isEntityInanimate(noTypeFamily), false);
    assert.equal(isEntityInanimate(null), false);
    assert.equal(isEntityInanimate(undefined), false);

    // shouldMobHaveBillboard rejects inanimate entities even when alive and close
    assert.equal(
      shouldMobHaveBillboard({
        typeId: "villagernews:companion",
        isInvisible: false,
        isInanimate: true,
        currentHealth: 20,
        maxHealth: 20,
        nearestPlayerDistSq: 4,
      }),
      false,
    );
    assert.equal(
      shouldMobHaveBillboard({
        typeId: "minecraft:villager_v2",
        isInvisible: false,
        isInanimate: false,
        currentHealth: 20,
        maxHealth: 20,
        nearestPlayerDistSq: 4,
      }),
      true,
    );

    // computeAnchorY matches computeAnchorFromHeightOffset.y identically
    assert.equal(
      computeAnchorY(64, 1.3, 320),
      computeAnchorFromHeightOffset({ location: { x: 0, y: 64, z: 0 }, heightOffset: 1.3, maxY: 320 }).y,
    );
    assert.equal(computeAnchorY(319, 4.5, 320), 319.9);
  });

  it("exports frozen 16-ID RANGE_SCAN_EXCLUDE_TYPES with verified Bedrock 1.26.70.3 entities and zero block-only frame IDs", () => {
    assert.equal(Object.isFrozen(RANGE_SCAN_EXCLUDE_TYPES), true);
    assert.equal(RANGE_SCAN_EXCLUDE_TYPES.length, 16);
    assert.equal(new Set(RANGE_SCAN_EXCLUDE_TYPES).size, 16);

    const expected16 = [
      "minecraft:player",
      BILLBOARD_ENTITY_ID,
      "minecraft:item",
      "minecraft:xp_orb",
      "minecraft:arrow",
      "minecraft:thrown_trident",
      "minecraft:armor_stand",
      "minecraft:minecart",
      "minecraft:chest_minecart",
      "minecraft:hopper_minecart",
      "minecraft:tnt_minecart",
      "minecraft:command_block_minecart",
      "minecraft:boat",
      "minecraft:chest_boat",
      "minecraft:painting",
      "minecraft:leash_knot",
    ];
    assert.deepEqual([...RANGE_SCAN_EXCLUDE_TYPES], expected16);

    // Block-only IDs MUST be strictly absent so native dimension.getEntities never throws
    assert.equal(RANGE_SCAN_EXCLUDE_TYPES.includes("minecraft:frame"), false);
    assert.equal(RANGE_SCAN_EXCLUDE_TYPES.includes("minecraft:glow_frame"), false);
    // Villagers remain eligible
    assert.equal(RANGE_SCAN_EXCLUDE_TYPES.includes("minecraft:villager"), false);
    assert.equal(RANGE_SCAN_EXCLUDE_TYPES.includes("minecraft:villager_v2"), false);
  });

  it("clamps billboard health accurately with isAlive across damaged, full, dead, 0.5/1, and modded boss ranges", () => {
    assert.deepEqual(clampBillboardHealth(14, 20), { hp: 14, maxHp: 20, isAlive: true });
    assert.deepEqual(clampBillboardHealth(0.2, 20), { hp: 1, maxHp: 20, isAlive: true });
    assert.deepEqual(clampBillboardHealth(19.6, 20), { hp: 19, maxHp: 20, isAlive: true });
    assert.deepEqual(clampBillboardHealth(0.5, 1), { hp: 1, maxHp: 1, isAlive: true });
    assert.deepEqual(clampBillboardHealth(15000, 20000), { hp: 9998, maxHp: 9999, isAlive: true });
    assert.deepEqual(clampBillboardHealth(20, 20), { hp: 20, maxHp: 20, isAlive: true });
    assert.deepEqual(clampBillboardHealth(20000, 20000), { hp: 9999, maxHp: 9999, isAlive: true });
    assert.deepEqual(clampBillboardHealth(0, 20), { hp: 0, maxHp: 20, isAlive: false });
    assert.deepEqual(clampBillboardHealth(-4, 20), { hp: 0, maxHp: 20, isAlive: false });
    assert.deepEqual(clampBillboardHealth(10, 0), { hp: 0, maxHp: 1, isAlive: false });
    assert.deepEqual(clampBillboardHealth(Number.NaN, 20), { hp: 0, maxHp: 20, isAlive: false });
  });

  it("enforces exact 32-block proximity, invisibility, living full+damaged gating, and mob-type exclusion", () => {
    // Damaged mob at exactly 32.0 blocks -> true
    assert.equal(
      shouldMobHaveBillboard({
        typeId: "minecraft:zombie",
        isInvisible: false,
        currentHealth: 15,
        maxHealth: 20,
        nearestPlayerDistSq: 32.0 * 32.0,
      }),
      true,
    );

    // Full-HP mob at exactly 32.0 blocks -> true
    assert.equal(
      shouldMobHaveBillboard({
        typeId: "minecraft:cow",
        isInvisible: false,
        currentHealth: 10,
        maxHealth: 10,
        nearestPlayerDistSq: 32.0 * 32.0,
      }),
      true,
    );

    // Damaged mob past 32.0 blocks (32.01) -> false
    assert.equal(
      shouldMobHaveBillboard({
        typeId: "minecraft:zombie",
        isInvisible: false,
        currentHealth: 15,
        maxHealth: 20,
        nearestPlayerDistSq: 32.01 * 32.01,
      }),
      false,
    );

    // Full-HP mob past 32.0 blocks (32.01) -> false
    assert.equal(
      shouldMobHaveBillboard({
        typeId: "minecraft:cow",
        isInvisible: false,
        currentHealth: 10,
        maxHealth: 10,
        nearestPlayerDistSq: 32.01 * 32.01,
      }),
      false,
    );

    // Invisible mob -> false
    assert.equal(
      shouldMobHaveBillboard({
        typeId: "minecraft:zombie",
        isInvisible: true,
        currentHealth: 15,
        maxHealth: 20,
        nearestPlayerDistSq: 100,
      }),
      false,
    );

    // Dead mob -> false
    assert.equal(
      shouldMobHaveBillboard({
        typeId: "minecraft:cow",
        isInvisible: false,
        currentHealth: 0,
        maxHealth: 10,
        nearestPlayerDistSq: 25,
      }),
      false,
    );

    for (const typeId of [
      "minecraft:player",
      "ishihb:health_billboard",
      "minecraft:armor_stand",
      "minecraft:arrow",
      "minecraft:item",
    ]) {
      assert.equal(
        shouldMobHaveBillboard({
          typeId,
          isInvisible: false,
          currentHealth: 20,
          maxHealth: 20,
          nearestPlayerDistSq: 16,
        }),
        false,
        `expected ${typeId} to never spawn a billboard`,
      );
    }

    assert.equal(
      shouldMobHaveBillboard({
        typeId: "minecraft:pig",
        isInvisible: false,
        currentHealth: 10,
        maxHealth: 10,
        nearestPlayerDistSq: Number.POSITIVE_INFINITY,
      }),
      false,
    );
    assert.equal(
      shouldMobHaveBillboard({
        typeId: "minecraft:pig",
        isInvisible: false,
        currentHealth: 10,
        maxHealth: 10,
        nearestPlayerDistSq: -1,
      }),
      false,
    );
  });

  it("resolves dedicated boss height offsets and standard mob head heights accurately", () => {
    const loc = { x: 0, y: 64, z: 0 };

    // Ender Dragon always returns 4.5 even when neck-dive headLocation dips low
    assert.equal(
      resolveMobHeightOffset("minecraft:ender_dragon", loc, { x: 0, y: 64.5, z: 0 }),
      4.5,
    );
    assert.equal(resolveMobHeightOffset("minecraft:ender_dragon", loc, undefined), 4.5);

    // Ghast always returns 4.1 to clear its 4-block body cube
    assert.equal(resolveMobHeightOffset("minecraft:ghast", loc, { x: 0, y: 66, z: 0 }), 4.1);

    // Wither uses Math.max(3.1, rawHeadOffset + 0.35)
    assert.equal(resolveMobHeightOffset("minecraft:wither", loc, { x: 0, y: 66.5, z: 0 }), 3.1);
    assert.ok(
      Math.abs(resolveMobHeightOffset("minecraft:wither", loc, { x: 0, y: 67.2, z: 0 }) - 3.55) < 1e-9,
    );

    // Warden uses Math.max(2.8, rawHeadOffset + 0.15)
    assert.equal(resolveMobHeightOffset("minecraft:warden", loc, { x: 0, y: 66.5, z: 0 }), 2.8);
    assert.ok(
      Math.abs(resolveMobHeightOffset("minecraft:warden", loc, { x: 0, y: 66.9, z: 0 }) - 3.05) < 1e-9,
    );

    // Regular mobs & fallbacks
    assert.ok(Math.abs(resolveMobHeightOffset("minecraft:zombie", loc, { x: 0, y: 65.62, z: 0 }) - 1.62) < 1e-9);
    assert.equal(resolveMobHeightOffset("minecraft:pig", loc, { x: 0, y: 64.2, z: 0 }), 0.35);
    assert.equal(resolveMobHeightOffset("minecraft:cow", loc, undefined), 1.0);
  });

  it("computes uniform billboard anchors with zero custom-name lift for standard mobs, bosses, and maxY clamping", () => {
    const pig = computeBillboardAnchor({
      typeId: "minecraft:pig",
      location: { x: 1, y: 64, z: 2 },
      headLocation: { x: 1, y: 64.6, z: 2 },
    });
    assert.equal(pig.x, 1);
    assert.equal(pig.z, 2);
    assert.ok(Math.abs(pig.y - 65.1) < 1e-9);

    const babyPig = computeBillboardAnchor({
      typeId: "minecraft:pig",
      location: { x: 0, y: 70, z: 0 },
      headLocation: { x: 0, y: 70.3, z: 0 },
    });
    assert.ok(Math.abs(babyPig.y - 70.85) < 1e-9);

    const dragon = computeBillboardAnchor({
      typeId: "minecraft:ender_dragon",
      location: { x: 0, y: 100, z: 0 },
      headLocation: { x: 0, y: 101, z: 0 },
    });
    assert.ok(Math.abs(dragon.y - 105.0) < 1e-9);

    const ghast = computeBillboardAnchor({
      typeId: "minecraft:ghast",
      location: { x: 0, y: 80, z: 0 },
      headLocation: { x: 0, y: 82, z: 0 },
    });
    assert.ok(Math.abs(ghast.y - 84.6) < 1e-9);

    // Named mobs use exact same uniform +0.5 clearance (zero +0.25 jump into vanilla Name)
    const cow = computeBillboardAnchor({
      typeId: "minecraft:cow",
      location: { x: 0, y: 64, z: 0 },
      headLocation: { x: 0, y: 65.3, z: 0 },
    });
    assert.ok(Math.abs(cow.y - 65.8) < 1e-9);

    const ceilingMob = computeBillboardAnchor({
      typeId: "minecraft:zombie",
      location: { x: 2, y: 319, z: -4 },
      headLocation: { x: 2, y: 320.62, z: -4 },
      maxY: 320,
    });
    assert.ok(Math.abs(ceilingMob.y - 319.9) < 1e-9);
  });

  it("throttles distant 16-32b billboards to 10 Hz, close <=16b billboards to 20 Hz, and stationary billboards to 5 Hz", () => {
    // Moving close: 20 Hz (every tick)
    assert.equal(shouldSyncBillboardOnTick({ isClose: true, currentTick: 0, isStationary: false }), true);
    assert.equal(shouldSyncBillboardOnTick({ isClose: true, currentTick: 1, isStationary: false }), true);
    assert.equal(shouldSyncBillboardOnTick({ isClose: true, currentTick: 2, isStationary: false }), true);
    assert.equal(shouldSyncBillboardOnTick({ isClose: true, currentTick: 3, isStationary: false }), true);

    // Moving distant: 10 Hz (even ticks)
    assert.equal(shouldSyncBillboardOnTick({ isClose: false, currentTick: 0, isStationary: false }), true);
    assert.equal(shouldSyncBillboardOnTick({ isClose: false, currentTick: 1, isStationary: false }), false);
    assert.equal(shouldSyncBillboardOnTick({ isClose: false, currentTick: 2, isStationary: false }), true);
    assert.equal(shouldSyncBillboardOnTick({ isClose: false, currentTick: 3, isStationary: false }), false);

    // Stationary (close or distant): 5 Hz (every 4th tick)
    assert.equal(shouldSyncBillboardOnTick({ isClose: true, currentTick: 0, isStationary: true }), true);
    assert.equal(shouldSyncBillboardOnTick({ isClose: true, currentTick: 1, isStationary: true }), false);
    assert.equal(shouldSyncBillboardOnTick({ isClose: true, currentTick: 2, isStationary: true }), false);
    assert.equal(shouldSyncBillboardOnTick({ isClose: true, currentTick: 3, isStationary: true }), false);
    assert.equal(shouldSyncBillboardOnTick({ isClose: true, currentTick: 4, isStationary: true }), true);
    assert.equal(shouldSyncBillboardOnTick({ isClose: false, currentTick: 8, isStationary: true }), true);
    assert.equal(shouldSyncBillboardOnTick({ isClose: false, currentTick: 10, isStationary: true }), false);
  });

  it("identifies transparent non-occluding LOS blocks accurately while rejecting solid terrain blocks", () => {
    const transparent = [
      "minecraft:glass",
      "minecraft:stained_glass",
      "minecraft:white_stained_glass",
      "minecraft:glass_pane",
      "minecraft:stained_glass_pane",
      "minecraft:blue_stained_glass_pane",
      "minecraft:iron_bars",
      "minecraft:copper_bars",
      "minecraft:leaves",
      "minecraft:oak_leaves",
      "minecraft:cherry_leaves",
      "minecraft:fence",
      "minecraft:oak_fence",
      "minecraft:fence_gate",
      "minecraft:spruce_fence_gate",
      "minecraft:wall",
      "minecraft:cobblestone_wall",
      "minecraft:ice",
      "minecraft:barrier",
      "minecraft:copper_grate",
      "minecraft:waxed_weathered_copper_grate",
      "minecraft:spawner",
      "minecraft:trial_spawner",
      "minecraft:mob_spawner",
      "minecraft:scaffolding",
      "minecraft:bamboo",
      "minecraft:chain",
      "minecraft:iron_chain",
      "minecraft:copper_chain",
      "minecraft:vine",
      "minecraft:cave_vines",
      "minecraft:glow_lichen",
      "minecraft:web",
      "minecraft:trapdoor",
      "minecraft:oak_trapdoor",
      "minecraft:door",
      "minecraft:iron_door",
      "minecraft:bars",
      "glass",
    ];
    for (const id of transparent) {
      assert.equal(isTransparentLosBlock(id), true, `expected ${id} to be transparent for LOS`);
    }

    const opaque = [
      "minecraft:stone",
      "minecraft:dirt",
      "minecraft:deepslate",
      "minecraft:cobblestone",
      "minecraft:oak_planks",
      "minecraft:obsidian",
      "minecraft:bedrock",
      "minecraft:packed_ice",
      "minecraft:blue_ice",
      "minecraft:sand",
      "",
      null,
      undefined,
    ];
    for (const id of opaque) {
      assert.equal(isTransparentLosBlock(id), false, `expected ${id} to be opaque for LOS`);
    }
  });

  it("computes normalized LOS ray parameters with 0.5-block clip and <=0.6 melee null bypass", () => {
    // 10 blocks along +X -> unit (1,0,0), maxDistance = 9.5
    const ray = computeLosRayParams({ x: 0, y: 65, z: 0 }, { x: 10, y: 65, z: 0 });
    assert.ok(ray !== null);
    assert.ok(Math.abs(ray.direction.x - 1) < 1e-9);
    assert.ok(Math.abs(ray.direction.y) < 1e-9);
    assert.ok(Math.abs(ray.direction.z) < 1e-9);
    assert.ok(Math.abs(ray.maxDistance - 9.5) < 1e-9);

    // 3-4-5 diagonal -> dist 5, maxDistance 4.5, unit vector length 1
    const diag = computeLosRayParams({ x: 1, y: 2, z: 3 }, { x: 4, y: 6, z: 3 });
    assert.ok(diag !== null);
    assert.ok(Math.abs(diag.direction.x - 0.6) < 1e-9);
    assert.ok(Math.abs(diag.direction.y - 0.8) < 1e-9);
    assert.ok(Math.abs(diag.direction.z) < 1e-9);
    assert.ok(Math.abs(diag.maxDistance - 4.5) < 1e-9);

    // <= 0.6 blocks or invalid coordinates return null (visible / bypass)
    assert.equal(computeLosRayParams({ x: 0, y: 0, z: 0 }, { x: 0.6, y: 0, z: 0 }), null);
    assert.equal(computeLosRayParams({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }), null);
    assert.equal(computeLosRayParams(null, { x: 10, y: 0, z: 0 }), null);
    assert.equal(computeLosRayParams({ x: Number.NaN, y: 0, z: 0 }, { x: 10, y: 0, z: 0 }), null);
  });

  it("enforces 2-scan LOS hysteresis grace on already-tracked billboards via shouldRetainAfterLosMiss", () => {
    assert.equal(shouldRetainAfterLosMiss(0), true);
    assert.equal(shouldRetainAfterLosMiss(1), true);
    assert.equal(shouldRetainAfterLosMiss(2), false);
    assert.equal(shouldRetainAfterLosMiss(3), false);
    assert.equal(shouldRetainAfterLosMiss(2, 3), true);
    assert.equal(shouldRetainAfterLosMiss(3, 3), false);
    assert.equal(shouldRetainAfterLosMiss(Number.NaN), false);
  });

  it("excludes verified Villager News 1.1 ghost villager while keeping vanilla villagers eligible in shouldMobHaveBillboard", () => {
    assert.equal(
      shouldMobHaveBillboard({
        typeId: "oreville_vn:ulaaut",
        isInvisible: false,
        isInanimate: false,
        currentHealth: 20,
        maxHealth: 20,
        nearestPlayerDistSq: 4,
      }),
      false,
    );
    assert.equal(
      shouldMobHaveBillboard({
        typeId: "oreville_vn:xvahmf",
        isInvisible: false,
        isInanimate: false,
        currentHealth: 20,
        maxHealth: 20,
        nearestPlayerDistSq: 4,
      }),
      false,
    );
    assert.equal(
      shouldMobHaveBillboard({
        typeId: "minecraft:villager",
        isInvisible: false,
        isInanimate: false,
        currentHealth: 20,
        maxHealth: 20,
        nearestPlayerDistSq: 4,
      }),
      true,
    );
  });

  it("gates teleport updates using squared movement epsilon", () => {
    assert.equal(hasMovedEnough(null, { x: 0, y: 0, z: 0 }), true);
    assert.equal(hasMovedEnough({ x: 1, y: 2, z: 3 }, { x: 1, y: 2, z: 3 }), false);
    assert.equal(hasMovedEnough({ x: 1, y: 2, z: 3 }, { x: 1.01, y: 2, z: 3 }), false);
    assert.equal(hasMovedEnough({ x: 1, y: 2, z: 3 }, { x: 1.02, y: 2, z: 3 }), true);
    assert.equal(hasMovedEnough({ x: 0, y: 0, z: 0 }, { x: 0.015, y: 0.015, z: 0 }), true);
  });

  it("sorts valid candidates deterministically by ascending distSq and lexicographic ID via sortBillboardCandidates", () => {
    const input = [
      { id: "mob_c", distSq: 100 },
      null,
      { id: "mob_bad_neg", distSq: -5 },
      { id: "mob_bad_nan", distSq: Number.NaN },
      { id: 123, distSq: 1 },
      { id: "mob_a", distSq: 100 },
      { id: "mob_near", distSq: 16 },
      { id: "mob_b", distSq: 100 },
    ];
    const sorted = sortBillboardCandidates(input);
    assert.deepEqual(
      sorted.map((c) => c.id),
      ["mob_near", "mob_a", "mob_b", "mob_c"],
    );
    assert.deepEqual(sortBillboardCandidates(null), []);
  });

  it("caps active billboards to the 20 nearest mobs with deterministic tie-breaking", () => {
    const candidates = [];
    for (let i = 0; i < 50; i++) {
      candidates.push({ id: `mob_${String(i).padStart(2, "0")}`, distSq: (50 - i) * 10 });
    }
    const selected = selectBillboardsWithinCap(candidates);
    assert.equal(selected.size, 20);
    assert.equal(selected.has("mob_49"), true);
    assert.equal(selected.has("mob_30"), true);
    assert.equal(selected.has("mob_29"), false);
    assert.equal(selected.has("mob_00"), false);

    const tied = selectBillboardsWithinCap(
      [
        { id: "mob_c", distSq: 100 },
        { id: "mob_a", distSq: 100 },
        { id: "mob_b", distSq: 100 },
      ],
      2,
    );
    assert.deepEqual([...tied].sort(), ["mob_a", "mob_b"]);
    assert.equal(selectBillboardsWithinCap(candidates, 0).size, 0);
  });

  it("protects transient dimension scan failures during eviction while evicting scanned or empty dimensions", () => {
    const allowedIds = new Set(["mob_keep"]);
    const scannedDimIds = new Set(["minecraft:overworld"]);
    const activePlayerDimIds = new Set(["minecraft:overworld", "minecraft:nether"]);

    assert.equal(
      shouldEvictBillboard({
        mobId: "mob_keep",
        dimensionId: "minecraft:overworld",
        allowedIds,
        scannedDimIds,
        activePlayerDimIds,
      }),
      false,
    );

    assert.equal(
      shouldEvictBillboard({
        mobId: "mob_far",
        dimensionId: "minecraft:overworld",
        allowedIds,
        scannedDimIds,
        activePlayerDimIds,
      }),
      true,
    );

    // Transient dimension scan failure in nether (active players present, scan failed) MUST NOT evict
    assert.equal(
      shouldEvictBillboard({
        mobId: "mob_nether_transient",
        dimensionId: "minecraft:nether",
        allowedIds,
        scannedDimIds,
        activePlayerDimIds,
      }),
      false,
    );

    // Empty dimension (no active players) evicts cleanly
    assert.equal(
      shouldEvictBillboard({
        mobId: "mob_end_empty",
        dimensionId: "minecraft:the_end",
        allowedIds,
        scannedDimIds,
        activePlayerDimIds,
      }),
      true,
    );
  });

  it("computes billboard anchors from pre-resolved height offsets with uniform clearance and maxY clamping", () => {
    const standard = computeAnchorFromHeightOffset({
      location: { x: 1, y: 64, z: 2 },
      heightOffset: 0.6,
    });
    assert.deepEqual(standard, { x: 1, y: 65.1, z: 2 });

    // Clamps short/baby mobs to MIN_ANCHOR_HEIGHT (0.85)
    const shortMob = computeAnchorFromHeightOffset({
      location: { x: 0, y: 70, z: 0 },
      heightOffset: 0.2,
    });
    assert.ok(Math.abs(shortMob.y - 70.85) < 1e-9);

    // Uniform BASE_CLEARANCE (+0.5) with zero custom-name lift
    const cow = computeAnchorFromHeightOffset({
      location: { x: 0, y: 64, z: 0 },
      heightOffset: 1.3,
    });
    assert.ok(Math.abs(cow.y - 65.8) < 1e-9);

    // Clamps cleanly below maxY - 0.1
    const ceiling = computeAnchorFromHeightOffset({
      location: { x: 2, y: 319, z: -4 },
      heightOffset: 4.5,
      maxY: 320,
    });
    assert.ok(Math.abs(ceiling.y - 319.9) < 1e-9);

    // Non-finite heightOffset falls back safely to 1.0 (+ 0.5 clearance = 1.5)
    const fallback = computeAnchorFromHeightOffset({
      location: { x: 5, y: 60, z: 5 },
      heightOffset: Number.NaN,
    });
    assert.ok(Math.abs(fallback.y - 61.5) < 1e-9);

    // Exact parity with computeBillboardAnchor
    const fromFull = computeBillboardAnchor({
      typeId: "minecraft:wither",
      location: { x: 3, y: 80, z: -2 },
      headLocation: { x: 3, y: 83.2, z: -2 },
      maxY: 320,
    });
    const fromCached = computeAnchorFromHeightOffset({
      location: { x: 3, y: 80, z: -2 },
      heightOffset: resolveMobHeightOffset(
        "minecraft:wither",
        { x: 3, y: 80, z: -2 },
        { x: 3, y: 83.2, z: -2 },
      ),
      maxY: 320,
    });
    assert.deepEqual(fromCached, fromFull);
  });

  it("alternates heartbeat TTL group events cleanly", () => {
    assert.deepEqual(nextHeartbeatEvent("a"), { group: "b", event: "ishihb:heartbeat_b" });
    assert.deepEqual(nextHeartbeatEvent("b"), { group: "a", event: "ishihb:heartbeat_a" });
  });

  it("packs glyph slots identically to RP Molang across all 1-to-4 digit boundaries with centerX = 3.4 + len * 1.4", () => {
    const cases = [
      { hp: 1, max: 1, visible: true, len: 3, centerX: 7.6, slots: [1, 10, 1] },
      { hp: 9, max: 100, visible: true, len: 5, centerX: 10.4, slots: [9, 10, 1, 0, 0] },
      { hp: 14, max: 20, visible: true, len: 5, centerX: 10.4, slots: [1, 4, 10, 2, 0] },
      { hp: 20, max: 20, visible: true, len: 5, centerX: 10.4, slots: [2, 0, 10, 2, 0] },
      { hp: 85, max: 100, visible: true, len: 6, centerX: 11.8, slots: [8, 5, 10, 1, 0, 0] },
      { hp: 499, max: 500, visible: true, len: 7, centerX: 13.2, slots: [4, 9, 9, 10, 5, 0, 0] },
      { hp: 9, max: 9999, visible: true, len: 6, centerX: 11.8, slots: [9, 10, 9, 9, 9, 9] },
      {
        hp: 9998,
        max: 9999,
        visible: true,
        len: 9,
        centerX: 16.0,
        slots: [9, 9, 9, 8, 10, 9, 9, 9, 9],
      },
      { hp: 0, max: 20, visible: false, len: 4, centerX: 9.0, slots: [] },
    ];

    for (const tc of cases) {
      const actual = packBillboardGlyphSlots(tc.hp, tc.max);
      assert.equal(actual.visible, tc.visible, `${tc.hp}/${tc.max} visible`);
      assert.equal(actual.len, tc.len, `${tc.hp}/${tc.max} len`);
      assert.ok(
        Math.abs(actual.centerX - tc.centerX) < 1e-9,
        `${tc.hp}/${tc.max} centerX expected ${tc.centerX} got ${actual.centerX}`,
      );
      assert.deepEqual(actual.slots, tc.slots, `${tc.hp}/${tc.max} slots`);
    }
  });

  it("clusters players with zero misses across 500 randomized layouts and the 15.9b/31.8b far-side boundary case", () => {
    assert.equal(BILLBOARD_CLUSTER_MERGE_DISTANCE, 16);

    // Boundary case: Player A at (0,0,0), Player B at (15.9,0,0), mob at (15.9 + 31.8, 0, 0) = (47.7, 0, 0)
    const boundaryPlayers = [
      { x: 0, y: 64, z: 0 },
      { x: 15.9, y: 64, z: 0 },
    ];
    const boundaryClusters = clusterPlayersZeroMiss(boundaryPlayers, BILLBOARD_CLUSTER_MERGE_DISTANCE);
    assert.equal(boundaryClusters.length, 1, "two players 15.9b apart must merge into 1 cluster");
    const queryRadius = MOB_BILLBOARD_MAX_DISTANCE + Math.ceil(boundaryClusters[0].maxOffset);
    assert.equal(queryRadius, 48);
    const farSideMob = { x: 15.9 + 31.8, y: 64, z: 0 };
    assert.ok(
      Math.hypot(farSideMob.x - boundaryClusters[0].anchor.x, farSideMob.y - boundaryClusters[0].anchor.y, farSideMob.z - boundaryClusters[0].anchor.z) <= queryRadius,
      "far-side mob at 47.7 must be captured by the single padded query (48)",
    );

    // 500 randomized 8-player + 100-mob layouts asserting exact set equality vs naive per-player scans
    let seed = 0x1234abcd;
    const rng = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 0x100000000;
    };
    const distSq = (a, b) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2 + (a.z - b.z) ** 2;
    const rSq = MOB_BILLBOARD_MAX_DISTANCE * MOB_BILLBOARD_MAX_DISTANCE;

    for (let trial = 0; trial < 500; trial++) {
      const players = Array.from({ length: 8 }, () => ({
        x: (rng() - 0.5) * 100,
        y: 50 + rng() * 30,
        z: (rng() - 0.5) * 100,
      }));
      const mobs = Array.from({ length: 100 }, (_, i) => ({
        id: `m_${i}`,
        x: (rng() - 0.5) * 140,
        y: 40 + rng() * 50,
        z: (rng() - 0.5) * 140,
      }));

      const naive = new Set();
      for (const p of players) {
        for (const m of mobs) {
          if (distSq(m, p) <= rSq) naive.add(m.id);
        }
      }

      const clusters = clusterPlayersZeroMiss(players, BILLBOARD_CLUSTER_MERGE_DISTANCE);
      const clustered = new Set();
      for (const c of clusters) {
        const qR = MOB_BILLBOARD_MAX_DISTANCE + Math.ceil(c.maxOffset);
        const qRSq = qR * qR;
        for (const m of mobs) {
          if (distSq(m, c.anchor) > qRSq) continue;
          if (c.members.some((p) => distSq(m, p) <= rSq)) {
            clustered.add(m.id);
          }
        }
      }
      assert.deepEqual([...clustered].sort(), [...naive].sort(), `HeartBar clustering mismatch on trial ${trial}`);
    }
  });

  it("treats Bedrock 26.70 Deep Freeze icicle/ice_crystal/brittle_ice as transparent LOS blocks and clamps ray maxDistance to [1, 128]", () => {
    for (const blockId of ["minecraft:icicle", "minecraft:ice_crystal", "minecraft:brittle_ice"]) {
      assert.equal(isTransparentLosBlock(blockId), true, `${blockId} should be LOS-transparent`);
    }
    assert.equal(MIN_LOS_RAY_DISTANCE, 1);
    assert.equal(MAX_LOS_RAY_DISTANCE, 128);
    assert.equal(clampLosRayMaxDistance(0.2), 1);
    assert.equal(clampLosRayMaxDistance(-5), 1);
    assert.equal(clampLosRayMaxDistance(Number.NaN), 1);
    assert.equal(clampLosRayMaxDistance(15.5), 15.5);
    assert.equal(clampLosRayMaxDistance(500), 128);
  });
});
