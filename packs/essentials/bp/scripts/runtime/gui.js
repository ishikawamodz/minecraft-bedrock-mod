/**
 * Touch-friendly Essentials GUI (`/es:gui`) using stable `@minecraft/server-ui` 2.0.0.
 *
 * Features:
 * - Vanilla texture icons on every ActionFormData button (zero RP required)
 * - Subtle throw-safe audio feedback (`playFeedbackSound`) on clicks, teleports, saves, & errors
 * - Personal + live offline-safe Shared Homes (including Share, Unshare, and Pending Invites)
 * - Teleport Requests (Send, Incoming Accept/Deny, Cancel Outgoing, Toggle Incoming)
 * - Built-in Paradox-style Command Help viewer
 * - Operator Quick Admin Tools (Heal, Feed, Gamemode, Time, Weather), Settings, & Live TPS HUD
 * - Deterministic `formValues` indices (no `.header()`, `.label()`, or `.divider()`),
 *   safe `UserBusy` chat-close retry (never `/damage`), concurrency lock, and click-time TOCTOU checks.
 */

import { GameMode, WeatherType, system, world } from "@minecraft/server";
import {
  ActionFormData,
  FormCancelationReason,
  MessageFormData,
  ModalFormData,
} from "@minecraft/server-ui";
import { formatHelpOverview } from "../logic/adminLogic.js";
import { PACK_VERSION, PREFIX, sanitizeConfig, snapSliderValue } from "../logic/config.js";
import {
  NETHER_ID,
  THE_END_ID,
  acceptShareInvite,
  createShareInvite,
  denyShareInvite,
  formatDimensionName,
  getHome,
  getIncomingShareInvites,
  listHomes,
  listSharesForHome,
  normalizeHomeName,
  setHome,
} from "../logic/homeLogic.js";
import {
  acceptRequest,
  cancelRequest,
  createRequest,
  denyRequest,
  getIncomingRequests,
  getOutgoingRequests,
} from "../logic/tprLogic.js";
import {
  applyPlayerTpsHudMode,
  formatCoords,
  isOperatorPlayer,
  playFeedbackSound,
  safeSendMessage,
} from "./stateStore.js";

const FORM_RETRY_ATTEMPTS = 10;
const FORM_RETRY_INTERVAL_TICKS = 10;

// Verified vanilla Bedrock texture paths (no Resource Pack required)
const ICON_HOME = "textures/items/bed_red.png";
const ICON_TPR = "textures/items/ender_pearl.png";
const ICON_SHARED = "textures/ui/FriendsIcon.png";
const ICON_SET = "textures/ui/refresh_light.png";
const ICON_TRASH = "textures/ui/icon_trash.png";
const ICON_ACCEPT = "textures/ui/check.png";
const ICON_DENY = "textures/ui/cancel.png";
const ICON_GEAR = "textures/ui/gear.png";
const ICON_TPS = "textures/items/clock_item.png";
const ICON_ADMIN = "textures/items/diamond_sword.png";
const ICON_BOOK = "textures/items/book_writable.png";
const ICON_BACK = "textures/ui/back_button_default.png";
const ICON_OVERWORLD = "textures/blocks/grass_side_carried.png";
const ICON_NETHER = "textures/blocks/netherrack.png";
const ICON_END = "textures/blocks/end_stone.png";
const ICON_HEAL = "textures/items/apple_golden.png";
const ICON_FEED = "textures/items/beef_cooked.png";

/**
 * Picks a vanilla dimension icon for a home waypoint button.
 *
 * @param {string} dimensionId
 * @returns {string}
 */
function getDimensionIcon(dimensionId) {
  if (dimensionId === NETHER_ID) return ICON_NETHER;
  if (dimensionId === THE_END_ID) return ICON_END;
  return ICON_OVERWORLD;
}

/**
 * Safely fetches all online players without throwing on transient engine errors.
 *
 * @returns {import("@minecraft/server").Player[]}
 */
function safeGetAllPlayers() {
  try {
    return world.getAllPlayers();
  } catch {
    return [];
  }
}

/**
 * Checks whether a player currently holds Operator (`CommandPermissionLevel.Admin`) permission.
 *
 * @param {import("@minecraft/server").Player | null | undefined} player
 * @returns {boolean}
 */
function isOperator(player) {
  return isOperatorPlayer(player);
}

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
 * Shows a form to `player`, retrying every 10 ticks up to 10 attempts (5s)
 * when the player still has chat open (`FormCancelationReason.UserBusy`).
 * Never uses `/damage`.
 *
 * @param {import("@minecraft/server").Player} player
 * @param {ActionFormData | ModalFormData} form
 * @param {import("./stateStore.js").EssentialsStateStore} [_stateStore]
 * @returns {Promise<any>}
 */
export async function showFormAfterChatClose(player, form, _stateStore) {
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
 * Entry point invoked by `/es:gui` inside `system.run(...)`.
 * Prevents duplicate concurrent form loops via `stateStore.activeGuiPlayers`.
 *
 * @param {import("@minecraft/server").Player} player
 * @param {import("./stateStore.js").EssentialsStateStore} stateStore
 */
export function openEssentialsGui(player, stateStore) {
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
      // Ignore transient runtime/disconnect errors
    } finally {
      stateStore.activeGuiPlayers.delete(player.id);
    }
  })();
}

/**
 * Main Essentials menu (`ActionFormData`) with vanilla icons and live status counts.
 *
 * @param {import("@minecraft/server").Player} player
 * @param {import("./stateStore.js").EssentialsStateStore} stateStore
 */
