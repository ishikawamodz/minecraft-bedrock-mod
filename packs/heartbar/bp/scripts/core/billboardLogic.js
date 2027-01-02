import { isEligibleMobType } from "./entityFilter.js";
import { formatHealthValue } from "./healthFormat.js";

export const BILLBOARD_ENTITY_ID = "ishihb:health_billboard";
export const MOB_BILLBOARD_MAX_DISTANCE = 32;
export const BILLBOARD_CLUSTER_MERGE_DISTANCE = 16;
export const CLOSE_SYNC_DISTANCE = 16;
export const CLOSE_SYNC_DIST_SQ = CLOSE_SYNC_DISTANCE * CLOSE_SYNC_DISTANCE;
export const RANGE_SCAN_INTERVAL_TICKS = 10;
export const CACHE_REFRESH_INTERVAL_TICKS = 20;
export const HEARTBEAT_INTERVAL_TICKS = 20;
export const RECONCILE_INTERVAL_TICKS = 40;
export const MAX_ACTIVE_BILLBOARDS = 20;
export const MAX_BILLBOARD_HP = 9999;
export const TELEPORT_EPSILON_SQ = 0.0004;
export const STATIONARY_IDLE_TICKS = 20;
export const STATIONARY_SYNC_INTERVAL_TICKS = 4;
export const LOS_GRACE_SCANS = 2;
export const LOS_MELEE_BYPASS_DIST_SQ = 16;

/**
 * Entity type families excluded at the C++ spatial query layer (`dimension.getEntities`)
 * and runtime guards so decorative/companion entities (e.g., Villager News 1.1 inanimate
 * companion entities) never spawn duplicate health bars.
 */
export const RANGE_SCAN_EXCLUDE_FAMILIES = Object.freeze(["inanimate"]);

/**
 * 16 verified Bedrock 1.26.70.3 runtime entity type IDs excluded at the C++ spatial
 * query layer (`dimension.getEntities`). Intentionally excludes block-only IDs like
 * `minecraft:frame` / `minecraft:glow_frame` which would throw in native `getEntities`.
 */
export const RANGE_SCAN_EXCLUDE_TYPES = Object.freeze([
  "minecraft:player",
  BILLBOARD_ENTITY_ID,
  "minecraft:item",
  "minecraft:xp_orb",
  "minecraft:arrow",
  "minecraft:thrown_trident",
  "minecraft:armor_stand",
  "minecraft:minecart",
  "minecraft:chest_minecart",
  "minecraft:hopper_minecart",
  "minecraft:tnt_minecart",
  "minecraft:command_block_minecart",
  "minecraft:boat",
  "minecraft:chest_boat",
  "minecraft:painting",
  "minecraft:leash_knot",
]);

export const BOSS_HEIGHT_OFFSETS = Object.freeze({
  "minecraft:ender_dragon": 4.5,
  "minecraft:ghast": 4.1,
  "minecraft:wither": 3.1,
  "minecraft:warden": 2.8,
});

const MIN_HEAD_OFFSET = 0.35;
const FALLBACK_HEAD_OFFSET = 1.0;
const BASE_CLEARANCE = 0.5;
const MIN_ANCHOR_HEIGHT = 0.85;

/**
 * Clamps and normalizes mob health into integer billboard sync properties (`1..9999`),
 * preserving the living display invariant (damaged mobs never show `0/max` or `max/max`,
 * full-HP mobs show `max/max`, and dead/invalid mobs return `isAlive: false`).
 *
 * @param {number} current
 * @param {number} max
 * @returns {{ hp: number, maxHp: number, isAlive: boolean }}
 */
export function clampBillboardHealth(current, max) {
  const v = formatHealthValue(current, max);
  if (v.max === 0) {
    return { hp: 0, maxHp: 1, isAlive: false };
  }

  const maxHp = Math.min(MAX_BILLBOARD_HP, Math.max(1, v.max));
  let hp;
  if (!v.isFull && v.current > 0) {
    hp = Math.min(v.current, maxHp > 1 ? maxHp - 1 : 1);
  } else {
    hp = Math.min(v.current, maxHp);
  }

  return {
    hp,
    maxHp,
    isAlive: v.max > 0 && hp > 0,
  };
}

