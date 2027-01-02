import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { validatePngFile } from "../../tools/checks/xref.mjs";
import { CONFIG } from "../../packs/spawn-protection/bp/scripts/config.js";
import {
  DEFAULT_SPAWN_Y_SENTINEL,
  HOSTILE_SWEEP_MERGE_DISTANCE,
  NETHER_ID,
  NETHER_UNSTUCK_MAX_BLOCK_READS,
  NETHER_UNSTUCK_PRIORITY_Y_RADIUS,
  OVERWORLD_ID,
  THE_END_ID,
  chebyshevDistance,
  clusterPlayersZeroMiss,
  computeBorderParticlePoints,
  computeEffectiveRtpBounds,
  computeSingleChunkBounds,
  evaluateZonePosition,
  generateBoundedZoneSpiral,
  generateExpandingYWindow,
  generateSpiralOffsets,
  isTrustedSpawnY,
  offsetLocationByBlockFace,
  resolveDimensionCenter,
  resolveSafeFallbackSpawnY,
  sampleRtpCoordinate,
  scanNetherRescueColumns,
} from "../../packs/spawn-protection/bp/scripts/core/zoneMath.js";
import {
  ACTIONBAR_ENTER_NETHER,
  ACTIONBAR_ENTER_OVERWORLD,
  ACTIONBAR_EXIT,
  HAZARDOUS_SURFACE_BLOCKS,
  NEGATIVE_EFFECT_IDS,
  PREFIX_SHORT,
  PREFIX_WELCOME,
  SAFE_NON_PLACING_ITEMS,
  SAFE_UTILITY_BLOCKS,
  SP_DIMENSION_ENUM,
  SP_HELP_TOPICS,
  SessionWelcomeTracker,
  decideAdventureTransition,
  decideExplosionAction,
  evaluateActionbarHud,
  formatDistanceActionbar,
  formatEnterActionbar,
  formatJoinGuidePart1,
  formatJoinGuidePart2,
  isAdventureGameMode,
  isBlockedBlockInteraction,
  isBlockedEntityInteraction,
  isExemptPlayerState,
  isNegativeEffect,
  isOuterBufferBlockedItem,
  isProtectedEntityFromDamage,
  isProtectedZoneBlockedItemUse,
  isSafeNetherFloorColumn,
  isSafeNonPlacingItem,
  isSafeSurfaceColumn,
  isSafeUtilityBlock,
  isSurvivalGameMode,
  normalizeGameMode,
  shouldApplyRollingBuff,
  shouldCancelBlockInteraction,
  shouldGrantEntryBuffs,
  shouldRefreshSpawnBuff,
} from "../../packs/spawn-protection/bp/scripts/core/protectionRules.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PACK_ROOT_DIR = path.resolve(__dirname, "../../packs/spawn-protection");
const PACK_BP_DIR = path.join(PACK_ROOT_DIR, "bp");
const PACK_RP_DIR = path.join(PACK_ROOT_DIR, "rp");

function walkFiles(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...walkFiles(full));
    } else if (entry.isFile()) {
      out.push(full);
    }
  }
  return out;
}

