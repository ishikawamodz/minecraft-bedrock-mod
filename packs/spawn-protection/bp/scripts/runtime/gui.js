/**
 * Interactive icon-backed, role-aware Spawn Protection GUI (`/sp:gui`)
 * using stable `@minecraft/server-ui` 2.0.0.
 *
 * Features:
 * - Safe `UserBusy` chat-close retry loop (10 attempts x 10 ticks, never `/damage`)
 * - Per-player concurrency lock (`stateStore.activeGuiPlayers`)
 * - Role-aware layout: all players get quick `/sp:rtp`, `/sp:spawn`, `/sp:unstuck`,
 *   live zone summary, and Command Help; Operators additionally get Zone Settings,
 *   Subsystem Toggles, Allowed Builders management, and full Server Status with
 *   click-time TOCTOU Operator re-validation.
 * - Verified vanilla Bedrock texture icons on every button (zero extra RP assets required)
 * - Deterministic `ModalFormData` `formValues` indices (no `.header()`, `.label()`, `.divider()`)
 */

import { system, world } from "@minecraft/server";
import {
  ActionFormData,
  FormCancelationReason,
  MessageFormData,
  ModalFormData,
} from "@minecraft/server-ui";
import { PACK_VERSION } from "../config.js";
import {
  MAX_ALLOWED_BUILDERS,
  PREFIX_SHORT,
  SPAWN_MAX_CENTER_COORD,
  SPAWN_RADIUS_MAX,
  SPAWN_RADIUS_MIN,
  SP_TOGGLE_TARGETS,
  formatSpawnDimensionName,
  normalizeBuilderName,
  validateSpawnRadius,
} from "../core/protectionRules.js";
import {
  NETHER_ID,
  OVERWORLD_ID,
  THE_END_ID,
  resolveDimensionCenter,
} from "../core/zoneMath.js";
import {
  executeLocalUnstuck,
  safeReturnToOverworldSpawn,
  startRtpTransfer,
} from "./safeTeleport.js";
import {
  evaluateWorldPosition,
  getWorldDefaultSpawnSafe,
  isPlayerOperator,
} from "./stateStore.js";

const FORM_RETRY_ATTEMPTS = 10;
const FORM_RETRY_INTERVAL_TICKS = 10;

// Verified vanilla Bedrock texture paths
const ICON_RTP = "textures/items/ender_pearl.png";
const ICON_SPAWN = "textures/items/compass_item.png";
const ICON_UNSTUCK = "textures/items/feather.png";
const ICON_BOOK = "textures/items/book_writable.png";
const ICON_MAP = "textures/ui/icon_map.png";
const ICON_GEAR = "textures/ui/gear.png";
const ICON_BUILDERS = "textures/ui/FriendsIcon.png";
const ICON_STATUS = "textures/items/clock_item.png";
const ICON_BACK = "textures/ui/back_button_default.png";
const ICON_ADD = "textures/ui/refresh_light.png";
const ICON_TRASH = "textures/ui/icon_trash.png";
const ICON_OVERWORLD = "textures/blocks/grass_side_carried.png";
const ICON_NETHER = "textures/blocks/netherrack.png";
const ICON_END = "textures/blocks/end_stone.png";

/**
 * Resolves after `ticks` game ticks using `system.runTimeout`.
 *
 * @param {number} ticks
 * @returns {Promise<void>}
 */
function waitTicks(ticks) {
  return new Promise((resolve) => {
    system.runTimeout(resolve, ticks);
  });
}

/**
 * Throw-safe `player.sendMessage`.
 *
 * @param {import("@minecraft/server").Player} player
 * @param {string} msg
 */
function safeSend(player, msg) {
  try {
    if (player && player.isValid) {
      player.sendMessage(msg);
    }
  } catch {
    // Ignore disconnected player
  }
}

/**
 * Throw-safe `player.playSound`.
 *
 * @param {import("@minecraft/server").Player} player
 * @param {string} soundId
 * @param {number} [pitch=1.0]
 */
function safeSound(player, soundId, pitch = 1.0) {
  try {
    if (player && player.isValid) {
      player.playSound(soundId, { volume: 0.4, pitch });
    }
  } catch {
    // Ignore transient sound error
  }
}

/**
 * Shows a form to `player`, retrying up to 10 times (10 ticks apart) when the player
 * still has the chat window open (`FormCancelationReason.UserBusy`).
 *
 * @param {import("@minecraft/server").Player} player
 * @param {ActionFormData | ModalFormData | MessageFormData} form
 * @returns {Promise<any>}
 */
