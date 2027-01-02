/**
 * Interactive icon-backed Operator-only Gallium GUI (`/ga:gui`)
 * using stable `@minecraft/server-ui` 2.0.0.
 *
 * Features:
 * - Operator-only enforcement on entry and every click/submission (TOCTOU safe)
 * - Safe `UserBusy` chat-close retry loop (10 attempts x 10 ticks, never `/damage`)
 * - Per-player concurrency lock (`store.activeGuiPlayers`)
 * - Live TPS/MSPT + culled-entity summary dashboard
 * - Live Subsystem toggles (`culling`, `items`, `xp`, `fog`)
 * - One-tap `0 / 70 / 40` Crowd Cap presets + custom `20..200` input
 * - Lag-Machine Guard toggles (`piston`, `explosion`, `projectiles`, `vehicles`, `falling_blocks`)
 * - `/ga:hotspots` inspector with one-tap Operator teleport
 * - Built-in `/ga:*` command help viewer
 * - Verified vanilla Bedrock texture icons on every button (zero extra RP assets)
 */

import { system, world } from "@minecraft/server";
import {
  ActionFormData,
  FormCancelationReason,
  MessageFormData,
  ModalFormData,
} from "@minecraft/server-ui";
import {
  GUARD_NAMES,
  PACK_VERSION,
  PREFIX,
  SUBSYSTEM_NAMES,
  formatDimensionName,
} from "../core/config.js";
import { formatShortTypeId, rankEntityHotspots } from "../core/hotspotScanner.js";
import {
  CROWD_MAX_CAP,
  CROWD_MIN_CAP,
  normalizeCrowdCap,
} from "../core/occlusionLogic.js";
import { formatTpsSummary } from "../core/tpsTracker.js";
import { isPlayerOperator } from "./stateStore.js";

const FORM_RETRY_ATTEMPTS = 10;
const FORM_RETRY_INTERVAL_TICKS = 10;

// Verified vanilla Bedrock texture paths
const ICON_SUBSYSTEMS = "textures/ui/gear.png";
const ICON_CROWD = "textures/ui/FriendsIcon.png";
const ICON_GUARDS = "textures/blocks/barrier.png";
const ICON_HOTSPOTS = "textures/items/compass_item.png";
const ICON_TELEPORT = "textures/items/ender_pearl.png";
const ICON_REFRESH = "textures/ui/refresh_light.png";
const ICON_BOOK = "textures/items/book_writable.png";
const ICON_BACK = "textures/ui/back_button_default.png";
const ICON_OVERWORLD = "textures/blocks/grass_side_carried.png";
const ICON_NETHER = "textures/blocks/netherrack.png";
const ICON_END = "textures/blocks/end_stone.png";
const ICON_CLOCK = "textures/items/clock_item.png";

const SUBSYSTEM_LABELS = Object.freeze({
  culling: "Occlusion & Farm Pile Culling",
  items: "Lossless Item Stack-Packing",
  xp: "Zero-Loss XP Orb Clumping",
  fog: "Clearer Dimension Fogs",
});

const GUARD_LABELS = Object.freeze({
  piston: "Runaway Piston Breaker (>=180/40t)",
  explosion: "Explosion Cascade Throttle (>10/20t)",
  projectiles: "Stuck Projectiles Cap (>40/8x8x8)",
  vehicles: "1x1 Vehicle & Stand Stack Cap (>24/>16)",
  falling_blocks: "Falling Block Spike Cap (>64/chunk)",
});

const CROWD_PRESET_ITEMS = Object.freeze([
  Object.freeze({ cap: 0, label: "\u00a7f0 \u00a77- Pure Vanilla (OFF)", desc: "No visible mob cap" }),
  Object.freeze({ cap: 70, label: "\u00a7a70 \u00a77- Balanced", desc: "Smooth FPS on mid-range & Realms" }),
  Object.freeze({ cap: 40, label: "\u00a7e40 \u00a77- Low-End / Mobile", desc: "Aggressive mobile GPU savings" }),
]);

function waitTicks(ticks) {
  return new Promise((resolve) => {
    if (typeof system.runTimeout === "function") {
      system.runTimeout(resolve, ticks);
    } else {
      system.run(resolve);
    }
  });
}

