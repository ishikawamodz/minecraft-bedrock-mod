/**
 * Interactive icon-backed Operator-only World Border GUI (`/wb:gui`)
 * using stable `@minecraft/server-ui` 2.0.0.
 *
 * Features:
 * - Operator-only enforcement on entry and every click/submission (TOCTOU safe)
 * - Safe `UserBusy` chat-close retry loop (10 attempts x 10 ticks, never `/damage`)
 * - Per-player concurrency lock (`store.activeGuiPlayers`)
 * - One-tap dimension presets + exact 8:1 Nether sync from Overworld
 * - `ModalFormData` with strict integer `textField` radius/center inputs (never huge sliders)
 * - Verified vanilla Bedrock texture icons on every button (zero extra RP assets)
 */

import { system } from "@minecraft/server";
import {
  ActionFormData,
  FormCancelationReason,
  MessageFormData,
  ModalFormData,
} from "@minecraft/server-ui";
import { PACK_VERSION } from "../config.js";
import {
  MAX_CENTER_COORD,
  NETHER_ID,
  OVERWORLD_ID,
  PREFIX_SHORT,
  THE_END_ID,
  WB_DIMENSION_PRESETS,
  computeLinkedNetherDiameter,
  formatDimensionName,
  validateCenterCoordInput,
  validateRadiusInput,
} from "../core/borderMath.js";
import { isPlayerOperator } from "./borderStore.js";

const FORM_RETRY_ATTEMPTS = 10;
const FORM_RETRY_INTERVAL_TICKS = 10;
const SPAWN_PROTECTION_RTP_OVERLAP_DIAMETER = 2000;

// Verified vanilla Bedrock texture paths
const ICON_OVERWORLD = "textures/blocks/grass_side_carried.png";
const ICON_NETHER = "textures/blocks/netherrack.png";
const ICON_END = "textures/blocks/end_stone.png";
const ICON_PRESET = "textures/items/compass_item.png";
const ICON_GEAR = "textures/ui/gear.png";
const ICON_SYNC = "textures/ui/refresh_light.png";
const ICON_BOOK = "textures/items/book_writable.png";
const ICON_BACK = "textures/ui/back_button_default.png";

const DIMENSION_META = Object.freeze([
  Object.freeze({ id: OVERWORLD_ID, label: "Overworld", icon: ICON_OVERWORLD }),
  Object.freeze({ id: NETHER_ID, label: "Nether", icon: ICON_NETHER }),
  Object.freeze({ id: THE_END_ID, label: "The End", icon: ICON_END }),
]);

/**
 * Resolves after `ticks` game ticks using `system.runTimeout`.
 *
 * @param {number} ticks
 * @returns {Promise<void>}
 */