async function showMainMenu(player, stateStore) {
  if (!player || !player.isValid) {
    return;
  }

  const op = isOperator(player);
  const nowTick = system.currentTick;
  const ownHomesCount = listHomes(stateStore.readPlayerHomes(player)).length;
  const shareInvitesCount = getIncomingShareInvites(
    stateStore.shareInviteState,
    player.id,
    nowTick,
  ).length;
  const tprInCount = getIncomingRequests(stateStore.tprState, player.id, nowTick).length;
  const hudMode = stateStore.tpsHudModeByPlayer.get(player.id) ?? "off";

  const actions = [];
  const form = new ActionFormData()
    .title(`\u00a7bEssentials \u00a78v${PACK_VERSION}`)
    .body(
      `\u00a77Homes: \u00a7f${ownHomesCount}/${stateStore.config.maxHomes}` +
        (shareInvitesCount > 0 ? ` \u00a7d(${shareInvitesCount} share invite)` : "") +
        `\n\u00a77Incoming TPR: \u00a7f${tprInCount}`,
    );

  form.button(
    `\u00a7fHomes\n\u00a78${ownHomesCount}/${stateStore.config.maxHomes} saved${shareInvitesCount > 0 ? ` | ${shareInvitesCount} invite` : ""}`,
    ICON_HOME,
  );
  actions.push("homes");

  form.button(
    `\u00a7fTeleport Requests\n\u00a78${tprInCount > 0 ? `${tprInCount} incoming` : "Send & manage TPR"}`,
    ICON_TPR,
  );
  actions.push("tpr");

  if (op) {
    form.button("\u00a7fAdmin Quick Tools\n\u00a78Heal, Feed, Mode, Time, Weather", ICON_ADMIN);
    actions.push("op_admin");

    form.button("\u00a7fOperator Settings\n\u00a78Toggle features & cooldowns", ICON_GEAR);
    actions.push("op_settings");

    form.button(`\u00a7fLive TPS HUD\n\u00a78Current: ${hudMode.toUpperCase()}`, ICON_TPS);
    actions.push("op_tps_hud");
  }

  form.button("\u00a7fCommand Help\n\u00a78/es:* reference", ICON_BOOK);
  actions.push("help");

  const res = await showFormAfterChatClose(player, form, stateStore);
  if (!res || res.canceled || typeof res.selection !== "number" || !player.isValid) {
    return;
  }

  playFeedbackSound(player, "click");
  const selected = actions[res.selection];
  if (selected === "homes") {
    await showHomesMenu(player, stateStore);
  } else if (selected === "tpr") {
    await showTprMenu(player, stateStore);
  } else if (selected === "op_admin") {
    await showOperatorAdminMenu(player, stateStore);
  } else if (selected === "op_settings") {
    await showOperatorSettingsMenu(player, stateStore);
  } else if (selected === "op_tps_hud") {
    await showOperatorTpsHudMenu(player, stateStore);
  } else if (selected === "help") {
    await showHelpMenu(player, stateStore);
  }
}

/**
 * Homes sub-menu: tap any owned or live shared home to teleport, manage share invites,
 * share/unshare, set home here, or delete a home.
 *
 * @param {import("@minecraft/server").Player} player
 * @param {import("./stateStore.js").EssentialsStateStore} stateStore
 */
async function showHomesMenu(player, stateStore) {
  if (!player || !player.isValid) {
    return;
  }
  if (!stateStore.config.homesEnabled) {
    safeSendMessage(player, `${PREFIX} \u00a7cHomes are currently disabled.`);
    playFeedbackSound(player, "error");
    return;
  }

  const record = stateStore.readPlayerHomeRecord(player);
  const homes = listHomes(record.homes);
  const sharedHomes = stateStore.listLiveSharedHomesForPlayer(player);
  const pendingInvites = getIncomingShareInvites(
    stateStore.shareInviteState,
    player.id,
    system.currentTick,
  );

  const actions = [];
  const form = new ActionFormData()
    .title("\u00a7bHomes")
    .body(
      `\u00a77Personal: \u00a7f${homes.length}/${stateStore.config.maxHomes} \u00a78| \u00a77Shared With You: \u00a7d${sharedHomes.length}`,
    );

  if (pendingInvites.length > 0) {
    form.button(
      `\u00a7dPending Share Invites (${pendingInvites.length})\n\u00a78Tap to accept or deny`,
      ICON_SHARED,
    );
    actions.push({ kind: "invites" });
  }

  for (const h of homes) {
    const shareCount = listSharesForHome(record, h.name).length;
    const shareTag = shareCount > 0 ? ` [${shareCount} shared]` : "";
    form.button(
      `\u00a7f${h.name}\u00a7d${shareTag}\n\u00a78${Math.floor(h.x)}, ${Math.floor(h.y)}, ${Math.floor(h.z)} (${formatDimensionName(h.dimensionId)})`,
      getDimensionIcon(h.dimensionId),
    );
    actions.push({ kind: "tp_own", name: h.name });
  }

  for (const s of sharedHomes) {
    form.button(
      `\u00a7d${s.alias} \u00a77(by ${s.ownerName})\n\u00a78${Math.floor(s.x)}, ${Math.floor(s.y)}, ${Math.floor(s.z)} (${formatDimensionName(s.dimensionId)})`,
      ICON_SHARED,
    );
    actions.push({ kind: "tp_shared", ref: s.alias });
  }

  form.button("\u00a7aSet Home Here\n\u00a78Save current coordinates", ICON_SET);
  actions.push({ kind: "set" });

  if (homes.length > 0) {
    form.button("\u00a7dShare / Unshare Home\n\u00a78Live offline-safe sharing", ICON_SHARED);
    actions.push({ kind: "share_manage" });

    form.button("\u00a7cDelete Home\n\u00a78Remove a saved home", ICON_TRASH);
    actions.push({ kind: "delete" });
  }

  form.button("Back to Main Menu", ICON_BACK);
  actions.push({ kind: "main" });

  const res = await showFormAfterChatClose(player, form, stateStore);
  if (!res || res.canceled || typeof res.selection !== "number" || !player.isValid) {
    return;
  }

  const chosen = actions[res.selection];
  if (!chosen) {
    return;
  }
  playFeedbackSound(player, "click");

  if (chosen.kind === "main") {
    await showMainMenu(player, stateStore);
    return;
  }
  if (!stateStore.config.homesEnabled) {
    safeSendMessage(player, `${PREFIX} \u00a7cHomes are currently disabled.`);
    playFeedbackSound(player, "error");
    return;
  }

  if (chosen.kind === "invites") {
    await showShareInvitesMenu(player, stateStore);
    return;
  }
  if (chosen.kind === "set") {
    await showSetHomeForm(player, stateStore);
    return;
  }
  if (chosen.kind === "share_manage") {
    await showManageHomeSharesMenu(player, stateStore);
    return;
  }
  if (chosen.kind === "delete") {
    await showDeleteHomeMenu(player, stateStore);
    return;
  }

  // Teleport to chosen owned or live shared home (click-time TOCTOU re-validation)
  const tick = system.currentTick;
  const remaining = stateStore.getCooldownRemainingSec(
    stateStore.homeCooldownUntilTick,
    player.id,
    tick,
  );
  if (remaining > 0) {
    safeSendMessage(
      player,
      `${PREFIX} \u00a7ePlease wait \u00a76${remaining}s \u00a7ebefore teleporting to a home again.`,
    );
    playFeedbackSound(player, "error");
    return;
  }

  if (chosen.kind === "tp_own") {
    const latest = getHome(stateStore.readPlayerHomes(player), chosen.name);
    if (!latest.ok) {
      safeSendMessage(player, `${PREFIX} \u00a7cHome "${chosen.name}" not found.`);
      playFeedbackSound(player, "error");
      return;
    }
    const tp = stateStore.safeTeleport(player, latest.home);
    if (!tp.ok) {
      safeSendMessage(player, `${PREFIX} \u00a7c${tp.reason}`);
      playFeedbackSound(player, "error");
      return;
    }
    stateStore.setCooldownSec(
      stateStore.homeCooldownUntilTick,
      player.id,
      tick,
      stateStore.config.homeCooldownSec,
    );
    safeSendMessage(
      player,
      `${PREFIX} \u00a7aTeleported to home \u00a7f${latest.name} \u00a7a(${formatCoords(latest.home)}\u00a7a).`,
    );
    playFeedbackSound(player, "teleport");
    return;
  }

  // Live shared home teleport (offline-safe)
  const resolved = stateStore.resolveAccessibleHome(player, chosen.ref);
  if (!resolved.ok) {
    safeSendMessage(player, `${PREFIX} \u00a7cThat shared home is no longer available.`);
    playFeedbackSound(player, "error");
    return;
  }
  const tp = stateStore.safeTeleport(player, resolved.home);
  if (!tp.ok) {
    safeSendMessage(player, `${PREFIX} \u00a7c${tp.reason}`);
    playFeedbackSound(player, "error");
    return;
  }
  stateStore.setCooldownSec(
    stateStore.homeCooldownUntilTick,
    player.id,
    tick,
    stateStore.config.homeCooldownSec,
  );
  safeSendMessage(
    player,
    `${PREFIX} \u00a7aTeleported to shared home \u00a7d${resolved.alias} \u00a77(by ${resolved.ownerName}) \u00a7a(${formatCoords(resolved.home)}\u00a7a).`,
  );
  playFeedbackSound(player, "teleport");
}