function safeSend(player, msg) {
  try {
    if (player && player.isValid) {
      player.sendMessage(msg);
    }
  } catch {
    // Ignore disconnected player
  }
}

function safeSound(player, soundId, pitch = 1.0) {
  try {
    if (player && player.isValid) {
      player.playSound(soundId, { volume: 0.4, pitch });
    }
  } catch {
    // Ignore transient sound error
  }
}

function getDimensionIcon(dimId) {
  switch (dimId) {
    case "minecraft:nether":
    case "nether":
      return ICON_NETHER;
    case "minecraft:the_end":
    case "the_end":
      return ICON_END;
    default:
      return ICON_OVERWORLD;
  }
}

/**
 * Scans loaded entities across all active player dimensions and returns ranked
 * top 5 entity hotspots plus total scanned entity count.
 *
 * @returns {{ ok: boolean, totalScanned: number, hotspots: ReturnType<typeof rankEntityHotspots> }}
 */
export function scanLoadedHotspots() {
  let players;
  try {
    players = world.getPlayers();
  } catch {
    return { ok: false, totalScanned: 0, hotspots: [] };
  }
  if (!Array.isArray(players) || players.length === 0) {
    return { ok: true, totalScanned: 0, hotspots: [] };
  }

  /** @type {Map<string, import("@minecraft/server").Dimension>} */
  const activeDims = new Map();
  for (const player of players) {
    try {
      if (!player.isValid) {
        continue;
      }
      const dim = player.dimension;
      activeDims.set(dim.id, dim);
    } catch {
      // Ignore invalid player
    }
  }

  /** @type {Array<{ dimId: string, typeId: string, x: number, y: number, z: number }>} */
  const samples = [];
  for (const [dimId, dim] of activeDims) {
    let entities;
    try {
      entities = dim.getEntities();
    } catch {
      continue;
    }
    for (const entity of entities) {
      try {
        if (!entity.isValid) {
          continue;
        }
        const loc = entity.location;
        samples.push({
          dimId,
          typeId: entity.typeId,
          x: loc.x,
          y: loc.y,
          z: loc.z,
        });
      } catch {
        // Ignore transient entity errors
      }
    }
  }

  return {
    ok: true,
    totalScanned: samples.length,
    hotspots: rankEntityHotspots(samples),
  };
}

/**
 * Shows a form to `player`, retrying up to 10 times (10 ticks apart) when the
 * player still has the chat window open (`FormCancelationReason.UserBusy`).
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
 * Applies a live subsystem toggle to both `store` and runtime hooks.
 *
 * @param {import("./stateStore.js").GalliumStore} store
 * @param {string} name
 * @param {boolean} enabled
 * @param {{ engine?: any, fogManager?: any, xpClumper?: any }} hooks
 */
function applySubsystemToggle(store, name, enabled, hooks) {
  store.setSubsystemEnabled(name, enabled);
  if (name === "culling") {
    let players = [];
    try {
      players = world.getPlayers();
    } catch {
      players = [];
    }
    hooks.engine?.setEnabled(enabled, players);
  } else if (name === "fog") {
    hooks.fogManager?.setEnabled(enabled);
  } else if (name === "xp" && !enabled) {
    hooks.xpClumper?.resetIdle();
  }
}

/**
 * Entry point invoked by `/ga:gui` inside `system.run(...)`.
 * Enforces Operator-only access and prevents duplicate concurrent form loops.
 *
 * @param {import("@minecraft/server").Player} player
 * @param {import("./stateStore.js").GalliumStore} store
 * @param {import("./cullingEngine.js").OcclusionEngine} engine
 * @param {{ fogManager?: any, xpClumper?: any }} [hooks]
 */
export function openGalliumGui(player, store, engine, hooks = {}) {
  if (!player || !player.isValid) {
    return;
  }
  if (!isPlayerOperator(player)) {
    safeSend(player, `${PREFIX} \u00a7cOnly Operators can open /ga:gui.`);
    return;
  }
  if (store.activeGuiPlayers.has(player.id)) {
    return;
  }
  store.activeGuiPlayers.add(player.id);

  const fullHooks = {
    engine,
    fogManager: hooks.fogManager,
    xpClumper: hooks.xpClumper,
  };

  (async () => {
    try {
      await showMainMenu(player, store, engine, fullHooks);
    } catch {
      // Isolate transient runtime/disconnect errors
    } finally {
      store.activeGuiPlayers.delete(player.id);
    }
  })();
}

