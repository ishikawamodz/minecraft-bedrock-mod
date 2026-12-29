import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import {
  GUARD_NAMES,
  GUARD_PROPERTY_KEYS,
  PISTON_TRIP_THRESHOLD,
  formatDimensionName,
  normalizeGuardName,
} from "../../packs/server-optimizer/bp/scripts/core/config.js";
import {
  AlertCooldownTracker,
  SlidingWindowCounter,
  deduplicateAnchors,
  evaluateExplosionCascade,
  evaluatePistonActivation,
  isProtectedEntity,
  runSweepWithIdleGate,
  selectExcessFallingBlocks,
  selectExcessProjectiles,
  selectExcessVehicles,
} from "../../packs/server-optimizer/bp/scripts/core/guards.js";
import {
  formatHotspotReport,
  formatShortTypeId,
  rankEntityHotspots,
} from "../../packs/server-optimizer/bp/scripts/core/hotspotScanner.js";
import {
  TpsTracker,
  clampTps,
  formatTpsSummary,
} from "../../packs/server-optimizer/bp/scripts/core/tpsTracker.js";
import { discoverManifests } from "../../tools/checks/manifests.mjs";
import { getPackPolicy, validatePngFile } from "../../tools/checks/xref.mjs";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const PACK_ROOT = path.join(REPO_ROOT, "packs", "server-optimizer");
const BP_DIR = path.join(PACK_ROOT, "bp");
const MANIFEST_PATH = path.join(BP_DIR, "manifest.json");
const LANG_PATH = path.join(BP_DIR, "texts", "en_US.lang");
const LANGUAGES_JSON_PATH = path.join(BP_DIR, "texts", "languages.json");
const ICON_PATH = path.join(BP_DIR, "pack_icon.png");

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe("packs/server-optimizer — manifest, localization, icon & policy invariants", () => {
  it("is a pure BP pack (zero rp/ directory) with valid v1.0.0 manifest, 2.6.0 stable API, fresh UUIDs, icon, and strict policy", () => {
    assert.equal(fs.existsSync(path.join(PACK_ROOT, "rp")), false, "must not include an rp/ directory");

    const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, "utf8"));
    assert.equal(manifest.format_version, 2);
    assert.equal(manifest.header.name, "pack.name");
    assert.equal(manifest.header.description, "pack.description");
    assert.deepEqual(manifest.header.version, [1, 0, 0]);
    assert.deepEqual(manifest.header.min_engine_version, [1, 21, 120]);
    assert.match(manifest.header.uuid, UUID_REGEX);
    assert.deepEqual(manifest.metadata.authors, ["ishikawamodz"]);
    assert.equal(manifest.capabilities, undefined, "must not declare script_eval or capabilities");

    assert.equal(manifest.modules.length, 1);
    assert.equal(manifest.modules[0].type, "script");
    assert.equal(manifest.modules[0].language, "javascript");
    assert.equal(manifest.modules[0].entry, "scripts/main.js");
    assert.deepEqual(manifest.modules[0].version, [1, 0, 0]);
    assert.match(manifest.modules[0].uuid, UUID_REGEX);
    assert.notEqual(manifest.header.uuid, manifest.modules[0].uuid);

    assert.deepEqual(manifest.dependencies, [
      { module_name: "@minecraft/server", version: "2.6.0" },
    ]);

    // Ensure UUIDs are distinct from all other packs
    const otherUuids = new Set();
    for (const mPath of discoverManifests(path.join(REPO_ROOT, "packs"))) {
      if (path.resolve(mPath) === path.resolve(MANIFEST_PATH)) {
        continue;
      }
      const other = JSON.parse(fs.readFileSync(mPath, "utf8"));
      if (other.header?.uuid) otherUuids.add(other.header.uuid);
      for (const mod of other.modules ?? []) {
        if (mod.uuid) otherUuids.add(mod.uuid);
      }
    }
    assert.equal(otherUuids.has(manifest.header.uuid), false);
    assert.equal(otherUuids.has(manifest.modules[0].uuid), false);

    // Localization
    const langs = JSON.parse(fs.readFileSync(LANGUAGES_JSON_PATH, "utf8"));
    assert.deepEqual(langs, ["en_US"]);
    const langText = fs.readFileSync(LANG_PATH, "utf8");
    assert.match(langText, /^pack\.name=Server Optimizer v1\.0\.0$/m);
    assert.match(langText, /^pack\.description=.+$/m);

    // Icon 128x128 valid PNG
    const pngRes = validatePngFile(ICON_PATH);
    assert.equal(pngRes.ok, true, pngRes.error);
    assert.equal(pngRes.width, 128);
    assert.equal(pngRes.height, 128);

    // Strict default xref policy
    const policy = getPackPolicy("server-optimizer");
    assert.deepEqual(policy, {
      allowUiOverrides: false,
      allowVanillaParticles: false,
      allowVanillaBlockTextures: false,
      strictAnimations: true,
      allowVanillaClientEntities: false,
    });
  });

  it("keeps all BP scripts strict 7-bit ASCII UTF-8 with LF line endings", () => {
    const scriptsRoot = path.join(BP_DIR, "scripts");
    const stack = [scriptsRoot];
    let count = 0;

    while (stack.length > 0) {
      const dir = stack.pop();
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          stack.push(full);
        } else if (entry.isFile() && entry.name.endsWith(".js")) {
          count += 1;
          const buf = fs.readFileSync(full);
          for (let i = 0; i < buf.length; i++) {
            assert.equal(buf[i] <= 0x7f, true, `Non-ASCII byte in ${full} at offset ${i}`);
            assert.notEqual(buf[i], 0x0d, `CRLF byte in ${full} at offset ${i}`);
          }
        }
      }
    }
    assert.ok(count >= 6, `Expected modular script files, found ${count}`);
  });
});

