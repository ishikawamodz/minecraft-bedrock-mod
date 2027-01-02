/**
 * Per-player in-memory state store, dynamic property helpers, exemption checks,
 * and shared case-insensitive Adventure Mode reconciliation for Spawn Protection.
 */

import { GameMode, PlayerPermissionLevel, system, world } from "@minecraft/server";
import { createDefaultConfig } from "../config.js";
import {
  MAX_ALLOWED_BUILDERS,
  SPAWN_MAX_CENTER_COORD,
  SessionWelcomeTracker,
  applySpawnConfigOverrides,
  decideAdventureTransition,
  deserializeAllowedBuilders,
  isAdventureGameMode,
  isBuffEligibleGameMode,
  isEditExemptPlayerState,
  isSurvivalGameMode,
  normalizeBuilderName,
  normalizeSpawnToggleTarget,
  serializeAllowedBuilders,
  serializeSpawnConfigOverrides,
  validateSpawnRadius,
} from "../core/protectionRules.js";
import { NETHER_ID, OVERWORLD_ID, THE_END_ID, evaluateZonePosition } from "../core/zoneMath.js";

export const PROP_MANAGED_ADVENTURE = "sp:managed_adventure";
export const PROP_RTP_PENDING = "sp:rtp_pending";
export const PROP_SPAWN_PENDING = "sp:spawn_pending";
export const PROP_CONFIG_V1 = "ishisp:config_v1";
export const PROP_ALLOWED_BUILDERS = "ishisp:allowed_builders";

const ADVENTURE_MODE = GameMode.Adventure ?? GameMode.adventure ?? "Adventure";
const SURVIVAL_MODE = GameMode.Survival ?? GameMode.survival ?? "Survival";

const EDIT_EXEMPT_ENUMS = Object.freeze({
  operatorLevel: PlayerPermissionLevel.Operator,
});

const BUFF_ELIGIBLE_ENUMS = Object.freeze({
  survivalMode: SURVIVAL_MODE,
  adventureMode: ADVENTURE_MODE,
});

/**
 * Safely reads `world.getDefaultSpawnLocation()` without throwing.
 *
 * @returns {{ x: number, y: number, z: number } | null}
 */
export function getWorldDefaultSpawnSafe() {
  try {
    const loc = world.getDefaultSpawnLocation();
    if (
      loc &&
      typeof loc.x === "number" &&
      Number.isFinite(loc.x) &&
      typeof loc.z === "number" &&
      Number.isFinite(loc.z)
    ) {
      return { x: loc.x, y: loc.y, z: loc.z };
    }
  } catch {
    // Ignore transient startup/dimension errors
  }
  return null;
}

/**
 * Evaluates a world position against the active dimension's spawn protection config.
 *
 * @param {string} dimensionId
 * @param {{ x: number, y?: number, z: number }} location
 * @param {any} config
 */
export function evaluateWorldPosition(dimensionId, location, config) {
  return evaluateZonePosition({
    dimensionId,
    location,
    config,
    defaultSpawn: getWorldDefaultSpawnSafe(),
  });
}

export function isPlayerOperator(player) {
  if (!player || !player.isValid) {
    return false;
  }
  try {
    return player.playerPermissionLevel === PlayerPermissionLevel.Operator;
  } catch {
    return false;
  }
}

/**
 * Safely checks whether a player is edit-exempt inside spawn protected areas.
 * ONLY Operators OR explicitly allowed players (`ishisp:allowed_builders`) are exempt.
 *
 * @param {import("@minecraft/server").Player} player
 * @param {SpawnProtectionStateStore | null} [stateStore]
 * @returns {boolean}
 */
export function isPlayerExempt(player, stateStore = null) {
  if (!player || !player.isValid) {
    return false;
  }
  try {
    const perm = player.playerPermissionLevel;
    const name = typeof player.name === "string" ? player.name : "";
    return isEditExemptPlayerState(perm, name, stateStore?.allowedBuilders ?? null, EDIT_EXEMPT_ENUMS);
  } catch {
    return false;
  }
}