/**
 * Determines whether a mob should have an active always-on billboard.
 * Enforces mob eligibility, inanimate-family exclusion, visibility (no invisibility effect),
 * living health state (Full HP OR Damaged), and exact 32-block player proximity cutoff.
 *
 * @param {{
 *   typeId?: unknown,
 *   isInvisible?: boolean,
 *   isInanimate?: boolean,
 *   currentHealth?: number,
 *   maxHealth?: number,
 *   nearestPlayerDistSq?: number,
 *   maxDistance?: number,
 * }} [state]
 * @returns {boolean}
 */
export function shouldMobHaveBillboard({
  typeId = "",
  isInvisible = false,
  isInanimate = false,
  currentHealth = 0,
  maxHealth = 0,
  nearestPlayerDistSq = Number.POSITIVE_INFINITY,
  maxDistance = MOB_BILLBOARD_MAX_DISTANCE,
} = {}) {
  if (!isEligibleMobType(typeId) || isInvisible || isInanimate) {
    return false;
  }
  if (!Number.isFinite(maxDistance) || maxDistance < 0) {
    return false;
  }
  if (!Number.isFinite(nearestPlayerDistSq) || nearestPlayerDistSq < 0) {
    return false;
  }
  if (nearestPlayerDistSq > maxDistance * maxDistance) {
    return false;
  }
  return clampBillboardHealth(currentHealth, maxHealth).isAlive;
}

/**
 * Resolves a mob's vertical height offset above `location.y`, using dedicated overrides
 * for tall/flying bosses so billboards and popups never dip into dragon necks or ghast cubes.
 *
 * @param {string | undefined} typeId
 * @param {{ x: number, y: number, z: number } | null | undefined} location
 * @param {{ x: number, y: number, z: number } | null | undefined} headLocation
 * @returns {number}
 */
export function resolveMobHeightOffset(typeId, location, headLocation) {
  const rawHeadOffset =
    headLocation &&
    Number.isFinite(headLocation.y) &&
    location &&
    Number.isFinite(location.y)
      ? headLocation.y - location.y
      : Number.NaN;

  if (typeId === "minecraft:ender_dragon") {
    return BOSS_HEIGHT_OFFSETS["minecraft:ender_dragon"];
  }
  if (typeId === "minecraft:ghast") {
    return BOSS_HEIGHT_OFFSETS["minecraft:ghast"];
  }
  if (typeId === "minecraft:wither") {
    const base = BOSS_HEIGHT_OFFSETS["minecraft:wither"];
    return Number.isFinite(rawHeadOffset) ? Math.max(base, rawHeadOffset + 0.35) : base;
  }
  if (typeId === "minecraft:warden") {
    const base = BOSS_HEIGHT_OFFSETS["minecraft:warden"];
    return Number.isFinite(rawHeadOffset) ? Math.max(base, rawHeadOffset + 0.15) : base;
  }

  return Number.isFinite(rawHeadOffset)
    ? Math.max(MIN_HEAD_OFFSET, rawHeadOffset)
    : FALLBACK_HEAD_OFFSET;
}

/**
 * Computes only the vertical anchor Y coordinate without allocating a position object,
 * allowing stationary-mob per-tick sync checks to run with zero heap allocations.
 *
 * @param {number} locationY
 * @param {number} heightOffset
 * @param {number} [maxY=Number.POSITIVE_INFINITY]
 * @returns {number}
 */
export function computeAnchorY(locationY, heightOffset, maxY = Number.POSITIVE_INFINITY) {
  const safeOffset = Number.isFinite(heightOffset) ? heightOffset : FALLBACK_HEAD_OFFSET;
  let y = Math.max(locationY + MIN_ANCHOR_HEIGHT, locationY + safeOffset + BASE_CLEARANCE);
  if (Number.isFinite(maxY)) {
    y = Math.min(y, maxY - 0.1);
  }
  return y;
}

