// @ts-check

/** @typedef {{ x: number, y: number, z: number }} Vec3 */

/**
 * Squared distance between two 3D points.
 *
 * @param {Vec3} a
 * @param {Vec3} b
 * @returns {number}
 */
export function distSq(a, b) {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  const dz = a.z - b.z;
  return dx * dx + dy * dy + dz * dz;
}

/**
 * Runs `fn` and returns its result, or `fallback` if it throws.
 * Entities can become invalid between (and even within) ticks, so entity
 * reads and mutations are guarded through this helper.
 *
 * @template T, [F=undefined]
 * @param {() => T} fn
 * @param {F} [fallback]
 * @returns {T | F}
 */
export function attempt(fn, fallback) {
  try {
    return fn();
  } catch {
    return /** @type {F} */ (fallback);
  }
}

/**
 * Measures active milliseconds spent working inside a generator job,
 * excluding ticks spent yielded between slices.
 *
 * @param {() => number} clock
 */
export function createSliceTimer(clock) {
  let active = 0;
  let mark = clock();
  let running = true;
  return {
    pause() {
      if (running) {
        active += clock() - mark;
        running = false;
      }
    },
    resume() {
      mark = clock();
      running = true;
    },
    /** @returns {number} total active milliseconds */
    stop() {
      this.pause();
      return active;
    },
  };
}

/**
 * Splits a positive integer item count `total` into an array of stack sizes
 * each `<= maxAmount` (as many full `maxAmount` stacks as possible plus an
 * optional remainder stack).
 *
 * @param {number} total
 * @param {number} maxAmount
 * @returns {number[]}
 */
export function splitAmountIntoStacks(total, maxAmount) {
  if (
    !Number.isFinite(total) ||
    !Number.isFinite(maxAmount) ||
    total <= 0 ||
    maxAmount < 1
  ) {
    return [];
  }
  const intTotal = Math.floor(total);
  const intMax = Math.floor(maxAmount);
  if (intTotal <= 0 || intMax < 1) {
    return [];
  }
  const fullStacks = Math.floor(intTotal / intMax);
  const remainder = intTotal % intMax;
  const out = [];
  for (let i = 0; i < fullStacks; i++) {
    out.push(intMax);
  }
  if (remainder > 0) {
    out.push(remainder);
  }
  return out;
}

/**
 * Plans a lossless stack-packing operation for a set of stackable item amounts.
 * Returns `null` unless packing STRICTLY reduces entity count
 * (`targetStacks < amounts.length`), preventing churn such as repacking
 * `[40, 40]` into `[64, 16]` for zero entity reduction.
 *
 * @param {number[]} amounts
 * @param {number} maxAmount
 * @returns {{
 *   total: number,
 *   targetStacks: number,
 *   fullStacks: number,
 *   remainder: number,
 *   outputAmounts: number[],
 * } | null}
 */
export function planStackPacking(amounts, maxAmount) {
  if (
    !Array.isArray(amounts) ||
    amounts.length < 2 ||
    !Number.isInteger(maxAmount) ||
    maxAmount <= 1
  ) {
    return null;
  }

  let total = 0;
  for (let i = 0; i < amounts.length; i++) {
    const amt = amounts[i];
    if (!Number.isInteger(amt) || amt <= 0) {
      return null;
    }
    total += amt;
  }

  const targetStacks = Math.ceil(total / maxAmount);
  if (targetStacks >= amounts.length) {
    return null;
  }

  const fullStacks = Math.floor(total / maxAmount);
  const remainder = total % maxAmount;
  return {
    total,
    targetStacks,
    fullStacks,
    remainder,
    outputAmounts: splitAmountIntoStacks(total, maxAmount),
  };
}

/**
 * @typedef {{
 *   id: string,
 *   x: number,
 *   y: number,
 *   z: number,
 *   lastClumpedTick?: number,
 * }} XpOrbSample
 */

