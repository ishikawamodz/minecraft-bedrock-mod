import { EquipmentSlot, system, world } from "@minecraft/server";
import {
  ACTIVE_LIGHTS_PROPERTY,
  LightRegistry,
  PERSIST_INTERVAL_TICKS,
  POLL_INTERVAL_TICKS,
  PendingCleanupQueue,
  SELF_HEAL_INTERVAL_TICKS,
  attemptLightBlockCleanup,
  buildPersistedLightCoords,
  clampYToRange,
  deserializeLightCoords,
  getItemLightLevel,
  isLightBlockTypeId,
  isSpectatorMode,
  lightBlockIdForLevel,
  resolveHeldLightLevel,
  shouldRetainPendingCleanup,
} from "../core/torchLightLogic.js";

const FALLBACK_MIN_Y = -64;
const FALLBACK_MAX_Y = 319;

let started = false;

/**
 * Checks whether a world block is safe to receive a dynamic light block (strictly air or light block).
 *
 * @param {any} block
 * @returns {boolean}
 */
function isReplaceableForLight(block) {
  return Boolean(block && block.isValid && (block.isAir || isLightBlockTypeId(block.typeId)));
}

/**
 * Starts the pure Mainhand & Offhand Dynamic Light runtime controller. Safe to invoke from worldLoad.
 */