/**
 * Pending Home Share Invites sub-menu (`ActionFormData`).
 *
 * @param {import("@minecraft/server").Player} player
 * @param {import("./stateStore.js").EssentialsStateStore} stateStore
 */
async function showShareInvitesMenu(player, stateStore) {
  if (!player || !player.isValid) {
    return;
  }
  const invites = getIncomingShareInvites(
    stateStore.shareInviteState,
    player.id,
    system.currentTick,
  );
  if (invites.length === 0) {
    safeSendMessage(player, `${PREFIX} \u00a7eYou have no pending home share invites.`);
    return;
  }

  const form = new ActionFormData()
    .title("\u00a7dHome Share Invites")
    .body("Select an invite to accept or decline:");

  for (const inv of invites) {
    form.button(`\u00a7f${inv.ownerName}:${inv.homeName}\n\u00a78From ${inv.ownerName}`, ICON_SHARED);
  }
  form.button("Back to Homes", ICON_BACK);

  const res = await showFormAfterChatClose(player, form, stateStore);
  if (!res || res.canceled || typeof res.selection !== "number" || !player.isValid) {
    return;
  }
  playFeedbackSound(player, "click");
  if (res.selection === invites.length) {
    await showHomesMenu(player, stateStore);
    return;
  }

  const chosen = invites[res.selection];
  if (!chosen) return;

  const decisionForm = new ActionFormData()
    .title(`Share: ${chosen.ownerName}:${chosen.homeName}`)
    .body(`${chosen.ownerName} wants to share home "${chosen.homeName}" with you.`)
    .button("\u00a7aAccept Share", ICON_ACCEPT)
    .button("\u00a7cDecline", ICON_DENY)
    .button("Back", ICON_BACK);

  const decision = await showFormAfterChatClose(player, decisionForm, stateStore);
  if (!decision || decision.canceled || typeof decision.selection !== "number" || !player.isValid) {
    return;
  }
  if (decision.selection === 2) {
    playFeedbackSound(player, "click");
    await showShareInvitesMenu(player, stateStore);
    return;
  }

  if (decision.selection === 0) {
    const taken = acceptShareInvite(stateStore.shareInviteState, {
      recipientId: player.id,
      query: `${chosen.ownerName}:${chosen.homeName}`,
      nowTick: system.currentTick,
    });
    if (!taken.ok) {
      safeSendMessage(player, `${PREFIX} \u00a7eThat share invite has already expired.`);
      playFeedbackSound(player, "error");
      return;
    }
    const acc = stateStore.acceptHomeShare(
      player,
      taken.invite.ownerId,
      taken.invite.ownerName,
      taken.invite.homeName,
    );
    if (!acc.ok) {
      safeSendMessage(player, `${PREFIX} \u00a7cCould not accept shared home.`);
      playFeedbackSound(player, "error");
      return;
    }
    safeSendMessage(
      player,
      `${PREFIX} \u00a7aAccepted shared home \u00a7d${acc.ownerName}:${acc.homeName}\u00a7a.`,
    );
    playFeedbackSound(player, "success");
    return;
  }

  const denied = denyShareInvite(stateStore.shareInviteState, {
    recipientId: player.id,
    query: `${chosen.ownerName}:${chosen.homeName}`,
    nowTick: system.currentTick,
  });
  if (denied.ok) {
    safeSendMessage(
      player,
      `${PREFIX} \u00a7eDeclined shared home \u00a7f${denied.invite.ownerName}:${denied.invite.homeName}\u00a7e.`,
    );
    playFeedbackSound(player, "click");
  }
}

/**
 * Manage Shares for owned homes (`Share with Online Player` or `Revoke Existing Share`).
 *
 * @param {import("@minecraft/server").Player} player
 * @param {import("./stateStore.js").EssentialsStateStore} stateStore
 */