/**
 * Safely checks whether a player is eligible to receive spawn buffs (`Survival` or `Adventure`,
 * including Survival Operators and allowed builders; skips ONLY `Creative` and `Spectator`).
 *
 * @param {import("@minecraft/server").Player} player
 * @returns {boolean}
 */
export function isPlayerBuffEligible(player) {
  if (!player || !player.isValid) {
    return false;
  }
  try {
    return isBuffEligibleGameMode(player.getGameMode(), BUFF_ELIGIBLE_ENUMS);
  } catch {
    return false;
  }
}

/**
 * Safely reads a boolean player dynamic property.
 *
 * @param {import("@minecraft/server").Player} player
 * @param {string} key
 * @returns {boolean}
 */
export function readPlayerBoolProperty(player, key) {
  if (!player || !player.isValid) {
    return false;
  }
  try {
    return player.getDynamicProperty(key) === true;
  } catch {
    return false;
  }
}

/**
 * Safely sets or clears a boolean player dynamic property.
 * Must only be called outside restricted-execution mode.
 *
 * @param {import("@minecraft/server").Player} player
 * @param {string} key
 * @param {boolean} value
 */
export function writePlayerBoolProperty(player, key, value) {
  if (!player || !player.isValid) {
    return;
  }
  try {
    player.setDynamicProperty(key, value ? true : undefined);
  } catch {
    // Ignore transient dynamic property write failures on disconnecting players
  }
}

/**
 * Centralized in-memory state store with full cleanup on `playerLeave`.
 */
export class SpawnProtectionStateStore {
  constructor() {
    this.config = createDefaultConfig();
    /** @type {Set<string>} */
    this.allowedBuilders = new Set();
    /** @type {SessionWelcomeTracker} */
    this.sessionWelcome = new SessionWelcomeTracker();
    /** @type {Set<string>} */
    this.activeGuiPlayers = new Set();
    /** @type {Map<string, string>} */
    this.activeRtpTickingAreas = new Map();
    /** @type {Map<string, number>} */
    this.fallGraceUntilTick = new Map();
    /** @type {Map<string, number>} */
    this.lastDenyMessageTick = new Map();
    /** @type {Map<string, number>} */
    this.spawnCooldownUntilTick = new Map();
    /** @type {Map<string, number>} */
    this.unstuckCooldownUntilTick = new Map();
    /** @type {Map<string, number>} */
    this.rtpCooldownUntilTick = new Map();
    /** @type {Set<string>} */
    this.insideSpawnPlayerIds = new Set();
    /** @type {Set<string>} */
    this.activeZonePlayerIds = new Set();
    /** @type {Set<string>} */
    this.nearBorderPlayerIds = new Set();
    /** @type {Map<string, number>} */
    this.lastEntryBuffTick = new Map();
    /** @type {Map<string, { dimId: string, inZone: boolean }>} */
    this.zoneState = new Map();
    /**
     * @type {Map<string, {
     *   phase: "none" | "enter" | "distance" | "exit",
     *   enterUntilTick: number,
     *   lastDistance: number | null,
     *   lastSentTick: number | null
     * }>}
     */
    this.hudState = new Map();
    /** @type {Map<string, number[]>} */
    this.joinGuideHandles = new Map();
    /** @type {Map<string, { rtp: boolean, spawn: boolean }>} */
    this.pendingTransfers = new Map();
    /** @type {Map<string, number>} */
    this.transferTokens = new Map();
    this.globalRtpThrottleUntilTick = 0;
    /** @type {((player: import("@minecraft/server").Player, dimId: string, zone: any, nowTick: number) => void) | null} */
    this.onPlayerZoneSync = null;
    /** @type {((reason?: string) => void) | null} */
    this.onConfigChanged = null;
    /** @type {((areaId: string) => void) | null} */
    this.onRemoveTickingArea = null;
  }

