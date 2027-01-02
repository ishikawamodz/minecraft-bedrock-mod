/**
 * Pure, deterministic guard logic for Gallium (`ishiga:`):
 * - Sliding-window trackers for piston circuit breaker & explosion cascade throttle
 * - Per-chunk/guard Op alert cooldowns
 * - Player anchor deduplication
 * - Lossless excess selectors for stuck projectiles, 1x1 vehicle stack-bombs,
 *   and falling-block spikes
 */

import {
  ANCHOR_DEDUP_DISTANCE,
  ARMOR_STAND_BLOCK_CAP,
  ARMOR_STAND_TYPE,
  EXPLOSION_MAX_PER_WINDOW,
  EXPLOSION_WINDOW_TICKS,
  FALLING_BLOCK_CHUNK_CAP,
  FALLING_BLOCK_TYPE,
  OP_ALERT_COOLDOWN_MS,
  PISTON_BLOCK_TYPES,
  PISTON_TRIP_THRESHOLD,
  PISTON_WINDOW_TICKS,
  PROJECTILE_BUCKET_CAP,
  PROJECTILE_BUCKET_SIZE,
  PROJECTILE_TYPE_SET,
  VEHICLE_ALL_TYPE_SET,
  VEHICLE_BLOCK_CAP,
  VEHICLE_CONTAINER_TYPES,
  VEHICLE_TRIMMABLE_TYPES,
} from "./config.js";

/**
 * Computes chunk coordinates from world block coordinates.
 *
 * @param {number} x
 * @param {number} z
 * @returns {{ cx: number, cz: number }}
 */
export function toChunkCoords(x, z) {
  return {
    cx: Math.floor(x / 16),
    cz: Math.floor(z / 16),
  };
}

/**
 * Builds a canonical chunk key `dimId:cx:cz`.
 *
 * @param {string} dimId
 * @param {number} x
 * @param {number} z
 * @returns {string}
 */
export function makeChunkKey(dimId, x, z) {
  const { cx, cz } = toChunkCoords(x, z);
  return `${dimId}:${cx}:${cz}`;
}

/**
 * Builds a canonical 1x1x1 block key `dimId:bx,by,bz`.
 *
 * @param {string} dimId
 * @param {number} x
 * @param {number} y
 * @param {number} z
 * @returns {string}
 */
export function makeBlockKey(dimId, x, y, z) {
  return `${dimId}:${Math.floor(x)},${Math.floor(y)},${Math.floor(z)}`;
}

/**
 * Builds a canonical spatial bucket key for stuck-projectile grouping.
 *
 * @param {string} dimId
 * @param {number} x
 * @param {number} y
 * @param {number} z
 * @param {number} [bucketSize]
 * @returns {string}
 */
export function makeSpatialBucketKey(dimId, x, y, z, bucketSize = PROJECTILE_BUCKET_SIZE) {
  return `${dimId}:${Math.floor(x / bucketSize)}:${Math.floor(y / bucketSize)}:${Math.floor(z / bucketSize)}`;
}

/**
 * Sliding-window tick counter keyed by arbitrary string (typically chunk key).
 */
export class SlidingWindowCounter {
  constructor() {
    /** @type {Map<string, number[]>} */
    this.buckets = new Map();
  }

  /**
   * Records an occurrence at `nowTick`, pruning entries older than `windowTicks`,
   * and returns the active count in the window.
   *
   * @param {string} key
   * @param {number} nowTick
   * @param {number} windowTicks
   * @returns {number}
   */
  record(key, nowTick, windowTicks) {
    let list = this.buckets.get(key);
    if (!list) {
      list = [];
      this.buckets.set(key, list);
    }

    const cutoff = nowTick - windowTicks;
    let firstValid = 0;
    while (firstValid < list.length && list[firstValid] <= cutoff) {
      firstValid += 1;
    }
    if (firstValid > 0) {
      list.splice(0, firstValid);
    }

    list.push(nowTick);

    if (this.buckets.size > 128) {
      this.pruneStale(nowTick, windowTicks);
    }

    return list.length;
  }

  /**
   * Clears all recorded ticks for a specific key.
   *
   * @param {string} key
   */
  clearKey(key) {
    this.buckets.delete(key);
  }

  /**
   * Removes keys whose newest entry has expired past `windowTicks`.
   *
   * @param {number} nowTick
   * @param {number} windowTicks
   */
  pruneStale(nowTick, windowTicks) {
    const cutoff = nowTick - windowTicks;
    for (const [key, list] of this.buckets) {
      if (list.length === 0 || list[list.length - 1] <= cutoff) {
        this.buckets.delete(key);
      }
    }
  }
}

