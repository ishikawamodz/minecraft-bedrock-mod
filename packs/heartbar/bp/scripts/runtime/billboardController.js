import { system, world } from "@minecraft/server";
import {
  BILLBOARD_CLUSTER_MERGE_DISTANCE,
  BILLBOARD_ENTITY_ID,
  CACHE_REFRESH_INTERVAL_TICKS,
  CLOSE_SYNC_DIST_SQ,
  HEARTBEAT_INTERVAL_TICKS,
  LOS_MELEE_BYPASS_DIST_SQ,
  MAX_ACTIVE_BILLBOARDS,
  MOB_BILLBOARD_MAX_DISTANCE,
  RANGE_SCAN_EXCLUDE_FAMILIES,
  RANGE_SCAN_EXCLUDE_TYPES,
  RANGE_SCAN_INTERVAL_TICKS,
  RECONCILE_INTERVAL_TICKS,
  STATIONARY_IDLE_TICKS,
  TELEPORT_EPSILON_SQ,
  clampBillboardHealth,
  clampLosRayMaxDistance,
  clusterPlayersZeroMiss,
  computeAnchorFromHeightOffset,
  computeAnchorY,
  computeLosRayParams,
  isTransparentLosBlock,
  nextHeartbeatEvent,
  resolveMobHeightOffset,
  shouldEvictBillboard,
  shouldMobHaveBillboard,
  shouldRetainAfterLosMiss,
  shouldSyncBillboardOnTick,
  sortBillboardCandidates,
} from "../core/billboardLogic.js";
import { isEligibleMobType } from "../core/entityFilter.js";
import { isEntityInanimate, isEntityInvisible, readEntityHealth } from "./healthReader.js";
import { getPlayersByDimSnapshot, invalidatePlayerSnapshot } from "./playerSnapshot.js";

const DIMENSION_IDS = ["overworld", "nether", "the_end"];
const MAX_DIST_SQ = MOB_BILLBOARD_MAX_DISTANCE * MOB_BILLBOARD_MAX_DISTANCE;
const EXCLUDE_TYPES_ARG = [...RANGE_SCAN_EXCLUDE_TYPES];
const EXCLUDE_FAMILIES_ARG = [...RANGE_SCAN_EXCLUDE_FAMILIES];
const ZERO_ROTATION = { x: 0, y: 0 };

/**
 * Safely despawns a billboard entity, falling back to the `ishihb:expire` event
 * if `remove()` throws (e.g., unloaded chunk edge cases).
 *
 * @param {any} billboard
 */
function despawnBillboardEntity(billboard) {
  if (!billboard || !billboard.isValid) {
    return;
  }
  try {
    billboard.remove();
  } catch {
    try {
      billboard.triggerEvent("ishihb:expire");
    } catch {
      // Ignore if entity already unloaded or despawned
    }
  }
}

/**
 * Safely reads a mob's dimension upper build height limit.
 *
 * @param {any} mob
 * @returns {number}
 */
function readDimensionMaxY(mob) {
  try {
    const dimMax = mob.dimension?.heightRange?.max;
    return Number.isFinite(dimMax) ? dimMax : Number.POSITIVE_INFINITY;
  } catch {
    return Number.POSITIVE_INFINITY;
  }
}

/**
 * Computes squared distance from `pos` to the nearest point in `playerLocations`.
 *
 * @param {{ x: number, y: number, z: number }} pos
 * @param {Array<{ x: number, y: number, z: number }>} playerLocations
 * @returns {number}
 */
function minDistSqToLocations(pos, playerLocations) {
  let best = Number.POSITIVE_INFINITY;
  for (let i = 0; i < playerLocations.length; i++) {
    const p = playerLocations[i];
    const dx = pos.x - p.x;
    const dy = pos.y - p.y;
    const dz = pos.z - p.z;
    const dSq = dx * dx + dy * dy + dz * dz;
    if (dSq < best) {
      best = dSq;
    }
  }
  return best;
}

/**
 * Server-side line-of-sight check from any nearby player in the same dimension to a mob's
 * upper body/head. Skips raycasts within melee range (`<= 4` blocks), passes through
 * transparent blocks (glass, bars, leaves, fences, walls, doors, grates, etc.), and fails
 * closed if `getBlockFromRay` throws on an unloaded chunk (eliminating X-ray billboards).
 *
 * @param {any} dimension
 * @param {{ x: number, y: number, z: number }} mobPos
 * @param {number} heightOffset
 * @param {Array<{
 *   location: { x: number, y: number, z: number },
 *   headLocation: { x: number, y: number, z: number },
 * }>} playerEntries
 * @returns {boolean}
 */
