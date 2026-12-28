/**
 * Synchronous beforeEvents enforcement for World Border:
 * - `playerBreakBlock`: cancels block breaking outside an enabled border.
 * - `playerInteractWithBlock`: cancels interaction/placement if either the clicked
 *   block or its `blockFace`-offset target block lies outside an enabled border.
 * - `explosion`: filters out impacted blocks outside an enabled border only when
 *   at least one block is removed (composing cleanly with `no-grief-creeper` and
 *   `spawn-protection`).
 * - `entityHurt`: suppresses fall/suffocation damage during active post-rescue
 *   fall grace (never suppressing `void` or `selfDestruct`).
 *
 * Survival Operators are enforced identically to Survival Members; only Creative
 * and Spectator players bypass enforcement.
 */

import { Player, system, world } from "@minecraft/server";
import {
  PREFIX_SHORT,
  evaluateBorderPosition,
  isBorderExemptMode,
  offsetLocationByBlockFace,
  shouldCancelFallGraceDamage,
} from "../core/borderMath.js";

/**
 * Returns true ONLY if the player is in Creative or Spectator mode.
 *
 * @param {import("@minecraft/server").Player} player
 * @returns {boolean}
 */
export function isPlayerBorderExempt(player) {
  if (!player || !player.isValid) {
    return false;
  }
  try {
    return isBorderExemptMode(player.getGameMode());
  } catch {
    return false;
  }
}

/**
 * Sends a rate-limited border warning message and subtle sound on the next tick.
 *
 * @param {import("@minecraft/server").Player} player
 * @param {import("./borderStore.js").WorldBorderStore} store
 * @param {string} message
 */
export function scheduleBorderWarning(player, store, message) {
  if (!player || !player.isValid) {
    return;
  }
  const playerId = player.id;
  const nowTick = system.currentTick;
  if (!store.canWarn(playerId, nowTick)) {
    return;
  }
  store.markWarned(playerId, nowTick);
  system.run(() => {
    if (!player.isValid) {
      return;
    }
    try {
      player.sendMessage(message);
    } catch {
      // Ignore transient chat errors
    }
    try {
      player.playSound(store.config.enforcement.warnSoundId, {
        volume: 0.35,
        pitch: 0.85,
      });
    } catch {
      // Ignore sound errors
    }
  });
}

/**
 * Registers all World Border `beforeEvents` handlers.
 *
 * @param {import("./borderStore.js").WorldBorderStore} store
 */
export function registerEnforcementHandlers(store) {
  world.beforeEvents.playerBreakBlock.subscribe((event) => {
    const player = event.player;
    if (!player || isPlayerBorderExempt(player)) {
      return;
    }

    let dimId = "";
    let loc = null;
    try {
      dimId = event.block.dimension.id;
      loc = event.block.location;
    } catch {
      return;
    }

    const res = evaluateBorderPosition({
      dimensionId: dimId,
      location: loc,
      config: store.config,
    });
    if (res.enabled && res.outside) {
      event.cancel = true;
      scheduleBorderWarning(
        player,
        store,
        `${PREFIX_SHORT} \u00a7eYou cannot break blocks beyond the world border.`,
      );
    }
  });

  world.beforeEvents.playerInteractWithBlock.subscribe((event) => {
    const player = event.player;
    if (!player || isPlayerBorderExempt(player)) {
      return;
    }

    let dimId = "";
    let blockLoc = null;
    try {
      dimId = event.block.dimension.id;
      blockLoc = event.block.location;
    } catch {
      return;
    }

    const clickedEval = evaluateBorderPosition({
      dimensionId: dimId,
      location: blockLoc,
      config: store.config,
    });
    if (!clickedEval.enabled) {
      return;
    }

    const adjacentLoc = offsetLocationByBlockFace(blockLoc, event.blockFace);
    const adjacentEval = evaluateBorderPosition({
      dimensionId: dimId,
      location: adjacentLoc,
      config: store.config,
    });

    if (clickedEval.outside || adjacentEval.outside) {
      event.cancel = true;
      scheduleBorderWarning(
        player,
        store,
        `${PREFIX_SHORT} \u00a7eYou cannot build or interact beyond the world border.`,
      );
    }
  });

  world.beforeEvents.explosion.subscribe((event) => {
    let dimId = "";
    try {
      dimId = event.dimension.id;
    } catch {
      return;
    }

    const dimCfg = store.getDimension(dimId);
    if (!dimCfg || !dimCfg.enabled) {
      return;
    }

    let impacted = null;
    try {
      impacted = event.getImpactedBlocks();
    } catch {
      return;
    }
    if (!Array.isArray(impacted) || impacted.length === 0) {
      return;
    }

    const filtered = [];
    for (let i = 0; i < impacted.length; i++) {
      const blk = impacted[i];
      let loc = null;
      try {
        loc = blk.location;
      } catch {
        continue;
      }
      const res = evaluateBorderPosition({
        dimensionId: dimId,
        location: loc,
        config: store.config,
      });
      if (res.inside) {
        filtered.push(blk);
      }
    }

    if (filtered.length !== impacted.length) {
      try {
        event.setImpactedBlocks(filtered);
      } catch {
        // Ignore if another listener already invalidated explosion state
      }
    }
  });

  if (world.beforeEvents.entityHurt?.subscribe) {
    world.beforeEvents.entityHurt.subscribe((event) => {
      const entity = event.hurtEntity;
      if (!(entity instanceof Player)) {
        return;
      }
      if (!store.hasFallGrace(entity.id, system.currentTick)) {
        return;
      }
      const cause = event.damageSource?.cause;
      if (shouldCancelFallGraceDamage(cause)) {
        event.cancel = true;
      }
    });
  }
}