/**
 * Computes the world-space anchor position for a mob's floating billboard from a pre-resolved
 * vertical height offset, using uniform clearance so named mobs stay cleanly below vanilla
 * custom names and clamping inside the dimension's build height.
 *
 * @param {{
 *   location: { x: number, y: number, z: number },
 *   heightOffset: number,
 *   maxY?: number,
 * }} params
 * @returns {{ x: number, y: number, z: number }}
 */
export function computeAnchorFromHeightOffset({
  location,
  heightOffset,
  maxY = Number.POSITIVE_INFINITY,
}) {
  return {
    x: location.x,
    y: computeAnchorY(location.y, heightOffset, maxY),
    z: location.z,
  };
}

/**
 * Computes the world-space anchor position for a mob's floating billboard using its
 * resolved height offset (with boss overrides) and clamping cleanly inside build height.
 *
 * @param {{
 *   typeId?: string,
 *   location: { x: number, y: number, z: number },
 *   headLocation?: { x: number, y: number, z: number } | null,
 *   maxY?: number,
 * }} params
 * @returns {{ x: number, y: number, z: number }}
 */
export function computeBillboardAnchor({
  typeId = "",
  location,
  headLocation,
  maxY = Number.POSITIVE_INFINITY,
}) {
  const heightOffset = resolveMobHeightOffset(typeId, location, headLocation);
  return computeAnchorFromHeightOffset({
    location,
    heightOffset,
    maxY,
  });
}

/**
 * Determines whether an active billboard should synchronize its position on `currentTick`.
 * Moving close (<=16 blocks) billboards update at full 20 Hz; moving distant billboards
 * (16-32 blocks) update at 10 Hz (even ticks); stationary billboards (unmoved for
 * `STATIONARY_IDLE_TICKS`) back off to 5 Hz (every 4th tick).
 *
 * @param {{ isClose?: boolean, currentTick?: number, isStationary?: boolean }} [params]
 * @returns {boolean}
 */
export function shouldSyncBillboardOnTick({
  isClose = true,
  currentTick = 0,
  isStationary = false,
} = {}) {
  if (isStationary) {
    return (currentTick & (STATIONARY_SYNC_INTERVAL_TICKS - 1)) === 0;
  }
  return Boolean(isClose || (currentTick & 1) === 0);
}

const TRANSPARENT_LOS_EXACT = new Set([
  "glass",
  "stained_glass",
  "glass_pane",
  "stained_glass_pane",
  "iron_bars",
  "bars",
  "leaves",
  "leaves2",
  "fence",
  "fence_gate",
  "wall",
  "ice",
  "brittle_ice",
  "icicle",
  "ice_crystal",
  "barrier",
  "copper_grate",
  "spawner",
  "trial_spawner",
  "mob_spawner",
  "scaffolding",
  "bamboo",
  "chain",
  "iron_chain",
  "vine",
  "glow_lichen",
  "web",
  "trapdoor",
  "door",
]);

export const MIN_LOS_RAY_DISTANCE = 1;
export const MAX_LOS_RAY_DISTANCE = 128;

/**
 * Clamps `dimension.getBlockFromRay` `maxDistance` strictly to `[1, 128]` for Bedrock 26.70 safety.
 *
 * @param {number} maxDistance
 * @returns {number}
 */
export function clampLosRayMaxDistance(maxDistance) {
  if (!Number.isFinite(maxDistance)) {
    return MIN_LOS_RAY_DISTANCE;
  }
  return Math.min(MAX_LOS_RAY_DISTANCE, Math.max(MIN_LOS_RAY_DISTANCE, maxDistance));
}

