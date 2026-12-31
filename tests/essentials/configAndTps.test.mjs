import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
  createDefaultConfig,
  createDefaultPrefs,
  deserializeConfig,
  deserializePrefs,
  parseConfigValue,
  sanitizeConfig,
  serializeConfig,
  serializePrefs,
} from "../../packs/essentials/bp/scripts/logic/config.js";
import { TpsTracker } from "../../packs/essentials/bp/scripts/logic/tpsTracker.js";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const ESSENTIALS_DIR = path.join(REPO_ROOT, "packs", "essentials", "bp");

describe("essentials/config", () => {
  it("creates validated defaults, clamps out-of-range values, and round-trips JSON", () => {
    const def = createDefaultConfig();
    assert.equal(def.homesEnabled, true);
    assert.equal(def.maxHomes, 5);
    assert.equal(def.homeCooldownSec, 5);
    assert.equal(def.tprEnabled, true);
    assert.equal(def.tprCooldownSec, 15);
    assert.equal(def.tprTimeoutSec, 60);
    assert.equal(def.backEnabled, true);
    assert.equal(def.backOnDeath, true);
    assert.equal(def.backCooldownSec, 5);
    assert.equal(def.deathCoordsEnabled, true);
    assert.equal(def.deathChestEnabled, true);

    const clamped = sanitizeConfig({
      maxHomes: 999,
      tprTimeoutSec: 1,
      homeCooldownSec: -10,
      homesEnabled: false,
      unknownKey: "ignored",
    });
    assert.equal(clamped.maxHomes, 25);
    assert.equal(clamped.tprTimeoutSec, 10);
    assert.equal(clamped.homeCooldownSec, 0);
    assert.equal(clamped.homesEnabled, false);

    const roundTrip = deserializeConfig(serializeConfig(clamped));
    assert.deepEqual(roundTrip, clamped);
    assert.deepEqual(deserializeConfig("{bad json"), createDefaultConfig());
  });

  it("parses and validates /es:config key/value inputs", () => {
    assert.deepEqual(parseConfigValue("homesEnabled", "false"), {
      ok: true,
      key: "homesEnabled",
      value: false,
    });
    assert.deepEqual(parseConfigValue("maxHomes", "12"), {
      ok: true,
      key: "maxHomes",
      value: 12,
    });
    assert.equal(parseConfigValue("maxHomes", "0").ok, false);
    assert.equal(parseConfigValue("maxHomes", "26").ok, false);
    assert.equal(parseConfigValue("maxHomes", "abc").ok, false);
    assert.equal(parseConfigValue("tprTimeoutSec", "9").ok, false);
    assert.equal(parseConfigValue("homesEnabled", "maybe").ok, false);
    assert.equal(parseConfigValue("nonexistent", "true").ok, false);
  });

  it("round-trips per-player preferences safely", () => {
    assert.deepEqual(createDefaultPrefs(), { tpToggle: true, deathChest: true });
    const encoded = serializePrefs({ tpToggle: false, deathChest: false });
    assert.deepEqual(deserializePrefs(encoded), { tpToggle: false, deathChest: false });
    assert.deepEqual(deserializePrefs("corrupt"), createDefaultPrefs());
  });
});

describe("essentials/tpsTracker", () => {
  it("computes rolling 20-tick and 100-tick TPS and MSPT accurately", () => {
    const tracker = new TpsTracker(100);
    assert.deepEqual(tracker.getMetrics(), { tps20: 20, tps100: 20, mspt: 50, samples: 0 });

    // 100 ticks at 50ms -> 20.0 TPS, 50.0ms MSPT
    let t = 1000;
    tracker.recordTick(t);
    for (let i = 0; i < 100; i++) {
      t += 50;
      tracker.recordTick(t);
    }
    const steady = tracker.getMetrics();
    assert.equal(steady.tps20, 20);
    assert.equal(steady.tps100, 20);
    assert.equal(steady.mspt, 50);
    assert.equal(steady.samples, 100);

    // 20 slow ticks at 100ms -> tps20 = 10.0, mspt = 100.0, tps100 between 10 and 20
    for (let i = 0; i < 20; i++) {
      t += 100;
      tracker.recordTick(t);
    }
    const lagged = tracker.getMetrics();
    assert.equal(lagged.tps20, 10);
    assert.equal(lagged.mspt, 100);
    assert.ok(lagged.tps100 > 10 && lagged.tps100 < 20);

    // Fast catch-up ticks (25ms) clamp TPS at 20.0
    const fastTracker = new TpsTracker(100);
    let ft = 0;
    for (let i = 0; i <= 25; i++) {
      fastTracker.recordTick(ft);
      ft += 25;
    }
    assert.equal(fastTracker.getMetrics().tps20, 20);
    assert.equal(fastTracker.getMetrics().mspt, 25);
  });
});

describe("essentials/pack hygiene", () => {
  it("enforces strict 7-bit ASCII LF encoding and zero forbidden tokens across all text files", () => {
    const textExts = new Set([".js", ".mjs", ".json", ".lang"]);
    const files = [];

    function walk(dir) {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          walk(full);
        } else if (entry.isFile() && textExts.has(path.extname(entry.name))) {
          files.push(full);
        }
      }
    }
    walk(ESSENTIALS_DIR);
    assert.ok(files.length >= 10);

    for (const filePath of files) {
      const buf = fs.readFileSync(filePath);
      const rel = path.relative(REPO_ROOT, filePath);
      for (let i = 0; i < buf.length; i++) {
        const b = buf[i];
        assert.ok(b <= 0x7f, `${rel}: non-ASCII byte 0x${b.toString(16)} at offset ${i}`);
        assert.notEqual(b, 0x0d, `${rel}: CR byte found at offset ${i} (must be LF only)`);
      }
      const text = buf.toString("utf8");
      assert.equal(text.includes("tdt_"), false, `${rel}: forbidden tdt_ token`);
      assert.equal(text.includes("-beta"), false, `${rel}: forbidden -beta token`);
      assert.equal(text.includes("@minecraft/server-ui"), false, `${rel}: forbidden server-ui`);
    }
  });
});
