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
  OVERWORLD_ID,
  computeEffectiveRtpBounds,
  generateBoundedZoneSpiral,
  generateExpandingYWindow,
  generateSpiralOffsets,
  isTrustedSpawnY,
  resolveDimensionCenter,
  sampleRtpCoordinate,
} from "../core/zoneMath.js";
import {
  evaluateWorldPosition,
  getWorldDefaultSpawnSafe,
  reconcilePlayerAdventureMode,
} from "./stateStore.js";

const CHUNK_POLL_INTERVAL_TICKS = 4;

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
 * `getTopmostBlock` (avoiding the `y = 128` bedrock roof).
 *
 * @param {import("@minecraft/server").Dimension} dimension
 * @param {{ x: number, y: number, z: number }} origin
 * @param {{ x: number, z: number }} zoneCenter
 * @param {number} zoneRadius
 * @param {{ searchRadius: number, minY: number, maxY: number }} opts
 * @returns {{ x: number, y: number, z: number } | null}
 */
function findLocalNetherRescueSpot(dimension, origin, zoneCenter, zoneRadius, opts) {
  const bx = Math.floor(origin.x);
  const by = Math.floor(origin.y);
  const bz = Math.floor(origin.z);
  const columns = generateBoundedZoneSpiral(
    { x: bx, z: bz },
    opts.searchRadius,
    zoneCenter,
    zoneRadius,
  );
  const yOrder = generateExpandingYWindow(by - 1, opts.minY, opts.maxY);
  const chunkLoadedCache = new Map();
  let sameSpotFallback = null;

  for (let i = 0; i < columns.length; i++) {
    const col = columns[i];
    const chunkKey = `${col.x >> 4},${col.z >> 4}`;
    let loaded = chunkLoadedCache.get(chunkKey);
    if (loaded === undefined) {
      try {
        loaded = dimension.isChunkLoaded({ x: col.x, y: opts.minY, z: col.z });
      } catch {
        loaded = false;
      }
      chunkLoadedCache.set(chunkKey, loaded);
    }
    if (!loaded) {
      continue;
    }

    for (let yi = 0; yi < yOrder.length; yi++) {
      const floorY = yOrder[yi];
      let floor;
      let above1;
      let above2;
      try {
        floor = dimension.getBlock({ x: col.x, y: floorY, z: col.z });
        above1 = dimension.getBlock({ x: col.x, y: floorY + 1, z: col.z });
        above2 = dimension.getBlock({ x: col.x, y: floorY + 2, z: col.z });
      } catch {
        continue;
      }
      if (!floor) {
        continue;
      }

      const safe = isSafeNetherFloorColumn({
        floorTypeId: floor.typeId,
        floorIsAir: Boolean(floor.isAir),
        floorIsLiquid: Boolean(floor.isLiquid),
        floorY,
        minFloorY: opts.minY,
        maxFloorY: opts.maxY,
        above1Exists: Boolean(above1),
        above1IsAir: Boolean(above1?.isAir),
        above1IsLiquid: Boolean(above1?.isLiquid),
        above2Exists: Boolean(above2),
        above2IsAir: Boolean(above2?.isAir),
        above2IsLiquid: Boolean(above2?.isLiquid),
      });
      if (!safe) {
        continue;
      }

      const standingY = floorY + 1;
      if (col.x !== bx || standingY !== by || col.z !== bz) {
        return { x: col.x, y: standingY, z: col.z };
      }
      if (!sameSpotFallback) {
        sameSpotFallback = { x: col.x, y: standingY, z: col.z };
      }
    }
  }

  return sameSpotFallback;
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
        searchRadius: unstuckCfg.netherSearchRadius ?? 12,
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
 * if loaded.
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
    return {
      loaded: true,
      x: cx,
      y: Math.min(centerRes.topY + 1, maxHeight - 1),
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
    stateStore.setPendingFlags(player, { rtp: false, spawn: false });
    stateStore.setFallGrace(playerId, system.currentTick, fallGraceTicks);

    const zoneInfo = evaluateWorldPosition(OVERWORLD_ID, { x: tx + 0.5, z: tz + 0.5 }, config);
    stateStore.setZoneState(playerId, OVERWORLD_ID, zoneInfo.inside);
    reconcilePlayerAdventureMode(player, stateStore, config, { insideZone: zoneInfo.inside });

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
      const fallbackY =
        defaultSpawn && isTrustedSpawnY(defaultSpawn.y)
          ? Math.min(Math.floor(defaultSpawn.y) + 1, safeHoldY)
          : Math.min(100, safeHoldY);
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
 * Executes chunk-safe two-stage `/sp:rtp` around Overworld spawn with zero `/tickingarea`.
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

  const runAttempt = (attempt) => {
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
      runAttempt(attempt + 1);
      return;
    }

    const attemptStartTick = system.currentTick;

    const pollAttempt = () => {
      if (!player.isValid || !stateStore.isActiveTransferToken(playerId, token)) {
        return;
      }

      const res = resolveSafeSurface(overworld, tx, tz);
      if (res.status === "safe") {
        try {
          player.teleport(
            { x: res.x + 0.5, y: res.y, z: res.z + 0.5 },
            { dimension: overworld, keepVelocity: false },
          );
        } catch {
          runAttempt(attempt + 1);
          return;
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
        return;
      }

      if (res.status === "unsafe") {
        runAttempt(attempt + 1);
        return;
      }

      // Still unloaded: check timeout or re-pin at safeHoldY
      const elapsed = system.currentTick - attemptStartTick;
      if (elapsed >= timeoutTicks) {
        runAttempt(attempt + 1);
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

  runAttempt(1);
}