export async function showFormAfterChatClose(player, form) {
  for (let attempt = 0; attempt < FORM_RETRY_ATTEMPTS; attempt++) {
    if (!player || !player.isValid) {
      return null;
    }
    let response;
    try {
      response = await form.show(player);
    } catch {
      return null;
    }
    if (!response) {
      return null;
    }
    if (!response.canceled || response.cancelationReason !== FormCancelationReason.UserBusy) {
      return response;
    }
    if (attempt < FORM_RETRY_ATTEMPTS - 1) {
      await waitTicks(FORM_RETRY_INTERVAL_TICKS);
    }
  }
  return null;
}

/**
 * Entry point invoked by `/sp:gui` inside `system.run(...)`.
 * Prevents duplicate concurrent form loops via `stateStore.activeGuiPlayers`.
 *
 * @param {import("@minecraft/server").Player} player
 * @param {import("./stateStore.js").SpawnProtectionStateStore} stateStore
 */
export function openSpawnProtectionGui(player, stateStore) {
  if (!player || !player.isValid) {
    return;
  }
  if (stateStore.activeGuiPlayers.has(player.id)) {
    return;
  }
  stateStore.activeGuiPlayers.add(player.id);

  (async () => {
    try {
      await showMainMenu(player, stateStore);
    } catch {
      // Isolate transient runtime/disconnect errors
    } finally {
      stateStore.activeGuiPlayers.delete(player.id);
    }
  })();
}

/**
 * Triggers `/sp:rtp` from the GUI with identical validation and cooldown rules.
 *
 * @param {import("@minecraft/server").Player} player
 * @param {import("./stateStore.js").SpawnProtectionStateStore} stateStore
 */
function triggerGuiRtp(player, stateStore) {
  if (!player || !player.isValid) {
    return;
  }
  const liveConfig = stateStore.config;
  if (!liveConfig?.rtp?.enabled) {
    safeSend(player, `${PREFIX_SHORT} \u00a7c/sp:rtp is currently disabled.`);
    safeSound(player, "note.bass", 0.7);
    return;
  }
  if (stateStore.isTransferPending(player)) {
    safeSend(player, `${PREFIX_SHORT} \u00a7eA teleport is already in progress. Please wait.`);
    return;
  }
  let dimId = "";
  let inZone = false;
  try {
    dimId = player.dimension.id;
    inZone = evaluateWorldPosition(dimId, player.location, liveConfig).inside;
  } catch {
    dimId = "";
    inZone = false;
  }
  if (dimId !== OVERWORLD_ID || !inZone) {
    safeSend(
      player,
      dimId !== OVERWORLD_ID && inZone
        ? `${PREFIX_SHORT} \u00a7eYou must be in Overworld spawn to use \u00a7a/sp:rtp\u00a7e. Run \u00a7a/sp:spawn \u00a7efirst.`
        : `${PREFIX_SHORT} \u00a7c/sp:rtp can only be used from inside Overworld spawn protection.`,
    );
    safeSound(player, "note.bass", 0.7);
    return;
  }
  const nowTick = system.currentTick;
  const remaining = stateStore.getCooldownRemainingSeconds(
    stateStore.rtpCooldownUntilTick,
    player.id,
    nowTick,
  );
  if (remaining > 0) {
    safeSend(
      player,
      `${PREFIX_SHORT} \u00a7ePlease wait \u00a76${remaining}s \u00a7ebefore using \u00a7a/sp:rtp \u00a7eagain.`,
    );
    safeSound(player, "note.bass", 0.7);
    return;
  }
  if (stateStore.globalRtpThrottleUntilTick > nowTick) {
    const globalWait = Math.max(1, Math.ceil((stateStore.globalRtpThrottleUntilTick - nowTick) / 20));
    safeSend(
      player,
      `${PREFIX_SHORT} \u00a7eServer RTP is busy. Please try again in \u00a76${globalWait}s\u00a7e.`,
    );
    return;
  }
  startRtpTransfer(player, stateStore, liveConfig);
}

/**
 * Triggers `/sp:spawn` from the GUI with identical validation and cooldown rules.
 *
 * @param {import("@minecraft/server").Player} player
 * @param {import("./stateStore.js").SpawnProtectionStateStore} stateStore
 */
