import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  CROWD_CAP_PROPERTY_KEY,
  GUARD_NAMES,
  GUARD_PROPERTY_KEYS,
  SUBSYSTEM_NAMES,
  SUBSYSTEM_PROPERTY_KEYS,
  TOGGLE_TARGET_NAMES,
  normalizeGuardName,
  normalizeSubsystemName,
  normalizeToggleTarget,
} from "../../packs/gallium/bp/scripts/core/config.js";
import {
  AlertCooldownTracker,
  SlidingWindowCounter,
  deduplicateAnchors,
  evaluateExplosionCascade,
  evaluatePistonActivation,
  runSweepWithIdleGate,
  selectExcessFallingBlocks,
  selectExcessProjectiles,
  selectExcessVehicles,
} from "../../packs/gallium/bp/scripts/core/guards.js";
import { TpsTracker, formatTpsSummary } from "../../packs/gallium/bp/scripts/core/tpsTracker.js";
import { formatHotspotReport, rankEntityHotspots } from "../../packs/gallium/bp/scripts/core/hotspotScanner.js";

const ROOT = path.resolve(import.meta.dirname, "../..");

describe("Gallium lag-machine guards, TPS tracker, hotspots, and /ga:* command contract", () => {
  it("persists guard keys under ishiga:guard_*, subsystem keys under ishiga:sub_*, and normalizes toggle targets", () => {
    assert.equal(GUARD_NAMES.length, 5);
    assert.equal(SUBSYSTEM_NAMES.length, 4);
    assert.equal(TOGGLE_TARGET_NAMES.length, 9);
    assert.equal(CROWD_CAP_PROPERTY_KEY, "ishiga:crowd_cap");
    for (const g of GUARD_NAMES) {
      assert.ok(GUARD_PROPERTY_KEYS[g].startsWith("ishiga:guard_"));
      assert.equal(normalizeGuardName(`  ${g.toUpperCase()}  `), g);
      assert.deepEqual(normalizeToggleTarget(` ${g.toUpperCase()} `), { kind: "guard", name: g });
    }
    for (const s of SUBSYSTEM_NAMES) {
      assert.ok(SUBSYSTEM_PROPERTY_KEYS[s].startsWith("ishiga:sub_"));
      assert.equal(normalizeSubsystemName(`  ${s.toUpperCase()}  `), s);
      assert.deepEqual(normalizeToggleTarget(` ${s.toUpperCase()} `), { kind: "subsystem", name: s });
    }
    assert.equal(normalizeGuardName("invalid"), null);
    assert.equal(normalizeSubsystemName("invalid"), null);
    assert.equal(normalizeToggleTarget("invalid"), null);
  });

  it("tracks rolling TPS/MSPT and resets cleanly after idle gaps", () => {
    const tracker = new TpsTracker();
    assert.equal(tracker.recordSample(1000).reset, true);
    const s1 = tracker.recordSample(2000);
    assert.equal(s1.recorded, true);
    assert.equal(s1.tps, 20);
    assert.equal(s1.mspt, 50);

    const idle = tracker.recordSample(10000);
    assert.equal(idle.reset, true);

    const snap = tracker.getSnapshot(10000);
    assert.ok(formatTpsSummary(snap).includes("TPS:"));
  });

  it("trips piston circuit breaker at >= 180/40t and throttles explosions at > 10/20t", () => {
    const pistonTracker = new SlidingWindowCounter();
    let res;
    for (let i = 0; i < 180; i++) {
      res = evaluatePistonActivation({
        tracker: pistonTracker,
        dimId: "minecraft:overworld",
        location: { x: 10, y: 64, z: 10 },
        blockTypeId: "minecraft:piston",
        nowTick: 100,
      });
    }
    assert.equal(res.tripped, true);
    assert.equal(res.shouldBreak, true);

    const expTracker = new SlidingWindowCounter();
    for (let i = 0; i < 10; i++) {
      const r = evaluateExplosionCascade({
        tracker: expTracker,
        dimId: "minecraft:overworld",
        location: { x: 5, y: 64, z: 5 },
        nowTick: 200,
      });
      assert.equal(r.cancel, false);
    }
    const over = evaluateExplosionCascade({
      tracker: expTracker,
      dimId: "minecraft:overworld",
      location: { x: 5, y: 64, z: 5 },
      nowTick: 200,
    });
    assert.equal(over.cancel, true);
  });

  it("trims excess projectiles (>40), plain empty vehicles (>24), and falling blocks (>64) while preserving protected entities", () => {
    const arrows = Array.from({ length: 45 }, (_, i) => ({
      typeId: "minecraft:arrow",
      location: { x: 2, y: 64, z: 2 },
      nameTag: i === 44 ? "KeepMe" : "",
      getTags: () => [],
    }));
    const projRes = selectExcessProjectiles(arrows, { dimId: "minecraft:overworld" });
    assert.equal(projRes.toRemove.length, 5);
    assert.ok(!projRes.toRemove.includes(arrows[44]));

    const vehicles = [
      ...Array.from({ length: 25 }, () => ({
        typeId: "minecraft:minecart",
        location: { x: 1, y: 64, z: 1 },
        nameTag: "",
        getTags: () => [],
      })),
      {
        typeId: "minecraft:chest_minecart",
        location: { x: 1, y: 64, z: 1 },
        nameTag: "",
        getTags: () => [],
      },
    ];
    const vehRes = selectExcessVehicles(vehicles, { dimId: "minecraft:overworld" });
    assert.equal(vehRes.toRemove.length, 2);
    assert.ok(vehRes.toRemove.every((v) => v.typeId === "minecraft:minecart"));

    const falling = Array.from({ length: 70 }, () => ({
      typeId: "minecraft:falling_block",
      location: { x: 4, y: 80, z: 4 },
      nameTag: "",
      getTags: () => [],
    }));
    const fallRes = selectExcessFallingBlocks(falling, { dimId: "minecraft:overworld" });
    assert.equal(fallRes.toRemove.length, 6);
  });

  it("enforces 30s Op alert cooldown, O(1) idle sweep gate, anchor dedup, and hotspot ranking", () => {
    const cd = new AlertCooldownTracker(30_000);
    assert.equal(cd.tryConsume("piston", "c1", 1000), true);
    assert.equal(cd.tryConsume("piston", "c1", 15_000), false);
    assert.equal(cd.tryConsume("piston", "c1", 31_000), true);

    assert.equal(
      runSweepWithIdleGate({
        players: [],
        guards: { projectiles: true, vehicles: true, falling_blocks: true },
        onAnchorDimension: () => { throw new Error("should not run"); },
      }),
      false,
    );

    const anchors = deduplicateAnchors([
      { dimId: "minecraft:overworld", x: 0, y: 64, z: 0 },
      { dimId: "minecraft:overworld", x: 10, y: 64, z: 0 },
      { dimId: "minecraft:overworld", x: 50, y: 64, z: 0 },
    ]);
    assert.equal(anchors.length, 2);

    const samples = Array.from({ length: 65 }, () => ({
      dimId: "minecraft:overworld",
      typeId: "minecraft:cow",
      x: 35,
      z: 35,
    }));
    const ranked = rankEntityHotspots(samples);
    assert.equal(ranked.length, 1);
    assert.equal(ranked[0].flagged, true);
    assert.ok(formatHotspotReport(ranked, 65).includes("[HOT]"));
  });

  it("registers all 6 /ga:* commands via startup and uses a single scheduler in main.js", () => {
    const cmdSrc = fs.readFileSync(path.join(ROOT, "packs/gallium/bp/scripts/runtime/commands.js"), "utf8");
    for (const name of ["ga:tps", "ga:status", "ga:hotspots", "ga:toggle", "ga:culling", "ga:crowd"]) {
      assert.ok(cmdSrc.includes(`name: "${name}"`), `missing command ${name}`);
    }
    const mainSrc = fs.readFileSync(path.join(ROOT, "packs/gallium/bp/scripts/main.js"), "utf8");
    const intervalCalls = mainSrc.match(/system\.runInterval\(/g) ?? [];
    assert.equal(intervalCalls.length, 1, "Gallium main.js must use exactly ONE unified system.runInterval");
    assert.ok(mainSrc.includes("system.beforeEvents.startup.subscribe"));
    assert.ok(mainSrc.includes("world.afterEvents.worldLoad.subscribe"));
  });
});
