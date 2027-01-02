import { BlockVolume, EquipmentSlot, system, world } from "@minecraft/server";
import {
  ACTIVE_LIGHTS_PROPERTY,
  ICICLE_BLOCK_ID,
  ICICLE_MELT_LIGHT_THRESHOLD,
  LIGHT_YIELD_TICKS,
  LightRegistry,
  PERSIST_INTERVAL_TICKS,
  POLL_INTERVAL_TICKS,
  PendingCleanupQueue,
  SELF_HEAL_INTERVAL_TICKS,
  attemptLightBlockCleanup,
  buildOffhandReplaceItemCommand,
  buildPersistedLightCoords,
  clampYToRange,
  computeIcicleMeltVolumeBounds,
  deserializeLightCoords,
  getDimensionFallbackYBounds,
  getItemLightLevel,
  hasProtectedMetadata,
  isReplaceableForLightBlock,
  isSpectatorMode,
  isValidEquippableItemId,
  isValidOffhandSwapAmount,
  lightBlockIdForLevel,
  makeCoordKey,
  offsetLocationByBlockFace,
  resolveIcicleSafeLightLevel,
  resolveInclusiveBlockYBounds,
  shouldRetainPendingCleanup,
} from "../core/torchLightLogic.js";

let started = false;

/**
 * Creates and wires a Torch Offhand + Dynamic Light runtime controller against injected
 * Bedrock APIs (defaults to `@minecraft/server`). Exported for deterministic Node runtime tests.
 *
 * @param {{
 *   world?: any,
 *   system?: any,
 *   EquipmentSlot?: any,
 *   BlockVolume?: any
 * }} [deps]
 */