const TRANSPARENT_LOS_SUFFIXES = [
  "_glass",
  "_glass_pane",
  "_bars",
  "_leaves",
  "_fence",
  "_fence_gate",
  "_wall",
  "_copper_grate",
  "_spawner",
  "_chain",
  "_vine",
  "_vines",
  "_trapdoor",
  "_door",
];

/**
 * Returns true if a block `typeId` is visually transparent / non-occluding for server-side
 * line-of-sight billboard checks (glass, bars, leaves, fences, walls, grates, doors, etc.).
 *
 * @param {unknown} typeId
 * @returns {boolean}
 */
export function isTransparentLosBlock(typeId) {
  if (typeof typeId !== "string" || typeId.length === 0) {
    return false;
  }
  const colon = typeId.indexOf(":");
  const name = (colon >= 0 ? typeId.slice(colon + 1) : typeId).toLowerCase();
  if (TRANSPARENT_LOS_EXACT.has(name)) {
    return true;
  }
  for (let i = 0; i < TRANSPARENT_LOS_SUFFIXES.length; i++) {
    if (name.endsWith(TRANSPARENT_LOS_SUFFIXES[i])) {
      return true;
    }
  }
  return false;
}

/**
 * Computes the normalized unit ray direction and clipped `maxDistance` (`dist - 0.5`)
 * from `eyePos` to `targetPos` for `dimension.getBlockFromRay`.
 * Returns `null` when `dist <= 0.6` (treat as immediately visible) or coordinates are invalid.
 *
 * @param {{ x: number, y: number, z: number } | null | undefined} eyePos
 * @param {{ x: number, y: number, z: number } | null | undefined} targetPos
 * @returns {{ direction: { x: number, y: number, z: number }, maxDistance: number } | null}
 */
export function computeLosRayParams(eyePos, targetPos) {
  if (!eyePos || !targetPos) {
    return null;
  }
  const dx = targetPos.x - eyePos.x;
  const dy = targetPos.y - eyePos.y;
  const dz = targetPos.z - eyePos.z;
  if (!Number.isFinite(dx) || !Number.isFinite(dy) || !Number.isFinite(dz)) {
    return null;
  }
  const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
  if (dist <= 0.6) {
    return null;
  }
  return {
    direction: { x: dx / dist, y: dy / dist, z: dz / dist },
    maxDistance: Math.max(0, dist - 0.5),
  };
}

/**
 * Returns true while an already-tracked billboard remains within the LOS occlusion grace window
 * (`consecutiveMisses < graceScans`), preventing flicker when mobs briefly cross pillars/trees.
 *
 * @param {number} consecutiveMisses
 * @param {number} [graceScans=LOS_GRACE_SCANS]
 * @returns {boolean}
 */
export function shouldRetainAfterLosMiss(consecutiveMisses, graceScans = LOS_GRACE_SCANS) {
  if (!Number.isFinite(consecutiveMisses) || !Number.isFinite(graceScans)) {
    return false;
  }
  return consecutiveMisses < graceScans;
}

/**
 * Returns true if the billboard anchor has moved by at least `sqrt(epsilonSq)` blocks,
 * preventing redundant per-tick teleport packets on stationary mobs.
 *
 * @param {{ x: number, y: number, z: number } | null | undefined} prevPos
 * @param {{ x: number, y: number, z: number } | null | undefined} nextPos
 * @param {number} [epsilonSq=TELEPORT_EPSILON_SQ]
 * @returns {boolean}
 */
export function hasMovedEnough(prevPos, nextPos, epsilonSq = TELEPORT_EPSILON_SQ) {
  if (!prevPos || !nextPos) {
    return true;
  }
  const dx = nextPos.x - prevPos.x;
  const dy = nextPos.y - prevPos.y;
  const dz = nextPos.z - prevPos.z;
  return dx * dx + dy * dy + dz * dz >= epsilonSq;
}

/**
 * Filters valid `{ id, distSq }` candidate entries and returns a new array sorted
 * ascending by squared distance with deterministic lexicographic `id` tie-breaking.
 *
 * @template {{ id: string, distSq: number }} T
 * @param {T[]} candidates
 * @returns {T[]}
 */
