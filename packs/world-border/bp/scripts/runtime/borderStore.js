/**
 * Persistent configuration store and per-player transient state for World Border.
 *
 * Persists per-dimension settings in world dynamic property `ishiwb:config_v1`
 * and tracks `nearBorderPlayerIds`, `fallGraceUntilTick`, and `lastWarnTick`.
 */

import { Player, PlayerPermissionLevel, world } from "@minecraft/server";
import { createDefaultConfig } from "../config.js";
import {
  MAX_CENTER_COORD,
  NETHER_ID,
  OVERWORLD_ID,
  computeLinkedNetherCenter,
  computeLinkedNetherDiameter,
  deserializeBorderOverrides,
  serializeBorderOverrides,
} from "../core/borderMath.js";

export const CONFIG_PROPERTY_KEY = "ishiwb:config_v1";

/**
 * Throw-safe Operator permission check for a Player instance.
 *
 * @param {unknown} player
 * @returns {boolean}
 */
export function isPlayerOperator(player) {
  if (!(player instanceof Player)) {
    return false;
  }
  try {
    return player.isValid && player.playerPermissionLevel === PlayerPermissionLevel.Operator;
  } catch {
    return false;
  }
}

export class WorldBorderStore {
  constructor() {
    this.config = createDefaultConfig();
    /** @type {Set<string>} */
    this.nearBorderPlayerIds = new Set();
    /** @type {Set<string>} */
    this.activeGuiPlayers = new Set();
    /** @type {Set<string>} */
    this.wasRidingPlayers = new Set();
    /** @type {Map<string, { dimensionId: string, x: number, y: number, z: number }>} */
    this.lastSafeLocations = new Map();
    /** @type {Map<string, number>} */
    this.fallGraceUntilTick = new Map();
    /** @type {Map<string, number>} */
    this.lastWarnTick = new Map();
  }

  /**
   * Loads persisted overrides from `ishiwb:config_v1` on `worldLoad`.
   */
  loadFromWorld() {
    let raw = undefined;
    try {
      raw = world.getDynamicProperty(CONFIG_PROPERTY_KEY);
    } catch {
      raw = undefined;
    }
    this.config.dimensions = deserializeBorderOverrides(raw, this.config);
  }

  /**
   * Persists current per-dimension border settings into `ishiwb:config_v1`.
   */
  saveToWorld() {
    const encoded = serializeBorderOverrides(this.config.dimensions);
    try {
      world.setDynamicProperty(CONFIG_PROPERTY_KEY, encoded);
    } catch {
      // Best-effort persistence
    }
  }

  /**
   * Returns the live dimension border configuration, or null if unsupported.
   *
   * @param {string} dimensionId
   */
  getDimension(dimensionId) {
    return this.config.dimensions[dimensionId] ?? null;
  }

  /**
   * Updates and persists a dimension's diameter.
   *
   * @param {string} dimensionId
   * @param {number} diameter
   * @returns {boolean}
   */
  setDiameter(dimensionId, diameter) {
    const dimCfg = this.getDimension(dimensionId);
    if (!dimCfg) {
      return false;
    }
    const minD = this.config.limits.minDiameter;
    const maxD = this.config.limits.maxDiameter;
    const next = Math.min(maxD, Math.max(minD, Math.round(diameter)));
    dimCfg.diameter = next;
    this.saveToWorld();
    return true;
  }

  /**
   * Updates and persists a dimension's integer `{ x, z }` center.
   *
   * @param {string} dimensionId
   * @param {number} x
   * @param {number} z
   * @returns {boolean}
   */
  setCenter(dimensionId, x, z) {
    const dimCfg = this.getDimension(dimensionId);
    if (!dimCfg) {
      return false;
    }
    dimCfg.center = {
      x: Math.min(MAX_CENTER_COORD, Math.max(-MAX_CENTER_COORD, Math.trunc(x))),
      z: Math.min(MAX_CENTER_COORD, Math.max(-MAX_CENTER_COORD, Math.trunc(z))),
    };
    this.saveToWorld();
    return true;
  }

  /**
   * Enables or disables a dimension's world border and persists the change.
   *
   * @param {string} dimensionId
   * @param {boolean} enabled
   * @returns {boolean}
   */
  setEnabled(dimensionId, enabled) {
    const dimCfg = this.getDimension(dimensionId);
    if (!dimCfg) {
      return false;
    }
    dimCfg.enabled = Boolean(enabled);
    this.saveToWorld();
    return true;
  }

