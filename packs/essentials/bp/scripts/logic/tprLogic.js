/**
 * Pending teleport request (TPR) state machine keyed by target player ID.
 * Supports multiple incoming/outgoing requests, duplicate prevention, timeout expiry,
 * per-requester cooldowns, and target tptoggle opt-out.
 *
 * Pure ESM module (zero @minecraft/server imports).
 */

export const TICKS_PER_SECOND = 20;

/**
 * Creates a fresh mutable TPR state container.
 *
 * @returns {{
 *   byTarget: Map<string, Map<string, {
 *     requesterId: string,
 *     requesterName: string,
 *     targetId: string,
 *     targetName: string,
 *     createdTick: number,
 *     expiresTick: number
 *   }>>,
 *   cooldownUntilTick: Map<string, number>
 * }}
 */
export function createTprState() {
  return {
    byTarget: new Map(),
    cooldownUntilTick: new Map(),
  };
}

/**
 * Removes all expired requests at `nowTick` and returns the pruned requests.
 *
 * @param {ReturnType<typeof createTprState>} state
 * @param {number} nowTick
 */
export function pruneExpiredRequests(state, nowTick) {
  const expired = [];
  for (const [targetId, incoming] of state.byTarget.entries()) {
    for (const [requesterId, req] of incoming.entries()) {
      if (nowTick >= req.expiresTick) {
        incoming.delete(requesterId);
        expired.push(req);
      }
    }
    if (incoming.size === 0) {
      state.byTarget.delete(targetId);
    }
  }
  return expired;
}

/**
 * Creates a new pending TPR request from requester to target.
 *
 * @param {ReturnType<typeof createTprState>} state
 * @param {{
 *   requesterId: string,
 *   requesterName: string,
 *   targetId: string,
 *   targetName: string,
 *   nowTick: number,
 *   cooldownSec: number,
 *   timeoutSec: number,
 *   targetAcceptsTpr?: boolean
 * }} params
 */
export function createRequest(state, params) {
  const {
    requesterId,
    requesterName,
    targetId,
    targetName,
    nowTick,
    cooldownSec,
    timeoutSec,
    targetAcceptsTpr = true,
  } = params;

  if (!requesterId || !targetId) {
    return { ok: false, reason: "invalid" };
  }
  if (requesterId === targetId) {
    return { ok: false, reason: "self" };
  }
  if (!targetAcceptsTpr) {
    return { ok: false, reason: "target_disabled" };
  }

  pruneExpiredRequests(state, nowTick);

  const existingIncoming = state.byTarget.get(targetId);
  if (existingIncoming && existingIncoming.has(requesterId)) {
    return { ok: false, reason: "duplicate" };
  }

  const cdUntil = state.cooldownUntilTick.get(requesterId) ?? 0;
  if (nowTick < cdUntil) {
    const remainingSec = Math.max(1, Math.ceil((cdUntil - nowTick) / TICKS_PER_SECOND));
    return { ok: false, reason: "cooldown", remainingSec };
  }

  const safeTimeoutTicks = Math.max(1, Math.trunc(timeoutSec)) * TICKS_PER_SECOND;
  const safeCooldownTicks = Math.max(0, Math.trunc(cooldownSec)) * TICKS_PER_SECOND;

  const request = {
    requesterId,
    requesterName,
    targetId,
    targetName,
    createdTick: nowTick,
    expiresTick: nowTick + safeTimeoutTicks,
  };

  let incoming = state.byTarget.get(targetId);
  if (!incoming) {
    incoming = new Map();
    state.byTarget.set(targetId, incoming);
  }
  incoming.set(requesterId, request);

  if (safeCooldownTicks > 0) {
    state.cooldownUntilTick.set(requesterId, nowTick + safeCooldownTicks);
  }

  return { ok: true, request };
}

/**
 * Selects a pending request for `targetId` (by optional `requesterId`, or most recent).
 *
 * @param {ReturnType<typeof createTprState>} state
 * @param {string} targetId
 * @param {string | null | undefined} requesterId
 * @param {number} nowTick
 */
function takeIncomingRequest(state, targetId, requesterId, nowTick) {
  pruneExpiredRequests(state, nowTick);

  const incoming = state.byTarget.get(targetId);
  if (!incoming || incoming.size === 0) {
    return { ok: false, reason: "none" };
  }

  let selected = null;
  if (typeof requesterId === "string" && requesterId.length > 0) {
    selected = incoming.get(requesterId) ?? null;
    if (!selected) {
      return { ok: false, reason: "not_found" };
    }
  } else {
    // Pick most recent incoming request
    for (const req of incoming.values()) {
      if (!selected || req.createdTick >= selected.createdTick) {
        selected = req;
      }
    }
  }

  incoming.delete(selected.requesterId);
  if (incoming.size === 0) {
    state.byTarget.delete(targetId);
  }

  return { ok: true, request: selected };
}

/**
 * Accepts a pending incoming request for `targetId`.
 *
 * @param {ReturnType<typeof createTprState>} state
 * @param {{ targetId: string, requesterId?: string | null, nowTick: number }} params
 */
export function acceptRequest(state, { targetId, requesterId = null, nowTick }) {
  return takeIncomingRequest(state, targetId, requesterId, nowTick);
}

/**
 * Denies a pending incoming request for `targetId`.
 *
 * @param {ReturnType<typeof createTprState>} state
 * @param {{ targetId: string, requesterId?: string | null, nowTick: number }} params
 */