function waitTicks(ticks) {
  return new Promise((resolve) => {
    if (typeof system.runTimeout === "function") {
      system.runTimeout(resolve, ticks);
    } else {
      system.run(resolve);
    }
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
 * @param {ActionFormData | ModalFormData} form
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
 * Entry point invoked by `/wb:gui` inside `system.run(...)`.
 * Enforces Operator-only access and prevents duplicate concurrent form loops.
 *
 * @param {import("@minecraft/server").Player} player
 * @param {import("./borderStore.js").WorldBorderStore} store
 */
export function openWorldBorderGui(player, store) {
  if (!player || !player.isValid) {
    return;
  }
  if (!isPlayerOperator(player)) {
    safeSend(player, `${PREFIX_SHORT} \u00a7cOnly Operators can open /wb:gui.`);
    return;
  }
  if (store.activeGuiPlayers.has(player.id)) {
    return;
  }
  store.activeGuiPlayers.add(player.id);

  (async () => {
    try {
      await showMainMenu(player, store);
    } catch {
      // Isolate transient runtime/disconnect errors
    } finally {
      store.activeGuiPlayers.delete(player.id);
    }
  })();
}

/**
 * Shows a `MessageFormData` confirmation modal for destructive border changes
 * (disabling an active border or shrinking an active border by > 50%).
 * Returns true ONLY when the Operator explicitly selects button2 (`selection === 1`).
 *
 * @param {import("@minecraft/server").Player} player
 * @param {string} title
 * @param {string} body
 * @returns {Promise<boolean>}
 */
async function confirmDestructiveBorderChange(player, title, body) {
  if (!isPlayerOperator(player)) {
    safeSend(player, `${PREFIX_SHORT} \u00a7cOperator permission required.`);
    return false;
  }
  const confirmForm = new MessageFormData()
    .title(title)
    .body(body)
    .button1("\u00a77Cancel")
    .button2("\u00a7cConfirm");
  const cRes = await showFormAfterChatClose(player, confirmForm);
  return Boolean(cRes && !cRes.canceled && cRes.selection === 1 && isPlayerOperator(player));
}

/**
 * Main Operator World Border menu.
 *
 * @param {import("@minecraft/server").Player} player
 * @param {import("./borderStore.js").WorldBorderStore} store
 */
async function showMainMenu(player, store) {
  if (!isPlayerOperator(player)) {
    safeSend(player, `${PREFIX_SHORT} \u00a7cOperator permission required.`);
    return;
  }

  const ow = store.getDimension(OVERWORLD_ID);
  const linkedNetherDia = computeLinkedNetherDiameter(
    ow?.diameter ?? 24000,
    store.config.limits.minDiameter,
    store.config.limits.maxDiameter,
  );

  const summaryLines = [
    `\u00a77World Border \u00a7fv${PACK_VERSION} \u00a78| \u00a77Select a dimension to edit presets, radius, center, or toggle.`,
  ];

  const form = new ActionFormData()
    .title(`\u00a7cWorld Border \u00a78v${PACK_VERSION}`)
    .body(summaryLines.join("\n"));

  for (let i = 0; i < DIMENSION_META.length; i++) {
    const meta = DIMENSION_META[i];
    const dc = store.getDimension(meta.id);
    const badge = dc?.enabled ? "\u00a7aON" : "\u00a7cOFF";
    const dia = dc?.diameter ?? 0;
    const rad = Math.floor(dia / 2);
    const cx = dc?.center?.x ?? 0;
    const cz = dc?.center?.z ?? 0;
    form.button(
      `\u00a7f${meta.label} \u00a78[${badge}\u00a78]\n\u00a78${dia} (+/-${rad}) | (${cx}, ${cz})`,
      meta.icon,
    );
  }

  form.button(
    `\u00a7bSync Nether 8:1\n\u00a78Set Nether to ${linkedNetherDia} (+/-${Math.floor(linkedNetherDia / 2)})`,
    ICON_SYNC,
  );
  form.button("\u00a7eCommand Help\n\u00a78View /wb:* usage & examples", ICON_BOOK);

  const res = await showFormAfterChatClose(player, form);
  if (!res || res.canceled || typeof res.selection !== "number") {
    return;
  }
  if (!isPlayerOperator(player)) {
    safeSend(player, `${PREFIX_SHORT} \u00a7cOperator permission required.`);
    return;
  }

  if (res.selection < DIMENSION_META.length) {
    const chosen = DIMENSION_META[res.selection];
    if (chosen) {
      await showDimensionMenu(player, store, chosen.id, chosen.label);
    }
    return;
  }

  if (res.selection === DIMENSION_META.length) {
    const nether = store.getDimension(NETHER_ID);
    const currentOw = store.getDimension(OVERWORLD_ID);
    const nextNetherDia = computeLinkedNetherDiameter(
      currentOw?.diameter ?? 24000,
      store.config.limits.minDiameter,
      store.config.limits.maxDiameter,
    );
    if (nether && nether.enabled && nextNetherDia < nether.diameter * 0.5) {
      const confirmed = await confirmDestructiveBorderChange(
        player,
        "\u00a7cConfirm Nether Border Shrink",
        `\u00a7eSyncing Nether 8:1 will shrink the active Nether border by more than 50%:\n` +
          `\u00a77${nether.diameter} -> \u00a7f${nextNetherDia}\u00a77.\n\nProceed?`,
      );
      if (!confirmed) {
        if (player && player.isValid) {
          await showMainMenu(player, store);
        }
        return;
      }
    }
    const synced = store.syncNetherFromOverworld();
    const rad = Math.floor(synced.diameter / 2);
    safeSound(player, "random.orb", 1.2);
    safeSend(
      player,
      `${PREFIX_SHORT} \u00a7aSynced \u00a7fNether \u00a7a8:1 from Overworld: \u00a7f${synced.diameter} \u00a77(+/-${rad}) \u00a77at (${synced.center.x}, ${synced.center.z}).`,
    );
    await showMainMenu(player, store);
    return;
  }

  await showHelpScreen(player, store);
}

/**
 * Per-dimension ActionFormData with quick Toggle, Custom textField Editor,
 * and one-tap Preset diameter buttons.
 *
 * @param {import("@minecraft/server").Player} player
 * @param {import("./borderStore.js").WorldBorderStore} store
 * @param {string} dimId
 * @param {string} label
 */
async function showDimensionMenu(player, store, dimId, label) {
  if (!isPlayerOperator(player)) {
    safeSend(player, `${PREFIX_SHORT} \u00a7cOperator permission required.`);
    return;
  }

  const dc = store.getDimension(dimId);
  if (!dc) {
    await showMainMenu(player, store);
    return;
  }

  const radius = Math.floor(dc.diameter / 2);
  const stateBadge = dc.enabled ? "\u00a7aENABLED" : "\u00a7cDISABLED";
  const presets = WB_DIMENSION_PRESETS[dimId] ?? [];

  const form = new ActionFormData()
    .title(`\u00a7c${label} Border`)
    .body(
      `\u00a77Status: ${stateBadge}\n` +
        `\u00a77Diameter: \u00a7f${dc.diameter} \u00a77(Radius +/-${radius})\n` +
        `\u00a77Center: \u00a7f(${dc.center.x}, ${dc.center.z})`,
    );

  form.button(
    dc.enabled ? "\u00a7cDisable Border\n\u00a78Currently ON" : "\u00a7aEnable Border\n\u00a78Currently OFF",
    ICON_GEAR,
  );
  form.button(
    `\u00a7eEdit Radius & Center\n\u00a78Exact text input (no sliders)`,
    ICON_GEAR,
  );

  for (let i = 0; i < presets.length; i++) {
    const presetDia = presets[i];
    const presetRad = Math.floor(presetDia / 2);
    const activeMark = dc.diameter === presetDia ? " \u00a7a[Active]" : "";
    form.button(
      `\u00a7fPreset: ${presetDia}${activeMark}\n\u00a78Radius +/-${presetRad}`,
      ICON_PRESET,
    );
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
    const nextEnabled = !dc.enabled;
    if (dc.enabled && !nextEnabled) {
      const confirmed = await confirmDestructiveBorderChange(
        player,
        `\u00a7cDisable ${label} Border?`,
        `\u00a7eDisabling the ${label} border removes all boundary enforcement in ${label}.\n\nProceed?`,
      );
      if (!confirmed) {
        if (player && player.isValid) {
          await showDimensionMenu(player, store, dimId, label);
        }
        return;
      }
    }
    store.setEnabled(dimId, nextEnabled);
    safeSound(player, "random.orb", 1.1);
    safeSend(
      player,
      `${PREFIX_SHORT} \u00a7f${label} \u00a77world border is now ${nextEnabled ? "\u00a7aENABLED" : "\u00a7cDISABLED"}\u00a77.`,
    );
    await showDimensionMenu(player, store, dimId, label);
    return;
  }

  if (res.selection === 1) {
    await showCustomEditorForm(player, store, dimId, label);
    return;
  }

  const presetIndex = res.selection - 2;
  if (presetIndex >= 0 && presetIndex < presets.length) {
    const chosenDia = presets[presetIndex];
    const chosenRad = Math.floor(chosenDia / 2);
    if (dc.enabled && chosenDia < dc.diameter * 0.5) {
      const confirmed = await confirmDestructiveBorderChange(
        player,
        `\u00a7cConfirm ${label} Border Shrink`,
        `\u00a7eThis preset shrinks the active ${label} border by more than 50%:\n` +
          `\u00a77${dc.diameter} -> \u00a7f${chosenDia}\u00a77.\n\nProceed?`,
      );
      if (!confirmed) {
        if (player && player.isValid) {
          await showDimensionMenu(player, store, dimId, label);
        }
        return;
      }
    }
    store.setDiameter(dimId, chosenDia);
    safeSound(player, "random.orb", 1.2);
    const overlapNote =
      dimId === OVERWORLD_ID && chosenDia < SPAWN_PROTECTION_RTP_OVERLAP_DIAMETER
        ? " \u00a76(Warning: Overworld diameter < 2000 may overlap /sp:rtp if Spawn Protection is installed.)"
        : "";
    safeSend(
      player,
      `${PREFIX_SHORT} \u00a7aSet \u00a7f${label} \u00a7aborder diameter to \u00a7f${chosenDia} \u00a77(+/-${chosenRad})\u00a7a.${overlapNote}`,
    );
    await showDimensionMenu(player, store, dimId, label);
    return;
  }

  await showMainMenu(player, store);
}

/**
 * Operator ModalFormData to edit one dimension's enabled flag, radius, and center
 * using exact integer `textField` inputs (never huge sliders).
 *
 * Deterministic formValues indices:
 *   0: enabled (toggle)
 *   1: radius (textField)
 *   2: centerX (textField)
 *   3: centerZ (textField)
 *   4: useCurrentPos (toggle)
 *
 * @param {import("@minecraft/server").Player} player
 * @param {import("./borderStore.js").WorldBorderStore} store
 * @param {string} dimId
 * @param {string} label
 */
async function showCustomEditorForm(player, store, dimId, label) {
  if (!isPlayerOperator(player)) {
    safeSend(player, `${PREFIX_SHORT} \u00a7cOperator permission required.`);
    return;
  }

  const dc = store.getDimension(dimId);
  if (!dc) {
    await showMainMenu(player, store);
    return;
  }

  const minD = store.config.limits.minDiameter;
  const maxD = store.config.limits.maxDiameter;
  const minR = Math.ceil(minD / 2);
  const maxR = Math.floor(maxD / 2);
  const currentRadius = Math.max(minR, Math.floor(dc.diameter / 2));

  const form = new ModalFormData()
    .title(`\u00a7cEdit ${label} Border`)
    .toggle("Border Enabled", { defaultValue: Boolean(dc.enabled) })
    .textField(`Radius (${minR}..${maxR})`, String(currentRadius), {
      defaultValue: String(currentRadius),
    })
    .textField("Center X", String(dc.center.x), { defaultValue: String(dc.center.x) })
    .textField("Center Z", String(dc.center.z), { defaultValue: String(dc.center.z) })
    .toggle("Use My Current Position as Center", { defaultValue: false });

  const res = await showFormAfterChatClose(player, form);
  if (!res || res.canceled || !Array.isArray(res.formValues)) {
    if (!player || !player.isValid) {
      return;
    }
    await showDimensionMenu(player, store, dimId, label);
    return;
  }
  if (!isPlayerOperator(player)) {
    safeSend(player, `${PREFIX_SHORT} \u00a7cOperator permission required.`);
    return;
  }

  const nextEnabled = Boolean(res.formValues[0]);
  const parsedRadius = validateRadiusInput(res.formValues[1], minD, maxD);
  if (!parsedRadius) {
    safeSend(
      player,
      `${PREFIX_SHORT} \u00a7cRadius must be a whole number between \u00a7f${minR} \u00a7cand \u00a7f${maxR}\u00a7c.`,
    );
    safeSound(player, "note.bass", 0.7);
    await showDimensionMenu(player, store, dimId, label);
    return;
  }

  const nextDiameter =
    parsedRadius.radius === currentRadius && dc.diameter % 2 === 1
      ? dc.diameter
      : parsedRadius.diameter;

  const usePos = Boolean(res.formValues[4]);
  let nextX = null;
  let nextZ = null;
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
      await showDimensionMenu(player, store, dimId, label);
      return;
    }
    try {
      nextX = Math.floor(player.location.x);
      nextZ = Math.floor(player.location.z);
    } catch {
      nextX = null;
      nextZ = null;
    }
  } else {
    nextX = validateCenterCoordInput(res.formValues[2]);
    nextZ = validateCenterCoordInput(res.formValues[3]);
  }

  if (
    nextX === null ||
    nextZ === null ||
    Math.abs(nextX) > MAX_CENTER_COORD ||
    Math.abs(nextZ) > MAX_CENTER_COORD
  ) {
    safeSend(
      player,
      `${PREFIX_SHORT} \u00a7cCenter X and Z must be whole numbers between -${MAX_CENTER_COORD} and ${MAX_CENTER_COORD}.`,
    );
    safeSound(player, "note.bass", 0.7);
    await showDimensionMenu(player, store, dimId, label);
    return;
  }

  const isDisabling = dc.enabled && !nextEnabled;
  const isLargeShrink = dc.enabled && nextEnabled && nextDiameter < dc.diameter * 0.5;
  if (isDisabling || isLargeShrink) {
    const confirmTitle = isDisabling
      ? `\u00a7cDisable ${label} Border?`
      : `\u00a7cConfirm ${label} Border Shrink`;
    const confirmBody = isDisabling
      ? `\u00a7eDisabling the ${label} border removes all boundary enforcement in ${label}.\n\nProceed?`
      : `\u00a7eThis edit shrinks the active ${label} border by more than 50%:\n` +
        `\u00a77${dc.diameter} -> \u00a7f${nextDiameter}\u00a77.\n\nProceed?`;
    const confirmed = await confirmDestructiveBorderChange(player, confirmTitle, confirmBody);
    if (!confirmed) {
      if (player && player.isValid) {
        await showDimensionMenu(player, store, dimId, label);
      }
      return;
    }
  }

  dc.enabled = nextEnabled;
  dc.diameter = nextDiameter;
  dc.center = { x: Math.trunc(nextX), z: Math.trunc(nextZ) };
  store.saveToWorld();

  const overlapNote =
    dimId === OVERWORLD_ID && nextDiameter < SPAWN_PROTECTION_RTP_OVERLAP_DIAMETER
      ? " \u00a76(Warning: Overworld diameter < 2000 may overlap /sp:rtp if Spawn Protection is installed.)"
      : "";
  safeSound(player, "random.orb", 1.2);
  safeSend(
    player,
    `${PREFIX_SHORT} \u00a7aUpdated \u00a7f${formatDimensionName(dimId)}\u00a7a: ${nextEnabled ? "\u00a7aON" : "\u00a7cOFF"} \u00a77(size=${nextDiameter}, +/-${Math.floor(nextDiameter / 2)}, center=${dc.center.x},${dc.center.z}).${overlapNote}`,
  );
  await showDimensionMenu(player, store, dimId, label);
}

/**
 * Operator Command Help screen inside `/wb:gui`.
 *
 * @param {import("@minecraft/server").Player} player
 * @param {import("./borderStore.js").WorldBorderStore} store
 */
async function showHelpScreen(player, store) {
  if (!isPlayerOperator(player)) {
    safeSend(player, `${PREFIX_SHORT} \u00a7cOperator permission required.`);
    return;
  }

  const body = [
    `\u00a7ePlayer Commands:`,
    `\u00a7a/wb:status \u00a77- Show current dimension border & distance`,
    `\u00a7a/wb:help [topic] \u00a77- Role-aware command help`,
    ``,
    `\u00a7eOperator Commands:`,
    `\u00a7f/wb:gui \u00a77- Open this World Border menu`,
    `\u00a7f/wb:set <dimension> <diameter> \u00a77- Set border diameter`,
    `\u00a7f/wb:center <dimension> <x> <z> \u00a77- Set border center`,
    `\u00a7f/wb:toggle <dimension> [enabled] \u00a77- Set or flip border`,
  ].join("\n");

  const form = new ActionFormData()
    .title("\u00a7eWorld Border Help")
    .body(body)
    .button("\u00a77Back", ICON_BACK);

  const res = await showFormAfterChatClose(player, form);
  if (res && !res.canceled) {
    await showMainMenu(player, store);
  }
}
