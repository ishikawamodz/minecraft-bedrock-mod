import { system, world } from "@minecraft/server";
import {
  BILLBOARD_ENTITY_ID,
  CACHE_REFRESH_INTERVAL_TICKS,
  CLOSE_SYNC_DIST_SQ,
  HEARTBEAT_INTERVAL_TICKS,
  MAX_ACTIVE_BILLBOARDS,
  MOB_BILLBOARD_MAX_DISTANCE,
  RANGE_SCAN_EXCLUDE_TYPES,
  RANGE_SCAN_INTERVAL_TICKS,
  clampBillboardHealth,
  computeAnchorFromHeightOffset,
  hasMovedEnough,
  nextHeartbeatEvent,
  resolveMobHeightOffset,
  shouldEvictBillboard,
  shouldMobHaveBillboard,
  shouldSyncBillboardOnTick,
  sortBillboardCandidates,
} from "../core/billboardLogic.js";
import { isEligibleMobType } from "../core/entityFilter.js";
import { isEntityInvisible, readEntityHealth } from "./healthReader.js";

const DIMENSION_IDS = ["overworld", "nether", "the_end"];
const MAX_DIST_SQ = MOB_BILLBOARD_MAX_DISTANCE * MOB_BILLBOARD_MAX_DISTANCE;
const EXCLUDE_TYPES_ARG = [...RANGE_SCAN_EXCLUDE_TYPES];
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
 * Computes a world-space billboard anchor directly from cached height/maxY metadata
 * so per-tick position tracking reads ONLY `mob.location`.
 *
 * @param {{ x: number, y: number, z: number }} location
 * @param {{ cachedHeightOffset: number, cachedMaxY: number }} entry
 * @returns {{ x: number, y: number, z: number }}
 */
function computeAnchorFromCache(location, entry) {
  return computeAnchorFromHeightOffset({
    location,
    heightOffset: entry.cachedHeightOffset,
    maxY: entry.cachedMaxY,
  });
}

