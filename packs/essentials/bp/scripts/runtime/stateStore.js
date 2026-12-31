/**
 * Essentials runtime state store: DynamicProperty persistence, per-player caches,
 * safe cross-dimension teleportation, and online/offline home import helpers.
 */

import { world } from "@minecraft/server";
import {
  PREFIX,
  PROP_CONFIG_V1,
  PROP_HOMES_V1,
  PROP_IMPORTED_HOMES_V1,
  PROP_LAST_DEATH_V1,
  PROP_PREFS_V1,
  createDefaultConfig,
  createDefaultPrefs,
  deserializeConfig,
  deserializePrefs,
  serializeConfig,
  serializePrefs,
} from "../logic/config.js";
import {
  claimPendingImports,
  countPendingImports,
  deserializeHomes,
  deserializeLocation,
  deserializePendingImports,
  formatDimensionName,
  mergeImportedHomes,
  normalizeHomeName,
  normalizePlayerKey,
  sanitizeLocation,
  serializeHomes,
  serializeLocation,
  serializePendingImports,
  stageImportedHome,
} from "../logic/homeLogic.js";
import { TICKS_PER_SECOND, cleanupPlayerTpr, createTprState } from "../logic/tprLogic.js";
import { TpsTracker } from "../logic/tpsTracker.js";

/**
 * Safely sends a chat message to a player if they are still valid.
 *
 * @param {import("@minecraft/server").Player | null | undefined} player
 * @param {string} message
 */
export function safeSendMessage(player, message) {
  if (!player || !player.isValid) {
    return;
  }
  try {
    player.sendMessage(message);
  } catch {
    // Ignore transient message failures on disconnecting players
  }
}

/**
 * Formats coordinates cleanly for chat display.
 *
 * @param {{ x: number, y: number, z: number, dimensionId: string }} loc
 * @returns {string}
 */
export function formatCoords(loc) {
  const x = Math.floor(loc.x);
  const y = Math.floor(loc.y);
  const z = Math.floor(loc.z);
  return `\u00a7f${x}, ${y}, ${z} \u00a77(${formatDimensionName(loc.dimensionId)})`;
}

/**
 * Formats a compact 1-line color-coded TPS/MSPT HUD string.
 *
 * @param {{ tps20: number, tps100: number, mspt: number }} metrics
 * @returns {string}
 */
export function formatTpsHudLine(metrics) {
  const color = metrics.tps20 >= 18 ? "\u00a7a" : metrics.tps20 >= 14 ? "\u00a7e" : "\u00a7c";
  return `\u00a7bTPS: ${color}${metrics.tps20.toFixed(1)}\u00a77/\u00a7f${metrics.tps100.toFixed(1)} \u00a77| \u00a7f${metrics.mspt.toFixed(1)}ms`;
}

/**
 * Clears a previously used HUD display slot (`actionbar` or `subtitle`) for a player.
 * Must be called outside read-only custom command context (e.g. inside `system.run`).
 *
 * @param {import("@minecraft/server").Player | null | undefined} player
 * @param {"actionbar" | "subtitle" | null | undefined} prevMode
 */
export function clearTpsHudSlot(player, prevMode) {
  if (!player || !player.isValid || !prevMode) {
    return;
  }
  try {
    if (prevMode === "actionbar") {
      player.onScreenDisplay.setActionBar("");
    } else if (prevMode === "subtitle") {
      player.onScreenDisplay.setTitle(" ", {
        subtitle: "",
        fadeInDuration: 0,
        stayDuration: 0,
        fadeOutDuration: 0,
      });
    }
  } catch {
    // Ignore transient HUD errors on disconnecting players
  }
}

/**
 * Renders the live TPS HUD line to the player's chosen HUD slot.
 *
 * @param {import("@minecraft/server").Player | null | undefined} player
 * @param {"actionbar" | "subtitle"} mode
 * @param {string} line
 */
export function renderTpsHudForPlayer(player, mode, line) {
  if (!player || !player.isValid) {
    return;
  }
  try {
    if (mode === "actionbar") {
      player.onScreenDisplay.setActionBar(line);
    } else if (mode === "subtitle") {
      player.onScreenDisplay.setTitle(" ", {
        subtitle: line,
        fadeInDuration: 0,
        stayDuration: 30,
        fadeOutDuration: 5,
      });
    }
  } catch {
    // Ignore transient HUD errors on disconnecting players
  }
}