async function showMainMenu(player, store, engine, hooks) {
  if (!isPlayerOperator(player)) {
    safeSend(player, `${PREFIX} \u00a7cOperator permission required.`);
    return;
  }

  const snap = store.tpsTracker.getSnapshot(Date.now());
  const diag = engine.getDiagnostics();
  const totalLookups = diag.cacheHits + diag.cacheMisses;
  const hitRate = totalLookups > 0 ? Math.round((diag.cacheHits / totalLookups) * 100) : 0;
  const estMs = Number.isFinite(diag.lastAvgMsPerTick) ? diag.lastAvgMsPerTick.toFixed(2) : "0.00";
  const crowdLabel = diag.crowdCap > 0 ? `${diag.crowdCap}` : "OFF";

  const activeSubs = SUBSYSTEM_NAMES.filter((s) => store.isSubsystemEnabled(s)).length;
  const activeGuards = GUARD_NAMES.filter((g) => store.isGuardEnabled(g)).length;
  const totalInterventions = store.getTotalInterventions();

  const bodyLines = [
    formatTpsSummary(snap),
    `\u00a77Culling: \u00a7a${diag.culledMobs}\u00a77/\u00a7f${diag.trackedMobs} \u00a78(${diag.piledMobs} piled, ${diag.overMobs} over)`,
    `\u00a77Rays: \u00a7f${diag.rays}\u00a77/${diag.maxRays} \u00a78| \u00a77Est: \u00a7f${estMs}ms/t \u00a78| \u00a77Cache: \u00a7f${hitRate}%`,
    `\u00a77Crowd Cap: \u00a7f${crowdLabel} \u00a78| \u00a77Guard Interventions: \u00a7f${totalInterventions}`,
  ];

  const form = new ActionFormData()
    .title(`\u00a7bGallium \u00a78v${PACK_VERSION}`)
    .body(bodyLines.join("\n"))
    .button(
      `\u00a7fSubsystems \u00a78[\u00a7a${activeSubs}/${SUBSYSTEM_NAMES.length}\u00a78]\n\u00a78Toggle culling, items, xp & fog live`,
      ICON_SUBSYSTEMS,
    )
    .button(
      `\u00a7fCrowd Cap \u00a78[\u00a7b${crowdLabel}\u00a78]\n\u00a78Presets: 0 (Vanilla) / 70 / 40 or custom`,
      ICON_CROWD,
    )
    .button(
      `\u00a7fLag-Machine Guards \u00a78[\u00a7a${activeGuards}/${GUARD_NAMES.length}\u00a78]\n\u00a78Circuit breakers & ${totalInterventions} interventions`,
      ICON_GUARDS,
    )
    .button(
      "\u00a7eEntity Hotspots\n\u00a78Scan densest chunks & one-tap Op teleport",
      ICON_HOTSPOTS,
    )
    .button(
      "\u00a7bRefresh Live Stats\n\u00a78Update TPS/MSPT & culling telemetry",
      ICON_REFRESH,
    )
    .button(
      "\u00a7eCommand Help\n\u00a78View /ga:* usage & examples",
      ICON_BOOK,
    );

  const res = await showFormAfterChatClose(player, form);
  if (!res || res.canceled || typeof res.selection !== "number") {
    return;
  }
  if (!isPlayerOperator(player)) {
    safeSend(player, `${PREFIX} \u00a7cOperator permission required.`);
    return;
  }

  switch (res.selection) {
    case 0:
      await showSubsystemsModal(player, store, engine, hooks);
      break;
    case 1:
      await showCrowdCapMenu(player, store, engine, hooks);
      break;
    case 2:
      await showGuardsModal(player, store, engine, hooks);
      break;
    case 3:
      await showHotspotsMenu(player, store, engine, hooks);
      break;
    case 4:
      safeSound(player, "random.click", 1.1);
      await showMainMenu(player, store, engine, hooks);
      break;
    case 5:
      await showHelpMenu(player, store, engine, hooks);
      break;
    default:
      break;
  }
}