  /**
   * Updates O(1) near-border membership for the visual particle pulse loops.
   *
   * @param {string} playerId
   * @param {boolean} isNear
   */
  setNearBorder(playerId, isNear) {
    if (isNear) {
      this.nearBorderPlayerIds.add(playerId);
    } else {
      this.nearBorderPlayerIds.delete(playerId);
    }
  }

  /**
   * Grants temporary fall/suffocation grace after a safe-landing rescue teleport.
   *
   * @param {string} playerId
   * @param {number} nowTick
   * @param {number} [durationTicks]
   */
  grantFallGrace(playerId, nowTick, durationTicks = this.config.limits.fallGraceTicks) {
    const until = nowTick + Math.max(1, Math.floor(durationTicks));
    const prev = this.fallGraceUntilTick.get(playerId) ?? 0;
    if (until > prev) {
      this.fallGraceUntilTick.set(playerId, until);
    }
  }

  /**
   * Returns true if the player currently has active fall/suffocation grace.
   *
   * @param {string} playerId
   * @param {number} nowTick
   * @returns {boolean}
   */
  hasFallGrace(playerId, nowTick) {
    const until = this.fallGraceUntilTick.get(playerId);
    if (until === undefined) {
      return false;
    }
    if (nowTick > until) {
      this.fallGraceUntilTick.delete(playerId);
      return false;
    }
    return true;
  }

  /**
   * Returns true if a warning message/sound can be sent to this player now.
   *
   * @param {string} playerId
   * @param {number} nowTick
   * @param {number} [cooldownTicks]
   * @returns {boolean}
   */
  canWarn(playerId, nowTick, cooldownTicks = this.config.limits.denyCooldownTicks) {
    const last = this.lastWarnTick.get(playerId);
    if (last === undefined) {
      return true;
    }
    return nowTick - last >= cooldownTicks;
  }

  /**
   * Records that a warning message/sound was just sent to this player.
   *
   * @param {string} playerId
   * @param {number} nowTick
   */
  markWarned(playerId, nowTick) {
    this.lastWarnTick.set(playerId, nowTick);
  }

  /**
   * Synchronizes the Nether border diameter and center to the exact 8:1 ratio
   * of the current Overworld border and persists the update.
   *
   * @returns {{ diameter: number, center: { x: number, z: number } }}
   */
  syncNetherFromOverworld() {
    const ow = this.getDimension(OVERWORLD_ID);
    const nether = this.getDimension(NETHER_ID);
    const diameter = computeLinkedNetherDiameter(
      ow?.diameter ?? 24000,
      this.config.limits.minDiameter,
      this.config.limits.maxDiameter,
    );
    const center = computeLinkedNetherCenter(ow?.center ?? { x: 0, z: 0 });
    if (nether) {
      nether.diameter = diameter;
      nether.center = center;
      this.saveToWorld();
    }
    return { diameter, center };
  }

  /**
   * Records a verified in-border safe location for End Void / portal rescue fallback.
   *
   * @param {string} playerId
   * @param {string} dimensionId
   * @param {{ x: number, y: number, z: number }} location
   */
  recordSafeLocation(playerId, dimensionId, location) {
    if (
      !location ||
      typeof location.x !== "number" ||
      !Number.isFinite(location.x) ||
      typeof location.y !== "number" ||
      !Number.isFinite(location.y) ||
      typeof location.z !== "number" ||
      !Number.isFinite(location.z)
    ) {
      return;
    }
    this.lastSafeLocations.set(playerId, {
      dimensionId,
      x: location.x,
      y: location.y,
      z: location.z,
    });
  }

  /**
   * Returns the player's last recorded safe in-border location, if any.
   *
   * @param {string} playerId
   */
  getLastSafeLocation(playerId) {
    return this.lastSafeLocations.get(playerId) ?? null;
  }

  /**
   * Removes all transient per-player tracking on `playerLeave`.
   *
   * @param {string} playerId
   */
  clearPlayer(playerId) {
    this.nearBorderPlayerIds.delete(playerId);
    this.activeGuiPlayers.delete(playerId);
    this.wasRidingPlayers.delete(playerId);
    this.lastSafeLocations.delete(playerId);
    this.fallGraceUntilTick.delete(playerId);
    this.lastWarnTick.delete(playerId);
  }
}
