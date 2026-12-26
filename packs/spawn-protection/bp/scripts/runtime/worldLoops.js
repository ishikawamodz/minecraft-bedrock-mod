/**
 * Runtime lifecycle listeners and periodic loops:
 * - Disconnect recovery (`sp:rtp_pending` / `sp:spawn_pending` on `playerSpawn`)
 * - Adventure Mode reconciliation & boundary transition feedback
 * - Rate-limited welcome tips, mobile-safe Actionbar HUD, and dynamic particle curtain
 * - Non-destructive rolling spawn buffs
 * - Hostile mob spawn removal & TPS-safe walk-in sweep (using `entity.remove()`)
 * - Complete per-player cleanup on `playerLeave`
 */

import { Player, system, world } from "@minecraft/server";
import {
  formatWelcomeTip,
  formatZoneHudMessage,
  shouldApplyRollingBuff,
} from "../core/protectionRules.js";
import { computeBorderParticlePoints } from "../core/zoneMath.js";
import { safeReturnToOverworldSpawn } from "./safeTeleport.js";
import {
  PROP_RTP_PENDING,
  PROP_SPAWN_PENDING,
  evaluateWorldPosition,
  isPlayerExempt,
  readPlayerBoolProperty,
  reconcilePlayerAdventureMode,
} from "./stateStore.js";

const PLAYER_TICK_INTERVAL = 5;

/**
 * Returns true if `entity` is a hostile mob eligible for silent removal inside spawn.
 * Excludes players, tamed mobs, and (when configured) nametagged mobs.
 *
 * @param {import("@minecraft/server").Entity} entity
 * @param {boolean} preserveNamedMobs
 * @returns {boolean}
 */
