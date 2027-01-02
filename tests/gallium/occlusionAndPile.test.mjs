import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  CLOSE,
  CROWD,
  CROWD_DIST_BUCKET_EDGES,
  CROWD_HYSTERESIS_HALF_BAND,
  CROWD_MAX_CAP,
  CROWD_MIN_CAP,
  CROWD_PLAYER_HIT_EXEMPT_TICKS,
  CROWD_PRESETS,
  CULLABLE_ENTITY_IDS,
  CULLABLE_ENTITY_NAMES,
  DEFAULT_CROWD_CAP,
  FACES,
  INITIAL_RAYS,
  MAX_RAYS,
  MAX_RAY_MAX_DISTANCE,
  MAX_TRANSPARENT_STEPS,
  MIN_RAYS,
  PORTAL_SPAWN_INVALIDATION_RADIUS,
  assignCrowdCap,
  assignPileCulling,
  canReuseBackCameraSpot,
  castTransparentRay,
  clampHideBucket,
  clampRayMaxDistance,
  computeLooksKey,
  computeNextRayBudget,
  getLeaseAnimationName,
  isSeeThroughBlock,
  isSpectatorGameMode,
  normalizeCrowdCap,
  parseHoldTicks,
  runIfPlayersOnline,
} from "../../packs/gallium/bp/scripts/core/occlusionLogic.js";
import { WallCache } from "../../packs/gallium/bp/scripts/runtime/wallCache.js";