/**
 * Per-(guard, targetKey) alert cooldown tracker so Op chat never spams.
 */
export class AlertCooldownTracker {
  /**
   * @param {number} [cooldownMs]
   */
  constructor(cooldownMs = OP_ALERT_COOLDOWN_MS) {
    this.cooldownMs = cooldownMs;
    /** @type {Map<string, number>} */
    this.lastAlertMs = new Map();
  }

  /**
   * Returns true and records the timestamp if an alert is permitted now.
   *
   * @param {string} guardName
   * @param {string} targetKey
   * @param {number} nowMs
   * @returns {boolean}
   */
  tryConsume(guardName, targetKey, nowMs) {
    const composite = `${guardName}|${targetKey}`;
    const prev = this.lastAlertMs.get(composite);
    if (prev !== undefined && nowMs - prev < this.cooldownMs) {
      return false;
    }
    this.lastAlertMs.set(composite, nowMs);
    if (this.lastAlertMs.size > 256) {
      for (const [k, ts] of this.lastAlertMs) {
        if (nowMs - ts >= this.cooldownMs) {
          this.lastAlertMs.delete(k);
        }
      }
    }
    return true;
  }
}

/**
 * Deduplicates player scan anchors so nearby players do not trigger redundant
 * entity queries in the same dimension.
 *
 * @param {Array<{ dimId: string, x: number, y: number, z: number }>} players
 * @param {number} [minSpacing]
 * @returns {Array<{ dimId: string, x: number, y: number, z: number }>}
 */
export function deduplicateAnchors(players, minSpacing = ANCHOR_DEDUP_DISTANCE) {
  const minDistSq = minSpacing * minSpacing;
  /** @type {Array<{ dimId: string, x: number, y: number, z: number }>} */
  const anchors = [];

  for (const p of players) {
    let covered = false;
    for (const a of anchors) {
      if (a.dimId !== p.dimId) {
        continue;
      }
      const dx = p.x - a.x;
      const dy = p.y - a.y;
      const dz = p.z - a.z;
      if (dx * dx + dy * dy + dz * dz < minDistSq) {
        covered = true;
        break;
      }
    }
    if (!covered) {
      anchors.push({ dimId: p.dimId, x: p.x, y: p.y, z: p.z });
    }
  }

  return anchors;
}

/**
 * Pure O(1)-idle sweep gate: returns early without invoking `queryFn` when
 * zero players are online or all periodic guards are disabled.
 *
 * @param {{
 *   players: Array<{ dimId: string, x: number, y: number, z: number }>,
 *   guards: { projectiles: boolean, vehicles: boolean, falling_blocks: boolean },
 *   onAnchorDimension: (dimId: string, anchors: Array<{ dimId: string, x: number, y: number, z: number }>) => void,
 *   minSpacing?: number,
 * }} params
 * @returns {boolean} true if sweep ran, false if skipped in O(1)
 */
export function runSweepWithIdleGate({
  players,
  guards,
  onAnchorDimension,
  minSpacing = ANCHOR_DEDUP_DISTANCE,
}) {
  if (!Array.isArray(players) || players.length === 0) {
    return false;
  }
  if (!guards.projectiles && !guards.vehicles && !guards.falling_blocks) {
    return false;
  }
  const anchors = deduplicateAnchors(players, minSpacing);
  /** @type {Map<string, Array<{ dimId: string, x: number, y: number, z: number }>>} */
  const byDim = new Map();
  for (const a of anchors) {
    let list = byDim.get(a.dimId);
    if (!list) {
      list = [];
      byDim.set(a.dimId, list);
    }
    list.push(a);
  }
  for (const [dimId, dimAnchors] of byDim) {
    onAnchorDimension(dimId, dimAnchors);
  }
  return true;
}

export const ARMOR_STAND_EQUIPMENT_SLOTS = Object.freeze([
  "Head",
  "Chest",
  "Legs",
  "Feet",
  "Mainhand",
  "Offhand",
]);

/**
 * Returns true if an entity (such as an armor stand) holds any equipped item in
 * `minecraft:equippable` or any non-empty slot in `minecraft:inventory`.
 * Fails closed (`true`) if component queries throw so gear is never lost.
 *
 * @param {{ getComponent?: (id: string) => any }} entity
 * @returns {boolean}
 */