async function showManageHomeSharesMenu(player, stateStore) {
  if (!player || !player.isValid) {
    return;
  }
  const record = stateStore.readPlayerHomeRecord(player);
  const homes = listHomes(record.homes);
  if (homes.length === 0) {
    safeSendMessage(player, `${PREFIX} \u00a77You have no homes to share.`);
    return;
  }

  const form = new ActionFormData()
    .title("\u00a7dShare / Unshare Home")
    .body("Select one of your homes to manage live sharing:");

  for (const h of homes) {
    const shared = listSharesForHome(record, h.name);
    form.button(
      `\u00a7f${h.name}\n\u00a78${shared.length > 0 ? `Shared with ${shared.length} player(s)` : "Not shared"}`,
      getDimensionIcon(h.dimensionId),
    );
  }
  form.button("Back to Homes", ICON_BACK);

  const res = await showFormAfterChatClose(player, form, stateStore);
  if (!res || res.canceled || typeof res.selection !== "number" || !player.isValid) {
    return;
  }
  playFeedbackSound(player, "click");
  if (res.selection === homes.length) {
    await showHomesMenu(player, stateStore);
    return;
  }

  const selectedHome = homes[res.selection];
  if (!selectedHome) return;

  const latestRecord = stateStore.readPlayerHomeRecord(player);
  const currentShares = listSharesForHome(latestRecord, selectedHome.name);
  const onlineOthers = safeGetAllPlayers()
    .filter(
      (p) =>
        p &&
        p.isValid &&
        p.id !== player.id &&
        !currentShares.some((s) => s.id === p.id),
    )
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

  const subActions = [];
  const subForm = new ActionFormData()
    .title(`Sharing: ${selectedHome.name}`)
    .body(
      currentShares.length > 0
        ? `Currently shared with: ${currentShares.map((s) => s.name).join(", ")}`
        : "Not shared with anyone yet.",
    );

  for (const other of onlineOthers) {
    subForm.button(`\u00a7aShare with ${other.name}`, ICON_ACCEPT);
    subActions.push({ kind: "share", target: other });
  }
  for (const existing of currentShares) {
    subForm.button(`\u00a7cRevoke: ${existing.name}`, ICON_DENY);
    subActions.push({ kind: "unshare", id: existing.id, name: existing.name });
  }
  if (currentShares.length > 1) {
    subForm.button("\u00a7cRevoke All Shares", ICON_TRASH);
    subActions.push({ kind: "unshare_all" });
  }
  subForm.button("Back", ICON_BACK);
  subActions.push({ kind: "back" });

  const subRes = await showFormAfterChatClose(player, subForm, stateStore);
  if (!subRes || subRes.canceled || typeof subRes.selection !== "number" || !player.isValid) {
    return;
  }
  const chosen = subActions[subRes.selection];
  if (!chosen) return;
  if (chosen.kind === "back") {
    playFeedbackSound(player, "click");
    await showManageHomeSharesMenu(player, stateStore);
    return;
  }

  if (chosen.kind === "share") {
    const target = chosen.target;
    if (!target || !target.isValid) {
      safeSendMessage(player, `${PREFIX} \u00a7cThat player is no longer online.`);
      playFeedbackSound(player, "error");
      return;
    }
    const created = createShareInvite(stateStore.shareInviteState, {
      ownerId: player.id,
      ownerName: player.name,
      recipientId: target.id,
      recipientName: target.name,
      homeName: selectedHome.name,
      nowTick: system.currentTick,
    });
    if (!created.ok) {
      safeSendMessage(
        player,
        `${PREFIX} \u00a7eYou already have a pending share invite to \u00a7f${target.name}\u00a7e.`,
      );
      playFeedbackSound(player, "error");
      return;
    }
    safeSendMessage(
      target,
      `${PREFIX} \u00a7b${player.name} \u00a77wants to share home \u00a7f${selectedHome.name} \u00a77with you. Type \u00a7a/es:home accept \u00a77or open \u00a7a/es:gui\u00a77.`,
    );
    playFeedbackSound(target, "notify");
    safeSendMessage(
      player,
      `${PREFIX} \u00a7aSent share invite for \u00a7f${selectedHome.name} \u00a7ato \u00a7f${target.name}\u00a7a.`,
    );
    playFeedbackSound(player, "success");
    return;
  }

  const query = chosen.kind === "unshare_all" ? "all" : chosen.id;
  const revoked = stateStore.unshareHome(player, selectedHome.name, query);
  if (!revoked.ok) {
    safeSendMessage(player, `${PREFIX} \u00a7cCould not revoke share.`);
    playFeedbackSound(player, "error");
    return;
  }
  const names = revoked.removed.map((r) => r.name).join(", ");
  safeSendMessage(
    player,
    `${PREFIX} \u00a7eRevoked access to \u00a7f${revoked.homeName} \u00a7efrom: \u00a7f${names}\u00a7e.`,
  );
  playFeedbackSound(player, "success");
}

/**
 * Set Home modal form (`ModalFormData` with single textField).
 *
 * @param {import("@minecraft/server").Player} player
 * @param {import("./stateStore.js").EssentialsStateStore} stateStore
 */
async function showSetHomeForm(player, stateStore) {
  if (!player || !player.isValid) {
    return;
  }

  const form = new ModalFormData()
    .title("Set Home Here")
    .textField("Home Name (a-z, 0-9, _, -)", "home", { defaultValue: "home" });

  const res = await showFormAfterChatClose(player, form, stateStore);
  if (!res || res.canceled || !Array.isArray(res.formValues) || !player.isValid) {
    return;
  }
  if (!stateStore.config.homesEnabled) {
    safeSendMessage(player, `${PREFIX} \u00a7cHomes are currently disabled.`);
    playFeedbackSound(player, "error");
    return;
  }

  const normalized = normalizeHomeName(res.formValues[0]);
  if (!normalized) {
    safeSendMessage(
      player,
      `${PREFIX} \u00a7cInvalid home name. Use 1-24 letters, numbers, "_" or "-".`,
    );
    playFeedbackSound(player, "error");
    return;
  }
  const loc = stateStore.capturePlayerLocation(player);
  if (!loc) {
    safeSendMessage(player, `${PREFIX} \u00a7cCould not read your current location.`);
    playFeedbackSound(player, "error");
    return;
  }
  const latestHomes = stateStore.readPlayerHomes(player);
  const result = setHome(latestHomes, normalized, loc, stateStore.config.maxHomes);
  if (!result.ok) {
    if (result.reason === "limit_reached") {
      safeSendMessage(
        player,
        `${PREFIX} \u00a7cHome limit reached (\u00a7f${result.maxHomes}\u00a7c). Delete a home first.`,
      );
    } else {
      safeSendMessage(player, `${PREFIX} \u00a7cCould not set home "${normalized}".`);
    }
    playFeedbackSound(player, "error");
    return;
  }
  if (!stateStore.writePlayerHomes(player, result.homes)) {
    safeSendMessage(player, `${PREFIX} \u00a7cFailed to save home "${normalized}".`);
    playFeedbackSound(player, "error");
    return;
  }
  safeSendMessage(
    player,
    `${PREFIX} \u00a7a${result.replaced ? "Updated" : "Set"} home \u00a7f${result.name} \u00a7aat ${formatCoords(result.home)}\u00a7a.`,
  );
  playFeedbackSound(player, "success");
}

