import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
  NO_BLOCK_GRIEF_TYPES,
  shouldPreventBlockDamage,
  shouldSuppressExplosionBlocks,
  suppressCreeperExplosionBlocks,
} from "../../packs/no-grief-creeper/bp/scripts/core/explosionFilter.js";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

describe("no-grief-creeper explosionFilter", () => {
  it("blocks terrain damage for minecraft:creeper (normal and charged)", () => {
    assert.ok(NO_BLOCK_GRIEF_TYPES.has("minecraft:creeper"));
    assert.equal(shouldPreventBlockDamage("minecraft:creeper"), true);
  });

  it("does not block TNT, ghast, wither, end crystal, or other explosion sources", () => {
    for (const typeId of [
      "minecraft:tnt",
      "minecraft:tnt_minecart",
      "minecraft:fireball",
      "minecraft:ghast",
      "minecraft:wither",
      "minecraft:wither_skull",
      "minecraft:wither_skull_dangerous",
      "minecraft:ender_crystal",
      "minecraft:wind_charge_projectile",
    ]) {
      assert.equal(shouldPreventBlockDamage(typeId), false, `${typeId} should not be blocked`);
    }
  });

  it("safely returns false for invalid or missing inputs", () => {
    for (const bad of [null, undefined, "", "creeper", 123, {}, []]) {
      assert.equal(shouldPreventBlockDamage(bad), false);
    }
  });

  it("suppresses creeper explosion blocks even when source.isValid is false", () => {
    assert.equal(
      shouldSuppressExplosionBlocks({ typeId: "minecraft:creeper", isValid: false }),
      true,
    );
    assert.equal(
      shouldSuppressExplosionBlocks({ typeId: "minecraft:creeper", isValid: true }),
      true,
    );
    assert.equal(
      shouldSuppressExplosionBlocks({ typeId: "minecraft:creeper" }),
      true,
    );
  });

  it("returns false for null, undefined, non-creeper sources, and throwing typeId getters", () => {
    assert.equal(shouldSuppressExplosionBlocks(null), false);
    assert.equal(shouldSuppressExplosionBlocks(undefined), false);
    assert.equal(
      shouldSuppressExplosionBlocks({ typeId: "minecraft:tnt", isValid: true }),
      false,
    );
    assert.equal(
      shouldSuppressExplosionBlocks({ typeId: "minecraft:tnt", isValid: false }),
      false,
    );
    const throwingSource = {
      get typeId() {
        throw new Error("Entity removed from memory");
      },
    };
    assert.equal(shouldSuppressExplosionBlocks(throwingSource), false);
  });

  it("suppressCreeperExplosionBlocks clears impacted blocks safely and never throws on invalid/throwing events", () => {
    let clearedWith = null;
    assert.equal(
      suppressCreeperExplosionBlocks({
        source: { typeId: "minecraft:creeper", isValid: false },
        setImpactedBlocks(blocks) {
          clearedWith = blocks;
        },
      }),
      true,
    );
    assert.deepEqual(clearedWith, []);

    // Non-creeper explosion must not call setImpactedBlocks
    let tntCalled = false;
    assert.equal(
      suppressCreeperExplosionBlocks({
        source: { typeId: "minecraft:tnt", isValid: true },
        setImpactedBlocks() {
          tntCalled = true;
        },
      }),
      false,
    );
    assert.equal(tntCalled, false);

    // Throwing setImpactedBlocks or missing event/method is isolated safely
    assert.equal(
      suppressCreeperExplosionBlocks({
        source: { typeId: "minecraft:creeper", isValid: false },
        setImpactedBlocks() {
          throw new Error("Explosion already cancelled");
        },
      }),
      false,
    );
    assert.equal(suppressCreeperExplosionBlocks(null), false);
    assert.equal(suppressCreeperExplosionBlocks({ source: { typeId: "minecraft:creeper" } }), false);
  });

  it("declares v1.1.3 manifest and en_US.lang with min_engine_version [1, 26, 70]", () => {
    const manifest = JSON.parse(
      fs.readFileSync(path.join(REPO_ROOT, "packs/no-grief-creeper/bp/manifest.json"), "utf8"),
    );
    assert.deepEqual(manifest.header.version, [1, 1, 3]);
    assert.deepEqual(manifest.header.min_engine_version, [1, 26, 70]);
    assert.deepEqual(manifest.modules[0].version, [1, 1, 3]);
    const lang = fs.readFileSync(
      path.join(REPO_ROOT, "packs/no-grief-creeper/bp/texts/en_US.lang"),
      "utf8",
    );
    assert.match(lang, /^pack\.name=No Grief Creeper BP v1\.1\.3$/m);
  });
});