export function hasEquippedItems(entity) {
  if (!entity || typeof entity.getComponent !== "function") {
    return false;
  }
  try {
    const equippable = entity.getComponent("minecraft:equippable");
    if (equippable && typeof equippable.getEquipment === "function") {
      for (let i = 0; i < ARMOR_STAND_EQUIPMENT_SLOTS.length; i++) {
        if (equippable.getEquipment(ARMOR_STAND_EQUIPMENT_SLOTS[i])) {
          return true;
        }
      }
    }
  } catch {
    return true;
  }
  try {
    const inv = entity.getComponent("minecraft:inventory");
    const container = inv?.container;
    if (
      container &&
      typeof container.size === "number" &&
      typeof container.emptySlotsCount === "number" &&
      container.emptySlotsCount < container.size
    ) {
      return true;
    }
  } catch {
    return true;
  }
  return false;
}

/**
 * Returns true if an entity has a custom nameTag, any gameplay tags, or
 * (for armor stands) any equipped/held items, protecting it from automated trimming.
 *
 * @param {{ typeId?: string, nameTag?: string, getTags?: () => string[], getComponent?: (id: string) => any }} entity
 * @returns {boolean}
 */
export function isProtectedEntity(entity) {
  if (!entity) {
    return true;
  }
  try {
    if (typeof entity.nameTag === "string" && entity.nameTag.trim().length > 0) {
      return true;
    }
  } catch {
    return true;
  }
  try {
    if (typeof entity.getTags === "function") {
      const tags = entity.getTags();
      if (Array.isArray(tags) && tags.length > 0) {
        return true;
      }
    }
  } catch {
    return true;
  }
  if (entity.typeId === ARMOR_STAND_TYPE && hasEquippedItems(entity)) {
    return true;
  }
  return false;
}

/**
 * Evaluates a single piston activation against the per-chunk sliding-window
 * circuit breaker (`>= 180` activations in 40 ticks).
 *
 * @param {{
 *   tracker: SlidingWindowCounter,
 *   dimId: string,
 *   location: { x: number, y: number, z: number },
 *   blockTypeId: string,
 *   nowTick: number,
 *   windowTicks?: number,
 *   threshold?: number,
 * }} params
 * @returns {{ tripped: boolean, shouldBreak: boolean, chunkKey: string, count: number }}
 */
export function evaluatePistonActivation({
  tracker,
  dimId,
  location,
  blockTypeId,
  nowTick,
  windowTicks = PISTON_WINDOW_TICKS,
  threshold = PISTON_TRIP_THRESHOLD,
}) {
  const key = makeChunkKey(dimId, location.x, location.z);
  const count = tracker.record(key, nowTick, windowTicks);
  if (count < threshold) {
    return { tripped: false, shouldBreak: false, chunkKey: key, count };
  }

  tracker.clearKey(key);
  const isPistonBlock = PISTON_BLOCK_TYPES.has(blockTypeId);
  return {
    tripped: true,
    shouldBreak: isPistonBlock,
    chunkKey: key,
    count,
  };
}

/**
 * Evaluates an explosion against the per-chunk sliding-window cascade throttle
 * (`> 10` explosions in 20 ticks cancels the explosion). Falls back to a
 * dimension-scoped `${dimId}:global` window key when `location` is null/unavailable.
 *
 * @param {{
 *   tracker: SlidingWindowCounter,
 *   dimId: string,
 *   location: { x: number, y: number, z: number } | null,
 *   nowTick: number,
 *   windowTicks?: number,
 *   maxAllowed?: number,
 * }} params
 * @returns {{ cancel: boolean, chunkKey: string, count: number }}
 */
export function evaluateExplosionCascade({
  tracker,
  dimId,
  location,
  nowTick,
  windowTicks = EXPLOSION_WINDOW_TICKS,
  maxAllowed = EXPLOSION_MAX_PER_WINDOW,
}) {
  const key =
    location && Number.isFinite(location.x) && Number.isFinite(location.z)
      ? makeChunkKey(dimId, location.x, location.z)
      : `${dimId}:global`;
  const count = tracker.record(key, nowTick, windowTicks);
  return {
    cancel: count > maxAllowed,
    chunkKey: key,
    count,
  };
}

/**
 * Selects excess stuck projectiles in 8x8x8 spatial buckets exceeding `cap` (40).
 * Never selects tridents or named/tagged projectiles.
 *
 * @template {{ typeId: string, location: { x: number, y: number, z: number }, nameTag?: string, getTags?: () => string[] }} T
 * @param {T[]} entities
 * @param {{ dimId: string, bucketSize?: number, cap?: number }} options
 * @returns {{
 *   toRemove: T[],
 *   alerts: Array<{ bucketKey: string, chunkKey: string, x: number, y: number, z: number, total: number, removed: number }>
 * }}
 */
