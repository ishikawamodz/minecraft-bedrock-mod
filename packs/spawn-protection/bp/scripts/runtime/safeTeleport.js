/**
 * Chunk-safe surface resolution, local `/sp:unstuck` rescue (with Nether-roof-safe
 * vertical scanning), Overworld `/sp:spawn` return, RTP failure fallback, disconnect
 * recovery, and two-stage `/sp:rtp` teleportation.
 */

import { system, world } from "@minecraft/server";
import {
  PREFIX_SHORT,
  isSafeNetherFloorColumn,
  isSafeSurfaceColumn,
} from "../core/protectionRules.js";
import {
  NETHER_ID,
  NETHER_UNSTUCK_MAX_BLOCK_READS,
  NETHER_UNSTUCK_PRIORITY_Y_RADIUS,
  OVERWORLD_ID,
  computeEffectiveRtpBounds,
  computeSingleChunkBounds,
  generateBoundedZoneSpiral,
  generateSpiralOffsets,
  resolveDimensionCenter,
  resolveSafeFallbackSpawnY,
  sampleRtpCoordinate,
  scanNetherRescueColumns,
} from "../core/zoneMath.js";
import {
  evaluateWorldPosition,
  getWorldDefaultSpawnSafe,
  reconcilePlayerAdventureMode,
} from "./stateStore.js";

const CHUNK_POLL_INTERVAL_TICKS = 4;
const RTP_RETRY_YIELD_TICKS = 2;
export const RTP_TICKING_AREA_PREFIX = "ishisp_rtp_";

/**
 * Builds a deterministic, Bedrock-safe ticking-area identifier for a player's RTP probe.
 *
 * @param {string} playerId
 * @returns {string}
 */
export function buildRtpTickingAreaId(playerId) {
  const safe = String(playerId ?? "p").replace(/[^a-zA-Z0-9_]/g, "_").slice(0, 32);
  return `${RTP_TICKING_AREA_PREFIX}${safe || "p"}`;
}

/**
 * Safely removes a ticking area by identifier if `world.tickingAreaManager` is available.
 *
 * @param {string} areaId
 */
export function safeRemoveTickingArea(areaId) {
  if (typeof areaId !== "string" || areaId.length === 0) {
    return;
  }
  const manager = world.tickingAreaManager;
  if (!manager || typeof manager.removeTickingArea !== "function") {
    return;
  }
  try {
    if (typeof manager.hasTickingArea === "function" && !manager.hasTickingArea(areaId)) {
      return;
    }
    manager.removeTickingArea(areaId);
  } catch {
    // Ignore already-removed or transient ticking-area errors
  }
}

/**
 * Removes any orphaned `ishisp_rtp_*` ticking areas left behind by a prior server crash.
 * Called once on `worldLoad`.
 *
 * @returns {number} count of orphaned areas removed
 */
export function cleanupOrphanedRtpTickingAreas() {
  const manager = world.tickingAreaManager;
  if (!manager || typeof manager.getAllTickingAreas !== "function") {
    return 0;
  }
  let removed = 0;
  try {
    const areas = manager.getAllTickingAreas();
    for (let i = 0; i < areas.length; i++) {
      const area = areas[i];
      const id = typeof area === "string" ? area : area?.identifier;
      if (typeof id === "string" && id.startsWith(RTP_TICKING_AREA_PREFIX)) {
        safeRemoveTickingArea(id);
        removed += 1;
      }
    }
  } catch {
    // Ignore transient ticking-area enumeration errors
  }
  return removed;
}

/**
 * Checks whether `(x, z)` in `dimension` is loaded and has a safe standing surface
 * with two air non-liquid blocks above it and sufficient headroom below build limit.
 *
 * @param {import("@minecraft/server").Dimension} dimension
 * @param {number} x
 * @param {number} z
 * @returns {{ status: "unloaded" | "unsafe" | "safe", x?: number, y?: number, z?: number, topY?: number }}
 */