export function isRemovableHostileMob(entity, preserveNamedMobs) {
  if (!entity || !entity.isValid) {
    return false;
  }
  if (entity instanceof Player || entity.typeId === "minecraft:player") {
    return false;
  }
  try {
    const tf = entity.getComponent("minecraft:type_family");
    if (!tf || typeof tf.hasTypeFamily !== "function" || !tf.hasTypeFamily("monster")) {
      return false;
    }
    if (entity.getComponent("minecraft:tameable")?.isTamed === true) {
      return false;
    }
    if (preserveNamedMobs && Boolean(entity.nameTag)) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Sends a rate-limited welcome / entry chat tip to a non-exempt player inside an enabled zone.
 *
 * @param {import("@minecraft/server").Player} player
 * @param {string} dimId
 * @param {number} distanceToExit
 * @param {import("./stateStore.js").SpawnProtectionStateStore} stateStore
 * @param {any} config
 */
function maybeSendWelcomeTip(player, dimId, distanceToExit, stateStore, config) {
  if (!config?.guidance?.enabled) {
    return;
  }
  if (isPlayerExempt(player)) {
    return;
  }
  const cooldownSecs = config.guidance.chatTipCooldownSeconds ?? 120;
  if (!stateStore.consumeChatTipWindow(player.id, system.currentTick, cooldownSecs)) {
    return;
  }
  try {
    player.sendMessage(formatWelcomeTip(dimId, distanceToExit));
  } catch {
    // Ignore transient chat errors
  }
}

/**
 * Registers all after-events and periodic loops for Spawn Protection.
 *
 * @param {import("./stateStore.js").SpawnProtectionStateStore} stateStore
 * @param {any} config
 */
export function registerWorldLoops(stateStore, config) {
  let borderPhase = 0;

  // 1. Immediate hostile mob spawn removal inside enabled protected zones (zero drops)
  world.afterEvents.entitySpawn.subscribe((event) => {
    if (!config?.hostileMobs?.enabled) {
      return;
    }
    try {
      const entity = event.entity;
      if (!isRemovableHostileMob(entity, Boolean(config.hostileMobs.preserveNamedMobs))) {
        return;
      }
      const zone = evaluateWorldPosition(entity.dimension.id, entity.location, config);
      if (zone.inside) {
        entity.remove();
      }
    } catch {
      // Ignore transient spawn/despawn races
    }
  });

  // 2. Player spawn: disconnect recovery first (without clearing pending flags beforehand),
  //    otherwise reconcile Adventure Mode and send rate-limited welcome tip if inside spawn.
  world.afterEvents.playerSpawn.subscribe((event) => {
    try {
      const player = event.player;
      if (!player || !player.isValid) {
        return;
      }
      const rtpPending = readPlayerBoolProperty(player, PROP_RTP_PENDING);
      const spawnPending = readPlayerBoolProperty(player, PROP_SPAWN_PENDING);

      if (rtpPending || spawnPending) {
        // Hydrate in-memory pending mirror without clearing dynamic properties before recovery
        stateStore.pendingTransfers.set(player.id, { rtp: rtpPending, spawn: spawnPending });
        safeReturnToOverworldSpawn(player, stateStore, config, {
          notifyMessage:
            "[Spawn Protection] Recovered interrupted teleport safely to Overworld spawn.",
        });
        return;
      }

      const dimId = player.dimension.id;
      const zone = evaluateWorldPosition(dimId, player.location, config);
      stateStore.setZoneState(player.id, dimId, zone.inside);
      reconcilePlayerAdventureMode(player, stateStore, config, { insideZone: zone.inside });

      if (zone.inside) {
        maybeSendWelcomeTip(player, dimId, zone.distanceToExit, stateStore, config);
      }
    } catch {
      // Isolate transient spawn errors
    }
  });

  // 3. Dimension change reconciliation
  world.afterEvents.playerDimensionChange.subscribe((event) => {
    try {
      const player = event.player;
      if (!player || !player.isValid) {
        return;
      }
      if (stateStore.isTransferPending(player)) {
        return;
      }
      const dimId = event.toDimension?.id ?? player.dimension.id;
      const loc = event.toLocation ?? player.location;
      const zone = evaluateWorldPosition(dimId, loc, config);
      stateStore.setZoneState(player.id, dimId, zone.inside);
      reconcilePlayerAdventureMode(player, stateStore, config, { insideZone: zone.inside });

      if (zone.inside) {
        maybeSendWelcomeTip(player, dimId, zone.distanceToExit, stateStore, config);
      }
    } catch {
      // Isolate transient dimension change errors
    }
  });

  // 4. Clean up all per-player in-memory Maps/Sets on disconnect
  world.afterEvents.playerLeave.subscribe((event) => {
    stateStore.deletePlayer(event.playerId);
  });

  // 5. Periodic player reconciliation, crossing feedback, Actionbar HUD & border particles
  system.runInterval(() => {
    let players;
    try {
      players = world.getAllPlayers();
    } catch {
      return;
    }
    if (players.length === 0) {
      return;
    }

    const nowTick = system.currentTick;
    borderPhase = (borderPhase + 1) & 1;

    const borderEnabled = Boolean(config?.visualBorder?.enabled);
    const activationDistance = config?.visualBorder?.activationDistance ?? 18;
    const particleId = config?.visualBorder?.particleId ?? "minecraft:endrod";
    const maxParticles = config?.visualBorder?.maxParticlesPerPlayerPerTick ?? 16;
    const hudIntervalTicks = config?.visualBorder?.hudIntervalTicks ?? 20;

    for (let i = 0; i < players.length; i++) {
      const player = players[i];
      if (!player || !player.isValid) {
        continue;
      }

      try {
        const playerId = player.id;
        const dim = player.dimension;
        const dimId = dim.id;
        const loc = player.location;
        const zone = evaluateWorldPosition(dimId, loc, config);
        const pending = stateStore.isTransferPending(player);

        if (!pending) {
          reconcilePlayerAdventureMode(player, stateStore, config, { insideZone: zone.inside });

          const prev = stateStore.zoneState.get(playerId);
          if (prev && prev.dimId === dimId && prev.inZone !== zone.inside) {
            if (zone.inside) {
              try {
                player.sendMessage("[Spawn Protection] Entered protected spawn zone.");
                player.playSound("note.chime", { volume: 0.35, pitch: 1.2 });
              } catch {
                // Ignore transient feedback errors
              }
              maybeSendWelcomeTip(player, dimId, zone.distanceToExit, stateStore, config);
            } else {
              try {
                player.sendMessage(
                  "[Spawn Protection] Left spawn protection. Survival mode active!",
                );
                player.playSound("note.pling", { volume: 0.35, pitch: 0.9 });
              } catch {
                // Ignore transient feedback errors
              }
            }
          }
          stateStore.setZoneState(playerId, dimId, zone.inside);

          // Throttled mobile-safe Actionbar HUD while inside an enabled protected zone
          if (zone.inside && borderEnabled) {
            const lastHud = stateStore.lastHudTick.get(playerId);
            if (typeof lastHud !== "number" || nowTick - lastHud >= hudIntervalTicks) {
              stateStore.lastHudTick.set(playerId, nowTick);
              try {
                player.onScreenDisplay.setActionBar(
                  formatZoneHudMessage(dimId, zone.distanceToExit),
                );
              } catch {
                // Ignore transient HUD errors
              }
            }
          }
        }

        // Dynamic zero-Molang particle curtain strictly within activationDistance of perimeter
        if (borderEnabled && zone.enabled && zone.distanceToEdge <= activationDistance) {
          let minY = -64;
          let maxY = 320;
          try {
            minY = dim.heightRange.min;
            maxY = dim.heightRange.max;
          } catch {
            minY = -64;
            maxY = 320;
          }
          const points = computeBorderParticlePoints({
            location: loc,
            center: zone.center,
            radius: zone.radius,
            activationDistance,
            maxParticles,
            minY,
            maxY,
            phase: borderPhase,
          });
          for (let p = 0; p < points.length; p++) {
            try {
              dim.spawnParticle(particleId, points[p]);
            } catch {
              // Ignore unloaded/out-of-range particle spawns
            }
          }
        }
      } catch {
        // Isolate per-player tick errors
      }
    }
  }, PLAYER_TICK_INTERVAL);

  // 6. Non-destructive rolling spawn buffs
  if (config?.buffs?.enabled) {
    const buffInterval = Math.max(10, Math.floor(config.buffs.refreshIntervalTicks ?? 40));
    const buffDuration = Math.max(20, Math.floor(config.buffs.durationTicks ?? 80));
    const showParticles = Boolean(config.buffs.showParticles);
    const effects = Array.isArray(config.buffs.effects) ? config.buffs.effects : [];

    system.runInterval(() => {
      let players;
      try {
        players = world.getAllPlayers();
      } catch {
        return;
      }
      if (players.length === 0) {
        return;
      }

      for (let i = 0; i < players.length; i++) {
        const player = players[i];
        if (!player || !player.isValid) {
          continue;
        }
        try {
          if (stateStore.isTransferPending(player)) {
            continue;
          }
          const zone = evaluateWorldPosition(player.dimension.id, player.location, config);
          if (!zone.inside) {
            continue;
          }
          for (let e = 0; e < effects.length; e++) {
            const spec = effects[e];
            const existing = player.getEffect(spec.id);
            if (!shouldApplyRollingBuff(existing, spec.amplifier)) {
              continue;
            }
            player.addEffect(spec.id, buffDuration, {
              amplifier: spec.amplifier,
              showParticles,
            });
          }
        } catch {
          // Isolate per-player buff errors
        }
      }
    }, buffInterval);
  }

  // 7. TPS-safe hostile mob walk-in sweep (only around players inside or within sweepRadius)
  if (config?.hostileMobs?.enabled) {
    const sweepInterval = Math.max(10, Math.floor(config.hostileMobs.sweepIntervalTicks ?? 40));
    const sweepRadius = Math.max(8, Number(config.hostileMobs.sweepRadius) || 64);
    const preserveNamedMobs = Boolean(config.hostileMobs.preserveNamedMobs);

    system.runInterval(() => {
      let players;
      try {
        players = world.getAllPlayers();
      } catch {
        return;
      }
      if (players.length === 0) {
        return;
      }

      const seenEntityIds = new Set();
      for (let i = 0; i < players.length; i++) {
        const player = players[i];
        if (!player || !player.isValid) {
          continue;
        }
        try {
          const dim = player.dimension;
          const dimId = dim.id;
          const loc = player.location;
          const zone = evaluateWorldPosition(dimId, loc, config);
          if (!zone.enabled || zone.distance > zone.radius + sweepRadius) {
            continue;
          }

          const monsters = dim.getEntities({
            families: ["monster"],
            location: loc,
            maxDistance: sweepRadius,
          });
          for (let m = 0; m < monsters.length; m++) {
            const mob = monsters[m];
            if (!mob || !mob.isValid || seenEntityIds.has(mob.id)) {
              continue;
            }
            seenEntityIds.add(mob.id);
            if (!isRemovableHostileMob(mob, preserveNamedMobs)) {
              continue;
            }
            if (evaluateWorldPosition(dimId, mob.location, config).inside) {
              try {
                mob.remove();
              } catch {
                // Ignore concurrent despawn
              }
            }
          }
        } catch {
          // Isolate per-player sweep errors
        }
      }
    }, sweepInterval);
  }
}