describe("core/config.js — guard name normalization & formatting", () => {
  it("normalizes valid guard names and rejects unknown names", () => {
    assert.deepEqual(GUARD_NAMES, [
      "piston",
      "explosion",
      "projectiles",
      "vehicles",
      "falling_blocks",
    ]);
    for (const name of GUARD_NAMES) {
      assert.equal(normalizeGuardName(name), name);
      assert.equal(normalizeGuardName(`  ${name.toUpperCase()}  `), name);
      assert.ok(GUARD_PROPERTY_KEYS[name].startsWith("ishiopt:"));
    }
    assert.equal(normalizeGuardName("unknown"), null);
    assert.equal(normalizeGuardName(""), null);
    assert.equal(normalizeGuardName(123), null);
    assert.equal(formatDimensionName("minecraft:overworld"), "Overworld");
    assert.equal(formatDimensionName("minecraft:nether"), "Nether");
    assert.equal(formatDimensionName("minecraft:the_end"), "The End");
  });
});

describe("core/tpsTracker.js — rolling TPS/MSPT math & pause-gap reset", () => {
  it("computes clamped current, 1m, and 5m rolling TPS and MSPT and resets cleanly on pause gaps", () => {
    assert.equal(clampTps(25), 20);
    assert.equal(clampTps(-5), 0);
    assert.equal(clampTps(NaN), 0);

    const tracker = new TpsTracker({ sampleTicks: 20, idleResetMs: 5000 });

    // Warmup default before any sample
    const initial = tracker.getSnapshot(0);
    assert.equal(initial.currentTps, 20.0);
    assert.equal(initial.mspt, 50.0);
    assert.equal(initial.sampleCount, 0);
    assert.ok(formatTpsSummary(initial).includes("warming up"));

    // First call sets baseline without recording
    assert.deepEqual(tracker.recordSample(10_000), { recorded: false, reset: true });

    // Healthy 20 ticks in 1000ms => 20.0 TPS, 50.0 MSPT
    const s1 = tracker.recordSample(11_000);
    assert.equal(s1.recorded, true);
    assert.equal(s1.tps, 20.0);
    assert.equal(s1.mspt, 50.0);

    // Laggy 20 ticks in 2000ms => 10.0 TPS, 100.0 MSPT
    const s2 = tracker.recordSample(13_000);
    assert.equal(s2.recorded, true);
    assert.equal(s2.tps, 10.0);
    assert.equal(s2.mspt, 100.0);

    const snap = tracker.getSnapshot(13_000);
    assert.equal(snap.currentTps, 10.0);
    assert.equal(snap.tps1m, 15.0);
    assert.equal(snap.tps5m, 15.0);
    assert.equal(snap.mspt, 100.0);
    assert.equal(snap.sampleCount, 2);

    // Pause/idle gap > 5000ms must reset baseline without fabricating a low-TPS spike
    const pause = tracker.recordSample(50_000);
    assert.deepEqual(pause, { recorded: false, reset: true });
    assert.equal(tracker.samples.length, 2);

    // Non-monotonic timestamp also resets cleanly
    assert.deepEqual(tracker.recordSample(49_000), { recorded: false, reset: true });

    // Resumed normal 20 ticks in 1000ms after pause
    const s3 = tracker.recordSample(50_000);
    assert.equal(s3.recorded, true);
    assert.equal(s3.tps, 20.0);
  });

  it("separates 1-minute and 5-minute rolling windows accurately", () => {
    const tracker = new TpsTracker({ sampleTicks: 20, idleResetMs: 5000 });
    tracker.recordSample(0);
    // Old sample at t=1000ms (10 TPS)
    tracker.recordSample(2_000);
    // Jump via clean pause to t=120_000ms (outside 1m window of old sample, inside 5m window)
    tracker.recordSample(120_000);
    // Fresh sample at t=121_000ms (20 TPS)
    tracker.recordSample(121_000);

    const snap = tracker.getSnapshot(121_000);
    assert.equal(snap.currentTps, 20.0);
    assert.equal(snap.tps1m, 20.0);
    assert.equal(snap.tps5m, 15.0);
  });
});

