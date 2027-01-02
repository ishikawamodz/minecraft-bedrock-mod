import { system, world } from "@minecraft/server";
import { isSpectatorGameMode, shouldShowPlayerHealth } from "../core/entityFilter.js";
import { formatStyledHealthLine } from "../core/healthFormat.js";
import { composePlayerNameTag } from "../core/nameTagCodec.js";
import { isEntityInvisible, isPlayerSpectator, readEntityHealth } from "./healthReader.js";

const CROUCH_POLL_INTERVAL_TICKS = 2;
const INVIS_POLL_INTERVAL_TICKS = 10;
const RECONCILE_INTERVAL_TICKS = 40;

/**
 * Creates the Player NameTag controller managing standing, crouching, invisibility,
 * and Spectator visibility using diff-only `player.nameTag` updates and a demand-driven
 * 2-tick poll loop that sleeps cleanly via `clearRun` when 0 players are online.
 *
 * @param {{ systemApi?: any, worldApi?: any }} [deps]
 */
export function createPlayerController({ systemApi = system, worldApi = world } = {}) {
  let started = false;
  /** @type {number | null} */
  let pollIntervalId = null;
  let pollTicks = 0;
  /** @type {Map<string, { lastSneaking: boolean, wasInvisible: boolean }>} */
  const playerState = new Map();

  function stopPollLoopIfIdle() {
    if (pollIntervalId !== null) {
      try {
        systemApi.clearRun(pollIntervalId);
      } catch {
        // Ignore already-cleared interval handles
      }
      pollIntervalId = null;
    }
  }

  function ensurePollLoopRunning() {
    if (pollIntervalId === null) {
      pollIntervalId = systemApi.runInterval(() => {
        pollTicks += CROUCH_POLL_INTERVAL_TICKS;
        pollPlayersTick(pollTicks);
      }, CROUCH_POLL_INTERVAL_TICKS);
    }
  }

  function hasOnlinePlayers() {
    try {
      const players = worldApi.getAllPlayers();
      return Array.isArray(players) && players.length > 0;
    } catch {
      return false;
    }
  }

  /**
   * Synchronizes a single player's nameTag with their current health and visibility state.
   *
   * @param {any} player
   * @param {{ currentHealth?: number, gameMode?: unknown }} [overrides]
   */
  function syncPlayer(player, overrides = {}) {
    if (!player || !player.isValid) {
      return;
    }

    const health = readEntityHealth(player);
    const currentHealth =
      overrides.currentHealth !== undefined && Number.isFinite(overrides.currentHealth)
        ? overrides.currentHealth
        : (health?.current ?? 0);
    const maxHealth = health?.max ?? 0;

    const isSpectator =
      overrides.gameMode !== undefined
        ? isSpectatorGameMode(overrides.gameMode)
        : isPlayerSpectator(player);
    const isInvisible = isEntityInvisible(player);
    const isSneaking = Boolean(player.isSneaking);

    playerState.set(player.id, { lastSneaking: isSneaking, wasInvisible: isInvisible });

    const show = shouldShowPlayerHealth({
      isSneaking,
      isInvisible,
      isSpectator,
      currentHealth,
      maxHealth,
    });

    const healthLine = show ? formatStyledHealthLine(currentHealth, maxHealth) : "";
    const currentTag = typeof player.nameTag === "string" ? player.nameTag : "";
    const desired = composePlayerNameTag({
      currentTag,
      playerName: player.name,
      healthLine,
    });

    if (desired !== player.nameTag) {
      try {
        player.nameTag = desired;
      } catch {
        // Ignore if player unloaded or disconnected mid-tick
      }
    }
  }

  /**
   * Synchronizes all currently connected players.
   */
  function syncAllPlayers() {
    let players;
    try {
      players = worldApi.getAllPlayers();
    } catch {
      return;
    }

    for (const player of players) {
      syncPlayer(player);
    }
  }

  /**
   * Returns true if any tracked player is currently marked `wasInvisible`.
   */
  function hasAnyInvisiblePlayer() {
    for (const state of playerState.values()) {
      if (state.wasInvisible) {
        return true;
      }
    }
    return false;
  }

  /**
   * Consolidated 2-tick player poll with a single `world.getAllPlayers()` call,
   * demand-driven 0-player sleep, 10-tick invisibility-expiry check (only when
   * any player is invisible), and 40-tick full reconciliation.
   *
   * @param {number} elapsedTicks
   */
  function pollPlayersTick(elapsedTicks) {
    let players;
    try {
      players = worldApi.getAllPlayers();
    } catch {
      return;
    }
    if (!players || players.length === 0) {
      if (playerState.size > 0) {
        playerState.clear();
      }
      stopPollLoopIfIdle();
      return;
    }

    if (elapsedTicks % RECONCILE_INTERVAL_TICKS === 0) {
      for (const player of players) {
        syncPlayer(player);
      }
      return;
    }

    const checkInvis =
      elapsedTicks % INVIS_POLL_INTERVAL_TICKS === 0 && hasAnyInvisiblePlayer();

    for (const player of players) {
      if (!player || !player.isValid) {
        continue;
      }
      const isSneaking = Boolean(player.isSneaking);
      const state = playerState.get(player.id);
      if (!state || state.lastSneaking !== isSneaking) {
        syncPlayer(player);
        continue;
      }
      if (checkInvis && state.wasInvisible && !isEntityInvisible(player)) {
        syncPlayer(player);
      }
    }
  }

  /**
   * Starts player event subscriptions and wakes the consolidated 2-tick poll interval
   * on demand whenever players are online.
   */
  function start() {
    if (started) {
      return;
    }
    started = true;

    syncAllPlayers();
    if (hasOnlinePlayers()) {
      ensurePollLoopRunning();
    }

    worldApi.afterEvents.playerSpawn.subscribe((event) => {
      syncPlayer(event.player);
      ensurePollLoopRunning();
    });

    worldApi.afterEvents.playerLeave.subscribe((event) => {
      if (event && typeof event.playerId === "string") {
        playerState.delete(event.playerId);
      }
      if (!hasOnlinePlayers()) {
        playerState.clear();
        stopPollLoopIfIdle();
      }
    });

    worldApi.afterEvents.entityHealthChanged.subscribe((event) => {
      const entity = event.entity;
      if (entity && entity.isValid && entity.typeId === "minecraft:player") {
        syncPlayer(entity, { currentHealth: event.newValue });
      }
    });

    worldApi.afterEvents.playerGameModeChange.subscribe((event) => {
      syncPlayer(event.player, { gameMode: event.toGameMode });
    });

    worldApi.afterEvents.effectAdd.subscribe((event) => {
      const entity = event.entity;
      if (entity && entity.isValid && entity.typeId === "minecraft:player") {
        syncPlayer(entity);
      }
    });

    worldApi.afterEvents.entityDie.subscribe((event) => {
      const entity = event.deadEntity;
      if (entity && entity.isValid && entity.typeId === "minecraft:player") {
        syncPlayer(entity, { currentHealth: 0 });
      }
    });
  }

  return {
    start,
    syncPlayer,
    syncAllPlayers,
    pollPlayersTick,
    playerState,
    isPollRunning: () => pollIntervalId !== null,
  };
}