export function createTorchOffhandController(deps = {}) {
  const worldApi = deps.world ?? world;
  const systemApi = deps.system ?? system;
  const slotEnum = deps.EquipmentSlot ?? EquipmentSlot;
  const BlockVolumeCtor = deps.BlockVolume ?? BlockVolume;

  const registry = new LightRegistry();
  const pendingCleanups = new PendingCleanupQueue();
  /** @type {Map<string, number>} */
  const lastHealCheckTick = new Map();
  /** @type {Map<string, { min: number, max: number }>} */
  const heightRangeCache = new Map();
  /** @type {Map<string, { spectator: boolean, lastCheckTick: number }>} */
  const spectatorCache = new Map();
  /** @type {Map<string, number>} */
  const lastEquipAttemptTick = new Map();
  /** @type {Map<string, number>} */
  const yieldedCoords = new Map();
  /** @type {Map<string, { coordKey: string, radius: number, hasIcicle: boolean, checkedTick: number }>} */
  const icicleGuardCache = new Map();

  let dirty = false;
  /** @type {number | null} */
  let pollRunId = null;
  /** @type {number | null} */
  let persistRunId = null;
  /** @type {number | null} */
  let retryRunId = null;

  const worldIo = {
    getDimension(dimId) {
      return worldApi.getDimension(dimId);
    },
  };

  function enqueueCleanup(coord) {
    pendingCleanups.add(coord);
    dirty = true;
  }

  function flushPersistedLights(force = false) {
    if (!force && !dirty) {
      return;
    }
    const prioritized = buildPersistedLightCoords(
      registry.getAllActiveCoords(),
      pendingCleanups.values(),
    );
    try {
      if (prioritized.length === 0) {
        worldApi.setDynamicProperty(ACTIVE_LIGHTS_PROPERTY, undefined);
      } else {
        worldApi.setDynamicProperty(ACTIVE_LIGHTS_PROPERTY, JSON.stringify(prioritized));
      }
      dirty = false;
    } catch {
      // Retain dirty flag so next flush retries cleanly
    }
  }

  /**
   * Attempts to place a light block at coord with the given level, reusing an already-fetched
   * `existingBlock` when available to avoid redundant `getDimension` + `getBlock` lookups.
   * Returns true only if the block was safely set (or already held the exact target light block).
   *
   * @param {{ dimId: string, x: number, y: number, z: number }} coord
   * @param {number} level
   * @param {any} [existingBlock]
   * @returns {boolean}
   */
  function tryPlaceLightBlock(coord, level, existingBlock = undefined) {
    try {
      const block =
        existingBlock && existingBlock.isValid
          ? existingBlock
          : worldApi.getDimension(coord.dimId).getBlock({ x: coord.x, y: coord.y, z: coord.z });
      if (!isReplaceableForLightBlock(block)) {
        return false;
      }
      const targetId = lightBlockIdForLevel(level);
      if (block.typeId !== targetId) {
        block.setType(targetId);
      }
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Attempts to clear a light block back to minecraft:air (or minecraft:water if waterlogged)
   * using strict Bedrock error classification.
   *
   * @param {{ dimId: string, x: number, y: number, z: number }} coord
   * @returns {"cleared" | "not_light" | "out_of_bounds" | "retry_unloaded"}
   */
  function tryClearLightBlock(coord) {
    return attemptLightBlockCleanup(coord, worldIo);
  }

  function applyOldOp(oldOp) {
    if (!oldOp) {
      return;
    }
    if (oldOp.action === "clear") {
      const outcome = tryClearLightBlock(oldOp.coord);
      if (shouldRetainPendingCleanup(outcome)) {
        enqueueCleanup(oldOp.coord);
      } else {
        pendingCleanups.delete(oldOp.coord);
      }
      dirty = true;
    } else if (oldOp.action === "update") {
      if (!tryPlaceLightBlock(oldOp.coord, oldOp.level)) {
        // Cell remains owned by another holder; self-heal or later release will reconcile
        dirty = true;
      }
    }
  }

  function clearPlayerLight(playerId) {
    lastHealCheckTick.delete(playerId);
    icicleGuardCache.delete(playerId);
    const op = registry.removeHolder(playerId);
    if (op) {
      applyOldOp(op);
    }
  }

  function releaseCell(coord) {
    const key = makeCoordKey(coord);
    const cell = registry.cells.get(key);
    if (!cell) {
      return;
    }
    const holderIds = Array.from(cell.holders.keys());
    let finalClearOp = null;
    for (let i = 0; i < holderIds.length; i++) {
      const holderId = holderIds[i];
      lastHealCheckTick.delete(holderId);
      icicleGuardCache.delete(holderId);
      const op = registry.removeHolder(holderId);
      if (op && op.action === "clear") {
        finalClearOp = op;
      }
    }
    if (finalClearOp) {
      applyOldOp(finalClearOp);
    }
  }

  function isCoordYielded(coordKey, tick) {
    if (yieldedCoords.size === 0) {
      return false;
    }
    const expiry = yieldedCoords.get(coordKey);
    if (expiry === undefined) {
      return false;
    }
    if (tick >= expiry) {
      yieldedCoords.delete(coordKey);
      return false;
    }
    return true;
  }

  function pruneExpiredYields(tick) {
    if (yieldedCoords.size === 0) {
      return;
    }
    for (const [key, expiry] of yieldedCoords.entries()) {
      if (tick >= expiry) {
        yieldedCoords.delete(key);
      }
    }
  }

  function drainAllHolders() {
    if (registry.holders.size === 0) {
      return;
    }
    const holderIds = Array.from(registry.holders.keys());
    for (let i = 0; i < holderIds.length; i++) {
      const holderId = holderIds[i];
      spectatorCache.delete(holderId);
      lastEquipAttemptTick.delete(holderId);
      clearPlayerLight(holderId);
    }
  }

  function retryPendingCleanups() {
    if (pendingCleanups.size === 0) {
      return;
    }
    const res = pendingCleanups.retryAll(registry, tryClearLightBlock);
    if (res.changed) {
      dirty = true;
    }
  }

  function getCachedHeightRange(dim, dimId) {
    const cached = heightRangeCache.get(dimId);
    if (cached) {
      return cached;
    }
    try {
      const range = dim.heightRange;
      if (
        range &&
        Number.isFinite(range.min) &&
        Number.isFinite(range.max) &&
        range.max > range.min
      ) {
        const entry = resolveInclusiveBlockYBounds(range, dimId);
        heightRangeCache.set(dimId, entry);
        return entry;
      }
    } catch {
      // Use dimension-appropriate fallback without caching transient errors
    }
    return getDimensionFallbackYBounds(dimId);
  }

  function hasNearbyIcicle(dim, bounds) {
    if (!bounds || typeof dim?.containsBlock !== "function" || typeof BlockVolumeCtor !== "function") {
      return false;
    }
    try {
      return dim.containsBlock(
        new BlockVolumeCtor(bounds.from, bounds.to),
        { includeTypes: [ICICLE_BLOCK_ID] },
        true,
      ) === true;
    } catch {
      return false;
    }
  }

  function checkNearbyIcicleCached(playerId, dim, coord, lightLevel, minY, maxY, tick) {
    const bounds = computeIcicleMeltVolumeBounds(coord, lightLevel, minY, maxY);
    if (!bounds) {
      return false;
    }
    const coordKey = makeCoordKey(coord);
    const cached = icicleGuardCache.get(playerId);
    if (
      cached &&
      cached.coordKey === coordKey &&
      cached.radius === bounds.radius &&
      tick - cached.checkedTick < SELF_HEAL_INTERVAL_TICKS
    ) {
      return cached.hasIcicle;
    }
    const found = hasNearbyIcicle(dim, bounds);
    icicleGuardCache.set(playerId, {
      coordKey,
      radius: bounds.radius,
      hasIcicle: found,
      checkedTick: tick,
    });
    return found;
  }

  function findReplaceableTargetCoord(player, tick) {
    const dim = player.dimension;
    const dimId = dim.id;
    const { min: minY, max: maxY } = getCachedHeightRange(dim, dimId);

    const loc = player.location;
    const head = player.getHeadLocation();
    const x = Math.floor(loc.x);
    const z = Math.floor(loc.z);
    const headY = clampYToRange(head.y, minY, maxY);
    const feetY = clampYToRange(loc.y, minY, maxY);

    const headCoord = { dimId, x, y: headY, z };
    if (!isCoordYielded(makeCoordKey(headCoord), tick)) {
      try {
        const headBlock = dim.getBlock({ x, y: headY, z });
        if (isReplaceableForLightBlock(headBlock)) {
          return { coord: headCoord, block: headBlock, dim, minY, maxY };
        }
      } catch {
        // Fall through to feet candidate
      }
    }

    if (feetY !== headY) {
      const feetCoord = { dimId, x, y: feetY, z };
      if (!isCoordYielded(makeCoordKey(feetCoord), tick)) {
        try {
          const feetBlock = dim.getBlock({ x, y: feetY, z });
          if (isReplaceableForLightBlock(feetBlock)) {
            return { coord: feetCoord, block: feetBlock, dim, minY, maxY };
          }
        } catch {
          // Neither head nor feet block is replaceable
        }
      }
    }

    return null;
  }

  function isPlayerSpectatorCached(player, tick) {
    let entry = spectatorCache.get(player.id);
    if (!entry || tick - entry.lastCheckTick >= SELF_HEAL_INTERVAL_TICKS) {
      let spectator = false;
      try {
        spectator = isSpectatorMode(player.getGameMode());
      } catch {
        spectator = false;
      }
      if (!entry) {
        entry = { spectator, lastCheckTick: tick };
        spectatorCache.set(player.id, entry);
      } else {
        entry.spectator = spectator;
        entry.lastCheckTick = tick;
      }
    }
    return entry.spectator;
  }

  function isPlayerInvisible(player) {
    try {
      return typeof player.getEffect === "function" && Boolean(player.getEffect("minecraft:invisibility"));
    } catch {
      return false;
    }
  }

  function tickPlayer(player, tick) {
    const equip = player.getComponent("minecraft:equippable");
    if (!equip) {
      if (registry.hasHolder(player.id)) {
        clearPlayerLight(player.id);
      }
      return;
    }

    // Near-zero idle fast path: check held items before reading gameMode, health, effects, or blocks
    const main = equip.getEquipment(slotEnum.Mainhand);
    const off = equip.getEquipment(slotEnum.Offhand);
    const rawLevel = Math.max(getItemLightLevel(main?.typeId), getItemLightLevel(off?.typeId));
    if (rawLevel === 0) {
      if (registry.hasHolder(player.id)) {
        clearPlayerLight(player.id);
      }
      return;
    }

    const spectator = isPlayerSpectatorCached(player, tick);
    if (spectator) {
      if (registry.hasHolder(player.id)) {
        clearPlayerLight(player.id);
      }
      return;
    }

    if (isPlayerInvisible(player)) {
      if (registry.hasHolder(player.id)) {
        clearPlayerLight(player.id);
      }
      return;
    }

    let alive = true;
    try {
      const health = player.getComponent("minecraft:health");
      if (health && health.currentValue <= 0) {
        alive = false;
      }
    } catch {
      alive = true;
    }

    if (!alive) {
      if (registry.hasHolder(player.id)) {
        clearPlayerLight(player.id);
      }
      return;
    }

    const target = findReplaceableTargetCoord(player, tick);
    if (!target) {
      // Underwater, powder snow, yielded cell, or 2-tall solid: release prior light cleanly
      if (registry.hasHolder(player.id)) {
        clearPlayerLight(player.id);
      }
      return;
    }

    const { coord: targetCoord, block: targetBlock, dim: targetDim, minY, maxY } = target;

    // Localized Bedrock 26.70 Ice Caves icicle melt guard (1 native C++ BlockVolume call; 0 calls when rawLevel < 5)
    const level =
      rawLevel >= ICICLE_MELT_LIGHT_THRESHOLD
        ? resolveIcicleSafeLightLevel(
            rawLevel,
            checkNearbyIcicleCached(player.id, targetDim, targetCoord, rawLevel, minY, maxY, tick),
          )
        : rawLevel;

    const prevHolder = registry.getHolder(player.id);
    const { oldOp, newOp } = registry.setHolderLight(player.id, targetCoord, level);

    if (!oldOp && !newOp) {
      if (pendingCleanups.size > 0 && pendingCleanups.delete(targetCoord)) {
        dirty = true;
      }
      const prevCheck = lastHealCheckTick.get(player.id) ?? 0;
      if (tick - prevCheck >= SELF_HEAL_INTERVAL_TICKS) {
        lastHealCheckTick.set(player.id, tick);
        try {
          const cellLevel = registry.getCellLevel(targetCoord) || level;
          const targetId = lightBlockIdForLevel(cellLevel);
          if (targetBlock && targetBlock.isValid && isReplaceableForLightBlock(targetBlock) && targetBlock.typeId !== targetId) {
            targetBlock.setType(targetId);
          }
        } catch {
          // Ignore transient chunk edge write errors during self-heal
        }
      }
      return;
    }

    // Place-before-clear: write new light block first to eliminate cave flicker
    if (newOp) {
      const placed = tryPlaceLightBlock(newOp.coord, newOp.level, targetBlock);
      if (!placed) {
        // Roll back registry so state never drifts from the world.
        // Only clear the failed cell on same-cell failures; on cross-cell failures,
        // apply only `oldOp` to the previous cell so we never clear a cell we never wrote to.
        const rollbackOp = registry.removeHolder(player.id);
        lastHealCheckTick.delete(player.id);
        icicleGuardCache.delete(player.id);
        const sameCell = Boolean(
          prevHolder &&
            prevHolder.dimId === targetCoord.dimId &&
            prevHolder.x === targetCoord.x &&
            prevHolder.y === targetCoord.y &&
            prevHolder.z === targetCoord.z,
        );
        if (oldOp) {
          applyOldOp(oldOp);
        } else if (sameCell && rollbackOp) {
          applyOldOp(rollbackOp);
        }
        dirty = true;
        return;
      }
      pendingCleanups.delete(newOp.coord);
      dirty = true;
    } else if (pendingCleanups.size > 0 && pendingCleanups.delete(targetCoord)) {
      dirty = true;
    }

    if (oldOp) {
      applyOldOp(oldOp);
    }

    lastHealCheckTick.set(player.id, tick);
  }

  /**
   * Double-locked sneak + hit/break block offhand auto-equip handler.
   * Verifies sneak, empty offhand, valid glowing item, non-Spectator mode, stack amount, and
   * protected metadata both synchronously on event arrival and again inside the deferred
   * `system.run` (plus matching item typeId against hotbar scrolls) before running `replaceitem`
   * and clearing Mainhand.
   *
   * @param {any} player
   */
  function scheduleOffhandEquip(player) {
    if (!player || !player.isValid) {
      return;
    }
    let sneaking = false;
    try {
      sneaking = player.isSneaking === true;
    } catch {
      return;
    }
    if (!sneaking) {
      return;
    }

    const now = systemApi.currentTick;
    if (isPlayerSpectatorCached(player, now)) {
      return;
    }
    if (lastEquipAttemptTick.get(player.id) === now) {
      return;
    }

    const preEquip = player.getComponent("minecraft:equippable");
    if (!preEquip || preEquip.getEquipment(slotEnum.Offhand) !== undefined) {
      return;
    }
    const preHand = preEquip.getEquipment(slotEnum.Mainhand);
    if (
      !preHand ||
      !isValidEquippableItemId(preHand.typeId) ||
      !isValidOffhandSwapAmount(preHand) ||
      hasProtectedMetadata(preHand)
    ) {
      return;
    }

    const expectedTypeId = preHand.typeId;
    lastEquipAttemptTick.set(player.id, now);

    systemApi.run(() => {
      if (!player.isValid) {
        return;
      }
      let stillSneaking = false;
      try {
        stillSneaking = player.isSneaking === true;
      } catch {
        return;
      }
      if (!stillSneaking) {
        return;
      }
      if (isPlayerSpectatorCached(player, systemApi.currentTick)) {
        return;
      }

      const equip = player.getComponent("minecraft:equippable");
      if (!equip || equip.getEquipment(slotEnum.Offhand) !== undefined) {
        return;
      }

      const hand = equip.getEquipment(slotEnum.Mainhand);
      if (
        !hand ||
        hand.typeId !== expectedTypeId ||
        !isValidEquippableItemId(hand.typeId) ||
        !isValidOffhandSwapAmount(hand) ||
        hasProtectedMetadata(hand)
      ) {
        return;
      }

      const cmd = buildOffhandReplaceItemCommand(hand.typeId, hand.amount);
      if (!cmd) {
        return;
      }

      let res;
      try {
        res = player.runCommand(cmd);
      } catch {
        // Leave mainhand intact if replaceitem fails
        return;
      }
      if (!res || res.successCount <= 0) {
        return;
      }
      try {
        equip.setEquipment(slotEnum.Mainhand, undefined);
      } catch {
        // Roll back the offhand placement so a failed Mainhand clear can never duplicate items
        try {
          equip.setEquipment(slotEnum.Offhand, undefined);
        } catch {
          try {
            player.runCommand("replaceitem entity @s slot.weapon.offhand 0 air 1");
          } catch {
            // Best-effort rollback exhausted
          }
        }
      }
    });
  }

  function stopLoopsIfEmpty() {
    drainAllHolders();
    yieldedCoords.clear();
    flushPersistedLights(false);
    if (pollRunId !== null) {
      systemApi.clearRun(pollRunId);
      pollRunId = null;
    }
    if (persistRunId !== null) {
      systemApi.clearRun(persistRunId);
      persistRunId = null;
    }
    if (retryRunId !== null) {
      systemApi.clearRun(retryRunId);
      retryRunId = null;
    }
  }

  function ensureLoopsRunning() {
    if (pollRunId === null) {
      pollRunId = systemApi.runInterval(() => {
        const tick = systemApi.currentTick;
        let players;
        try {
          players = worldApi.getAllPlayers();
        } catch {
          return;
        }
        if (players.length === 0) {
          stopLoopsIfEmpty();
          return;
        }
        for (let i = 0; i < players.length; i++) {
          const player = players[i];
          if (!player || !player.isValid) {
            continue;
          }
          try {
            tickPlayer(player, tick);
          } catch {
            // Isolate per-player runtime errors
          }
        }
      }, POLL_INTERVAL_TICKS);
    }

    if (persistRunId === null) {
      persistRunId = systemApi.runInterval(() => {
        flushPersistedLights(false);
      }, PERSIST_INTERVAL_TICKS);
    }

    if (retryRunId === null) {
      retryRunId = systemApi.runInterval(() => {
        pruneExpiredYields(systemApi.currentTick);
        retryPendingCleanups();
      }, SELF_HEAL_INTERVAL_TICKS);
    }
  }

  // Seed pendingCleanups from persisted ishito:active_lights on worldLoad and sweep immediately,
  // retaining any still-unloaded coordinates in pendingCleanups instead of discarding them.
  try {
    const persisted = worldApi.getDynamicProperty(ACTIVE_LIGHTS_PROPERTY);
    const leftoverCoords = deserializeLightCoords(persisted);
    if (leftoverCoords.length > 0) {
      pendingCleanups.seed(leftoverCoords);
      retryPendingCleanups();
      flushPersistedLights(true);
    } else if (persisted !== undefined) {
      flushPersistedLights(true);
    }
  } catch {
    // Ignore transient startup sweep errors
  }

  // Temp-light yield on block interaction (beforeEvents is read-only; defer release to system.run)
  if (worldApi.beforeEvents?.playerInteractWithBlock?.subscribe) {
    worldApi.beforeEvents.playerInteractWithBlock.subscribe((event) => {
      if (registry.cells.size === 0) {
        return;
      }
      try {
        const block = event.block;
        const dimId = block?.dimension?.id;
        const loc = block?.location;
        if (typeof dimId !== "string" || !loc) {
          return;
        }
        const candidates = [];
        const adj = offsetLocationByBlockFace(loc, event.blockFace);
        if (adj) {
          candidates.push({ dimId, x: adj.x, y: adj.y, z: adj.z });
        }
        candidates.push({
          dimId,
          x: Math.floor(loc.x),
          y: Math.floor(loc.y),
          z: Math.floor(loc.z),
        });

        const now = systemApi.currentTick;
        if (yieldedCoords.size >= 64) {
          pruneExpiredYields(now);
        }
        const expiry = now + LIGHT_YIELD_TICKS;
        for (let i = 0; i < candidates.length; i++) {
          const coord = candidates[i];
          if (registry.getCellLevel(coord) > 0) {
            yieldedCoords.set(makeCoordKey(coord), expiry);
            systemApi.run(() => {
              releaseCell(coord);
            });
          }
        }
      } catch {
        // Never interfere with player block interactions on transient errors
      }
    });
  }

  // Double-locked sneak + hit/break block offhand auto-equip triggers
  if (worldApi.afterEvents.entityHitBlock?.subscribe) {
    worldApi.afterEvents.entityHitBlock.subscribe((event) => {
      try {
        const p = event.damagingEntity;
        if (p && p.isValid && p.typeId === "minecraft:player") {
          scheduleOffhandEquip(p);
        }
      } catch {
        // Ignore transient entity errors
      }
    });
  }

  if (worldApi.afterEvents.playerBreakBlock?.subscribe) {
    worldApi.afterEvents.playerBreakBlock.subscribe((event) => {
      try {
        if (event.player && event.player.isValid) {
          scheduleOffhandEquip(event.player);
        }
      } catch {
        // Ignore transient player errors
      }
    });
  }

  // Immediate Invisibility dynamic-light suppression
  if (worldApi.afterEvents.effectAdd?.subscribe) {
    worldApi.afterEvents.effectAdd.subscribe((event) => {
      try {
        const entity = event.entity;
        if (
          entity &&
          entity.typeId === "minecraft:player" &&
          event.effect?.typeId === "minecraft:invisibility"
        ) {
          clearPlayerLight(entity.id);
        }
      } catch {
        // Ignore transient effectAdd errors
      }
    });
  }

  // Lifecycle cleanup hooks
  worldApi.afterEvents.playerLeave.subscribe((event) => {
    spectatorCache.delete(event.playerId);
    lastEquipAttemptTick.delete(event.playerId);
    clearPlayerLight(event.playerId);
    flushPersistedLights(false);
    systemApi.run(() => {
      let remaining = 0;
      try {
        remaining = worldApi.getAllPlayers().length;
      } catch {
        return;
      }
      if (remaining === 0) {
        stopLoopsIfEmpty();
      }
    });
  });

  worldApi.afterEvents.entityDie.subscribe((event) => {
    try {
      const entity = event.deadEntity;
      if (entity && entity.typeId === "minecraft:player") {
        clearPlayerLight(entity.id);
        flushPersistedLights(false);
      }
    } catch {
      // Ignore if deadEntity was already removed from memory
    }
  });

  worldApi.afterEvents.playerDimensionChange.subscribe((event) => {
    try {
      if (event.player) {
        clearPlayerLight(event.player.id);
      }
    } catch {
      // Ignore transient dimension-change entity errors
    }
    retryPendingCleanups();
    flushPersistedLights(false);
  });

  worldApi.afterEvents.playerSpawn.subscribe(() => {
    ensureLoopsRunning();
    retryPendingCleanups();
  });

  if (worldApi.afterEvents.playerGameModeChange?.subscribe) {
    worldApi.afterEvents.playerGameModeChange.subscribe((event) => {
      try {
        if (event.player) {
          const spectator = isSpectatorMode(event.toGameMode);
          spectatorCache.set(event.player.id, {
            spectator,
            lastCheckTick: systemApi.currentTick,
          });
          if (spectator) {
            clearPlayerLight(event.player.id);
          }
        }
      } catch {
        // Ignore transient gameMode change errors
      }
    });
  }

  // Wake immediately on worldLoad if players are already present (e.g. /reload)
  try {
    if (worldApi.getAllPlayers().length > 0) {
      ensureLoopsRunning();
    }
  } catch {
    ensureLoopsRunning();
  }

  return {
    registry,
    pendingCleanups,
    yieldedCoords,
    isRunning() {
      return pollRunId !== null;
    },
    stop: stopLoopsIfEmpty,
  };
}

/**
 * Starts the Torch Offhand + Dynamic Light runtime controller. Safe to invoke from worldLoad.
 */
export function startTorchOffhandController() {
  if (started) {
    return;
  }
  started = true;
  createTorchOffhandController();
}
