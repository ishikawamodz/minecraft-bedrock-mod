import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { CONFIG } from "../../packs/spawn-protection/bp/scripts/config.js";
import {
  DEFAULT_SPAWN_Y_SENTINEL,
  NETHER_ID,
  OVERWORLD_ID,
  THE_END_ID,
  chebyshevDistance,
  computeBorderParticlePoints,
  computeEffectiveRtpBounds,
  evaluateZonePosition,
  generateSpiralOffsets,
  isTrustedSpawnY,
  resolveDimensionCenter,
  sampleRtpCoordinate,
} from "../../packs/spawn-protection/bp/scripts/core/zoneMath.js";
import {
  HAZARDOUS_SURFACE_BLOCKS,
  NEGATIVE_EFFECT_IDS,
  decideAdventureTransition,
  decideExplosionAction,
  formatWelcomeTip,
  formatZoneHudMessage,
  isBlockedBlockInteraction,
  isBlockedEntityInteraction,
  isExemptPlayerState,
  isNegativeEffect,
  isOuterBufferBlockedItem,
  isProtectedEntityFromDamage,
  isProtectedZoneBlockedItemUse,
  isSafeSurfaceColumn,
  shouldApplyRollingBuff,
} from "../../packs/spawn-protection/bp/scripts/core/protectionRules.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PACK_BP_DIR = path.resolve(__dirname, "../../packs/spawn-protection/bp");

describe("spawn-protection config.js defaults", () => {
  it("declares locked per-dimension defaults and subsystem settings", () => {
    assert.deepEqual(CONFIG.dimensions[OVERWORLD_ID], {
      enabled: true,
      radius: 500,
      outerBuffer: 8,
      centerOverride: null,
    });
    assert.deepEqual(CONFIG.dimensions[NETHER_ID], {
      enabled: true,
      radius: 64,
      outerBuffer: 4,
      centerOverride: { x: 0, z: 0 },
    });
    assert.deepEqual(CONFIG.dimensions[THE_END_ID], {
      enabled: false,
      radius: 100,
      outerBuffer: 4,
      centerOverride: { x: 0, z: 0 },
    });

    assert.equal(CONFIG.buffs.enabled, true);
    assert.equal(CONFIG.buffs.refreshIntervalTicks, 40);
    assert.equal(CONFIG.buffs.durationTicks, 80);
    assert.equal(CONFIG.buffs.showParticles, false);
    assert.deepEqual(CONFIG.buffs.effects, [
      { id: "minecraft:speed", amplifier: 1 },
      { id: "minecraft:regeneration", amplifier: 0 },
      { id: "minecraft:saturation", amplifier: 0 },
    ]);

    assert.equal(CONFIG.visualBorder.enabled, true);
    assert.equal(CONFIG.visualBorder.activationDistance, 18);
    assert.equal(CONFIG.visualBorder.particleId, "minecraft:endrod");
    assert.equal(CONFIG.visualBorder.maxParticlesPerPlayerPerTick, 16);
    assert.equal(CONFIG.visualBorder.hudIntervalTicks, 20);

    assert.equal(CONFIG.guidance.enabled, true);
    assert.equal(CONFIG.guidance.chatTipCooldownSeconds, 120);
    assert.equal(CONFIG.guidance.denyMessageCooldownTicks, 40);

    assert.equal(CONFIG.unstuck.enabled, true);
    assert.equal(CONFIG.unstuck.cooldownSeconds, 30);
    assert.equal(CONFIG.unstuck.protectedZoneOnly, true);
    assert.equal(CONFIG.unstuck.chunkWaitTimeoutTicks, 80);
    assert.equal(CONFIG.unstuck.spiralSearchRadius, 8);

    assert.equal(CONFIG.rtp.enabled, true);
    assert.equal(CONFIG.rtp.minRadius, 532);
    assert.equal(CONFIG.rtp.maxRadius, 1000);
    assert.equal(CONFIG.rtp.cooldownSeconds, 300);
    assert.equal(CONFIG.rtp.retryCooldownSeconds, 5);
    assert.equal(CONFIG.rtp.globalThrottleSeconds, 3);
    assert.equal(CONFIG.rtp.maxAttempts, 5);
    assert.equal(CONFIG.rtp.chunkWaitTimeoutTicks, 80);
    assert.equal(CONFIG.rtp.holdY, 318);
    assert.equal(CONFIG.rtp.fallGraceTicks, 60);
    assert.equal(CONFIG.rtp.overworldOnly, true);

    assert.equal(CONFIG.hostileMobs.enabled, true);
    assert.equal(CONFIG.hostileMobs.sweepIntervalTicks, 40);
    assert.equal(CONFIG.hostileMobs.sweepRadius, 64);
    assert.equal(CONFIG.hostileMobs.preserveNamedMobs, true);
  });
});

