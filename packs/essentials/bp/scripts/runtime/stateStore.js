/**
 * Essentials runtime state store: world-scoped per-owner home persistence
 * (`ishies:homes_<playerId>`), automatic first-join Paradox AntiCheat migration,
 * live offline-safe home sharing, safe cross-dimension teleportation, and audio feedback.
 */

import { CommandPermissionLevel, Player, PlayerPermissionLevel, world } from "@minecraft/server";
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
  getPlayerHomesKey,
  serializeConfig,
  serializePrefs,
} from "../logic/config.js";
import {
  addReceivedShare,
  claimPendingImports,
  cleanupPlayerShareInvites,
  countPendingImports,
  createEmptyHomeRecord,
  createShareInviteState,
  deleteHomeFromRecord,
  deserializeHomeRecord,
  deserializeHomes,
  deserializeLocation,
  deserializePendingImports,
  formatDimensionName,
  grantHomeShare,
  mergeImportedHomes,
  normalizeHomeName,
  normalizePlayerKey,
  parseHomeTargetRef,
  removeReceivedShare,
  resolveLiveSharedHome,
  revokeHomeShare,
  sanitizeLocation,
  serializeHomeRecord,
  serializeLocation,
  serializePendingImports,
  stageImportedHome,
} from "../logic/homeLogic.js";
import { extractParadoxHomes, mergeParadoxHomesWithCollision } from "../logic/paradoxMigration.js";
import {
  TICKS_PER_SECOND,
  cleanupPlayerTpr,
  createTprState,
  evaluateTprTargetSafety,
} from "../logic/tprLogic.js";
import { TpsTracker } from "../logic/tpsTracker.js";

const SOUND_PRESETS = Object.freeze({
  click: Object.freeze({ id: "random.click", volume: 0.35, pitch: 1.15 }),
  success: Object.freeze({ id: "random.orb", volume: 0.45, pitch: 1.2 }),
  teleport: Object.freeze({ id: "mob.endermen.portal", volume: 0.45, pitch: 1.1 }),
  error: Object.freeze({ id: "note.bass", volume: 0.4, pitch: 0.75 }),
  notify: Object.freeze({ id: "note.pling", volume: 0.4, pitch: 1.25 }),
});

/**
 * Throw-safe Operator check aligned to Bedrock 26.70 `CommandPermissionLevel.Admin`.
 * Checks both `playerPermissionLevel === Operator` and `commandPermissionLevel >= Admin`.
 *
 * @param {unknown} entity
 * @returns {boolean}
 */
