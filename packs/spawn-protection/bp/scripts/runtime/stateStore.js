/**
 * Per-player in-memory state store, dynamic property helpers, exemption checks,
 * and shared Adventure Mode reconciliation for Spawn Protection.
 */

import { GameMode, PlayerPermissionLevel, system, world } from "@minecraft/server";
import { decideAdventureTransition, isExemptPlayerState } from "../core/protectionRules.js";
import { evaluateZonePosition } from "../core/zoneMath.js";

export const PROP_MANAGED_ADVENTURE = "sp:managed_adventure";
export const PROP_RTP_PENDING = "sp:rtp_pending";
export const PROP_SPAWN_PENDING = "sp:spawn_pending";

const EXEMPT_ENUMS = Object.freeze({
  operatorLevel: PlayerPermissionLevel.Operator,
  creativeMode: GameMode.Creative,
  spectatorMode: GameMode.Spectator,
});

/**
 * Safely reads `world.getDefaultSpawnLocation()` without throwing.
 *
 * @returns {{ x: number, y: number, z: number } | null}
 */
export function getWorldDefaultSpawnSafe() {
  try {
    const loc = world.getDefaultSpawnLocation();
    if (
      loc &&
      typeof loc.x === "number" &&
      Number.isFinite(loc.x) &&
      typeof loc.z === "number" &&
      Number.isFinite(loc.z)
    ) {
      return { x: loc.x, y: loc.y, z: loc.z };
    }
  } catch {
    // Ignore transient startup/dimension errors
  }
  return null;
}

/**
 * Evaluates a world position against the active dimension's spawn protection config.
 *
 * @param {string} dimensionId
 * @param {{ x: number, y?: number, z: number }} location
 * @param {any} config
 */
export function evaluateWorldPosition(dimensionId, location, config) {
  return evaluateZonePosition({
    dimensionId,
    location,
    config,
    defaultSpawn: getWorldDefaultSpawnSafe(),
  });
}

/**
 * Safely checks whether a player is exempt (Operator, Creative, or Spectator).
 *
 * @param {import("@minecraft/server").Player} player
 * @returns {boolean}
 */
export function isPlayerExempt(player) {
  if (!player || !player.isValid) {
    return false;
  }
  try {
    const perm = player.playerPermissionLevel;
    const mode = player.getGameMode();
    return isExemptPlayerState(perm, mode, EXEMPT_ENUMS);
  } catch {
    return false;
  }
}

/**
 * Safely reads a boolean player dynamic property.
 *
 * @param {import("@minecraft/server").Player} player
 * @param {string} key
 * @returns {boolean}
 */
export function readPlayerBoolProperty(player, key) {
  if (!player || !player.isValid) {
    return false;
  }
  try {
    return player.getDynamicProperty(key) === true;
  } catch {
    return false;
  }
}

/**
 * Safely sets or clears a boolean player dynamic property.
 * Must only be called outside restricted-execution mode.
 *
 * @param {import("@minecraft/server").Player} player
 * @param {string} key
 * @param {boolean} value
 */
export function writePlayerBoolProperty(player, key, value) {
  if (!player || !player.isValid) {
    return;
  }
  try {
    player.setDynamicProperty(key, value ? true : undefined);
  } catch {
    // Ignore transient dynamic property write failures on disconnecting players
  }
}

/**
 * Centralized in-memory state store with full cleanup on `playerLeave`.
 */
export class SpawnProtectionStateStore {
  constructor() {
    /** @type {Map<string, number>} */
    this.fallGraceUntilTick = new Map();
    /** @type {Map<string, number>} */
    this.lastDenyMessageTick = new Map();
    /** @type {Map<string, number>} */
    this.lastChatTipTick = new Map();
    /** @type {Map<string, number>} */
    this.lastHudTick = new Map();
    /** @type {Map<string, number>} */
    this.unstuckCooldownUntilTick = new Map();
    /** @type {Map<string, number>} */
    this.rtpCooldownUntilTick = new Map();
    /** @type {Map<string, { dimId: string, inZone: boolean }>} */
    this.zoneState = new Map();
    /** @type {Map<string, { rtp: boolean, spawn: boolean }>} */
    this.pendingTransfers = new Map();
    /** @type {Map<string, number>} */
    this.transferTokens = new Map();
    this.globalRtpThrottleUntilTick = 0;
  }

