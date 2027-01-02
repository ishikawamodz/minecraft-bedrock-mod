/**
 * Periodic border enforcement, portal/spawn enforcement, safe landing resolution,
 * mount/boat clamping, and O(1) early-exit dual-layer visual border particle loops.
 */

import { Player, system, world } from "@minecraft/server";
import {
  DANGEROUS_FLOOR_BLOCKS,
  NETHER_ID,
  PREFIX_SHORT,
  THE_END_ID,
  computeBorderWallPoints,
  computeClampedPosition,
  computeEffectiveClampInset,
  evaluateBorderPosition,
  evaluateDimensionChangeArrival,
  generateBoundedBorderSpiral,
  isSafeStandingColumn,
  isValidLastSafeLocation,
  scanNetherSafeLanding,
} from "../core/borderMath.js";
import { isPlayerBorderExempt, scheduleBorderWarning } from "./enforcementHandlers.js";

const WATER_BLOCK_IDS = new Set([
  "minecraft:water",
  "minecraft:flowing_water",
]);

/**
 * Returns true if the block at `(x, y, z)` is safely passable (air, not liquid).
 *
 * @param {import("@minecraft/server").Dimension} dimension
 * @param {number} x
 * @param {number} y
 * @param {number} z
 * @returns {boolean}
 */
function isPassableAir(dimension, x, y, z) {
  try {
    const blk = dimension.getBlock({ x, y, z });
    return Boolean(blk && blk.isAir && !blk.isLiquid);
  } catch {
    return false;
  }
}

/**
 * Checks whether a small-overshoot clamped position has clear feet + head space
 * at the same `y` or a `+1` step-up.
 *
 * @param {import("@minecraft/server").Dimension} dimension
 * @param {{ x: number, y: number, z: number }} clamped
 * @returns {{ x: number, y: number, z: number } | null}
 */
function resolveSmoothClampTarget(dimension, clamped) {
  const bx = Math.floor(clamped.x);
  const by = Math.floor(clamped.y);
  const bz = Math.floor(clamped.z);

  if (isPassableAir(dimension, bx, by, bz) && isPassableAir(dimension, bx, by + 1, bz)) {
    return { x: clamped.x, y: clamped.y, z: clamped.z };
  }
  if (isPassableAir(dimension, bx, by + 1, bz) && isPassableAir(dimension, bx, by + 2, bz)) {
    return { x: clamped.x, y: by + 1, z: clamped.z };
  }
  return null;
}

/**
 * Resolves a safe surface landing spot in the Overworld or The End using
 * `dimension.getTopmostBlock` across a bounded spiral strictly inside the border,
 * with an ocean-surface guard so players never sink to the ocean floor.
 *
 * @param {import("@minecraft/server").Dimension} dimension
 * @param {{ x: number, y: number, z: number }} origin
 * @param {{ x: number, z: number }} center
 * @param {number} halfWidth
 * @param {number} searchRadius
 * @returns {{ x: number, y: number, z: number } | null}
 */
function resolveSafeSurface(dimension, origin, center, halfWidth, searchRadius) {
  const columns = generateBoundedBorderSpiral(origin, searchRadius, center, halfWidth, 1);
  let waterSurfaceFallback = null;

  for (let i = 0; i < columns.length; i++) {
    const col = columns[i];
    let topBlock = null;
    try {
      topBlock = dimension.getTopmostBlock({ x: col.x, z: col.z });
    } catch {
      topBlock = null;
    }
    if (!topBlock) {
      continue;
    }

    const typeId = topBlock.typeId;
    const topY = topBlock.y;

    if (WATER_BLOCK_IDS.has(typeId)) {
      if (!waterSurfaceFallback) {
        waterSurfaceFallback = { x: col.x + 0.5, y: topY + 1, z: col.z + 0.5 };
      }
      continue;
    }

    if (topBlock.isAir || topBlock.isLiquid || DANGEROUS_FLOOR_BLOCKS.has(typeId)) {
      continue;
    }

    if (
      isPassableAir(dimension, col.x, topY + 1, col.z) &&
      isPassableAir(dimension, col.x, topY + 2, col.z)
    ) {
      return { x: col.x + 0.5, y: topY + 1, z: col.z + 0.5 };
    }
  }

  return waterSurfaceFallback;
}