async function showSubsystemsModal(player, store, engine, hooks) {
  if (!isPlayerOperator(player)) {
    safeSend(player, `${PREFIX} \u00a7cOperator permission required.`);
    return;
  }

  const form = new ModalFormData().title("\u00a7bGallium \u00a78- Subsystems");
  for (const name of SUBSYSTEM_NAMES) {
    form.toggle(SUBSYSTEM_LABELS[name] ?? name, {
      defaultValue: store.isSubsystemEnabled(name),
    });
  }

  const res = await showFormAfterChatClose(player, form);
  if (!res || res.canceled || !Array.isArray(res.formValues)) {
    if (!player || !player.isValid) {
      return;
    }
    await showMainMenu(player, store, engine, hooks);
    return;
  }
  if (!isPlayerOperator(player)) {
    safeSend(player, `${PREFIX} \u00a7cOperator permission required.`);
    return;
  }

  const changed = [];
  for (let i = 0; i < SUBSYSTEM_NAMES.length; i++) {
    const name = SUBSYSTEM_NAMES[i];
    const nextVal = Boolean(res.formValues[i]);
    if (nextVal !== store.isSubsystemEnabled(name)) {
      applySubsystemToggle(store, name, nextVal, hooks);
      changed.push(`${name}:${nextVal ? "\u00a7aON" : "\u00a7cOFF"}`);
    }
  }

  if (changed.length > 0) {
    safeSound(player, "random.orb", 1.2);
    safeSend(player, `${PREFIX} \u00a77Updated subsystems: ${changed.join("\u00a77, ")}\u00a77.`);
  }
  await showMainMenu(player, store, engine, hooks);
}

/**
 * Confirms an aggressive crowd cap (`cap > 0 && cap <= 40`) via `MessageFormData`.
 * Returns true ONLY when the Operator explicitly selects button2 (`selection === 1`).
 *
 * @param {import("@minecraft/server").Player} player
 * @param {number} cap
 * @returns {Promise<boolean>}
 */
async function confirmAggressiveCrowdCap(player, cap) {
  if (!player || !player.isValid || !isPlayerOperator(player)) {
    safeSend(player, `${PREFIX} \u00a7cOperator permission required.`);
    return false;
  }
  const confirmForm = new MessageFormData()
    .title("\u00a7eConfirm Aggressive Crowd Cap")
    .body(
      `\u00a77Set visible mob crowd cap to \u00a7e${cap}\u00a77?\n` +
        "\u00a77Distant non-exempt mobs beyond this cap will be hidden on clients to save GPU time.",
    )
    .button1("\u00a77Cancel")
    .button2("\u00a7cConfirm");
  const cRes = await showFormAfterChatClose(player, confirmForm);
  return Boolean(cRes && !cRes.canceled && cRes.selection === 1 && isPlayerOperator(player));
}

async function showCrowdCapMenu(player, store, engine, hooks) {
  if (!isPlayerOperator(player)) {
    safeSend(player, `${PREFIX} \u00a7cOperator permission required.`);
    return;
  }

  const currentCap = store.getCrowdCap();
  const currentLabel = currentCap > 0 ? `\u00a7a${currentCap}` : "\u00a77OFF (0)";

  const form = new ActionFormData()
    .title("\u00a7bGallium \u00a78- Crowd Cap")
    .body(
      `\u00a77Current visible mob crowd cap: ${currentLabel}\n` +
        "\u00a77Strictly exempts named, leashed, ridden, close (<8m), boss, and recently hit mobs.",
    );

  for (const preset of CROWD_PRESET_ITEMS) {
    const activeMark = currentCap === preset.cap ? " \u00a7a[ACTIVE]" : "";
    form.button(`${preset.label}${activeMark}\n\u00a78${preset.desc}`, ICON_CROWD);
  }
  form.button(
    `\u00a7bCustom Cap (${CROWD_MIN_CAP}-${CROWD_MAX_CAP})\n\u00a78Enter a custom integer limit`,
    ICON_CLOCK,
  );
  form.button("\u00a77Back", ICON_BACK);

  const res = await showFormAfterChatClose(player, form);
  if (!res || res.canceled || typeof res.selection !== "number") {
    return;
  }
  if (!isPlayerOperator(player)) {
    safeSend(player, `${PREFIX} \u00a7cOperator permission required.`);
    return;
  }

  if (res.selection < CROWD_PRESET_ITEMS.length) {
    const chosen = CROWD_PRESET_ITEMS[res.selection];
    if (chosen.cap > 0 && chosen.cap <= 40) {
      const confirmed = await confirmAggressiveCrowdCap(player, chosen.cap);
      if (!confirmed) {
        if (!player || !player.isValid) {
          return;
        }
        await showCrowdCapMenu(player, store, engine, hooks);
        return;
      }
    }
    applyCrowdCap(player, store, engine, chosen.cap);
    await showMainMenu(player, store, engine, hooks);
    return;
  }

  if (res.selection === CROWD_PRESET_ITEMS.length) {
    await showCustomCrowdCapModal(player, store, engine, hooks);
    return;
  }

  await showMainMenu(player, store, engine, hooks);
}