function triggerGuiSpawn(player, stateStore) {
  if (!player || !player.isValid) {
    return;
  }
  const liveConfig = stateStore.config;
  if (!liveConfig?.spawn?.enabled) {
    safeSend(player, `${PREFIX_SHORT} \u00a7c/sp:spawn is currently disabled.`);
    safeSound(player, "note.bass", 0.7);
    return;
  }
  if (stateStore.isTransferPending(player)) {
    safeSend(player, `${PREFIX_SHORT} \u00a7eA teleport is already in progress. Please wait.`);
    return;
  }
  if (liveConfig.spawn.protectedZoneOnly) {
    let inZone = false;
    try {
      inZone = evaluateWorldPosition(player.dimension.id, player.location, liveConfig).inside;
    } catch {
      inZone = false;
    }
    if (!inZone) {
      safeSend(player, `${PREFIX_SHORT} \u00a7c/sp:spawn can only be used inside a protected spawn zone.`);
      safeSound(player, "note.bass", 0.7);
      return;
    }
  }
  const nowTick = system.currentTick;
  const remaining = stateStore.getCooldownRemainingSeconds(
    stateStore.spawnCooldownUntilTick,
    player.id,
    nowTick,
  );
  if (remaining > 0) {
    safeSend(
      player,
      `${PREFIX_SHORT} \u00a7ePlease wait \u00a76${remaining}s \u00a7ebefore using \u00a7a/sp:spawn \u00a7eagain.`,
    );
    safeSound(player, "note.bass", 0.7);
    return;
  }
  stateStore.setCooldownSeconds(
    stateStore.spawnCooldownUntilTick,
    player.id,
    nowTick,
    liveConfig.spawn.spawnCooldownSeconds ?? 30,
  );
  safeReturnToOverworldSpawn(player, stateStore, liveConfig, {
    notifyMessage: `${PREFIX_SHORT} \u00a7aSafely returned to Overworld spawn.`,
  });
}

/**
 * Triggers `/sp:unstuck` from the GUI with identical validation and cooldown rules.
 *
 * @param {import("@minecraft/server").Player} player
 * @param {import("./stateStore.js").SpawnProtectionStateStore} stateStore
 */
function triggerGuiUnstuck(player, stateStore) {
  if (!player || !player.isValid) {
    return;
  }
  const liveConfig = stateStore.config;
  if (!liveConfig?.unstuck?.enabled) {
    safeSend(player, `${PREFIX_SHORT} \u00a7c/sp:unstuck is currently disabled.`);
    safeSound(player, "note.bass", 0.7);
    return;
  }
  if (stateStore.isTransferPending(player)) {
    safeSend(player, `${PREFIX_SHORT} \u00a7eA teleport is already in progress. Please wait.`);
    return;
  }
  if (liveConfig.unstuck.protectedZoneOnly) {
    let inZone = false;
    try {
      inZone = evaluateWorldPosition(player.dimension.id, player.location, liveConfig).inside;
    } catch {
      inZone = false;
    }
    if (!inZone) {
      safeSend(player, `${PREFIX_SHORT} \u00a7c/sp:unstuck can only be used inside a protected spawn zone.`);
      safeSound(player, "note.bass", 0.7);
      return;
    }
  }
  const nowTick = system.currentTick;
  const remaining = stateStore.getCooldownRemainingSeconds(
    stateStore.unstuckCooldownUntilTick,
    player.id,
    nowTick,
  );
  if (remaining > 0) {
    safeSend(
      player,
      `${PREFIX_SHORT} \u00a7ePlease wait \u00a76${remaining}s \u00a7ebefore using \u00a7a/sp:unstuck \u00a7eagain.`,
    );
    safeSound(player, "note.bass", 0.7);
    return;
  }
  stateStore.setCooldownSeconds(
    stateStore.unstuckCooldownUntilTick,
    player.id,
    nowTick,
    liveConfig.unstuck.unstuckCooldownSeconds ?? 15,
  );
  executeLocalUnstuck(player, stateStore, liveConfig);
}

/**
 * Role-aware main menu (`ActionFormData`).
 *
 * @param {import("@minecraft/server").Player} player
 * @param {import("./stateStore.js").SpawnProtectionStateStore} stateStore
 */