describe("core/guards.js — piston circuit breaker & explosion cascade throttle", () => {
  it("trips piston circuit breaker only at >= 180 activations in 40 ticks, clears chunk counter, and checks live block type", () => {
    const tracker = new SlidingWindowCounter();
    const loc = { x: 20, y: 64, z: -12 };

    // 179 activations in 40 ticks: normal farm stays below threshold
    for (let i = 0; i < PISTON_TRIP_THRESHOLD - 1; i++) {
      const res = evaluatePistonActivation({
        tracker,
        dimId: "minecraft:overworld",
        location: loc,
        blockTypeId: "minecraft:piston",
        nowTick: 100 + (i % 40),
      });
      assert.equal(res.tripped, false);
      assert.equal(res.shouldBreak, false);
    }

    // 180th activation within the 40-tick window trips and breaks a real piston
    const tripped = evaluatePistonActivation({
      tracker,
      dimId: "minecraft:overworld",
      location: loc,
      blockTypeId: "minecraft:sticky_piston",
      nowTick: 139,
    });
    assert.equal(tripped.tripped, true);
    assert.equal(tripped.shouldBreak, true);
    assert.equal(tripped.count, 180);

    // Counter was cleared on trip so next activation starts at 1
    const afterClear = evaluatePistonActivation({
      tracker,
      dimId: "minecraft:overworld",
      location: loc,
      blockTypeId: "minecraft:piston",
      nowTick: 140,
    });
    assert.equal(afterClear.tripped, false);
    assert.equal(afterClear.count, 1);

    // Non-piston block safety guard: trips counter reset but NEVER breaks non-piston blocks
    const tracker2 = new SlidingWindowCounter();
    let last = null;
    for (let i = 0; i < PISTON_TRIP_THRESHOLD; i++) {
      last = evaluatePistonActivation({
        tracker: tracker2,
        dimId: "minecraft:overworld",
        location: loc,
        blockTypeId: "minecraft:chest",
        nowTick: 200,
      });
    }
    assert.equal(last.tripped, true);
    assert.equal(last.shouldBreak, false);
  });

  it("cancels explosion cascades strictly above 10 explosions per 20 ticks per chunk", () => {
    const tracker = new SlidingWindowCounter();
    const loc = { x: 5, y: 70, z: 5 };

    // First 10 explosions within 20 ticks are allowed (normal TNT, beds, creepers)
    for (let i = 1; i <= 10; i++) {
      const res = evaluateExplosionCascade({
        tracker,
        dimId: "minecraft:overworld",
        location: loc,
        nowTick: 500 + i,
      });
      assert.equal(res.cancel, false, `explosion #${i} should not be canceled`);
    }

    // 11th explosion in the same 20-tick window is canceled
    const eleventh = evaluateExplosionCascade({
      tracker,
      dimId: "minecraft:overworld",
      location: loc,
      nowTick: 515,
    });
    assert.equal(eleventh.cancel, true);
    assert.equal(eleventh.count, 11);

    // After window slides past 20 ticks, explosions are allowed again
    const later = evaluateExplosionCascade({
      tracker,
      dimId: "minecraft:overworld",
      location: loc,
      nowTick: 550,
    });
    assert.equal(later.cancel, false);
    assert.equal(later.count, 1);
  });
});

