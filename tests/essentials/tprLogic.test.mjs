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
});