/**
 * Resolves a safe landing spot inside the enabled border for large overshoots
 * or obstructed small overshoots.
 *
 * @param {import("@minecraft/server").Dimension} dimension
 * @param {string} dimensionId
 * @param {{ x: number, y: number, z: number }} clamped
 * @param {{ x: number, z: number }} center
 * @param {number} halfWidth
 * @param {import("./borderStore.js").WorldBorderStore} store
 * @returns {{ x: number, y: number, z: number }}
 */
/**
 * Clamps a fallback rescue `y` coordinate strictly into `[minHeight + 2, maxHeight - 2]`,
 * rejecting non-finite values and Bedrock's `Y >= 32767` sentinel.
 *
 * @param {import("@minecraft/server").Dimension} dimension
 * @param {string} dimensionId
 * @param {number} rawY
 * @param {number | null} [minFloor=null]
 * @returns {number}
 */
function clampFallbackY(dimension, dimensionId, rawY, minFloor = null) {
  let minH = dimensionId === THE_END_ID || dimensionId === NETHER_ID ? 0 : -64;
  let maxH = dimensionId === THE_END_ID ? 256 : dimensionId === NETHER_ID ? 128 : 320;
  try {
    const range = dimension?.heightRange;
    if (range && typeof range.min === "number" && Number.isFinite(range.min)) {
      minH = range.min;
    }
    if (range && typeof range.max === "number" && Number.isFinite(range.max)) {
      maxH = range.max;
    }
  } catch {
    // Use dimension-appropriate defaults
  }
  const low = minH + 2;
  const high = maxH - 2;
  const defaultY = dimensionId === THE_END_ID ? 64 : 100;
  const baseY =
    typeof rawY === "number" && Number.isFinite(rawY) && rawY < 32767
      ? Math.floor(rawY)
      : defaultY;
  const floored = minFloor !== null ? Math.max(minFloor, baseY) : baseY;
  return Math.min(high, Math.max(low, floored));
}

/**
 * Verifies that the block directly underneath `location` is loaded, solid (non-air,
 * non-liquid), and not in `DANGEROUS_FLOOR_BLOCKS` before recording `lastSafeLocations`.
 *
 * @param {import("@minecraft/server").Dimension} dimension
 * @param {{ x: number, y: number, z: number }} location
 * @returns {boolean}
 */