describe("spawn-protection config.js defaults", () => {
  it("declares locked per-dimension defaults, 30s/20s buffs, HUD, join guide, dual border, and split spawn/unstuck", () => {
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
    assert.equal(CONFIG.buffs.refreshIntervalTicks, 400);
    assert.equal(CONFIG.buffs.entryCooldownTicks, 400);
    assert.equal(CONFIG.buffs.refreshThresholdTicks, 420);
    assert.equal(CONFIG.buffs.durationTicks, 600);
    assert.equal(CONFIG.buffs.showParticles, false);
    assert.deepEqual(CONFIG.buffs.effects, [
      { id: "minecraft:speed", amplifier: 1 },
      { id: "minecraft:regeneration", amplifier: 0 },
      { id: "minecraft:saturation", amplifier: 0 },
    ]);

    assert.equal(CONFIG.hud.enabled, true);
    assert.equal(CONFIG.hud.enterHoldTicks, 50);
    assert.equal(CONFIG.hud.keepaliveTicks, 20);

    assert.equal(CONFIG.joinGuide.enabled, true);
    assert.equal(CONFIG.joinGuide.firstDelayTicks, 80);
    assert.equal(CONFIG.joinGuide.secondDelayTicks, 120);

    assert.equal(CONFIG.visualBorder.enabled, true);
    assert.equal(CONFIG.visualBorder.viewDistance, 12);
    assert.equal(CONFIG.visualBorder.particleId, "ishisp:border_marker");
    assert.equal(CONFIG.visualBorder.intervalTicks, 20);
    assert.equal(CONFIG.visualBorder.primaryMaxParticles, 36);
    assert.equal(CONFIG.visualBorder.primarySpacing, 3.0);
    assert.equal(CONFIG.visualBorder.primaryHalfSpan, 14);
    assert.deepEqual(CONFIG.visualBorder.primaryRowOffsets, [0.5, 2.8, 5.1]);
    assert.equal(CONFIG.visualBorder.dualFallbackEnabled, false);
    assert.equal(CONFIG.visualBorder.fallbackParticleId, "minecraft:rising_border_dust_particle");
    assert.equal(CONFIG.visualBorder.fallbackIntervalTicks, 14);
    assert.equal(CONFIG.visualBorder.fallbackMaxParticles, 16);
    assert.equal(CONFIG.visualBorder.fallbackSpacing, 4.0);
    assert.equal(CONFIG.visualBorder.fallbackHalfSpan, 12);
    assert.deepEqual(CONFIG.visualBorder.fallbackRowOffsets, [1.0, 3.5]);

    assert.equal(CONFIG.guidance.denyMessageCooldownTicks, 40);

    assert.equal(CONFIG.spawn.enabled, true);
    assert.equal(CONFIG.spawn.spawnCooldownSeconds, 30);
    assert.equal(CONFIG.spawn.protectedZoneOnly, true);
    assert.equal(CONFIG.spawn.chunkWaitTimeoutTicks, 80);
    assert.equal(CONFIG.spawn.spiralSearchRadius, 8);

    assert.equal(CONFIG.unstuck.enabled, true);
    assert.equal(CONFIG.unstuck.unstuckCooldownSeconds, 15);
    assert.equal(CONFIG.unstuck.protectedZoneOnly, true);
    assert.equal(CONFIG.unstuck.overworldSearchRadius, 16);
    assert.equal(CONFIG.unstuck.netherSearchRadius, 8);
    assert.equal(CONFIG.unstuck.netherMinY, 32);
    assert.equal(CONFIG.unstuck.netherMaxY, 120);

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
  it("offsets block locations accurately across all 6 faces case-insensitively", () => {
    const base = { x: 501, y: 64, z: 10 };
    assert.deepEqual(offsetLocationByBlockFace(base, "Up"), { x: 501, y: 65, z: 10 });
    assert.deepEqual(offsetLocationByBlockFace(base, "down"), { x: 501, y: 63, z: 10 });
    assert.deepEqual(offsetLocationByBlockFace(base, "NORTH"), { x: 501, y: 64, z: 9 });
    assert.deepEqual(offsetLocationByBlockFace(base, "South"), { x: 501, y: 64, z: 11 });
    assert.deepEqual(offsetLocationByBlockFace(base, "east"), { x: 502, y: 64, z: 10 });
    assert.deepEqual(offsetLocationByBlockFace(base, "West"), { x: 500, y: 64, z: 10 });
    assert.deepEqual(offsetLocationByBlockFace(base, "unknown"), { x: 501, y: 64, z: 10 });
    assert.deepEqual(offsetLocationByBlockFace(base, null), { x: 501, y: 64, z: 10 });
  });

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

  it("generates bounded local unstuck spirals clamped strictly inside zone and Nether Y windows never reaching >= 127", () => {
    const offsets = generateSpiralOffsets(2);
    assert.equal(offsets.length, 24);
    assert.equal(offsets.some((o) => o.dx === 0 && o.dz === 0), false);

    // Near the Nether border (60, 0) with radius 64 and search radius 12 -> all candidates <= 64
    const bounded = generateBoundedZoneSpiral({ x: 60, z: 0 }, 12, { x: 0, z: 0 }, 64);
    assert.ok(bounded.length > 0);
    assert.deepEqual(bounded[0], { x: 60, z: 0 });
    for (const pt of bounded) {
      assert.ok(chebyshevDistance(pt, { x: 0, z: 0 }) <= 64, `Out of zone: ${JSON.stringify(pt)}`);
    }

    // Expanding Y window in Nether [32, 120] never yields y >= 127 even if player starts high
    const highWindow = generateExpandingYWindow(126, 32, 120);
    assert.equal(highWindow[0], 120);
    assert.equal(highWindow.length, 120 - 32 + 1);
    assert.equal(highWindow.every((y) => y >= 32 && y <= 120), true);
    assert.equal(highWindow.some((y) => y >= 127), false);

    const midWindow = generateExpandingYWindow(64, 32, 120);
    assert.deepEqual(midWindow.slice(0, 5), [64, 65, 63, 66, 62]);
  });

  it("builds structured, corner-deduplicated border wall grids strictly capped for primary RP (3 rows, <=36) and vanilla fallback (2 rows, <=16)", () => {
    const farPoints = computeBorderParticlePoints({
      location: { x: 100, y: 70, z: 100 },
      center: { x: 0, z: 0 },
      radius: 500,
      viewDistance: 28,
      maxParticles: 36,
      spacing: 3.0,
      halfSpan: 14,
      rowOffsets: [0.5, 2.8, 5.1],
    });
    assert.equal(farPoints.length, 0);

    // Triggers at 26 blocks from border (within 28-block viewDistance) with 3 vertical rows (70.5, 72.8, 75.1)
    const wallPoints = computeBorderParticlePoints({
      location: { x: 474, y: 70, z: 10 },
      center: { x: 0, z: 0 },
      radius: 500,
      viewDistance: 28,
      maxParticles: 36,
      spacing: 3.0,
      halfSpan: 14,
      rowOffsets: [0.5, 2.8, 5.1],
    });
    assert.ok(wallPoints.length > 0 && wallPoints.length <= 36);
    const distinctRows = new Set(wallPoints.map((pt) => pt.y));
    assert.deepEqual([...distinctRows].sort((a, b) => a - b), [70.5, 72.8, 75.1]);
    for (const pt of wallPoints) {
      assert.equal(pt.x, 500.5);
      assert.ok(pt.z >= -4 && pt.z <= 24);
    }

    // Corner near (500, 500): deduplicated at corner and strictly <= 36 for primary
    const cornerPrimary = computeBorderParticlePoints({
      location: { x: 498, y: 70, z: 498 },
      center: { x: 0, z: 0 },
      radius: 500,
      viewDistance: 28,
      maxParticles: 36,
      spacing: 3.0,
      halfSpan: 14,
      rowOffsets: [0.5, 2.8, 5.1],
    });
    assert.ok(cornerPrimary.length > 0 && cornerPrimary.length <= 36);
    const keys = new Set(cornerPrimary.map((p) => `${p.x.toFixed(2)},${p.y.toFixed(2)},${p.z.toFixed(2)}`));
    assert.equal(keys.size, cornerPrimary.length, "corner points must be deduplicated");
    assert.ok(cornerPrimary.some((p) => p.x === 500.5), "should include +X face");
    assert.ok(cornerPrimary.some((p) => p.z === 500.5), "should include +Z face");

    // Vanilla fallback: sparse 4.0 spacing, +/-12 span, 2 rows (71.0, 73.5), capped <= 16
    const cornerFallback = computeBorderParticlePoints({
      location: { x: 498, y: 70, z: 498 },
      center: { x: 0, z: 0 },
      radius: 500,
      viewDistance: 28,
      maxParticles: 16,
      spacing: 4.0,
      halfSpan: 12,
      rowOffsets: [1.0, 3.5],
    });
    assert.ok(cornerFallback.length > 0 && cornerFallback.length <= 16);
    for (const pt of cornerFallback) {
      assert.ok(pt.y === 71 || pt.y === 73.5);
    }

    // Outside-approach visibility: players at 501..528 see the border wall; 529 does not
    for (const outsideX of [501, 515, 528]) {
      const zInfo = evaluateZonePosition({
        dimensionId: OVERWORLD_ID,
        location: { x: outsideX, z: 0 },
        config: CONFIG,
        defaultSpawn: { x: 0, y: 32767, z: 0 },
      });
      assert.equal(zInfo.inside, false);
      assert.ok(zInfo.distanceToEdge <= 28, `Expected x=${outsideX} within 28 blocks of border`);
      const pts = computeBorderParticlePoints({
        location: { x: outsideX, y: 70, z: 0 },
        center: { x: 0, z: 0 },
        radius: 500,
        viewDistance: 28,
        maxParticles: 36,
        spacing: 3.0,
        halfSpan: 14,
        rowOffsets: [0.5, 2.8, 5.1],
      });
      assert.ok(pts.length > 0 && pts.length <= 36, `Expected border wall points for outside x=${outsideX}`);
    }
    const farOutsideZone = evaluateZonePosition({
      dimensionId: OVERWORLD_ID,
      location: { x: 529, z: 0 },
      config: CONFIG,
      defaultSpawn: { x: 0, y: 32767, z: 0 },
    });
    assert.equal(farOutsideZone.distanceToEdge, 29);
    assert.equal(
      computeBorderParticlePoints({
        location: { x: 529, y: 70, z: 0 },
        center: { x: 0, z: 0 },
        radius: 500,
        viewDistance: 28,
        maxParticles: 36,
      }).length,
      0,
    );
  });

  it("caps Nether /sp:unstuck getBlock reads at <= 400 with 3-slot sliding cache, zero duplicate reads, and +/-16 Y priority", () => {
    assert.equal(NETHER_UNSTUCK_MAX_BLOCK_READS, 400);
    assert.equal(NETHER_UNSTUCK_PRIORITY_Y_RADIUS, 16);

    // Worst-case all-lava Nether: must cap strictly at <= 400 reads and read each (x, y, z) at most once
    const visitedWorst = new Set();
    const worst = scanNetherRescueColumns({
      origin: { x: 0, y: 70, z: 0 },
      zoneCenter: { x: 0, z: 0 },
      zoneRadius: 64,
      searchRadius: CONFIG.unstuck.netherSearchRadius,
      minY: CONFIG.unstuck.netherMinY,
      maxY: CONFIG.unstuck.netherMaxY,
      isChunkLoaded: () => true,
      readBlock: (x, y, z) => {
        const key = `${x},${y},${z}`;
        assert.equal(visitedWorst.has(key), false, `Duplicate getBlock read at ${key}`);
        visitedWorst.add(key);
        return { typeId: "minecraft:lava", isAir: false, isLiquid: true };
      },
      isSafeFloor: isSafeNetherFloorColumn,
    });
    assert.equal(worst.spot, null);
    assert.equal(worst.exhausted, true);
    assert.equal(worst.blockReads, 400);
    assert.equal(visitedWorst.size, 400);

    // Priority +/-16 Y window: safe platform at (1, 72, 0) found in Pass 1 before scanning y=32
    const visitedPrio = new Set();
    const prio = scanNetherRescueColumns({
      origin: { x: 0, y: 70, z: 0 },
      zoneCenter: { x: 0, z: 0 },
      zoneRadius: 64,
      searchRadius: CONFIG.unstuck.netherSearchRadius,
      minY: 32,
      maxY: 120,
      isChunkLoaded: () => true,
      readBlock: (x, y, z) => {
        const key = `${x},${y},${z}`;
        assert.equal(visitedPrio.has(key), false, `Duplicate getBlock read at ${key}`);
        visitedPrio.add(key);
        if (x === 1 && z === 0 && y === 72) {
          return { typeId: "minecraft:netherrack", isAir: false, isLiquid: false };
        }
        if (x === 1 && z === 0 && (y === 73 || y === 74)) {
          return { typeId: "minecraft:air", isAir: true, isLiquid: false };
        }
        return { typeId: "minecraft:netherrack", isAir: false, isLiquid: false };
      },
      isSafeFloor: isSafeNetherFloorColumn,
    });
    assert.deepEqual(prio.spot, { x: 1, y: 73, z: 0 });
    assert.equal(prio.exhausted, false);
    assert.ok(prio.blockReads <= 400);

    // Pass 2 fallback outside +/-16 Y (searchRadius=0 so Pass 2 is reached cleanly within cap) with zero duplicate reads
    const visitedPass2 = new Set();
    const pass2 = scanNetherRescueColumns({
      origin: { x: 0, y: 80, z: 0 },
      zoneCenter: { x: 0, z: 0 },
      zoneRadius: 64,
      searchRadius: 0,
      minY: 32,
      maxY: 120,
      isChunkLoaded: () => true,
      readBlock: (x, y, z) => {
        const key = `${x},${y},${z}`;
        assert.equal(visitedPass2.has(key), false, `Duplicate getBlock read at ${key}`);
        visitedPass2.add(key);
        if (x === 0 && z === 0 && y === 40) {
          return { typeId: "minecraft:netherrack", isAir: false, isLiquid: false };
        }
        if (x === 0 && z === 0 && (y === 41 || y === 42)) {
          return { typeId: "minecraft:air", isAir: true, isLiquid: false };
        }
        return { typeId: "minecraft:netherrack", isAir: false, isLiquid: false };
      },
      isSafeFloor: isSafeNetherFloorColumn,
    });
    assert.deepEqual(pass2.spot, { x: 0, y: 41, z: 0 });
    assert.equal(pass2.exhausted, false);
    assert.ok(pass2.blockReads <= 120);
  });

  it("clusters hostile-sweep players with zero misses across 500 randomized layouts and separates dimensions", () => {
    assert.equal(HOSTILE_SWEEP_MERGE_DISTANCE, 24);

    // Players at identical coords in different dimensions MUST NOT merge
    const crossDim = clusterPlayersZeroMiss([
      { dimId: OVERWORLD_ID, x: 0, y: 64, z: 0 },
      { dimId: NETHER_ID, x: 0, y: 64, z: 0 },
    ]);
    assert.equal(crossDim.length, 2);

    // 500 randomized 8-player + 100-mob layouts with R=64, D_merge=24
    let seed = 0x77b0cafe;
    const rng = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 0x100000000;
    };
    const distSq = (a, b) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2 + (a.z - b.z) ** 2;
    const R = 64;
    const rSq = R * R;

    for (let trial = 0; trial < 500; trial++) {
      const players = Array.from({ length: 8 }, (_, i) => ({
        dimId: i < 6 ? OVERWORLD_ID : NETHER_ID,
        x: (rng() - 0.5) * 140,
        y: 30 + rng() * 60,
        z: (rng() - 0.5) * 140,
      }));
      const mobs = Array.from({ length: 100 }, (_, i) => ({
        id: `h_${i}`,
        dimId: i < 75 ? OVERWORLD_ID : NETHER_ID,
        x: (rng() - 0.5) * 200,
        y: 20 + rng() * 80,
        z: (rng() - 0.5) * 200,
      }));

      const naive = new Set();
      for (const p of players) {
        for (const m of mobs) {
          if (m.dimId === p.dimId && distSq(m, p) <= rSq) naive.add(m.id);
        }
      }

      const clusters = clusterPlayersZeroMiss(players, HOSTILE_SWEEP_MERGE_DISTANCE);
      const clustered = new Set();
      for (const c of clusters) {
        const qR = R + Math.ceil(c.maxOffset);
        const qRSq = qR * qR;
        for (const m of mobs) {
          if (m.dimId !== c.anchor.dimId) continue;
          if (distSq(m, c.anchor) > qRSq) continue;
          if (c.members.some((p) => distSq(m, p) <= rSq)) {
            clustered.add(m.id);
          }
        }
      }

      assert.deepEqual([...clustered].sort(), [...naive].sort(), `Spawn Protection clustering mismatch on trial ${trial}`);
    }
  });
});

describe("spawn-protection core/protectionRules.js", () => {
  it("normalizes GameMode case-insensitively and recognizes Operator, Creative, and Spectator exemptions", () => {
    assert.equal(normalizeGameMode("Survival"), "survival");
    assert.equal(normalizeGameMode("  ADVENTURE "), "adventure");
    assert.equal(isSurvivalGameMode("survival"), true);
    assert.equal(isSurvivalGameMode("Survival"), true);
    assert.equal(isSurvivalGameMode("SURVIVAL"), true);
    assert.equal(isSurvivalGameMode("Adventure"), false);
    assert.equal(isAdventureGameMode("adventure"), true);
    assert.equal(isAdventureGameMode("Adventure"), true);
    assert.equal(isAdventureGameMode("Survival"), false);

    assert.equal(isExemptPlayerState(2, "Survival"), true);
    assert.equal(isExemptPlayerState("operator", "survival"), true);
    assert.equal(isExemptPlayerState(1, "Creative"), true);
    assert.equal(isExemptPlayerState(1, "creative"), true);
    assert.equal(isExemptPlayerState(1, "SPECTATOR"), true);
    assert.equal(isExemptPlayerState(1, "Survival"), false);
    assert.equal(isExemptPlayerState(1, "survival"), false);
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

  it("blocks all block placement, cross-border 501->500 placement, sneak-clicks on utility blocks, and griefable blocks while allowing safe allowlists", () => {
    // Default-deny blocks ALL placeable blocks and tools inside spawn
    for (const item of [
      "minecraft:dirt",
      "minecraft:cobblestone",
      "minecraft:oak_planks",
      "minecraft:torch",
      "minecraft:chest",
      "minecraft:water_bucket",
      "minecraft:lava_bucket",
      "minecraft:powder_snow_bucket",
      "minecraft:creeper_spawn_egg",
      "minecraft:oak_boat",
      "minecraft:minecart",
      "minecraft:armor_stand",
      "minecraft:end_crystal",
      "minecraft:flint_and_steel",
      "minecraft:fire_charge",
      "minecraft:bone_meal",
      "minecraft:red_dye",
      "minecraft:honeycomb",
      "minecraft:diamond_axe",
      "minecraft:iron_shovel",
      "minecraft:stone_hoe",
      "minecraft:piston",
    ]) {
      assert.equal(
        isBlockedBlockInteraction("minecraft:stone", item),
        true,
        `Expected ${item} to be blocked inside spawn`,
      );
      assert.equal(isSafeNonPlacingItem(item), false, `${item} must NEVER be in safe allowlist`);
    }

    // Cross-border placement (standing outside at 501 clicking West face -> adjacent cell 500 inside spawn)
    const clicked = { x: 501, y: 64, z: 0 };
    const adjacent = offsetLocationByBlockFace(clicked, "West");
    assert.deepEqual(adjacent, { x: 500, y: 64, z: 0 });
    const clickedZone = evaluateZonePosition({
      dimensionId: OVERWORLD_ID,
      location: clicked,
      config: CONFIG,
    });
    const adjacentZone = evaluateZonePosition({
      dimensionId: OVERWORLD_ID,
      location: adjacent,
      config: CONFIG,
    });
    assert.equal(clickedZone.inside, false);
    assert.equal(adjacentZone.inside, true);

    assert.deepEqual(
      shouldCancelBlockInteraction({
        blockTypeId: "minecraft:stone",
        itemTypeId: "minecraft:cobblestone",
        isSneaking: false,
        blockInside: clickedZone.inside,
        adjacentInside: adjacentZone.inside,
        blockInOuterBuffer: clickedZone.inOuterBuffer,
        adjacentInOuterBuffer: adjacentZone.inOuterBuffer,
      }),
      { cancel: true, reason: "zone" },
    );

    // Eating food while looking across the border is allowed
    assert.deepEqual(
      shouldCancelBlockInteraction({
        blockTypeId: "minecraft:stone",
        itemTypeId: "minecraft:cooked_beef",
        isSneaking: false,
        blockInside: false,
        adjacentInside: true,
        blockInOuterBuffer: true,
        adjacentInOuterBuffer: false,
      }),
      { cancel: false, reason: null },
    );

    // Empty-hand terrain taps inside spawn are allowed (no false-positive deny spam)
    for (const terrainBlock of ["minecraft:grass_block", "minecraft:stone", "minecraft:dirt", "minecraft:oak_planks"]) {
      assert.equal(
        isBlockedBlockInteraction(terrainBlock, ""),
        false,
        `Empty-hand tap on non-griefable ${terrainBlock} inside spawn must not cancel`,
      );
      assert.equal(
        isBlockedBlockInteraction(terrainBlock, undefined),
        false,
        `Undefined-item empty-hand tap on ${terrainBlock} inside spawn must not cancel`,
      );
    }

    // Griefable blocks inside spawn are blocked even when holding safe food or empty-handed
    for (const block of [
      "minecraft:chest",
      "minecraft:frame",
      "minecraft:glow_frame",
      "minecraft:oak_sign",
      "minecraft:respawn_anchor",
      "minecraft:bed",
      "minecraft:tnt",
      "minecraft:oak_door",
    ]) {
      assert.equal(isBlockedBlockInteraction(block, ""), true);
      assert.equal(isBlockedBlockInteraction(block, "minecraft:cooked_beef"), true);
    }

    // Safe non-container utility blocks are allowed ONLY when NOT sneaking
    for (const utilBlock of SAFE_UTILITY_BLOCKS) {
      assert.equal(isSafeUtilityBlock(`minecraft:${utilBlock}`), true);
      assert.equal(
        isBlockedBlockInteraction(`minecraft:${utilBlock}`, "minecraft:cobblestone", false),
        false,
        `Non-sneaking click on ${utilBlock} should be allowed`,
      );
      assert.equal(
        isBlockedBlockInteraction(`minecraft:${utilBlock}`, "minecraft:cobblestone", true),
        true,
        `Sneak-clicking ${utilBlock} with a block attempts placement and MUST be cancelled`,
      );
    }

    // Safe non-placing item allowlist works on non-griefable terrain blocks
    for (const safeItem of [
      "minecraft:cooked_beef",
      "minecraft:golden_apple",
      "minecraft:potion",
      "minecraft:milk_bucket",
      "minecraft:ender_pearl",
      "minecraft:bow",
      "minecraft:crossbow",
      "minecraft:trident",
      "minecraft:shield",
      "minecraft:fishing_rod",
      "minecraft:spyglass",
      "minecraft:goat_horn",
      "minecraft:compass",
      "minecraft:clock",
      "minecraft:empty_map",
      "minecraft:filled_map",
    ]) {
      assert.equal(SAFE_NON_PLACING_ITEMS.has(safeItem.replace("minecraft:", "")), true);
      assert.equal(
        isBlockedBlockInteraction("minecraft:grass_block", safeItem),
        false,
        `Expected safe non-placing item ${safeItem} to be allowed on terrain`,
      );
    }

    // Outer-buffer protection remains intact for fluids, fire, and pistons
    assert.deepEqual(
      shouldCancelBlockInteraction({
        blockTypeId: "minecraft:stone",
        itemTypeId: "minecraft:lava_bucket",
        isSneaking: false,
        blockInside: false,
        adjacentInside: false,
        blockInOuterBuffer: true,
        adjacentInOuterBuffer: false,
      }),
      { cancel: true, reason: "outer_buffer" },
    );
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

  it("validates safe surface columns and Nether-roof-safe floor columns", () => {
    assert.equal(HAZARDOUS_SURFACE_BLOCKS.size, 16);
    for (const hazard of [
      "minecraft:brittle_ice",
      "minecraft:icicle",
      "minecraft:pointed_dripstone",
      "minecraft:powder_snow",
      "minecraft:wither_rose",
    ]) {
      assert.equal(
        isSafeSurfaceColumn({
          topTypeId: hazard,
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
        false,
        `${hazard} must be rejected as an unsafe RTP landing surface`,
      );
    }
    for (const borderHazard of ["minecraft:slime", "minecraft:honey_block", "minecraft:brittle_ice"]) {
      assert.equal(isOuterBufferBlockedItem(borderHazard), true, `${borderHazard} must be blocked in outer buffer`);
    }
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

    // Nether floor checks: safe netherrack at y=64 passes; lava/magma/roof y=127 fails
    assert.equal(
      isSafeNetherFloorColumn({
        floorTypeId: "minecraft:netherrack",
        floorIsAir: false,
        floorIsLiquid: false,
        floorY: 64,
        above1Exists: true,
        above1IsAir: true,
        above1IsLiquid: false,
        above2Exists: true,
        above2IsAir: true,
        above2IsLiquid: false,
      }),
      true,
    );
    assert.equal(
      isSafeNetherFloorColumn({
        floorTypeId: "minecraft:bedrock",
        floorIsAir: false,
        floorIsLiquid: false,
        floorY: 127,
        above1Exists: true,
        above1IsAir: true,
        above1IsLiquid: false,
        above2Exists: true,
        above2IsAir: true,
        above2IsLiquid: false,
      }),
      false,
    );
    assert.equal(
      isSafeNetherFloorColumn({
        floorTypeId: "minecraft:magma",
        floorIsAir: false,
        floorIsLiquid: false,
        floorY: 50,
        above1Exists: true,
        above1IsAir: true,
        above1IsLiquid: false,
        above2Exists: true,
        above2IsAir: true,
        above2IsLiquid: false,
      }),
      false,
    );
  });

  it("preserves stronger or > 600-tick buffs, enforces entry bounce/milk rules and 420-tick refresh threshold, and composes explosion filtering cleanly", () => {
    assert.equal(shouldApplyRollingBuff(null, 1, 600), true);
    assert.equal(shouldApplyRollingBuff({ amplifier: 1, duration: 200 }, 1, 600), true);
    assert.equal(shouldApplyRollingBuff({ amplifier: 1, duration: 600 }, 1, 600), true);
    assert.equal(shouldApplyRollingBuff({ amplifier: 1, duration: 601 }, 1, 600), false);
    assert.equal(shouldApplyRollingBuff({ amplifier: 2, duration: 100 }, 1, 600), false);

    // Entry buff decision: first entry allowed
    assert.equal(
      shouldGrantEntryBuffs({
        currentTick: 100,
        lastEntryBuffTick: null,
        cooldownTicks: 400,
        hasAllSpawnBuffs: false,
      }),
      true,
    );
    // Border bounce < 20s (400 ticks) while still holding all buffs -> blocked
    assert.equal(
      shouldGrantEntryBuffs({
        currentTick: 499,
        lastEntryBuffTick: 100,
        cooldownTicks: 400,
        hasAllSpawnBuffs: true,
      }),
      false,
    );
    // Border bounce >= 20s (400 ticks) -> allowed
    assert.equal(
      shouldGrantEntryBuffs({
        currentTick: 500,
        lastEntryBuffTick: 100,
        cooldownTicks: 400,
        hasAllSpawnBuffs: true,
      }),
      true,
    );
    // Milk-cleared re-entry (< 20s) -> allowed immediately, then subsequent bounce throttled
    assert.equal(
      shouldGrantEntryBuffs({
        currentTick: 150,
        lastEntryBuffTick: 100,
        cooldownTicks: 400,
        hasAllSpawnBuffs: false,
      }),
      true,
    );
    assert.equal(
      shouldGrantEntryBuffs({
        currentTick: 200,
        lastEntryBuffTick: 150,
        cooldownTicks: 400,
        hasAllSpawnBuffs: true,
      }),
      false,
    );

    // Global 400-tick refresh threshold (<= 420 refreshed, > 420 skipped, stronger preserved, missing refreshed)
    assert.equal(
      shouldRefreshSpawnBuff({
        existingAmplifier: null,
        existingDuration: null,
        desiredAmplifier: 1,
        refreshThresholdTicks: 420,
      }),
      true,
    );
    assert.equal(
      shouldRefreshSpawnBuff({
        existingAmplifier: 1,
        existingDuration: 420,
        desiredAmplifier: 1,
        refreshThresholdTicks: 420,
      }),
      true,
    );
    assert.equal(
      shouldRefreshSpawnBuff({
        existingAmplifier: 1,
        existingDuration: 421,
        desiredAmplifier: 1,
        refreshThresholdTicks: 420,
      }),
      false,
    );
    assert.equal(
      shouldRefreshSpawnBuff({
        existingAmplifier: 2,
        existingDuration: 100,
        desiredAmplifier: 1,
        refreshThresholdTicks: 420,
      }),
      false,
    );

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
      decideExplosionAction({ sourceInZone: false, hasSource: true, impactedCount: 5, filteredCount: 5 }),
      "allow",
    );
  });

  it("drives the 3-phase hotbar Actionbar state machine (enter -> <dist>m -> one-shot exit) and staggered join guide", () => {
    assert.equal(formatEnterActionbar(OVERWORLD_ID), ACTIONBAR_ENTER_OVERWORLD);
    assert.equal(formatEnterActionbar(NETHER_ID), ACTIONBAR_ENTER_NETHER);
    assert.equal(formatDistanceActionbar(142), "\u00a77Border: \u00a7e142m");
    assert.equal(ACTIONBAR_EXIT, "\u00a76\u00a7lWilderness \u00a78| \u00a77Building Enabled");

    // Phase 1: Enter at tick 100 (held until tick 150)
    const r1 = evaluateActionbarHud({
      hudEnabled: true,
      isPendingTransfer: false,
      dimensionId: OVERWORLD_ID,
      inZone: true,
      justEntered: true,
      justExited: false,
      distanceToExit: 450,
      nowTick: 100,
    });
    assert.equal(r1.send, true);
    assert.equal(r1.text, "\u00a7a\u00a7lSpawn Protected");
    assert.equal(r1.nextState.phase, "enter");
    assert.equal(r1.nextState.enterUntilTick, 150);

    // Tick 105: still in enter hold, before 20-tick keepalive -> no duplicate send
    const r2 = evaluateActionbarHud({
      hudEnabled: true,
      isPendingTransfer: false,
      dimensionId: OVERWORLD_ID,
      inZone: true,
      justEntered: false,
      justExited: false,
      distanceToExit: 448,
      nowTick: 105,
      prevState: r1.nextState,
    });
    assert.equal(r2.send, false);
    assert.equal(r2.nextState.phase, "enter");

    // Tick 150: enter hold expires -> Phase 2 border distance
    const r3 = evaluateActionbarHud({
      hudEnabled: true,
      isPendingTransfer: false,
      dimensionId: OVERWORLD_ID,
      inZone: true,
      justEntered: false,
      justExited: false,
      distanceToExit: 320,
      nowTick: 150,
      prevState: r2.nextState,
    });
    assert.equal(r3.send, true);
    assert.equal(r3.text, "\u00a77Border: \u00a7e320m");
    assert.equal(r3.nextState.phase, "distance");

    // Tick 155: unchanged distance before keepalive -> silent
    const r4 = evaluateActionbarHud({
      hudEnabled: true,
      isPendingTransfer: false,
      dimensionId: OVERWORLD_ID,
      inZone: true,
      justEntered: false,
      justExited: false,
      distanceToExit: 320,
      nowTick: 155,
      prevState: r3.nextState,
    });
    assert.equal(r4.send, false);

    // Tick 160: distance changes -> immediate update
    const r5 = evaluateActionbarHud({
      hudEnabled: true,
      isPendingTransfer: false,
      dimensionId: OVERWORLD_ID,
      inZone: true,
      justEntered: false,
      justExited: false,
      distanceToExit: 315,
      nowTick: 160,
      prevState: r4.nextState,
    });
    assert.equal(r5.send, true);
    assert.equal(r5.text, "\u00a77Border: \u00a7e315m");

    // Tick 180: same distance at 20-tick keepalive -> refresh
    const r6 = evaluateActionbarHud({
      hudEnabled: true,
      isPendingTransfer: false,
      dimensionId: OVERWORLD_ID,
      inZone: true,
      justEntered: false,
      justExited: false,
      distanceToExit: 315,
      nowTick: 180,
      prevState: r5.nextState,
    });
    assert.equal(r6.send, true);
    assert.equal(r6.text, "\u00a77Border: \u00a7e315m");

    // Suppressed during pending RTP sky-hold
    const rPending = evaluateActionbarHud({
      hudEnabled: true,
      isPendingTransfer: true,
      dimensionId: OVERWORLD_ID,
      inZone: true,
      justEntered: false,
      justExited: false,
      distanceToExit: 100,
      nowTick: 200,
      prevState: r6.nextState,
    });
    assert.equal(rPending.send, false);

    // Phase 3: One-shot exit indicator, then silent in wilderness
    const rExit = evaluateActionbarHud({
      hudEnabled: true,
      isPendingTransfer: false,
      dimensionId: OVERWORLD_ID,
      inZone: false,
      justEntered: false,
      justExited: true,
      distanceToExit: 0,
      nowTick: 205,
      prevState: r6.nextState,
    });
    assert.equal(rExit.send, true);
    assert.equal(rExit.text, "\u00a76\u00a7lWilderness \u00a78| \u00a77Building Enabled");

    const rWild = evaluateActionbarHud({
      hudEnabled: true,
      isPendingTransfer: false,
      dimensionId: OVERWORLD_ID,
      inZone: false,
      justEntered: false,
      justExited: false,
      distanceToExit: 0,
      nowTick: 210,
      prevState: rExit.nextState,
    });
    assert.equal(rWild.send, false);

    // Staggered join onboarding messages
    const part1 = formatJoinGuidePart1(500);
    const part2 = formatJoinGuidePart2();
    assert.ok(part1.startsWith(PREFIX_WELCOME));
    assert.ok(part1.includes("500"));
    assert.ok(part1.includes("PvP, griefing, and hostile mobs are disabled inside spawn."));
    assert.ok(part2.includes("/sp:rtp"));
    assert.ok(part2.includes("/sp:spawn"));
    assert.ok(part2.includes("/sp:unstuck"));
    assert.equal(PREFIX_SHORT, "\u00a78[\u00a7aSpawn\u00a78]");
  });
});

describe("spawn-protection paired BP + PBR RP static & asset audit", () => {
  it("pins stable @minecraft/server 2.12.0 + @minecraft/server-ui 2.0.0, links BP <-> RP 1.3.0 cleanly, and enforces 7-bit ASCII LF across all text files", () => {
    const bpManifest = JSON.parse(fs.readFileSync(path.join(PACK_BP_DIR, "manifest.json"), "utf8"));
    const rpManifest = JSON.parse(fs.readFileSync(path.join(PACK_RP_DIR, "manifest.json"), "utf8"));

    const serverDep = bpManifest.dependencies.find((d) => d.module_name === "@minecraft/server");
    assert.ok(serverDep, "BP must declare @minecraft/server dependency");
    assert.equal(serverDep.version, "2.12.0");
    assert.equal(serverDep.version.toLowerCase().includes("beta"), false);

    const uiDep = bpManifest.dependencies.find((d) => d.module_name === "@minecraft/server-ui");
    assert.ok(uiDep, "BP must declare @minecraft/server-ui dependency");
    assert.equal(uiDep.version, "2.0.0");

    assert.deepEqual(bpManifest.header.version, [1, 3, 0]);
    assert.deepEqual(bpManifest.header.min_engine_version, [1, 26, 70]);
    assert.deepEqual(bpManifest.modules[0].version, [1, 3, 0]);

    const rpDep = bpManifest.dependencies.find((d) => d.uuid === rpManifest.header.uuid);
    assert.ok(rpDep, "BP must depend on paired RP header UUID");
    assert.deepEqual(rpDep.version, [1, 3, 0]);

    assert.equal(rpManifest.format_version, 2);
    assert.deepEqual(rpManifest.header.version, [1, 3, 0]);
    assert.deepEqual(rpManifest.header.min_engine_version, [1, 26, 70]);
    assert.deepEqual(rpManifest.capabilities, ["pbr"]);
    assert.equal("pack_scope" in rpManifest.header, false);
    assert.equal("pack_scope" in rpManifest, false);
    const bpDep = rpManifest.dependencies.find((d) => d.uuid === bpManifest.header.uuid);
    assert.ok(bpDep, "RP must declare mutual RP -> BP dependency");
    assert.deepEqual(bpDep.version, [1, 3, 0]);

    const commandsSrc = fs.readFileSync(
      path.join(PACK_BP_DIR, "scripts/runtime/commands.js"),
      "utf8",
    );
    assert.equal((commandsSrc.match(/^\s+cheatsRequired:\s*false,/gm) ?? []).length, 10);
    assert.ok(commandsSrc.includes("CommandPermissionLevel.Admin"));
    assert.ok(commandsSrc.includes("sp:toggle_target"));
    assert.ok(commandsSrc.includes("sp:dimension"));
    assert.ok(commandsSrc.includes("sp:help_topic"));
    assert.ok(commandsSrc.includes("instanceof Player"));
    assert.ok(commandsSrc.includes("executeLocalUnstuck"));
    assert.ok(commandsSrc.includes("safeReturnToOverworldSpawn"));

    // Confirm buffs are never forcibly stripped on exit, demand-driven loop & empty-zone early-exits exist, and Nether unstuck never uses getTopmostBlock
    const loopsSrc = fs.readFileSync(
      path.join(PACK_BP_DIR, "scripts/runtime/worldLoops.js"),
      "utf8",
    );
    assert.equal(loopsSrc.includes("removeEffect"), false, "buffs must fade naturally on exit");
    assert.ok(loopsSrc.includes("event.initialSpawn === true"), "join guide must gate strictly on initialSpawn");
    assert.ok(loopsSrc.includes("sessionWelcome.tryConsumeWelcome"), "join guide must gate through SessionWelcomeTracker");
    assert.ok(loopsSrc.includes("let buffIntervalId = null;"), "buff loop must be demand-driven");
    assert.ok(loopsSrc.includes("stateStore.insideSpawnPlayerIds.size === 0"), "must early-exit buff loop when no non-exempt player is inside spawn");
    assert.ok(loopsSrc.includes("stateStore.activeZonePlayerIds.size === 0"), "must early-exit hostile sweep only when zero players (including Operators) are inside spawn");
    assert.ok(loopsSrc.includes("stateStore.onPlayerZoneSync"), "must wire landing sync hook for /sp:spawn");
    assert.ok(loopsSrc.includes("stateStore.nearBorderPlayerIds.size === 0"), "must early-exit border pulse when no player is near border");
    assert.ok(loopsSrc.includes("function ensureActiveLoopsRunning()"), "must define idempotent ensureActiveLoopsRunning");
    assert.ok(loopsSrc.includes("function stopActiveLoopsIfEmpty()"), "must define idempotent stopActiveLoopsIfEmpty");
    assert.ok(loopsSrc.includes("clusterPlayersZeroMiss("), "hostile sweep must use clusterPlayersZeroMiss");

    const safeTpSrc = fs.readFileSync(
      path.join(PACK_BP_DIR, "scripts/runtime/safeTeleport.js"),
      "utf8",
    );
    const netherFnMatch = safeTpSrc.match(/function findLocalNetherRescueSpot[\s\S]*?\n\}/);
    assert.ok(netherFnMatch, "findLocalNetherRescueSpot must exist");
    assert.equal(
      netherFnMatch[0].includes("getTopmostBlock"),
      false,
      "Nether rescue must NEVER call getTopmostBlock",
    );
    assert.ok(
      netherFnMatch[0].includes("NETHER_UNSTUCK_MAX_BLOCK_READS"),
      "Nether rescue must enforce NETHER_UNSTUCK_MAX_BLOCK_READS cap",
    );
    assert.ok(safeTpSrc.includes("world.tickingAreaManager"), "RTP must use world.tickingAreaManager for single-chunk probing");
    assert.ok(safeTpSrc.includes("resolveSafeFallbackSpawnY"), "safeReturnToOverworldSpawn must use resolveSafeFallbackSpawnY");
    assert.ok(safeTpSrc.includes("stateStore.syncPlayerZone"), "safeTeleport must sync zone membership & entry buffs on landing");
    assert.ok(safeTpSrc.includes("isUnderwater"), "findLoadedSpawnLanding must guard against underwater ocean-floor fallback");

    // Pure 1.3.0 helpers: SessionWelcomeTracker, computeSingleChunkBounds, resolveSafeFallbackSpawnY, 26.70 grief vectors
    const tracker = new SessionWelcomeTracker();
    assert.equal(tracker.tryConsumeWelcome("p1", false), false, "outside-zone join must not trigger welcome");
    assert.equal(tracker.hasWelcomed("p1"), false);
    assert.equal(tracker.tryConsumeWelcome("p1", true), true, "inside-zone join must trigger welcome once");
    assert.equal(tracker.hasWelcomed("p1"), true);
    assert.equal(tracker.tryConsumeWelcome("p1", true), false, "duplicate inside-zone spawn must not re-send");
    tracker.deletePlayer("p1");
    assert.equal(tracker.size, 0);

    const posChunk = computeSingleChunkBounds(533, -17);
    assert.deepEqual(posChunk.from, { x: 528, y: 0, z: -32 });
    assert.deepEqual(posChunk.to, { x: 543, y: 0, z: -17 });
    assert.equal(posChunk.to.x - posChunk.from.x, 15);
    assert.equal(posChunk.to.z - posChunk.from.z, 15);

    assert.equal(resolveSafeFallbackSpawnY({ y: 32767 }, 318, -64), 100);
    assert.equal(resolveSafeFallbackSpawnY({ y: 72 }, 318, -64), 73);
    assert.equal(resolveSafeFallbackSpawnY({ y: 320 }, 318, -64), 318);
    assert.equal(resolveSafeFallbackSpawnY(null, 318, -64), 100);

    assert.deepEqual(SP_DIMENSION_ENUM, ["overworld", "nether", "the_end"]);
    assert.ok(SP_HELP_TOPICS.includes("gui"));
    assert.ok(SP_HELP_TOPICS.includes("toggle"));

    // 26.70 sanctuary grief vectors
    for (const block of [
      "minecraft:copper_golem_statue",
      "minecraft:waxed_oxidized_copper_golem_statue",
      "minecraft:dried_ghast",
      "minecraft:creaking_heart",
      "minecraft:heavy_core",
      "minecraft:calibrated_sculk_sensor",
      "minecraft:sculk_shrieker",
    ]) {
      assert.equal(isBlockedBlockInteraction(block, ""), true, `${block} must be protected inside spawn`);
    }
    assert.equal(isProtectedZoneBlockedItemUse("minecraft:iron_spear"), true);
    assert.equal(isProtectedZoneBlockedItemUse("minecraft:spear"), true);
    assert.equal(isOuterBufferBlockedItem("minecraft:wind_charge"), true);
    assert.equal(isOuterBufferBlockedItem("minecraft:splash_potion"), true);
    assert.equal(isOuterBufferBlockedItem("minecraft:lingering_potion"), true);
    assert.equal(isProtectedEntityFromDamage({ targetTypeId: "minecraft:copper_golem" }), true);
    assert.equal(isProtectedEntityFromDamage({ targetTypeId: "minecraft:leash_knot" }), true);
    assert.equal(isProtectedEntityFromDamage({ targetTypeId: "minecraft:zombie_nautilus" }), true);
    assert.equal(isProtectedEntityFromDamage({ targetTypeId: "minecraft:camel_husk" }), true);
    assert.equal(isProtectedEntityFromDamage({ targetTypeId: "minecraft:ender_crystal" }), true);
    assert.equal(
      isBlockedEntityInteraction({ targetTypeId: "minecraft:armadillo", itemTypeId: "minecraft:brush" }),
      true,
    );

    // Enforce strict 7-bit ASCII LF (no literal section sign, no CRLF, no non-ASCII bytes)
    const allFiles = walkFiles(PACK_ROOT_DIR);
    for (const file of allFiles) {
      if (!/\.(js|mjs|json|lang)$/.test(file)) {
        continue;
      }
      const raw = fs.readFileSync(file);
      for (let i = 0; i < raw.length; i++) {
        assert.ok(raw[i] <= 0x7f, `${file}: non-ASCII byte 0x${raw[i].toString(16)} at offset ${i}`);
        assert.notEqual(raw[i], 0x0d, `${file}: CR byte found (must be LF only)`);
      }
    }
  });

  it("bundles valid PBR RP texture, texture_set, textures_list, pack_icon, and full-bright static border_marker particle", () => {
    const iconCheck = validatePngFile(path.join(PACK_RP_DIR, "pack_icon.png"));
    assert.equal(iconCheck.ok, true, iconCheck.error);

    const texPath = path.join(PACK_RP_DIR, "textures/ishisp/border_marker.png");
    const texCheck = validatePngFile(texPath);
    assert.equal(texCheck.ok, true, texCheck.error);
    assert.equal(texCheck.width, 16);
    assert.equal(texCheck.height, 16);

    const texList = JSON.parse(
      fs.readFileSync(path.join(PACK_RP_DIR, "textures/textures_list.json"), "utf8"),
    );
    assert.deepEqual(texList, ["textures/ishisp/border_marker"]);

    const texSet = JSON.parse(
      fs.readFileSync(path.join(PACK_RP_DIR, "textures/ishisp/border_marker.texture_set.json"), "utf8"),
    );
    assert.equal(texSet.format_version, "1.16.100");
    assert.equal(texSet["minecraft:texture_set"].color, "border_marker");
    assert.deepEqual(texSet["minecraft:texture_set"].metalness_emissive_roughness, [0, 200, 255]);

    const particle = JSON.parse(
      fs.readFileSync(path.join(PACK_RP_DIR, "particles/ishisp/border_marker.particle.json"), "utf8"),
    );
    const desc = particle.particle_effect.description;
    const comps = particle.particle_effect.components;
    assert.equal(desc.identifier, "ishisp:border_marker");
    assert.equal(desc.basic_render_parameters.material, "particles_alpha");
    assert.equal(desc.basic_render_parameters.texture, "textures/ishisp/border_marker");
    assert.equal("minecraft:particle_appearance_lighting" in comps, false, "must omit lighting for full-bright visibility");
    assert.equal(comps["minecraft:emitter_rate_instant"].num_particles, 1);
    assert.equal(comps["minecraft:emitter_lifetime_once"].active_time, 0.1);
    assert.equal(comps["minecraft:particle_lifetime_expression"].max_lifetime, 1.0);
    assert.equal(comps["minecraft:particle_appearance_billboard"].facing_camera_mode, "rotate_xyz");
    assert.deepEqual(comps["minecraft:particle_appearance_billboard"].size, [0.42, 0.42]);
    const rawParticleText = JSON.stringify(particle);
    assert.equal(
      /variable\./.test(rawParticleText),
      false,
      "must have zero grow/shrink or custom Molang variables",
    );
  });
});