  /**
   * Removes all per-player in-memory entries when a player disconnects.
   *
   * @param {string} playerId
   */
  deletePlayer(playerId) {
    this.fallGraceUntilTick.delete(playerId);
    this.lastDenyMessageTick.delete(playerId);
    this.lastChatTipTick.delete(playerId);
    this.lastHudTick.delete(playerId);
    this.unstuckCooldownUntilTick.delete(playerId);
    this.rtpCooldownUntilTick.delete(playerId);
    this.zoneState.delete(playerId);
    this.pendingTransfers.delete(playerId);
    this.transferTokens.delete(playerId);
  }

  /**
   * Issues a new monotonic transfer token for a player so overlapping polls self-cancel.
   *
   * @param {string} playerId
   * @returns {number}
   */
  nextTransferToken(playerId) {
    const next = (this.transferTokens.get(playerId) ?? 0) + 1;
    this.transferTokens.set(playerId, next);
    return next;
  }

  /**
   * Checks whether the given token is still the active transfer token for `playerId`.
   *
   * @param {string} playerId
   * @param {number} token
   * @returns {boolean}
   */
  isActiveTransferToken(playerId, token) {
    return this.transferTokens.get(playerId) === token;
  }

  /**
   * Checks whether either `sp:rtp_pending` or `sp:spawn_pending` is active for a player.
   * Safe to call inside restricted-execution `beforeEvents`.
   *
   * @param {import("@minecraft/server").Player} player
   * @returns {boolean}
   */
  isTransferPending(player) {
    if (!player || !player.isValid) {
      return false;
    }
    const cached = this.pendingTransfers.get(player.id);
    if (cached && (cached.rtp || cached.spawn)) {
      return true;
    }
    return (
      readPlayerBoolProperty(player, PROP_RTP_PENDING) ||
      readPlayerBoolProperty(player, PROP_SPAWN_PENDING)
    );
  }

  /**
   * Updates both persisted dynamic properties and in-memory pending mirror.
   *
   * @param {import("@minecraft/server").Player} player
   * @param {{ rtp?: boolean, spawn?: boolean }} flags
   */
  setPendingFlags(player, flags) {
    if (!player || !player.isValid) {
      return;
    }
    const prev = this.pendingTransfers.get(player.id) ?? {
      rtp: readPlayerBoolProperty(player, PROP_RTP_PENDING),
      spawn: readPlayerBoolProperty(player, PROP_SPAWN_PENDING),
    };
    const nextRtp = flags.rtp !== undefined ? Boolean(flags.rtp) : prev.rtp;
    const nextSpawn = flags.spawn !== undefined ? Boolean(flags.spawn) : prev.spawn;

    if (flags.rtp !== undefined) {
      writePlayerBoolProperty(player, PROP_RTP_PENDING, nextRtp);
    }
    if (flags.spawn !== undefined) {
      writePlayerBoolProperty(player, PROP_SPAWN_PENDING, nextSpawn);
    }

    if (!nextRtp && !nextSpawn) {
      this.pendingTransfers.delete(player.id);
    } else {
      this.pendingTransfers.set(player.id, { rtp: nextRtp, spawn: nextSpawn });
    }
  }

  /**
   * Grants temporary fall/landing damage grace until `currentTick + durationTicks`.
   *
   * @param {string} playerId
   * @param {number} currentTick
   * @param {number} durationTicks
   */
  setFallGrace(playerId, currentTick, durationTicks) {
    const until = currentTick + Math.max(0, Math.floor(durationTicks));
    const existing = this.fallGraceUntilTick.get(playerId) ?? 0;
    if (until > existing) {
      this.fallGraceUntilTick.set(playerId, until);
    }
  }

  /**
   * Returns true if `playerId` currently has active fall grace.
   *
   * @param {string} playerId
   * @param {number} currentTick
   * @returns {boolean}
   */
  hasFallGrace(playerId, currentTick) {
    const until = this.fallGraceUntilTick.get(playerId);
    return typeof until === "number" && until > currentTick;
  }

  /**
   * Returns remaining seconds on a cooldown map entry, or 0 if ready.
   *
   * @param {Map<string, number>} map
   * @param {string} playerId
   * @param {number} currentTick
   * @returns {number}
   */
  getCooldownRemainingSeconds(map, playerId, currentTick) {
    const until = map.get(playerId);
    if (typeof until !== "number" || until <= currentTick) {
      return 0;
    }
    return Math.max(1, Math.ceil((until - currentTick) / 20));
  }