async function showMainMenu(player, stateStore) {
  if (!player || !player.isValid) {
    return;
  }
  const cfg = stateStore.config;
  const isOp = isPlayerOperator(player);
  const nowTick = system.currentTick;

  let dimId = OVERWORLD_ID;
  let zone = { enabled: false, inside: false, distanceToExit: 0 };
  try {
    dimId = player.dimension.id;
    zone = evaluateWorldPosition(dimId, player.location, cfg);
  } catch {
    // Fallback to default summary
  }

  const rtpCd = stateStore.getCooldownRemainingSeconds(stateStore.rtpCooldownUntilTick, player.id, nowTick);
  const spawnCd = stateStore.getCooldownRemainingSeconds(stateStore.spawnCooldownUntilTick, player.id, nowTick);
  const unstuckCd = stateStore.getCooldownRemainingSeconds(stateStore.unstuckCooldownUntilTick, player.id, nowTick);

  const statusLine = zone.inside
    ? `\u00a7aProtected Zone \u00a78(\u00a77Border: \u00a7e${zone.distanceToExit}m\u00a78)`
    : "\u00a76Wilderness \u00a78(\u00a77Building Enabled\u00a78)";

  const body =
    `\u00a77Dimension: \u00a7f${formatSpawnDimensionName(dimId)}\n` +
    `\u00a77Status: ${statusLine}\n` +
    `\u00a77Role: ${isOp ? "\u00a7cOperator" : "\u00a7aPlayer"}`;

  /** @type {Array<() => Promise<void> | void>} */
  const actions = [];
  const form = new ActionFormData()
    .title(`\u00a7aSpawn Protection \u00a78v${PACK_VERSION}`)
    .body(body);

  form.button(
    `\u00a7fRandom Teleport\n\u00a78${rtpCd > 0 ? `Cooldown: ${rtpCd}s` : "/sp:rtp to wilderness"}`,
    ICON_RTP,
  );
  actions.push(() => triggerGuiRtp(player, stateStore));

  form.button(
    `\u00a7fReturn to Spawn\n\u00a78${spawnCd > 0 ? `Cooldown: ${spawnCd}s` : "/sp:spawn to Overworld"}`,
    ICON_SPAWN,
  );
  actions.push(() => triggerGuiSpawn(player, stateStore));

  form.button(
    `\u00a7fLocal Escape\n\u00a78${unstuckCd > 0 ? `Cooldown: ${unstuckCd}s` : "/sp:unstuck nearby"}`,
    ICON_UNSTUCK,
  );
  actions.push(() => triggerGuiUnstuck(player, stateStore));

  if (isOp) {
    form.button("\u00a7eZone Settings\n\u00a78Dimensions, radius & center", ICON_MAP);
    actions.push(() => showZoneSettingsMenu(player, stateStore));

    form.button("\u00a7eSubsystem Toggles\n\u00a78Buffs, PvP, hostiles, border, mode", ICON_GEAR);
    actions.push(() => showSubsystemTogglesForm(player, stateStore));

    const bCount = stateStore.allowedBuilders.size;
    form.button(`\u00a7eAllowed Builders\n\u00a78${bCount}/${MAX_ALLOWED_BUILDERS} exempt`, ICON_BUILDERS);
    actions.push(() => showBuildersMenu(player, stateStore));

    form.button("\u00a7eServer Status\n\u00a78Live zone & toggle summary", ICON_STATUS);
    actions.push(() => showServerStatusMenu(player, stateStore));
  }

  form.button("\u00a7fCommand Help\n\u00a78Usage & examples", ICON_BOOK);
  actions.push(() => showHelpMenu(player, stateStore));

  const res = await showFormAfterChatClose(player, form);
  if (!player || !player.isValid || !res || res.canceled || typeof res.selection !== "number") {
    return;
  }
  const fn = actions[res.selection];
  if (typeof fn === "function") {
    await fn();
  }
}

/**
 * Operator Zone Settings selector (Overworld, Nether, The End).
 *
 * @param {import("@minecraft/server").Player} player
 * @param {import("./stateStore.js").SpawnProtectionStateStore} stateStore
 */