function applyCrowdCap(player, store, engine, cap) {
  store.setCrowdCap(cap);
  let players = [];
  try {
    players = world.getPlayers();
  } catch {
    players = [];
  }
  engine?.setCrowdCap(cap, players);
  safeSound(player, "random.orb", 1.2);
  if (cap === 0) {
    safeSend(player, `${PREFIX} \u00a77Crowd cap \u00a7cDISABLED \u00a77(0 = pure vanilla).`);
  } else {
    safeSend(player, `${PREFIX} \u00a77Crowd cap set to \u00a7a${cap} \u00a77visible mobs.`);
  }
}

async function showCustomCrowdCapModal(player, store, engine, hooks) {
  if (!isPlayerOperator(player)) {
    safeSend(player, `${PREFIX} \u00a7cOperator permission required.`);
    return;
  }

  const form = new ModalFormData()
    .title("\u00a7bGallium \u00a78- Custom Crowd Cap")
    .textField(
      `Enter 0 (disable) or an integer from ${CROWD_MIN_CAP} to ${CROWD_MAX_CAP}:`,
      "e.g. 50",
      { defaultValue: String(store.getCrowdCap()) },
    );

  const res = await showFormAfterChatClose(player, form);
  if (!res || res.canceled || !Array.isArray(res.formValues)) {
    if (!player || !player.isValid) {
      return;
    }
    await showCrowdCapMenu(player, store, engine, hooks);
    return;
  }
  if (!isPlayerOperator(player)) {
    safeSend(player, `${PREFIX} \u00a7cOperator permission required.`);
    return;
  }

  const rawText = String(res.formValues[0] ?? "").trim();
  const parsed = /^\d+$/.test(rawText) ? Number.parseInt(rawText, 10) : Number.NaN;
  const normalized = normalizeCrowdCap(parsed);
  if (normalized === null) {
    safeSound(player, "note.bass", 0.7);
    safeSend(
      player,
      `${PREFIX} \u00a7cInvalid crowd cap "${rawText}". Use 0 or ${CROWD_MIN_CAP}-${CROWD_MAX_CAP}.`,
    );
    await showCrowdCapMenu(player, store, engine, hooks);
    return;
  }

  if (normalized > 0 && normalized <= 40) {
    const confirmed = await confirmAggressiveCrowdCap(player, normalized);
    if (!confirmed) {
      if (!player || !player.isValid) {
        return;
      }
      await showCrowdCapMenu(player, store, engine, hooks);
      return;
    }
  }

  applyCrowdCap(player, store, engine, normalized);
  await showMainMenu(player, store, engine, hooks);
}

