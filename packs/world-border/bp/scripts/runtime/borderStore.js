/**
 * Persistent configuration store and per-player transient state for World Border.
 *
 * Persists per-dimension settings in world dynamic property `ishiwb:config_v1`
 * and tracks `nearBorderPlayerIds`, `fallGraceUntilTick`, and `lastWarnTick`.
 */

import { world } from "@minecraft/server";
import { createDefaultConfig } from "../config.js";
import {
  MAX_CENTER_COORD,
  deserializeBorderOverrides,
  serializeBorderOverrides,
} from "../core/borderMath.js";

export const CONFIG_PROPERTY_KEY = "ishiwb:config_v1";

export class WorldBorderStore {
  constructor() {
    this.config = createDefaultConfig();
    /** @type {Set<string>} */
    this.nearBorderPlayerIds = new Set();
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
   * Removes all transient per-player tracking on `playerLeave`.
   *
   * @param {string} playerId
   */
  clearPlayer(playerId) {
    this.nearBorderPlayerIds.delete(playerId);
    this.fallGraceUntilTick.delete(playerId);
    this.lastWarnTick.delete(playerId);
  }
}
