/**
 * Pending teleport request (TPR) state machine keyed by target player ID.
 * Supports multiple incoming/outgoing requests, duplicate prevention, timeout expiry,
 * per-requester cooldowns, and target tptoggle opt-out.
 *
 * Pure ESM module (zero @minecraft/server imports).
 */

import { sanitizeDisplayText } from "./config.js";
import { getDimensionBounds } from "./deathChestLogic.js";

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
  const first = sanitizeDisplayText(arg1, 64);
  const lowerFirst = first.toLowerCase();
  const trailing = [arg2, arg3, arg4]
    .map((part) => sanitizeDisplayText(part, 64))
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
    .map((part) => sanitizeDisplayText(part, 64))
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

// ============================================================================
// Bedrock 26.70 `/es:tpr` Falling-Target Solid-Floor Safety
// ============================================================================

export const MAX_TPR_FLOOR_SEARCH_DEPTH = 3;
export const TPR_FALLING_VY_THRESHOLD = -0.15;

export const TPR_HAZARD_BLOCK_IDS = new Set([
  "minecraft:lava",
  "minecraft:flowing_lava",
  "minecraft:fire",
  "minecraft:soul_fire",
  "minecraft:magma",
  "minecraft:campfire",
  "minecraft:soul_campfire",
  "minecraft:cactus",
  "minecraft:sweet_berry_bush",
  "minecraft:wither_rose",
  "minecraft:powder_snow",
  "minecraft:pointed_dripstone",
  "minecraft:icicle",
  "minecraft:brittle_ice",
]);

export const TPR_NON_SOLID_FLOOR_BLOCK_IDS = new Set([
  "minecraft:air",
  "minecraft:cave_air",
  "minecraft:void_air",
  "minecraft:water",
  "minecraft:flowing_water",
  "minecraft:lava",
  "minecraft:flowing_lava",
  "minecraft:structure_void",
  "minecraft:light_block",
  "minecraft:cobweb",
  "minecraft:vine",
  "minecraft:glow_lichen",
  "minecraft:short_grass",
  "minecraft:tall_grass",
  "minecraft:fern",
  "minecraft:large_fern",
  "minecraft:deadbush",
  "minecraft:seagrass",
  "minecraft:snow_layer",
]);

for (let level = 0; level <= 15; level++) {
  TPR_NON_SOLID_FLOOR_BLOCK_IDS.add(`minecraft:light_block_${level}`);
}

const EDGE_SUPPORT_OFFSETS = Object.freeze([
  Object.freeze([1, 0]),
  Object.freeze([-1, 0]),
  Object.freeze([0, 1]),
  Object.freeze([0, -1]),
  Object.freeze([1, 1]),
  Object.freeze([1, -1]),
  Object.freeze([-1, 1]),
  Object.freeze([-1, -1]),
]);

/**
 * Returns true if `typeId` is a dangerous hazard block for a TPR landing spot.
 *
 * @param {unknown} typeId
 * @returns {boolean}
 */
export function isTprHazardBlock(typeId) {
  return typeof typeId === "string" && TPR_HAZARD_BLOCK_IDS.has(typeId);
}

/**
 * Returns true if a block probe represents a safe, non-hazard solid floor.
 *
 * @param {{ typeId?: string, isAir?: boolean, isLiquid?: boolean } | string | null | undefined} blockInfo
 * @returns {boolean}
 */
export function isTprSolidFloorBlock(blockInfo) {
  if (!blockInfo) return false;
  const typeId = typeof blockInfo === "string" ? blockInfo : blockInfo.typeId;
  if (typeof typeId !== "string" || typeId.length === 0) return false;
  if (typeof blockInfo === "object") {
    if (blockInfo.isAir === true || blockInfo.isLiquid === true) return false;
  }
  if (isTprHazardBlock(typeId) || TPR_NON_SOLID_FLOOR_BLOCK_IDS.has(typeId)) {
    return false;
  }
  return true;
}