/**
 * Delete Home sub-menu (`ActionFormData`).
 *
 * @param {import("@minecraft/server").Player} player
 * @param {import("./stateStore.js").EssentialsStateStore} stateStore
 */
async function showDeleteHomeMenu(player, stateStore) {
  if (!player || !player.isValid) {
    return;
  }
  const homes = listHomes(stateStore.readPlayerHomes(player));
  if (homes.length === 0) {
    safeSendMessage(player, `${PREFIX} \u00a77You have no homes to delete.`);
    return;
  }

  const form = new ActionFormData()
    .title("\u00a7cDelete Home")
    .body("Tap a home to delete it (any active shares will also be revoked):");

  for (const h of homes) {
    form.button(`\u00a7cDelete: \u00a7f${h.name}`, ICON_TRASH);
  }
  form.button("Back to Homes", ICON_BACK);

  const res = await showFormAfterChatClose(player, form, stateStore);
  if (!res || res.canceled || typeof res.selection !== "number" || !player.isValid) {
    return;
  }
  if (res.selection === homes.length) {
    playFeedbackSound(player, "click");
    await showHomesMenu(player, stateStore);
    return;
  }
  if (!stateStore.config.homesEnabled) {
    safeSendMessage(player, `${PREFIX} \u00a7cHomes are currently disabled.`);
    playFeedbackSound(player, "error");
    return;
  }

  const targetHome = homes[res.selection];
  if (!targetHome) {
    return;
  }

  playFeedbackSound(player, "click");
  const confirmForm = new MessageFormData()
    .title(`\u00a7cDelete "${targetHome.name}"?`)
    .body(
      `Are you sure you want to permanently delete home "${targetHome.name}"?\nAny active shares for this home will also be revoked.`,
    )
    .button1("\u00a7cCancel")
    .button2("\u00a7aYes, Delete");

  const confirmRes = await showFormAfterChatClose(player, confirmForm, stateStore);
  if (!confirmRes || confirmRes.canceled || confirmRes.selection !== 1 || !player.isValid) {
    if (player.isValid) {
      playFeedbackSound(player, "click");
    }
    return;
  }
  if (!stateStore.config.homesEnabled) {
    safeSendMessage(player, `${PREFIX} \u00a7cHomes are currently disabled.`);
    playFeedbackSound(player, "error");
    return;
  }

  const del = stateStore.deleteOwnedHome(player, targetHome.name);
  if (!del.ok) {
    safeSendMessage(player, `${PREFIX} \u00a7cHome "${targetHome.name}" not found.`);
    playFeedbackSound(player, "error");
    return;
  }
  safeSendMessage(player, `${PREFIX} \u00a7eDeleted home \u00a7f${del.name}\u00a7e.`);
  playFeedbackSound(player, "success");
}

/**
 * Teleport Requests (TPR) sub-menu (`ActionFormData`).
 *
 * @param {import("@minecraft/server").Player} player
 * @param {import("./stateStore.js").EssentialsStateStore} stateStore
 */
async function showTprMenu(player, stateStore) {
  if (!player || !player.isValid) {
    return;
  }

  const nowTick = system.currentTick;
  const incoming = getIncomingRequests(stateStore.tprState, player.id, nowTick);
  const outgoing = getOutgoingRequests(stateStore.tprState, player.id, nowTick);
  const prefs = stateStore.readPlayerPrefs(player);

  const form = new ActionFormData()
    .title("\u00a7bTeleport Requests")
    .body(
      `Incoming: ${incoming.length} | Outgoing: ${outgoing.length}\nIncoming TPR: ${prefs.tpToggle ? "ON" : "OFF"}`,
    )
    .button("Send Request", ICON_TPR)
    .button(`Incoming Requests (${incoming.length})`, ICON_ACCEPT)
    .button(`Cancel Outgoing (${outgoing.length})`, ICON_DENY)
    .button(`Toggle Incoming TPR (${prefs.tpToggle ? "ON" : "OFF"})`, ICON_GEAR)
    .button("Back to Main Menu", ICON_BACK);

  const res = await showFormAfterChatClose(player, form, stateStore);
  if (!res || res.canceled || typeof res.selection !== "number" || !player.isValid) {
    return;
  }
  playFeedbackSound(player, "click");

  if (res.selection === 0) {
    await showTprSendMenu(player, stateStore);
  } else if (res.selection === 1) {
    await showTprIncomingMenu(player, stateStore);
  } else if (res.selection === 2) {
    executeGuiTprCancel(player, stateStore);
  } else if (res.selection === 3) {
    const latestPrefs = stateStore.readPlayerPrefs(player);
    latestPrefs.tpToggle = !latestPrefs.tpToggle;
    stateStore.writePlayerPrefs(player, latestPrefs);
    safeSendMessage(
      player,
      latestPrefs.tpToggle
        ? `${PREFIX} \u00a7aIncoming teleport requests are now \u00a7fENABLED\u00a7a.`
        : `${PREFIX} \u00a7eIncoming teleport requests are now \u00a7fDISABLED\u00a7e.`,
    );
    playFeedbackSound(player, "success");
  } else if (res.selection === 4) {
    await showMainMenu(player, stateStore);
  }
}

/**
 * Send TPR sub-menu listing online non-self players.
 *
 * @param {import("@minecraft/server").Player} player
 * @param {import("./stateStore.js").EssentialsStateStore} stateStore
 */