/**
 * Pure spatial cell clumping planner for XP orbs.
 * Chooses the orb closest to the cell centroid as `anchor`, then selects every
 * other orb strictly outside `minClumpDistance`, within `maxClumpDistance`, and
 * off cooldown (`nowTick - lastClumpedTick >= cooldownTicks`) as `movers`.
 *
 * @template {XpOrbSample} T
 * @param {T[]} orbs
 * @param {{
 *   nowTick: number,
 *   cooldownTicks: number,
 *   minClumpDistance?: number,
 *   maxClumpDistance?: number,
 * }} options
 * @returns {{ anchor: T, movers: T[] } | null}
 */
export function planXpCellClumps(
  orbs,
  {
    nowTick,
    cooldownTicks,
    minClumpDistance = 0.5,
    maxClumpDistance = 4,
  },
) {
  if (!Array.isArray(orbs) || orbs.length < 2) {
    return null;
  }

  let sumX = 0;
  let sumY = 0;
  let sumZ = 0;
  for (let i = 0; i < orbs.length; i++) {
    sumX += orbs[i].x;
    sumY += orbs[i].y;
    sumZ += orbs[i].z;
  }
  const centroid = {
    x: sumX / orbs.length,
    y: sumY / orbs.length,
    z: sumZ / orbs.length,
  };

  let anchor = orbs[0];
  let bestCentroidDistSq = distSq(anchor, centroid);
  for (let i = 1; i < orbs.length; i++) {
    const candidate = orbs[i];
    const dSq = distSq(candidate, centroid);
    if (dSq < bestCentroidDistSq) {
      bestCentroidDistSq = dSq;
      anchor = candidate;
    }
  }

  const minSq = minClumpDistance * minClumpDistance;
  const maxSq = maxClumpDistance * maxClumpDistance;
  /** @type {T[]} */
  const movers = [];
  for (let i = 0; i < orbs.length; i++) {
    const orb = orbs[i];
    if (orb === anchor || orb.id === anchor.id) continue;
    if (orb.lastClumpedTick !== undefined && nowTick - orb.lastClumpedTick < cooldownTicks) {
      continue;
    }
    const dSq = distSq(orb, anchor);
    if (dSq > minSq && dSq <= maxSq) {
      movers.push(orb);
    }
  }

  if (movers.length === 0) {
    return null;
  }
  return { anchor, movers };
}

/**
 * @typedef {{
 *   player?: { isValid?: boolean, dimension?: { id: string }, location?: Vec3 },
 *   dim: { id: string },
 *   loc: Vec3,
 * }} PlayerAnchor
 */

/**
 * Checks whether `targetLoc` in `dimId` is within squared distance `safeSq`
 * of any anchor's live player position. Reads live `player.dimension.id` and
 * `player.location` when `player` is present so players who walked next to
 * items or XP orbs during a generator yield are never interrupted; falls back
 * to the snapshot `{ dim, loc }` only if `player` is omitted in simple mocks.
 *
 * @param {PlayerAnchor[]} anchors
 * @param {string} dimId
 * @param {Vec3} targetLoc
 * @param {number} safeSq
 * @returns {boolean}
 */
export function isNearAnyLivePlayer(anchors, dimId, targetLoc, safeSq) {
  for (let i = 0; i < anchors.length; i++) {
    const a = anchors[i];
    if (a.player) {
      const liveDimId = attempt(() => (a.player.isValid ? a.player.dimension?.id : undefined));
      if (liveDimId !== dimId) continue;
      const liveLoc = attempt(() => (a.player.isValid ? a.player.location : undefined));
      if (liveLoc && distSq(liveLoc, targetLoc) <= safeSq) {
        return true;
      }
    } else if (a.dim.id === dimId && distSq(a.loc, targetLoc) <= safeSq) {
      return true;
    }
  }
  return false;
}

/**
 * Zero-miss greedy spatial player clustering helper using the triangle-inequality
 * exact bound (`queryRadius = R + Math.ceil(cluster.maxOffset)`).
 * Accepts points with `{ x, y, z, dimId? }` or anchor objects with `{ loc: { x, y, z }, dim?: { id } }`.
 * Never clusters points across different dimensions.
 *
 * @template T
 * @param {readonly T[]} points
 * @param {number} mergeDistance
 * @returns {Array<{ anchor: T, members: T[], maxOffset: number }>}
 */