  /**
   * Loads persisted live configuration (`ishisp:config_v1`) and builder allowlist
   * (`ishisp:allowed_builders`) from world dynamic properties on `worldLoad`.
   */
  loadFromWorld() {
    this.config = createDefaultConfig();
    let rawConfig;
    try {
      rawConfig = world.getDynamicProperty(PROP_CONFIG_V1);
    } catch {
      rawConfig = undefined;
    }
    applySpawnConfigOverrides(rawConfig, this.config);

    let rawBuilders;
    try {
      rawBuilders = world.getDynamicProperty(PROP_ALLOWED_BUILDERS);
    } catch {
      rawBuilders = undefined;
    }
    this.allowedBuilders = deserializeAllowedBuilders(rawBuilders);
  }

  /**
   * Persists current live configuration into `ishisp:config_v1`.
   */
  saveConfigToWorld() {
    const encoded = serializeSpawnConfigOverrides(this.config);
    try {
      world.setDynamicProperty(PROP_CONFIG_V1, encoded);
    } catch {
      // Best-effort persistence
    }
  }

  /**
   * Persists current builder allowlist into `ishisp:allowed_builders`.
   */
  saveAllowedBuildersToWorld() {
    const encoded = serializeAllowedBuilders(this.allowedBuilders);
    try {
      world.setDynamicProperty(PROP_ALLOWED_BUILDERS, encoded);
    } catch {
      // Best-effort persistence
    }
  }

  /**
   * Notifies registered runtime loops that live config or builder allowlist changed
   * so online players, buffs, Adventure Mode, and borders reconcile immediately.
   *
   * @param {string} [reason]
   */
  notifyConfigChanged(reason = "config") {
    if (typeof this.onConfigChanged === "function") {
      try {
        this.onConfigChanged(reason);
      } catch {
        // Isolate transient reconciliation callback errors
      }
    }
  }

  /**
   * Reads the current boolean state of a toggleable Spawn Protection dimension or subsystem.
   *
   * @param {unknown} rawTarget
   * @returns {boolean | null}
   */
  getToggle(rawTarget) {
    const target = normalizeSpawnToggleTarget(rawTarget);
    if (!target) {
      return null;
    }
    if (target === "overworld") return Boolean(this.config.dimensions[OVERWORLD_ID].enabled);
    if (target === "nether") return Boolean(this.config.dimensions[NETHER_ID].enabled);
    if (target === "the_end") return Boolean(this.config.dimensions[THE_END_ID].enabled);
    if (target === "buffs") return Boolean(this.config.buffs.enabled);
    if (target === "pvp") return Boolean(this.config.pvp.enabled);
    if (target === "hostiles") return Boolean(this.config.hostileMobs.enabled);
    if (target === "border") return Boolean(this.config.visualBorder.enabled);
    if (target === "adventure_mode") return Boolean(this.config.adventureMode.enabled);
    return null;
  }

  /**
   * Toggles a live Spawn Protection subsystem or dimension and persists to `ishisp:config_v1`.
   *
   * @param {unknown} rawTarget
   * @param {boolean} enabled
   * @returns {{ ok: boolean, target?: string, enabled?: boolean }}
   */
  setToggle(rawTarget, enabled) {
    const target = normalizeSpawnToggleTarget(rawTarget);
    if (!target) {
      return { ok: false };
    }
    const next = Boolean(enabled);
    if (target === "overworld") {
      this.config.dimensions[OVERWORLD_ID].enabled = next;
    } else if (target === "nether") {
      this.config.dimensions[NETHER_ID].enabled = next;
    } else if (target === "the_end") {
      this.config.dimensions[THE_END_ID].enabled = next;
    } else if (target === "buffs") {
      this.config.buffs.enabled = next;
    } else if (target === "pvp") {
      this.config.pvp.enabled = next;
    } else if (target === "hostiles") {
      this.config.hostileMobs.enabled = next;
    } else if (target === "border") {
      this.config.visualBorder.enabled = next;
    } else if (target === "adventure_mode") {
      this.config.adventureMode.enabled = next;
    } else {
      return { ok: false };
    }
    this.saveConfigToWorld();
    this.notifyConfigChanged(`toggle:${target}`);
    return { ok: true, target, enabled: next };
  }

