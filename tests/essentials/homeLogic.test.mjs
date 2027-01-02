import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { MAX_DYNAMIC_PROPERTY_BYTES } from "../../packs/essentials/bp/scripts/logic/config.js";
import {
  DEFAULT_HOME_NAME,
  NETHER_ID,
  OVERWORLD_ID,
  THE_END_ID,
  acceptShareInvite,
  addReceivedShare,
  claimPendingImports,
  cleanupPlayerShareInvites,
  countPendingImports,
  createEmptyHomeRecord,
  createShareInvite,
  createShareInviteState,
  deleteHome,
  deleteHomeFromRecord,
  denyShareInvite,
  deserializeHomeRecord,
  deserializeHomes,
  deserializeLocation,
  deserializePendingImports,
  getHome,
  getIncomingShareInvites,
  grantHomeShare,
  listHomes,
  listSharesForHome,
  mergeImportedHomes,
  normalizeDimensionId,
  normalizeHomeName,
  normalizePlayerKey,
  parseHomeTargetRef,
  pruneExpiredShareInvites,
  removeReceivedShare,
  resolveLiveSharedHome,
  revokeHomeShare,
  sanitizeLocation,
  serializeHomeRecord,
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

  it("rejects reserved prototype keys as home names and player keys and returns null-prototype maps", () => {
    for (const badKey of ["__proto__", "constructor", "prototype", "CONSTRUCTOR", "  __PROTO__ "]) {
      assert.equal(normalizeHomeName(badKey), null);
      assert.equal(normalizePlayerKey(badKey), null);
      assert.equal(
        setHome(Object.create(null), badKey, { x: 1, y: 64, z: 1, dimensionId: OVERWORLD_ID }, 5).ok,
        false,
      );
      assert.equal(
        stageImportedHome(Object.create(null), badKey, "base", { x: 1, y: 64, z: 1, dimensionId: OVERWORLD_ID }).ok,
        false,
      );
      assert.equal(
        stageImportedHome(Object.create(null), "Steve", badKey, { x: 1, y: 64, z: 1, dimensionId: OVERWORLD_ID }).ok,
        false,
      );
    }

    const res = setHome(Object.create(null), "base", { x: 1, y: 64, z: 1, dimensionId: OVERWORLD_ID }, 5);
    assert.equal(res.ok, true);
    assert.equal(Object.getPrototypeOf(res.homes), null);
    assert.equal(Object.getPrototypeOf(deserializeHomes("not-json")), null);
    assert.equal(Object.getPrototypeOf(deserializePendingImports("not-json")), null);
  });

  it("rejects null, undefined, boolean, and empty/whitespace coordinates in sanitizeLocation", () => {
    assert.equal(sanitizeLocation({ x: null, y: 64, z: 0, dimensionId: OVERWORLD_ID }), null);
    assert.equal(sanitizeLocation({ x: 0, y: undefined, z: 0, dimensionId: OVERWORLD_ID }), null);
    assert.equal(sanitizeLocation({ x: "", y: 64, z: 0, dimensionId: OVERWORLD_ID }), null);
    assert.equal(sanitizeLocation({ x: "   ", y: 64, z: 0, dimensionId: OVERWORLD_ID }), null);
    assert.equal(sanitizeLocation({ x: false, y: 64, z: 0, dimensionId: OVERWORLD_ID }), null);
    assert.equal(sanitizeLocation({ x: 0, y: true, z: 0, dimensionId: OVERWORLD_ID }), null);
    assert.equal(sanitizeLocation({ x: 0, y: 64, z: [], dimensionId: OVERWORLD_ID }), null);
    assert.deepEqual(sanitizeLocation({ x: "12.5", y: 64, z: "-3.25", dimensionId: OVERWORLD_ID }), {
      x: 12.5,
      y: 64,
      z: -3.25,
      dimensionId: OVERWORLD_ID,
    });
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
    assert.deepEqual(Object.keys(deserializeHomes("not-json")), []);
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

  it("round-trips v2 world-scoped home records and supports live offline-safe home sharing", () => {
    let owner = createEmptyHomeRecord("Steve");
    owner.paradoxMigrated = true;
    owner.homes = setHome(owner.homes, "base", { x: 10, y: 64, z: -20, dimensionId: OVERWORLD_ID }, 10).homes;

    // Grant share to Alex & Bob
    const g1 = grantHomeShare(owner, "base", "p_alex", "Alex");
    assert.equal(g1.ok, true);
    owner = g1.record;
    const g2 = grantHomeShare(owner, "base", "p_bob", "Bob");
    assert.equal(g2.ok, true);
    owner = g2.record;
    assert.equal(listSharesForHome(owner, "base").length, 2);

    // Recipient record tracks pointer
    let alex = createEmptyHomeRecord("Alex");
    const added = addReceivedShare(alex, "p_steve", "Steve", "base");
    assert.equal(added.ok, true);
    alex = added.record;

    // Persist & hydrate both records
    const ownerReloaded = deserializeHomeRecord(serializeHomeRecord(owner));
    const alexReloaded = deserializeHomeRecord(serializeHomeRecord(alex));
    assert.equal(ownerReloaded.ownerName, "Steve");
    assert.equal(ownerReloaded.paradoxMigrated, true);
    assert.equal(alexReloaded.receivedShares.length, 1);

    // Owner updates coordinates -> live resolution sees new coords even while owner is offline
    ownerReloaded.homes = setHome(
      ownerReloaded.homes,
      "base",
      { x: 500, y: 80, z: -300, dimensionId: NETHER_ID },
      10,
    ).homes;
    const live = resolveLiveSharedHome("p_alex", ownerReloaded, "base");
    assert.equal(live.ok, true);
    assert.deepEqual(live.home, { x: 500, y: 80, z: -300, dimensionId: NETHER_ID });

    // Unshare single offline recipient by prefix
    const rev = revokeHomeShare(ownerReloaded, "base", "al");
    assert.equal(rev.ok, true);
    assert.deepEqual(rev.removed, [{ id: "p_alex", name: "Alex" }]);
    assert.equal(resolveLiveSharedHome("p_alex", rev.record, "base").reason, "revoked");
    assert.equal(resolveLiveSharedHome("p_bob", rev.record, "base").ok, true);

    const cleanedAlex = removeReceivedShare(alexReloaded, "p_steve", "base");
    assert.equal(cleanedAlex.removed, true);
    assert.equal(cleanedAlex.record.receivedShares.length, 0);

    // Delete owned home returns remaining shared recipients (Bob) for offline cleanup
    const del = deleteHomeFromRecord(rev.record, "base");
    assert.equal(del.ok, true);
    assert.deepEqual(del.revokedRecipients, [{ id: "p_bob", name: "Bob" }]);
    assert.equal(resolveLiveSharedHome("p_bob", del.record, "base").reason, "deleted");

    // Target ref parsing
    assert.deepEqual(parseHomeTargetRef("Steve:base"), { ownerQuery: "Steve", homeName: "base" });
    assert.deepEqual(parseHomeTargetRef("base"), { ownerQuery: null, homeName: "base" });
    assert.deepEqual(parseHomeTargetRef(""), { ownerQuery: null, homeName: DEFAULT_HOME_NAME });
    assert.equal(parseHomeTargetRef("Steve:bad!name"), null);
  });

  it("manages pending home share invites with accept, deny, expiry, and disconnect cleanup", () => {
    const state = createShareInviteState();
    const selfRes = createShareInvite(state, {
      ownerId: "p1",
      ownerName: "Steve",
      recipientId: "p1",
      recipientName: "Steve",
      homeName: "base",
      nowTick: 100,
    });
    assert.equal(selfRes.ok, false);
    assert.equal(selfRes.reason, "self");

    const inv1 = createShareInvite(state, {
      ownerId: "p1",
      ownerName: "Steve",
      recipientId: "p2",
      recipientName: "Alex",
      homeName: "base",
      nowTick: 100,
      timeoutTicks: 200,
    });
    assert.equal(inv1.ok, true);
    assert.equal(getIncomingShareInvites(state, "p2", 150).length, 1);

    // Duplicate blocked
    const dup = createShareInvite(state, {
      ownerId: "p1",
      ownerName: "Steve",
      recipientId: "p2",
      recipientName: "Alex",
      homeName: "base",
      nowTick: 120,
    });
    assert.equal(dup.ok, false);
    assert.equal(dup.reason, "duplicate");

    // Accept by owner:home
    const acc = acceptShareInvite(state, { recipientId: "p2", query: "steve:base", nowTick: 150 });
    assert.equal(acc.ok, true);
    assert.equal(acc.invite.homeName, "base");

    // Deny & expiry
    createShareInvite(state, {
      ownerId: "p1",
      ownerName: "Steve",
      recipientId: "p2",
      recipientName: "Alex",
      homeName: "farm",
      nowTick: 500,
      timeoutTicks: 100,
    });
    assert.equal(pruneExpiredShareInvites(state, 599).length, 0);
    assert.equal(pruneExpiredShareInvites(state, 600).length, 1);

    createShareInvite(state, {
      ownerId: "p1",
      ownerName: "Steve",
      recipientId: "p2",
      recipientName: "Alex",
      homeName: "end",
      nowTick: 700,
    });
    const denied = denyShareInvite(state, { recipientId: "p2", query: "Steve", nowTick: 710 });
    assert.equal(denied.ok, true);

    createShareInvite(state, {
      ownerId: "p1",
      ownerName: "Steve",
      recipientId: "p2",
      recipientName: "Alex",
      homeName: "nether",
      nowTick: 800,
    });
    cleanupPlayerShareInvites(state, "p2");
    assert.equal(getIncomingShareInvites(state, "p2", 810).length, 0);
  });

  it("assigns deterministic shared-home aliases (base, base1, base2) and deserializes legacy 3-element pointers", () => {
    let rec = createEmptyHomeRecord("Bob");
    // Bob already owns a personal home named "base"
    rec.homes = setHome(rec.homes, "base", { x: 1, y: 64, z: 1, dimensionId: OVERWORLD_ID }, 10).homes;

    // First shared "base" (from Steve) collides with owned "base" -> assigned "base1"
    const s1 = addReceivedShare(rec, "p_steve", "Steve", "base");
    assert.equal(s1.ok, true);
    assert.equal(s1.alias, "base1");
    rec = s1.record;

    // Second shared "base" (from Alex) collides with owned "base" and alias "base1" -> assigned "base2"
    const s2 = addReceivedShare(rec, "p_alex", "Alex", "base");
    assert.equal(s2.ok, true);
    assert.equal(s2.alias, "base2");
    rec = s2.record;

    // Uncolliding shared "farm" gets bare "farm"
    const s3 = addReceivedShare(rec, "p_alex", "Alex", "farm");
    assert.equal(s3.ok, true);
    assert.equal(s3.alias, "farm");
    rec = s3.record;

    // 24-char home name collision clips cleanly within 24 chars
    const longName = "a".repeat(24);
    rec.homes = setHome(rec.homes, longName, { x: 2, y: 64, z: 2, dimensionId: OVERWORLD_ID }, 10).homes;
    const sLong = addReceivedShare(rec, "p_steve", "Steve", longName);
    assert.equal(sLong.ok, true);
    assert.equal(sLong.alias.length, 24);
    assert.equal(sLong.alias, `${"a".repeat(23)}1`);
    rec = sLong.record;

    // Round-trip 4-element serialization preserves exact aliases
    const reloaded = deserializeHomeRecord(serializeHomeRecord(rec));
    assert.deepEqual(
      reloaded.receivedShares.map((r) => [r.ownerName, r.homeName, r.alias]),
      [
        ["Steve", "base", "base1"],
        ["Alex", "base", "base2"],
        ["Alex", "farm", "farm"],
        ["Steve", longName, `${"a".repeat(23)}1`],
      ],
    );

    // Backward-compatible 3-element deserialization synthesizes deterministic aliases
    const legacyJson = JSON.stringify({
      v: 2,
      n: "Bob",
      m: 1,
      h: { base: [1, 64, 1, 0] },
      r: [
        ["p_steve", "Steve", "base"],
        ["p_alex", "Alex", "base"],
      ],
    });
    const legacyLoaded = deserializeHomeRecord(legacyJson);
    assert.deepEqual(
      legacyLoaded.receivedShares.map((r) => r.alias),
      ["base1", "base2"],
    );
  });

  it("enforces true UTF-8 byte counting for MAX_DYNAMIC_PROPERTY_BYTES on multi-byte player names", () => {
    // 3-byte UTF-8 CJK char repeated 55 chars + 3 digits = 58 UTF-16 chars (168 UTF-8 bytes) per key.
    // 180 staged players -> compact packed UTF-16 length ~ 15,600 (< 32,000), but UTF-8 bytes > 35,000!
    const pending = Object.create(null);
    for (let i = 0; i < 180; i++) {
      const tag = String(i).padStart(3, "0");
      const playerKey = `${"\u6f22".repeat(55)}${tag}`;
      pending[playerKey] = {
        home: { x: 100.25, y: 64, z: -200.5, dimensionId: OVERWORLD_ID },
      };
    }
    const packedPreview = JSON.stringify({
      v: 1,
      p: Object.fromEntries(
        Object.keys(pending).map((k) => [k, { home: [100.25, 64, -200.5, 0] }]),
      ),
    });
    assert.ok(packedPreview.length < 32000, `Expected UTF-16 length < 32000, got ${packedPreview.length}`);
    assert.ok(
      Buffer.byteLength(packedPreview, "utf8") > 32000,
      `Expected UTF-8 byte length > 32000, got ${Buffer.byteLength(packedPreview, "utf8")}`,
    );

    assert.throws(() => serializePendingImports(pending), /DynamicProperty size cap/);
    const staged = stageImportedHome(pending, "extra_player", "base", {
      x: 1,
      y: 64,
      z: 1,
      dimensionId: OVERWORLD_ID,
    });
    assert.equal(staged.ok, false);
    assert.equal(staged.reason, "storage_full");
  });

  it("strips NUL/BiDi characters and blocks prototype pollution across homes, shares, and invites", () => {
    assert.equal(normalizePlayerKey("  \u202eAlex\u0000  "), "alex");
    assert.equal(normalizePlayerKey("__proto__"), null);
    assert.equal(normalizePlayerKey("constructor"), null);

    // Malicious JSON with own __proto__ key and BiDi/NUL in owner/share names
    const poisonedJson =
      '{"v":2,"n":"Ste\\u202eve\\u0000","m":1,"h":{"__proto__":[1,2,3,0],"base":[10,64,-20,0]},"s":{"base":[["__proto__","Evil"],["p2","Al\\u0000ex\\u202e"]]},"r":[["__proto__","Bad","base"],["p3","Bo\\u2066b\\u0000","farm"]]}';
    const loaded = deserializeHomeRecord(poisonedJson);
    assert.equal(loaded.ownerName, "Steve");
    assert.equal(Object.getPrototypeOf(loaded.homes), null);
    assert.equal(Object.prototype.hasOwnProperty.call(loaded.homes, "__proto__"), false);
    assert.deepEqual(loaded.shares.base, [{ id: "p2", name: "Alex" }]);
    assert.equal(loaded.receivedShares.length, 1);
    assert.equal(loaded.receivedShares[0].ownerName, "Bob");

    // grantHomeShare & addReceivedShare reject prototype-key IDs and strip BiDi/NUL
    assert.equal(grantHomeShare(loaded, "base", "__proto__", "Evil").ok, false);
    assert.equal(addReceivedShare(loaded, "constructor", "Evil", "base").ok, false);

    // parseHomeTargetRef strips NUL/BiDi and rejects reserved owner keys
    assert.deepEqual(parseHomeTargetRef("Al\u202eex\u0000:base"), {
      ownerQuery: "Alex",
      homeName: "base",
    });
    assert.equal(parseHomeTargetRef("__proto__:base"), null);

    // Share invite state strips NUL/BiDi from names
    const invState = createShareInviteState();
    const created = createShareInvite(invState, {
      ownerId: "p1",
      ownerName: "Ste\u202eve\u0000",
      recipientId: "p2",
      recipientName: "Al\u0000ex\u2066",
      homeName: "base",
      nowTick: 100,
    });
    assert.equal(created.ok, true);
    assert.equal(created.invite.ownerName, "Steve");
    assert.equal(created.invite.recipientName, "Alex");
  });
});