async function showGuardsModal(player, store, engine, hooks) {
  if (!isPlayerOperator(player)) {
    safeSend(player, `${PREFIX} \u00a7cOperator permission required.`);
    return;
  }

  const form = new ModalFormData().title("\u00a7bGallium \u00a78- Lag-Machine Guards");
  for (const name of GUARD_NAMES) {
    const count = store.counters[name] ?? 0;
    const baseLabel = GUARD_LABELS[name] ?? name;
    form.toggle(`${baseLabel} [${count}]`, {
      defaultValue: store.isGuardEnabled(name),
    });
  }

  const res = await showFormAfterChatClose(player, form);
  if (!res || res.canceled || !Array.isArray(res.formValues)) {
    if (!player || !player.isValid) {
      return;
    }
    await showMainMenu(player, store, engine, hooks);
    return;
  }
  if (!isPlayerOperator(player)) {
    safeSend(player, `${PREFIX} \u00a7cOperator permission required.`);
    return;
  }

  const changed = [];
  for (let i = 0; i < GUARD_NAMES.length; i++) {
    const name = GUARD_NAMES[i];
    const nextVal = Boolean(res.formValues[i]);
    if (nextVal !== store.isGuardEnabled(name)) {
      store.setGuardEnabled(name, nextVal);
      changed.push(`${name}:${nextVal ? "\u00a7aON" : "\u00a7cOFF"}`);
    }
  }

  if (changed.length > 0) {
    safeSound(player, "random.orb", 1.2);
    safeSend(player, `${PREFIX} \u00a77Updated guards: ${changed.join("\u00a77, ")}\u00a77.`);
  }
  await showMainMenu(player, store, engine, hooks);
}

async function showHotspotsMenu(player, store, engine, hooks) {
  if (!isPlayerOperator(player)) {
    safeSend(player, `${PREFIX} \u00a7cOperator permission required.`);
    return;
  }

  const scan = scanLoadedHotspots();
  const bodyText = !scan.ok
    ? "\u00a7cUnable to query loaded entities."
    : scan.hotspots.length === 0
      ? "\u00a77No loaded entities found around online players."
      : `\u00a77Scanned \u00a7f${scan.totalScanned} \u00a77loaded entities. Tap any hotspot for details & one-tap Op teleport.`;

  const form = new ActionFormData()
    .title("\u00a7bGallium \u00a78- Entity Hotspots")
    .body(bodyText);

  for (let i = 0; i < scan.hotspots.length; i++) {
    const h = scan.hotspots[i];
    const dimLabel = formatDimensionName(h.dimId);
    const badge = h.flagged ? "\u00a7c[HOT] " : "";
    const countColor = h.flagged ? "\u00a7c" : "\u00a7a";
    const topStr = h.topTypes
      .map((t) => `${formatShortTypeId(t.typeId)}:${t.count}`)
      .join(", ");
    form.button(
      `${badge}\u00a7f${dimLabel} \u00a78(${h.approxX}, ${h.sampleY}, ${h.approxZ}) ${countColor}${h.total}\n\u00a78${topStr}`,
      getDimensionIcon(h.dimId),
    );
  }

  form.button("\u00a7bRescan Hotspots\n\u00a78Refresh loaded entity counts", ICON_REFRESH);
  form.button("\u00a77Back", ICON_BACK);

  const res = await showFormAfterChatClose(player, form);
  if (!res || res.canceled || typeof res.selection !== "number") {
    return;
  }
  if (!isPlayerOperator(player)) {
    safeSend(player, `${PREFIX} \u00a7cOperator permission required.`);
    return;
  }

  if (res.selection < scan.hotspots.length) {
    await showHotspotDetail(player, store, engine, hooks, scan.hotspots[res.selection]);
    return;
  }
  if (res.selection === scan.hotspots.length) {
    safeSound(player, "random.click", 1.1);
    await showHotspotsMenu(player, store, engine, hooks);
    return;
  }
  await showMainMenu(player, store, engine, hooks);
}