  /**
   * Updates and persists a dimension's protected radius (`16..10000`).
   *
   * @param {string} dimId
   * @param {unknown} rawRadius
   * @returns {{ ok: boolean, radius?: number }}
   */
  setDimensionRadius(dimId, rawRadius) {
    const dimCfg = this.config.dimensions[dimId];
    const radius = validateSpawnRadius(rawRadius);
    if (!dimCfg || radius === null) {
      return { ok: false };
    }
    dimCfg.radius = radius;
    this.saveConfigToWorld();
    this.notifyConfigChanged(`set:${dimId}`);
    return { ok: true, radius };
  }

  /**
   * Updates and persists a dimension's integer `{ x, z }` center override.
   *
   * @param {string} dimId
   * @param {number} x
   * @param {number} z
   * @returns {{ ok: boolean, x?: number, z?: number }}
   */
  setDimensionCenter(dimId, x, z) {
    const dimCfg = this.config.dimensions[dimId];
    if (!dimCfg || !Number.isFinite(x) || !Number.isFinite(z)) {
      return { ok: false };
    }
    const ix = Math.min(SPAWN_MAX_CENTER_COORD, Math.max(-SPAWN_MAX_CENTER_COORD, Math.trunc(x)));
    const iz = Math.min(SPAWN_MAX_CENTER_COORD, Math.max(-SPAWN_MAX_CENTER_COORD, Math.trunc(z)));
    dimCfg.centerOverride = { x: ix, z: iz };
    this.saveConfigToWorld();
    this.notifyConfigChanged(`center:${dimId}`);
    return { ok: true, x: ix, z: iz };
  }

  /**
   * Checks whether a player name is in the persisted `ishisp:allowed_builders` allowlist.
   *
   * @param {unknown} playerName
   * @returns {boolean}
   */
  isBuilderAllowed(playerName) {
    const normalized = normalizeBuilderName(playerName);
    return normalized !== null && this.allowedBuilders.has(normalized);
  }

  /**
   * Grants or revokes spawn build exemption for `playerName` in `ishisp:allowed_builders`
   * (`<= 64` lowercased names) and immediately reconciles online players.
   *
   * @param {unknown} playerName
   * @param {boolean} enabled
   * @returns {{ ok: boolean, name?: string, enabled?: boolean, reason?: string }}
   */
  setAllowedBuilder(playerName, enabled) {
    const name = normalizeBuilderName(playerName);
    if (!name) {
      return { ok: false, reason: "invalid_name" };
    }
    const next = Boolean(enabled);
    if (next) {
      if (!this.allowedBuilders.has(name) && this.allowedBuilders.size >= MAX_ALLOWED_BUILDERS) {
        return { ok: false, name, reason: "limit_reached" };
      }
      this.allowedBuilders.add(name);
    } else {
      this.allowedBuilders.delete(name);
    }
    this.saveAllowedBuildersToWorld();
    this.notifyConfigChanged(`allow:${name}`);
    return { ok: true, name, enabled: next };
  }

  /**
   * Cancels and clears any pending join onboarding guide timeouts for `playerId`.
   *
   * @param {string} playerId
   */
  clearJoinGuideTimers(playerId) {
    const handles = this.joinGuideHandles.get(playerId);
    if (!handles) {
      return;
    }
    for (let i = 0; i < handles.length; i++) {
      try {
        system.clearRun(handles[i]);
      } catch {
        // Ignore already-completed handles
      }
    }
    this.joinGuideHandles.delete(playerId);
  }

