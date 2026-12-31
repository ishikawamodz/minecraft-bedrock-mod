/**
 * Touch-friendly Essentials GUI (`/es:gui` / `/gui`) using stable `@minecraft/server-ui` 2.0.0.
 *
 * Uses `ActionFormData` and `ModalFormData` with deterministic `formValues` indices
 * (no `.header()`, `.label()`, or `.divider()`), safe `UserBusy` chat-close retry
 * (never `/damage`), per-player concurrency lock, and click-time TOCTOU re-validation.
 */

import { PlayerPermissionLevel, system, world } from "@minecraft/server";
import { ActionFormData, FormCancelationReason, ModalFormData } from "@minecraft/server-ui";
import { PACK_VERSION, PREFIX, sanitizeConfig, snapSliderValue } from "../logic/config.js";
import {
  deleteHome,
  formatDimensionName,
  getHome,
  listHomes,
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
import { applyPlayerTpsHudMode, formatCoords, safeSendMessage } from "./stateStore.js";

const FORM_RETRY_ATTEMPTS = 10;
const FORM_RETRY_INTERVAL_TICKS = 10;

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
 * Checks whether a player currently holds Operator permission.
 *
 * @param {import("@minecraft/server").Player | null | undefined} player
 * @returns {boolean}
 */
function isOperator(player) {
  return Boolean(
    player && player.isValid && player.playerPermissionLevel === PlayerPermissionLevel.Operator,
  );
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
 * Main Essentials menu (`ActionFormData`).
 *
 * @param {import("@minecraft/server").Player} player
 * @param {import("./stateStore.js").EssentialsStateStore} stateStore
 */
async function showMainMenu(player, stateStore) {
  if (!player || !player.isValid) {
    return;
  }

  const op = isOperator(player);
  const actions = [];
  const form = new ActionFormData()
    .title(`Essentials v${PACK_VERSION}`)
    .body("Choose a category below.");

  form.button("Homes");
  actions.push("homes");

  form.button("Teleport Requests");
  actions.push("tpr");

  form.button("Back");
  actions.push("back");

  if (op) {
    form.button("Operator Settings");
    actions.push("op_settings");

    form.button("Live TPS HUD");
    actions.push("op_tps_hud");
  }

  const res = await showFormAfterChatClose(player, form, stateStore);
  if (!res || res.canceled || typeof res.selection !== "number") {
    return;
  }
  if (!player.isValid) {
    return;
  }

  const selected = actions[res.selection];
  if (selected === "homes") {
    await showHomesMenu(player, stateStore);
  } else if (selected === "tpr") {
    await showTprMenu(player, stateStore);
  } else if (selected === "back") {
    executeGuiBack(player, stateStore);
  } else if (selected === "op_settings") {
    await showOperatorSettingsMenu(player, stateStore);
  } else if (selected === "op_tps_hud") {
    await showOperatorTpsHudMenu(player, stateStore);
  }
}

/**
 * Executes `/back` from the GUI with full click-time re-validation.
 *
 * @param {import("@minecraft/server").Player} player
 * @param {import("./stateStore.js").EssentialsStateStore} stateStore
 */
function executeGuiBack(player, stateStore) {
  if (!player || !player.isValid) {
    return;
  }
  if (!stateStore.config.backEnabled) {
    safeSendMessage(player, `${PREFIX} \u00a7c/back is currently disabled.`);
    return;
  }
  const tick = system.currentTick;
  const remaining = stateStore.getCooldownRemainingSec(
    stateStore.backCooldownUntilTick,
    player.id,
    tick,
  );
  if (remaining > 0) {
    safeSendMessage(
      player,
      `${PREFIX} \u00a7ePlease wait \u00a76${remaining}s \u00a7ebefore using \u00a7a/back \u00a7eagain.`,
    );
    return;
  }

  let targetLoc = stateStore.backLocations.get(player.id) ?? null;
  if (!targetLoc && stateStore.config.backOnDeath) {
    targetLoc = stateStore.readPlayerLastDeath(player);
  }
  if (!targetLoc) {
    safeSendMessage(player, `${PREFIX} \u00a7eNo previous location recorded yet.`);
    return;
  }

  const tp = stateStore.safeTeleport(player, targetLoc, { recordBack: true });
  if (!tp.ok) {
    safeSendMessage(player, `${PREFIX} \u00a7c${tp.reason}`);
    return;
  }
  stateStore.setCooldownSec(
    stateStore.backCooldownUntilTick,
    player.id,
    tick,
    stateStore.config.backCooldownSec,
  );
  safeSendMessage(player, `${PREFIX} \u00a7aReturned to ${formatCoords(targetLoc)}\u00a7a.`);
}

/**
 * Homes sub-menu: tap any saved home to teleport, set home here, or delete a home.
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
    return;
  }

  const homes = listHomes(stateStore.readPlayerHomes(player));
  const actions = [];
  const form = new ActionFormData()
    .title("Homes")
    .body(`Saved homes: ${homes.length}/${stateStore.config.maxHomes}`);

  for (const h of homes) {
    form.button(
      `${h.name}\n${Math.floor(h.x)}, ${Math.floor(h.y)}, ${Math.floor(h.z)} (${formatDimensionName(h.dimensionId)})`,
    );
    actions.push({ kind: "tp", name: h.name });
  }

  form.button("Set Home Here");
  actions.push({ kind: "set" });

  if (homes.length > 0) {
    form.button("Delete Home");
    actions.push({ kind: "delete" });
  }

  form.button("Back to Main Menu");
  actions.push({ kind: "main" });

  const res = await showFormAfterChatClose(player, form, stateStore);
  if (!res || res.canceled || typeof res.selection !== "number" || !player.isValid) {
    return;
  }

  const chosen = actions[res.selection];
  if (!chosen) {
    return;
  }
  if (chosen.kind === "main") {
    await showMainMenu(player, stateStore);
    return;
  }
  if (!stateStore.config.homesEnabled) {
    safeSendMessage(player, `${PREFIX} \u00a7cHomes are currently disabled.`);
    return;
  }

  if (chosen.kind === "set") {
    await showSetHomeForm(player, stateStore);
    return;
  }
  if (chosen.kind === "delete") {
    await showDeleteHomeMenu(player, stateStore);
    return;
  }

  // Teleport to chosen home (re-validate cooldown & home existence at click time)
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
    return;
  }
  const latest = getHome(stateStore.readPlayerHomes(player), chosen.name);
  if (!latest.ok) {
    safeSendMessage(player, `${PREFIX} \u00a7cHome "${chosen.name}" not found.`);
    return;
  }
  const tp = stateStore.safeTeleport(player, latest.home, { recordBack: true });
  if (!tp.ok) {
    safeSendMessage(player, `${PREFIX} \u00a7c${tp.reason}`);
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
    return;
  }

  const normalized = normalizeHomeName(res.formValues[0]);
  if (!normalized) {
    safeSendMessage(
      player,
      `${PREFIX} \u00a7cInvalid home name. Use 1-24 letters, numbers, "_" or "-".`,
    );
    return;
  }
  const loc = stateStore.capturePlayerLocation(player);
  if (!loc) {
    safeSendMessage(player, `${PREFIX} \u00a7cCould not read your current location.`);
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
    return;
  }
  if (!stateStore.writePlayerHomes(player, result.homes)) {
    safeSendMessage(player, `${PREFIX} \u00a7cFailed to save home "${normalized}".`);
    return;
  }
  safeSendMessage(
    player,
    `${PREFIX} \u00a7a${result.replaced ? "Updated" : "Set"} home \u00a7f${result.name} \u00a7aat ${formatCoords(result.home)}\u00a7a.`,
  );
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
    .title("Delete Home")
    .body("Tap a home to delete it.");

  for (const h of homes) {
    form.button(`Delete: ${h.name}`);
  }
  form.button("Back to Homes");

  const res = await showFormAfterChatClose(player, form, stateStore);
  if (!res || res.canceled || typeof res.selection !== "number" || !player.isValid) {
    return;
  }
  if (res.selection === homes.length) {
    await showHomesMenu(player, stateStore);
    return;
  }
  if (!stateStore.config.homesEnabled) {
    safeSendMessage(player, `${PREFIX} \u00a7cHomes are currently disabled.`);
    return;
  }

  const targetHome = homes[res.selection];
  if (!targetHome) {
    return;
  }
  const latest = stateStore.readPlayerHomes(player);
  const del = deleteHome(latest, targetHome.name);
  if (!del.ok) {
    safeSendMessage(player, `${PREFIX} \u00a7cHome "${targetHome.name}" not found.`);
    return;
  }
  stateStore.writePlayerHomes(player, del.homes);
  safeSendMessage(player, `${PREFIX} \u00a7eDeleted home \u00a7f${del.name}\u00a7e.`);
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
    .title("Teleport Requests")
    .body(
      `Incoming: ${incoming.length} | Outgoing: ${outgoing.length}\nIncoming TPR: ${prefs.tpToggle ? "ON" : "OFF"}`,
    )
    .button("Send Request")
    .button(`Incoming Requests (${incoming.length})`)
    .button(`Cancel Outgoing (${outgoing.length})`)
    .button(`Toggle Incoming TPR (${prefs.tpToggle ? "ON" : "OFF"})`)
    .button("Back to Main Menu");

  const res = await showFormAfterChatClose(player, form, stateStore);
  if (!res || res.canceled || typeof res.selection !== "number" || !player.isValid) {
    return;
  }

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
    return;
  }

  const others = safeGetAllPlayers()
    .filter((p) => p && p.isValid && p.id !== player.id)
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

  if (others.length === 0) {
    safeSendMessage(player, `${PREFIX} \u00a7eNo other players are online.`);
    return;
  }

  const form = new ActionFormData()
    .title("Send Teleport Request")
    .body("Select a player to request a teleport to:");

  for (const target of others) {
    form.button(target.name);
  }
  form.button("Back to TPR Menu");

  const res = await showFormAfterChatClose(player, form, stateStore);
  if (!res || res.canceled || typeof res.selection !== "number" || !player.isValid) {
    return;
  }
  if (res.selection === others.length) {
    await showTprMenu(player, stateStore);
    return;
  }
  if (!stateStore.config.tprEnabled) {
    safeSendMessage(player, `${PREFIX} \u00a7cTeleport requests are currently disabled.`);
    return;
  }

  const selectedTarget = others[res.selection];
  if (!selectedTarget || !selectedTarget.isValid) {
    safeSendMessage(player, `${PREFIX} \u00a7cThat player is no longer online.`);
    return;
  }

  const targetPrefs = stateStore.readPlayerPrefs(selectedTarget);
  if (!targetPrefs.tpToggle) {
    safeSendMessage(
      player,
      `${PREFIX} \u00a7c${selectedTarget.name} has teleport requests disabled.`,
    );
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
    return;
  }

  const timeoutSec = stateStore.config.tprTimeoutSec;
  safeSendMessage(
    selectedTarget,
    `${PREFIX} \u00a7b${player.name} \u00a77wants to teleport to you. Type \u00a7a/tpr accept \u00a77or \u00a7c/tpr deny \u00a77(${timeoutSec}s).`,
  );
  safeSendMessage(
    player,
    `${PREFIX} \u00a7aSent teleport request to \u00a7f${selectedTarget.name} \u00a77(expires in ${timeoutSec}s).`,
  );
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
    form.button(req.requesterName);
  }
  form.button("Back to TPR Menu");

  const res = await showFormAfterChatClose(player, form, stateStore);
  if (!res || res.canceled || typeof res.selection !== "number" || !player.isValid) {
    return;
  }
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
    .button("Accept")
    .button("Deny")
    .button("Back");

  const decision = await showFormAfterChatClose(player, decisionForm, stateStore);
  if (!decision || decision.canceled || typeof decision.selection !== "number" || !player.isValid) {
    return;
  }

  if (decision.selection === 2) {
    await showTprIncomingMenu(player, stateStore);
    return;
  }

  if (decision.selection === 0) {
    if (!stateStore.config.tprEnabled) {
      safeSendMessage(player, `${PREFIX} \u00a7cTeleport requests are currently disabled.`);
      return;
    }
    const accepted = acceptRequest(stateStore.tprState, {
      targetId: player.id,
      requesterId: chosenReq.requesterId,
      nowTick: system.currentTick,
    });
    if (!accepted.ok) {
      safeSendMessage(player, `${PREFIX} \u00a7eThat teleport request has already expired.`);
      return;
    }
    const requester = safeGetAllPlayers().find(
      (p) => p && p.isValid && p.id === accepted.request.requesterId,
    );
    if (!requester) {
      safeSendMessage(player, `${PREFIX} \u00a7c${accepted.request.requesterName} is no longer online.`);
      return;
    }
    const dest = stateStore.capturePlayerLocation(player);
    if (!dest) {
      safeSendMessage(player, `${PREFIX} \u00a7cCould not read your current location.`);
      return;
    }
    const tp = stateStore.safeTeleport(requester, dest, { recordBack: true });
    if (!tp.ok) {
      safeSendMessage(player, `${PREFIX} \u00a7cTeleport failed: ${tp.reason}`);
      safeSendMessage(requester, `${PREFIX} \u00a7cTeleport failed: ${tp.reason}`);
      return;
    }
    safeSendMessage(
      player,
      `${PREFIX} \u00a7aAccepted teleport request from \u00a7f${requester.name}\u00a7a.`,
    );
    safeSendMessage(requester, `${PREFIX} \u00a7aTeleported to \u00a7f${player.name}\u00a7a.`);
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
    return;
  }

  const c = stateStore.config;
  const form = new ModalFormData()
    .title("Operator Settings")
    .toggle("Enable Homes", { defaultValue: c.homesEnabled })
    .toggle("Enable Teleport Requests (TPR)", { defaultValue: c.tprEnabled })
    .toggle("Enable /back", { defaultValue: c.backEnabled })
    .toggle("Record /back on Death", { defaultValue: c.backOnDeath })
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
    })
    .slider("Back Cooldown (sec)", 0, 300, {
      valueStep: 5,
      defaultValue: snapSliderValue(c.backCooldownSec, 0, 300, 5),
    });

  const res = await showFormAfterChatClose(player, form, stateStore);
  if (!res || res.canceled || !Array.isArray(res.formValues) || !player.isValid) {
    return;
  }
  if (!isOperator(player)) {
    safeSendMessage(player, `${PREFIX} \u00a7cOnly Operators can change Essentials settings.`);
    return;
  }

  const values = res.formValues;
  stateStore.config = sanitizeConfig({
    homesEnabled: Boolean(values[0]),
    tprEnabled: Boolean(values[1]),
    backEnabled: Boolean(values[2]),
    backOnDeath: Boolean(values[3]),
    deathCoordsEnabled: Boolean(values[4]),
    deathChestEnabled: Boolean(values[5]),
    maxHomes: Number(values[6]),
    homeCooldownSec: Number(values[7]),
    tprCooldownSec: Number(values[8]),
    tprTimeoutSec: Number(values[9]),
    backCooldownSec: Number(values[10]),
  });
  stateStore.saveConfigToWorld();

  safeSendMessage(player, `${PREFIX} \u00a7aSaved Essentials settings.`);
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
    return;
  }

  const currentMode = stateStore.tpsHudModeByPlayer.get(player.id) ?? "off";
  const m = stateStore.tpsTracker.getMetrics();

  const form = new ActionFormData()
    .title("Live TPS HUD")
    .body(
      `Current mode: ${currentMode.toUpperCase()}\nTPS (20t/100t): ${m.tps20.toFixed(1)}/${m.tps100.toFixed(1)} | MSPT: ${m.mspt.toFixed(1)}ms`,
    )
    .button("Actionbar (Recommended)")
    .button("Subtitle")
    .button("Off")
    .button("Back to Main Menu");

  const res = await showFormAfterChatClose(player, form, stateStore);
  if (!res || res.canceled || typeof res.selection !== "number" || !player.isValid) {
    return;
  }
  if (res.selection === 3) {
    await showMainMenu(player, stateStore);
    return;
  }
  if (!isOperator(player)) {
    safeSendMessage(player, `${PREFIX} \u00a7cOnly Operators can use the Live TPS HUD.`);
    return;
  }

  if (res.selection === 0) {
    applyPlayerTpsHudMode(stateStore, player, "actionbar");
    safeSendMessage(player, `${PREFIX} \u00a7aLive TPS HUD set to \u00a7fActionbar\u00a7a.`);
  } else if (res.selection === 1) {
    applyPlayerTpsHudMode(stateStore, player, "subtitle");
    safeSendMessage(player, `${PREFIX} \u00a7aLive TPS HUD set to \u00a7fSubtitle\u00a7a.`);
  } else if (res.selection === 2) {
    applyPlayerTpsHudMode(stateStore, player, null);
    safeSendMessage(player, `${PREFIX} \u00a7eLive TPS HUD turned \u00a7fOFF\u00a7e.`);
  }
}