/**
 * Applies a live TPS HUD mode (`"actionbar"`, `"subtitle"`, or `null` for off),
 * clearing any previous slot cleanly before rendering the new slot.
 * Must be called inside `system.run(...)` or an async form callback.
 *
 * @param {EssentialsStateStore} stateStore
 * @param {import("@minecraft/server").Player} player
 * @param {"actionbar" | "subtitle" | null} nextMode
 * @returns {"actionbar" | "subtitle" | null}
 */
export function applyPlayerTpsHudMode(stateStore, player, nextMode) {
  if (!player || !player.isValid) {
    return null;
  }
  const normalized = nextMode === "actionbar" || nextMode === "subtitle" ? nextMode : null;
  const prevMode = stateStore.tpsHudModeByPlayer.get(player.id) ?? null;

  if (prevMode && prevMode !== normalized) {
    clearTpsHudSlot(player, prevMode);
  }

  if (normalized) {
    stateStore.tpsHudModeByPlayer.set(player.id, normalized);
    renderTpsHudForPlayer(player, normalized, formatTpsHudLine(stateStore.tpsTracker.getMetrics()));
    return normalized;
  }

  stateStore.tpsHudModeByPlayer.delete(player.id);
  return null;
}

/**
 * Centralized runtime state store for Essentials.
 */
export class EssentialsStateStore {
  constructor() {
    this.config = createDefaultConfig();
    /** @type {Record<string, Record<string, { x: number, y: number, z: number, dimensionId: string }>>} */
    this.pendingImports = Object.create(null);
    this.tprState = createTprState();
    this.tpsTracker = new TpsTracker();
    /** @type {Map<string, { x: number, y: number, z: number, dimensionId: string }>} */
    this.backLocations = new Map();
    /** @type {Map<string, number>} */
    this.homeCooldownUntilTick = new Map();
    /** @type {Map<string, number>} */
    this.backCooldownUntilTick = new Map();
    /** @type {Map<string, "actionbar" | "subtitle">} */
    this.tpsHudModeByPlayer = new Map();
    /** @type {Set<string>} */
    this.activeGuiPlayers = new Set();
  }

  /**
   * Loads persisted world configuration and pending offline home imports on `worldLoad`.
   */
  loadFromWorld() {
    let rawConfig;
    try {
      rawConfig = world.getDynamicProperty(PROP_CONFIG_V1);
    } catch {
      rawConfig = undefined;
    }
    this.config = deserializeConfig(rawConfig);

    let rawImports;
    try {
      rawImports = world.getDynamicProperty(PROP_IMPORTED_HOMES_V1);
    } catch {
      rawImports = undefined;
    }
    this.pendingImports = deserializePendingImports(rawImports);
  }

  /**
   * Persists current config to `ishies:config_v1`.
   */
  saveConfigToWorld() {
    try {
      world.setDynamicProperty(PROP_CONFIG_V1, serializeConfig(this.config));
    } catch {
      // Best-effort persistence
    }
  }