describe("core/guards.js — stuck projectiles, 1x1 vehicles & falling-block selectors", () => {
  it("trims excess arrows/fireballs above 40 per 8x8x8 bucket while preserving tridents and named/tagged arrows", () => {
    const entities = [];
    // 5 thrown tridents (must never be touched or counted)
    for (let i = 0; i < 5; i++) {
      entities.push({
        id: `trident-${i}`,
        typeId: "minecraft:thrown_trident",
        location: { x: 1, y: 64, z: 1 },
      });
    }
    // 3 named/tagged arrows (must never be removed)
    entities.push({
      id: "named-arrow",
      typeId: "minecraft:arrow",
      nameTag: "Boss Arrow",
      location: { x: 2, y: 64, z: 2 },
    });
    entities.push({
      id: "tagged-arrow",
      typeId: "minecraft:arrow",
      getTags: () => ["keep"],
      location: { x: 2, y: 64, z: 2 },
    });
    // 43 plain arrows/fireballs in same 8x8x8 bucket => total 45 eligible projectiles => trim 5 plain
    for (let i = 0; i < 43; i++) {
      entities.push({
        id: `proj-${i}`,
        typeId: i % 2 === 0 ? "minecraft:arrow" : "minecraft:small_fireball",
        location: { x: 3, y: 65, z: 3 },
      });
    }

    const res = selectExcessProjectiles(entities, { dimId: "minecraft:overworld" });
    assert.equal(res.toRemove.length, 5);
    for (const removed of res.toRemove) {
      assert.notEqual(removed.typeId, "minecraft:thrown_trident");
      assert.equal(isProtectedEntity(removed), false);
    }
    assert.equal(res.alerts.length, 1);
    assert.equal(res.alerts[0].total, 45);
    assert.equal(res.alerts[0].removed, 5);
  });

  it("trims only plain empty minecarts/boats above 24 in a 1x1 block and alerts only when protected vehicles exceed 24", () => {
    const occupiedIds = new Set(["occupied-cart"]);
    const hasPassengers = (e) => occupiedIds.has(e.id);

    // Case 1: 20 chest_minecart + 1 occupied minecart + 1 named boat + 6 plain empty minecarts = 28 total => trim 4 plain
    const mixed = [];
    for (let i = 0; i < 20; i++) {
      mixed.push({
        id: `chest-${i}`,
        typeId: "minecraft:chest_minecart",
        location: { x: 10.2, y: 64.0, z: 10.8 },
      });
    }
    mixed.push({
      id: "occupied-cart",
      typeId: "minecraft:minecart",
      location: { x: 10.5, y: 64.1, z: 10.5 },
    });
    mixed.push({
      id: "named-boat",
      typeId: "minecraft:boat",
      nameTag: "Ferry",
      location: { x: 10.4, y: 64.2, z: 10.4 },
    });
    for (let i = 0; i < 6; i++) {
      mixed.push({
        id: `plain-${i}`,
        typeId: i % 2 === 0 ? "minecraft:minecart" : "minecraft:boat",
        location: { x: 10.1, y: 64.0, z: 10.1 },
      });
    }

    const resMixed = selectExcessVehicles(mixed, {
      dimId: "minecraft:overworld",
      hasPassengers,
    });
    assert.equal(resMixed.toRemove.length, 4);
    for (const removed of resMixed.toRemove) {
      assert.ok(removed.id.startsWith("plain-"), `unexpectedly removed ${removed.id}`);
    }
    assert.equal(resMixed.alerts.length, 1);
    assert.equal(resMixed.alerts[0].alertOnly, false);
    assert.equal(resMixed.alerts[0].removed, 4);

    // Case 2: 26 hopper_minecarts in 1x1 block => 0 removed, alertOnly = true
    const containersOnly = [];
    for (let i = 0; i < 26; i++) {
      containersOnly.push({
        id: `hopper-${i}`,
        typeId: "minecraft:hopper_minecart",
        location: { x: 30.2, y: 64.0, z: 30.2 },
      });
    }
    const resContainers = selectExcessVehicles(containersOnly, {
      dimId: "minecraft:overworld",
      hasPassengers,
    });
    assert.equal(resContainers.toRemove.length, 0);
    assert.equal(resContainers.alerts.length, 1);
    assert.equal(resContainers.alerts[0].alertOnly, true);
    assert.equal(resContainers.alerts[0].total, 26);
  });

  it("trims falling_block entities above 64 per chunk while preserving named/tagged ones", () => {
    const blocks = [];
    blocks.push({
      id: "named-sand",
      typeId: "minecraft:falling_block",
      nameTag: "Display",
      location: { x: 4, y: 80, z: 4 },
    });
    for (let i = 0; i < 69; i++) {
      blocks.push({
        id: `fb-${i}`,
        typeId: "minecraft:falling_block",
        location: { x: 5, y: 80, z: 5 },
      });
    }
    // Separate chunk with only 64 => untouched
    for (let i = 0; i < 64; i++) {
      blocks.push({
        id: `ok-fb-${i}`,
        typeId: "minecraft:falling_block",
        location: { x: 40, y: 80, z: 40 },
      });
    }

    const res = selectExcessFallingBlocks(blocks, { dimId: "minecraft:overworld" });
    assert.equal(res.toRemove.length, 6);
    assert.equal(res.toRemove.some((e) => e.id === "named-sand"), false);
    assert.equal(res.alerts.length, 1);
    assert.equal(res.alerts[0].total, 70);
    assert.equal(res.alerts[0].removed, 6);
  });
});