export function isOperatorPlayer(entity) {
  if (!entity || !(entity instanceof Player)) {
    return false;
  }
  try {
    if (!entity.isValid) {
      return false;
    }
    if (entity.playerPermissionLevel === PlayerPermissionLevel.Operator) {
      return true;
    }
    if (
      typeof entity.commandPermissionLevel === "number" &&
      entity.commandPermissionLevel >= CommandPermissionLevel.Admin
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * Throw-safe dismount helper breaking Bedrock 26.70 rideable locks before teleporting
 * a player (boats, minecarts, horses, Happy Ghasts, camels, etc.).
 *
 * @param {import("@minecraft/server").Player | null | undefined} player
 * @returns {boolean} true if a mount was found and ejection was attempted
 */
export function safeDismountPlayer(player) {
  if (!player) {
    return false;
  }
  try {
    if (!player.isValid) {
      return false;
    }
    const riding = player.getComponent("minecraft:riding");
    const mount = riding?.entityRidingOn;
    if (!mount || !mount.isValid) {
      return false;
    }
    const rideable = mount.getComponent("minecraft:rideable");
    if (rideable && typeof rideable.ejectRider === "function") {
      rideable.ejectRider(player);
      return true;
    }
    if (rideable && typeof rideable.ejectRiders === "function") {
      rideable.ejectRiders();
      return true;
    }
  } catch {
    // Ignore transient riding/rideable errors
  }
  return false;
}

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
 * Plays a subtle vanilla audio cue to a player without ever throwing.
 *
 * @param {import("@minecraft/server").Player | null | undefined} player
 * @param {"click" | "success" | "teleport" | "error" | "notify"} kind
 */
export function playFeedbackSound(player, kind) {
  if (!player || !player.isValid) {
    return;
  }
  if (typeof kind !== "string" || !Object.prototype.hasOwnProperty.call(SOUND_PRESETS, kind)) {
    return;
  }
  const preset = SOUND_PRESETS[kind];
  try {
    player.playSound(preset.id, { volume: preset.volume, pitch: preset.pitch });
  } catch {
    // Ignore transient sound failures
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
    this.shareInviteState = createShareInviteState();
    this.tpsTracker = new TpsTracker();
    /** @type {Map<string, number>} */
    this.homeCooldownUntilTick = new Map();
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
   * Reads a world-scoped per-owner home record (`ishies:homes_<playerId>`).
   * Works safely whether the owner is online or offline.
   *
   * @param {string} playerId
   * @param {string} [fallbackName=""]
   */
  readHomeRecordById(playerId, fallbackName = "") {
    if (typeof playerId !== "string" || playerId.trim().length === 0) {
      return createEmptyHomeRecord(fallbackName);
    }
    try {
      const raw = world.getDynamicProperty(getPlayerHomesKey(playerId));
      const record = deserializeHomeRecord(raw);
      if (!record.ownerName && fallbackName) {
        record.ownerName = fallbackName;
      }
      return record;
    } catch {
      return createEmptyHomeRecord(fallbackName);
    }
  }

  /**
   * Writes a world-scoped per-owner home record (`ishies:homes_<playerId>`).
   * Works safely whether the owner is online or offline.
   *
   * @param {string} playerId
   * @param {ReturnType<typeof createEmptyHomeRecord>} record
   * @returns {boolean}
   */
  writeHomeRecordById(playerId, record) {
    if (typeof playerId !== "string" || playerId.trim().length === 0) {
      return false;
    }
    try {
      world.setDynamicProperty(getPlayerHomesKey(playerId), serializeHomeRecord(record));
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Reads a player's world-scoped home record, falling back to legacy `ishies:homes_v1`
   * if not yet migrated.
   *
   * @param {import("@minecraft/server").Player} player
   */
  readPlayerHomeRecord(player) {
    if (!player || !player.isValid) {
      return createEmptyHomeRecord();
    }
    const record = this.readHomeRecordById(player.id, player.name);
    if (Object.keys(record.homes).length === 0) {
      try {
        const legacyRaw = player.getDynamicProperty(PROP_HOMES_V1);
        if (typeof legacyRaw === "string" && legacyRaw.trim().length > 0) {
          const legacyHomes = deserializeHomes(legacyRaw);
          const merged = mergeImportedHomes(record.homes, legacyHomes, {
            overwriteExisting: false,
            enforceMaxHomes: false,
          });
          record.homes = merged.homes;
        }
      } catch {
        // Ignore legacy read failures
      }
    }
    if (player.name) {
      record.ownerName = player.name;
    }
    return record;
  }

  /**
   * Writes a player's full world-scoped home record (`ishies:homes_<player.id>`).
   *
   * @param {import("@minecraft/server").Player} player
   * @param {ReturnType<typeof createEmptyHomeRecord>} record
   * @returns {boolean}
   */
  writePlayerHomeRecord(player, record) {
    if (!player || !player.isValid) {
      return false;
    }
    const next = {
      ...record,
      ownerName: player.name || record.ownerName || "",
    };
    return this.writeHomeRecordById(player.id, next);
  }

  /**
   * Reads a player's owned homes map from `ishies:homes_<player.id>`.
   *
   * @param {import("@minecraft/server").Player} player
   */
  readPlayerHomes(player) {
    return this.readPlayerHomeRecord(player).homes;
  }

  /**
   * Writes a player's owned homes map while preserving share metadata and migration flag.
   *
   * @param {import("@minecraft/server").Player} player
   * @param {Record<string, { x: number, y: number, z: number, dimensionId: string }>} homes
   * @returns {boolean}
   */
  writePlayerHomes(player, homes) {
    if (!player || !player.isValid) {
      return false;
    }
    const record = this.readPlayerHomeRecord(player);
    record.homes = homes;
    return this.writePlayerHomeRecord(player, record);
  }

  /**
   * Deletes an owned home and immediately revokes all live shares (cleaning up
   * every recipient's world-scoped `r` pointer, even while offline).
   *
   * @param {import("@minecraft/server").Player} player
   * @param {string} homeName
   */
  deleteOwnedHome(player, homeName) {
    const record = this.readPlayerHomeRecord(player);
    const del = deleteHomeFromRecord(record, homeName);
    if (!del.ok) {
      return del;
    }
    if (!this.writePlayerHomeRecord(player, del.record)) {
      return { ok: false, reason: "write_failed", name: del.name, revokedRecipients: [] };
    }
    for (const recipient of del.revokedRecipients) {
      const recRecord = this.readHomeRecordById(recipient.id, recipient.name);
      const cleaned = removeReceivedShare(recRecord, player.id, del.name);
      if (cleaned.removed) {
        this.writeHomeRecordById(recipient.id, cleaned.record);
      }
    }
    return del;
  }

  /**
   * Grants a live home share between `ownerId` and `recipientPlayer` on both
   * world-scoped records (`ishies:homes_<ownerId>` and `ishies:homes_<recipient.id>`).
   * Validates recipient limit/alias BEFORE persisting ownerRecord and rolls back
   * `ownerRecord` if the recipient write fails.
   *
   * @param {import("@minecraft/server").Player} recipientPlayer
   * @param {string} ownerId
   * @param {string} ownerName
   * @param {string} homeName
   */
  acceptHomeShare(recipientPlayer, ownerId, ownerName, homeName) {
    const ownerRecord = this.readHomeRecordById(ownerId, ownerName);
    const granted = grantHomeShare(ownerRecord, homeName, recipientPlayer.id, recipientPlayer.name);
    if (!granted.ok) {
      return granted;
    }

    const recipientRecord = this.readPlayerHomeRecord(recipientPlayer);
    const effectiveOwnerName = granted.record.ownerName || ownerName || ownerId;
    const added = addReceivedShare(recipientRecord, ownerId, effectiveOwnerName, granted.homeName);
    if (!added.ok) {
      return added;
    }

    if (!this.writeHomeRecordById(ownerId, granted.record)) {
      return { ok: false, reason: "write_failed" };
    }
    if (!this.writePlayerHomeRecord(recipientPlayer, added.record)) {
      // Atomic rollback so no dangling grant remains on the owner's record
      this.writeHomeRecordById(ownerId, ownerRecord);
      return { ok: false, reason: "write_failed" };
    }
    return {
      ok: true,
      homeName: granted.homeName,
      alias: added.alias,
      ownerName: effectiveOwnerName,
      alreadyShared: granted.alreadyShared,
    };
  }

  /**
   * Revokes a live home share for one or all recipients (offline-safe).
   *
   * @param {import("@minecraft/server").Player} ownerPlayer
   * @param {string} homeName
   * @param {string | null | undefined} [recipientQuery]
   */
  unshareHome(ownerPlayer, homeName, recipientQuery = null) {
    const ownerRecord = this.readPlayerHomeRecord(ownerPlayer);
    const revoked = revokeHomeShare(ownerRecord, homeName, recipientQuery);
    if (!revoked.ok) {
      return revoked;
    }
    if (!this.writePlayerHomeRecord(ownerPlayer, revoked.record)) {
      return { ok: false, reason: "write_failed", removed: [] };
    }
    for (const target of revoked.removed) {
      const recRecord = this.readHomeRecordById(target.id, target.name);
      const cleaned = removeReceivedShare(recRecord, ownerPlayer.id, revoked.homeName);
      if (cleaned.removed) {
        this.writeHomeRecordById(target.id, cleaned.record);
      }
    }
    return revoked;
  }

  /**
   * Resolves all currently valid live shared homes accessible to `player` by
   * verifying each pointer against the owner's world-scoped record (`ishies:homes_<ownerId>`).
   * Automatically prunes stale/revoked/deleted pointers.
   *
   * @param {import("@minecraft/server").Player} player
   * @returns {Array<{
   *   ownerId: string,
   *   ownerName: string,
   *   homeName: string,
   *   alias: string,
   *   x: number,
   *   y: number,
   *   z: number,
   *   dimensionId: string
   * }>}
   */
  listLiveSharedHomesForPlayer(player) {
    if (!player || !player.isValid) {
      return [];
    }
    const record = this.readPlayerHomeRecord(player);
    if (record.receivedShares.length === 0) {
      return [];
    }

    const live = [];
    const keptPointers = [];
    let dirty = false;

    for (const ref of record.receivedShares) {
      const ownerRecord = this.readHomeRecordById(ref.ownerId, ref.ownerName);
      const resolved = resolveLiveSharedHome(player.id, ownerRecord, ref.homeName);
      if (!resolved.ok) {
        dirty = true;
        continue;
      }
      const displayOwner = resolved.ownerName || ref.ownerName || ref.ownerId;
      if (displayOwner !== ref.ownerName) {
        dirty = true;
      }
      const alias = ref.alias || resolved.homeName;
      keptPointers.push({
        ownerId: ref.ownerId,
        ownerName: displayOwner,
        homeName: resolved.homeName,
        alias,
      });
      live.push({
        ownerId: ref.ownerId,
        ownerName: displayOwner,
        homeName: resolved.homeName,
        alias,
        x: resolved.home.x,
        y: resolved.home.y,
        z: resolved.home.z,
        dimensionId: resolved.home.dimensionId,
      });
    }

    if (dirty) {
      record.receivedShares = keptPointers;
      this.writePlayerHomeRecord(player, record);
    }

    live.sort((a, b) => {
      if (a.alias !== b.alias) return a.alias < b.alias ? -1 : 1;
      const oa = a.ownerName.toLowerCase();
      const ob = b.ownerName.toLowerCase();
      if (oa !== ob) return oa < ob ? -1 : 1;
      return a.homeName < b.homeName ? -1 : a.homeName > b.homeName ? 1 : 0;
    });
    return live;
  }

  /**
   * Resolves an owned home OR a live shared home with precedence:
   *   1. Owned home name
   *   2. Persisted shared-home local alias (`base`, `base1`, ...)
   *   3. Explicit `owner:home`
   *   4. Unique bare `homeName` among live shared homes
   *
   * @param {import("@minecraft/server").Player} player
   * @param {unknown} rawTarget
   */
  resolveAccessibleHome(player, rawTarget) {
    const parsed = parseHomeTargetRef(rawTarget);
    if (!parsed) {
      return { ok: false, reason: "invalid_name" };
    }

    if (!parsed.ownerQuery) {
      const ownHomes = this.readPlayerHomes(player);
      if (Object.prototype.hasOwnProperty.call(ownHomes, parsed.homeName)) {
        return {
          ok: true,
          isShared: false,
          name: parsed.homeName,
          alias: parsed.homeName,
          ownerName: player.name,
          home: ownHomes[parsed.homeName],
        };
      }
    }

    const shared = this.listLiveSharedHomesForPlayer(player);

    // 2. Persisted shared-home alias match (e.g. `base1`)
    if (!parsed.ownerQuery) {
      const aliasMatch = shared.find((s) => s.alias === parsed.homeName);
      if (aliasMatch) {
        return {
          ok: true,
          isShared: true,
          name: aliasMatch.homeName,
          alias: aliasMatch.alias,
          ownerName: aliasMatch.ownerName,
          home: {
            x: aliasMatch.x,
            y: aliasMatch.y,
            z: aliasMatch.z,
            dimensionId: aliasMatch.dimensionId,
          },
        };
      }
    }

    // 3. Explicit `owner:home`
    if (parsed.ownerQuery) {
      const q = parsed.ownerQuery.toLowerCase();
      let matches = shared.filter(
        (s) => s.homeName === parsed.homeName && s.ownerName.toLowerCase() === q,
      );
      if (matches.length === 0) {
        matches = shared.filter(
          (s) => s.homeName === parsed.homeName && s.ownerName.toLowerCase().startsWith(q),
        );
      }
      if (matches.length === 1) {
        const m = matches[0];
        return {
          ok: true,
          isShared: true,
          name: m.homeName,
          alias: m.alias,
          ownerName: m.ownerName,
          home: { x: m.x, y: m.y, z: m.z, dimensionId: m.dimensionId },
        };
      }
      if (matches.length > 1) {
        return {
          ok: false,
          reason: "ambiguous",
          matches: matches.map((m) => `${m.ownerName}:${m.homeName}`),
        };
      }
      return { ok: false, reason: "not_found", name: `${parsed.ownerQuery}:${parsed.homeName}` };
    }

    // 4. Unique bare `homeName` fallback among live shared homes
    const sharedByName = shared.filter((s) => s.homeName === parsed.homeName);
    if (sharedByName.length === 1) {
      const m = sharedByName[0];
      return {
        ok: true,
        isShared: true,
        name: m.homeName,
        alias: m.alias,
        ownerName: m.ownerName,
        home: { x: m.x, y: m.y, z: m.z, dimensionId: m.dimensionId },
      };
    }
    if (sharedByName.length > 1) {
      return {
        ok: false,
        reason: "ambiguous",
        matches: sharedByName.map((m) => `${m.alias} (${m.ownerName}:${m.homeName})`),
      };
    }
    return { ok: false, reason: "not_found", name: parsed.homeName };
  }

  /**
   * Reads Paradox AntiCheat `OptimizedDatabase("homes")` chunks for `playerId`
   * (`homes/<playerId>/0..N`).
   *
   * @param {string} playerId
   * @returns {string[]}
   */
  readParadoxHomeChunks(playerId) {
    const chunks = [];
    const base = `homes/${playerId}`;
    for (let i = 0; i < 16; i++) {
      let chunk;
      try {
        chunk = world.getDynamicProperty(`${base}/${i}`);
      } catch {
        break;
      }
      if (typeof chunk !== "string") {
        break;
      }
      chunks.push(chunk);
    }
    if (chunks.length === 0) {
      try {
        const single = world.getDynamicProperty(base);
        if (typeof single === "string" && single.length > 0) {
          chunks.push(single);
        }
      } catch {
        // Ignore
      }
    }
    return chunks;
  }

  /**
   * Runs idempotent first-join home migrations for a spawning player:
   *   1. Legacy Essentials v1.0-1.1 `player` property (`ishies:homes_v1`) -> world `ishies:homes_<id>`
   *   2. One-time automatic Paradox AntiCheat home migration (`homes/<id>/0..N` + legacy tags,
   *      preserving colliding names under `_px` / `_px1`)
   *   3. Staged offline `/es:importhome` / `ishies:import_home` claims
   *
   * @param {import("@minecraft/server").Player} player
   */
  migratePlayerHomesOnJoin(player) {
    if (!player || !player.isValid) {
      return;
    }

    const record = this.readHomeRecordById(player.id, player.name);
    let dirty = false;
    if (player.name && record.ownerName !== player.name) {
      record.ownerName = player.name;
      dirty = true;
    }

    // 1. Migrate legacy player-scoped `ishies:homes_v1` -> world-scoped `ishies:homes_<playerId>`
    let clearLegacyProp = false;
    try {
      const legacyRaw = player.getDynamicProperty(PROP_HOMES_V1);
      if (typeof legacyRaw === "string" && legacyRaw.trim().length > 0) {
        const legacyHomes = deserializeHomes(legacyRaw);
        const merged = mergeImportedHomes(record.homes, legacyHomes, {
          overwriteExisting: false,
          enforceMaxHomes: false,
        });
        record.homes = merged.homes;
        dirty = true;
        clearLegacyProp = true;
      }
    } catch {
      // Ignore legacy read error
    }

    // 2. First-join automatic Paradox AntiCheat home migration (non-destructive, preserves collisions)
    let paradoxAdded = [];
    if (!record.paradoxMigrated) {
      const dbChunks = this.readParadoxHomeChunks(player.id);
      let playerTags = [];
      try {
        playerTags = player.getTags();
      } catch {
        playerTags = [];
      }
      const extracted = extractParadoxHomes({
        playerId: player.id,
        dbChunks,
        playerTags,
      });
      if (extracted.count > 0) {
        const merged = mergeParadoxHomesWithCollision(record.homes, extracted.homes);
        record.homes = merged.homes;
        paradoxAdded = merged.added;
      }
      record.paradoxMigrated = true;
      dirty = true;
    }

    if (dirty && this.writePlayerHomeRecord(player, record)) {
      if (clearLegacyProp) {
        try {
          player.setDynamicProperty(PROP_HOMES_V1, undefined);
        } catch {
          // Best-effort legacy cleanup
        }
      }
      if (paradoxAdded.length > 0) {
        safeSendMessage(
          player,
          `${PREFIX} \u00a7aAuto-migrated \u00a7f${paradoxAdded.length} \u00a7ahome(s) from Paradox AntiCheat: \u00a7e${paradoxAdded.join(", ")}\u00a7a.`,
        );
        playFeedbackSound(player, "success");
      }
    }

    // 3. Claim any staged offline imported homes
    this.claimPendingImportsForPlayer(player);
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
   * @param {{ tpToggle: boolean }} prefs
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
   * Validates that a TPR target player has a safe solid floor beneath them (blocking
   * falling/gliding/mid-air/lava traps and snapping short drops onto solid ground).
   *
   * @param {import("@minecraft/server").Player} target
   * @returns {
   *   | { ok: true, location: { x: number, y: number, z: number, dimensionId: string }, snapped: boolean }
   *   | { ok: false, reason: string }
   * }
   */
  resolveSafeTprDestination(target) {
    const dest = this.capturePlayerLocation(target);
    if (!dest) {
      return { ok: false, reason: "Could not read target's current location." };
    }

    let dimension;
    try {
      dimension = world.getDimension(dest.dimensionId);
    } catch {
      dimension = null;
    }
    if (!dimension) {
      return { ok: false, reason: `Dimension "${dest.dimensionId}" is unavailable.` };
    }

    let isFalling = false;
    let isOnGround = true;
    let isGliding = false;
    let velocityY = 0;
    try {
      isFalling = target.isFalling === true;
    } catch {
      isFalling = false;
    }
    try {
      if (typeof target.isOnGround === "boolean") {
        isOnGround = target.isOnGround;
      }
    } catch {
      isOnGround = true;
    }
    try {
      isGliding = target.isGliding === true;
    } catch {
      isGliding = false;
    }
    try {
      const vel = typeof target.getVelocity === "function" ? target.getVelocity() : null;
      if (vel && typeof vel.y === "number" && Number.isFinite(vel.y)) {
        velocityY = vel.y;
      }
    } catch {
      velocityY = 0;
    }

    const safety = evaluateTprTargetSafety({
      location: dest,
      isFalling,
      isOnGround,
      isGliding,
      velocityY,
      getBlock: (x, y, z) => {
        try {
          const blk = dimension.getBlock({ x, y, z });
          if (!blk || !blk.isValid) return null;
          return {
            typeId: blk.typeId,
            isAir: blk.isAir === true,
            isLiquid: blk.isLiquid === true,
          };
        } catch {
          return null;
        }
      },
    });

    if (!safety.ok) {
      if (safety.reason === "falling_no_floor") {
        return {
          ok: false,
          reason: "Target is falling with no safe solid floor beneath them.",
        };
      }
      if (safety.reason === "hazard_at_target" || safety.reason === "hazard_below") {
        return {
          ok: false,
          reason: "Target is in or above a hazardous block (lava/fire/void).",
        };
      }
      if (safety.reason === "unloaded_chunk") {
        return {
          ok: false,
          reason: "Target chunk is not loaded safely.",
        };
      }
      return {
        ok: false,
        reason: "Target does not have a safe solid floor beneath them.",
      };
    }

    return { ok: true, location: safety.location, snapped: safety.snapped };
  }

  /**
   * Safely teleports a player (including cross-dimension) without throwing unhandled errors.
   * Breaks Bedrock 26.70 rideable locks before teleporting and clears carried velocity.
   *
   * @param {import("@minecraft/server").Player} player
   * @param {{ x: number, y: number, z: number, dimensionId: string }} targetLocation
   * @returns {{ ok: true } | { ok: false, reason: string }}
   */
  safeTeleport(player, targetLocation) {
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

    // Break Bedrock 26.70 rideable locks (boats, minecarts, mounts, Happy Ghasts) before teleport
    safeDismountPlayer(player);

    try {
      player.teleport(
        { x: cleanTarget.x, y: cleanTarget.y, z: cleanTarget.z },
        { dimension, checkForBlocks: false, keepVelocity: false },
      );
      return { ok: true };
    } catch {
      return { ok: false, reason: "Teleport failed (target chunk or dimension rejected move)." };
    }
  }

  /**
   * Imports a single home for a player (directly into `ishies:homes_<id>` if online,
   * or staged in `ishies:imported_homes_v1` for automatic claim on next spawn).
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
        return { ok: false, reason: "Failed to persist imported home." };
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
    this.homeCooldownUntilTick.delete(playerId);
    this.tpsHudModeByPlayer.delete(playerId);
    this.activeGuiPlayers.delete(playerId);
    cleanupPlayerTpr(this.tprState, playerId);
    cleanupPlayerShareInvites(this.shareInviteState, playerId);
  }
}