  /**
   * Persists current pending imports buffer to `ishies:imported_homes_v1`.
   *
   * @returns {boolean}
   */
  savePendingImportsToWorld() {
    try {
      if (countPendingImports(this.pendingImports) === 0) {
        world.setDynamicProperty(PROP_IMPORTED_HOMES_V1, undefined);
      } else {
        world.setDynamicProperty(PROP_IMPORTED_HOMES_V1, serializePendingImports(this.pendingImports));
      }
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Reads a player's persisted homes (`ishies:homes_v1`).
   *
   * @param {import("@minecraft/server").Player} player
   */
  readPlayerHomes(player) {
    if (!player || !player.isValid) {
      return {};
    }
    try {
      return deserializeHomes(player.getDynamicProperty(PROP_HOMES_V1));
    } catch {
      return {};
    }
  }

  /**
   * Writes a player's persisted homes (`ishies:homes_v1`).
   *
   * @param {import("@minecraft/server").Player} player
   * @param {Record<string, { x: number, y: number, z: number, dimensionId: string }>} homes
   * @returns {boolean}
   */
  writePlayerHomes(player, homes) {
    if (!player || !player.isValid) {
      return false;
    }
    try {
      player.setDynamicProperty(PROP_HOMES_V1, serializeHomes(homes));
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Reads a player's persisted preferences (`ishies:prefs_v1`).
   *
   * @param {import("@minecraft/server").Player} player
   */
  readPlayerPrefs(player) {
    if (!player || !player.isValid) {
      return createDefaultPrefs();
    }
    try {
      return deserializePrefs(player.getDynamicProperty(PROP_PREFS_V1));
    } catch {
      return createDefaultPrefs();
    }
  }

  /**
   * Writes a player's persisted preferences (`ishies:prefs_v1`).
   *
   * @param {import("@minecraft/server").Player} player
   * @param {{ tpToggle: boolean, deathChest: boolean }} prefs
   */
  writePlayerPrefs(player, prefs) {
    if (!player || !player.isValid) {
      return false;
    }
    try {
      player.setDynamicProperty(PROP_PREFS_V1, serializePrefs(prefs));
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Reads a player's persisted last death location (`ishies:last_death_v1`).
   *
   * @param {import("@minecraft/server").Player} player
   */
  readPlayerLastDeath(player) {
    if (!player || !player.isValid) {
      return null;
    }
    try {
      return deserializeLocation(player.getDynamicProperty(PROP_LAST_DEATH_V1));
    } catch {
      return null;
    }
  }

  /**
   * Writes a player's persisted last death location (`ishies:last_death_v1`).
   *
   * @param {import("@minecraft/server").Player} player
   * @param {{ x: number, y: number, z: number, dimensionId: string }} location
   */
  writePlayerLastDeath(player, location) {
    if (!player || !player.isValid) {
      return false;
    }
    try {
      const encoded = serializeLocation(location);
      player.setDynamicProperty(PROP_LAST_DEATH_V1, encoded);
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Returns remaining cooldown seconds (0 if ready).
   *
   * @param {Map<string, number>} map
   * @param {string} playerId
   * @param {number} nowTick
   * @returns {number}
   */
  getCooldownRemainingSec(map, playerId, nowTick) {
    const until = map.get(playerId) ?? 0;
    if (nowTick >= until) {
      return 0;
    }
    return Math.max(1, Math.ceil((until - nowTick) / TICKS_PER_SECOND));
  }

  /**
   * Sets a cooldown in seconds from `nowTick`.
   *
   * @param {Map<string, number>} map
   * @param {string} playerId
   * @param {number} nowTick
   * @param {number} seconds
   */
  setCooldownSec(map, playerId, nowTick, seconds) {
    const ticks = Math.max(0, Math.trunc(seconds)) * TICKS_PER_SECOND;
    if (ticks > 0) {
      map.set(playerId, nowTick + ticks);
    } else {
      map.delete(playerId);
    }
  }

  /**
   * Records a `/es:back` target location for a player.
   *
   * @param {string} playerId
   * @param {{ x: number, y: number, z: number, dimensionId: string }} loc
   */
  setBackLocation(playerId, loc) {
    const clean = sanitizeLocation(loc);
    if (clean) {
      this.backLocations.set(playerId, clean);
    }
  }

  /**
   * Captures a player's current location safely.
   *
   * @param {import("@minecraft/server").Player} player
   * @returns {{ x: number, y: number, z: number, dimensionId: string } | null}
   */
  capturePlayerLocation(player) {
    if (!player || !player.isValid) {
      return null;
    }
    try {
      return sanitizeLocation({
        x: player.location.x,
        y: player.location.y,
        z: player.location.z,
        dimensionId: player.dimension.id,
      });
    } catch {
      return null;
    }
  }

  /**
   * Safely teleports a player (including cross-dimension) without throwing unhandled errors.
   * Records previous location for `/es:back` before teleporting when `recordBack` is true.
   *
   * @param {import("@minecraft/server").Player} player
   * @param {{ x: number, y: number, z: number, dimensionId: string }} targetLocation
   * @param {{ recordBack?: boolean }} [options]
   * @returns {{ ok: true } | { ok: false, reason: string }}
   */
  safeTeleport(player, targetLocation, options = {}) {
    if (!player || !player.isValid) {
      return { ok: false, reason: "Player is no longer online." };
    }
    const cleanTarget = sanitizeLocation(targetLocation);
    if (!cleanTarget) {
      return { ok: false, reason: "Invalid target coordinates." };
    }

    let dimension;
    try {
      dimension = world.getDimension(cleanTarget.dimensionId);
    } catch {
      dimension = null;
    }
    if (!dimension) {
      return { ok: false, reason: `Dimension "${cleanTarget.dimensionId}" is unavailable.` };
    }

    const previous = options.recordBack ? this.capturePlayerLocation(player) : null;

    try {
      player.teleport(
        { x: cleanTarget.x, y: cleanTarget.y, z: cleanTarget.z },
        { dimension, checkForBlocks: false },
      );
      if (previous) {
        this.setBackLocation(player.id, previous);
      }
      return { ok: true };
    } catch {
      return { ok: false, reason: "Teleport failed (target chunk or dimension rejected move)." };
    }
  }

  /**
   * Imports a single home for a player (directly if online, or staged in
   * `ishies:imported_homes_v1` for automatic claim on next spawn).
   *
   * @param {{ playerName: string, homeName: string, x: number, y: number, z: number, dimension?: string }} entry
   */
  importHomeForPlayer(entry) {
    const playerKey = normalizePlayerKey(entry.playerName);
    if (!playerKey) {
      return { ok: false, reason: "Invalid player name." };
    }
    const homeName = normalizeHomeName(entry.homeName);
    if (!homeName) {
      return { ok: false, reason: "Invalid home name (use 1-24 chars: a-z, 0-9, _, -)." };
    }
    const cleanLoc = sanitizeLocation({
      x: entry.x,
      y: entry.y,
      z: entry.z,
      dimensionId: entry.dimension,
    });
    if (!cleanLoc) {
      return { ok: false, reason: "Invalid coordinates or dimension." };
    }

    let onlineMatch = null;
    try {
      for (const p of world.getAllPlayers()) {
        if (p && p.isValid && typeof p.name === "string" && p.name.toLowerCase() === playerKey) {
          onlineMatch = p;
          break;
        }
      }
    } catch {
      onlineMatch = null;
    }

    if (onlineMatch) {
      const existing = this.readPlayerHomes(onlineMatch);
      const merged = mergeImportedHomes(
        existing,
        { [homeName]: cleanLoc },
        { overwriteExisting: true, enforceMaxHomes: false },
      );
      if (!this.writePlayerHomes(onlineMatch, merged.homes)) {
        return { ok: false, reason: "Failed to persist imported home on player." };
      }
      safeSendMessage(
        onlineMatch,
        `${PREFIX} \u00a7aImported home \u00a7f${homeName} \u00a7aat ${formatCoords(cleanLoc)}\u00a7a.`,
      );
      return { ok: true, mode: "online", playerName: onlineMatch.name, homeName, home: cleanLoc };
    }

    const staged = stageImportedHome(this.pendingImports, playerKey, homeName, cleanLoc);
    if (!staged.ok) {
      return {
        ok: false,
        reason:
          staged.reason === "storage_full"
            ? "Pending import buffer is full (32 KB limit)."
            : "Failed to stage imported home.",
      };
    }

    const previousPending = this.pendingImports;
    this.pendingImports = staged.pendingMap;
    if (!this.savePendingImportsToWorld()) {
      this.pendingImports = previousPending;
      return { ok: false, reason: "Failed to persist staged import." };
    }
    return { ok: true, mode: "staged", playerName: playerKey, homeName, home: cleanLoc };
  }

  /**
   * Claims any staged imported homes for a spawning player without deleting existing homes.
   *
   * @param {import("@minecraft/server").Player} player
   */
  claimPendingImportsForPlayer(player) {
    if (!player || !player.isValid) {
      return;
    }
    const { claimed, pendingMap } = claimPendingImports(this.pendingImports, player.name);
    if (!claimed) {
      return;
    }

    const existing = this.readPlayerHomes(player);
    const merged = mergeImportedHomes(existing, claimed, {
      overwriteExisting: false,
      enforceMaxHomes: false,
    });

    if (this.writePlayerHomes(player, merged.homes)) {
      this.pendingImports = pendingMap;
      this.savePendingImportsToWorld();
      if (merged.added.length > 0) {
        safeSendMessage(
          player,
          `${PREFIX} \u00a7aClaimed \u00a7f${merged.added.length} \u00a7aimported home(s): \u00a7e${merged.added.join(", ")}\u00a7a.`,
        );
      }
    }
  }

  /**
   * Releases per-player in-memory state when a player disconnects.
   *
   * @param {string} playerId
   */
  cleanupPlayer(playerId) {
    if (!playerId) {
      return;
    }
    this.backLocations.delete(playerId);
    this.homeCooldownUntilTick.delete(playerId);
    this.backCooldownUntilTick.delete(playerId);
    this.tpsHudModeByPlayer.delete(playerId);
    this.activeGuiPlayers.delete(playerId);
    cleanupPlayerTpr(this.tprState, playerId);
  }
}