describe("spawn-protection core/zoneMath.js", () => {
  it("rejects the 32767 sentinel and out-of-range Y coordinates in isTrustedSpawnY", () => {
    assert.equal(isTrustedSpawnY(DEFAULT_SPAWN_Y_SENTINEL), false);
    assert.equal(isTrustedSpawnY(32767), false);
    assert.equal(isTrustedSpawnY(-65), false);
    assert.equal(isTrustedSpawnY(321), false);
    assert.equal(isTrustedSpawnY(NaN), false);
    assert.equal(isTrustedSpawnY(undefined), false);
    assert.equal(isTrustedSpawnY(-64), true);
    assert.equal(isTrustedSpawnY(64), true);
    assert.equal(isTrustedSpawnY(320), true);
  });

  it("resolves Overworld center from defaultSpawn with {0, 0} fallback and Nether from override", () => {
    assert.deepEqual(
      resolveDimensionCenter(OVERWORLD_ID, CONFIG, { x: 120.7, y: 32767, z: -44.2 }),
      { x: 120, z: -45 },
    );
    assert.deepEqual(resolveDimensionCenter(OVERWORLD_ID, CONFIG, null), { x: 0, z: 0 });
    assert.deepEqual(
      resolveDimensionCenter(NETHER_ID, CONFIG, { x: 250, y: 64, z: 250 }),
      { x: 0, z: 0 },
    );
  });

  it("evaluates Chebyshev inside, outerBuffer, outside, and disabled End correctly", () => {
    assert.equal(chebyshevDistance({ x: 499, z: -500 }, { x: 0, z: 0 }), 500);

    const owInside = evaluateZonePosition({
      dimensionId: OVERWORLD_ID,
      location: { x: 500, z: -499 },
      config: CONFIG,
      defaultSpawn: { x: 0, y: 32767, z: 0 },
    });
    assert.equal(owInside.inside, true);
    assert.equal(owInside.inOuterBuffer, false);
    assert.equal(owInside.distanceToExit, 0);

    const owBuffer = evaluateZonePosition({
      dimensionId: OVERWORLD_ID,
      location: { x: 508, z: 0 },
      config: CONFIG,
      defaultSpawn: { x: 0, y: 32767, z: 0 },
    });
    assert.equal(owBuffer.inside, false);
    assert.equal(owBuffer.inOuterBuffer, true);

    const owOutside = evaluateZonePosition({
      dimensionId: OVERWORLD_ID,
      location: { x: 509, z: 0 },
      config: CONFIG,
      defaultSpawn: { x: 0, y: 32767, z: 0 },
    });
    assert.equal(owOutside.inside, false);
    assert.equal(owOutside.inOuterBuffer, false);

    const endDisabled = evaluateZonePosition({
      dimensionId: THE_END_ID,
      location: { x: 0, z: 0 },
      config: CONFIG,
    });
    assert.equal(endDisabled.enabled, false);
    assert.equal(endDisabled.inside, false);
    assert.equal(endDisabled.inOuterBuffer, false);
  });

  it("clamps effective RTP bounds at runtime when Overworld radius grows", () => {
    assert.deepEqual(computeEffectiveRtpBounds(CONFIG), {
      effectiveMinRadius: 532,
      effectiveMaxRadius: 1000,
    });

    const enlarged = {
      dimensions: { [OVERWORLD_ID]: { radius: 950, outerBuffer: 12 } },
      rtp: { minRadius: 532, maxRadius: 900 },
    };
    assert.deepEqual(computeEffectiveRtpBounds(enlarged), {
      effectiveMinRadius: 986,
      effectiveMaxRadius: 1050,
    });
  });

  it("samples RTP coordinates strictly inside the [minRadius, maxRadius] Chebyshev ring", () => {
    let seed = 42;
    const rng = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 0x100000000;
    };
    const center = { x: 100, z: -200 };
    for (let i = 0; i < 200; i++) {
      const pt = sampleRtpCoordinate(center, 532, 1000, rng);
      const dist = chebyshevDistance(pt, center);
      assert.ok(dist >= 532 && dist <= 1000, `Expected dist in [532, 1000], got ${dist}`);
    }
  });

  it("generates bounded spiral offsets and strictly capped border particle curtains", () => {
    const offsets = generateSpiralOffsets(2);
    // (2*2 + 1)^2 - 1 = 24 offsets around (0, 0)
    assert.equal(offsets.length, 24);
    assert.equal(offsets.some((o) => o.dx === 0 && o.dz === 0), false);

    const farPoints = computeBorderParticlePoints({
      location: { x: 100, y: 70, z: 100 },
      center: { x: 0, z: 0 },
      radius: 500,
      activationDistance: 18,
      maxParticles: 16,
    });
    assert.equal(farPoints.length, 0);

    const nearPoints = computeBorderParticlePoints({
      location: { x: 495, y: 70, z: 496 },
      center: { x: 0, z: 0 },
      radius: 500,
      activationDistance: 18,
      maxParticles: 16,
      minY: -64,
      maxY: 320,
    });
    assert.ok(nearPoints.length > 0 && nearPoints.length <= 16);
    for (const pt of nearPoints) {
      assert.ok(pt.y >= -63 && pt.y <= 319);
    }
  });
});