  /**
   * Tracks a join guide timeout handle for `playerId`.
   *
   * @param {string} playerId
   * @param {number} handle
   */
  addJoinGuideHandle(playerId, handle) {
    let handles = this.joinGuideHandles.get(playerId);
    if (!handles) {
      handles = [];
      this.joinGuideHandles.set(playerId, handles);
    }
    handles.push(handle);
  }

  /**
   * Removes all per-player in-memory entries when a player disconnects.
   *
   * @param {string} playerId
   */
  deletePlayer(playerId) {
    this.clearJoinGuideTimers(playerId);
    this.sessionWelcome.deletePlayer(playerId);
    this.activeGuiPlayers.delete(playerId);
    const activeAreaId = this.activeRtpTickingAreas.get(playerId);
    if (activeAreaId) {
      this.activeRtpTickingAreas.delete(playerId);
      if (typeof this.onRemoveTickingArea === "function") {
        try {
          this.onRemoveTickingArea(activeAreaId);
        } catch {
          // Ignore transient ticking-area cleanup errors
        }
      }
    }
    this.insideSpawnPlayerIds.delete(playerId);
    this.activeZonePlayerIds.delete(playerId);
    this.nearBorderPlayerIds.delete(playerId);
    this.lastEntryBuffTick.delete(playerId);
    this.fallGraceUntilTick.delete(playerId);
    this.lastDenyMessageTick.delete(playerId);
    this.spawnCooldownUntilTick.delete(playerId);
    this.unstuckCooldownUntilTick.delete(playerId);
    this.rtpCooldownUntilTick.delete(playerId);
    this.zoneState.delete(playerId);
    this.hudState.delete(playerId);
    this.pendingTransfers.delete(playerId);
    this.transferTokens.delete(playerId);
  }

  /**
   * Issues a new monotonic transfer token for a player so overlapping polls self-cancel.
   *
   * @param {string} playerId
   * @returns {number}
   */
  nextTransferToken(playerId) {
    const next = (this.transferTokens.get(playerId) ?? 0) + 1;
    this.transferTokens.set(playerId, next);
    return next;
  }

  /**
   * Checks whether the given token is still the active transfer token for `playerId`.
   *
   * @param {string} playerId
   * @param {number} token
   * @returns {boolean}
   */
  isActiveTransferToken(playerId, token) {
    return this.transferTokens.get(playerId) === token;
  }

  /**
   * Checks whether either `sp:rtp_pending` or `sp:spawn_pending` is active for a player.
   * Safe to call inside restricted-execution `beforeEvents`.
   *
   * @param {import("@minecraft/server").Player} player
   * @returns {boolean}
   */
  isTransferPending(player) {
    if (!player || !player.isValid) {
      return false;
    }
    const cached = this.pendingTransfers.get(player.id);
    if (cached && (cached.rtp || cached.spawn)) {
      return true;
    }
    return (
      readPlayerBoolProperty(player, PROP_RTP_PENDING) ||
      readPlayerBoolProperty(player, PROP_SPAWN_PENDING)
    );
  }

  /**
   * Updates both persisted dynamic properties and in-memory pending mirror.
   *
   * @param {import("@minecraft/server").Player} player
   * @param {{ rtp?: boolean, spawn?: boolean }} flags
   */
  setPendingFlags(player, flags) {
    if (!player || !player.isValid) {
      return;
    }
    const prev = this.pendingTransfers.get(player.id) ?? {
      rtp: readPlayerBoolProperty(player, PROP_RTP_PENDING),
      spawn: readPlayerBoolProperty(player, PROP_SPAWN_PENDING),
    };
    const nextRtp = flags.rtp !== undefined ? Boolean(flags.rtp) : prev.rtp;
    const nextSpawn = flags.spawn !== undefined ? Boolean(flags.spawn) : prev.spawn;

    if (flags.rtp !== undefined) {
      writePlayerBoolProperty(player, PROP_RTP_PENDING, nextRtp);
    }
    if (flags.spawn !== undefined) {
      writePlayerBoolProperty(player, PROP_SPAWN_PENDING, nextSpawn);
    }

    if (!nextRtp && !nextSpawn) {
      this.pendingTransfers.delete(player.id);
    } else {
      this.pendingTransfers.set(player.id, { rtp: nextRtp, spawn: nextSpawn });
    }
  }

