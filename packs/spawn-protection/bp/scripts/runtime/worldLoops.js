/**
 * Runtime lifecycle listeners and periodic loops:
 * - Disconnect recovery (`sp:rtp_pending` / `sp:spawn_pending` on `playerSpawn`)
 * - Staggered 2-part join onboarding guide strictly on `initialSpawn` (80t / 120t)
 * - Case-insensitive Adventure Mode reconciliation & subtle crossing sounds
 * - 3-phase hotbar (`setActionBar`) HUD (`Spawn Protected` -> `Border: <dist>m` -> `Wilderness | Building Enabled`)
 * - Demand-driven global 20s (`400`-tick) spawn-buff loop with instant `30s` (`600`-tick)
 *   on-enter buffs, `20s` border-bounce throttling, milk-missing bypass, and `<= 420`-tick refresh threshold
 * - Dual-layer high-visibility border wall grid (paired PBR RP `ishisp:border_marker` @ 10t
 *   + vanilla fallback @ 14t) with empty-border early-exit
 * - Hostile mob spawn removal & TPS-safe walk-in sweep with empty-zone early-exit (using `entity.remove()`)
 * - Complete per-player cleanup (Maps/Sets + pending timers) on `playerLeave`
 */

import { Player, system, world } from "@minecraft/server";
import {
  PREFIX_SHORT,
  evaluateActionbarHud,
  formatJoinGuidePart1,
  formatJoinGuidePart2,
  shouldApplyRollingBuff,
  shouldGrantEntryBuffs,
  shouldRefreshSpawnBuff,
} from "../core/protectionRules.js";
import {
  HOSTILE_SWEEP_MERGE_DISTANCE,
  OVERWORLD_ID,
  clusterPlayersZeroMiss,
  computeBorderParticlePoints,
} from "../core/zoneMath.js";
import { safeRemoveTickingArea, safeReturnToOverworldSpawn } from "./safeTeleport.js";
import {
  PROP_RTP_PENDING,
  PROP_SPAWN_PENDING,
  evaluateWorldPosition,
  isPlayerBuffEligible,
  readPlayerBoolProperty,
  reconcilePlayerAdventureMode,
} from "./stateStore.js";

const PLAYER_TICK_INTERVAL = 5;