/**
 * Evaluates whether a TPR target's location has a safe solid floor beneath them.
 * - Does NOT rely on server-side `Entity.isOnGround` (unreliable on slabs/edges in BDS).
 * - Rejects falling / gliding / mid-air targets with no solid floor within 3 blocks
 *   (or over lava/fire/icicle/brittle_ice/void/unloaded chunks).
 * - Snaps short-drop falling/airborne targets cleanly onto the verified solid floor
 *   (`floorY + 1`) when 2-block non-hazard headspace is clear.
 * - Permits non-falling targets standing on full blocks, slabs, or sneaking on a block edge.
 *
 * @param {{
 *   location: { x: number, y: number, z: number, dimensionId: string },
 *   isFalling?: boolean,
 *   isGliding?: boolean,
 *   velocityY?: number,
 *   getBlock: (x: number, y: number, z: number) => ({ typeId?: string, isAir?: boolean, isLiquid?: boolean } | null | undefined)
 * }} params
 * @returns {
 *   | { ok: true, snapped: boolean, location: { x: number, y: number, z: number, dimensionId: string } }
 *   | { ok: false, reason: "invalid_location" | "unloaded_chunk" | "hazard_at_target" | "hazard_below" | "falling_no_floor" | "no_solid_floor" }
 * }
 */
export function evaluateTprTargetSafety({
  location,
  isFalling = false,
  isGliding = false,
  velocityY = 0,
  getBlock,
}) {
  if (
    !location ||
    typeof location !== "object" ||
    !Number.isFinite(location.x) ||
    !Number.isFinite(location.y) ||
    !Number.isFinite(location.z) ||
    typeof getBlock !== "function"
  ) {
    return { ok: false, reason: "invalid_location" };
  }

  const { minY, maxY } = getDimensionBounds(location.dimensionId);
  const baseX = Math.floor(location.x);
  const baseY = Math.floor(location.y);
  const baseZ = Math.floor(location.z);

  if (baseY < minY || baseY + 1 > maxY) {
    return { ok: false, reason: "no_solid_floor" };
  }

  const readBlock = (x, y, z) => {
    if (y < minY || y > maxY) return null;
    try {
      const blk = getBlock(x, y, z);
      return blk && typeof blk.typeId === "string" ? blk : null;
    } catch {
      return null;
    }
  };

  const feet = readBlock(baseX, baseY, baseZ);
  const head = readBlock(baseX, baseY + 1, baseZ);
  if (!feet || !head) {
    return { ok: false, reason: "unloaded_chunk" };
  }
  if (isTprHazardBlock(feet.typeId) || isTprHazardBlock(head.typeId)) {
    return { ok: false, reason: "hazard_at_target" };
  }

  const activelyFalling =
    isFalling === true ||
    isGliding === true ||
    (typeof velocityY === "number" &&
      Number.isFinite(velocityY) &&
      velocityY < TPR_FALLING_VY_THRESHOLD);

  if (!activelyFalling) {
    const below = readBlock(baseX, baseY - 1, baseZ);
    if (below && isTprSolidFloorBlock(below)) {
      return { ok: true, snapped: false, location };
    }
    if (below && isTprHazardBlock(below.typeId)) {
      return { ok: false, reason: "hazard_below" };
    }
    if (isTprSolidFloorBlock(feet)) {
      return { ok: true, snapped: false, location };
    }
    // Sneaking on the edge of a solid block: check immediate 3x3 ring at baseY - 1
    for (const [dx, dz] of EDGE_SUPPORT_OFFSETS) {
      const neighbor = readBlock(baseX + dx, baseY - 1, baseZ + dz);
      if (neighbor && isTprSolidFloorBlock(neighbor)) {
        return { ok: true, snapped: false, location };
      }
    }
  }

  // Probe up to MAX_TPR_FLOOR_SEARCH_DEPTH blocks downward for a solid non-hazard floor
  for (let d = 1; d <= MAX_TPR_FLOOR_SEARCH_DEPTH; d++) {
    const y = baseY - d;
    const blk = readBlock(baseX, y, baseZ);
    if (!blk) {
      return { ok: false, reason: activelyFalling ? "falling_no_floor" : "no_solid_floor" };
    }
    if (isTprHazardBlock(blk.typeId)) {
      return { ok: false, reason: "hazard_below" };
    }
    if (isTprSolidFloorBlock(blk)) {
      const standFeet = readBlock(baseX, y + 1, baseZ);
      const standHead = readBlock(baseX, y + 2, baseZ);
      if (!standFeet || !standHead) {
        return { ok: false, reason: "unloaded_chunk" };
      }
      if (isTprHazardBlock(standFeet.typeId) || isTprHazardBlock(standHead.typeId)) {
        return { ok: false, reason: "hazard_below" };
      }
      return {
        ok: true,
        snapped: true,
        location: {
          x: location.x,
          y: y + 1,
          z: location.z,
          dimensionId: location.dimensionId,
        },
      };
    }
  }

  return { ok: false, reason: activelyFalling ? "falling_no_floor" : "no_solid_floor" };
}