export function resolveSafeSurface(dimension, x, z) {
  const bx = Math.floor(x);
  const bz = Math.floor(z);

  let chunkLoaded = false;
  try {
    chunkLoaded = dimension.isChunkLoaded({ x: bx, y: 0, z: bz });
  } catch {
    chunkLoaded = false;
  }
  if (!chunkLoaded) {
    return { status: "unloaded" };
  }

  let topBlock;
  try {
    topBlock = dimension.getTopmostBlock({ x: bx, z: bz });
  } catch {
    return { status: "unsafe" };
  }
  if (!topBlock) {
    return { status: "unsafe" };
  }

  let maxHeight = 320;
  try {
    maxHeight = dimension.heightRange.max;
  } catch {
    maxHeight = 320;
  }

  if (topBlock.y > maxHeight - 3) {
    return { status: "unsafe", topY: topBlock.y };
  }

  let above1;
  let above2;
  try {
    above1 = topBlock.above(1);
    above2 = topBlock.above(2);
  } catch {
    return { status: "unsafe", topY: topBlock.y };
  }

  const safe = isSafeSurfaceColumn({
    topTypeId: topBlock.typeId,
    topIsLiquid: Boolean(topBlock.isLiquid),
    topY: topBlock.y,
    maxHeight,
    above1Exists: Boolean(above1),
    above1IsAir: Boolean(above1?.isAir),
    above1IsLiquid: Boolean(above1?.isLiquid),
    above2Exists: Boolean(above2),
    above2IsAir: Boolean(above2?.isAir),
    above2IsLiquid: Boolean(above2?.isLiquid),
  });

  if (!safe) {
    return { status: "unsafe", topY: topBlock.y };
  }

  return {
    status: "safe",
    x: bx,
    y: topBlock.y + 1,
    z: bz,
    topY: topBlock.y,
  };
}

/**
 * Finds a safe local rescue spot inside the Nether without ever calling
 * `getTopmostBlock` (avoiding the `y = 128` bedrock roof). Uses a 3-slot sliding
 * cache (`floor`, `above1`, `above2`) prioritizing +/-16 Y around the player and
 * enforcing a hard synchronous cap (`<= 400` `getBlock` calls) so `/sp:unstuck`
 * never triggers the Bedrock script watchdog.
 *
 * @param {import("@minecraft/server").Dimension} dimension
 * @param {{ x: number, y: number, z: number }} origin
 * @param {{ x: number, z: number }} zoneCenter
 * @param {number} zoneRadius
 * @param {{ searchRadius: number, minY: number, maxY: number }} opts
 * @returns {{ x: number, y: number, z: number } | null}
 */
function findLocalNetherRescueSpot(dimension, origin, zoneCenter, zoneRadius, opts) {
  const result = scanNetherRescueColumns({
    origin,
    zoneCenter,
    zoneRadius,
    searchRadius: opts.searchRadius,
    minY: opts.minY,
    maxY: opts.maxY,
    priorityYRadius: NETHER_UNSTUCK_PRIORITY_Y_RADIUS,
    maxBlockReads: NETHER_UNSTUCK_MAX_BLOCK_READS,
    isChunkLoaded: (x, y, z) => dimension.isChunkLoaded({ x, y, z }),
    readBlock: (x, y, z) => dimension.getBlock({ x, y, z }),
    isSafeFloor: isSafeNetherFloorColumn,
  });
  return result.spot;
}

/**
 * Finds a safe local surface rescue spot in Overworld / End by spiraling outward
 * around `(bx, bz)` strictly inside the dimension's protected zone.
 * Prefers a safe spot different from the player's current block (including directly
 * above if buried underground).
 *
 * @param {import("@minecraft/server").Dimension} dimension
 * @param {{ x: number, y: number, z: number }} origin
 * @param {{ x: number, z: number }} zoneCenter
 * @param {number} zoneRadius
 * @param {number} searchRadius
 * @returns {{ x: number, y: number, z: number } | null}
 */