function hasLineOfSightFromAnyPlayer(dimension, mobPos, heightOffset, playerEntries) {
  if (!dimension || !mobPos || !Array.isArray(playerEntries) || playerEntries.length === 0) {
    return false;
  }

  const targetY = mobPos.y + Math.max(0.6, Number.isFinite(heightOffset) ? heightOffset : 1.0);
  const targetPos = { x: mobPos.x, y: targetY, z: mobPos.z };

  for (let i = 0; i < playerEntries.length; i++) {
    const pEntry = playerEntries[i];
    const pLoc = pEntry.location;
    const dx = mobPos.x - pLoc.x;
    const dy = mobPos.y - pLoc.y;
    const dz = mobPos.z - pLoc.z;
    const distSq = dx * dx + dy * dy + dz * dz;
    if (distSq > MAX_DIST_SQ) {
      continue;
    }
    if (distSq <= LOS_MELEE_BYPASS_DIST_SQ) {
      return true;
    }

    const ray = computeLosRayParams(pEntry.headLocation, targetPos);
    if (!ray) {
      return true;
    }

    try {
      const hit = dimension.getBlockFromRay(pEntry.headLocation, ray.direction, {
        maxDistance: clampLosRayMaxDistance(ray.maxDistance),
        includeLiquidBlocks: false,
        includePassableBlocks: false,
      });
      if (!hit || isTransparentLosBlock(hit.block?.typeId)) {
        return true;
      }
    } catch {
      // Fail-closed on unloaded chunks or transient bridge errors to prevent X-ray billboards
    }
  }

  return false;
}

/**
 * Creates the always-active 32-block wall-occluded mob billboard controller.
 * Manages `ishihb:health_billboard` entities for all eligible living non-invisible,
 * non-inanimate mobs (Full HP and Damaged) within 32 blocks with server-side LOS culling,
 * capped to the 20 nearest visible mobs, with cached 20-tick metadata, 40-tick tracked
 * reconciliation, 2-scan LOS hysteresis grace, per-tick player location & headLocation
 * snapshots, O(1) damage updates, and 5 Hz stationary-mob tick sync backoff.
 */
