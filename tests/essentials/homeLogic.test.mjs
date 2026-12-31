import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { MAX_DYNAMIC_PROPERTY_BYTES } from "../../packs/essentials/bp/scripts/logic/config.js";
import {
  DEFAULT_HOME_NAME,
  NETHER_ID,
  OVERWORLD_ID,
  THE_END_ID,
  claimPendingImports,
  countPendingImports,
  deleteHome,
  deserializeHomes,
  deserializeLocation,
  deserializePendingImports,
  getHome,
  listHomes,
  mergeImportedHomes,
  normalizeDimensionId,
  normalizeHomeName,
  serializeHomes,
  serializeLocation,
  serializePendingImports,
  setHome,
  stageImportedHome,
} from "../../packs/essentials/bp/scripts/logic/homeLogic.js";

describe("essentials/homeLogic", () => {
  it("validates and normalizes home names with default fallback", () => {
    assert.equal(normalizeHomeName(undefined), DEFAULT_HOME_NAME);
    assert.equal(normalizeHomeName(""), DEFAULT_HOME_NAME);
    assert.equal(normalizeHomeName("  Base_1-A "), "base_1-a");
    assert.equal(normalizeHomeName("a".repeat(24)), "a".repeat(24));
    assert.equal(normalizeHomeName("a".repeat(25)), null);
    assert.equal(normalizeHomeName("bad name"), null);
    assert.equal(normalizeHomeName("bad!name"), null);
  });

  it("normalizes dimensions across canonical IDs and shorthands", () => {
    assert.equal(normalizeDimensionId(undefined), OVERWORLD_ID);
    assert.equal(normalizeDimensionId("overworld"), OVERWORLD_ID);
    assert.equal(normalizeDimensionId("minecraft:nether"), NETHER_ID);
    assert.equal(normalizeDimensionId("the_nether"), NETHER_ID);
    assert.equal(normalizeDimensionId("end"), THE_END_ID);
    assert.equal(normalizeDimensionId("minecraft:the_end"), THE_END_ID);
    assert.equal(normalizeDimensionId("mars"), null);
  });

  it("performs CRUD and enforces maxHomes while allowing overwrite of existing homes", () => {
    let homes = {};
    const r1 = setHome(homes, "base", { x: 10.126, y: 64, z: -20.5, dimensionId: OVERWORLD_ID }, 2);
    assert.equal(r1.ok, true);
    assert.equal(r1.replaced, false);
    assert.deepEqual(r1.home, { x: 10.13, y: 64, z: -20.5, dimensionId: OVERWORLD_ID });
    homes = r1.homes;

    const r2 = setHome(homes, "nether_hub", { x: 12, y: 120, z: 34, dimensionId: NETHER_ID }, 2);
    assert.equal(r2.ok, true);
    homes = r2.homes;

    // Adding 3rd home exceeds maxHomes=2
    const r3 = setHome(homes, "end_farm", { x: 0, y: 60, z: 100, dimensionId: THE_END_ID }, 2);
    assert.equal(r3.ok, false);
    assert.equal(r3.reason, "limit_reached");

    // Overwriting existing home still succeeds at limit
    const rOverwrite = setHome(homes, "base", { x: 50, y: 70, z: 80, dimensionId: OVERWORLD_ID }, 2);
    assert.equal(rOverwrite.ok, true);
    assert.equal(rOverwrite.replaced, true);
    homes = rOverwrite.homes;

    assert.equal(getHome(homes, "base").home.x, 50);
    assert.equal(getHome(homes, "missing").reason, "not_found");
    assert.deepEqual(
      listHomes(homes).map((h) => h.name),
      ["base", "nether_hub"],
    );

    const del = deleteHome(homes, "base");
    assert.equal(del.ok, true);
    assert.equal(getHome(del.homes, "base").ok, false);
    assert.equal(deleteHome(del.homes, "base").reason, "not_found");
  });

  it("serializes 25 homes compactly well under the 32,767-byte DynamicProperty limit", () => {
    let homes = {};
    for (let i = 0; i < 25; i++) {
      const dim = i % 3 === 0 ? OVERWORLD_ID : i % 3 === 1 ? NETHER_ID : THE_END_ID;
      homes = setHome(homes, `home_slot_${i}`, { x: i * 100.25, y: 64.5, z: -i * 50.75, dimensionId: dim }, 25).homes;
    }
    const encoded = serializeHomes(homes);
    assert.ok(encoded.length < 2000, `Expected compact encoding, got ${encoded.length} bytes`);
    assert.ok(encoded.length < MAX_DYNAMIC_PROPERTY_BYTES);

    const decoded = deserializeHomes(encoded);
    assert.deepEqual(decoded, homes);
    assert.deepEqual(deserializeHomes("not-json"), {});
  });

  it("round-trips single locations for last_death_v1", () => {
    const loc = { x: -128.45, y: 12, z: 512.75, dimensionId: NETHER_ID };
    const encoded = serializeLocation(loc);
    assert.deepEqual(deserializeLocation(encoded), loc);
    assert.equal(deserializeLocation("invalid"), null);
  });

  it("merges imported homes and handles offline staging + spawn claim without deleting existing homes", () => {
    const existing = {
      base: { x: 1, y: 64, z: 1, dimensionId: OVERWORLD_ID },
      mine: { x: 2, y: 12, z: 2, dimensionId: OVERWORLD_ID },
    };

    let pending = {};
    const s1 = stageImportedHome(pending, "PlayerOne", "base", { x: 99, y: 70, z: 99, dimension: "overworld" });
    assert.equal(s1.ok, true);
    pending = s1.pendingMap;

    const s2 = stageImportedHome(pending, "playerone", "end_xp", { x: 200, y: 50, z: 200, dimension: "the_end" });
    assert.equal(s2.ok, true);
    pending = s2.pendingMap;
    assert.equal(countPendingImports(pending), 2);

    // Persistence round-trip
    const roundTripped = deserializePendingImports(serializePendingImports(pending));
    assert.equal(countPendingImports(roundTripped), 2);

    // Spawn claim
    const { claimed, pendingMap: afterClaim } = claimPendingImports(roundTripped, "PlayerOne");
    assert.equal(countPendingImports(afterClaim), 0);
    assert.ok(claimed);

    // Merge without overwriting existing "base" and allowing overflow past maxHomes
    const merged = mergeImportedHomes(existing, claimed, {
      overwriteExisting: false,
      enforceMaxHomes: false,
    });
    assert.deepEqual(merged.added, ["end_xp"]);
    assert.deepEqual(merged.skipped, ["base"]);
    assert.equal(merged.homes.base.x, 1);
    assert.equal(merged.homes.mine.x, 2);
    assert.equal(merged.homes.end_xp.dimensionId, THE_END_ID);
  });
});