async function showZoneSettingsMenu(player, stateStore) {
  if (!isPlayerOperator(player)) {
    safeSend(player, `${PREFIX_SHORT} \u00a7cOperator permission required.`);
    return;
  }
  const cfg = stateStore.config;
  const defaultSpawn = getWorldDefaultSpawnSafe();
  const dims = [
    { id: OVERWORLD_ID, label: "Overworld", icon: ICON_OVERWORLD },
    { id: NETHER_ID, label: "Nether", icon: ICON_NETHER },
    { id: THE_END_ID, label: "The End", icon: ICON_END },
  ];

  const form = new ActionFormData()
    .title("\u00a7eZone Settings")
    .body("\u00a77Select a dimension to edit its protection toggle, radius, and center.");

  for (const d of dims) {
    const dc = cfg.dimensions[d.id];
    const c = resolveDimensionCenter(d.id, cfg, defaultSpawn);
    const badge = dc.enabled ? "\u00a7aON" : "\u00a7cOFF";
    form.button(`\u00a7f${d.label} \u00a78[${badge}\u00a78]\n\u00a78r=${dc.radius} | (${c.x}, ${c.z})`, d.icon);
  }
  form.button("\u00a77Back", ICON_BACK);

  const res = await showFormAfterChatClose(player, form);
  if (!res || res.canceled || typeof res.selection !== "number") {
    return;
  }
  if (res.selection === dims.length) {
    await showMainMenu(player, stateStore);
    return;
  }
  const chosen = dims[res.selection];
  if (chosen) {
    await showDimensionEditForm(player, stateStore, chosen.id, chosen.label);
  }
}

/**
 * Operator ModalFormData to edit one dimension's enabled flag, radius, and center (X, Z).
 * Deterministic formValues indices:
 *   0: enabled (toggle)
 *   1: radius (textField)
 *   2: centerX (textField)
 *   3: centerZ (textField)
 *   4: useCurrentPos (toggle)
 *
 * @param {import("@minecraft/server").Player} player
 * @param {import("./stateStore.js").SpawnProtectionStateStore} stateStore
 * @param {string} dimId
 * @param {string} label
 */
async function showDimensionEditForm(player, stateStore, dimId, label) {
  if (!isPlayerOperator(player)) {
    safeSend(player, `${PREFIX_SHORT} \u00a7cOperator permission required.`);
    return;
  }
  const cfg = stateStore.config;
  const dc = cfg.dimensions[dimId];
  const center = resolveDimensionCenter(dimId, cfg, getWorldDefaultSpawnSafe());

  const form = new ModalFormData()
    .title(`\u00a7eEdit ${label} Zone`)
    .toggle("Protection Enabled", { defaultValue: Boolean(dc.enabled) })
    .textField(`Radius (${SPAWN_RADIUS_MIN}..${SPAWN_RADIUS_MAX})`, String(dc.radius), {
      defaultValue: String(dc.radius),
    })
    .textField("Center X", String(center.x), { defaultValue: String(center.x) })
    .textField("Center Z", String(center.z), { defaultValue: String(center.z) })
    .toggle("Use My Current Position as Center", { defaultValue: false });

  const res = await showFormAfterChatClose(player, form);
  if (!res || res.canceled || !Array.isArray(res.formValues)) {
    await showZoneSettingsMenu(player, stateStore);
    return;
  }
  if (!isPlayerOperator(player)) {
    safeSend(player, `${PREFIX_SHORT} \u00a7cOperator permission required.`);
    return;
  }

  const nextEnabled = Boolean(res.formValues[0]);
  const nextRadius = validateSpawnRadius(res.formValues[1]);
  if (nextRadius === null) {
    safeSend(
      player,
      `${PREFIX_SHORT} \u00a7cRadius must be between \u00a7f${SPAWN_RADIUS_MIN} \u00a7cand \u00a7f${SPAWN_RADIUS_MAX}\u00a7c.`,
    );
    safeSound(player, "note.bass", 0.7);
    await showZoneSettingsMenu(player, stateStore);
    return;
  }

  const usePos = Boolean(res.formValues[4]);
  let nextX;
  let nextZ;
  if (usePos) {
    let playerDimId = "";
    try {
      playerDimId = player.dimension.id;
    } catch {
      playerDimId = "";
    }
    if (playerDimId !== dimId) {
      safeSend(
        player,
        `${PREFIX_SHORT} \u00a7cYou must be in ${label} to use your current position as its center.`,
      );
      safeSound(player, "note.bass", 0.7);
      await showZoneSettingsMenu(player, stateStore);
      return;
    }
    try {
      nextX = Math.floor(player.location.x);
      nextZ = Math.floor(player.location.z);
    } catch {
      nextX = NaN;
      nextZ = NaN;
    }
  } else {
    const rawX = typeof res.formValues[2] === "string" ? res.formValues[2].trim() : "";
    const rawZ = typeof res.formValues[3] === "string" ? res.formValues[3].trim() : "";
    if (!/^-?\d+$/.test(rawX) || !/^-?\d+$/.test(rawZ)) {
      safeSend(
        player,
        `${PREFIX_SHORT} \u00a7cCenter X and Z must be valid whole-number coordinates.`,
      );
      safeSound(player, "note.bass", 0.7);
      await showZoneSettingsMenu(player, stateStore);
      return;
    }
    nextX = Number.parseInt(rawX, 10);
    nextZ = Number.parseInt(rawZ, 10);
  }
  if (
    !Number.isFinite(nextX) ||
    !Number.isFinite(nextZ) ||
    Math.abs(nextX) > SPAWN_MAX_CENTER_COORD ||
    Math.abs(nextZ) > SPAWN_MAX_CENTER_COORD
  ) {
    safeSend(
      player,
      `${PREFIX_SHORT} \u00a7cCenter coordinates must be between -${SPAWN_MAX_CENTER_COORD} and ${SPAWN_MAX_CENTER_COORD}.`,
    );
    safeSound(player, "note.bass", 0.7);
    await showZoneSettingsMenu(player, stateStore);
    return;
  }

  dc.enabled = nextEnabled;
  dc.radius = nextRadius;
  if (usePos || nextX !== center.x || nextZ !== center.z) {
    dc.centerOverride = { x: Math.trunc(nextX), z: Math.trunc(nextZ) };
  }
  stateStore.saveConfigToWorld();
  stateStore.notifyConfigChanged(`gui:zone:${dimId}`);
  safeSound(player, "random.orb", 1.2);
  safeSend(
    player,
    `${PREFIX_SHORT} \u00a7aUpdated \u00a7f${label}\u00a7a: ${nextEnabled ? "\u00a7aON" : "\u00a7cOFF"} \u00a77(r=${nextRadius}, center=${Math.trunc(nextX)},${Math.trunc(nextZ)}).`,
  );
  await showZoneSettingsMenu(player, stateStore);
}