describe("Gallium occlusion-lease & Lightstep 1.1.0 Default pile culling", () => {
  it("tracks exactly 93 non-boss entities with FACES=12, CROWD=0, and [12..48] ray bounds", () => {
    assert.equal(CULLABLE_ENTITY_NAMES.length, 93);
    assert.equal(CULLABLE_ENTITY_IDS.size, 93);
    assert.ok(!CULLABLE_ENTITY_IDS.has("minecraft:elder_guardian"));
    assert.ok(!CULLABLE_ENTITY_IDS.has("minecraft:warden"));
    assert.ok(!CULLABLE_ENTITY_IDS.has("minecraft:wither"));
    assert.ok(CULLABLE_ENTITY_IDS.has("minecraft:wither_skeleton"));
    assert.equal(FACES, 12);
    assert.equal(CLOSE, 6);
    assert.equal(CROWD, 0);
    assert.equal(DEFAULT_CROWD_CAP, 0);
    assert.equal(CROWD_MIN_CAP, 20);
    assert.equal(CROWD_MAX_CAP, 200);
    assert.deepEqual(CROWD_PRESETS, [0, 70, 40]);
    assert.equal(CROWD_HYSTERESIS_HALF_BAND, 2);
    assert.equal(CROWD_PLAYER_HIT_EXEMPT_TICKS, 100);
    assert.equal(CROWD_DIST_BUCKET_EDGES.length, 16);
    assert.equal(MIN_RAYS, 12);
    assert.equal(MAX_RAYS, 48);
    assert.equal(MAX_TRANSPARENT_STEPS, 3);
    assert.equal(MAX_RAY_MAX_DISTANCE, 128);
    assert.equal(PORTAL_SPAWN_INVALIDATION_RADIUS, 24);
  });

  it("maps lease animation names under animation.ishiga.* and clamps buckets to [5..80] and ray maxDistance to [1..128]", () => {
    assert.equal(getLeaseAnimationName(false), "animation.ishiga.show");
    assert.equal(getLeaseAnimationName(0), "animation.ishiga.show");
    assert.equal(getLeaseAnimationName(2), "animation.ishiga.hide_5");
    assert.equal(getLeaseAnimationName(18), "animation.ishiga.hide_20");
    assert.equal(getLeaseAnimationName(120), "animation.ishiga.hide_80");
    assert.equal(clampHideBucket(Number.NaN), 5);
    assert.equal(clampRayMaxDistance(0.1), 1);
    assert.equal(clampRayMaxDistance(-10), 1);
    assert.equal(clampRayMaxDistance(Number.NaN), 1);
    assert.equal(clampRayMaxDistance(Number.POSITIVE_INFINITY), 1);
    assert.equal(clampRayMaxDistance(12.2), 13);
    assert.equal(clampRayMaxDistance(500), MAX_RAY_MAX_DISTANCE);

    // castTransparentRay fails open to Infinity when getBlockFromRay throws on unloaded chunk
    const throwingDim = {
      getBlockFromRay() {
        throw new Error("LocationInUnloadedChunkError");
      },
    };
    const budget = { left: 5 };
    assert.equal(
      castTransparentRay(throwingDim, { x: 0, y: 64, z: 0 }, { x: 20, y: 0, z: 0 }, budget),
      Infinity,
    );
  });

  it("adapts ray budget within [12, 48] and throttles down under lag", () => {
    assert.equal(computeNextRayBudget(INITIAL_RAYS, 0.5, false), 36);
    assert.equal(computeNextRayBudget(MAX_RAYS, 0.2, false), MAX_RAYS);
    assert.ok(computeNextRayBudget(32, 2.0, false) < 32);
    assert.ok(computeNextRayBudget(32, 0.5, true) < 32);
    assert.equal(computeNextRayBudget(MIN_RAYS, 5.0, true), MIN_RAYS);
  });

  it("caps transparent block penetration at 3 steps and classifies see-through partial/farm blocks vs opaque walls", () => {
    const seeThroughSamples = [
      "minecraft:glass",
      "minecraft:oak_leaves",
      "minecraft:oak_stairs",
      "minecraft:cobblestone_slab",
      "minecraft:farmland",
      "minecraft:grass_path",
      "minecraft:dirt_path",
      "minecraft:wheat",
      "minecraft:carrots",
      "minecraft:potatoes",
      "minecraft:beetroot",
      "minecraft:white_carpet",
      "minecraft:moss_carpet",
      "minecraft:snow_layer",
      "minecraft:composter",
      "minecraft:barrel",
      "minecraft:oak_trapdoor",
      "minecraft:rail",
      "minecraft:golden_rail",
      "minecraft:unpowered_repeater",
      "minecraft:powered_comparator",
      "minecraft:ladder",
      "minecraft:soul_sand",
      "minecraft:mud",
      "minecraft:bed",
      "minecraft:lectern",
      "minecraft:daylight_detector",
      "minecraft:stone_pressure_plate",
      "minecraft:oak_button",
      "minecraft:lever",
      "minecraft:torch",
      "minecraft:redstone_wire",
      "minecraft:sweet_berry_bush",
      "minecraft:sugar_cane",
      "minecraft:vine",
      "minecraft:short_grass",
      "minecraft:tallgrass",
      "custom:unknown_block",
    ];
    for (const id of seeThroughSamples) {
      assert.equal(isSeeThroughBlock(id), true, `expected ${id} to be see-through`);
    }

    const opaqueSamples = [
      "minecraft:stone",
      "minecraft:cobblestone",
      "minecraft:dirt",
      "minecraft:grass_block",
      "minecraft:oak_planks",
      "minecraft:mud_bricks",
      "minecraft:packed_mud",
      "minecraft:deepslate",
    ];
    for (const id of opaqueSamples) {
      assert.equal(isSeeThroughBlock(id), false, `expected ${id} to remain opaque`);
    }

    let calls = 0;
    const dim = {
      getBlockFromRay() {
        calls += 1;
        return { block: { typeId: "minecraft:glass", location: { x: calls * 2, y: 0, z: 0 } } };
      },
    };
    const budget = { left: 10 };
    const dist = castTransparentRay(dim, { x: 0, y: 0, z: 0 }, { x: 20, y: 0, z: 0 }, budget);
    assert.equal(dist, Infinity);
    assert.equal(calls, MAX_TRANSPARENT_STEPS);
    assert.equal(budget.left, 10 - MAX_TRANSPARENT_STEPS);
  });

  it("culls dense identical farm piles beyond FACES=12 while protecting named mobs", () => {
    const mobs = [];
    for (let i = 0; i < 20; i++) {
      const entity = {
        typeId: "minecraft:cow",
        isValid: true,
        getRotation: () => ({ y: (i % 8) * 45 }),
        getComponent: () => ({ value: 0 }),
      };
      mobs.push({
        e: entity,
        at: { x: 10, y: 64, z: 10 },
        body: { x: 0.45, y: 0.7, z: 0.45 },
        looks: computeLooksKey(entity, { y: 0.7 }),
        pile: false,
        due: 5,
        keep: i === 19, // named mob must never be pile-culled
      });
    }

    assignPileCulling(mobs, FACES);
    const piled = mobs.filter((m) => m.pile);
    assert.ok(piled.length > 0, "dense farm pile > 16 must cull excess mobs");
    assert.equal(mobs[19].pile, false, "named mob must never be pile-culled");
  });

  it("validates crowd cap values via normalizeCrowdCap", () => {
    for (const valid of [0, 20, 40, 70, 200]) {
      assert.equal(normalizeCrowdCap(valid), valid);
    }
    for (const invalid of [-1, 1, 19, 201, 1.5, Number.NaN, Infinity, "40", null, undefined]) {
      assert.equal(normalizeCrowdCap(invalid), null, `expected ${String(invalid)} to be rejected`);
    }
  });

  it("enforces O(N) 16-bucket crowd cap with strict exemptions, +-2 hysteresis, and instant clear on 40 -> 0", () => {
    const eye = { x: 0, y: 64, z: 0 };
    const now = 500;
    const list = [];

    // 300 regular mobs spread evenly from 9..60 blocks
    for (let i = 0; i < 300; i++) {
      const dist = 9 + (i / 299) * 51;
      list.push({
        at: { x: dist, y: 64, z: 0 },
        pile: false,
        over: false,
        due: 1000,
        bare: 0,
        keep: false,
        exempt: false,
      });
    }

    // Add far exempt mobs at 50 blocks (named, ridden/leashed, recently player-hit) and close mob at 5 blocks
    const namedMob = { at: { x: 50, y: 64, z: 0 }, pile: false, over: false, due: 1000, bare: 0, keep: true, exempt: false };
    const exemptMob = { at: { x: 50, y: 64, z: 0 }, pile: false, over: false, due: 1000, bare: 0, keep: false, exempt: true };
    const hitMob = { at: { x: 50, y: 64, z: 0 }, pile: false, over: false, due: 1000, bare: now + 50, keep: false, exempt: false };
    const closeMob = { at: { x: 5, y: 64, z: 0 }, pile: false, over: false, due: 1000, bare: 0, keep: false, exempt: false };
    list.push(namedMob, exemptMob, hitMob, closeMob);

    const res = assignCrowdCap(list, eye, 40, now);
    assert.equal(res.active, true);
    assert.ok(Number.isFinite(res.cutoff), "cutoff must be finite with 300 mobs and cap=40");
    assert.ok(res.overCount > 0, "excess distant mobs must be marked over");
    assert.equal(namedMob.over, false, "named mob must never be crowd-capped");
    assert.equal(exemptMob.over, false, "ridden/leashed mob must never be crowd-capped");
    assert.equal(hitMob.over, false, "recently player-hit mob must never be crowd-capped");
    assert.equal(closeMob.over, false, "mob < NEAR (8b) must never be crowd-capped");

    // Hysteresis test: oscillating a probe mob by +-1.5 blocks around cutoff must never flip-flop
    const visibleProbe = {
      at: { x: res.cutoff - 1.5, y: 64, z: 0 },
      pile: false,
      over: false,
      due: 1000,
      bare: 0,
      keep: false,
      exempt: false,
    };
    const hiddenProbe = {
      at: { x: res.cutoff + 1.5, y: 64, z: 0 },
      pile: false,
      over: true,
      due: 1000,
      bare: 0,
      keep: false,
      exempt: false,
    };
    list.push(visibleProbe, hiddenProbe);
    for (let step = 0; step < 6; step++) {
      visibleProbe.at.x = step % 2 === 0 ? res.cutoff + 1.5 : res.cutoff - 1.5;
      hiddenProbe.at.x = step % 2 === 0 ? res.cutoff - 1.5 : res.cutoff + 1.5;
      assignCrowdCap(list, eye, 40, now);
      assert.equal(visibleProbe.over, false, "visible mob oscillating within +-1.5b of cutoff must stay visible");
      assert.equal(hiddenProbe.over, true, "hidden mob oscillating within +-1.5b of cutoff must stay hidden");
    }

    // Switching cap from 40 -> 0 clears all mob.over flags and wakes due=0
    const offRes = assignCrowdCap(list, eye, 0, now);
    assert.equal(offRes.active, false);
    assert.equal(offRes.cutoff, Infinity);
    assert.equal(offRes.overCount, 0);
    assert.equal(list.some((m) => m.over), false, "all mob.over flags must clear when cap=0");
  });

  it("supports O(1) idle guard, back-camera reuse, hold ticks, spectator check, and bounded WallCache", () => {
    let ran = false;
    assert.equal(runIfPlayersOnline([], () => { ran = true; }), false);
    assert.equal(ran, false);
    assert.equal(runIfPlayersOnline([{}], () => { ran = true; }), true);
    assert.equal(ran, true);

    assert.equal(
      canReuseBackCameraSpot({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 1 }, { x: 0.01, y: 0, z: 0 }, { x: 0, y: 0, z: 1 }),
      true,
    );
    assert.equal(parseHoldTicks("300"), 300);
    assert.equal(parseHoldTicks("invalid"), 200);
    assert.equal(isSpectatorGameMode("Spectator"), true);
    assert.equal(isSpectatorGameMode("Survival"), false);

    const cache = new WallCache(2);
    cache.at = { x: 0, y: 64, z: 0 };
    const dim = { getBlockFromRay: () => null };
    const budget = { left: 10 };
    cache.query(dim, 1, 0, 10, budget);
    cache.query(dim, 2, 0, 10, budget);
    cache.query(dim, 3, 0, 10, budget);
    assert.equal(cache.walls.size, 2);
  });
});