/**
 * Creates the always-active 32-block wall-occluded mob billboard controller.
 * Manages `ishihb:health_billboard` entities for all eligible living non-invisible mobs
 * (Full HP and Damaged) within 32 blocks, capped to the 32 nearest mobs, with cached
 * 20-tick metadata, nearest-32 pre-sorted range scans, O(1) damage updates, and
 * stationary-mob dimension-check skipping.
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
   * Computes squared distance from a mob to the nearest valid player in the same dimension.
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

    let players;
    try {
      players = world.getAllPlayers();
    } catch {
      return Number.POSITIVE_INFINITY;
    }

    let best = Number.POSITIVE_INFINITY;
    for (const player of players) {
      if (!player || !player.isValid) {
        continue;
      }
      try {
        if (player.dimension.id !== mobDimId) {
          continue;
        }
        const pLoc = player.location;
        const dx = mobLoc.x - pLoc.x;
        const dy = mobLoc.y - pLoc.y;
        const dz = mobLoc.z - pLoc.z;
        const dSq = dx * dx + dy * dy + dz * dz;
        if (dSq < best) {
          best = dSq;
        }
      } catch {
        continue;
      }
    }
    return best;
  }

  /**
   * Enforces `MAX_ACTIVE_BILLBOARDS` using a single player-location snapshot so closer
   * incoming mobs displace the farthest active billboard cleanly.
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

    /** @type {Map<string, Array<{ x: number, y: number, z: number }>>} */
    const playerLocsByDim = new Map();
    let players;
    try {
      players = world.getAllPlayers();
    } catch {
      return false;
    }

    for (const player of players) {
      if (!player || !player.isValid) {
        continue;
      }
      try {
        const dimId = player.dimension.id;
        const loc = player.location;
        if (!Number.isFinite(loc.x) || !Number.isFinite(loc.y) || !Number.isFinite(loc.z)) {
          continue;
        }
        let locs = playerLocsByDim.get(dimId);
        if (!locs) {
          locs = [];
          playerLocsByDim.set(dimId, locs);
        }
        locs.push(loc);
      } catch {
        continue;
      }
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
        const dimLocs = playerLocsByDim.get(mobDimId);
        if (dimLocs) {
          const mobLoc = mob.location;
          if (
            mobLoc &&
            Number.isFinite(mobLoc.x) &&
            Number.isFinite(mobLoc.y) &&
            Number.isFinite(mobLoc.z)
          ) {
            dSq = minDistSqToLocations(mobLoc, dimLocs);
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
      isClose,
      lastHeartbeatTick: nowTick,
      ttlGroup: "a",
    };

    activeByMobId.set(mob.id, entry);
    mobIdByBillboardId.set(billboardId, mob.id);
    return entry;
  }

  /**
   * Ensures `mob` has an active billboard with synced `ishihb:hp`/`ishihb:max_hp` properties,
   * updating diff-only in-place when already tracked or spawning within the 32-mob nearest cap.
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
   * Reads `mob.location` first and skips `mob.dimension.id` completely on stationary mobs
   * when no heartbeat is due; throttles distant 16-32 block mobs to 10 Hz.
   */
  function tickSync() {
    if (activeByMobId.size === 0) {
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
      const shouldSyncPos = shouldSyncBillboardOnTick({
        isClose: entry.isClose,
        currentTick,
      });

      if (!heartbeatDue && !shouldSyncPos) {
        continue;
      }

      let anchor = null;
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
          anchor = computeAnchorFromCache(location, entry);
          moved = hasMovedEnough(entry.lastPos, anchor);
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

      if (moved && anchor) {
        try {
          entry.billboard.teleport(anchor, { rotation: ZERO_ROTATION });
          entry.lastPos = anchor;
        } catch {
          removeBillboardForMob(mobId);
        }
      }
    }
  }

  /**
   * Periodic 10-tick spatial C++ 32-block range scan with nearest-32 pre-sorting.
   * Collects eligible mob distances first, sorts once via `sortBillboardCandidates`, and
   * only inspects effects/health until `MAX_ACTIVE_BILLBOARDS` (32) are selected.
   */
  function tickRangeScan() {
    let players;
    try {
      players = world.getAllPlayers();
    } catch {
      return;
    }

    /** @type {Map<string, { dimension: any, locations: Array<{ x: number, y: number, z: number }> }>} */
    const playersByDim = new Map();
    for (const player of players) {
      if (!player || !player.isValid) {
        continue;
      }
      try {
        const dim = player.dimension;
        const loc = player.location;
        if (!Number.isFinite(loc.x) || !Number.isFinite(loc.y) || !Number.isFinite(loc.z)) {
          continue;
        }
        let group = playersByDim.get(dim.id);
        if (!group) {
          group = { dimension: dim, locations: [] };
          playersByDim.set(dim.id, group);
        }
        group.locations.push(loc);
      } catch {
        continue;
      }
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

    /** @type {Array<{ id: string, distSq: number, entity: any }>} */
    const rawCandidates = [];

    for (const [dimId, { dimension, locations }] of playersByDim.entries()) {
      /** @type {Map<string, any>} */
      const seenEntities = new Map();
      let dimScanSucceeded = true;

      for (const playerLoc of locations) {
        let nearby;
        try {
          nearby = dimension.getEntities({
            location: playerLoc,
            maxDistance: MOB_BILLBOARD_MAX_DISTANCE,
            excludeTypes: EXCLUDE_TYPES_ARG,
          });
        } catch {
          try {
            nearby = dimension.getEntities({
              location: playerLoc,
              maxDistance: MOB_BILLBOARD_MAX_DISTANCE,
              excludeTypes: ["minecraft:player", BILLBOARD_ENTITY_ID],
            });
          } catch {
            dimScanSucceeded = false;
            continue;
          }
        }

        for (const entity of nearby) {
          if (entity && entity.isValid && !seenEntities.has(entity.id)) {
            seenEntities.set(entity.id, entity);
          }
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
      if (isEntityInvisible(entity)) {
        if (activeEntry) {
          removeBillboardForMob(cand.id);
        }
        continue;
      }

      const health = readEntityHealth(entity);
      if (!health || health.current <= 0) {
        if (activeEntry) {
          removeBillboardForMob(cand.id);
        }
        continue;
      }

      const clamped = clampBillboardHealth(health.current, health.max);
      if (!clamped.isAlive) {
        if (activeEntry) {
          removeBillboardForMob(cand.id);
        }
        continue;
      }

      if (activeEntry) {
        reconciledMobIds.add(cand.id);
        activeEntry.isClose = cand.distSq <= CLOSE_SYNC_DIST_SQ;
        if (currentTick - activeEntry.lastCacheTick >= CACHE_REFRESH_INTERVAL_TICKS) {
          refreshEntryCache(entity, activeEntry, currentTick);
        }
      }

      allowedIds.add(cand.id);
      selected.push({
        id: cand.id,
        distSq: cand.distSq,
        entity,
        hp: clamped.hp,
        maxHp: clamped.maxHp,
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
    tickRangeScan();

    world.afterEvents.playerSpawn.subscribe(() => {
      tickRangeScan();
    });

    world.afterEvents.playerDimensionChange.subscribe(() => {
      tickRangeScan();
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

      if (isEntityInvisible(entity)) {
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
        if (!syncHealthProperties(existing, clamped.hp, clamped.maxHp)) {
          removeBillboardForMob(entity.id);
        }
        return;
      }

      // Untracked mob: reject > 32 blocks BEFORE reading health or invisibility components
      const nearestDistSq = getNearestPlayerDistSq(entity);
      if (nearestDistSq > MAX_DIST_SQ) {
        return;
      }

      if (isEntityInvisible(entity)) {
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
          currentHealth,
          maxHealth,
          nearestPlayerDistSq: nearestDistSq,
        })
      ) {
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
      }
    });

    system.runInterval(() => {
      tickSync();
    }, 1);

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