export function selectExcessProjectiles(
  entities,
  { dimId, bucketSize = PROJECTILE_BUCKET_SIZE, cap = PROJECTILE_BUCKET_CAP },
) {
  /** @type {Map<string, T[]>} */
  const buckets = new Map();

  for (const entity of entities) {
    if (!entity || !PROJECTILE_TYPE_SET.has(entity.typeId) || !entity.location) {
      continue;
    }
    const loc = entity.location;
    const key = makeSpatialBucketKey(dimId, loc.x, loc.y, loc.z, bucketSize);
    let list = buckets.get(key);
    if (!list) {
      list = [];
      buckets.set(key, list);
    }
    list.push(entity);
  }

  /** @type {T[]} */
  const toRemove = [];
  const alerts = [];

  for (const [bucketKey, list] of buckets) {
    if (list.length <= cap) {
      continue;
    }
    const excessCount = list.length - cap;
    let removedHere = 0;

    // Preserve protected (named/tagged) projectiles; only remove unprotected excess
    for (let i = list.length - 1; i >= 0 && removedHere < excessCount; i--) {
      const candidate = list[i];
      if (isProtectedEntity(candidate)) {
        continue;
      }
      toRemove.push(candidate);
      removedHere += 1;
    }

    if (removedHere > 0) {
      const sampleLoc = list[0].location;
      alerts.push({
        bucketKey,
        chunkKey: makeChunkKey(dimId, sampleLoc.x, sampleLoc.z),
        x: Math.floor(sampleLoc.x),
        y: Math.floor(sampleLoc.y),
        z: Math.floor(sampleLoc.z),
        total: list.length,
        removed: removedHere,
      });
    }
  }

  return { toRemove, alerts };
}

/**
 * Selects excess plain empty vehicles (`minecraft:minecart`, `minecraft:boat`)
 * when a single 1x1x1 block holds `> 24` vehicles. Never removes container
 * vehicles, named/tagged vehicles, or vehicles with passengers (emits an
 * alert-only entry when the cap is exceeded solely by protected vehicles).
 *
 * @template {{ typeId: string, location: { x: number, y: number, z: number }, nameTag?: string, getTags?: () => string[] }} T
 * @param {T[]} entities
 * @param {{ dimId: string, cap?: number, hasPassengers?: (entity: T) => boolean }} options
 * @returns {{
 *   toRemove: T[],
 *   alerts: Array<{ blockKey: string, chunkKey: string, x: number, y: number, z: number, total: number, removed: number, alertOnly: boolean }>
 * }}
 */
export function selectExcessVehicles(
  entities,
  { dimId, cap = VEHICLE_BLOCK_CAP, hasPassengers = () => false },
) {
  /** @type {Map<string, T[]>} */
  const cells = new Map();

  for (const entity of entities) {
    if (!entity || !VEHICLE_ALL_TYPE_SET.has(entity.typeId) || !entity.location) {
      continue;
    }
    const loc = entity.location;
    const key = makeBlockKey(dimId, loc.x, loc.y, loc.z);
    let list = cells.get(key);
    if (!list) {
      list = [];
      cells.set(key, list);
    }
    list.push(entity);
  }

  /** @type {T[]} */
  const toRemove = [];
  const alerts = [];

  for (const [blockKey, list] of cells) {
    if (list.length <= cap) {
      continue;
    }

    const excessCount = list.length - cap;
    let removedHere = 0;

    for (let i = list.length - 1; i >= 0 && removedHere < excessCount; i--) {
      const candidate = list[i];
      if (
        VEHICLE_CONTAINER_TYPES.has(candidate.typeId) ||
        !VEHICLE_TRIMMABLE_TYPES.has(candidate.typeId) ||
        isProtectedEntity(candidate)
      ) {
        continue;
      }
      let occupied = true;
      try {
        occupied = Boolean(hasPassengers(candidate));
      } catch {
        occupied = true;
      }
      if (occupied) {
        continue;
      }
      toRemove.push(candidate);
      removedHere += 1;
    }

    const sampleLoc = list[0].location;
    alerts.push({
      blockKey,
      chunkKey: makeChunkKey(dimId, sampleLoc.x, sampleLoc.z),
      x: Math.floor(sampleLoc.x),
      y: Math.floor(sampleLoc.y),
      z: Math.floor(sampleLoc.z),
      total: list.length,
      removed: removedHere,
      alertOnly: removedHere === 0,
    });
  }

  return { toRemove, alerts };
}