  /**
   * Grants temporary fall/landing damage grace until `currentTick + durationTicks`.
   *
   * @param {string} playerId
   * @param {number} currentTick
   * @param {number} durationTicks
   */
  setFallGrace(playerId, currentTick, durationTicks) {
    const until = currentTick + Math.max(0, Math.floor(durationTicks));
    const existing = this.fallGraceUntilTick.get(playerId) ?? 0;
    if (until > existing) {
      this.fallGraceUntilTick.set(playerId, until);
    }
  }

  /**
   * Returns true if `playerId` currently has active fall grace.
   *
   * @param {string} playerId
   * @param {number} currentTick
   * @returns {boolean}
   */
  hasFallGrace(playerId, currentTick) {
    const until = this.fallGraceUntilTick.get(playerId);
    return typeof until === "number" && until > currentTick;
  }

  /**
   * Returns remaining seconds on a cooldown map entry, or 0 if ready.
   *
   * @param {Map<string, number>} map
   * @param {string} playerId
   * @param {number} currentTick
   * @returns {number}
   */
  getCooldownRemainingSeconds(map, playerId, currentTick) {
    const until = map.get(playerId);
    if (typeof until !== "number" || until <= currentTick) {
      return 0;
    }
    return Math.max(1, Math.ceil((until - currentTick) / 20));
  }

  /**
   * Sets a per-player cooldown in seconds.
   *
   * @param {Map<string, number>} map
   * @param {string} playerId
   * @param {number} currentTick
   * @param {number} seconds
   */
  setCooldownSeconds(map, playerId, currentTick, seconds) {
    map.set(playerId, currentTick + Math.max(0, Math.ceil(seconds * 20)));
  }

  /**
   * Checks and updates the per-player deny message rate limiter.
   *
   * @param {string} playerId
   * @param {number} currentTick
   * @param {number} cooldownTicks
   * @returns {boolean}
   */
  consumeDenyFeedbackWindow(playerId, currentTick, cooldownTicks) {
    const last = this.lastDenyMessageTick.get(playerId);
    if (typeof last === "number" && currentTick - last < cooldownTicks) {
      return false;
    }
    this.lastDenyMessageTick.set(playerId, currentTick);
    return true;
  }

  /**
   * Records the player's latest known dimension and in-zone status.
   *
   * @param {string} playerId
   * @param {string} dimId
   * @param {boolean} inZone
   */
  setZoneState(playerId, dimId, inZone) {
    this.zoneState.set(playerId, { dimId, inZone });
  }

  /**
   * Notifies registered runtime loops when a teleport immediately lands a player
   * inside or outside a protected zone so membership sets, buff loops, entry buffs,
   * and border visibility stay in sync on the landing tick.
   *
   * @param {import("@minecraft/server").Player} player
   * @param {string} dimId
   * @param {any} zone
   * @param {number} nowTick
   */
  syncPlayerZone(player, dimId, zone, nowTick) {
    if (typeof this.onPlayerZoneSync === "function") {
      try {
        this.onPlayerZoneSync(player, dimId, zone, nowTick);
      } catch {
        // Isolate transient sync callback errors
      }
    }
  }
}

/**
 * Schedules a rate-limited deny chat/sound notification outside restricted-execution mode.
 *
 * @param {import("@minecraft/server").Player} player
 * @param {SpawnProtectionStateStore} stateStore
 * @param {any} config
 * @param {string} message
 */