export function sortBillboardCandidates(candidates) {
  if (!Array.isArray(candidates)) {
    return [];
  }

  const valid = candidates.filter(
    (c) => c && typeof c.id === "string" && Number.isFinite(c.distSq) && c.distSq >= 0,
  );

  valid.sort((a, b) => {
    if (a.distSq !== b.distSq) {
      return a.distSq - b.distSq;
    }
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });

  return valid;
}

/**
 * Deterministically selects up to `maxCount` nearest candidate IDs sorted ascending
 * by squared distance with lexicographic ID tie-breaking.
 *
 * @param {Array<{ id: string, distSq: number }>} candidates
 * @param {number} [maxCount=MAX_ACTIVE_BILLBOARDS]
 * @returns {Set<string>}
 */
export function selectBillboardsWithinCap(candidates, maxCount = MAX_ACTIVE_BILLBOARDS) {
  const selected = new Set();
  if (!Array.isArray(candidates) || maxCount <= 0) {
    return selected;
  }

  const sorted = sortBillboardCandidates(candidates);
  const limit = Math.min(maxCount, sorted.length);
  for (let i = 0; i < limit; i++) {
    selected.add(sorted[i].id);
  }
  return selected;
}

/**
 * Determines whether an active billboard should be evicted after a periodic range scan.
 * Prevents transient eviction when a dimension scan fails while players remain present.
 *
 * @param {{
 *   mobId: string,
 *   dimensionId: string,
 *   allowedIds: Set<string>,
 *   scannedDimIds: Set<string>,
 *   activePlayerDimIds: Set<string>,
 * }} params
 * @returns {boolean}
 */
export function shouldEvictBillboard({
  mobId,
  dimensionId,
  allowedIds,
  scannedDimIds,
  activePlayerDimIds,
}) {
  return !allowedIds.has(mobId) && (scannedDimIds.has(dimensionId) || !activePlayerDimIds.has(dimensionId));
}

/**
 * Alternates between the two BP TTL timer component groups so Bedrock reliably
 * resets the 2.5s `minecraft:timer` countdown on every heartbeat.
 *
 * @param {string} lastGroup
 * @returns {{ group: "a" | "b", event: "ishihb:heartbeat_a" | "ishihb:heartbeat_b" }}
 */
export function nextHeartbeatEvent(lastGroup) {
  if (lastGroup === "a") {
    return { group: "b", event: "ishihb:heartbeat_b" };
  }
  return { group: "a", event: "ishihb:heartbeat_a" };
}

/**
 * Exact JavaScript twin of the RP client entity `pre_animation` Molang digit-packing formula.
 * Slot values `0..9` map to digits `'0'..'9'`, and `10` maps to `'/'`.
 *
 * @param {number} hp
 * @param {number} maxHp
 * @returns {{ visible: boolean, len: number, centerX: number, slots: number[] }}
 */