describe("core/hotspotScanner.js — chunk density ranking & >= 60 flagging", () => {
  it("ranks top 5 densest chunks, computes top 3 types, and flags >= 60 entity chunks", () => {
    const samples = [];
    // Chunk (0, 0) in Overworld: 65 entities (40 cow, 15 sheep, 8 pig, 2 chicken) => flagged
    for (let i = 0; i < 40; i++) samples.push({ dimId: "minecraft:overworld", typeId: "minecraft:cow", x: 5, z: 5 });
    for (let i = 0; i < 15; i++) samples.push({ dimId: "minecraft:overworld", typeId: "minecraft:sheep", x: 6, z: 6 });
    for (let i = 0; i < 8; i++) samples.push({ dimId: "minecraft:overworld", typeId: "minecraft:pig", x: 7, z: 7 });
    for (let i = 0; i < 2; i++) samples.push({ dimId: "minecraft:overworld", typeId: "minecraft:chicken", x: 8, z: 8 });

    // 5 additional chunks with descending counts: 30, 20, 15, 10, 5
    const counts = [30, 20, 15, 10, 5];
    counts.forEach((n, idx) => {
      for (let i = 0; i < n; i++) {
        samples.push({
          dimId: idx === 0 ? "minecraft:nether" : "minecraft:overworld",
          typeId: "minecraft:zombie",
          x: (idx + 1) * 16 + 2,
          z: 2,
        });
      }
    });

    const ranked = rankEntityHotspots(samples);
    assert.equal(ranked.length, 5);
    assert.equal(ranked[0].total, 65);
    assert.equal(ranked[0].flagged, true);
    assert.equal(ranked[0].approxX, 8);
    assert.equal(ranked[0].approxZ, 8);
    assert.deepEqual(ranked[0].topTypes, [
      { typeId: "minecraft:cow", count: 40 },
      { typeId: "minecraft:sheep", count: 15 },
      { typeId: "minecraft:pig", count: 8 },
    ]);
    assert.equal(ranked[1].total, 30);
    assert.equal(ranked[1].flagged, false);
    assert.equal(ranked[1].dimId, "minecraft:nether");

    const report = formatHotspotReport(ranked, samples.length);
    assert.ok(report.includes("[HOT]"));
    assert.ok(report.includes("cow:40, sheep:15, pig:8"));
    assert.equal(formatShortTypeId("minecraft:zombie"), "zombie");
    assert.equal(formatShortTypeId("ishihb:health_billboard"), "ishihb:health_billboard");
  });
});

