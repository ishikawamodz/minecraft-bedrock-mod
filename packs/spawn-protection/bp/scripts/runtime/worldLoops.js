/**
 * Runtime lifecycle listeners and periodic loops:
 * - Disconnect recovery (`sp:rtp_pending` / `sp:spawn_pending` on `playerSpawn`)
 * - Staggered 2-part join onboarding guide strictly on `initialSpawn`
 * - Case-insensitive Adventure Mode reconciliation & subtle crossing sounds
 * - 3-phase hotbar (`setActionBar`) HUD (`Spawn Protected` -> `Border: <dist>m` -> `Wilderness | Building Enabled`)
 * - Non-destructive 30s (`600` ticks) spawn buffs applied immediately on enter/spawn and refreshed every 20s (`400` ticks)
 * - Dual-layer lag-free border wall grid (paired PBR RP `ishisp:border_marker` @ 8t + vanilla fallback @ 12t)
 * - Hostile mob spawn removal & TPS-safe walk-in sweep (using `entity.remove()`)
 * - Complete per-player cleanup (Maps + pending timers) on `playerLeave`
 */

import { Player, system, world } from "@minecraft/server";
import {
  PREFIX_SHORT,
  evaluateActionbarHud,
  formatJoinGuidePart1,
  formatJoinGuidePart2,
  shouldApplyRollingBuff,
} from "../core/protectionRules.js";
import { OVERWORLD_ID, computeBorderParticlePoints } from "../core/zoneMath.js";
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
 * Applies non-destructive rolling spawn buffs immediately to a non-exempt player.
 * Never overwrites effects with a strictly higher amplifier or > `durationTicks` remaining.
 *
 * @param {import("@minecraft/server").Player} player
 * @param {any} config
 */
export function applySpawnBuffs(player, config) {
  if (!config?.buffs?.enabled || !player || !player.isValid) {
    return;
  }
  if (isPlayerExempt(player)) {
    return;
  }
  const buffDuration = Math.max(20, Math.floor(config.buffs.durationTicks ?? 600));
  const showParticles = Boolean(config.buffs.showParticles);
  const effects = Array.isArray(config.buffs.effects) ? config.buffs.effects : [];

  for (let e = 0; e < effects.length; e++) {
    const spec = effects[e];
    try {
      const existing = player.getEffect(spec.id);
      if (!shouldApplyRollingBuff(existing, spec.amplifier, buffDuration)) {
        continue;
      }
      player.addEffect(spec.id, buffDuration, {
        amplifier: spec.amplifier,
        showParticles,
      });
    } catch {
      // Isolate transient effect application errors
    }
  }
}

/**
 * Updates the 3-phase hotbar (`setActionBar`) state machine for a player.
 *
 * @param {import("@minecraft/server").Player} player
 * @param {import("./stateStore.js").SpawnProtectionStateStore} stateStore
 * @param {any} config
 * @param {{
 *   dimId: string,
 *   inZone: boolean,
 *   justEntered: boolean,
 *   justExited: boolean,
 *   distanceToExit: number,
 *   nowTick: number,
 *   isPendingTransfer: boolean
 * }} params
 */
function updatePlayerActionbar(player, stateStore, config, params) {
  const hudCfg = config?.hud ?? {};
  const hudEnabled = hudCfg.enabled !== false;
  const enterHoldTicks = hudCfg.enterHoldTicks ?? 50;
  const keepaliveTicks = hudCfg.keepaliveTicks ?? 20;
  const playerId = player.id;

  const outcome = evaluateActionbarHud({
    hudEnabled,
    isPendingTransfer: params.isPendingTransfer,
    dimensionId: params.dimId,
    inZone: params.inZone,
    justEntered: params.justEntered,
    justExited: params.justExited,
    distanceToExit: params.distanceToExit,
    nowTick: params.nowTick,
    prevState: stateStore.hudState.get(playerId) ?? null,
    enterHoldTicks,
    keepaliveTicks,
  });

  stateStore.hudState.set(playerId, outcome.nextState);

  if (outcome.send && outcome.text) {
    try {
      player.onScreenDisplay.setActionBar(outcome.text);
    } catch {
      // Ignore transient HUD errors
    }
  }
}

/**
 * Schedules the staggered 2-part onboarding chat guide strictly on `initialSpawn`.
 * Tracks handles in `stateStore` so they are cancelled cleanly on `playerLeave`.
 *
 * @param {import("@minecraft/server").Player} player
 * @param {import("./stateStore.js").SpawnProtectionStateStore} stateStore
 * @param {any} config
 */