function findLocalSurfaceRescueSpot(dimension, origin, zoneCenter, zoneRadius, searchRadius) {
  const bx = Math.floor(origin.x);
  const by = Math.floor(origin.y);
  const bz = Math.floor(origin.z);
  const columns = generateBoundedZoneSpiral(
    { x: bx, z: bz },
    searchRadius,
    zoneCenter,
    zoneRadius,
  );
  let sameSpotFallback = null;

  for (let i = 0; i < columns.length; i++) {
    const col = columns[i];
    const res = resolveSafeSurface(dimension, col.x, col.z);
    if (res.status !== "safe") {
      continue;
    }
    if (res.x !== bx || res.y !== by || res.z !== bz) {
      return { x: res.x, y: res.y, z: res.z };
    }
    if (!sameSpotFallback) {
      sameSpotFallback = { x: res.x, y: res.y, z: res.z };
    }
  }

  return sameSpotFallback;
}

/**
 * Executes local `/sp:unstuck` rescue around the player's current `(x, z)` inside
 * an enabled protected zone. Uses Nether-roof-safe vertical scanning in the Nether
 * and local surface spiral in Overworld/End; falls back to Overworld spawn ONLY if
 * no local safe spot exists within the search radius.
 *
 * @param {import("@minecraft/server").Player} player
 * @param {import("./stateStore.js").SpawnProtectionStateStore} stateStore
 * @param {any} config
 */
export function executeLocalUnstuck(player, stateStore, config) {
  if (!player || !player.isValid) {
    return;
  }

  let dim;
  let dimId;
  let loc;
  try {
    dim = player.dimension;
    dimId = dim.id;
    loc = player.location;
  } catch {
    return;
  }

  const zone = evaluateWorldPosition(dimId, loc, config);
  const unstuckCfg = config?.unstuck ?? {};
  const fallGraceTicks = config?.rtp?.fallGraceTicks ?? 60;

  let target = null;
  if (zone.enabled) {
    if (dimId === NETHER_ID) {
      target = findLocalNetherRescueSpot(dim, loc, zone.center, zone.radius, {
        searchRadius: unstuckCfg.netherSearchRadius ?? 8,
        minY: unstuckCfg.netherMinY ?? 32,
        maxY: unstuckCfg.netherMaxY ?? 120,
      });
    } else {
      target = findLocalSurfaceRescueSpot(
        dim,
        loc,
        zone.center,
        zone.radius,
        unstuckCfg.overworldSearchRadius ?? 16,
      );
    }
  }

  if (!target) {
    safeReturnToOverworldSpawn(player, stateStore, config, {
      notifyMessage: `${PREFIX_SHORT} \u00a7eNo safe nearby spot found \u00a78- \u00a77returned safely to Overworld spawn.`,
    });
    return;
  }

  try {
    player.teleport(
      { x: target.x + 0.5, y: target.y, z: target.z + 0.5 },
      { dimension: dim, keepVelocity: false },
    );
  } catch {
    safeReturnToOverworldSpawn(player, stateStore, config, {
      notifyMessage: `${PREFIX_SHORT} \u00a7eLocal escape failed \u00a78- \u00a77returned safely to Overworld spawn.`,
    });
    return;
  }

  const nowTick = system.currentTick;
  stateStore.setFallGrace(player.id, nowTick, fallGraceTicks);
  const postZone = evaluateWorldPosition(dimId, { x: target.x + 0.5, z: target.z + 0.5 }, config);
  stateStore.setZoneState(player.id, dimId, postZone.inside);
  reconcilePlayerAdventureMode(player, stateStore, config, { insideZone: postZone.inside });
  stateStore.syncPlayerZone(player, dimId, postZone, nowTick);

  try {
    player.sendMessage(
      `${PREFIX_SHORT} \u00a7aEscaped to a safe spot \u00a77(\u00a7eX: ${target.x}, Y: ${target.y}, Z: ${target.z}\u00a77).`,
    );
  } catch {
    // Ignore transient message error
  }
  try {
    player.playSound("mob.endermen.portal", { volume: 0.45, pitch: 1.15 });
  } catch {
    // Ignore transient sound error
  }
}

