/**
 * Runtime state store for Server Optimizer (`ishiopt:`).
 *
 * Persists per-guard booleans in world dynamic properties (`ishiopt:guard_*`),
 * tracks in-memory intervention counters, rolling TPS samples, sliding-window
 * guard trackers, and 30-second Op alert cooldowns.
 */

import { PlayerPermissionLevel, world } from "@minecraft/server";
import {
  GUARD_NAMES,
  GUARD_PROPERTY_KEYS,
  OP_ALERT_COOLDOWN_MS,
  createDefaultCounters,
  createDefaultGuards,
} from "../core/config.js";
import { AlertCooldownTracker, SlidingWindowCounter } from "../core/guards.js";
import { TpsTracker } from "../core/tpsTracker.js";

export class OptimizerStore {
  constructor() {
    this.guards = createDefaultGuards();
    this.counters = createDefaultCounters();
    this.tpsTracker = new TpsTracker();
    this.pistonWindow = new SlidingWindowCounter();
    this.explosionWindow = new SlidingWindowCounter();
    this.alertCooldown = new AlertCooldownTracker(OP_ALERT_COOLDOWN_MS);
  }

  /**
   * Loads persisted per-guard boolean flags from world dynamic properties.
   * Defaults every guard to `true` if unset or unreadable.
   */
  loadFromWorld() {
    for (const guard of GUARD_NAMES) {
      const propKey = GUARD_PROPERTY_KEYS[guard];
      try {
        const val = world.getDynamicProperty(propKey);
        this.guards[guard] = typeof val === "boolean" ? val : true;
      } catch {
        this.guards[guard] = true;
      }
    }
  }

  /**
   * Returns whether a guard is currently enabled.
   *
   * @param {string} guardName
   * @returns {boolean}
   */
  isGuardEnabled(guardName) {
    return this.guards[guardName] === true;
  }

  /**
   * Updates a guard's enabled state and persists it to world dynamic properties.
   * Must be called outside restricted `before` contexts (e.g. inside `system.run`).
   *
   * @param {string} guardName
   * @param {boolean} enabled
   * @returns {boolean}
   */
  setGuardEnabled(guardName, enabled) {
    if (!GUARD_NAMES.includes(guardName)) {
      return false;
    }
    const next = Boolean(enabled);
    this.guards[guardName] = next;
    try {
      world.setDynamicProperty(GUARD_PROPERTY_KEYS[guardName], next);
    } catch {
      // Best-effort persistence
    }
    return true;
  }

  /**
   * Increments the intervention counter for a guard.
   *
   * @param {string} guardName
   * @param {number} [amount=1]
   */
  recordIntervention(guardName, amount = 1) {
    if (guardName in this.counters && amount > 0) {
      this.counters[guardName] += amount;
    }
  }

  /**
   * Returns total interventions across all guards since server load.
   *
   * @returns {number}
   */
  getTotalInterventions() {
    let total = 0;
    for (const guard of GUARD_NAMES) {
      total += this.counters[guard] ?? 0;
    }
    return total;
  }

  /**
   * Sends a chat alert to all online Operators if the per-(guard, targetKey)
   * 30-second cooldown allows it.
   *
   * @param {string} guardName
   * @param {string} targetKey
   * @param {string} message
   * @param {number} [nowMs]
   * @returns {boolean}
   */
  notifyOps(guardName, targetKey, message, nowMs = Date.now()) {
    if (!this.alertCooldown.tryConsume(guardName, targetKey, nowMs)) {
      return false;
    }
    let players;
    try {
      players = world.getPlayers();
    } catch {
      return false;
    }
    for (const player of players) {
      try {
        if (!player.isValid) {
          continue;
        }
        if (player.playerPermissionLevel === PlayerPermissionLevel.Operator) {
          player.sendMessage(message);
        }
      } catch {
        // Ignore disconnected or invalid players
      }
    }
    return true;
  }
}