/**
 * Operator ModalFormData for all 8 live subsystem & dimension toggles.
 * Deterministic formValues indices match `SP_TOGGLE_TARGETS` (`0..7`).
 *
 * @param {import("@minecraft/server").Player} player
 * @param {import("./stateStore.js").SpawnProtectionStateStore} stateStore
 */
async function showSubsystemTogglesForm(player, stateStore) {
  if (!isPlayerOperator(player)) {
    safeSend(player, `${PREFIX_SHORT} \u00a7cOperator permission required.`);
    return;
  }

  const labels = {
    overworld: "Overworld Protection",
    nether: "Nether Protection",
    the_end: "The End Protection",
    buffs: "Rolling Spawn Buffs",
    pvp: "PvP Protection",
    hostiles: "Hostile Mob Removal",
    border: "Visual Border Wall",
    adventure_mode: "Auto Adventure Mode",
  };

  const form = new ModalFormData().title("\u00a7eSubsystem Toggles");
  for (let i = 0; i < SP_TOGGLE_TARGETS.length; i++) {
    const key = SP_TOGGLE_TARGETS[i];
    form.toggle(labels[key] ?? key, { defaultValue: Boolean(stateStore.getToggle(key)) });
  }

  const res = await showFormAfterChatClose(player, form);
  if (!res || res.canceled || !Array.isArray(res.formValues)) {
    await showMainMenu(player, stateStore);
    return;
  }
  if (!isPlayerOperator(player)) {
    safeSend(player, `${PREFIX_SHORT} \u00a7cOperator permission required.`);
    return;
  }

  let changed = 0;
  for (let i = 0; i < SP_TOGGLE_TARGETS.length; i++) {
    const key = SP_TOGGLE_TARGETS[i];
    const next = Boolean(res.formValues[i]);
    if (stateStore.getToggle(key) !== next) {
      stateStore.setToggle(key, next);
      changed += 1;
    }
  }
  safeSound(player, "random.orb", 1.2);
  safeSend(
    player,
    changed > 0
      ? `${PREFIX_SHORT} \u00a7aSaved \u00a7f${changed} \u00a7asubsystem toggle update(s).`
      : `${PREFIX_SHORT} \u00a77No subsystem changes were made.`,
  );
  await showMainMenu(player, stateStore);
}