export function packBillboardGlyphSlots(hp, maxHp) {
  const safeHp = Number.isFinite(hp) ? Math.floor(hp) : 0;
  const safeMax = Number.isFinite(maxHp) ? Math.floor(maxHp) : 1;

  const vHp = Math.min(MAX_BILLBOARD_HP, Math.max(0, safeHp));
  const vMax = Math.min(MAX_BILLBOARD_HP, Math.max(1, safeMax));
  const visible = vHp > 0 && vMax > 0;

  const hpLen = vHp >= 1000 ? 4 : vHp >= 100 ? 3 : vHp >= 10 ? 2 : 1;
  const maxLen = vMax >= 1000 ? 4 : vMax >= 100 ? 3 : vMax >= 10 ? 2 : 1;
  const len = hpLen + 1 + maxLen;
  const centerX = 3.4 + len * 1.4;

  const hpD4 = Math.floor(vHp / 1000) % 10;
  const hpD3 = Math.floor(vHp / 100) % 10;
  const hpD2 = Math.floor(vHp / 10) % 10;
  const hpD1 = vHp % 10;

  const h1 = hpLen === 4 ? hpD4 : hpLen === 3 ? hpD3 : hpLen === 2 ? hpD2 : hpD1;
  const h2 = hpLen === 4 ? hpD3 : hpLen === 3 ? hpD2 : hpLen === 2 ? hpD1 : 0;
  const h3 = hpLen === 4 ? hpD2 : hpLen === 3 ? hpD1 : 0;
  const h4 = hpLen === 4 ? hpD1 : 0;

  const maxD4 = Math.floor(vMax / 1000) % 10;
  const maxD3 = Math.floor(vMax / 100) % 10;
  const maxD2 = Math.floor(vMax / 10) % 10;
  const maxD1 = vMax % 10;

  const m1 = maxLen === 4 ? maxD4 : maxLen === 3 ? maxD3 : maxLen === 2 ? maxD2 : maxD1;
  const m2 = maxLen === 4 ? maxD3 : maxLen === 3 ? maxD2 : maxLen === 2 ? maxD1 : 0;
  const m3 = maxLen === 4 ? maxD2 : maxLen === 3 ? maxD1 : 0;
  const m4 = maxLen === 4 ? maxD1 : 0;

  const c1 = h1;
  const c2 = hpLen === 1 ? 10 : h2;
  const c3 = hpLen === 1 ? m1 : hpLen === 2 ? 10 : h3;
  const c4 = hpLen === 1 ? m2 : hpLen === 2 ? m1 : hpLen === 3 ? 10 : h4;
  const c5 = hpLen === 1 ? m3 : hpLen === 2 ? m2 : hpLen === 3 ? m1 : 10;
  const c6 = hpLen === 1 ? m4 : hpLen === 2 ? m3 : hpLen === 3 ? m2 : m1;
  const c7 = hpLen === 2 ? m4 : hpLen === 3 ? m3 : m2;
  const c8 = hpLen === 3 ? m4 : m3;
  const c9 = m4;

  const packed = [c1, c2, c3, c4, c5, c6, c7, c8, c9];

  return {
    visible,
    len,
    centerX,
    slots: visible ? packed.slice(0, len) : [],
  };
}

/**
 * Zero-miss greedy spatial player clustering helper using the triangle-inequality
 * exact bound (`queryRadius = R + Math.ceil(cluster.maxOffset)`).
 * Accepts points with `{ x, y, z, dimId? }` and never clusters across different dimensions.
 *
 * @template {{ x: number, y: number, z: number, dimId?: string }} T
 * @param {readonly T[]} points
 * @param {number} [mergeDistance=BILLBOARD_CLUSTER_MERGE_DISTANCE]
 * @returns {Array<{ anchor: T, members: T[], maxOffset: number }>}
 */
export function clusterPlayersZeroMiss(points, mergeDistance = BILLBOARD_CLUSTER_MERGE_DISTANCE) {
  if (!Array.isArray(points) || points.length === 0) {
    return [];
  }
  const maxMerge = Number.isFinite(mergeDistance) && mergeDistance > 0 ? mergeDistance : 0;
  /** @type {Array<{ anchor: T, members: T[], maxOffset: number, _dim: string }>} */
  const internal = [];

  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y) || !Number.isFinite(p.z)) {
      continue;
    }
    const dimId = p.dimId ?? "";
    let placed = false;
    for (let c = 0; c < internal.length; c++) {
      const cluster = internal[c];
      if (cluster._dim !== dimId) {
        continue;
      }
      const dist = Math.hypot(
        p.x - cluster.anchor.x,
        p.y - cluster.anchor.y,
        p.z - cluster.anchor.z,
      );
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
      internal.push({ anchor: p, members: [p], maxOffset: 0, _dim: dimId });
    }
  }

  return internal.map(({ anchor, members, maxOffset }) => ({ anchor, members, maxOffset }));
}