function scheduleJoinGuide(player, stateStore, config) {
  if (!config?.joinGuide?.enabled || !player || !player.isValid) {
    return;
  }
  const playerId = player.id;
  stateStore.clearJoinGuideTimers(playerId);

  const firstDelay = Math.max(1, Math.floor(config.joinGuide.firstDelayTicks ?? 30));
  const secondDelay = Math.max(firstDelay + 1, Math.floor(config.joinGuide.secondDelayTicks ?? 70));
  const overworldRadius = config?.dimensions?.[OVERWORLD_ID]?.radius ?? 500;

  const h1 = system.runTimeout(() => {
    if (!player.isValid) {
      return;
    }
    try {
      player.sendMessage(formatJoinGuidePart1(overworldRadius));
    } catch {
      // Ignore transient chat errors
    }
  }, firstDelay);

  const h2 = system.runTimeout(() => {
    stateStore.joinGuideHandles.delete(playerId);
    if (!player.isValid) {
      return;
    }
    try {
      player.sendMessage(formatJoinGuidePart2());
    } catch {
      // Ignore transient chat errors
    }
  }, secondDelay);

  stateStore.addJoinGuideHandle(playerId, h1);
  stateStore.addJoinGuideHandle(playerId, h2);
}

/**
 * Spawns one pulse of border wall particles for all players within `activationDistance`.
 *
 * @param {any} config
 * @param {{
 *   particleId: string,
 *   maxParticles: number,
 *   spacing: number,
 *   halfSpan: number,
 *   rowOffsets: readonly number[]
 * }} layer
 */
function emitBorderWallPulse(config, layer) {
  let players;
  try {
    players = world.getAllPlayers();
  } catch {
    return;
  }
  if (players.length === 0) {
    return;
  }

  const activationDistance = config?.visualBorder?.activationDistance ?? 16;

  for (let i = 0; i < players.length; i++) {
    const player = players[i];
    if (!player || !player.isValid) {
      continue;
    }
    try {
      const dim = player.dimension;
      const loc = player.location;
      const zone = evaluateWorldPosition(dim.id, loc, config);
      if (!zone.enabled || zone.distanceToEdge > activationDistance) {
        continue;
      }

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
        maxParticles: layer.maxParticles,
        spacing: layer.spacing,
        halfSpan: layer.halfSpan,
        rowOffsets: layer.rowOffsets,
        minY,
        maxY,
      });

      for (let p = 0; p < points.length; p++) {
        try {
          dim.spawnParticle(layer.particleId, points[p]);
        } catch {
          // Ignore unloaded/out-of-range particle spawns
        }
      }
    } catch {
      // Isolate per-player border errors
    }
  }
}

/**
 * Registers all after-events and periodic loops for Spawn Protection.
 *
 * @param {import("./stateStore.js").SpawnProtectionStateStore} stateStore
 * @param {any} config
 */
