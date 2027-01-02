/**
 * Runtime state store for Gallium (`ishiga:`).
 *
 * Persists per-guard booleans in world dynamic properties (`ishiga:guard_*`),
 * tracks in-memory intervention counters, rolling TPS samples, sliding-window
 * guard trackers, and 30-second Op alert cooldowns.
 */

import { PlayerPermissionLevel, world } from "@minecraft/server";
import {
  CROWD_CAP_PROPERTY_KEY,
  GUARD_NAMES,
  GUARD_PROPERTY_KEYS,
  OP_ALERT_COOLDOWN_MS,
  SUBSYSTEM_NAMES,
  SUBSYSTEM_PROPERTY_KEYS,
  createDefaultCounters,
  createDefaultGuards,
  createDefaultSubsystems,
} from "../core/config.js";
import { AlertCooldownTracker, SlidingWindowCounter } from "../core/guards.js";
import { DEFAULT_CROWD_CAP, normalizeCrowdCap } from "../core/occlusionLogic.js";
import { TpsTracker } from "../core/tpsTracker.js";

export function isPlayerOperator(player) {
  if (!player) {
    return false;
  }
  try {
    return Boolean(player.isValid) && player.playerPermissionLevel === PlayerPermissionLevel.Operator;
  } catch {
    return false;
  }
}

export class GalliumStore {
  constructor() {
    this.guards = createDefaultGuards();
    this.subsystems = createDefaultSubsystems();
    this.crowdCap = DEFAULT_CROWD_CAP;
    this.counters = createDefaultCounters();
    this.tpsTracker = new TpsTracker();
    this.pistonWindow = new SlidingWindowCounter();
    this.explosionWindow = new SlidingWindowCounter();
    this.alertCooldown = new AlertCooldownTracker(OP_ALERT_COOLDOWN_MS);
    /** @type {Set<string>} */
    this.activeGuiPlayers = new Set();
    this.lifecycleSubscribed = false;
  }

  subscribeLifecycle() {
    if (this.lifecycleSubscribed) {
      return;
    }
    this.lifecycleSubscribed = true;
    world.afterEvents?.playerLeave?.subscribe(({ playerId }) => {
      this.activeGuiPlayers.delete(playerId);
    });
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
    for (const sub of SUBSYSTEM_NAMES) {
      const propKey = SUBSYSTEM_PROPERTY_KEYS[sub];
      try {
        const val = world.getDynamicProperty(propKey);
        this.subsystems[sub] = typeof val === "boolean" ? val : true;
      } catch {
        this.subsystems[sub] = true;
      }
    }
    try {
      const rawCap = world.getDynamicProperty(CROWD_CAP_PROPERTY_KEY);
      const parsedCap = normalizeCrowdCap(rawCap);
      this.crowdCap = parsedCap !== null ? parsedCap : DEFAULT_CROWD_CAP;
    } catch {
      this.crowdCap = DEFAULT_CROWD_CAP;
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

  isSubsystemEnabled(name) {
    return this.subsystems[name] === true;
  }

  setSubsystemEnabled(name, enabled) {
    if (!SUBSYSTEM_NAMES.includes(name)) {
      return false;
    }
    const next = Boolean(enabled);
    this.subsystems[name] = next;
    try {
      world.setDynamicProperty(SUBSYSTEM_PROPERTY_KEYS[name], next);
    } catch {
      // Best-effort persistence
    }
    return true;
  }

  getCrowdCap() {
    return this.crowdCap;
  }

  setCrowdCap(cap) {
    const normalized = normalizeCrowdCap(cap);
    if (normalized === null) {
      return false;
    }
    this.crowdCap = normalized;
    try {
      world.setDynamicProperty(CROWD_CAP_PROPERTY_KEY, normalized);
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