async function showTprSendMenu(player, stateStore) {
  if (!player || !player.isValid) {
    return;
  }
  if (!stateStore.config.tprEnabled) {
    safeSendMessage(player, `${PREFIX} \u00a7cTeleport requests are currently disabled.`);
    playFeedbackSound(player, "error");
    return;
  }

  const others = safeGetAllPlayers()
    .filter((p) => p && p.isValid && p.id !== player.id)
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

  if (others.length === 0) {
    safeSendMessage(player, `${PREFIX} \u00a7eNo other players are online.`);
    playFeedbackSound(player, "error");
    return;
  }

  const form = new ActionFormData()
    .title("Send Teleport Request")
    .body("Select a player to request a teleport to:");

  for (const target of others) {
    form.button(target.name, ICON_SHARED);
  }
  form.button("Back to TPR Menu", ICON_BACK);

  const res = await showFormAfterChatClose(player, form, stateStore);
  if (!res || res.canceled || typeof res.selection !== "number" || !player.isValid) {
    return;
  }
  if (res.selection === others.length) {
    playFeedbackSound(player, "click");
    await showTprMenu(player, stateStore);
    return;
  }
  if (!stateStore.config.tprEnabled) {
    safeSendMessage(player, `${PREFIX} \u00a7cTeleport requests are currently disabled.`);
    playFeedbackSound(player, "error");
    return;
  }

  const selectedTarget = others[res.selection];
  if (!selectedTarget || !selectedTarget.isValid) {
    safeSendMessage(player, `${PREFIX} \u00a7cThat player is no longer online.`);
    playFeedbackSound(player, "error");
    return;
  }

  const targetPrefs = stateStore.readPlayerPrefs(selectedTarget);
  if (!targetPrefs.tpToggle) {
    safeSendMessage(
      player,
      `${PREFIX} \u00a7c${selectedTarget.name} has teleport requests disabled.`,
    );
    playFeedbackSound(player, "error");
    return;
  }

  const created = createRequest(stateStore.tprState, {
    requesterId: player.id,
    requesterName: player.name,
    targetId: selectedTarget.id,
    targetName: selectedTarget.name,
    nowTick: system.currentTick,
    cooldownSec: stateStore.config.tprCooldownSec,
    timeoutSec: stateStore.config.tprTimeoutSec,
    targetAcceptsTpr: true,
  });

  if (!created.ok) {
    if (created.reason === "duplicate") {
      safeSendMessage(
        player,
        `${PREFIX} \u00a7eYou already have an active teleport request to \u00a7f${selectedTarget.name}\u00a7e.`,
      );
    } else if (created.reason === "cooldown") {
      safeSendMessage(
        player,
        `${PREFIX} \u00a7ePlease wait \u00a76${created.remainingSec}s \u00a7ebefore sending another request.`,
      );
    } else {
      safeSendMessage(player, `${PREFIX} \u00a7cCould not create teleport request.`);
    }
    playFeedbackSound(player, "error");
    return;
  }

  const timeoutSec = stateStore.config.tprTimeoutSec;
  safeSendMessage(
    selectedTarget,
    `${PREFIX} \u00a7b${player.name} \u00a77wants to teleport to you. Type \u00a7a/es:tpr accept \u00a77or \u00a7c/es:tpr deny \u00a77(${timeoutSec}s).`,
  );
  playFeedbackSound(selectedTarget, "notify");
  safeSendMessage(
    player,
    `${PREFIX} \u00a7aSent teleport request to \u00a7f${selectedTarget.name} \u00a77(expires in ${timeoutSec}s).`,
  );
  playFeedbackSound(player, "success");
}

/**
 * Incoming TPR requests sub-menu: tap a requester to Accept or Deny.
 *
 * @param {import("@minecraft/server").Player} player
 * @param {import("./stateStore.js").EssentialsStateStore} stateStore
 */
async function showTprIncomingMenu(player, stateStore) {
  if (!player || !player.isValid) {
    return;
  }

  const incoming = getIncomingRequests(stateStore.tprState, player.id, system.currentTick);
  if (incoming.length === 0) {
    safeSendMessage(player, `${PREFIX} \u00a7eYou have no pending incoming teleport requests.`);
    return;
  }

  const form = new ActionFormData()
    .title("Incoming Requests")
    .body("Select a request to accept or deny:");

  for (const req of incoming) {
    form.button(req.requesterName, ICON_SHARED);
  }
  form.button("Back to TPR Menu", ICON_BACK);

  const res = await showFormAfterChatClose(player, form, stateStore);
  if (!res || res.canceled || typeof res.selection !== "number" || !player.isValid) {
    return;
  }
  playFeedbackSound(player, "click");
  if (res.selection === incoming.length) {
    await showTprMenu(player, stateStore);
    return;
  }

  const chosenReq = incoming[res.selection];
  if (!chosenReq) {
    return;
  }

  const decisionForm = new ActionFormData()
    .title(`Request from ${chosenReq.requesterName}`)
    .body(`${chosenReq.requesterName} wants to teleport to you.`)
    .button("\u00a7aAccept", ICON_ACCEPT)
    .button("\u00a7cDeny", ICON_DENY)
    .button("Back", ICON_BACK);

  const decision = await showFormAfterChatClose(player, decisionForm, stateStore);
  if (!decision || decision.canceled || typeof decision.selection !== "number" || !player.isValid) {
    return;
  }

  if (decision.selection === 2) {
    playFeedbackSound(player, "click");
    await showTprIncomingMenu(player, stateStore);
    return;
  }

  if (decision.selection === 0) {
    if (!stateStore.config.tprEnabled) {
      safeSendMessage(player, `${PREFIX} \u00a7cTeleport requests are currently disabled.`);
      playFeedbackSound(player, "error");
      return;
    }
    const accepted = acceptRequest(stateStore.tprState, {
      targetId: player.id,
      requesterId: chosenReq.requesterId,
      nowTick: system.currentTick,
    });
    if (!accepted.ok) {
      safeSendMessage(player, `${PREFIX} \u00a7eThat teleport request has already expired.`);
      playFeedbackSound(player, "error");
      return;
    }
    const requester = safeGetAllPlayers().find(
      (p) => p && p.isValid && p.id === accepted.request.requesterId,
    );
    if (!requester) {
      safeSendMessage(player, `${PREFIX} \u00a7c${accepted.request.requesterName} is no longer online.`);
      playFeedbackSound(player, "error");
      return;
    }
    const safeDest = stateStore.resolveSafeTprDestination(player);
    if (!safeDest.ok) {
      safeSendMessage(player, `${PREFIX} \u00a7cTeleport cancelled: ${safeDest.reason}`);
      safeSendMessage(requester, `${PREFIX} \u00a7cTeleport cancelled: ${safeDest.reason}`);
      playFeedbackSound(player, "error");
      playFeedbackSound(requester, "error");
      return;
    }
    const tp = stateStore.safeTeleport(requester, safeDest.location);
    if (!tp.ok) {
      safeSendMessage(player, `${PREFIX} \u00a7cTeleport failed: ${tp.reason}`);
      safeSendMessage(requester, `${PREFIX} \u00a7cTeleport failed: ${tp.reason}`);
      playFeedbackSound(player, "error");
      playFeedbackSound(requester, "error");
      return;
    }
    safeSendMessage(
      player,
      `${PREFIX} \u00a7aAccepted teleport request from \u00a7f${requester.name}\u00a7a.`,
    );
    safeSendMessage(requester, `${PREFIX} \u00a7aTeleported to \u00a7f${player.name}\u00a7a.`);
    playFeedbackSound(player, "success");
    playFeedbackSound(requester, "teleport");
    return;
  }

  // Deny
  const denied = denyRequest(stateStore.tprState, {
    targetId: player.id,
    requesterId: chosenReq.requesterId,
    nowTick: system.currentTick,
  });
  if (!denied.ok) {
    safeSendMessage(player, `${PREFIX} \u00a7eThat teleport request has already expired.`);
    playFeedbackSound(player, "error");
    return;
  }
  const requester = safeGetAllPlayers().find(
    (p) => p && p.isValid && p.id === denied.request.requesterId,
  );
  if (requester) {
    safeSendMessage(requester, `${PREFIX} \u00a7c${player.name} denied your teleport request.`);
  }
  safeSendMessage(
    player,
    `${PREFIX} \u00a7eDenied teleport request from \u00a7f${denied.request.requesterName}\u00a7e.`,
  );
  playFeedbackSound(player, "click");
}