/**
 * Searches `(cx, cz)` and a bounded spiral up to `spiralSearchRadius` for a loaded
 * safe landing column in Overworld, falling back to `topBlock.y + 1` at `(cx, cz)`
 * if loaded (or safe water surface Y if `topBlock.y + 1` is underwater).
 *
 * @param {import("@minecraft/server").Dimension} overworld
 * @param {number} cx
 * @param {number} cz
 * @param {number} spiralSearchRadius
 * @returns {{ loaded: false } | { loaded: true, x: number, y: number, z: number }}
 */
function findLoadedSpawnLanding(overworld, cx, cz, spiralSearchRadius) {
  const centerRes = resolveSafeSurface(overworld, cx, cz);
  if (centerRes.status === "unloaded") {
    return { loaded: false };
  }
  if (centerRes.status === "safe") {
    return { loaded: true, x: centerRes.x, y: centerRes.y, z: centerRes.z };
  }

  const offsets = generateSpiralOffsets(spiralSearchRadius);
  for (let i = 0; i < offsets.length; i++) {
    const tx = cx + offsets[i].dx;
    const tz = cz + offsets[i].dz;
    const res = resolveSafeSurface(overworld, tx, tz);
    if (res.status === "safe") {
      return { loaded: true, x: res.x, y: res.y, z: res.z };
    }
  }

  let maxHeight = 320;
  try {
    maxHeight = overworld.heightRange.max;
  } catch {
    maxHeight = 320;
  }
  if (typeof centerRes.topY === "number" && Number.isFinite(centerRes.topY)) {
    let fallbackY = centerRes.topY + 1;
    let isUnderwater = false;
    try {
      const aboveTop = overworld.getBlock({ x: cx, y: fallbackY, z: cz });
      if (aboveTop && aboveTop.isLiquid) {
        isUnderwater = true;
      }
    } catch {
      // Ignore transient block read error
    }
    if (isUnderwater) {
      let surfaceY = Math.max(fallbackY, 63);
      const scanCap = Math.min(maxHeight - 1, Math.max(fallbackY + 96, 128));
      try {
        for (let y = fallbackY + 1; y <= scanCap; y++) {
          const blk = overworld.getBlock({ x: cx, y, z: cz });
          if (blk && !blk.isLiquid) {
            surfaceY = Math.max(y, 63);
            break;
          }
        }
      } catch {
        surfaceY = Math.max(fallbackY, 63);
      }
      fallbackY = surfaceY;
    }
    return {
      loaded: true,
      x: cx,
      y: Math.min(fallbackY, maxHeight - 1),
      z: cz,
    };
  }

  return { loaded: false };
}

/**
 * Computes safe sky hold height clamped strictly below dimension build ceiling.
 *
 * @param {import("@minecraft/server").Dimension} dimension
 * @param {any} config
 * @returns {number}
 */
function computeSafeHoldY(dimension, config) {
  let maxHeight = 320;
  try {
    maxHeight = dimension.heightRange.max;
  } catch {
    maxHeight = 320;
  }
  const desired = Number(config?.rtp?.holdY) || 318;
  return Math.min(desired, maxHeight - 2);
}

/**
 * Safely returns a player to Overworld spawn. Used by `/sp:spawn`, local `/sp:unstuck`
 * fallback, `/sp:rtp` failure fallback, and mid-transfer disconnect recovery.
 *
 * Never teleports directly to `y = 32767` (Bedrock defaultSpawn sentinel).
 * Always passes `{ dimension: overworld, keepVelocity: false }`.
 *
 * @param {import("@minecraft/server").Player} player
 * @param {import("./stateStore.js").SpawnProtectionStateStore} stateStore
 * @param {any} config
 * @param {{ notifyMessage?: string | null }} [options]
 */
