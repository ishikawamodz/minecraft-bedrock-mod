import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
  PACK_VERSION,
  createDefaultConfig,
  createDefaultPrefs,
  deserializeConfig,
  deserializePrefs,
  getPlayerHomesKey,
  parseConfigValue,
  sanitizeConfig,
  serializeConfig,
  serializePrefs,
  snapSliderValue,
} from "../../packs/essentials/bp/scripts/logic/config.js";
import { TpsTracker } from "../../packs/essentials/bp/scripts/logic/tpsTracker.js";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const ESSENTIALS_DIR = path.join(REPO_ROOT, "packs", "essentials", "bp");

describe("essentials/config", () => {
  it("creates validated defaults, clamps out-of-range values, ignores removed back keys, and round-trips JSON", () => {
    const def = createDefaultConfig();
    assert.equal(def.homesEnabled, true);
    assert.equal(def.maxHomes, 10);
    assert.equal(def.homeCooldownSec, 30);
    assert.equal(def.tprEnabled, true);
    assert.equal(def.tprCooldownSec, 30);
    assert.equal(def.tprTimeoutSec, 60);
    assert.equal(def.deathCoordsEnabled, true);
    assert.equal(def.deathChestEnabled, true);
    assert.equal("backEnabled" in def, false);
    assert.equal("backOnDeath" in def, false);
    assert.equal("backCooldownSec" in def, false);
    assert.equal(getPlayerHomesKey("-4294967295"), "ishies:homes_-4294967295");

    const clamped = sanitizeConfig({
      maxHomes: 999,
      tprTimeoutSec: 1,
      homeCooldownSec: -10,
      homesEnabled: false,
      backEnabled: true,
      backOnDeath: true,
      backCooldownSec: 60,
      unknownKey: "ignored",
    });
    assert.equal(clamped.maxHomes, 25);
    assert.equal(clamped.tprTimeoutSec, 10);
    assert.equal(clamped.homeCooldownSec, 0);
    assert.equal(clamped.homesEnabled, false);
    assert.equal("backEnabled" in clamped, false);

    const roundTrip = deserializeConfig(serializeConfig(clamped));
    assert.deepEqual(roundTrip, clamped);
    assert.deepEqual(deserializeConfig("{bad json"), createDefaultConfig());
  });

  it("snaps ModalFormData slider default values cleanly to valid steps within [min, max]", () => {
    assert.equal(snapSliderValue(30, 0, 300, 5), 30);
    assert.equal(snapSliderValue(32, 0, 300, 5), 30);
    assert.equal(snapSliderValue(33, 0, 300, 5), 35);
    assert.equal(snapSliderValue(-10, 0, 300, 5), 0);
    assert.equal(snapSliderValue(999, 0, 300, 5), 300);
    assert.equal(snapSliderValue(12, 10, 300, 5), 10);
    assert.equal(snapSliderValue(13, 10, 300, 5), 15);
    assert.equal(snapSliderValue(10, 1, 25, 1), 10);
    assert.equal(snapSliderValue(Number.NaN, 10, 300, 5), 10);
    assert.equal(snapSliderValue(99, 0, 12, 5), 10);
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

  it("round-trips simplified per-player preferences and ignores legacy deathChest field", () => {
    assert.deepEqual(createDefaultPrefs(), { tpToggle: true });
    const encoded = serializePrefs({ tpToggle: false });
    assert.deepEqual(deserializePrefs(encoded), { tpToggle: false });
    assert.deepEqual(
      deserializePrefs(JSON.stringify({ tpToggle: false, deathChest: false })),
      { tpToggle: false },
    );
    assert.deepEqual(
      deserializePrefs(JSON.stringify({ deathChest: false })),
      { tpToggle: true },
    );
    assert.deepEqual(deserializePrefs("corrupt"), createDefaultPrefs());
  });
});

describe("essentials/tpsTracker", () => {
  it("computes rolling 20-tick and 100-tick TPS and MSPT accurately from 20-tick (tick, nowMs) samples", () => {
    const tracker = new TpsTracker();
    assert.equal(tracker.capacity, 6);
    assert.deepEqual(tracker.getMetrics(), { tps20: 20, tps100: 20, mspt: 50, samples: 0 });

    // 5 intervals of 20 ticks at 1000ms each -> 20.0 TPS, 50.0ms MSPT
    let tick = 0;
    let nowMs = 1000;
    tracker.recordSample(tick, nowMs);
    for (let i = 0; i < 5; i++) {
      tick += 20;
      nowMs += 1000;
      tracker.recordSample(tick, nowMs);
    }
    const steady = tracker.getMetrics();
    assert.equal(steady.tps20, 20);
    assert.equal(steady.tps100, 20);
    assert.equal(steady.mspt, 50);
    assert.equal(steady.samples, 5);

    // 1 slow 20-tick interval taking 2000ms -> tps20 = 10.0, mspt = 100.0, tps100 = 100 / 6s = 16.67
    tick += 20;
    nowMs += 2000;
    tracker.recordSample(tick, nowMs);
    const lagged = tracker.getMetrics();
    assert.equal(lagged.tps20, 10);
    assert.equal(lagged.mspt, 100);
    assert.equal(lagged.tps100, 16.67);

    // Fast catch-up interval (20 ticks in 500ms -> 40 raw TPS) clamps TPS at 20.0 with 25ms MSPT
    const fastTracker = new TpsTracker();
    fastTracker.recordSample(0, 0);
    fastTracker.recordSample(20, 500);
    assert.equal(fastTracker.getMetrics().tps20, 20);
    assert.equal(fastTracker.getMetrics().tps100, 20);
    assert.equal(fastTracker.getMetrics().mspt, 25);
    assert.equal(fastTracker.getMetrics().samples, 1);
  });
});

describe("essentials/pack hygiene", () => {
  it("enforces strict 7-bit ASCII LF encoding, zero forbidden tokens, and stable @minecraft/server-ui 2.0.0", () => {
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
    assert.ok(files.length >= 11);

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
    }

    const manifest = JSON.parse(fs.readFileSync(path.join(ESSENTIALS_DIR, "manifest.json"), "utf8"));
    const uiDep = manifest.dependencies.find((d) => d.module_name === "@minecraft/server-ui");
    assert.deepEqual(uiDep, { module_name: "@minecraft/server-ui", version: "2.0.0" });
    assert.equal(PACK_VERSION, "1.2.1");
    assert.equal(PACK_VERSION, manifest.header.version.join("."));
    assert.deepEqual(manifest.header.min_engine_version, [1, 26, 70]);

    const commandsSrc = fs.readFileSync(
      path.join(ESSENTIALS_DIR, "scripts", "runtime", "commands.js"),
      "utf8",
    );
    assert.equal(commandsSrc.includes('"es:back"'), false, "es:back must be removed in v1.2.x");
    assert.equal(
      commandsSrc.includes("CommandPermissionLevel.GameDirectors"),
      false,
      "commands.js must use CommandPermissionLevel.Admin instead of GameDirectors",
    );
    assert.ok(
      commandsSrc.includes("CommandPermissionLevel.Admin"),
      "commands.js must align Operator commands to CommandPermissionLevel.Admin",
    );
    for (const cmd of [
      "es:gui",
      "es:help",
      "es:home",
      "es:tpr",
      "es:give",
      "es:gamemode",
      "es:tp",
      "es:tppos",
      "es:time",
      "es:weather",
      "es:heal",
      "es:feed",
      "es:clear",
      "es:deathcoords",
      "es:deathchest",
      "es:tps",
      "es:status",
      "es:config",
      "es:importhome",
    ]) {
      assert.ok(commandsSrc.includes(`"${cmd}"`), `commands.js must register ${cmd}`);
    }

    const guiSrc = fs.readFileSync(
      path.join(ESSENTIALS_DIR, "scripts", "runtime", "gui.js"),
      "utf8",
    );
    assert.ok(guiSrc.includes("MessageFormData"), "gui.js must use MessageFormData for delete confirmation");

    const stateStoreSrc = fs.readFileSync(
      path.join(ESSENTIALS_DIR, "scripts", "runtime", "stateStore.js"),
      "utf8",
    );
    assert.ok(
      stateStoreSrc.includes("safeDismountPlayer(player)"),
      "stateStore.js must dismount riders before teleporting",
    );

    const langText = fs.readFileSync(path.join(ESSENTIALS_DIR, "texts", "en_US.lang"), "utf8");
    const packNameLine = langText.split("\n").find((line) => line.startsWith("pack.name="));
    assert.ok(packNameLine, "en_US.lang must define pack.name");
    assert.ok(
      packNameLine.includes(`v${PACK_VERSION}`),
      `en_US.lang pack.name must contain v${PACK_VERSION} (got "${packNameLine}")`,
    );
  });
});