export function clusterPlayersZeroMiss(points, mergeDistance) {
  if (!Array.isArray(points) || points.length === 0) {
    return [];
  }
  const maxMerge = Number.isFinite(mergeDistance) && mergeDistance > 0 ? mergeDistance : 0;
  /** @type {Array<{ anchor: T, members: T[], maxOffset: number, _dim: string, _ax: number, _ay: number, _az: number }>} */
  const internal = [];

  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    if (!p) continue;
    const coord = /** @type {any} */ (p).loc ?? p;
    const px = coord?.x;
    const py = coord?.y;
    const pz = coord?.z;
    if (!Number.isFinite(px) || !Number.isFinite(py) || !Number.isFinite(pz)) continue;
    const dimId = /** @type {any} */ (p).dimId ?? /** @type {any} */ (p).dim?.id ?? "";

    let placed = false;
    for (let c = 0; c < internal.length; c++) {
      const cluster = internal[c];
      if (cluster._dim !== dimId) continue;
      const dist = Math.hypot(px - cluster._ax, py - cluster._ay, pz - cluster._az);
      if (dist <= maxMerge) {
        cluster.members.push(p);
        if (dist > cluster.maxOffset) {
          cluster.maxOffset = dist;
        }
        placed = true;
        break;
      }
    }
    if (!placed) {
      internal.push({
        anchor: p,
        members: [p],
        maxOffset: 0,
        _dim: dimId,
        _ax: px,
        _ay: py,
        _az: pz,
      });
    }
  }

  return internal.map(({ anchor, members, maxOffset }) => ({ anchor, members, maxOffset }));
}

export const XP_SPAWN_MIN = 1;
export const XP_SPAWN_MAX = 12000;

/**
 * Clamps a single `dimension.spawnXp` amount to Bedrock 26.70's valid `[1, 12000]`
 * integer range. Returns `0` for non-finite or `<= 0` inputs.
 *
 * @param {number} amount
 * @returns {number}
 */
export function clampXpSpawnAmount(amount) {
  if (typeof amount !== "number" || !Number.isFinite(amount) || amount <= 0) {
    return 0;
  }
  const floored = Math.floor(amount);
  if (floored < XP_SPAWN_MIN) {
    return XP_SPAWN_MIN;
  }
  return Math.min(XP_SPAWN_MAX, floored);
}

/**
 * Splits a positive XP total into an array of integer chunks each within `[1, 12000]`
 * so large XP bursts never exceed Bedrock 26.70's `dimension.spawnXp` ceiling.
 *
 * @param {number} total
 * @returns {number[]}
 */
export function splitXpSpawnAmounts(total) {
  if (typeof total !== "number" || !Number.isFinite(total) || total <= 0) {
    return [];
  }
  const intTotal = Math.floor(total);
  if (intTotal < XP_SPAWN_MIN) {
    return [];
  }
  return splitAmountIntoStacks(intTotal, XP_SPAWN_MAX);
}

/**
 * Safely spawns XP orbs via Bedrock 26.70 `dimension.spawnXp(amount, location)`,
 * strictly clamping/splitting every call into `[1, 12000]` chunks and guarding
 * against unloaded-chunk / out-of-world throws.
 *
 * @param {{ spawnXp?: (amount: number, location: Vec3) => unknown } | null | undefined} dimension
 * @param {number} amount
 * @param {Vec3 | null | undefined} location
 * @returns {number} total XP successfully spawned
 */
export function safeSpawnXp(dimension, amount, location) {
  if (!dimension || typeof dimension.spawnXp !== "function" || !location) {
    return 0;
  }
  if (!Number.isFinite(location.x) || !Number.isFinite(location.y) || !Number.isFinite(location.z)) {
    return 0;
  }
  const chunks = splitXpSpawnAmounts(amount);
  let spawned = 0;
  for (let i = 0; i < chunks.length; i++) {
    const chunk = clampXpSpawnAmount(chunks[i]);
    if (chunk < XP_SPAWN_MIN) continue;
    const ok = attempt(() => {
      dimension.spawnXp(chunk, location);
      return true;
    }, false);
    if (ok) {
      spawned += chunk;
    }
  }
  return spawned;
}