/**
 * Cancels outgoing TPR requests from the GUI.
 *
 * @param {import("@minecraft/server").Player} player
 * @param {import("./stateStore.js").EssentialsStateStore} stateStore
 */
function executeGuiTprCancel(player, stateStore) {
  if (!player || !player.isValid) {
    return;
  }
  const res = cancelRequest(stateStore.tprState, {
    requesterId: player.id,
    nowTick: system.currentTick,
  });
  if (!res.ok) {
    safeSendMessage(player, `${PREFIX} \u00a7eYou have no active outgoing teleport requests.`);
    playFeedbackSound(player, "error");
    return;
  }
  const players = safeGetAllPlayers();
  for (const req of res.cancelled) {
    const target = players.find((p) => p && p.isValid && p.id === req.targetId);
    if (target) {
      safeSendMessage(target, `${PREFIX} \u00a77${player.name} cancelled their teleport request.`);
    }
  }
  safeSendMessage(
    player,
    `${PREFIX} \u00a7eCancelled \u00a7f${res.cancelled.length} \u00a7eoutgoing teleport request(s).`,
  );
  playFeedbackSound(player, "success");
}

/**
 * Operator Quick Admin Tools (`ActionFormData`): instant 1-tap Heal, Feed,
 * Gamemode switch, Day/Night, and Clear Weather.
 *
 * @param {import("@minecraft/server").Player} player
 * @param {import("./stateStore.js").EssentialsStateStore} stateStore
 */
async function showOperatorAdminMenu(player, stateStore) {
  if (!isOperator(player)) {
    safeSendMessage(player, `${PREFIX} \u00a7cOnly Operators can use Admin Tools.`);
    playFeedbackSound(player, "error");
    return;
  }

  const form = new ActionFormData()
    .title("\u00a7cAdmin Quick Tools")
    .body("Quick Operator shortcuts (full selectors & autocomplete available via /es:* commands):")
    .button("\u00a7aHeal Self\n\u00a78Full HP & extinguish fire", ICON_HEAL)
    .button("\u00a7aFeed Self\n\u00a78Full hunger & saturation", ICON_FEED)
    .button("\u00a7fGame Mode: Creative", ICON_ADMIN)
    .button("\u00a7fGame Mode: Survival", ICON_OVERWORLD)
    .button("\u00a7fGame Mode: Spectator", ICON_TPR)
    .button("\u00a7eSet Time: Day (1000)", ICON_TPS)
    .button("\u00a7bSet Weather: Clear", ICON_SET)
    .button("Back to Main Menu", ICON_BACK);

  const res = await showFormAfterChatClose(player, form, stateStore);
  if (!res || res.canceled || typeof res.selection !== "number" || !player.isValid) {
    return;
  }
  if (res.selection === 7) {
    playFeedbackSound(player, "click");
    await showMainMenu(player, stateStore);
    return;
  }
  if (!isOperator(player)) {
    safeSendMessage(player, `${PREFIX} \u00a7cOnly Operators can use Admin Tools.`);
    playFeedbackSound(player, "error");
    return;
  }

  if (res.selection === 0) {
    try {
      player.getComponent("minecraft:health")?.resetToMaxValue();
      player.extinguishFire(true);
      safeSendMessage(player, `${PREFIX} \u00a7aRestored full health.`);
      playFeedbackSound(player, "success");
    } catch {
      playFeedbackSound(player, "error");
    }
  } else if (res.selection === 1) {
    try {
      const hunger = player.getComponent("minecraft:player.hunger");
      if (hunger) hunger.setCurrentValue(hunger.effectiveMax ?? 20);
      const sat = player.getComponent("minecraft:player.saturation");
      if (sat) sat.setCurrentValue(sat.effectiveMax ?? 20);
      const exh = player.getComponent("minecraft:player.exhaustion");
      if (exh) exh.setCurrentValue(0);
      safeSendMessage(player, `${PREFIX} \u00a7aRestored hunger and saturation.`);
      playFeedbackSound(player, "success");
    } catch {
      playFeedbackSound(player, "error");
    }
  } else if (res.selection === 2) {
    try {
      player.setGameMode(GameMode.Creative);
      safeSendMessage(player, `${PREFIX} \u00a7aGame mode set to \u00a7fCreative\u00a7a.`);
      playFeedbackSound(player, "success");
    } catch {
      safeSendMessage(player, `${PREFIX} \u00a7cFailed to change game mode.`);
      playFeedbackSound(player, "error");
    }
  } else if (res.selection === 3) {
    try {
      player.setGameMode(GameMode.Survival);
      safeSendMessage(player, `${PREFIX} \u00a7aGame mode set to \u00a7fSurvival\u00a7a.`);
      playFeedbackSound(player, "success");
    } catch {
      safeSendMessage(player, `${PREFIX} \u00a7cFailed to change game mode.`);
      playFeedbackSound(player, "error");
    }
  } else if (res.selection === 4) {
    try {
      player.setGameMode(GameMode.Spectator);
      safeSendMessage(player, `${PREFIX} \u00a7aGame mode set to \u00a7fSpectator\u00a7a.`);
      playFeedbackSound(player, "success");
    } catch {
      safeSendMessage(player, `${PREFIX} \u00a7cFailed to change game mode.`);
      playFeedbackSound(player, "error");
    }
  } else if (res.selection === 5) {
    try {
      world.setTimeOfDay(1000);
      safeSendMessage(player, `${PREFIX} \u00a7aSet time to \u00a7fDay\u00a7a.`);
      playFeedbackSound(player, "success");
    } catch {
      safeSendMessage(player, `${PREFIX} \u00a7cFailed to set time of day.`);
      playFeedbackSound(player, "error");
    }
  } else if (res.selection === 6) {
    try {
      world.getDimension("minecraft:overworld").setWeather(WeatherType.Clear);
      safeSendMessage(player, `${PREFIX} \u00a7aSet Overworld weather to \u00a7fClear\u00a7a.`);
      playFeedbackSound(player, "success");
    } catch {
      safeSendMessage(player, `${PREFIX} \u00a7cFailed to set Overworld weather.`);
      playFeedbackSound(player, "error");
    }
  }
}