/**
 * Operator Allowed Builders manager (`ishisp:allowed_builders`).
 *
 * @param {import("@minecraft/server").Player} player
 * @param {import("./stateStore.js").SpawnProtectionStateStore} stateStore
 */
async function showBuildersMenu(player, stateStore) {
  if (!isPlayerOperator(player)) {
    safeSend(player, `${PREFIX_SHORT} \u00a7cOperator permission required.`);
    return;
  }
  const builders = [...stateStore.allowedBuilders].sort();
  const form = new ActionFormData()
    .title(`\u00a7eAllowed Builders \u00a78(${builders.length}/${MAX_ALLOWED_BUILDERS})`)
    .body(
      builders.length > 0
        ? "\u00a77Select a builder to revoke exemption, or add a new player."
        : "\u00a77No non-Operator builders are currently exempt.",
    )
    .button("\u00a7aAdd Allowed Builder\n\u00a78Grant spawn build access", ICON_ADD);

  for (let i = 0; i < builders.length; i++) {
    form.button(`\u00a7f${builders[i]}\n\u00a7cTap to revoke`, ICON_TRASH);
  }
  form.button("\u00a77Back", ICON_BACK);

  const res = await showFormAfterChatClose(player, form);
  if (!res || res.canceled || typeof res.selection !== "number") {
    return;
  }
  if (!isPlayerOperator(player)) {
    safeSend(player, `${PREFIX_SHORT} \u00a7cOperator permission required.`);
    return;
  }

  if (res.selection === 0) {
    await showAddBuilderForm(player, stateStore);
    return;
  }
  if (res.selection === builders.length + 1) {
    await showMainMenu(player, stateStore);
    return;
  }
  const targetName = builders[res.selection - 1];
  if (targetName) {
    const confirm = new MessageFormData()
      .title("\u00a7cRevoke Builder Access")
      .body(`\u00a77Revoke spawn build exemption from \u00a7f${targetName}\u00a77?`)
      .button1("\u00a77Cancel")
      .button2("\u00a7cRevoke");
    const cRes = await showFormAfterChatClose(player, confirm);
    if (cRes && !cRes.canceled && cRes.selection === 1 && isPlayerOperator(player)) {
      stateStore.setAllowedBuilder(targetName, false);
      safeSound(player, "random.orb", 0.9);
      safeSend(player, `${PREFIX_SHORT} \u00a7eRevoked spawn build access from \u00a7f${targetName}\u00a7e.`);
    }
  }
  await showBuildersMenu(player, stateStore);
}

/**
 * Operator ModalFormData to grant spawn build exemption by online selector or typed name.
 * Deterministic formValues indices:
 *   0: online player dropdown (index 0 = "-- Type name below --")
 *   1: manual player name textField
 *
 * @param {import("@minecraft/server").Player} player
 * @param {import("./stateStore.js").SpawnProtectionStateStore} stateStore
 */
async function showAddBuilderForm(player, stateStore) {
  if (!isPlayerOperator(player)) {
    safeSend(player, `${PREFIX_SHORT} \u00a7cOperator permission required.`);
    return;
  }
  let onlineNames = [];
  try {
    onlineNames = world
      .getAllPlayers()
      .filter((p) => p && p.isValid && typeof p.name === "string")
      .map((p) => p.name);
  } catch {
    onlineNames = [];
  }
  const options = ["-- Type name below --", ...onlineNames];
  const form = new ModalFormData()
    .title("\u00a7aAdd Allowed Builder")
    .dropdown("Online Player (optional)", options, { defaultValueIndex: 0 })
    .textField("Or Enter Player Name", "PlayerName", { defaultValue: "" });

  const res = await showFormAfterChatClose(player, form);
  if (!res || res.canceled || !Array.isArray(res.formValues)) {
    await showBuildersMenu(player, stateStore);
    return;
  }
  if (!isPlayerOperator(player)) {
    safeSend(player, `${PREFIX_SHORT} \u00a7cOperator permission required.`);
    return;
  }

  const pickIdx = Number(res.formValues[0]) || 0;
  const typed = typeof res.formValues[1] === "string" ? res.formValues[1] : "";
  const rawName = pickIdx > 0 && pickIdx < options.length ? options[pickIdx] : typed;
  const normalized = normalizeBuilderName(rawName);
  if (!normalized) {
    safeSend(player, `${PREFIX_SHORT} \u00a7cProvide a valid player name.`);
    safeSound(player, "note.bass", 0.7);
    await showBuildersMenu(player, stateStore);
    return;
  }

  const result = stateStore.setAllowedBuilder(normalized, true);
  if (!result.ok && result.reason === "limit_reached") {
    safeSend(player, `${PREFIX_SHORT} \u00a7cAllowed builder list is full (max ${MAX_ALLOWED_BUILDERS}).`);
    safeSound(player, "note.bass", 0.7);
  } else if (result.ok) {
    safeSound(player, "random.orb", 1.2);
    safeSend(player, `${PREFIX_SHORT} \u00a7aGranted spawn build access to \u00a7f${normalized}\u00a7a.`);
  }
  await showBuildersMenu(player, stateStore);
}