async function showHotspotDetail(player, store, engine, hooks, hotspot) {
  if (!isPlayerOperator(player)) {
    safeSend(player, `${PREFIX} \u00a7cOperator permission required.`);
    return;
  }

  const dimLabel = formatDimensionName(hotspot.dimId);
  const topLines = hotspot.topTypes
    .map((t) => `  \u00a78- \u00a7f${formatShortTypeId(t.typeId)}: \u00a7e${t.count}`)
    .join("\n");
  const targetX = hotspot.approxX;
  const targetY = hotspot.sampleY + 1;
  const targetZ = hotspot.approxZ;

  const form = new ActionFormData()
    .title(`\u00a7eHotspot \u00a78chunk(${hotspot.cx}, ${hotspot.cz})`)
    .body(
      `\u00a77Dimension: \u00a7f${dimLabel}\n` +
        `\u00a77Location: \u00a7f~(${targetX}, ${targetY}, ${targetZ})\n` +
        `\u00a77Total Entities: ${hotspot.flagged ? "\u00a7c" : "\u00a7a"}${hotspot.total}${hotspot.flagged ? " \u00a7c[HOT]" : ""}\n` +
        `\u00a77Top Types:\n${topLines}`,
    )
    .button(
      `\u00a7aTeleport to Hotspot\n\u00a78${dimLabel} (${targetX}, ${targetY}, ${targetZ})`,
      ICON_TELEPORT,
    )
    .button("\u00a77Back to Hotspots", ICON_BACK);

  const res = await showFormAfterChatClose(player, form);
  if (!res || res.canceled || typeof res.selection !== "number") {
    return;
  }
  if (!isPlayerOperator(player)) {
    safeSend(player, `${PREFIX} \u00a7cOperator permission required.`);
    return;
  }

  if (res.selection === 0) {
    const confirmForm = new MessageFormData()
      .title("\u00a7eConfirm Hotspot Teleport")
      .body(
        `\u00a77Teleport to \u00a7f${dimLabel} (${targetX}, ${targetY}, ${targetZ})\u00a77?\n` +
          `\u00a77Chunk (${hotspot.cx}, ${hotspot.cz}) has \u00a7e${hotspot.total} \u00a77loaded entities.`,
      )
      .button1("\u00a77Cancel")
      .button2("\u00a7aTeleport");
    const cRes = await showFormAfterChatClose(player, confirmForm);
    if (!cRes || cRes.canceled || cRes.selection !== 1 || !player || !player.isValid || !isPlayerOperator(player)) {
      if (player && player.isValid && isPlayerOperator(player)) {
        await showHotspotsMenu(player, store, engine, hooks);
      }
      return;
    }

    try {
      const targetDim = world.getDimension(hotspot.dimId);
      player.teleport(
        { x: targetX + 0.5, y: targetY, z: targetZ + 0.5 },
        { dimension: targetDim, checkForBlocks: false },
      );
      safeSound(player, "mob.endermen.portal", 1.1);
      safeSend(
        player,
        `${PREFIX} \u00a7aTeleported to \u00a7f${dimLabel} (${targetX}, ${targetY}, ${targetZ}) \u00a77chunk(${hotspot.cx}, ${hotspot.cz}).`,
      );
    } catch {
      safeSend(player, `${PREFIX} \u00a7cFailed to teleport to ${dimLabel} (${targetX}, ${targetY}, ${targetZ}).`);
    }
    return;
  }

  await showHotspotsMenu(player, store, engine, hooks);
}

async function showHelpMenu(player, store, engine, hooks) {
  if (!isPlayerOperator(player)) {
    safeSend(player, `${PREFIX} \u00a7cOperator permission required.`);
    return;
  }

  const lines = [
    `\u00a7bGallium v${PACK_VERSION} Commands:`,
    "\u00a7a/ga:tps \u00a77- Current, 1m & 5m rolling TPS + Est. MSPT (All players)",
    "\u00a7a/ga:help [topic] \u00a77- Role-aware command help & examples",
    "\u00a7f/ga:gui \u00a77- Open this Operator dashboard (Operators)",
    "\u00a7f/ga:status \u00a77- TPS, subsystems, guards & culling summary",
    "\u00a7f/ga:culling \u00a77- Ray budget, ms/t, culled counts & cache hit rate",
    "\u00a7f/ga:hotspots \u00a77- Scan loaded chunks for top 5 entity hotspots",
    "\u00a7f/ga:toggle <target> [enabled] \u00a77- Toggle a subsystem or guard live",
    "\u00a7f/ga:crowd <cap> \u00a77- Set visible mob cap (0 or 20-200; presets 0/70/40)",
  ];

  const form = new ActionFormData()
    .title(`\u00a7bGallium \u00a78v${PACK_VERSION} Help`)
    .body(lines.join("\n"))
    .button("\u00a77Back", ICON_BACK);

  const res = await showFormAfterChatClose(player, form);
  if (!res || res.canceled) {
    return;
  }
  await showMainMenu(player, store, engine, hooks);
}