/**
 * Operator Settings (`ModalFormData`) with deterministic `formValues` indices
 * and `snapSliderValue` alignment. Re-verifies Operator permission on submit.
 *
 * @param {import("@minecraft/server").Player} player
 * @param {import("./stateStore.js").EssentialsStateStore} stateStore
 */
async function showOperatorSettingsMenu(player, stateStore) {
  if (!isOperator(player)) {
    safeSendMessage(player, `${PREFIX} \u00a7cOnly Operators can change Essentials settings.`);
    playFeedbackSound(player, "error");
    return;
  }

  const c = stateStore.config;
  const form = new ModalFormData()
    .title("Operator Settings")
    .toggle("Enable Homes", { defaultValue: c.homesEnabled })
    .toggle("Enable Teleport Requests (TPR)", { defaultValue: c.tprEnabled })
    .toggle("Enable Death Coordinates", { defaultValue: c.deathCoordsEnabled })
    .toggle("Enable Death Chests", { defaultValue: c.deathChestEnabled })
    .slider("Max Homes per Player", 1, 25, {
      valueStep: 1,
      defaultValue: snapSliderValue(c.maxHomes, 1, 25, 1),
    })
    .slider("Home Cooldown (sec)", 0, 300, {
      valueStep: 5,
      defaultValue: snapSliderValue(c.homeCooldownSec, 0, 300, 5),
    })
    .slider("TPR Cooldown (sec)", 0, 300, {
      valueStep: 5,
      defaultValue: snapSliderValue(c.tprCooldownSec, 0, 300, 5),
    })
    .slider("TPR Timeout (sec)", 10, 300, {
      valueStep: 5,
      defaultValue: snapSliderValue(c.tprTimeoutSec, 10, 300, 5),
    });

  const res = await showFormAfterChatClose(player, form, stateStore);
  if (!res || res.canceled || !Array.isArray(res.formValues) || !player.isValid) {
    return;
  }
  if (!isOperator(player)) {
    safeSendMessage(player, `${PREFIX} \u00a7cOnly Operators can change Essentials settings.`);
    playFeedbackSound(player, "error");
    return;
  }

  const values = res.formValues;
  stateStore.config = sanitizeConfig({
    homesEnabled: Boolean(values[0]),
    tprEnabled: Boolean(values[1]),
    deathCoordsEnabled: Boolean(values[2]),
    deathChestEnabled: Boolean(values[3]),
    maxHomes: Number(values[4]),
    homeCooldownSec: Number(values[5]),
    tprCooldownSec: Number(values[6]),
    tprTimeoutSec: Number(values[7]),
  });
  stateStore.saveConfigToWorld();

  safeSendMessage(player, `${PREFIX} \u00a7aSaved Essentials settings.`);
  playFeedbackSound(player, "success");
}

/**
 * Operator Live TPS HUD menu (`ActionFormData`).
 * Uses the same clean slot-clearing helper as `/es:tps`.
 *
 * @param {import("@minecraft/server").Player} player
 * @param {import("./stateStore.js").EssentialsStateStore} stateStore
 */
async function showOperatorTpsHudMenu(player, stateStore) {
  if (!isOperator(player)) {
    safeSendMessage(player, `${PREFIX} \u00a7cOnly Operators can use the Live TPS HUD.`);
    playFeedbackSound(player, "error");
    return;
  }

  const currentMode = stateStore.tpsHudModeByPlayer.get(player.id) ?? "off";
  const m = stateStore.tpsTracker.getMetrics();

  const form = new ActionFormData()
    .title("\u00a7bLive TPS HUD")
    .body(
      `Current mode: ${currentMode.toUpperCase()}\nTPS (20t/100t): ${m.tps20.toFixed(1)}/${m.tps100.toFixed(1)} | MSPT: ${m.mspt.toFixed(1)}ms`,
    )
    .button("\u00a7aActionbar (Recommended)", ICON_TPS)
    .button("\u00a7fSubtitle", ICON_BOOK)
    .button("\u00a7cOff", ICON_DENY)
    .button("Back to Main Menu", ICON_BACK);

  const res = await showFormAfterChatClose(player, form, stateStore);
  if (!res || res.canceled || typeof res.selection !== "number" || !player.isValid) {
    return;
  }
  if (res.selection === 3) {
    playFeedbackSound(player, "click");
    await showMainMenu(player, stateStore);
    return;
  }
  if (!isOperator(player)) {
    safeSendMessage(player, `${PREFIX} \u00a7cOnly Operators can use the Live TPS HUD.`);
    playFeedbackSound(player, "error");
    return;
  }

  if (res.selection === 0) {
    applyPlayerTpsHudMode(stateStore, player, "actionbar");
    safeSendMessage(player, `${PREFIX} \u00a7aLive TPS HUD set to \u00a7fActionbar\u00a7a.`);
    playFeedbackSound(player, "success");
  } else if (res.selection === 1) {
    applyPlayerTpsHudMode(stateStore, player, "subtitle");
    safeSendMessage(player, `${PREFIX} \u00a7aLive TPS HUD set to \u00a7fSubtitle\u00a7a.`);
    playFeedbackSound(player, "success");
  } else if (res.selection === 2) {
    applyPlayerTpsHudMode(stateStore, player, null);
    safeSendMessage(player, `${PREFIX} \u00a7eLive TPS HUD turned \u00a7fOFF\u00a7e.`);
    playFeedbackSound(player, "click");
  }
}

/**
 * Built-in Paradox-style Command Help screen (`ActionFormData`).
 *
 * @param {import("@minecraft/server").Player} player
 * @param {import("./stateStore.js").EssentialsStateStore} stateStore
 */
async function showHelpMenu(player, stateStore) {
  if (!player || !player.isValid) {
    return;
  }
  const op = isOperator(player);
  const form = new ActionFormData()
    .title("\u00a7bEssentials Command Help")
    .body(formatHelpOverview(op))
    .button("Back to Main Menu", ICON_BACK);

  const res = await showFormAfterChatClose(player, form, stateStore);
  if (!res || res.canceled || typeof res.selection !== "number" || !player.isValid) {
    return;
  }
  playFeedbackSound(player, "click");
  await showMainMenu(player, stateStore);
}