function hasSolidSafeFloor(dimension, location) {
  try {
    const below = dimension.getBlock({
      x: Math.floor(location.x),
      y: Math.floor(location.y) - 1,
      z: Math.floor(location.z),
    });
    if (!below || below.isAir || below.isLiquid) {
      return false;
    }
    if (typeof below.typeId === "string" && DANGEROUS_FLOOR_BLOCKS.has(below.typeId)) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function resolveRescueLanding(
  dimension,
  dimensionId,
  clamped,
  center,
  halfWidth,
  store,
  playerId = "",
) {
  const lastSafe = playerId ? store.getLastSafeLocation(playerId) : null;
  const hasValidLastSafe = isValidLastSafeLocation(lastSafe, dimensionId, store.config);

  if (dimensionId === NETHER_ID) {
    const nr = store.config.netherRescue;
    const scan = scanNetherSafeLanding({
      origin: clamped,
      center,
      halfWidth,
      searchRadius: nr.searchRadius,
      minY: nr.minY,
      maxY: nr.maxY,
      priorityYRadius: nr.priorityYRadius,
      maxBlockReads: nr.maxBlockReads,
      isChunkLoaded: (x, y, z) => Boolean(dimension.getBlock({ x, y, z })),
      readBlock: (x, y, z) => dimension.getBlock({ x, y, z }),
      isSafeFloor: isSafeStandingColumn,
    });
    if (scan.spot) {
      return scan.spot;
    }
    if (hasValidLastSafe) {
      return { x: lastSafe.x, y: lastSafe.y, z: lastSafe.z };
    }
    const rawNetherY =
      typeof clamped.y === "number" && Number.isFinite(clamped.y) && clamped.y < 32767
        ? Math.floor(clamped.y)
        : 64;
    const safeY = Math.min(nr.maxY - 2, Math.max(nr.minY + 2, rawNetherY));
    return { x: clamped.x, y: safeY, z: clamped.z };
  }

  const surface = resolveSafeSurface(
    dimension,
    clamped,
    center,
    halfWidth,
    store.config.enforcement.surfaceSpiralRadius,
  );
  if (surface) {
    return surface;
  }

  if (hasValidLastSafe) {
    return { x: lastSafe.x, y: lastSafe.y, z: lastSafe.z };
  }

  // End Gateway / End Void guard: never drop a clamped player into the End Void
  if (dimensionId === THE_END_ID) {
    const centerSurface = resolveSafeSurface(
      dimension,
      { x: center.x, y: 64, z: center.z },
      center,
      halfWidth,
      store.config.enforcement.surfaceSpiralRadius,
    );
    if (centerSurface) {
      return centerSurface;
    }
    return {
      x: center.x + 0.5,
      y: clampFallbackY(dimension, THE_END_ID, clamped.y, 64),
      z: center.z + 0.5,
    };
  }

  return {
    x: clamped.x,
    y: clampFallbackY(dimension, dimensionId, clamped.y),
    z: clamped.z,
  };
}

/**
 * Safely ejects a player from a mount via `minecraft:rideable` when a mount teleport
 * fails or leaves the rider outside the border.
 *
 * @param {import("@minecraft/server").Entity} mount
 * @param {import("@minecraft/server").Player} player
 */
function safeEjectRider(mount, player) {
  try {
    const rideable = mount.getComponent("minecraft:rideable");
    if (rideable && typeof rideable.ejectRider === "function") {
      rideable.ejectRider(player);
    } else if (rideable && typeof rideable.ejectRiders === "function") {
      rideable.ejectRiders();
    }
  } catch {
    // Ignore transient rideable ejection errors
  }
}

/**
 * Evaluates a single player against their dimension's border, updates O(1)
 * `nearBorderPlayerIds` membership, records safe in-border positions, and clamps
 * non-exempt players (and their ridden mount/boat via `EntityRidingComponent`)
 * back inside if outside an enabled border.
 *
 * @param {import("@minecraft/server").Player} player
 * @param {import("./borderStore.js").WorldBorderStore} store
 * @param {{
 *   overrideDimension?: import("@minecraft/server").Dimension,
 *   overrideLocation?: { x: number, y: number, z: number },
 *   isPortalArrival?: boolean,
 * }} [options]
 */
export function enforcePlayerBorder(player, store, options = {}) {
  if (!player || !player.isValid) {
    return;
  }

  let dimension = options.overrideDimension ?? null;
  let dimId = "";
  let location = options.overrideLocation ?? null;
  try {
    if (!dimension) {
      dimension = player.dimension;
    }
    dimId = dimension.id;
    if (!location) {
      location = player.location;
    }
  } catch {
    return;
  }

  const evalRes = evaluateBorderPosition({
    dimensionId: dimId,
    location,
    config: store.config,
  });

  const viewDist = store.config.visualBorder.viewDistance;
  const isNear = evalRes.enabled && evalRes.distanceToEdge <= viewDist;
  store.setNearBorder(player.id, isNear);

  let mount = null;
  try {
    const riding = player.getComponent("minecraft:riding");
    const candidate = riding?.entityRidingOn;
    if (candidate && candidate.isValid) {
      mount = candidate;
    }
  } catch {
    mount = null;
  }
  const isMounted = mount !== null;
  const wasRiding = store.wasRidingPlayers.has(player.id);
  if (isMounted) {
    store.wasRidingPlayers.add(player.id);
  } else {
    store.wasRidingPlayers.delete(player.id);
  }

  if (!evalRes.enabled || evalRes.inside) {
    if (
      evalRes.enabled &&
      evalRes.inside &&
      evalRes.distanceToEdge >= (store.config.limits.clampInset ?? 0.75) &&
      !isPlayerBorderExempt(player)
    ) {
      let onGround = false;
      try {
        onGround = player.isOnGround === true;
      } catch {
        onGround = false;
      }
      if (
        onGround &&
        (dimId !== THE_END_ID || location.y > 0) &&
        hasSolidSafeFloor(dimension, location)
      ) {
        store.recordSafeLocation(player.id, dimId, location);
      }
    }
    return;
  }

  if (isPlayerBorderExempt(player)) {
    return;
  }

  const limits = store.config.limits;
  const effectiveInset = computeEffectiveClampInset(
    limits.clampInset,
    isMounted,
    limits.mountClampInset,
  );
  const clamped = computeClampedPosition({
    location,
    center: evalRes.center,
    halfWidth: evalRes.halfWidth,
    clampInset: effectiveInset,
  });

  let targetLoc = null;
  let needsFallGrace = false;

  if (!options.isPortalArrival && evalRes.overshoot <= limits.largeOvershootThreshold) {
    targetLoc = resolveSmoothClampTarget(dimension, clamped);
  }

  if (!targetLoc) {
    targetLoc = resolveRescueLanding(
      dimension,
      dimId,
      clamped,
      evalRes.center,
      evalRes.halfWidth,
      store,
      player.id,
    );
    needsFallGrace = true;
  }

  if (needsFallGrace || options.isPortalArrival || (wasRiding && !isMounted)) {
    store.grantFallGrace(player.id, system.currentTick, limits.fallGraceTicks);
  }

  let teleportedViaMount = false;
  if (isMounted && mount) {
    try {
      if (typeof mount.clearVelocity === "function") {
        mount.clearVelocity();
      }
    } catch {
      // Ignore velocity clear errors on non-physics mounts
    }
    try {
      mount.teleport(targetLoc, { dimension, keepVelocity: false });
      teleportedViaMount = true;
    } catch {
      teleportedViaMount = false;
    }

    if (teleportedViaMount) {
      const capturedMount = mount;
      const capturedTarget = { x: targetLoc.x, y: targetLoc.y, z: targetLoc.z };
      const capturedDim = dimension;
      const capturedDimId = dimId;
      system.run(() => {
        if (!player || !player.isValid) {
          return;
        }
        let postLoc = null;
        let postDimId = capturedDimId;
        try {
          postLoc = player.location;
          postDimId = player.dimension?.id ?? capturedDimId;
        } catch {
          return;
        }
        const postEval = evaluateBorderPosition({
          dimensionId: postDimId,
          location: postLoc,
          config: store.config,
        });
        if (postEval.enabled && postEval.outside) {
          if (capturedMount && capturedMount.isValid) {
            safeEjectRider(capturedMount, player);
          }
          store.grantFallGrace(player.id, system.currentTick, limits.fallGraceTicks);
          try {
            if (typeof player.clearVelocity === "function") {
              player.clearVelocity();
            }
          } catch {
            // Ignore velocity clear errors
          }
          try {
            player.teleport(capturedTarget, { dimension: capturedDim, keepVelocity: false });
          } catch {
            // Ignore transient teleport failures
          }
        }
      });
    } else {
      safeEjectRider(mount, player);
    }
  }

  if (!teleportedViaMount) {
    try {
      if (typeof player.clearVelocity === "function") {
        player.clearVelocity();
      }
    } catch {
      // Ignore velocity clear errors
    }
    try {
      player.teleport(targetLoc, { dimension, keepVelocity: false });
    } catch {
      // Ignore transient teleport failures
    }
  }

  scheduleBorderWarning(
    player,
    store,
    `${PREFIX_SHORT} \u00a7eYou have reached the world border.`,
  );
}

/**
 * Emits one layer of the visual border wall particles to players currently in
 * `nearBorderPlayerIds`. Immediately early-exits in O(1) when nobody is near a border.
 *
 * @param {import("./borderStore.js").WorldBorderStore} store
 * @param {{
 *   particleId: string,
 *   maxParticles: number,
 *   spacing: number,
 *   halfSpan: number,
 *   rowOffsets: number[]
 * }} layer
 */
function pulseVisualBorderLayer(store, layer) {
  if (!store.config.visualBorder.enabled || store.nearBorderPlayerIds.size === 0) {
    return;
  }

  let players;
  try {
    players = world.getAllPlayers();
  } catch {
    return;
  }
  for (let i = 0; i < players.length; i++) {
    const player = players[i];
    if (!player || !player.isValid || !store.nearBorderPlayerIds.has(player.id)) {
      continue;
    }

    let dimId = "";
    let location = null;
    let minY = -64;
    let maxY = 320;
    try {
      const dim = player.dimension;
      dimId = dim.id;
      location = player.location;
      const range = dim.heightRange;
      if (range && typeof range.min === "number" && typeof range.max === "number") {
        minY = range.min;
        maxY = range.max;
      }
    } catch {
      continue;
    }

    const evalRes = evaluateBorderPosition({
      dimensionId: dimId,
      location,
      config: store.config,
    });
    if (!evalRes.enabled || evalRes.distanceToEdge > store.config.visualBorder.viewDistance) {
      store.setNearBorder(player.id, false);
      continue;
    }

    const points = computeBorderWallPoints({
      location,
      center: evalRes.center,
      halfWidth: evalRes.halfWidth,
      viewDistance: store.config.visualBorder.viewDistance,
      maxParticles: layer.maxParticles,
      spacing: layer.spacing,
      halfSpan: layer.halfSpan,
      rowOffsets: layer.rowOffsets,
      minY,
      maxY,
    });

    for (let pi = 0; pi < points.length; pi++) {
      try {
        player.spawnParticle(layer.particleId, points[pi]);
      } catch {
        // Ignore unloaded/client particle failures
      }
    }
  }
}

/**
 * Starts the demand-driven 5-tick enforcement loop, spawn/portal enforcement hooks,
 * and dual-layer visual border particle pulse loops. All periodic intervals sleep
 * cleanly when 0 players are online and wake idempotently on `playerSpawn` (or
 * immediately on `worldLoad` when players are already online after `/reload`).
 *
 * @param {import("./borderStore.js").WorldBorderStore} store
 */
export function startBorderLoops(store) {
  const enfInterval = store.config.enforcement.loopIntervalTicks;
  const vb = store.config.visualBorder;
  const primaryLayer = {
    particleId: vb.particleId,
    maxParticles: vb.primaryMaxParticles,
    spacing: vb.primarySpacing,
    halfSpan: vb.primaryHalfSpan,
    rowOffsets: vb.primaryRowOffsets,
  };
  const fallbackLayer = vb.dualFallbackEnabled
    ? {
        particleId: vb.fallbackParticleId,
        maxParticles: vb.fallbackMaxParticles,
        spacing: vb.fallbackSpacing,
        halfSpan: vb.fallbackHalfSpan,
        rowOffsets: vb.fallbackRowOffsets,
      }
    : null;

  /** @type {number | null} */
  let enfIntervalId = null;
  /** @type {number | null} */
  let primaryIntervalId = null;
  /** @type {number | null} */
  let fallbackIntervalId = null;

  function clearHandle(handle) {
    if (handle !== null) {
      try {
        system.clearRun(handle);
      } catch {
        // Ignore already-cleared handles
      }
    }
    return null;
  }

  function stopLoopsIfEmpty() {
    store.nearBorderPlayerIds.clear();
    enfIntervalId = clearHandle(enfIntervalId);
    primaryIntervalId = clearHandle(primaryIntervalId);
    fallbackIntervalId = clearHandle(fallbackIntervalId);
  }

  function ensureLoopsRunning() {
    if (enfIntervalId === null) {
      enfIntervalId = system.runInterval(() => {
        let players;
        try {
          players = world.getAllPlayers();
        } catch {
          return;
        }
        if (players.length === 0) {
          stopLoopsIfEmpty();
          return;
        }
        for (let i = 0; i < players.length; i++) {
          enforcePlayerBorder(players[i], store);
        }
      }, enfInterval);
    }

    if (primaryIntervalId === null) {
      primaryIntervalId = system.runInterval(() => {
        pulseVisualBorderLayer(store, primaryLayer);
      }, vb.intervalTicks);
    }

    if (fallbackLayer && fallbackIntervalId === null) {
      fallbackIntervalId = system.runInterval(() => {
        pulseVisualBorderLayer(store, fallbackLayer);
      }, vb.fallbackIntervalTicks);
    }
  }

  world.afterEvents.playerSpawn.subscribe((event) => {
    ensureLoopsRunning();
    const player = event.player;
    if (player && player.isValid) {
      enforcePlayerBorder(player, store);
    }
  });

  world.afterEvents.playerDimensionChange.subscribe((event) => {
    ensureLoopsRunning();
    const player = event.player;
    if (!player || !player.isValid) {
      return;
    }

    let toDimension = event.toDimension ?? null;
    let toDimensionId = "";
    try {
      if (!toDimension) {
        toDimension = player.dimension;
      }
      toDimensionId = toDimension?.id ?? "";
    } catch {
      toDimension = null;
      toDimensionId = "";
    }

    const arrival = evaluateDimensionChangeArrival({
      fromDimensionId: event.fromDimension?.id,
      fromLocation: event.fromLocation,
      toDimensionId,
      toLocation: event.toLocation,
      config: store.config,
    });

    enforcePlayerBorder(player, store, {
      overrideDimension: toDimension ?? undefined,
      overrideLocation: arrival.arrivalLocation ?? undefined,
      isPortalArrival: true,
    });

    if (arrival.needsClamp || arrival.isNetherCrossing) {
      const verifyDelay = Math.max(1, store.config.limits.portalVerifyDelayTicks ?? 4);
      const runVerify = () => {
        if (player && player.isValid) {
          enforcePlayerBorder(player, store, { isPortalArrival: true });
        }
      };
      if (typeof system.runTimeout === "function") {
        system.runTimeout(runVerify, verifyDelay);
      } else {
        system.run(runVerify);
      }
    }
  });

  if (world.afterEvents.itemCompleteUse?.subscribe) {
    world.afterEvents.itemCompleteUse.subscribe((event) => {
      try {
        if (event.itemStack?.typeId !== "minecraft:chorus_fruit") {
          return;
        }
        const player = event.source;
        if (!(player instanceof Player) || !player.isValid) {
          return;
        }
        enforcePlayerBorder(player, store);
        system.run(() => {
          try {
            if (player.isValid) {
              enforcePlayerBorder(player, store);
            }
          } catch {
            // Ignore transient post-chorus enforcement errors
          }
        });
      } catch {
        // Ignore invalidated event state
      }
    });
  }

  const handleEnderPearlImpact = (event) => {
    try {
      const projectileTypeId = event.projectile?.typeId;
      if (projectileTypeId !== "minecraft:ender_pearl") {
        return;
      }
      const player = event.source;
      if (!(player instanceof Player) || !player.isValid) {
        return;
      }
      enforcePlayerBorder(player, store);
      system.run(() => {
        try {
          if (player.isValid) {
            enforcePlayerBorder(player, store);
          }
        } catch {
          // Ignore transient post-pearl enforcement errors
        }
      });
    } catch {
      // Ignore invalidated/despawned Ender Pearl entity errors
    }
  };

  if (world.afterEvents.projectileHitBlock?.subscribe) {
    world.afterEvents.projectileHitBlock.subscribe(handleEnderPearlImpact);
  }
  if (world.afterEvents.projectileHitEntity?.subscribe) {
    world.afterEvents.projectileHitEntity.subscribe(handleEnderPearlImpact);
  }

  world.afterEvents.playerLeave.subscribe((event) => {
    store.nearBorderPlayerIds.delete(event.playerId);
    system.run(() => {
      let remaining = 0;
      try {
        remaining = world.getAllPlayers().length;
      } catch {
        return;
      }
      if (remaining === 0) {
        stopLoopsIfEmpty();
      }
    });
  });

  // Wake immediately on worldLoad if players are already present (e.g. /reload)
  try {
    if (world.getAllPlayers().length > 0) {
      ensureLoopsRunning();
    }
  } catch {
    ensureLoopsRunning();
  }
}