export function safeReturnToOverworldSpawn(player, stateStore, config, options = {}) {
  if (!player || !player.isValid) {
    return;
  }

  let overworld;
  try {
    overworld = world.getDimension(OVERWORLD_ID);
  } catch {
    return;
  }

  const defaultSpawn = getWorldDefaultSpawnSafe();
  const center = resolveDimensionCenter(OVERWORLD_ID, config, defaultSpawn);
  const cx = center.x;
  const cz = center.z;
  const safeHoldY = computeSafeHoldY(overworld, config);
  const spiralRadius = config?.spawn?.spiralSearchRadius ?? 8;
  const timeoutTicks = config?.spawn?.chunkWaitTimeoutTicks ?? 80;
  const fallGraceTicks = config?.rtp?.fallGraceTicks ?? 60;
  const playerId = player.id;
  const token = stateStore.nextTransferToken(playerId);

  const finalizeLanding = (tx, ty, tz) => {
    if (!player.isValid) {
      return;
    }
    try {
      player.teleport({ x: tx + 0.5, y: ty, z: tz + 0.5 }, { dimension: overworld, keepVelocity: false });
    } catch {
      return;
    }
    const landTick = system.currentTick;
    stateStore.setPendingFlags(player, { rtp: false, spawn: false });
    stateStore.setFallGrace(playerId, landTick, fallGraceTicks);

    const zoneInfo = evaluateWorldPosition(OVERWORLD_ID, { x: tx + 0.5, z: tz + 0.5 }, config);
    stateStore.setZoneState(playerId, OVERWORLD_ID, zoneInfo.inside);
    reconcilePlayerAdventureMode(player, stateStore, config, { insideZone: zoneInfo.inside });
    stateStore.syncPlayerZone(player, OVERWORLD_ID, zoneInfo, landTick);

    if (options.notifyMessage) {
      try {
        player.sendMessage(options.notifyMessage);
      } catch {
        // Ignore transient message error
      }
    }
    try {
      player.playSound("mob.endermen.portal", { volume: 0.45, pitch: 1.1 });
    } catch {
      // Ignore transient sound error
    }
  };

  // Fast path: if the Overworld spawn chunk is already loaded, land immediately on verified ground.
  let chunkAlreadyLoaded = false;
  try {
    chunkAlreadyLoaded = overworld.isChunkLoaded({ x: cx, y: 0, z: cz });
  } catch {
    chunkAlreadyLoaded = false;
  }

  if (chunkAlreadyLoaded) {
    const landing = findLoadedSpawnLanding(overworld, cx, cz, spiralRadius);
    if (landing.loaded) {
      finalizeLanding(landing.x, landing.y, landing.z);
      return;
    }
  }

  // Two-stage hold while Overworld spawn chunk loads (also guards defaultSpawn.y === 32767)
  stateStore.setPendingFlags(player, { spawn: true });
  try {
    player.teleport(
      { x: cx + 0.5, y: safeHoldY, z: cz + 0.5 },
      { dimension: overworld, keepVelocity: false },
    );
  } catch {
    return;
  }

  const startTick = system.currentTick;
  const poll = () => {
    if (!player.isValid || !stateStore.isActiveTransferToken(playerId, token)) {
      return;
    }

    const landing = findLoadedSpawnLanding(overworld, cx, cz, spiralRadius);
    if (landing.loaded) {
      finalizeLanding(landing.x, landing.y, landing.z);
      return;
    }

    const elapsed = system.currentTick - startTick;
    if (elapsed >= timeoutTicks) {
      // Timed out waiting for chunk load: never use 32767 sentinel; fall back safely
      let minHeight = -64;
      try {
        minHeight = overworld.heightRange.min;
      } catch {
        minHeight = -64;
      }
      const fallbackY = resolveSafeFallbackSpawnY(defaultSpawn, safeHoldY, minHeight);
      stateStore.setFallGrace(playerId, system.currentTick, fallGraceTicks * 2);
      finalizeLanding(cx, fallbackY, cz);
      return;
    }

    // Re-pin player at safeHoldY so they cannot drift or Elytra-fly while loading
    try {
      player.teleport(
        { x: cx + 0.5, y: safeHoldY, z: cz + 0.5 },
        { dimension: overworld, keepVelocity: false },
      );
    } catch {
      return;
    }

    system.runTimeout(poll, CHUNK_POLL_INTERVAL_TICKS);
  };

  system.runTimeout(poll, CHUNK_POLL_INTERVAL_TICKS);
}

