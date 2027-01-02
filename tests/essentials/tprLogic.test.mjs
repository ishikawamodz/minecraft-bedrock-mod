import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  acceptRequest,
  cancelRequest,
  cleanupPlayerTpr,
  countActiveRequests,
  createRequest,
  createTprState,
  denyRequest,
  evaluateTprTargetSafety,
  getOutgoingRequests,
  isTprHazardBlock,
  isTprSolidFloorBlock,
  parseTprCommandArgs,
  pruneExpiredRequests,
} from "../../packs/essentials/bp/scripts/logic/tprLogic.js";

describe("essentials/tprLogic", () => {
  it("creates, accepts most-recent or specific requests, denies, and cancels", () => {
    const state = createTprState();

    // Self request rejected
    const selfRes = createRequest(state, {
      requesterId: "p1",
      requesterName: "Steve",
      targetId: "p1",
      targetName: "Steve",
      nowTick: 100,
      cooldownSec: 15,
      timeoutSec: 60,
    });
    assert.equal(selfRes.ok, false);
    assert.equal(selfRes.reason, "self");

    // Target with tptoggle off rejected
    const disabledRes = createRequest(state, {
      requesterId: "p1",
      requesterName: "Steve",
      targetId: "p2",
      targetName: "Alex",
      nowTick: 100,
      cooldownSec: 15,
      timeoutSec: 60,
      targetAcceptsTpr: false,
    });
    assert.equal(disabledRes.ok, false);
    assert.equal(disabledRes.reason, "target_disabled");

    // Create two incoming requests to p3
    const r1 = createRequest(state, {
      requesterId: "p1",
      requesterName: "Steve",
      targetId: "p3",
      targetName: "Target",
      nowTick: 100,
      cooldownSec: 15,
      timeoutSec: 60,
    });
    assert.equal(r1.ok, true);
    assert.equal(getOutgoingRequests(state, "p1", 100).length, 1);

    // Duplicate active request to same target rejected
    const dup = createRequest(state, {
      requesterId: "p1",
      requesterName: "Steve",
      targetId: "p3",
      targetName: "Target",
      nowTick: 120,
      cooldownSec: 15,
      timeoutSec: 60,
    });
    assert.equal(dup.ok, false);
    assert.equal(dup.reason, "duplicate");

    // Cooldown prevents immediate request to another target
    const cd = createRequest(state, {
      requesterId: "p1",
      requesterName: "Steve",
      targetId: "p2",
      targetName: "Alex",
      nowTick: 120,
      cooldownSec: 15,
      timeoutSec: 60,
    });
    assert.equal(cd.ok, false);
    assert.equal(cd.reason, "cooldown");
    assert.equal(cd.remainingSec, 14);

    // Second requester sends to p3 at tick 200
    const r2 = createRequest(state, {
      requesterId: "p2",
      requesterName: "Alex",
      targetId: "p3",
      targetName: "Target",
      nowTick: 200,
      cooldownSec: 15,
      timeoutSec: 60,
    });
    assert.equal(r2.ok, true);
    assert.equal(countActiveRequests(state, 200), 2);

    // Accept without requester picks most recent (p2)
    const acc = acceptRequest(state, { targetId: "p3", nowTick: 250 });
    assert.equal(acc.ok, true);
    assert.equal(acc.request.requesterId, "p2");

    // Deny remaining request from p1
    const den = denyRequest(state, { targetId: "p3", requesterId: "p1", nowTick: 260 });
    assert.equal(den.ok, true);
    assert.equal(den.request.requesterId, "p1");
    assert.equal(countActiveRequests(state, 260), 0);
  });

  it("handles timeout expiry, cancellation, and disconnect cleanup", () => {
    const state = createTprState();
    createRequest(state, {
      requesterId: "p1",
      requesterName: "Steve",
      targetId: "p2",
      targetName: "Alex",
      nowTick: 1000,
      cooldownSec: 5,
      timeoutSec: 10,
    });

    // Not expired at tick 1199
    assert.equal(pruneExpiredRequests(state, 1199).length, 0);
    // Expired at tick 1200 (1000 + 10*20)
    const expired = pruneExpiredRequests(state, 1200);
    assert.equal(expired.length, 1);
    assert.equal(expired[0].requesterId, "p1");

    // Cancel active outgoing request
    createRequest(state, {
      requesterId: "p1",
      requesterName: "Steve",
      targetId: "p2",
      targetName: "Alex",
      nowTick: 2000,
      cooldownSec: 5,
      timeoutSec: 60,
    });
    const cancelled = cancelRequest(state, { requesterId: "p1", nowTick: 2010 });
    assert.equal(cancelled.ok, true);
    assert.equal(cancelled.cancelled.length, 1);
    assert.equal(cancelRequest(state, { requesterId: "p1", nowTick: 2020 }).ok, false);

    // Cleanup on leave removes incoming & outgoing
    createRequest(state, {
      requesterId: "p1",
      requesterName: "Steve",
      targetId: "p2",
      targetName: "Alex",
      nowTick: 3000,
      cooldownSec: 5,
      timeoutSec: 60,
    });
    cleanupPlayerTpr(state, "p2");
    assert.equal(countActiveRequests(state, 3000), 0);
  });

  it("parses consolidated /es:tpr subcommands, aliases, @accept literal targets, and unquoted multi-word names", () => {
    // Accept aliases
    assert.deepEqual(parseTprCommandArgs("accept"), { kind: "accept", query: "" });
    assert.deepEqual(parseTprCommandArgs("A"), { kind: "accept", query: "" });
    assert.deepEqual(parseTprCommandArgs("yes"), { kind: "accept", query: "" });
    assert.deepEqual(parseTprCommandArgs("y"), { kind: "accept", query: "" });
    assert.deepEqual(parseTprCommandArgs("accept", "Cool", "Builder"), {
      kind: "accept",
      query: "Cool Builder",
    });

    // Deny aliases
    assert.deepEqual(parseTprCommandArgs("deny"), { kind: "deny", query: "" });
    assert.deepEqual(parseTprCommandArgs("d"), { kind: "deny", query: "" });
    assert.deepEqual(parseTprCommandArgs("no"), { kind: "deny", query: "" });
    assert.deepEqual(parseTprCommandArgs("n"), { kind: "deny", query: "" });
    assert.deepEqual(parseTprCommandArgs("decline", "Steve"), { kind: "deny", query: "Steve" });

    // Cancel, toggle, list, help
    assert.deepEqual(parseTprCommandArgs("help"), { kind: "help" });
    assert.deepEqual(parseTprCommandArgs("?"), { kind: "help" });
    assert.deepEqual(parseTprCommandArgs("cancel"), { kind: "cancel" });
    assert.deepEqual(parseTprCommandArgs("c"), { kind: "cancel" });
    assert.deepEqual(parseTprCommandArgs("toggle"), { kind: "toggle" });
    assert.deepEqual(parseTprCommandArgs("list"), { kind: "list" });
    assert.deepEqual(parseTprCommandArgs("ls"), { kind: "list" });

    // Operator on/off toggles
    assert.deepEqual(parseTprCommandArgs("on"), { kind: "set_enabled", enabled: true });
    assert.deepEqual(parseTprCommandArgs("enable"), { kind: "set_enabled", enabled: true });
    assert.deepEqual(parseTprCommandArgs("off"), { kind: "set_enabled", enabled: false });
    assert.deepEqual(parseTprCommandArgs("disable"), { kind: "set_enabled", enabled: false });

    // Literal @accept targets a player named "accept" instead of invoking the accept subcommand
    assert.deepEqual(parseTprCommandArgs("@accept"), { kind: "send", query: "@accept" });

    // Unquoted multi-word player name works without quotes on mobile (including 0-arg keyword prefixes)
    assert.deepEqual(parseTprCommandArgs("Cool", "Builder"), {
      kind: "send",
      query: "Cool Builder",
    });
    assert.deepEqual(parseTprCommandArgs("The", "Cool", "Red", "Builder"), {
      kind: "send",
      query: "The Cool Red Builder",
    });
    assert.deepEqual(parseTprCommandArgs("On", "Fire"), {
      kind: "send",
      query: "On Fire",
    });
    assert.deepEqual(parseTprCommandArgs("C", "Gaming"), {
      kind: "send",
      query: "C Gaming",
    });

    // Strips NUL and BiDi override characters from TPR arguments
    assert.deepEqual(parseTprCommandArgs("accept\u0000", "Al\u202eex"), {
      kind: "accept",
      query: "Alex",
    });
    assert.deepEqual(parseTprCommandArgs("Ste\u2066ve\u0000"), {
      kind: "send",
      query: "Steve",
    });
  });

  it("enforces /es:tpr falling-target solid-floor safety and short-drop floor snapping", () => {
    assert.equal(isTprHazardBlock("minecraft:lava"), true);
    assert.equal(isTprHazardBlock("minecraft:stone"), false);
    assert.equal(isTprSolidFloorBlock({ typeId: "minecraft:stone", isAir: false, isLiquid: false }), true);
    assert.equal(isTprSolidFloorBlock({ typeId: "minecraft:air", isAir: true, isLiquid: false }), false);
    assert.equal(isTprSolidFloorBlock({ typeId: "minecraft:water", isAir: false, isLiquid: true }), false);
    assert.equal(isTprSolidFloorBlock({ typeId: "minecraft:lava", isAir: false, isLiquid: true }), false);

    const makeWorld = (blocks) => (x, y, z) => {
      const key = `${x},${y},${z}`;
      if (Object.prototype.hasOwnProperty.call(blocks, key)) {
        return blocks[key];
      }
      return { typeId: "minecraft:air", isAir: true, isLiquid: false };
    };

    // 1. Grounded target standing on stone -> safe without snapping
    const grounded = evaluateTprTargetSafety({
      location: { x: 10.5, y: 64, z: 20.5, dimensionId: "minecraft:overworld" },
      isFalling: false,
      isOnGround: true,
      getBlock: makeWorld({
        "10,63,20": { typeId: "minecraft:stone", isAir: false, isLiquid: false },
      }),
    });
    assert.equal(grounded.ok, true);
    assert.equal(grounded.snapped, false);
    assert.equal(grounded.location.y, 64);

    // 2. Sneaking on block edge (air directly below, solid adjacent block) -> safe
    const edgeSneak = evaluateTprTargetSafety({
      location: { x: 10.2, y: 64, z: 20.2, dimensionId: "minecraft:overworld" },
      isFalling: false,
      isOnGround: true,
      getBlock: makeWorld({
        "11,63,20": { typeId: "minecraft:cobblestone", isAir: false, isLiquid: false },
      }),
    });
    assert.equal(edgeSneak.ok, true);
    assert.equal(edgeSneak.snapped, false);

    // 3. Falling target high in air (no solid floor within 3 blocks) -> rejected
    const fallingVoid = evaluateTprTargetSafety({
      location: { x: 10.5, y: 120, z: 20.5, dimensionId: "minecraft:overworld" },
      isFalling: true,
      isOnGround: false,
      velocityY: -0.8,
      getBlock: makeWorld({}),
    });
    assert.deepEqual(fallingVoid, { ok: false, reason: "falling_no_floor" });

    // 4. Gliding target over ravine -> rejected
    const gliding = evaluateTprTargetSafety({
      location: { x: 10.5, y: 100, z: 20.5, dimensionId: "minecraft:overworld" },
      isFalling: false,
      isOnGround: false,
      isGliding: true,
      getBlock: makeWorld({}),
    });
    assert.deepEqual(gliding, { ok: false, reason: "falling_no_floor" });

    // 5. Short-drop falling target (2 blocks above stone, clear headspace) -> snapped to floor + 1
    const shortDrop = evaluateTprTargetSafety({
      location: { x: 10.5, y: 66, z: 20.5, dimensionId: "minecraft:overworld" },
      isFalling: true,
      isOnGround: false,
      velocityY: -0.3,
      getBlock: makeWorld({
        "10,63,20": { typeId: "minecraft:stone", isAir: false, isLiquid: false },
      }),
    });
    assert.equal(shortDrop.ok, true);
    assert.equal(shortDrop.snapped, true);
    assert.equal(shortDrop.location.y, 64);

    // 6. Falling target over lava -> rejected with hazard_below
    const overLava = evaluateTprTargetSafety({
      location: { x: 10.5, y: 66, z: 20.5, dimensionId: "minecraft:overworld" },
      isFalling: true,
      isOnGround: false,
      getBlock: makeWorld({
        "10,64,20": { typeId: "minecraft:lava", isAir: false, isLiquid: true },
        "10,63,20": { typeId: "minecraft:netherrack", isAir: false, isLiquid: false },
      }),
    });
    assert.deepEqual(overLava, { ok: false, reason: "hazard_below" });

    // 7. Target standing in fire -> rejected with hazard_at_target
    const inFire = evaluateTprTargetSafety({
      location: { x: 10.5, y: 64, z: 20.5, dimensionId: "minecraft:overworld" },
      isFalling: false,
      isOnGround: true,
      getBlock: makeWorld({
        "10,64,20": { typeId: "minecraft:fire", isAir: false, isLiquid: false },
        "10,63,20": { typeId: "minecraft:netherrack", isAir: false, isLiquid: false },
      }),
    });
    assert.deepEqual(inFire, { ok: false, reason: "hazard_at_target" });

    // 8. Unloaded chunk (getBlock throws) -> fail-closed
    const unloaded = evaluateTprTargetSafety({
      location: { x: 10.5, y: 64, z: 20.5, dimensionId: "minecraft:overworld" },
      isFalling: false,
      getBlock: () => {
        throw new Error("Chunk unloaded");
      },
    });
    assert.deepEqual(unloaded, { ok: false, reason: "unloaded_chunk" });

    // 9. Non-falling target on a bottom slab over air (no Entity.isOnGround reliance) -> safe
    const onSlab = evaluateTprTargetSafety({
      location: { x: 10.5, y: 64.5, z: 20.5, dimensionId: "minecraft:overworld" },
      isFalling: false,
      isOnGround: false,
      getBlock: makeWorld({
        "10,64,20": { typeId: "minecraft:stone_block_slab", isAir: false, isLiquid: false },
      }),
    });
    assert.equal(onSlab.ok, true);
    assert.equal(onSlab.snapped, false);
    assert.equal(onSlab.location.y, 64.5);

    // 10. Non-falling target sneaking on block edge over air even if isOnGround is false -> safe
    const edgeNoIsOnGround = evaluateTprTargetSafety({
      location: { x: 10.2, y: 64, z: 20.2, dimensionId: "minecraft:overworld" },
      isFalling: false,
      isOnGround: false,
      getBlock: makeWorld({
        "11,63,20": { typeId: "minecraft:cobblestone", isAir: false, isLiquid: false },
      }),
    });
    assert.equal(edgeNoIsOnGround.ok, true);
    assert.equal(edgeNoIsOnGround.snapped, false);

    // 11. Hovering in open mid-air (non-falling, zero floor or edge support) -> rejected
    const hoveringMidAir = evaluateTprTargetSafety({
      location: { x: 10.5, y: 120, z: 20.5, dimensionId: "minecraft:overworld" },
      isFalling: false,
      getBlock: makeWorld({}),
    });
    assert.deepEqual(hoveringMidAir, { ok: false, reason: "no_solid_floor" });

    // 12. Bedrock 26.70 Deep Freeze hazards: minecraft:icicle & minecraft:brittle_ice
    assert.equal(isTprHazardBlock("minecraft:icicle"), true);
    assert.equal(isTprHazardBlock("minecraft:brittle_ice"), true);
    assert.equal(isTprSolidFloorBlock({ typeId: "minecraft:icicle", isAir: false, isLiquid: false }), false);
    assert.equal(isTprSolidFloorBlock({ typeId: "minecraft:brittle_ice", isAir: false, isLiquid: false }), false);

    const onBrittleIce = evaluateTprTargetSafety({
      location: { x: 10.5, y: 64, z: 20.5, dimensionId: "minecraft:overworld" },
      isFalling: false,
      getBlock: makeWorld({
        "10,63,20": { typeId: "minecraft:brittle_ice", isAir: false, isLiquid: false },
      }),
    });
    assert.deepEqual(onBrittleIce, { ok: false, reason: "hazard_below" });

    const inIcicle = evaluateTprTargetSafety({
      location: { x: 10.5, y: 64, z: 20.5, dimensionId: "minecraft:overworld" },
      isFalling: false,
      getBlock: makeWorld({
        "10,64,20": { typeId: "minecraft:icicle", isAir: false, isLiquid: false },
        "10,63,20": { typeId: "minecraft:stone", isAir: false, isLiquid: false },
      }),
    });
    assert.deepEqual(inIcicle, { ok: false, reason: "hazard_at_target" });

    const fallingOverIcicle = evaluateTprTargetSafety({
      location: { x: 10.5, y: 66, z: 20.5, dimensionId: "minecraft:overworld" },
      isFalling: true,
      getBlock: makeWorld({
        "10,64,20": { typeId: "minecraft:icicle", isAir: false, isLiquid: false },
        "10,63,20": { typeId: "minecraft:stone", isAir: false, isLiquid: false },
      }),
    });
    assert.deepEqual(fallingOverIcicle, { ok: false, reason: "hazard_below" });
  });
});