describe("core/guards.js — Op alert cooldown & 0-player O(1) idle no-op", () => {
  it("enforces 30-second Op alert cooldown per (guard, targetKey)", () => {
    const cooldown = new AlertCooldownTracker(30_000);
    assert.equal(cooldown.tryConsume("piston", "minecraft:overworld:0:0", 1_000), true);
    assert.equal(cooldown.tryConsume("piston", "minecraft:overworld:0:0", 15_000), false);
    assert.equal(cooldown.tryConsume("piston", "minecraft:overworld:1:0", 15_000), true);
    assert.equal(cooldown.tryConsume("explosion", "minecraft:overworld:0:0", 15_000), true);
    assert.equal(cooldown.tryConsume("piston", "minecraft:overworld:0:0", 31_000), true);
  });

  it("skips periodic sweep in O(1) at 0 players and deduplicates player anchors within 24 blocks", () => {
    let calls = 0;
    const ranEmpty = runSweepWithIdleGate({
      players: [],
      guards: { projectiles: true, vehicles: true, falling_blocks: true },
      onAnchorDimension: () => {
        calls += 1;
      },
    });
    assert.equal(ranEmpty, false);
    assert.equal(calls, 0);

    // Also skips when all 3 sweep guards are disabled
    const ranDisabled = runSweepWithIdleGate({
      players: [{ dimId: "minecraft:overworld", x: 0, y: 64, z: 0 }],
      guards: { projectiles: false, vehicles: false, falling_blocks: false },
      onAnchorDimension: () => {
        calls += 1;
      },
    });
    assert.equal(ranDisabled, false);
    assert.equal(calls, 0);

    // Deduplicates nearby players (< 24 blocks) in same dimension while keeping distant or cross-dim players
    const anchors = deduplicateAnchors([
      { dimId: "minecraft:overworld", x: 0, y: 64, z: 0 },
      { dimId: "minecraft:overworld", x: 10, y: 64, z: 5 },
      { dimId: "minecraft:overworld", x: 50, y: 64, z: 0 },
      { dimId: "minecraft:nether", x: 0, y: 64, z: 0 },
    ]);
    assert.equal(anchors.length, 3);
  });

  it("throttles null-location explosions via dimension-scoped ${dimId}:global key", () => {
    const tracker = new SlidingWindowCounter();
    for (let i = 1; i <= 10; i++) {
      const res = evaluateExplosionCascade({
        tracker,
        dimId: "minecraft:nether",
        location: null,
        nowTick: 100 + i,
      });
      assert.equal(res.cancel, false);
      assert.equal(res.chunkKey, "minecraft:nether:global");
    }
    const eleventh = evaluateExplosionCascade({
      tracker,
      dimId: "minecraft:nether",
      location: null,
      nowTick: 112,
    });
    assert.equal(eleventh.cancel, true);
    assert.equal(eleventh.chunkKey, "minecraft:nether:global");
    assert.equal(eleventh.count, 11);
  });

  it("staggers periodic sweep phases independently at 33-tick intervals and stays O(1)-idle at 0 players", async () => {
    const nodeModule = await import("node:module");
    const intervals = [];
    const beforeExplosionListeners = [];
    const queriedTypes = [];
    const mockRuntime = {
      currentTick: 1,
      players: [],
      pendingRuns: [],
    };

    const mockDim = {
      id: "minecraft:overworld",
      getEntities(opts) {
        queriedTypes.push(opts.type);
        return [];
      },
    };

    globalThis.__MOCK_OPT_MC_SERVER__ = {
      system: {
        get currentTick() { return mockRuntime.currentTick; },
        run(fn) { mockRuntime.pendingRuns.push(fn); return 1; },
        runInterval(fn, period) {
          intervals.push({ fn, period });
          return intervals.length;
        },
      },
      world: {
        beforeEvents: {
          explosion: { subscribe: (fn) => beforeExplosionListeners.push(fn) },
        },
        afterEvents: {
          pistonActivate: { subscribe() {} },
        },
        getPlayers: () => mockRuntime.players,
      },
    };

    nodeModule.default.registerHooks({
      resolve(specifier, context, nextResolve) {
        if (specifier === "@minecraft/server") {
          return { url: "mock:opt:@minecraft/server", shortCircuit: true };
        }
        return nextResolve(specifier, context);
      },
      load(url, context, nextLoad) {
        if (url === "mock:opt:@minecraft/server") {
          return {
            format: "module",
            shortCircuit: true,
            source: [
              "const m = globalThis.__MOCK_OPT_MC_SERVER__;",
              "export const system = m.system;",
              "export const world = m.world;",
            ].join("\n"),
          };
        }
        return nextLoad(url, context);
      },
    });

    const { runPeriodicSweep, startOptimizerGuards } = await import(
      "../../packs/server-optimizer/bp/scripts/runtime/guardsRuntime.js"
    );

    const notified = [];
    const store = {
      tpsTracker: { resetBaseline() {}, recordSample() {} },
      pistonWindow: new SlidingWindowCounter(),
      explosionWindow: new SlidingWindowCounter(),
      guards: { piston: true, explosion: true, projectiles: true, vehicles: true, falling_blocks: true },
      isGuardEnabled(name) { return this.guards[name] === true; },
      recordIntervention() {},
      notifyOps(guard, key, msg) { notified.push({ guard, key, msg }); },
    };

    startOptimizerGuards(store);
    const sweepInterval = intervals.find((i) => i.period === 33);
    assert.ok(sweepInterval, "staggered sweep must run at 33-tick interval (floor(100/3))");

    // 0 players -> O(1) no-op
    mockRuntime.players = [];
    sweepInterval.fn();
    assert.equal(queriedTypes.length, 0);

    // 1 player online -> each staggered tick runs ONLY its single phase
    mockRuntime.players = [{ id: "p1", isValid: true, dimension: mockDim, location: { x: 0, y: 64, z: 0 } }];

    // Next phase (vehicles, since first call above was projectiles at 0 players)
    queriedTypes.length = 0;
    sweepInterval.fn();
    assert.ok(queriedTypes.includes("minecraft:minecart"));
    assert.equal(queriedTypes.includes("minecraft:arrow"), false);
    assert.equal(queriedTypes.includes("minecraft:falling_block"), false);

    // Next phase (falling_blocks)
    queriedTypes.length = 0;
    sweepInterval.fn();
    assert.deepEqual(queriedTypes, ["minecraft:falling_block"]);

    // Next phase (projectiles)
    queriedTypes.length = 0;
    sweepInterval.fn();
    assert.ok(queriedTypes.includes("minecraft:arrow"));
    assert.equal(queriedTypes.includes("minecraft:minecart"), false);
    assert.equal(queriedTypes.includes("minecraft:falling_block"), false);

    // Explicit phase="all" remains backward-compatible
    queriedTypes.length = 0;
    runPeriodicSweep(store);
    assert.ok(queriedTypes.includes("minecraft:arrow"));
    assert.ok(queriedTypes.includes("minecraft:minecart"));
    assert.ok(queriedTypes.includes("minecraft:falling_block"));

    // Null-location explosion cascade (waterlogged TNT / empty impacted blocks) is throttled safely
    const onExplosion = beforeExplosionListeners[0];
    for (let i = 1; i <= 11; i++) {
      const ev = {
        source: undefined,
        dimension: mockDim,
        getImpactedBlocks: () => [],
        cancel: false,
      };
      onExplosion(ev);
      if (i <= 10) {
        assert.equal(ev.cancel, false);
      } else {
        assert.equal(ev.cancel, true);
      }
    }
    while (mockRuntime.pendingRuns.length > 0) mockRuntime.pendingRuns.shift()();
    assert.ok(notified.some((n) => n.msg.includes("unknown coords")));
  });
});
