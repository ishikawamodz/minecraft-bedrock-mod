/**
 * Periodic border enforcement, portal/spawn enforcement, safe landing resolution,
 * mount/boat clamping, and O(1) early-exit dual-layer visual border particle loops.
 */

import { system, world } from "@minecraft/server";
import {
  DANGEROUS_FLOOR_BLOCKS,
  NETHER_ID,
  PREFIX_SHORT,
  computeBorderWallPoints,
  computeClampedPosition,
  evaluateBorderPosition,
  generateBoundedBorderSpiral,
  isSafeStandingColumn,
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
function resolveRescueLanding(dimension, dimensionId, clamped, center, halfWidth, store) {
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
    const safeY = Math.min(nr.maxY - 2, Math.max(nr.minY + 2, Math.floor(clamped.y)));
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

  return { x: clamped.x, y: clamped.y, z: clamped.z };
}

/**
 * Evaluates a single player against their dimension's border, updates O(1)
 * `nearBorderPlayerIds` membership, and clamps non-exempt players (and their
 * ridden mount/boat) back inside if outside an enabled border.
 *
 * @param {import("@minecraft/server").Player} player
 * @param {import("./borderStore.js").WorldBorderStore} store
 */
export function enforcePlayerBorder(player, store) {
  if (!player || !player.isValid) {
    return;
  }

  let dimension = null;
  let dimId = "";
  let location = null;
  try {
    dimension = player.dimension;
    dimId = dimension.id;
    location = player.location;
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

  if (!evalRes.enabled || evalRes.inside) {
    return;
  }

  if (isPlayerBorderExempt(player)) {
    return;
  }

  const limits = store.config.limits;
  const clamped = computeClampedPosition({
    location,
    center: evalRes.center,
    halfWidth: evalRes.halfWidth,
    clampInset: limits.clampInset,
  });

  let targetLoc = null;
  let needsFallGrace = false;

  if (evalRes.overshoot <= limits.largeOvershootThreshold) {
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
    );
    needsFallGrace = true;
  }

  if (needsFallGrace) {
    store.grantFallGrace(player.id, system.currentTick, limits.fallGraceTicks);
  }

  let teleportedViaMount = false;
  try {
    const riding = player.getComponent("minecraft:riding");
    const mount = riding?.entityRidingOn;
    if (mount && mount.isValid) {
      try {
        mount.teleport(targetLoc, { dimension, keepVelocity: false });
        teleportedViaMount = true;
      } catch {
        teleportedViaMount = false;
      }
    }
  } catch {
    teleportedViaMount = false;
  }

  if (!teleportedViaMount) {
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
    const player = event.player;
    if (player && player.isValid) {
      enforcePlayerBorder(player, store);
    }
  });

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
