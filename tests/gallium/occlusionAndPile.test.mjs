import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  CROWD,
  CULLABLE_ENTITY_IDS,
  CULLABLE_ENTITY_NAMES,
  FACES,
  INITIAL_RAYS,
  MAX_RAYS,
  MAX_TRANSPARENT_STEPS,
  MIN_RAYS,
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
    assert.equal(CROWD, 0);
    assert.equal(MIN_RAYS, 12);
    assert.equal(MAX_RAYS, 48);
    assert.equal(MAX_TRANSPARENT_STEPS, 3);
  });

  it("maps lease animation names under animation.ishiga.* and clamps buckets to [5..80]", () => {
    assert.equal(getLeaseAnimationName(false), "animation.ishiga.show");
    assert.equal(getLeaseAnimationName(0), "animation.ishiga.show");
    assert.equal(getLeaseAnimationName(2), "animation.ishiga.hide_5");
    assert.equal(getLeaseAnimationName(18), "animation.ishiga.hide_20");
    assert.equal(getLeaseAnimationName(120), "animation.ishiga.hide_80");
    assert.equal(clampHideBucket(Number.NaN), 5);
    assert.equal(clampRayMaxDistance(0.1), 1);
    assert.equal(clampRayMaxDistance(12.2), 13);
  });

  it("adapts ray budget within [12, 48] and throttles down under lag", () => {
    assert.equal(computeNextRayBudget(INITIAL_RAYS, 0.5, false), 36);
    assert.equal(computeNextRayBudget(MAX_RAYS, 0.2, false), MAX_RAYS);
    assert.ok(computeNextRayBudget(32, 2.0, false) < 32);
    assert.ok(computeNextRayBudget(32, 0.5, true) < 32);
    assert.equal(computeNextRayBudget(MIN_RAYS, 5.0, true), MIN_RAYS);
  });

  it("caps transparent block penetration at 3 steps and classifies see-through blocks", () => {
    assert.equal(isSeeThroughBlock("minecraft:glass"), true);
    assert.equal(isSeeThroughBlock("minecraft:oak_leaves"), true);
    assert.equal(isSeeThroughBlock("minecraft:stone"), false);
    assert.equal(isSeeThroughBlock("custom:unknown_block"), true);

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