/**
 * Awaits a single-chunk ticking area load with a strict tick timeout so a stalled
 * engine promise can never hang a player's `/sp:rtp` transfer.
 *
 * @param {any} manager
 * @param {string} areaId
 * @param {import("@minecraft/server").Dimension} dimension
 * @param {{ from: { x: number, y: number, z: number }, to: { x: number, y: number, z: number } }} bounds
 * @param {number} timeoutTicks
 * @returns {Promise<{ ok: boolean, timedOut?: boolean, error?: boolean }>}
 */
function createSingleChunkProbe(manager, areaId, dimension, bounds, timeoutTicks) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (result) => {
      if (settled) {
        return;
      }
      settled = true;
      try {
        system.clearRun(timeoutHandle);
      } catch {
        // Ignore already-fired handle
      }
      resolve(result);
    };

    const timeoutHandle = system.runTimeout(() => {
      finish({ ok: false, timedOut: true });
    }, timeoutTicks);

    let promise;
    try {
      promise = manager.createTickingArea(areaId, {
        dimension,
        from: bounds.from,
        to: bounds.to,
      });
    } catch {
      finish({ ok: false, error: true });
      return;
    }

    Promise.resolve(promise).then(
      () => {
        if (settled) {
          safeRemoveTickingArea(areaId);
          return;
        }
        finish({ ok: true });
      },
      () => finish({ ok: false, error: true }),
    );
  });
}

/**
 * Executes chunk-safe `/sp:rtp` around Overworld spawn.
 *
 * Primary path (`@minecraft/server` 2.12.0 `world.tickingAreaManager`):
 * Probes ONE single 16x16 chunk at a time while the player remains safely inside spawn,
 * eliminating the 81-441 chunk generation CPU spike caused by sky-hold player teleports.
 * Teleports the player ONCE directly onto verified safe ground and removes the temporary
 * ticking area unconditionally in `finally` (including on disconnect or timeout).
 *
 * Falls back gracefully to two-stage sky-hold only if `world.tickingAreaManager` is absent.
 *
 * @param {import("@minecraft/server").Player} player
 * @param {import("./stateStore.js").SpawnProtectionStateStore} stateStore
 * @param {any} config
 */