export function createBillboardController() {
  /**
   * @type {Map<string, {
   *   billboard: any,
   *   billboardId: string,
   *   mobRef: any,
   *   typeId: string,
   *   dimensionId: string,
   *   lastHp: number,
   *   lastMaxHp: number,
   *   lastPos: { x: number, y: number, z: number },
   *   cachedHeightOffset: number,
   *   cachedMaxY: number,
   *   lastCacheTick: number,
   *   lastReconcileTick: number,
   *   lastMovedTick: number,
   *   losMissCount: number,
   *   isClose: boolean,
   *   lastHeartbeatTick: number,
   *   ttlGroup: "a" | "b",
   * }>}
   */
  const activeByMobId = new Map();
  /** @type {Set<string>} */
  const ownedBillboardIds = new Set();
  /** @type {Map<string, string>} */
  const mobIdByBillboardId = new Map();

  let started = false;
  /** @type {number | null} */
  let syncIntervalId = null;

  function ensureSyncLoopRunning() {
    if (syncIntervalId === null && activeByMobId.size > 0) {
      syncIntervalId = system.runInterval(() => {
        tickSync();
      }, 1);
    }
  }

  function stopSyncLoopIfIdle() {
    if (syncIntervalId !== null && activeByMobId.size === 0) {
      try {
        system.clearRun(syncIntervalId);
      } catch {
        // Ignore already-cleared interval handles
      }
      syncIntervalId = null;
    }
  }

  /**
   * Diff-only setter for `ishihb:max_hp` and `ishihb:hp`.
   *
   * @param {any} entry
   * @param {number} hp
   * @param {number} maxHp
   * @returns {boolean}
   */
  function syncHealthProperties(entry, hp, maxHp) {
    try {
      if (entry.lastMaxHp !== maxHp) {
        entry.billboard.setProperty("ishihb:max_hp", maxHp);
        entry.lastMaxHp = maxHp;
      }
      if (entry.lastHp !== hp) {
        entry.billboard.setProperty("ishihb:hp", hp);
        entry.lastHp = hp;
      }
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Unregisters and despawns any billboard owned by `mobId`.
   *
   * @param {string} mobId
   */
  function removeBillboardForMob(mobId) {
    const entry = activeByMobId.get(mobId);
    if (!entry) {
      return;
    }
    activeByMobId.delete(mobId);
    ownedBillboardIds.delete(entry.billboardId);
    mobIdByBillboardId.delete(entry.billboardId);
    despawnBillboardEntity(entry.billboard);
    stopSyncLoopIfIdle();
  }

  /**
   * Refreshes cached height offset and dimension maxY on an entry.
   *
   * @param {any} mob
   * @param {any} entry
   * @param {number} currentTick
   */
  function refreshEntryCache(mob, entry, currentTick) {
    if (!mob || !mob.isValid) {
      return;
    }
    let location;
    try {
      location = mob.location;
    } catch {
      return;
    }
    if (!location || !Number.isFinite(location.y)) {
      return;
    }

    let headLocation;
    try {
      headLocation = mob.getHeadLocation();
    } catch {
      headLocation = undefined;
    }

    entry.cachedHeightOffset = resolveMobHeightOffset(entry.typeId, location, headLocation);
    entry.cachedMaxY = readDimensionMaxY(mob);
    entry.lastCacheTick = currentTick;
  }

  /**
   * Computes squared distance from a mob to the nearest valid player in the same dimension
   * using the shared per-tick `playersByDim` location snapshot.
   *
   * @param {any} mob
   * @returns {number}
   */
  function getNearestPlayerDistSq(mob) {
    if (!mob || !mob.isValid) {
      return Number.POSITIVE_INFINITY;
    }
    let mobLoc;
    let mobDimId;
    try {
      mobLoc = mob.location;
      mobDimId = mob.dimension.id;
    } catch {
      return Number.POSITIVE_INFINITY;
    }
    if (!mobLoc || !Number.isFinite(mobLoc.x) || !Number.isFinite(mobLoc.y) || !Number.isFinite(mobLoc.z)) {
      return Number.POSITIVE_INFINITY;
    }

    const playersByDim = getPlayersByDimSnapshot();
    if (!playersByDim) {
      return Number.POSITIVE_INFINITY;
    }
    const group = playersByDim.get(mobDimId);
    if (!group) {
      return Number.POSITIVE_INFINITY;
    }

    return minDistSqToLocations(mobLoc, group.locations);
  }

  /**
   * Checks whether any nearby player in the mob's dimension has unobstructed line of sight
   * to the mob using the per-tick cached `playersByDim` snapshot.
   *
   * @param {any} mob
   * @returns {boolean}
   */
  function hasLineOfSightForMob(mob) {
    if (!mob || !mob.isValid) {
      return false;
    }
    let mobLoc;
    let dimension;
    try {
      mobLoc = mob.location;
      dimension = mob.dimension;
    } catch {
      return false;
    }
    if (!mobLoc || !Number.isFinite(mobLoc.x) || !Number.isFinite(mobLoc.y) || !Number.isFinite(mobLoc.z)) {
      return false;
    }

    const playersByDim = getPlayersByDimSnapshot();
    if (!playersByDim) {
      return false;
    }
    const group = playersByDim.get(dimension.id);
    if (!group) {
      return false;
    }

    let headLocation;
    try {
      headLocation = mob.getHeadLocation();
    } catch {
      headLocation = undefined;
    }
    const heightOffset = resolveMobHeightOffset(mob.typeId, mobLoc, headLocation);
    return hasLineOfSightFromAnyPlayer(dimension, mobLoc, heightOffset, group.entries);
  }

  /**
   * Enforces `MAX_ACTIVE_BILLBOARDS` using the shared per-tick player-location snapshot
   * so closer incoming mobs displace the farthest active billboard cleanly.
   *
   * @param {number} incomingDistSq
   * @returns {boolean}
   */
  function ensureCapacityForIncoming(incomingDistSq) {
    if (activeByMobId.size < MAX_ACTIVE_BILLBOARDS) {
      return true;
    }
    if (!Number.isFinite(incomingDistSq)) {
      return false;
    }

    const playersByDim = getPlayersByDimSnapshot();
    if (!playersByDim) {
      return false;
    }

    let farthestMobId = null;
    let farthestDistSq = incomingDistSq;

    for (const [mobId, entry] of activeByMobId) {
      const mob = entry.mobRef;
      if (!mob || !mob.isValid) {
        removeBillboardForMob(mobId);
        return true;
      }
      let dSq = Number.POSITIVE_INFINITY;
      try {
        const mobDimId = mob.dimension.id;
        const group = playersByDim.get(mobDimId);
        if (group) {
          const mobLoc = mob.location;
          if (
            mobLoc &&
            Number.isFinite(mobLoc.x) &&
            Number.isFinite(mobLoc.y) &&
            Number.isFinite(mobLoc.z)
          ) {
            dSq = minDistSqToLocations(mobLoc, group.locations);
          }
        }
      } catch {
        dSq = Number.POSITIVE_INFINITY;
      }
      if (dSq > farthestDistSq) {
        farthestDistSq = dSq;
        farthestMobId = mobId;
      }
    }

    if (farthestMobId !== null) {
      removeBillboardForMob(farthestMobId);
      return true;
    }
    return false;
  }

  /**
   * Spawns a fresh `ishihb:health_billboard` entity for `mob` and registers it in `activeByMobId`.
   *
   * @param {any} mob
   * @param {string} dimId
   * @param {number} hp
   * @param {number} maxHp
   * @param {boolean} isClose
   * @returns {any | null}
   */
  function spawnBillboardEntry(mob, dimId, hp, maxHp, isClose) {
    let location;
    try {
      location = mob.location;
    } catch {
      return null;
    }
    if (
      !location ||
      !Number.isFinite(location.x) ||
      !Number.isFinite(location.y) ||
      !Number.isFinite(location.z)
    ) {
      return null;
    }

    let headLocation;
    try {
      headLocation = mob.getHeadLocation();
    } catch {
      headLocation = undefined;
    }

    const typeId = mob.typeId;
    const maxY = readDimensionMaxY(mob);
    const heightOffset = resolveMobHeightOffset(typeId, location, headLocation);
    const anchor = computeAnchorFromHeightOffset({
      location,
      heightOffset,
      maxY,
    });

    let billboard;
    try {
      billboard = mob.dimension.spawnEntity(BILLBOARD_ENTITY_ID, anchor);
    } catch {
      return null;
    }

    if (!billboard || !billboard.isValid) {
      return null;
    }

    const billboardId = billboard.id;
    ownedBillboardIds.add(billboardId);

    try {
      billboard.teleport(anchor, { rotation: ZERO_ROTATION });
      billboard.setProperty("ishihb:max_hp", maxHp);
      billboard.setProperty("ishihb:hp", hp);
    } catch {
      ownedBillboardIds.delete(billboardId);
      despawnBillboardEntity(billboard);
      return null;
    }

    const nowTick = system.currentTick;
    const entry = {
      billboard,
      billboardId,
      mobRef: mob,
      typeId,
      dimensionId: dimId,
      lastHp: hp,
      lastMaxHp: maxHp,
      lastPos: anchor,
      cachedHeightOffset: heightOffset,
      cachedMaxY: maxY,
      lastCacheTick: nowTick,
      lastReconcileTick: nowTick,
      lastMovedTick: nowTick,
      losMissCount: 0,
      isClose,
      lastHeartbeatTick: nowTick,
      ttlGroup: "a",
    };

    activeByMobId.set(mob.id, entry);
    mobIdByBillboardId.set(billboardId, mob.id);
    ensureSyncLoopRunning();
    return entry;
  }

  /**
   * Ensures `mob` has an active billboard with synced `ishihb:hp`/`ishihb:max_hp` properties,
   * updating diff-only in-place when already tracked or spawning within the 20-mob nearest cap.
   *
   * @param {any} mob
   * @param {number} hp
   * @param {number} maxHp
   * @param {number} [nearestDistSq]
   * @returns {boolean}
   */
  function ensureBillboard(mob, hp, maxHp, nearestDistSq = Number.POSITIVE_INFINITY) {
    if (!mob || !mob.isValid) {
      return false;
    }

    let dimId;
    try {
      dimId = mob.dimension.id;
    } catch {
      return false;
    }

    const isClose = nearestDistSq <= CLOSE_SYNC_DIST_SQ;
    const existing = activeByMobId.get(mob.id);

    if (existing) {
      if (existing.billboard && existing.billboard.isValid && existing.dimensionId === dimId) {
        existing.mobRef = mob;
        existing.isClose = isClose;
        if (!syncHealthProperties(existing, hp, maxHp)) {
          removeBillboardForMob(mob.id);
          return false;
        }
        return true;
      }
      removeBillboardForMob(mob.id);
    }

    if (!ensureCapacityForIncoming(nearestDistSq)) {
      return false;
    }

    return spawnBillboardEntry(mob, dimId, hp, maxHp, isClose) !== null;
  }

  /**
   * Sweeps all loaded dimensions for orphaned/unowned `ishihb:health_billboard` entities
   * (e.g., leftovers after an unclean server crash).
   */
  function sweepUnownedBillboards() {
    for (const dimId of DIMENSION_IDS) {
      let billboards;
      try {
        const dimension = world.getDimension(dimId);
        billboards = dimension.getEntities({ type: BILLBOARD_ENTITY_ID });
      } catch {
        continue;
      }
      for (const entity of billboards) {
        if (entity && entity.isValid && !ownedBillboardIds.has(entity.id)) {
          despawnBillboardEntity(entity);
        }
      }
    }
  }

  /**
   * Ultra-light per-tick position & TTL heartbeat loop.
   * Computes `anchorY`, `dx`, `dy`, `dz` inline against `entry.lastPos` so stationary mobs
   * allocate zero `{ x, y, z }` objects and skip `mob.dimension.id` when no heartbeat is due;
   * throttles distant 16-32 block mobs to 10 Hz and stationary mobs to 5 Hz.
   */
  function tickSync() {
    if (activeByMobId.size === 0) {
      stopSyncLoopIfIdle();
      return;
    }

    const currentTick = system.currentTick;
    for (const [mobId, entry] of activeByMobId) {
      if (!entry.billboard || !entry.billboard.isValid) {
        removeBillboardForMob(mobId);
        continue;
      }

      let mob = entry.mobRef;
      if (!mob || !mob.isValid) {
        try {
          mob = world.getEntity(mobId);
        } catch {
          mob = undefined;
        }
      }
      if (!mob || !mob.isValid) {
        removeBillboardForMob(mobId);
        continue;
      }
      entry.mobRef = mob;

      const heartbeatDue = currentTick - entry.lastHeartbeatTick >= HEARTBEAT_INTERVAL_TICKS;
      const isStationary = currentTick - entry.lastMovedTick >= STATIONARY_IDLE_TICKS;
      const shouldSyncPos = shouldSyncBillboardOnTick({
        isClose: entry.isClose,
        currentTick,
        isStationary,
      });

      if (!heartbeatDue && !shouldSyncPos) {
        continue;
      }

      let nextX = 0;
      let nextY = 0;
      let nextZ = 0;
      let moved = false;

      if (shouldSyncPos) {
        let location;
        try {
          location = mob.location;
        } catch {
          removeBillboardForMob(mobId);
          continue;
        }
        if (
          location &&
          Number.isFinite(location.x) &&
          Number.isFinite(location.y) &&
          Number.isFinite(location.z)
        ) {
          nextX = location.x;
          nextY = computeAnchorY(location.y, entry.cachedHeightOffset, entry.cachedMaxY);
          nextZ = location.z;
          const prev = entry.lastPos;
          if (!prev) {
            moved = true;
          } else {
            const dx = nextX - prev.x;
            const dy = nextY - prev.y;
            const dz = nextZ - prev.z;
            moved = dx * dx + dy * dy + dz * dz >= TELEPORT_EPSILON_SQ;
          }
        }
      }

      if (!heartbeatDue && !moved) {
        continue;
      }

      let mobDimId;
      try {
        mobDimId = mob.dimension.id;
      } catch {
        removeBillboardForMob(mobId);
        continue;
      }
      if (mobDimId !== entry.dimensionId) {
        removeBillboardForMob(mobId);
        continue;
      }

      if (heartbeatDue) {
        const next = nextHeartbeatEvent(entry.ttlGroup);
        try {
          entry.billboard.triggerEvent(next.event);
          entry.ttlGroup = next.group;
          entry.lastHeartbeatTick = currentTick;
        } catch {
          removeBillboardForMob(mobId);
          continue;
        }
      }

      if (moved) {
        const anchor = { x: nextX, y: nextY, z: nextZ };
        try {
          entry.billboard.teleport(anchor, { rotation: ZERO_ROTATION });
          entry.lastPos = anchor;
          entry.lastMovedTick = currentTick;
        } catch {
          removeBillboardForMob(mobId);
        }
      }
    }

    stopSyncLoopIfIdle();
  }

  /**
   * Periodic 10-tick spatial C++ 32-block range scan with zero-miss player clustering,
   * nearest-20 pre-sorting, C++ `excludeFamilies: ["inanimate"]` filtering, server-side
   * LOS culling with 2-scan hysteresis grace on already-tracked mobs, shared per-tick
   * player location & headLocation snapshots, and 40-tick reconcile cadence on already-tracked mobs.
   *
   * @param {boolean} [forceRefreshSnapshot=false]
   */
  function tickRangeScan(forceRefreshSnapshot = false) {
    const playersByDim = getPlayersByDimSnapshot(forceRefreshSnapshot);
    if (!playersByDim) {
      return;
    }

    if (playersByDim.size === 0) {
      for (const mobId of activeByMobId.keys()) {
        removeBillboardForMob(mobId);
      }
      return;
    }

    const currentTick = system.currentTick;
    const activePlayerDimIds = new Set(playersByDim.keys());
    const scannedDimIds = new Set();

    /**
     * @type {Array<{
     *   id: string,
     *   distSq: number,
     *   entity: any,
     *   loc: { x: number, y: number, z: number },
     *   dimension: any,
     *   playerEntries: Array<any>,
     * }>}
     */
    const rawCandidates = [];

    for (const [dimId, { dimension, locations, entries: playerEntries }] of playersByDim.entries()) {
      /** @type {Map<string, any>} */
      const seenEntities = new Map();
      let dimScanSucceeded = true;

      const clusters = clusterPlayersZeroMiss(locations, BILLBOARD_CLUSTER_MERGE_DISTANCE);
      const maxDistSq = MOB_BILLBOARD_MAX_DISTANCE * MOB_BILLBOARD_MAX_DISTANCE;
      for (const cluster of clusters) {
        const queryRadius = MOB_BILLBOARD_MAX_DISTANCE + Math.ceil(cluster.maxOffset);
        let nearby;
        try {
          nearby = dimension.getEntities({
            location: cluster.anchor,
            maxDistance: queryRadius,
            excludeTypes: EXCLUDE_TYPES_ARG,
            excludeFamilies: EXCLUDE_FAMILIES_ARG,
          });
        } catch {
          try {
            nearby = dimension.getEntities({
              location: cluster.anchor,
              maxDistance: queryRadius,
              excludeTypes: ["minecraft:player", BILLBOARD_ENTITY_ID],
            });
          } catch {
            dimScanSucceeded = false;
            continue;
          }
        }

        const members = cluster.members;
        for (const entity of nearby) {
          if (!entity || !entity.isValid || seenEntities.has(entity.id)) {
            continue;
          }
          let loc;
          try {
            loc = entity.location;
          } catch {
            continue;
          }
          if (!loc || !Number.isFinite(loc.x) || !Number.isFinite(loc.y) || !Number.isFinite(loc.z)) {
            continue;
          }
          let inRange = false;
          for (let m = 0; m < members.length; m++) {
            const member = members[m];
            const dx = loc.x - member.x;
            const dy = loc.y - member.y;
            const dz = loc.z - member.z;
            if (dx * dx + dy * dy + dz * dz <= maxDistSq) {
              inRange = true;
              break;
            }
          }
          if (!inRange) {
            continue;
          }
          seenEntities.set(entity.id, entity);
        }
      }

      if (dimScanSucceeded) {
        scannedDimIds.add(dimId);
      }

      for (const entity of seenEntities.values()) {
        if (!entity || !entity.isValid || !isEligibleMobType(entity.typeId)) {
          continue;
        }

        let loc;
        try {
          loc = entity.location;
        } catch {
          continue;
        }
        if (!loc || !Number.isFinite(loc.x) || !Number.isFinite(loc.y) || !Number.isFinite(loc.z)) {
          continue;
        }

        const nearestDistSq = minDistSqToLocations(loc, locations);
        if (nearestDistSq > MAX_DIST_SQ) {
          continue;
        }

        rawCandidates.push({
          id: entity.id,
          distSq: nearestDistSq,
          entity,
          loc,
          dimension,
          playerEntries,
        });
      }
    }

    const sortedCandidates = sortBillboardCandidates(rawCandidates);
    /** @type {Array<{ id: string, distSq: number, entity: any, hp: number, maxHp: number }>} */
    const selected = [];
    const allowedIds = new Set();
    const reconciledMobIds = new Set();

    for (let i = 0; i < sortedCandidates.length; i++) {
      if (selected.length >= MAX_ACTIVE_BILLBOARDS) {
        break;
      }

      const cand = sortedCandidates[i];
      const entity = cand.entity;
      if (!entity || !entity.isValid) {
        continue;
      }

      const activeEntry = activeByMobId.get(cand.id);
      let hp;
      let maxHp;

      if (activeEntry) {
        const reconcileDue = currentTick - activeEntry.lastReconcileTick >= RECONCILE_INTERVAL_TICKS;
        if (reconcileDue) {
          if (isEntityInanimate(entity) || isEntityInvisible(entity)) {
            removeBillboardForMob(cand.id);
            continue;
          }
          const health = readEntityHealth(entity);
          if (!health || health.current <= 0) {
            removeBillboardForMob(cand.id);
            continue;
          }
          const clamped = clampBillboardHealth(health.current, health.max);
          if (!clamped.isAlive) {
            removeBillboardForMob(cand.id);
            continue;
          }
          hp = clamped.hp;
          maxHp = clamped.maxHp;
          activeEntry.lastReconcileTick = currentTick;
        } else {
          hp = activeEntry.lastHp;
          maxHp = activeEntry.lastMaxHp;
        }

        const hasLos = hasLineOfSightFromAnyPlayer(
          cand.dimension,
          cand.loc,
          activeEntry.cachedHeightOffset,
          cand.playerEntries,
        );
        if (hasLos) {
          activeEntry.losMissCount = 0;
        } else {
          activeEntry.losMissCount += 1;
          if (!shouldRetainAfterLosMiss(activeEntry.losMissCount)) {
            removeBillboardForMob(cand.id);
            continue;
          }
        }

        reconciledMobIds.add(cand.id);
        activeEntry.isClose = cand.distSq <= CLOSE_SYNC_DIST_SQ;
        if (currentTick - activeEntry.lastCacheTick >= CACHE_REFRESH_INTERVAL_TICKS) {
          refreshEntryCache(entity, activeEntry, currentTick);
        }
      } else {
        if (isEntityInanimate(entity) || isEntityInvisible(entity)) {
          continue;
        }

        const health = readEntityHealth(entity);
        if (!health || health.current <= 0) {
          continue;
        }

        const clamped = clampBillboardHealth(health.current, health.max);
        if (!clamped.isAlive) {
          continue;
        }

        let headLocation;
        try {
          headLocation = entity.getHeadLocation();
        } catch {
          headLocation = undefined;
        }
        const heightOffset = resolveMobHeightOffset(entity.typeId, cand.loc, headLocation);
        if (!hasLineOfSightFromAnyPlayer(cand.dimension, cand.loc, heightOffset, cand.playerEntries)) {
          continue;
        }

        hp = clamped.hp;
        maxHp = clamped.maxHp;
      }

      allowedIds.add(cand.id);
      selected.push({
        id: cand.id,
        distSq: cand.distSq,
        entity,
        hp,
        maxHp,
      });
    }

    // Evict inactive/out-of-range/over-cap entries (protected against transient scan failures)
    for (const [mobId, entry] of activeByMobId) {
      const mob = entry.mobRef;
      if (!mob || !mob.isValid) {
        removeBillboardForMob(mobId);
        continue;
      }

      if (
        shouldEvictBillboard({
          mobId,
          dimensionId: entry.dimensionId,
          allowedIds,
          scannedDimIds,
          activePlayerDimIds,
        })
      ) {
        removeBillboardForMob(mobId);
        continue;
      }

      if (!reconciledMobIds.has(mobId)) {
        if (isEntityInvisible(mob)) {
          removeBillboardForMob(mobId);
          continue;
        }
        if (currentTick - entry.lastCacheTick >= CACHE_REFRESH_INTERVAL_TICKS) {
          refreshEntryCache(mob, entry, currentTick);
        }
      }
    }

    // Spawn or diff-sync billboards for all selected nearby living mobs
    for (let i = 0; i < selected.length; i++) {
      const cand = selected[i];
      ensureBillboard(cand.entity, cand.hp, cand.maxHp, cand.distSq);
    }
  }

  /**
   * Starts boot ghost sweep, immediate range scan, event subscriptions, per-tick sync,
   * and 10-tick spatial range scan.
   */
  function start() {
    if (started) {
      return;
    }
    started = true;

    sweepUnownedBillboards();
    tickRangeScan(true);

    world.afterEvents.playerSpawn.subscribe(() => {
      invalidatePlayerSnapshot();
      tickRangeScan(true);
    });

    world.afterEvents.playerDimensionChange.subscribe(() => {
      invalidatePlayerSnapshot();
      tickRangeScan(true);
    });

    world.afterEvents.playerLeave?.subscribe(() => {
      invalidatePlayerSnapshot();
    });

    world.afterEvents.entityLoad.subscribe((event) => {
      const entity = event.entity;
      if (
        entity &&
        entity.isValid &&
        entity.typeId === BILLBOARD_ENTITY_ID &&
        !ownedBillboardIds.has(entity.id)
      ) {
        despawnBillboardEntity(entity);
      }
    });

    world.afterEvents.entitySpawn.subscribe((event) => {
      const entity = event.entity;
      if (!entity || !entity.isValid || !isEligibleMobType(entity.typeId)) {
        return;
      }

      const nearestDistSq = getNearestPlayerDistSq(entity);
      if (nearestDistSq > MAX_DIST_SQ) {
        return;
      }

      if (isEntityInanimate(entity) || isEntityInvisible(entity)) {
        return;
      }

      const health = readEntityHealth(entity);
      if (!health || health.current <= 0) {
        return;
      }

      const clamped = clampBillboardHealth(health.current, health.max);
      if (!clamped.isAlive) {
        return;
      }

      if (!hasLineOfSightForMob(entity)) {
        return;
      }

      ensureBillboard(entity, clamped.hp, clamped.maxHp, nearestDistSq);
    });

    world.afterEvents.entityHealthChanged.subscribe((event) => {
      const entity = event.entity;
      if (!entity || !entity.isValid || !isEligibleMobType(entity.typeId)) {
        return;
      }

      if (Number.isFinite(event.newValue) && event.newValue <= 0) {
        removeBillboardForMob(entity.id);
        return;
      }

      // O(1) fast path: already tracked mob updates HP diff-only with zero player scan
      const existing = activeByMobId.get(entity.id);
      if (existing && existing.billboard && existing.billboard.isValid) {
        if (isEntityInvisible(entity)) {
          removeBillboardForMob(entity.id);
          return;
        }
        const health = readEntityHealth(entity);
        const currentHealth = Number.isFinite(event.newValue)
          ? event.newValue
          : (health?.current ?? 0);
        const maxHealth = health?.max ?? 0;
        if (currentHealth <= 0 || maxHealth <= 0) {
          removeBillboardForMob(entity.id);
          return;
        }
        const clamped = clampBillboardHealth(currentHealth, maxHealth);
        if (!clamped.isAlive) {
          removeBillboardForMob(entity.id);
          return;
        }
        existing.mobRef = entity;
        existing.lastMovedTick = system.currentTick;
        if (!syncHealthProperties(existing, clamped.hp, clamped.maxHp)) {
          removeBillboardForMob(entity.id);
        }
        return;
      }

      // Untracked mob: reject > 32 blocks BEFORE reading health, family, or invisibility components
      const nearestDistSq = getNearestPlayerDistSq(entity);
      if (nearestDistSq > MAX_DIST_SQ) {
        return;
      }

      if (isEntityInanimate(entity) || isEntityInvisible(entity)) {
        return;
      }

      const health = readEntityHealth(entity);
      const currentHealth = Number.isFinite(event.newValue)
        ? event.newValue
        : (health?.current ?? 0);
      const maxHealth = health?.max ?? 0;
      if (currentHealth <= 0 || maxHealth <= 0) {
        return;
      }

      const clamped = clampBillboardHealth(currentHealth, maxHealth);
      if (!clamped.isAlive) {
        return;
      }

      if (
        shouldMobHaveBillboard({
          typeId: entity.typeId,
          isInvisible: false,
          isInanimate: false,
          currentHealth,
          maxHealth,
          nearestPlayerDistSq: nearestDistSq,
        })
      ) {
        if (!hasLineOfSightForMob(entity)) {
          return;
        }
        ensureBillboard(entity, clamped.hp, clamped.maxHp, nearestDistSq);
      }
    });

    world.afterEvents.effectAdd.subscribe((event) => {
      const entity = event.entity;
      if (!entity || !entity.isValid || !activeByMobId.has(entity.id)) {
        return;
      }
      if (event.effect?.typeId === "minecraft:invisibility" || isEntityInvisible(entity)) {
        removeBillboardForMob(entity.id);
      }
    });

    world.afterEvents.entityDie.subscribe((event) => {
      let deadId;
      try {
        deadId = event.deadEntity?.id;
      } catch {
        deadId = undefined;
      }
      if (deadId) {
        removeBillboardForMob(deadId);
      }
    });

    world.afterEvents.entityRemove.subscribe((event) => {
      const removedId = event.removedEntityId;
      if (!removedId) {
        return;
      }
      if (activeByMobId.has(removedId)) {
        removeBillboardForMob(removedId);
      }
      const ownerMobId = mobIdByBillboardId.get(removedId);
      if (ownerMobId) {
        activeByMobId.delete(ownerMobId);
        ownedBillboardIds.delete(removedId);
        mobIdByBillboardId.delete(removedId);
        stopSyncLoopIfIdle();
      }
    });

    system.runInterval(() => {
      tickRangeScan();
    }, RANGE_SCAN_INTERVAL_TICKS);
  }

  return {
    start,
    removeBillboardForMob,
    sweepUnownedBillboards,
  };
}