describe("spawn-protection core/protectionRules.js", () => {
  it("recognizes Operator, Creative, and Spectator exemptions", () => {
    assert.equal(isExemptPlayerState(2, "Survival"), true);
    assert.equal(isExemptPlayerState(1, "Creative"), true);
    assert.equal(isExemptPlayerState(1, "Spectator"), true);
    assert.equal(isExemptPlayerState(1, "Survival"), false);
    assert.equal(isExemptPlayerState(1, "Adventure"), false);
  });

  it("enforces Adventure Mode transitions safely without clobbering Creative or pending transfers", () => {
    assert.deepEqual(
      decideAdventureTransition({
        isExempt: false,
        isPendingTransfer: false,
        isInsideZone: true,
        isSurvival: true,
        isAdventure: false,
        managedAdventure: false,
      }),
      { action: "enter_adventure" },
    );

    // Suppressed during pending transfer
    assert.deepEqual(
      decideAdventureTransition({
        isExempt: false,
        isPendingTransfer: true,
        isInsideZone: true,
        isSurvival: true,
        isAdventure: false,
        managedAdventure: false,
      }),
      { action: "none" },
    );

    // Leaving zone restores Survival when managedAdventure is true and currently Adventure
    assert.deepEqual(
      decideAdventureTransition({
        isExempt: false,
        isPendingTransfer: false,
        isInsideZone: false,
        isSurvival: false,
        isAdventure: true,
        managedAdventure: true,
      }),
      { action: "restore_survival" },
    );

    // Becoming Creative clears flag without forcing Survival
    assert.deepEqual(
      decideAdventureTransition({
        isExempt: true,
        isPendingTransfer: false,
        isInsideZone: true,
        isSurvival: false,
        isAdventure: false,
        managedAdventure: true,
      }),
      { action: "clear_flag" },
    );

    // Promoted to Operator while in managed Adventure restores Survival
    assert.deepEqual(
      decideAdventureTransition({
        isExempt: true,
        isPendingTransfer: false,
        isInsideZone: true,
        isSurvival: false,
        isAdventure: true,
        managedAdventure: true,
      }),
      { action: "restore_survival" },
    );
  });

  it("blocks griefable block interactions while allowing food & potions on terrain blocks", () => {
    assert.equal(isBlockedBlockInteraction("minecraft:chest", ""), true);
    assert.equal(isBlockedBlockInteraction("minecraft:frame", ""), true);
    assert.equal(isBlockedBlockInteraction("minecraft:glow_frame", ""), true);
    assert.equal(isBlockedBlockInteraction("minecraft:oak_sign", ""), true);
    assert.equal(isBlockedBlockInteraction("minecraft:respawn_anchor", ""), true);
    assert.equal(isBlockedBlockInteraction("minecraft:bed", ""), true);
    assert.equal(isBlockedBlockInteraction("minecraft:tnt", ""), true);
    assert.equal(isBlockedBlockInteraction("minecraft:oak_door", ""), true);
    assert.equal(isBlockedBlockInteraction("minecraft:oak_log", "minecraft:diamond_axe"), true);
    assert.equal(isBlockedBlockInteraction("minecraft:dirt", "minecraft:iron_hoe"), true);
    assert.equal(isBlockedBlockInteraction("minecraft:copper_block", "minecraft:honeycomb"), true);
    assert.equal(isBlockedBlockInteraction("minecraft:stone", "minecraft:lava_bucket"), true);
    assert.equal(isBlockedBlockInteraction("minecraft:stone", "minecraft:creeper_spawn_egg"), true);
    assert.equal(isBlockedBlockInteraction("minecraft:stone", "minecraft:end_crystal"), true);
    assert.equal(isBlockedBlockInteraction("minecraft:stone", "minecraft:piston"), true);

    // Harmless food, drinkable potions, milk, and Ender Pearls facing terrain MUST be allowed
    assert.equal(isBlockedBlockInteraction("minecraft:grass_block", "minecraft:cooked_beef"), false);
    assert.equal(isBlockedBlockInteraction("minecraft:stone", "minecraft:golden_apple"), false);
    assert.equal(isBlockedBlockInteraction("minecraft:stone", "minecraft:potion"), false);
    assert.equal(isBlockedBlockInteraction("minecraft:stone", "minecraft:milk_bucket"), false);
    assert.equal(isBlockedBlockInteraction("minecraft:stone", "minecraft:ender_pearl"), false);
  });

  it("blocks fluids/fire/pistons in outer buffer and hazardous itemUse inside zone while keeping Ender Pearls allowed", () => {
    assert.equal(isOuterBufferBlockedItem("minecraft:water_bucket"), true);
    assert.equal(isOuterBufferBlockedItem("minecraft:lava_bucket"), true);
    assert.equal(isOuterBufferBlockedItem("minecraft:powder_snow_bucket"), true);
    assert.equal(isOuterBufferBlockedItem("minecraft:flint_and_steel"), true);
    assert.equal(isOuterBufferBlockedItem("minecraft:fire_charge"), true);
    assert.equal(isOuterBufferBlockedItem("minecraft:piston"), true);
    assert.equal(isOuterBufferBlockedItem("minecraft:sticky_piston"), true);
    assert.equal(isOuterBufferBlockedItem("minecraft:milk_bucket"), false);
    assert.equal(isOuterBufferBlockedItem("minecraft:cooked_beef"), false);

    assert.equal(isProtectedZoneBlockedItemUse("minecraft:splash_potion"), true);
    assert.equal(isProtectedZoneBlockedItemUse("minecraft:lingering_potion"), true);
    assert.equal(isProtectedZoneBlockedItemUse("minecraft:bow"), true);
    assert.equal(isProtectedZoneBlockedItemUse("minecraft:crossbow"), true);
    assert.equal(isProtectedZoneBlockedItemUse("minecraft:trident"), true);
    assert.equal(isProtectedZoneBlockedItemUse("minecraft:wind_charge"), true);
    assert.equal(isProtectedZoneBlockedItemUse("minecraft:fishing_rod"), true);
    assert.equal(isProtectedZoneBlockedItemUse("minecraft:oak_boat"), true);
    assert.equal(isProtectedZoneBlockedItemUse("minecraft:minecart"), true);
    assert.equal(isProtectedZoneBlockedItemUse("minecraft:zombie_spawn_egg"), true);

    assert.equal(isProtectedZoneBlockedItemUse("minecraft:ender_pearl"), false);
    assert.equal(isProtectedZoneBlockedItemUse("minecraft:cooked_beef"), false);
    assert.equal(isProtectedZoneBlockedItemUse("minecraft:potion"), false);
    assert.equal(isProtectedZoneBlockedItemUse("minecraft:milk_bucket"), false);
  });

  it("protects villagers, passive/tamed mobs, armor stands, paintings, boats, and minecarts", () => {
    assert.equal(isBlockedEntityInteraction({ targetTypeId: "minecraft:villager_v2" }), true);
    assert.equal(isBlockedEntityInteraction({ targetTypeId: "minecraft:armor_stand" }), true);
    assert.equal(isBlockedEntityInteraction({ targetTypeId: "minecraft:chest_minecart" }), true);
    assert.equal(isBlockedEntityInteraction({ targetTypeId: "minecraft:oak_boat" }), true);
    assert.equal(
      isBlockedEntityInteraction({ targetTypeId: "minecraft:custom", itemTypeId: "minecraft:lead" }),
      true,
    );

    assert.equal(isProtectedEntityFromDamage({ targetTypeId: "minecraft:painting" }), true);
    assert.equal(isProtectedEntityFromDamage({ targetTypeId: "minecraft:armor_stand" }), true);
    assert.equal(isProtectedEntityFromDamage({ targetTypeId: "minecraft:wolf", isTamed: true }), true);
    assert.equal(
      isProtectedEntityFromDamage({ targetTypeId: "minecraft:zombie", isMonster: true }),
      false,
    );
  });

  it("normalizes and blocks all 16 negative debuffs while allowing positive buffs", () => {
    assert.equal(NEGATIVE_EFFECT_IDS.size, 16);
    for (const id of NEGATIVE_EFFECT_IDS) {
      assert.equal(isNegativeEffect(id), true);
      assert.equal(isNegativeEffect(`minecraft:${id}`), true);
      assert.equal(isNegativeEffect(`MINECRAFT:${id.toUpperCase()}`), true);
    }
    assert.equal(isNegativeEffect("minecraft:speed"), false);
    assert.equal(isNegativeEffect("minecraft:regeneration"), false);
    assert.equal(isNegativeEffect("minecraft:saturation"), false);
  });

  it("validates safe surface columns against build limit, liquids, hazards, and ocean floors", () => {
    assert.equal(HAZARDOUS_SURFACE_BLOCKS.size, 14);
    assert.equal(
      isSafeSurfaceColumn({
        topTypeId: "minecraft:grass_block",
        topIsLiquid: false,
        topY: 70,
        maxHeight: 320,
        above1Exists: true,
        above1IsAir: true,
        above1IsLiquid: false,
        above2Exists: true,
        above2IsAir: true,
        above2IsLiquid: false,
      }),
      true,
    );

    // Build limit guard: topY > maxHeight - 3 must fail
    assert.equal(
      isSafeSurfaceColumn({
        topTypeId: "minecraft:stone",
        topIsLiquid: false,
        topY: 318,
        maxHeight: 320,
        above1Exists: true,
        above1IsAir: true,
        above1IsLiquid: false,
        above2Exists: true,
        above2IsAir: true,
        above2IsLiquid: false,
      }),
      false,
    );

    // Ocean floor (solid top, water above) must fail
    assert.equal(
      isSafeSurfaceColumn({
        topTypeId: "minecraft:sand",
        topIsLiquid: false,
        topY: 45,
        maxHeight: 320,
        above1Exists: true,
        above1IsAir: false,
        above1IsLiquid: true,
        above2Exists: true,
        above2IsAir: false,
        above2IsLiquid: true,
      }),
      false,
    );

    // Hazardous surface block must fail
    for (const hazard of HAZARDOUS_SURFACE_BLOCKS) {
      assert.equal(
        isSafeSurfaceColumn({
          topTypeId: `minecraft:${hazard}`,
          topIsLiquid: false,
          topY: 64,
          maxHeight: 320,
          above1Exists: true,
          above1IsAir: true,
          above1IsLiquid: false,
          above2Exists: true,
          above2IsAir: true,
          above2IsLiquid: false,
        }),
        false,
      );
    }
  });

  it("preserves stronger or long-duration buffs and composes explosion filtering cleanly", () => {
    assert.equal(shouldApplyRollingBuff(null, 1), true);
    assert.equal(shouldApplyRollingBuff({ amplifier: 1, duration: 40 }, 1), true);
    assert.equal(shouldApplyRollingBuff({ amplifier: 2, duration: 40 }, 1), false);
    assert.equal(shouldApplyRollingBuff({ amplifier: 0, duration: 121 }, 1), false);
    assert.equal(shouldApplyRollingBuff({ amplifier: 0, duration: 120 }, 1), true);

    assert.equal(
      decideExplosionAction({ sourceInZone: true, hasSource: true, impactedCount: 5, filteredCount: 5 }),
      "cancel",
    );
    assert.equal(
      decideExplosionAction({ sourceInZone: false, hasSource: false, impactedCount: 5, filteredCount: 0 }),
      "cancel",
    );
    assert.equal(
      decideExplosionAction({ sourceInZone: false, hasSource: true, impactedCount: 5, filteredCount: 2 }),
      "filter",
    );
    assert.equal(
      decideExplosionAction({ sourceInZone: false, hasSource: true, impactedCount: 0, filteredCount: 0 }),
      "allow",
    );
    assert.equal(
      decideExplosionAction({ sourceInZone: false, hasSource: true, impactedCount: 5, filteredCount: 5 }),
      "allow",
    );
  });

  it("formats mobile-safe HUD lines and concise welcome tips per dimension", () => {
    assert.equal(formatZoneHudMessage(OVERWORLD_ID, 142), "Spawn Safe | 142m | /sp:rtp - /sp:unstuck");
    assert.equal(formatZoneHudMessage(NETHER_ID, 28), "Nether Safe | 28m | /sp:spawn");
    assert.match(formatWelcomeTip(OVERWORLD_ID, 500), /\/sp:rtp.*\/sp:unstuck.*\/sp:spawn/);
    assert.match(formatWelcomeTip(NETHER_ID, 64), /\/sp:spawn.*\/sp:unstuck/);
  });
});

describe("spawn-protection manifest & static guard audit", () => {
  it("pins stable @minecraft/server >= 2.6.0 with zero beta modules and cheatsRequired: false", () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(PACK_BP_DIR, "manifest.json"), "utf8"));
    const serverDep = manifest.dependencies.find((d) => d.module_name === "@minecraft/server");
    assert.ok(serverDep, "must declare @minecraft/server dependency");
    assert.equal(serverDep.version.toLowerCase().includes("beta"), false);
    const [major, minor] = serverDep.version.split(".").map(Number);
    assert.ok(major > 2 || (major === 2 && minor >= 6), `Expected >= 2.6.0, got ${serverDep.version}`);

    const commandsSrc = fs.readFileSync(
      path.join(PACK_BP_DIR, "scripts/runtime/commands.js"),
      "utf8",
    );
    assert.equal((commandsSrc.match(/^\s+cheatsRequired:\s*false,/gm) ?? []).length, 3);
    assert.ok(commandsSrc.includes("instanceof Player"));
  });
});