export function denyRequest(state, { targetId, requesterId = null, nowTick }) {
  return takeIncomingRequest(state, targetId, requesterId, nowTick);
}

/**
 * Cancels all active outgoing requests initiated by `requesterId`.
 *
 * @param {ReturnType<typeof createTprState>} state
 * @param {{ requesterId: string, nowTick: number }} params
 */
export function cancelRequest(state, { requesterId, nowTick }) {
  pruneExpiredRequests(state, nowTick);

  const cancelled = [];
  for (const [targetId, incoming] of state.byTarget.entries()) {
    const req = incoming.get(requesterId);
    if (req) {
      incoming.delete(requesterId);
      cancelled.push(req);
      if (incoming.size === 0) {
        state.byTarget.delete(targetId);
      }
    }
  }

  if (cancelled.length === 0) {
    return { ok: false, reason: "none", cancelled: [] };
  }

  cancelled.sort((a, b) => b.createdTick - a.createdTick);
  return { ok: true, request: cancelled[0], cancelled };
}

/**
 * Returns the list of active incoming requests for `targetId`.
 *
 * @param {ReturnType<typeof createTprState>} state
 * @param {string} targetId
 * @param {number} nowTick
 */
export function getIncomingRequests(state, targetId, nowTick) {
  pruneExpiredRequests(state, nowTick);
  const incoming = state.byTarget.get(targetId);
  if (!incoming || incoming.size === 0) {
    return [];
  }
  return [...incoming.values()].sort((a, b) => b.createdTick - a.createdTick);
}

/**
 * Returns the list of active outgoing requests initiated by `requesterId`.
 *
 * @param {ReturnType<typeof createTprState>} state
 * @param {string} requesterId
 * @param {number} nowTick
 */
export function getOutgoingRequests(state, requesterId, nowTick) {
  pruneExpiredRequests(state, nowTick);
  const outgoing = [];
  for (const incoming of state.byTarget.values()) {
    const req = incoming.get(requesterId);
    if (req) {
      outgoing.push(req);
    }
  }
  outgoing.sort((a, b) => b.createdTick - a.createdTick);
  return outgoing;
}

/**
 * Parses consolidated `/es:tpr` command arguments.
 * Checks raw trimmed lowercase `arg1` BEFORE `@`/quote stripping so `/tpr @accept`
 * still targets a player named `accept`.
 *
 * @param {unknown} arg1
 * @param {unknown} [arg2]
 * @param {unknown} [arg3]
 * @param {unknown} [arg4]
 * @returns {
 *   | { kind: "accept", query: string }
 *   | { kind: "deny", query: string }
 *   | { kind: "cancel" }
 *   | { kind: "toggle" }
 *   | { kind: "list" }
 *   | { kind: "set_enabled", enabled: boolean }
 *   | { kind: "send", query: string }
 * }
 */
export function parseTprCommandArgs(arg1, arg2, arg3, arg4) {
  const first = typeof arg1 === "string" ? arg1.trim() : "";
  const lowerFirst = first.toLowerCase();
  const trailing = [arg2, arg3, arg4]
    .map((part) => (typeof part === "string" ? part.trim() : ""))
    .filter((part) => part.length > 0)
    .join(" ");

  if (lowerFirst === "accept" || lowerFirst === "a" || lowerFirst === "yes" || lowerFirst === "y") {
    return { kind: "accept", query: trailing };
  }
  if (
    lowerFirst === "deny" ||
    lowerFirst === "d" ||
    lowerFirst === "no" ||
    lowerFirst === "n" ||
    lowerFirst === "decline"
  ) {
    return { kind: "deny", query: trailing };
  }
  if (trailing.length === 0) {
    if (lowerFirst === "help" || lowerFirst === "?") {
      return { kind: "help" };
    }
    if (lowerFirst === "cancel" || lowerFirst === "c") {
      return { kind: "cancel" };
    }
    if (lowerFirst === "toggle") {
      return { kind: "toggle" };
    }
    if (lowerFirst === "list" || lowerFirst === "ls") {
      return { kind: "list" };
    }
    if (lowerFirst === "on" || lowerFirst === "enable") {
      return { kind: "set_enabled", enabled: true };
    }
    if (lowerFirst === "off" || lowerFirst === "disable") {
      return { kind: "set_enabled", enabled: false };
    }
  }

  const query = [arg1, arg2, arg3, arg4]
    .map((part) => (typeof part === "string" ? part.trim() : ""))
    .filter((part) => part.length > 0)
    .join(" ");
  return { kind: "send", query };
}

/**
 * Counts all active pending TPR requests across all targets.
 *
 * @param {ReturnType<typeof createTprState>} state
 * @param {number} nowTick
 * @returns {number}
 */
export function countActiveRequests(state, nowTick) {
  pruneExpiredRequests(state, nowTick);
  let total = 0;
  for (const incoming of state.byTarget.values()) {
    total += incoming.size;
  }
  return total;
}

/**
 * Cleans up all state associated with a disconnecting player.
 *
 * @param {ReturnType<typeof createTprState>} state
 * @param {string} playerId
 */
export function cleanupPlayerTpr(state, playerId) {
  state.byTarget.delete(playerId);
  state.cooldownUntilTick.delete(playerId);
  for (const [targetId, incoming] of state.byTarget.entries()) {
    if (incoming.delete(playerId) && incoming.size === 0) {
      state.byTarget.delete(targetId);
    }
  }
}