const EXTRA_HOSTILE_ENTITY_IDS = new Set([
  "minecraft:sulfur_cube",
  "minecraft:sulfur_cube_archetype_cold",
]);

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
    const isMonster =
      (tf && typeof tf.hasTypeFamily === "function" && tf.hasTypeFamily("monster") === true) ||
      EXTRA_HOSTILE_ENTITY_IDS.has(entity.typeId);
    if (!isMonster) {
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
 * Checks whether a player currently holds every configured spawn buff at or above
 * its target amplifier with positive remaining duration.
 *
 * @param {import("@minecraft/server").Player} player
 * @param {any} config
 * @returns {boolean}
 */
function playerHasAllSpawnBuffs(player, config) {
  const effects = Array.isArray(config?.buffs?.effects) ? config.buffs.effects : [];
  if (effects.length === 0) {
    return true;
  }
  for (let e = 0; e < effects.length; e++) {
    const spec = effects[e];
    try {
      const existing = player.getEffect(spec.id);
      if (
        !existing ||
        typeof existing.duration !== "number" ||
        existing.duration <= 0 ||
        (typeof existing.amplifier === "number" && existing.amplifier < spec.amplifier)
      ) {
        return false;
      }
    } catch {
      return false;
    }
  }
  return true;
}

/**
 * Applies non-destructive rolling spawn buffs to a buff-eligible (`Survival` or `Adventure`,
 * including Survival Operators and allowed builders; skips ONLY `Creative` and `Spectator`).
 * When `isRefresh` is true (global 400-tick loop), uses `shouldRefreshSpawnBuff`
 * (`<= 420` ticks remaining or missing, preserving stronger amplifiers).
 * On zone entry (`isRefresh: false`), uses `shouldApplyRollingBuff` so stronger
 * or `> 600`-tick effects are never overwritten.
 *
 * @param {import("@minecraft/server").Player} player
 * @param {any} config
 * @param {{ isRefresh?: boolean }} [options]
 */
export function applySpawnBuffs(player, config, options = {}) {
  if (!config?.buffs?.enabled || !player || !player.isValid) {
    return;
  }
  if (!isPlayerBuffEligible(player)) {
    return;
  }
  const buffDuration = Math.max(20, Math.floor(config.buffs.durationTicks ?? 600));
  const refreshThresholdTicks = Math.max(20, Math.floor(config.buffs.refreshThresholdTicks ?? 420));
  const showParticles = Boolean(config.buffs.showParticles);
  const effects = Array.isArray(config.buffs.effects) ? config.buffs.effects : [];
  const isRefresh = options.isRefresh === true;

  for (let e = 0; e < effects.length; e++) {
    const spec = effects[e];
    try {
      const existing = player.getEffect(spec.id);
      const shouldApply = isRefresh
        ? shouldRefreshSpawnBuff({
            existingAmplifier: existing?.amplifier ?? null,
            existingDuration: existing?.duration ?? null,
            desiredAmplifier: spec.amplifier,
            refreshThresholdTicks,
          })
        : shouldApplyRollingBuff(existing, spec.amplifier, buffDuration);
      if (!shouldApply) {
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

  const firstDelay = Math.max(1, Math.floor(config.joinGuide.firstDelayTicks ?? 80));
  const secondDelay = Math.max(firstDelay + 1, Math.floor(config.joinGuide.secondDelayTicks ?? 120));
  const overworldRadius = config?.dimensions?.[OVERWORLD_ID]?.radius ?? 500;

  const h1 = system.runTimeout(() => {
    if (!player.isValid) {
      return;
    }
    try {
      const liveCfg = stateStore?.config ?? config;
      if (!evaluateWorldPosition(player.dimension.id, player.location, liveCfg).inside) {
        return;
      }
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
      const liveCfg = stateStore?.config ?? config;
      if (!evaluateWorldPosition(player.dimension.id, player.location, liveCfg).inside) {
        return;
      }
      player.sendMessage(formatJoinGuidePart2());
    } catch {
      // Ignore transient chat errors
    }
  }, secondDelay);

  stateStore.addJoinGuideHandle(playerId, h1);
  stateStore.addJoinGuideHandle(playerId, h2);
}

/**
 * Resolves the configured visual border trigger distance.
 *
 * @param {any} config
 * @returns {number}
 */
function getBorderViewDistance(config) {
  const vb = config?.visualBorder;
  return vb?.viewDistance ?? vb?.activationDistance ?? 12;
}

/**
 * Updates `stateStore.nearBorderPlayerIds` for a player from an already-evaluated zone.
 *
 * @param {import("./stateStore.js").SpawnProtectionStateStore} stateStore
 * @param {string} playerId
 * @param {{ enabled: boolean, distanceToEdge: number }} zone
 * @param {number} viewDistance
 */
function syncNearBorderState(stateStore, playerId, zone, viewDistance) {
  if (zone.enabled && zone.distanceToEdge <= viewDistance) {
    stateStore.nearBorderPlayerIds.add(playerId);
  } else {
    stateStore.nearBorderPlayerIds.delete(playerId);
  }
}

/**
 * Spawns one pulse of border wall particles for online players within `viewDistance`.
 * Early-exits immediately in O(1) when no player is near any enabled border.
 *
 * @param {import("./stateStore.js").SpawnProtectionStateStore} stateStore
 * @param {any} config
 * @param {{
 *   particleId: string,
 *   maxParticles: number,
 *   spacing: number,
 *   halfSpan: number,
 *   rowOffsets: readonly number[]
 * }} layer
 */
function emitBorderWallPulse(stateStore, config, layer) {
  const liveConfig = stateStore?.config ?? config;
  if (!liveConfig?.visualBorder?.enabled || stateStore.nearBorderPlayerIds.size === 0) {
    return;
  }

  let players;
  try {
    players = world.getAllPlayers();
  } catch {
    return;
  }
  if (players.length === 0) {
    stateStore.nearBorderPlayerIds.clear();
    return;
  }

  const viewDistance = getBorderViewDistance(liveConfig);

  for (let i = 0; i < players.length; i++) {
    const player = players[i];
    if (!player || !player.isValid || !stateStore.nearBorderPlayerIds.has(player.id)) {
      continue;
    }
    try {
      const dim = player.dimension;
      const loc = player.location;
      const zone = evaluateWorldPosition(dim.id, loc, liveConfig);
      if (!zone.enabled || zone.distanceToEdge > viewDistance) {
        stateStore.nearBorderPlayerIds.delete(player.id);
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
        viewDistance,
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
  const getConfig = () => stateStore?.config ?? config;
  const buffIntervalTicks = Math.max(20, Math.floor(getConfig()?.buffs?.refreshIntervalTicks ?? 400));

  /** @type {number | null} */
  let buffIntervalId = null;

  function stopBuffLoopIfEmpty(force = false) {
    if ((force || stateStore.insideSpawnPlayerIds.size === 0) && buffIntervalId !== null) {
      try {
        system.clearRun(buffIntervalId);
      } catch {
        // Ignore already-cleared handles
      }
      buffIntervalId = null;
    }
  }

  function ensureBuffLoopRunning() {
    const liveConfig = getConfig();
    if (!liveConfig?.buffs?.enabled || buffIntervalId !== null) {
      return;
    }
    if (stateStore.insideSpawnPlayerIds.size === 0) {
      return;
    }

    buffIntervalId = system.runInterval(() => {
      const cfg = getConfig();
      if (!cfg?.buffs?.enabled) {
        stopBuffLoopIfEmpty(true);
        return;
      }
      if (stateStore.insideSpawnPlayerIds.size === 0) {
        stopBuffLoopIfEmpty();
        return;
      }

      let players;
      try {
        players = world.getAllPlayers();
      } catch {
        return;
      }
      if (players.length === 0) {
        stateStore.insideSpawnPlayerIds.clear();
        stopBuffLoopIfEmpty();
        return;
      }

      const seenOnlineIds = new Set();
      for (let i = 0; i < players.length; i++) {
        const player = players[i];
        if (!player || !player.isValid) {
          continue;
        }
        const playerId = player.id;
        seenOnlineIds.add(playerId);
        if (!stateStore.insideSpawnPlayerIds.has(playerId)) {
          continue;
        }
        try {
          if (stateStore.isTransferPending(player)) {
            continue;
          }
          if (!isPlayerBuffEligible(player)) {
            stateStore.insideSpawnPlayerIds.delete(playerId);
            continue;
          }
          const zone = evaluateWorldPosition(player.dimension.id, player.location, cfg);
          if (!zone.inside) {
            stateStore.insideSpawnPlayerIds.delete(playerId);
            continue;
          }
          applySpawnBuffs(player, cfg, { isRefresh: true });
        } catch {
          // Isolate per-player buff errors
        }
      }

      for (const trackedId of stateStore.insideSpawnPlayerIds) {
        if (!seenOnlineIds.has(trackedId)) {
          stateStore.insideSpawnPlayerIds.delete(trackedId);
        }
      }
      stopBuffLoopIfEmpty();
    }, buffIntervalTicks);
  }

  /**
   * Handles a buff-eligible player entering an enabled spawn zone:
   * grants instant 30s buffs (subject to 20s bounce throttle & milk-missing bypass),
   * adds the player to `insideSpawnPlayerIds`, and starts the single global 400-tick
   * buff loop on demand.
   *
   * @param {import("@minecraft/server").Player} player
   * @param {number} nowTick
   */
  function trackPlayerEnterSpawn(player, nowTick) {
    if (!player || !player.isValid) {
      return;
    }
    const playerId = player.id;
    if (!isPlayerBuffEligible(player)) {
      if (stateStore.insideSpawnPlayerIds.delete(playerId)) {
        stopBuffLoopIfEmpty();
      }
      return;
    }

    const liveConfig = getConfig();
    if (liveConfig?.buffs?.enabled) {
      const entryCooldownTicks = Math.max(0, Math.floor(liveConfig.buffs.entryCooldownTicks ?? 400));
      const allowEntryBuffs = shouldGrantEntryBuffs({
        currentTick: nowTick,
        lastEntryBuffTick: stateStore.lastEntryBuffTick.get(playerId) ?? null,
        cooldownTicks: entryCooldownTicks,
        hasAllSpawnBuffs: playerHasAllSpawnBuffs(player, liveConfig),
      });
      if (allowEntryBuffs) {
        applySpawnBuffs(player, liveConfig, { isRefresh: false });
        stateStore.lastEntryBuffTick.set(playerId, nowTick);
      }
    }

    stateStore.insideSpawnPlayerIds.add(playerId);
    ensureBuffLoopRunning();
  }

  /**
   * Removes a player from `insideSpawnPlayerIds` and stops the global buff loop
   * immediately when the last tracked player leaves spawn. Never strips active buffs.
   *
   * @param {string} playerId
   */
  function trackPlayerLeaveSpawn(playerId) {
    if (stateStore.insideSpawnPlayerIds.delete(playerId)) {
      stopBuffLoopIfEmpty();
    }
  }

  /**
   * Reconciles all online players immediately when live config or allowed builders change
   * via `/sp:toggle`, `/sp:set`, `/sp:center`, or `/sp:allow`.
   */
  function reconcileAllOnlinePlayers() {
    const liveConfig = getConfig();
    if (!liveConfig?.buffs?.enabled) {
      stopBuffLoopIfEmpty(true);
    }
    if (!liveConfig?.visualBorder?.enabled) {
      stateStore.nearBorderPlayerIds.clear();
    }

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
    const borderViewDistance = getBorderViewDistance(liveConfig);

    for (let i = 0; i < players.length; i++) {
      const player = players[i];
      if (!player || !player.isValid) {
        continue;
      }
      try {
        if (stateStore.isTransferPending(player)) {
          continue;
        }
        const playerId = player.id;
        const dimId = player.dimension.id;
        const loc = player.location;
        const zone = evaluateWorldPosition(dimId, loc, liveConfig);

        if (liveConfig?.visualBorder?.enabled) {
          syncNearBorderState(stateStore, playerId, zone, borderViewDistance);
        } else {
          stateStore.nearBorderPlayerIds.delete(playerId);
        }

        reconcilePlayerAdventureMode(player, stateStore, liveConfig, { insideZone: zone.inside });
        stateStore.setZoneState(playerId, dimId, zone.inside);

        if (zone.inside) {
          stateStore.activeZonePlayerIds.add(playerId);
          if (liveConfig?.buffs?.enabled) {
            trackPlayerEnterSpawn(player, nowTick);
          } else {
            trackPlayerLeaveSpawn(playerId);
          }
        } else {
          stateStore.activeZonePlayerIds.delete(playerId);
          trackPlayerLeaveSpawn(playerId);
        }
      } catch {
        // Isolate per-player reconciliation errors
      }
    }
  }

  stateStore.onConfigChanged = reconcileAllOnlinePlayers;
  stateStore.onRemoveTickingArea = safeRemoveTickingArea;

  stateStore.onPlayerZoneSync = (player, _dimId, zone, nowTick) => {
    if (!player || !player.isValid) {
      return;
    }
    const liveConfig = getConfig();
    const playerId = player.id;
    if (liveConfig?.visualBorder?.enabled) {
      syncNearBorderState(stateStore, playerId, zone, getBorderViewDistance(liveConfig));
    } else {
      stateStore.nearBorderPlayerIds.delete(playerId);
    }
    if (zone.inside) {
      stateStore.activeZonePlayerIds.add(playerId);
      trackPlayerEnterSpawn(player, nowTick);
    } else {
      stateStore.activeZonePlayerIds.delete(playerId);
      trackPlayerLeaveSpawn(playerId);
    }
  };

  // 1. Immediate hostile mob spawn removal inside enabled protected zones (zero drops)
  world.afterEvents.entitySpawn.subscribe((event) => {
    const liveConfig = getConfig();
    if (!liveConfig?.hostileMobs?.enabled) {
      return;
    }
    try {
      const entity = event.entity;
      if (!isRemovableHostileMob(entity, Boolean(liveConfig.hostileMobs.preserveNamedMobs))) {
        return;
      }
      const zone = evaluateWorldPosition(entity.dimension.id, entity.location, liveConfig);
      if (zone.inside) {
        entity.remove();
      }
    } catch {
      // Ignore transient spawn/despawn races
    }
  });

  // 2. Player spawn: disconnect recovery first, then Adventure Mode reconciliation,
  //    immediate buffs, Phase 1 hotbar HUD, and staggered join onboarding strictly
  //    when `initialSpawn === true` AND inside a protected zone (`SessionWelcomeTracker`).
  world.afterEvents.playerSpawn.subscribe((event) => {
    try {
      const player = event.player;
      if (!player || !player.isValid) {
        return;
      }

      const liveConfig = getConfig();
      ensureActiveLoopsRunning();

      const rtpPending = readPlayerBoolProperty(player, PROP_RTP_PENDING);
      const spawnPending = readPlayerBoolProperty(player, PROP_SPAWN_PENDING);

      if (rtpPending || spawnPending) {
        // Hydrate in-memory pending mirror without clearing dynamic properties before recovery
        stateStore.pendingTransfers.set(player.id, { rtp: rtpPending, spawn: spawnPending });
        safeReturnToOverworldSpawn(player, stateStore, liveConfig, {
          notifyMessage: `${PREFIX_SHORT} \u00a7eRecovered interrupted teleport safely to Overworld spawn.`,
        });
        return;
      }

      const dimId = player.dimension.id;
      const zone = evaluateWorldPosition(dimId, player.location, liveConfig);
      stateStore.setZoneState(player.id, dimId, zone.inside);
      if (liveConfig?.visualBorder?.enabled) {
        syncNearBorderState(stateStore, player.id, zone, getBorderViewDistance(liveConfig));
      } else {
        stateStore.nearBorderPlayerIds.delete(player.id);
      }
      reconcilePlayerAdventureMode(player, stateStore, liveConfig, { insideZone: zone.inside });

      const nowTick = system.currentTick;
      if (zone.inside) {
        if (
          event.initialSpawn === true &&
          stateStore.sessionWelcome.tryConsumeWelcome(player.id, zone.inside)
        ) {
          scheduleJoinGuide(player, stateStore, liveConfig);
        }
        stateStore.activeZonePlayerIds.add(player.id);
        trackPlayerEnterSpawn(player, nowTick);
        updatePlayerActionbar(player, stateStore, liveConfig, {
          dimId,
          inZone: true,
          justEntered: true,
          justExited: false,
          distanceToExit: zone.distanceToExit,
          nowTick,
          isPendingTransfer: false,
        });
      } else {
        stateStore.activeZonePlayerIds.delete(player.id);
        trackPlayerLeaveSpawn(player.id);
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
      const liveConfig = getConfig();
      const prev = stateStore.zoneState.get(player.id);
      const dimId = event.toDimension?.id ?? player.dimension.id;
      const loc = event.toLocation ?? player.location;
      const zone = evaluateWorldPosition(dimId, loc, liveConfig);
      stateStore.setZoneState(player.id, dimId, zone.inside);
      if (liveConfig?.visualBorder?.enabled) {
        syncNearBorderState(stateStore, player.id, zone, getBorderViewDistance(liveConfig));
      } else {
        stateStore.nearBorderPlayerIds.delete(player.id);
      }
      reconcilePlayerAdventureMode(player, stateStore, liveConfig, { insideZone: zone.inside });

      const nowTick = system.currentTick;
      if (zone.inside) {
        stateStore.activeZonePlayerIds.add(player.id);
        trackPlayerEnterSpawn(player, nowTick);
        updatePlayerActionbar(player, stateStore, liveConfig, {
          dimId,
          inZone: true,
          justEntered: true,
          justExited: false,
          distanceToExit: zone.distanceToExit,
          nowTick,
          isPendingTransfer: false,
        });
      } else {
        stateStore.activeZonePlayerIds.delete(player.id);
        trackPlayerLeaveSpawn(player.id);
        if (prev && prev.inZone) {
          updatePlayerActionbar(player, stateStore, liveConfig, {
            dimId,
            inZone: false,
            justEntered: false,
            justExited: true,
            distanceToExit: 0,
            nowTick,
            isPendingTransfer: false,
          });
        }
      }
    } catch {
      // Isolate transient dimension change errors
    }
  });

  // 4. Clean up all per-player in-memory Maps/Sets and pending timers on disconnect,
  //    and put all periodic loops cleanly to sleep when 0 players remain online.
  world.afterEvents.playerLeave.subscribe((event) => {
    stateStore.deletePlayer(event.playerId);
    stopBuffLoopIfEmpty();
    system.run(() => {
      let remaining = 0;
      try {
        remaining = world.getAllPlayers().length;
      } catch {
        return;
      }
      if (remaining === 0) {
        stopActiveLoopsIfEmpty();
      }
    });
  });

  // Static loop cadences & particle layer specs (enabled flags are read live from getConfig())
  const initVb = getConfig()?.visualBorder;
  const primaryInterval = Math.max(4, Math.floor(initVb?.intervalTicks ?? initVb?.primaryIntervalTicks ?? 20));
  const primaryLayer = {
    particleId: initVb?.particleId ?? "ishisp:border_marker",
    maxParticles: initVb?.primaryMaxParticles ?? 36,
    spacing: initVb?.primarySpacing ?? 3.0,
    halfSpan: initVb?.primaryHalfSpan ?? 14,
    rowOffsets: initVb?.primaryRowOffsets ?? [0.5, 2.8, 5.1],
  };
  const fallbackBorderEnabled = Boolean(initVb?.dualFallbackEnabled === true);
  const fallbackInterval = Math.max(6, Math.floor(initVb?.fallbackIntervalTicks ?? 14));
  const fallbackLayer = fallbackBorderEnabled
    ? {
        particleId: initVb?.fallbackParticleId ?? "minecraft:rising_border_dust_particle",
        maxParticles: initVb?.fallbackMaxParticles ?? 16,
        spacing: initVb?.fallbackSpacing ?? 4.0,
        halfSpan: initVb?.fallbackHalfSpan ?? 12,
        rowOffsets: initVb?.fallbackRowOffsets ?? [1.0, 3.5],
      }
    : null;

  const initHostile = getConfig()?.hostileMobs;
  const sweepInterval = Math.max(10, Math.floor(initHostile?.sweepIntervalTicks ?? 40));

  /** @type {number | null} */
  let playerPollIntervalId = null;
  /** @type {number | null} */
  let primaryBorderIntervalId = null;
  /** @type {number | null} */
  let fallbackBorderIntervalId = null;
  /** @type {number | null} */
  let hostileSweepIntervalId = null;

  function clearHandle(handle) {
    if (handle !== null) {
      try {
        system.clearRun(handle);
      } catch {
        // Ignore already-cleared handles
      }
    }
    return null;
  }

  function stopActiveLoopsIfEmpty() {
    stateStore.insideSpawnPlayerIds.clear();
    stateStore.activeZonePlayerIds.clear();
    stateStore.nearBorderPlayerIds.clear();
    stopBuffLoopIfEmpty(true);
    playerPollIntervalId = clearHandle(playerPollIntervalId);
    primaryBorderIntervalId = clearHandle(primaryBorderIntervalId);
    fallbackBorderIntervalId = clearHandle(fallbackBorderIntervalId);
    hostileSweepIntervalId = clearHandle(hostileSweepIntervalId);
  }

  function ensureActiveLoopsRunning() {
    // 5. Periodic player reconciliation, subtle crossing sounds, immediate enter buffs, and 3-phase Actionbar HUD
    if (playerPollIntervalId === null) {
      playerPollIntervalId = system.runInterval(() => {
        let players;
        try {
          players = world.getAllPlayers();
        } catch {
          return;
        }
        if (players.length === 0) {
          stopActiveLoopsIfEmpty();
          return;
        }

        const liveConfig = getConfig();
        const borderViewDistance = getBorderViewDistance(liveConfig);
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
            const zone = evaluateWorldPosition(dimId, loc, liveConfig);
            const pending = stateStore.isTransferPending(player);

            if (pending) {
              continue;
            }

            if (liveConfig?.visualBorder?.enabled) {
              syncNearBorderState(stateStore, playerId, zone, borderViewDistance);
            } else {
              stateStore.nearBorderPlayerIds.delete(playerId);
            }
            reconcilePlayerAdventureMode(player, stateStore, liveConfig, { insideZone: zone.inside });

            const prev = stateStore.zoneState.get(playerId);
            const sameDim = Boolean(prev && prev.dimId === dimId);
            const justEntered = zone.inside && (!prev || !prev.inZone || !sameDim);
            const justExited = !zone.inside && Boolean(prev && prev.inZone && sameDim);

            if (justEntered) {
              stateStore.activeZonePlayerIds.add(playerId);
              trackPlayerEnterSpawn(player, nowTick);
              if (sameDim) {
                try {
                  player.playSound("note.chime", { volume: 0.35, pitch: 1.2 });
                } catch {
                  // Ignore transient sound errors
                }
              }
            } else if (zone.inside) {
              stateStore.activeZonePlayerIds.add(playerId);
              // Keep demand-driven membership in sync if a player switches GameMode while inside spawn
              if (!isPlayerBuffEligible(player)) {
                trackPlayerLeaveSpawn(playerId);
              } else if (liveConfig?.buffs?.enabled && !stateStore.insideSpawnPlayerIds.has(playerId)) {
                trackPlayerEnterSpawn(player, nowTick);
              }
            } else {
              stateStore.activeZonePlayerIds.delete(playerId);
              trackPlayerLeaveSpawn(playerId);
              if (justExited) {
                try {
                  player.playSound("note.pling", { volume: 0.35, pitch: 0.9 });
                } catch {
                  // Ignore transient sound errors
                }
              }
            }

            stateStore.setZoneState(playerId, dimId, zone.inside);

            updatePlayerActionbar(player, stateStore, liveConfig, {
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
    }

    // 6. Calm visual border wall (O(1) early-exit when disabled or no player is within viewDistance)
    if (primaryBorderIntervalId === null) {
      primaryBorderIntervalId = system.runInterval(() => {
        emitBorderWallPulse(stateStore, getConfig(), primaryLayer);
      }, primaryInterval);
    }

    if (fallbackBorderEnabled && fallbackLayer && fallbackBorderIntervalId === null) {
      fallbackBorderIntervalId = system.runInterval(() => {
        emitBorderWallPulse(stateStore, getConfig(), fallbackLayer);
      }, fallbackInterval);
    }

    // 7. TPS-safe hostile mob walk-in sweep with zero-miss player clustering
    if (hostileSweepIntervalId === null) {
      hostileSweepIntervalId = system.runInterval(() => {
        const liveConfig = getConfig();
        if (!liveConfig?.hostileMobs?.enabled || stateStore.activeZonePlayerIds.size === 0) {
          return;
        }

        let players;
        try {
          players = world.getAllPlayers();
        } catch {
          return;
        }
        if (players.length === 0) {
          stopActiveLoopsIfEmpty();
          return;
        }

        const sweepRadius = Math.max(8, Number(liveConfig.hostileMobs.sweepRadius) || 64);
        const preserveNamedMobs = Boolean(liveConfig.hostileMobs.preserveNamedMobs);

        const eligiblePlayers = [];
        for (let i = 0; i < players.length; i++) {
          const player = players[i];
          if (!player || !player.isValid) {
            continue;
          }
          try {
            const dim = player.dimension;
            const dimId = dim.id;
            const loc = player.location;
            const zone = evaluateWorldPosition(dimId, loc, liveConfig);
            if (!zone.enabled || zone.distance > zone.radius + sweepRadius) {
              continue;
            }
            eligiblePlayers.push({ dim, dimId, x: loc.x, y: loc.y, z: loc.z });
          } catch {
            // Isolate per-player position errors
          }
        }

        if (eligiblePlayers.length === 0) {
          return;
        }

        const clusters = clusterPlayersZeroMiss(eligiblePlayers, HOSTILE_SWEEP_MERGE_DISTANCE);
        const seenEntityIds = new Set();

        for (let c = 0; c < clusters.length; c++) {
          const cluster = clusters[c];
          const dim = cluster.anchor.dim;
          const dimId = cluster.anchor.dimId;
          const queryRadius = sweepRadius + Math.ceil(cluster.maxOffset);
          try {
            const monsters = dim.getEntities({
              families: ["monster"],
              location: { x: cluster.anchor.x, y: cluster.anchor.y, z: cluster.anchor.z },
              maxDistance: queryRadius,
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
              if (evaluateWorldPosition(dimId, mob.location, liveConfig).inside) {
                try {
                  mob.remove();
                } catch {
                  // Ignore concurrent despawn
                }
              }
            }
          } catch {
            // Isolate per-cluster sweep errors
          }
        }
      }, sweepInterval);
    }
  }

  // Wake immediately on worldLoad if players are already present (e.g. /reload)
  try {
    if (world.getAllPlayers().length > 0) {
      ensureActiveLoopsRunning();
    }
  } catch {
    ensureActiveLoopsRunning();
  }
}