export function startTorchOffhandController() {
  if (started) {
    return;
  }
  started = true;

  const registry = new LightRegistry();
  const pendingCleanups = new PendingCleanupQueue();
  /** @type {Map<string, number>} */
  const lastHealCheckTick = new Map();
  /** @type {Map<string, { min: number, max: number }>} */
  const heightRangeCache = new Map();
  /** @type {Map<string, { spectator: boolean, lastCheckTick: number }>} */
  const spectatorCache = new Map();

  let dirty = false;

  const worldIo = {
    getDimension(dimId) {
      return world.getDimension(dimId);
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
        world.setDynamicProperty(ACTIVE_LIGHTS_PROPERTY, undefined);
      } else {
        world.setDynamicProperty(ACTIVE_LIGHTS_PROPERTY, JSON.stringify(prioritized));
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
          : world.getDimension(coord.dimId).getBlock({ x: coord.x, y: coord.y, z: coord.z });
      if (!isReplaceableForLight(block)) {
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
   * Attempts to clear a light block back to minecraft:air using strict Bedrock 2.0.0 error classification.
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
    const op = registry.removeHolder(playerId);
    if (op) {
      applyOldOp(op);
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
    let min = FALLBACK_MIN_Y;
    let max = FALLBACK_MAX_Y;
    try {
      const range = dim.heightRange;
      if (range && Number.isFinite(range.min) && Number.isFinite(range.max)) {
        min = range.min;
        max = range.max;
        const entry = { min, max };
        heightRangeCache.set(dimId, entry);
        return entry;
      }
    } catch {
      // Use fallback height range without caching transient errors
    }
    return { min, max };
  }

  function findReplaceableTargetCoord(player) {
    const dim = player.dimension;
    const dimId = dim.id;
    const { min: minY, max: maxY } = getCachedHeightRange(dim, dimId);

    const loc = player.location;
    const head = player.getHeadLocation();
    const x = Math.floor(loc.x);
    const z = Math.floor(loc.z);
    const headY = clampYToRange(head.y, minY, maxY);
    const feetY = clampYToRange(loc.y, minY, maxY);

    try {
      const headBlock = dim.getBlock({ x, y: headY, z });
      if (isReplaceableForLight(headBlock)) {
        return { dimId, x, y: headY, z, block: headBlock };
      }
    } catch {
      // Fall through to feet candidate
    }

    if (feetY !== headY) {
      try {
        const feetBlock = dim.getBlock({ x, y: feetY, z });
        if (isReplaceableForLight(feetBlock)) {
          return { dimId, x, y: feetY, z, block: feetBlock };
        }
      } catch {
        // Neither head nor feet block is replaceable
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

  function tickPlayer(player, tick) {
    const equip = player.getComponent("minecraft:equippable");
    if (!equip) {
      if (registry.hasHolder(player.id)) {
        clearPlayerLight(player.id);
      }
      return;
    }

    // Near-zero idle fast path: check held items before reading gameMode, health, or blocks
    const main = equip.getEquipment(EquipmentSlot.Mainhand);
    const off = equip.getEquipment(EquipmentSlot.Offhand);
    const rawLevel = Math.max(getItemLightLevel(main?.typeId), getItemLightLevel(off?.typeId));
    if (rawLevel === 0) {
      if (registry.hasHolder(player.id)) {
        clearPlayerLight(player.id);
      }
      return;
    }

    const spectator = isPlayerSpectatorCached(player, tick);

    let alive = true;
    try {
      const health = player.getComponent("minecraft:health");
      if (health && health.currentValue <= 0) {
        alive = false;
      }
    } catch {
      alive = true;
    }

    const level = resolveHeldLightLevel({
      mainhandTypeId: main?.typeId,
      offhandTypeId: off?.typeId,
      isSpectator: spectator,
      isAlive: alive,
    });

    if (level <= 0) {
      if (registry.hasHolder(player.id)) {
        clearPlayerLight(player.id);
      }
      return;
    }

    const target = findReplaceableTargetCoord(player);
    if (!target) {
      // Underwater or inside 2-tall non-air blocks: release any prior light so none sticks behind
      if (registry.hasHolder(player.id)) {
        clearPlayerLight(player.id);
      }
      return;
    }

    const { block: targetBlock, ...targetCoord } = target;
    const hadPrevHolder = registry.hasHolder(player.id);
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
          if (targetBlock && targetBlock.isValid && targetBlock.typeId !== targetId) {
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
        // Roll back registry so state never drifts from the world, and clean up previous light
        const rollbackOp = registry.removeHolder(player.id);
        if (oldOp) {
          applyOldOp(oldOp);
        } else if (hadPrevHolder && rollbackOp) {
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

  // Seed pendingCleanups from persisted ishito:active_lights on worldLoad and sweep immediately,
  // retaining any still-unloaded coordinates in pendingCleanups instead of discarding them.
  try {
    const persisted = world.getDynamicProperty(ACTIVE_LIGHTS_PROPERTY);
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

  // Main 2-tick polling loop
  system.runInterval(() => {
    const tick = system.currentTick;
    let players;
    try {
      players = world.getAllPlayers();
    } catch {
      return;
    }
    for (const player of players) {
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

  // 20-tick dirty persistence flush
  system.runInterval(() => {
    flushPersistedLights(false);
  }, PERSIST_INTERVAL_TICKS);

  // 40-tick unloaded-chunk cleanup retry (strictly no-op when pendingCleanups.size === 0)
  system.runInterval(() => {
    retryPendingCleanups();
  }, SELF_HEAL_INTERVAL_TICKS);

  // Lifecycle cleanup hooks
  world.afterEvents.playerLeave.subscribe((event) => {
    spectatorCache.delete(event.playerId);
    clearPlayerLight(event.playerId);
    flushPersistedLights(false);
  });

  world.afterEvents.entityDie.subscribe((event) => {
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

  world.afterEvents.playerDimensionChange.subscribe((event) => {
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

  world.afterEvents.playerSpawn.subscribe(() => {
    retryPendingCleanups();
  });

  if (world.afterEvents.playerGameModeChange) {
    world.afterEvents.playerGameModeChange.subscribe((event) => {
      try {
        if (event.player) {
          const spectator = isSpectatorMode(event.toGameMode);
          spectatorCache.set(event.player.id, { spectator, lastCheckTick: system.currentTick });
          if (spectator) {
            clearPlayerLight(event.player.id);
          }
        }
      } catch {
        // Ignore transient gameMode change errors
      }
    });
  }
}