/**
 * Operator live Server Status viewer.
 *
 * @param {import("@minecraft/server").Player} player
 * @param {import("./stateStore.js").SpawnProtectionStateStore} stateStore
 */
async function showServerStatusMenu(player, stateStore) {
  if (!isPlayerOperator(player)) {
    safeSend(player, `${PREFIX_SHORT} \u00a7cOperator permission required.`);
    return;
  }
  const cfg = stateStore.config;
  const defaultSpawn = getWorldDefaultSpawnSafe();
  const fmt = (v) => (v ? "\u00a7aON" : "\u00a7cOFF");
  const fmtDim = (dimId, label) => {
    const d = cfg.dimensions[dimId];
    const c = resolveDimensionCenter(dimId, cfg, defaultSpawn);
    return `\u00a7f${label}: ${fmt(d.enabled)} \u00a77(r=${d.radius}, center=${c.x},${c.z})`;
  };
  const body = [
    fmtDim(OVERWORLD_ID, "Overworld"),
    fmtDim(NETHER_ID, "Nether"),
    fmtDim(THE_END_ID, "The End"),
    "",
    `\u00a77Buffs: ${fmt(cfg.buffs.enabled)}  \u00a77PvP Guard: ${fmt(cfg.pvp.enabled)}`,
    `\u00a77Hostile Sweep: ${fmt(cfg.hostileMobs.enabled)}  \u00a77Border Wall: ${fmt(cfg.visualBorder.enabled)}`,
    `\u00a77Auto Adventure: ${fmt(cfg.adventureMode.enabled)}`,
    `\u00a77Allowed Builders: \u00a7f${stateStore.allowedBuilders.size}/${MAX_ALLOWED_BUILDERS}`,
  ].join("\n");

  const form = new ActionFormData()
    .title("\u00a7eServer Status")
    .body(body)
    .button("\u00a77Back", ICON_BACK);

  const res = await showFormAfterChatClose(player, form);
  if (res && !res.canceled) {
    await showMainMenu(player, stateStore);
  }
}

/**
 * Role-aware Command Help viewer.
 *
 * @param {import("@minecraft/server").Player} player
 * @param {import("./stateStore.js").SpawnProtectionStateStore} stateStore
 */
async function showHelpMenu(player, stateStore) {
  const isOp = isPlayerOperator(player);
  const lines = [
    `\u00a7ePlayer Commands:`,
    `\u00a7a/sp:gui \u00a77- Open this menu`,
    `\u00a7a/sp:rtp \u00a77- Single-chunk safe wilderness teleport`,
    `\u00a7a/sp:spawn \u00a77- Return safely to Overworld spawn`,
    `\u00a7a/sp:unstuck \u00a77- Escape trapped blocks nearby`,
    `\u00a7a/sp:help [topic] \u00a77- Detailed command usage`,
  ];
  if (isOp) {
    lines.push(
      "",
      `\u00a7cOperator Commands:`,
      `\u00a7f/sp:status \u00a77- Show live zones & toggles`,
      `\u00a7f/sp:toggle <target> [enabled] \u00a77- Toggle subsystem`,
      `\u00a7f/sp:set <dimension> <radius> \u00a77- Set zone radius`,
      `\u00a7f/sp:center <dimension> <x> <z> \u00a77- Set zone center`,
      `\u00a7f/sp:allow <player> <enabled> \u00a77- Grant/revoke builder`,
    );
  }

  const form = new ActionFormData()
    .title("\u00a7fSpawn Protection Help")
    .body(lines.join("\n"))
    .button("\u00a77Back", ICON_BACK);

  const res = await showFormAfterChatClose(player, form);
  if (res && !res.canceled) {
    await showMainMenu(player, stateStore);
  }
}