/**
 * Selects excess falling-block entities when a single chunk holds `> 64`
 * simultaneously. Preserves any named/tagged falling blocks.
 *
 * @template {{ typeId: string, location: { x: number, y: number, z: number }, nameTag?: string, getTags?: () => string[] }} T
 * @param {T[]} entities
 * @param {{ dimId: string, cap?: number }} options
 * @returns {{
 *   toRemove: T[],
 *   alerts: Array<{ chunkKey: string, cx: number, cz: number, total: number, removed: number }>
 * }}
 */
export function selectExcessFallingBlocks(
  entities,
  { dimId, cap = FALLING_BLOCK_CHUNK_CAP },
) {
  /** @type {Map<string, { cx: number, cz: number, list: T[] }>} */
  const chunks = new Map();

  for (const entity of entities) {
    if (!entity || entity.typeId !== FALLING_BLOCK_TYPE || !entity.location) {
      continue;
    }
    const { cx, cz } = toChunkCoords(entity.location.x, entity.location.z);
    const key = `${dimId}:${cx}:${cz}`;
    let entry = chunks.get(key);
    if (!entry) {
      entry = { cx, cz, list: [] };
      chunks.set(key, entry);
    }
    entry.list.push(entity);
  }

  /** @type {T[]} */
  const toRemove = [];
  const alerts = [];

  for (const [chunkKey, entry] of chunks) {
    if (entry.list.length <= cap) {
      continue;
    }

    const excessCount = entry.list.length - cap;
    let removedHere = 0;

    for (let i = entry.list.length - 1; i >= 0 && removedHere < excessCount; i--) {
      const candidate = entry.list[i];
      if (isProtectedEntity(candidate)) {
        continue;
      }
      toRemove.push(candidate);
      removedHere += 1;
    }

    if (removedHere > 0) {
      alerts.push({
        chunkKey,
        cx: entry.cx,
        cz: entry.cz,
        total: entry.list.length,
        removed: removedHere,
      });
    }
  }

  return { toRemove, alerts };
}

/**
 * Selects excess naked, unnamed, untagged `minecraft:armor_stand` entities when
 * a single 1x1x1 block holds `> cap` (default 16). Strictly preserves any armor
 * stand with equipped items (`hasEquippedItems`), a custom `nameTag`, or gameplay
 * tags (emitting an alert-only entry when the cap is exceeded solely by protected
 * armor stands).
 *
 * @template {{ typeId: string, location: { x: number, y: number, z: number }, nameTag?: string, getTags?: () => string[], getComponent?: (id: string) => any }} T
 * @param {T[]} entities
 * @param {{ dimId: string, cap?: number }} options
 * @returns {{
 *   toRemove: T[],
 *   alerts: Array<{ blockKey: string, chunkKey: string, x: number, y: number, z: number, total: number, removed: number, alertOnly: boolean }>
 * }}
 */
export function selectExcessArmorStands(
  entities,
  { dimId, cap = ARMOR_STAND_BLOCK_CAP },
) {
  /** @type {Map<string, T[]>} */
  const cells = new Map();

  for (const entity of entities) {
    if (!entity || entity.typeId !== ARMOR_STAND_TYPE || !entity.location) {
      continue;
    }
    const loc = entity.location;
    const key = makeBlockKey(dimId, loc.x, loc.y, loc.z);
    let list = cells.get(key);
    if (!list) {
      list = [];
      cells.set(key, list);
    }
    list.push(entity);
  }

  /** @type {T[]} */
  const toRemove = [];
  const alerts = [];

  for (const [blockKey, list] of cells) {
    if (list.length <= cap) {
      continue;
    }
    const excessCount = list.length - cap;
    let removedHere = 0;

    for (let i = list.length - 1; i >= 0 && removedHere < excessCount; i--) {
      const candidate = list[i];
      if (isProtectedEntity(candidate)) {
        continue;
      }
      toRemove.push(candidate);
      removedHere += 1;
    }

    const sampleLoc = list[0].location;
    alerts.push({
      blockKey,
      chunkKey: makeChunkKey(dimId, sampleLoc.x, sampleLoc.z),
      x: Math.floor(sampleLoc.x),
      y: Math.floor(sampleLoc.y),
      z: Math.floor(sampleLoc.z),
      total: list.length,
      removed: removedHere,
      alertOnly: removedHere === 0,
    });
  }

  return { toRemove, alerts };
}