  /**
   * Sets a per-player cooldown in seconds.
   *
   * @param {Map<string, number>} map
   * @param {string} playerId
   * @param {number} currentTick
   * @param {number} seconds
   */
  setCooldownSeconds(map, playerId, currentTick, seconds) {
    map.set(playerId, currentTick + Math.max(0, Math.ceil(seconds * 20)));
  }

  /**
   * Checks and updates the per-player deny message rate limiter.
   *
   * @param {string} playerId
   * @param {number} currentTick
   * @param {number} cooldownTicks
   * @returns {boolean}
   */
  consumeDenyFeedbackWindow(playerId, currentTick, cooldownTicks) {
    const last = this.lastDenyMessageTick.get(playerId);
    if (typeof last === "number" && currentTick - last < cooldownTicks) {
      return false;
    }
    this.lastDenyMessageTick.set(playerId, currentTick);
    return true;
  }

  /**
   * Checks and updates the per-player welcome/entry chat tip rate limiter.
   *
   * @param {string} playerId
   * @param {number} currentTick
   * @param {number} cooldownSeconds
   * @returns {boolean}
   */
  consumeChatTipWindow(playerId, currentTick, cooldownSeconds) {
    const cooldownTicks = Math.max(0, Math.ceil(cooldownSeconds * 20));
    const last = this.lastChatTipTick.get(playerId);
    if (typeof last === "number" && currentTick - last < cooldownTicks) {
      return false;
    }
    this.lastChatTipTick.set(playerId, currentTick);
    return true;
  }

  /**
   * Records the player's latest known dimension and in-zone status.
   *
   * @param {string} playerId
   * @param {string} dimId
   * @param {boolean} inZone
   */
  setZoneState(playerId, dimId, inZone) {
    this.zoneState.set(playerId, { dimId, inZone });
  }
}

/**
 * Schedules a rate-limited deny chat/sound notification outside restricted-execution mode.
 *
 * @param {import("@minecraft/server").Player} player
 * @param {SpawnProtectionStateStore} stateStore
 * @param {any} config
 * @param {string} message
 */
export function deferDenyFeedback(player, stateStore, config, message) {
  if (!player) {
    return;
  }
  const playerId = player.id;
  const nowTick = system.currentTick;
  const cooldownTicks = config?.guidance?.denyMessageCooldownTicks ?? 40;
  if (!stateStore.consumeDenyFeedbackWindow(playerId, nowTick, cooldownTicks)) {
    return;
  }
  system.run(() => {
    if (!player.isValid) {
      return;
    }
    try {
      player.sendMessage(message);
    } catch {
      // Ignore transient chat delivery failures
    }
    try {
      player.playSound("note.bass", { volume: 0.35, pitch: 0.7 });
    } catch {
      // Ignore transient sound failures
    }
  });
}

/**
 * Reconciles Adventure Mode enforcement for a single player safely.
 * Must only be invoked outside restricted-execution mode.
 *
 * @param {import("@minecraft/server").Player} player
 * @param {SpawnProtectionStateStore} stateStore
 * @param {any} config
 * @param {{ insideZone?: boolean }} [options]
 */
export function reconcilePlayerAdventureMode(player, stateStore, config, options = {}) {
  if (!player || !player.isValid) {
    return;
  }
  try {
    const isPendingTransfer = stateStore.isTransferPending(player);
    const isExempt = isPlayerExempt(player);
    const currentMode = player.getGameMode();
    const managedAdventure = readPlayerBoolProperty(player, PROP_MANAGED_ADVENTURE);
    const insideZone =
      typeof options.insideZone === "boolean"
        ? options.insideZone
        : evaluateWorldPosition(player.dimension.id, player.location, config).inside;

    const decision = decideAdventureTransition({
      isExempt,
      isPendingTransfer,
      isInsideZone: insideZone,
      isSurvival: currentMode === GameMode.Survival,
      isAdventure: currentMode === GameMode.Adventure,
      managedAdventure,
    });

    if (decision.action === "enter_adventure") {
      player.setGameMode(GameMode.Adventure);
      writePlayerBoolProperty(player, PROP_MANAGED_ADVENTURE, true);
    } else if (decision.action === "restore_survival") {
      player.setGameMode(GameMode.Survival);
      writePlayerBoolProperty(player, PROP_MANAGED_ADVENTURE, false);
    } else if (decision.action === "clear_flag") {
      writePlayerBoolProperty(player, PROP_MANAGED_ADVENTURE, false);
    }
  } catch {
    // Isolate transient errors if player disconnects mid-tick
  }
}
