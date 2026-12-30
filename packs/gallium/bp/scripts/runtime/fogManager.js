// @ts-check
import {
  DIMENSION_FOG_MAP,
  FOG_USER_ID,
  LEGACY_FOG_USER_ID,
} from "../core/config.js";

export { DIMENSION_FOG_MAP, FOG_USER_ID, LEGACY_FOG_USER_ID };

/**
 * Resolves the custom-namespaced RP fog identifier for a Bedrock dimension ID.
 * Returns null for unknown/custom dimensions so any previous fog entry is
 * cleared without pushing a mismatched fog.
 *
 * @param {string | undefined | null} dimensionId
 * @returns {string | null}
 */
export function resolveFogForDimension(dimensionId) {
  if (typeof dimensionId !== "string") return null;
  return Object.prototype.hasOwnProperty.call(DIMENSION_FOG_MAP, dimensionId)
    ? DIMENSION_FOG_MAP[dimensionId]
    : null;
}

/**
 * Safely deduplicates and applies the clearer fog stack entry for a player.
 * Always removes both `ishiga_clear_fog` and legacy `ishirv_clear_fog` before
 * pushing so persistent player NBT fog stacks never accumulate duplicates.
 *
 * @param {import("@minecraft/server").Player | undefined | null} player
 * @param {string | undefined | null} dimensionId
 */
export function applyClearerFog(player, dimensionId) {
  if (!player?.isValid) return;

  try {
    player.runCommand(`fog @s remove ${FOG_USER_ID}`);
  } catch {
    // Ignore when no existing ishiga_clear_fog stack entry is present
  }

  try {
    player.runCommand(`fog @s remove ${LEGACY_FOG_USER_ID}`);
  } catch {
    // Ignore when no legacy fog stack entry is present
  }

  const fogId = resolveFogForDimension(dimensionId);
  if (fogId !== null) {
    try {
      player.runCommand(`fog @s push "${fogId}" ${FOG_USER_ID}`);
    } catch {
      // Ignore transient command failures if player becomes invalid
    }
  }
}

/**
 * Safely removes both `ishiga_clear_fog` and legacy `ishirv_clear_fog` from a player.
 *
 * @param {import("@minecraft/server").Player | undefined | null} player
 */
export function clearClearerFog(player) {
  if (!player?.isValid) return;

  try {
    player.runCommand(`fog @s remove ${FOG_USER_ID}`);
  } catch {
    // Ignore when no existing ishiga_clear_fog stack entry is present
  }

  try {
    player.runCommand(`fog @s remove ${LEGACY_FOG_USER_ID}`);
  } catch {
    // Ignore when no legacy fog stack entry is present
  }
}

/**
 * Event-driven fog stack manager (0 MSPT idle, zero polling intervals).
 * Applies dimension-appropriate clearer fog on worldLoad (for /reload),
 * playerSpawn, and playerDimensionChange, and supports live enable/disable.
 *
 * @param {typeof import("@minecraft/server")} mc
 */
export function createFogManager(mc) {
  const { system, world } = mc;
  let running = false;
  let enabled = true;
  /** @type {((event: import("@minecraft/server").PlayerSpawnAfterEvent) => void) | null} */
  let spawnHandler = null;
  /** @type {((event: import("@minecraft/server").PlayerDimensionChangeAfterEvent) => void) | null} */
  let dimChangeHandler = null;

  function applyOnlinePlayers() {
    let players;
    try {
      players = world.getAllPlayers();
    } catch {
      return;
    }
    for (const player of players) {
      if (!player?.isValid) continue;
      let dimId;
      try {
        dimId = player.dimension?.id;
      } catch {
        dimId = undefined;
      }
      applyClearerFog(player, dimId);
    }
  }

  function clearOnlinePlayers() {
    let players;
    try {
      players = world.getAllPlayers();
    } catch {
      return;
    }
    for (const player of players) {
      if (!player?.isValid) continue;
      clearClearerFog(player);
    }
  }

  function isEnabled() {
    return enabled;
  }

  function setEnabled(nextEnabled) {
    const next = Boolean(nextEnabled);
    enabled = next;
    if (next) {
      applyOnlinePlayers();
    } else {
      clearOnlinePlayers();
    }
  }

  function start() {
    if (running) return;
    running = true;

    system.run(() => {
      if (!running || !enabled) return;
      applyOnlinePlayers();
    });

    spawnHandler = (event) => {
      const player = event?.player;
      system.run(() => {
        if (!running || !enabled || !player?.isValid) return;
        let dimId;
        try {
          dimId = player.dimension?.id;
        } catch {
          dimId = undefined;
        }
        applyClearerFog(player, dimId);
      });
    };

    dimChangeHandler = (event) => {
      const player = event?.player;
      const toDimId = event?.toDimension?.id;
      system.run(() => {
        if (!running || !enabled || !player?.isValid) return;
        applyClearerFog(player, toDimId);
      });
    };

    world.afterEvents.playerSpawn.subscribe(spawnHandler);
    world.afterEvents.playerDimensionChange.subscribe(dimChangeHandler);
  }

  function stop() {
    if (!running) return;
    running = false;
    if (spawnHandler) {
      try {
        world.afterEvents.playerSpawn.unsubscribe(spawnHandler);
      } catch {
        // Ignore unsubscribe errors
      }
      spawnHandler = null;
    }
    if (dimChangeHandler) {
      try {
        world.afterEvents.playerDimensionChange.unsubscribe(dimChangeHandler);
      } catch {
        // Ignore unsubscribe errors
      }
      dimChangeHandler = null;
    }
  }

  return { start, stop, setEnabled, isEnabled };
}