export function startRtpTransfer(player, stateStore, config) {
  if (!player || !player.isValid) {
    return;
  }

  let overworld;
  try {
    overworld = world.getDimension(OVERWORLD_ID);
  } catch {
    return;
  }

  const manager = world.tickingAreaManager;
  const hasTickingAreaManager =
    Boolean(manager) &&
    typeof manager.createTickingArea === "function" &&
    typeof manager.removeTickingArea === "function";

  // Global single-probe mutex: avoid concurrent chunk-generation probes or ticking-area exhaustion
  if (hasTickingAreaManager && stateStore.activeRtpTickingAreas.size > 0) {
    try {
      player.sendMessage(
        `${PREFIX_SHORT} \u00a7eServer RTP is busy probing another spot. Please try again in a moment.`,
      );
    } catch {
      // Ignore transient message error
    }
    return;
  }

  const playerId = player.id;
  const nowTick = system.currentTick;
  const rtpCfg = config.rtp;
  const defaultSpawn = getWorldDefaultSpawnSafe();
  const center = resolveDimensionCenter(OVERWORLD_ID, config, defaultSpawn);
  const { effectiveMinRadius, effectiveMaxRadius } = computeEffectiveRtpBounds(config);
  const safeHoldY = computeSafeHoldY(overworld, config);
  const maxAttempts = Math.max(1, Math.floor(rtpCfg.maxAttempts ?? 5));
  const timeoutTicks = Math.max(CHUNK_POLL_INTERVAL_TICKS, Math.floor(rtpCfg.chunkWaitTimeoutTicks ?? 80));
  const fallGraceTicks = Math.max(0, Math.floor(rtpCfg.fallGraceTicks ?? 60));

  stateStore.globalRtpThrottleUntilTick =
    nowTick + Math.max(0, Math.ceil((rtpCfg.globalThrottleSeconds ?? 3) * 20));
  stateStore.setPendingFlags(player, { rtp: true });

  const token = stateStore.nextTransferToken(playerId);

  try {
    player.sendMessage(`${PREFIX_SHORT} \u00a77Searching for a safe wilderness spot...`);
  } catch {
    // Ignore transient message error
  }

  const finalizeRtpLanding = (res) => {
    try {
      player.teleport(
        { x: res.x + 0.5, y: res.y, z: res.z + 0.5 },
        { dimension: overworld, keepVelocity: false },
      );
    } catch {
      return false;
    }

    const landTick = system.currentTick;
    stateStore.setPendingFlags(player, { rtp: false, spawn: false });
    stateStore.setFallGrace(playerId, landTick, fallGraceTicks);

    // Sync zone & HUD state cleanly so no duplicate crossing actionbar fires
    const zoneInfo = evaluateWorldPosition(OVERWORLD_ID, { x: res.x + 0.5, z: res.z + 0.5 }, config);
    stateStore.setZoneState(playerId, OVERWORLD_ID, zoneInfo.inside);
    stateStore.hudState.set(playerId, {
      phase: zoneInfo.inside ? "enter" : "exit",
      enterUntilTick: 0,
      lastDistance: null,
      lastSentTick: landTick,
    });
    reconcilePlayerAdventureMode(player, stateStore, config, { insideZone: zoneInfo.inside });
    stateStore.syncPlayerZone(player, OVERWORLD_ID, zoneInfo, landTick);

    stateStore.setCooldownSeconds(
      stateStore.rtpCooldownUntilTick,
      playerId,
      landTick,
      rtpCfg.cooldownSeconds ?? 300,
    );

    try {
      player.sendMessage(
        `${PREFIX_SHORT} \u00a7aTeleported to \u00a7eX: ${res.x}, Y: ${res.y}, Z: ${res.z}\u00a77. \u00a76Wilderness \u00a78| \u00a77Building Enabled`,
      );
    } catch {
      // Ignore transient message error
    }
    try {
      player.playSound("mob.endermen.portal", { volume: 0.55, pitch: 1.0 });
    } catch {
      // Ignore transient sound error
    }
    return true;
  };

  if (hasTickingAreaManager) {
    const areaId = buildRtpTickingAreaId(playerId);

    const runSingleChunkAttempt = (attempt) => {
      if (!player.isValid || !stateStore.isActiveTransferToken(playerId, token)) {
        stateStore.activeRtpTickingAreas.delete(playerId);
        safeRemoveTickingArea(areaId);
        return;
      }

      if (attempt > maxAttempts) {
        const retrySecs = rtpCfg.retryCooldownSeconds ?? 5;
        stateStore.activeRtpTickingAreas.delete(playerId);
        safeRemoveTickingArea(areaId);
        stateStore.setPendingFlags(player, { rtp: false, spawn: false });
        stateStore.setCooldownSeconds(
          stateStore.rtpCooldownUntilTick,
          playerId,
          system.currentTick,
          retrySecs,
        );
        try {
          player.sendMessage(
            `${PREFIX_SHORT} \u00a7eNo safe landing spot found after \u00a76${maxAttempts}\u00a7e attempts \u00a77(retry in \u00a7e${retrySecs}s\u00a77).`,
          );
        } catch {
          // Ignore transient message error
        }
        return;
      }

      const candidate = sampleRtpCoordinate(center, effectiveMinRadius, effectiveMaxRadius);
      const tx = candidate.x;
      const tz = candidate.z;
      const bounds = computeSingleChunkBounds(tx, tz);

      safeRemoveTickingArea(areaId);

      // Verify ticking-area capacity before allocating so we never exhaust world slots or waste cooldown
      if (typeof manager.hasCapacity === "function") {
        let hasCap = false;
        try {
          hasCap = Boolean(
            manager.hasCapacity({ dimension: overworld, from: bounds.from, to: bounds.to }),
          );
        } catch {
          hasCap = false;
        }
        if (!hasCap) {
          stateStore.activeRtpTickingAreas.delete(playerId);
          stateStore.setPendingFlags(player, { rtp: false, spawn: false });
          try {
            player.sendMessage(
              `${PREFIX_SHORT} \u00a7eServer RTP is temporarily at ticking-area capacity. Please try again shortly.`,
            );
          } catch {
            // Ignore transient message error
          }
          return;
        }
      }

      stateStore.activeRtpTickingAreas.set(playerId, areaId);

      createSingleChunkProbe(manager, areaId, overworld, bounds, timeoutTicks).then((probe) => {
        try {
          if (!player.isValid || !stateStore.isActiveTransferToken(playerId, token)) {
            return;
          }
          if (probe.ok) {
            const res = resolveSafeSurface(overworld, tx, tz);
            if (res.status === "safe" && finalizeRtpLanding(res)) {
              return;
            }
          }
          // Yield a couple ticks before probing the next single chunk so work stays spread out
          system.runTimeout(() => runSingleChunkAttempt(attempt + 1), RTP_RETRY_YIELD_TICKS);
        } finally {
          stateStore.activeRtpTickingAreas.delete(playerId);
          safeRemoveTickingArea(areaId);
        }
      });
    };

    runSingleChunkAttempt(1);
    return;
  }

  // Fallback path when `world.tickingAreaManager` is unavailable
  const runSkyHoldAttempt = (attempt) => {
    if (!player.isValid || !stateStore.isActiveTransferToken(playerId, token)) {
      return;
    }

    if (attempt > maxAttempts) {
      const retrySecs = rtpCfg.retryCooldownSeconds ?? 5;
      stateStore.setCooldownSeconds(
        stateStore.rtpCooldownUntilTick,
        playerId,
        system.currentTick,
        retrySecs,
      );
      safeReturnToOverworldSpawn(player, stateStore, config, {
        notifyMessage: `${PREFIX_SHORT} \u00a7eNo safe landing spot found after \u00a76${maxAttempts}\u00a7e attempts. Returned to spawn \u00a77(retry in \u00a7e${retrySecs}s\u00a77).`,
      });
      return;
    }

    const candidate = sampleRtpCoordinate(center, effectiveMinRadius, effectiveMaxRadius);
    const tx = candidate.x;
    const tz = candidate.z;

    try {
      player.teleport(
        { x: tx + 0.5, y: safeHoldY, z: tz + 0.5 },
        { dimension: overworld, keepVelocity: false },
      );
    } catch {
      runSkyHoldAttempt(attempt + 1);
      return;
    }

    const attemptStartTick = system.currentTick;

    const pollAttempt = () => {
      if (!player.isValid || !stateStore.isActiveTransferToken(playerId, token)) {
        return;
      }

      const res = resolveSafeSurface(overworld, tx, tz);
      if (res.status === "safe") {
        if (!finalizeRtpLanding(res)) {
          runSkyHoldAttempt(attempt + 1);
        }
        return;
      }

      if (res.status === "unsafe") {
        runSkyHoldAttempt(attempt + 1);
        return;
      }

      // Still unloaded: check timeout or re-pin at safeHoldY
      const elapsed = system.currentTick - attemptStartTick;
      if (elapsed >= timeoutTicks) {
        runSkyHoldAttempt(attempt + 1);
        return;
      }

      try {
        player.teleport(
          { x: tx + 0.5, y: safeHoldY, z: tz + 0.5 },
          { dimension: overworld, keepVelocity: false },
        );
      } catch {
        return;
      }

      system.runTimeout(pollAttempt, CHUNK_POLL_INTERVAL_TICKS);
    };

    system.runTimeout(pollAttempt, CHUNK_POLL_INTERVAL_TICKS);
  };

  runSkyHoldAttempt(1);
}
