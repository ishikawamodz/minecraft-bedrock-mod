/**
 * Runtime state store for Gallium (`ishiga:`).
 *
 * Persists per-guard booleans in world dynamic properties (`ishiga:guard_*`),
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

export class GalliumStore {
  constructor() {
    this.guards = createDefaultGuards();
    this.counters = createDefaultCounters();
    this.tpsTracker = new TpsTracker();
    this.pistonWindow = new SlidingWindowCounter();
    this.explosionWindow = new SlidingWindowCounter();
    this.alertCooldown = new AlertCooldownTracker(OP_ALERT_COOLDOWN_MS);
  }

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

  isGuardEnabled(guardName) {
    return this.guards[guardName] === true;
  }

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

  recordIntervention(guardName, amount = 1) {
    if (guardName in this.counters && amount > 0) {
      this.counters[guardName] += amount;
    }
  }

  getTotalInterventions() {
    let total = 0;
    for (const guard of GUARD_NAMES) {
      total += this.counters[guard] ?? 0;
    }
    return total;
  }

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