export function registerWorldLoops(stateStore, config) {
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

  // 2. Player spawn: staggered join onboarding on `initialSpawn`, disconnect recovery first,
  //    then Adventure Mode reconciliation, immediate buffs, and Phase 1 hotbar HUD if inside spawn.
  world.afterEvents.playerSpawn.subscribe((event) => {
    try {
      const player = event.player;
      if (!player || !player.isValid) {
        return;
      }

      if (event.initialSpawn === true) {
        scheduleJoinGuide(player, stateStore, config);
      }

      const rtpPending = readPlayerBoolProperty(player, PROP_RTP_PENDING);
      const spawnPending = readPlayerBoolProperty(player, PROP_SPAWN_PENDING);

      if (rtpPending || spawnPending) {
        // Hydrate in-memory pending mirror without clearing dynamic properties before recovery
        stateStore.pendingTransfers.set(player.id, { rtp: rtpPending, spawn: spawnPending });
        safeReturnToOverworldSpawn(player, stateStore, config, {
          notifyMessage: `${PREFIX_SHORT} \u00a7eRecovered interrupted teleport safely to Overworld spawn.`,
        });
        return;
      }

      const dimId = player.dimension.id;
      const zone = evaluateWorldPosition(dimId, player.location, config);
      stateStore.setZoneState(player.id, dimId, zone.inside);
      reconcilePlayerAdventureMode(player, stateStore, config, { insideZone: zone.inside });

      if (zone.inside) {
        applySpawnBuffs(player, config);
        updatePlayerActionbar(player, stateStore, config, {
          dimId,
          inZone: true,
          justEntered: true,
          justExited: false,
          distanceToExit: zone.distanceToExit,
          nowTick: system.currentTick,
          isPendingTransfer: false,
        });
      }
    } catch {
      // Isolate transient spawn errors
    }
  });

  // 3. Dimension change reconciliation, immediate buffs, and hotbar transition
  world.afterEvents.playerDimensionChange.subscribe((event) => {
    try {
      const player = event.player;
      if (!player || !player.isValid) {
        return;
      }
      if (stateStore.isTransferPending(player)) {
        return;
      }
      const prev = stateStore.zoneState.get(player.id);
      const dimId = event.toDimension?.id ?? player.dimension.id;
      const loc = event.toLocation ?? player.location;
      const zone = evaluateWorldPosition(dimId, loc, config);
      stateStore.setZoneState(player.id, dimId, zone.inside);
      reconcilePlayerAdventureMode(player, stateStore, config, { insideZone: zone.inside });

      const nowTick = system.currentTick;
      if (zone.inside) {
        applySpawnBuffs(player, config);
        updatePlayerActionbar(player, stateStore, config, {
          dimId,
          inZone: true,
          justEntered: true,
          justExited: false,
          distanceToExit: zone.distanceToExit,
          nowTick,
          isPendingTransfer: false,
        });
      } else if (prev && prev.inZone) {
        updatePlayerActionbar(player, stateStore, config, {
          dimId,
          inZone: false,
          justEntered: false,
          justExited: true,
          distanceToExit: 0,
          nowTick,
          isPendingTransfer: false,
        });
      }
    } catch {
      // Isolate transient dimension change errors
    }
  });

  // 4. Clean up all per-player in-memory Maps/Sets and pending timers on disconnect
  world.afterEvents.playerLeave.subscribe((event) => {
    stateStore.deletePlayer(event.playerId);
  });

  // 5. Periodic player reconciliation, subtle crossing sounds, immediate enter buffs, and 3-phase Actionbar HUD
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

    for (let i = 0; i < players.length; i++) {
      const player = players[i];
      if (!player || !player.isValid) {
        continue;
      }

      try {
        const playerId = player.id;
        const dimId = player.dimension.id;
        const loc = player.location;
        const zone = evaluateWorldPosition(dimId, loc, config);
        const pending = stateStore.isTransferPending(player);

        if (pending) {
          continue;
        }

        reconcilePlayerAdventureMode(player, stateStore, config, { insideZone: zone.inside });

        const prev = stateStore.zoneState.get(playerId);
        const sameDim = Boolean(prev && prev.dimId === dimId);
        const justEntered = zone.inside && (!prev || !prev.inZone || !sameDim);
        const justExited = !zone.inside && Boolean(prev && prev.inZone && sameDim);

        if (justEntered) {
          applySpawnBuffs(player, config);
          if (sameDim) {
            try {
              player.playSound("note.chime", { volume: 0.35, pitch: 1.2 });
            } catch {
              // Ignore transient sound errors
            }
          }
        } else if (justExited) {
          try {
            player.playSound("note.pling", { volume: 0.35, pitch: 0.9 });
          } catch {
            // Ignore transient sound errors
          }
        }

        stateStore.setZoneState(playerId, dimId, zone.inside);

        updatePlayerActionbar(player, stateStore, config, {
          dimId,
          inZone: zone.inside,
          justEntered,
          justExited,
          distanceToExit: zone.distanceToExit,
          nowTick,
          isPendingTransfer: false,
        });
      } catch {
        // Isolate per-player tick errors
      }
    }
  }, PLAYER_TICK_INTERVAL);

  // 6. Dual-layer visual border walls:
  //    - Primary paired PBR RP wall (`ishisp:border_marker`, 8-tick pulse, <= 24/player)
  //    - Optional low-cost vanilla fallback (`minecraft:rising_border_dust_particle`, 12-tick pulse, <= 8/player)
  if (config?.visualBorder?.enabled) {
    const vb = config.visualBorder;
    const primaryInterval = Math.max(4, Math.floor(vb.primaryIntervalTicks ?? 8));
    const primaryLayer = {
      particleId: vb.particleId ?? "ishisp:border_marker",
      maxParticles: vb.primaryMaxParticles ?? 24,
      spacing: vb.primarySpacing ?? 2.0,
      halfSpan: vb.primaryHalfSpan ?? 8,
      rowOffsets: vb.primaryRowOffsets ?? [1.0, 2.6],
    };

    system.runInterval(() => {
      emitBorderWallPulse(config, primaryLayer);
    }, primaryInterval);

    if (vb.dualFallbackEnabled !== false) {
      const fallbackInterval = Math.max(6, Math.floor(vb.fallbackIntervalTicks ?? 12));
      const fallbackLayer = {
        particleId: vb.fallbackParticleId ?? "minecraft:rising_border_dust_particle",
        maxParticles: vb.fallbackMaxParticles ?? 8,
        spacing: vb.fallbackSpacing ?? 4.0,
        halfSpan: vb.fallbackHalfSpan ?? 8,
        rowOffsets: vb.fallbackRowOffsets ?? [1.6],
      };

      system.runInterval(() => {
        emitBorderWallPulse(config, fallbackLayer);
      }, fallbackInterval);
    }
  }

  // 7. Non-destructive rolling spawn buff refresh (every 20s / 400 ticks -> 30s / 600-tick duration; natural fade on exit)
  if (config?.buffs?.enabled) {
    const buffInterval = Math.max(20, Math.floor(config.buffs.refreshIntervalTicks ?? 400));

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
          applySpawnBuffs(player, config);
        } catch {
          // Isolate per-player buff errors
        }
      }
    }, buffInterval);
  }

  // 8. TPS-safe hostile mob walk-in sweep (only around players inside or within sweepRadius)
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