export function deferDenyFeedback(player, stateStore, config, message) {
  if (!player) {
    return;
  }
  const playerId = player.id;
  const nowTick = system.currentTick;
  const cooldownTicks = config?.guidance?.denyMessageCooldownTicks ?? 40;
  if (!stateStore.consumeDenyFeedbackWindow(playerId, nowTick, cooldownTicks)) {
    return;
  }
  system.run(() => {
    if (!player.isValid) {
      return;
    }
    try {
      player.sendMessage(message);
    } catch {
      // Ignore transient chat delivery failures
    }
    try {
      player.playSound("note.bass", { volume: 0.35, pitch: 0.7 });
    } catch {
      // Ignore transient sound failures
    }
  });
}

/**
 * Applies a GameMode transition and dynamic property update safely, falling back
 * to a deferred `system.run(...)` call if Bedrock rejects or delays the synchronous write.
 *
 * @param {import("@minecraft/server").Player} player
 * @param {any} targetMode
 * @param {boolean} managedFlag
 * @param {boolean} expectAdventure
 * @param {boolean} defer
 */
function applyGameModeChangeSafely(player, targetMode, managedFlag, expectAdventure, defer) {
  const execute = () => {
    if (!player || !player.isValid) {
      return false;
    }
    try {
      player.setGameMode(targetMode);
      writePlayerBoolProperty(player, PROP_MANAGED_ADVENTURE, managedFlag);
      const afterMode = player.getGameMode();
      return expectAdventure ? isAdventureGameMode(afterMode) : isSurvivalGameMode(afterMode);
    } catch {
      return false;
    }
  };

  if (defer) {
    system.run(() => {
      execute();
    });
    return;
  }

  if (!execute()) {
    system.run(() => {
      execute();
    });
  }
}

/**
 * Reconciles Adventure Mode enforcement for a single player safely with
 * case-insensitive GameMode checks and deferred `system.run(...)` fallback.
 *
 * @param {import("@minecraft/server").Player} player
 * @param {SpawnProtectionStateStore} stateStore
 * @param {any} config
 * @param {{ insideZone?: boolean, defer?: boolean }} [options]
 */
export function reconcilePlayerAdventureMode(player, stateStore, config, options = {}) {
  if (!player || !player.isValid) {
    return;
  }
  try {
    const liveConfig = stateStore?.config ?? config;
    const isPendingTransfer = stateStore.isTransferPending(player);
    const isExempt = isPlayerExempt(player, stateStore);
    const currentMode = player.getGameMode();
    const managedAdventure = readPlayerBoolProperty(player, PROP_MANAGED_ADVENTURE);
    const adventureEnabled = liveConfig?.adventureMode?.enabled !== false;
    const rawInsideZone =
      typeof options.insideZone === "boolean"
        ? options.insideZone
        : evaluateWorldPosition(player.dimension.id, player.location, liveConfig).inside;
    const insideZone = adventureEnabled && rawInsideZone;

    const decision = decideAdventureTransition({
      isExempt,
      isPendingTransfer,
      isInsideZone: insideZone,
      isSurvival: currentMode === SURVIVAL_MODE || isSurvivalGameMode(currentMode),
      isAdventure: currentMode === ADVENTURE_MODE || isAdventureGameMode(currentMode),
      managedAdventure,
    });

    const defer = Boolean(options.defer);
    if (decision.action === "enter_adventure") {
      applyGameModeChangeSafely(player, ADVENTURE_MODE, true, true, defer);
    } else if (decision.action === "restore_survival") {
      applyGameModeChangeSafely(player, SURVIVAL_MODE, false, false, defer);
    } else if (decision.action === "clear_flag") {
      if (defer) {
        system.run(() => writePlayerBoolProperty(player, PROP_MANAGED_ADVENTURE, false));
      } else {
        writePlayerBoolProperty(player, PROP_MANAGED_ADVENTURE, false);
      }
    }
  } catch {
    // Isolate transient errors if player disconnects mid-tick
  }
}
