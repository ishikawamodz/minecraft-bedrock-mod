/**
 * Pure durability encoding, icon classification, bar bucket quantization,
 * diffing/1-per-tick FIFO queueing, and dependency-injected runtime controller
 * for Durability Viewer BP.
 *
 * Strictly zero `@minecraft/server` imports so all logic is directly unit-testable.
 */

export const POLL_INTERVAL_TICKS = 4;
export const FLUSH_INTERVAL_TICKS = 4;
export const SPAWN_REHYDRATE_DELAY_TICKS = 40;
export const RESYNC_INTERVAL_TICKS = 8;
export const RESYNC_IDLE_TIMEOUT_TICKS = 120;
export const RESYNC_BURST_TICKS = 96;
export const RESYNC_HEARTBEAT_INTERVAL_TICKS = 160;
export const BAR_CODE_CHARS = "ABCDEFGHIJKLM";

export const SHIELD_ICON_TEXTURE = "textures/durability_viewer/icon_shield";
export const GENERIC_ICON_TEXTURE = "textures/durability_viewer/icon_generic";

export const SLOT_SPECS = Object.freeze([
  Object.freeze({ key: "Offhand", tag: "!dvO:", iconTag: "!dvU:" }),
  Object.freeze({ key: "Mainhand", tag: "!dvM:", iconTag: "!dvV:" }),
  Object.freeze({ key: "Head", tag: "!dvH:", iconTag: "!dvW:" }),
  Object.freeze({ key: "Chest", tag: "!dvC:", iconTag: "!dvX:" }),
  Object.freeze({ key: "Legs", tag: "!dvL:", iconTag: "!dvY:" }),
  Object.freeze({ key: "Feet", tag: "!dvB:", iconTag: "!dvZ:" }),
]);

export const SLOT_TAG_BY_KEY = Object.freeze({
  Offhand: "!dvO:",
  Mainhand: "!dvM:",
  Head: "!dvH:",
  Chest: "!dvC:",
  Legs: "!dvL:",
  Feet: "!dvB:",
});

export const ICON_TAG_BY_KEY = Object.freeze({
  Offhand: "!dvU:",
  Mainhand: "!dvV:",
  Head: "!dvW:",
  Chest: "!dvX:",
  Legs: "!dvY:",
  Feet: "!dvZ:",
});

const RESYNC_CHANNELS = Object.freeze(
  SLOT_SPECS.flatMap((spec) => [
    Object.freeze({ spec, key: `${spec.key}:icon`, isIcon: true }),
    Object.freeze({ spec, key: spec.key, isIcon: false }),
  ]),
);

const DIRECT_VANILLA_ITEM_IDS = new Set([
  "turtle_helmet",
  "trident",
  "mace",
  "brush",
  "shears",
  "flint_and_steel",
  "carrot_on_a_stick",
  "warped_fungus_on_a_stick",
]);

const GOLDEN_PIECE_RE = /^golden_(helmet|chestplate|leggings|boots|sword|pickaxe|axe|shovel|hoe)$/;
const WOODEN_TOOL_RE = /^wooden_(sword|pickaxe|axe|shovel|hoe)$/;
const STANDARD_ARMOR_RE =
  /^(?:leather|chainmail|iron|copper|diamond|netherite)_(?:helmet|chestplate|leggings|boots)$/;
const STANDARD_TOOL_RE =
  /^(?:stone|copper|iron|diamond|netherite)_(?:sword|pickaxe|axe|shovel|hoe)$/;
const SPEAR_RE = /^(wooden|stone|copper|iron|golden|diamond|netherite)_spear$/;

/**
 * Returns true when `typeId` identifies a shield item.
 *
 * @param {string | null | undefined} typeId
 * @returns {boolean}
 */
export function isShieldTypeId(typeId) {
  return String(typeId ?? "").toLowerCase().includes("shield");
}

/**
 * Maps a Minecraft item `typeId` (and optional `current` durability for elytra)
 * to its exact vanilla Bedrock `textures/items/*` path so active resource/texture
 * packs automatically override every HUD icon.
 *
 * Falls back to bundled `icon_shield` for `minecraft:shield` (no vanilla 2D item
 * sprite) and `icon_generic` for unknown or custom-namespace items.
 *
 * @param {string | null | undefined} typeId
 * @param {number} [current]
 * @returns {string}
 */
export function resolveItemTexturePath(typeId, current) {
  const raw = String(typeId ?? "").trim().toLowerCase();
  if (!raw.startsWith("minecraft:")) {
    return GENERIC_ICON_TEXTURE;
  }

  const shortId = raw.slice("minecraft:".length);
  if (shortId === "shield") {
    return SHIELD_ICON_TEXTURE;
  }
  if (shortId === "elytra") {
    return Number.isFinite(current) && current <= 1
      ? "textures/items/broken_elytra"
      : "textures/items/elytra";
  }
  if (shortId === "bow") {
    return "textures/items/bow_standby";
  }
  if (shortId === "crossbow") {
    return "textures/items/crossbow_standby";
  }
  if (shortId === "fishing_rod") {
    return "textures/items/fishing_rod_uncast";
  }
  if (DIRECT_VANILLA_ITEM_IDS.has(shortId)) {
    return `textures/items/${shortId}`;
  }

  const goldenMatch = GOLDEN_PIECE_RE.exec(shortId);
  if (goldenMatch) {
    return `textures/items/gold_${goldenMatch[1]}`;
  }

  const woodenMatch = WOODEN_TOOL_RE.exec(shortId);
  if (woodenMatch) {
    return `textures/items/wood_${woodenMatch[1]}`;
  }

  const spearMatch = SPEAR_RE.exec(shortId);
  if (spearMatch) {
    const tier =
      spearMatch[1] === "wooden"
        ? "wood"
        : spearMatch[1] === "golden"
          ? "gold"
          : spearMatch[1];
    return `textures/items/spear/${tier}_spear`;
  }

  if (STANDARD_ARMOR_RE.test(shortId) || STANDARD_TOOL_RE.test(shortId)) {
    return `textures/items/${shortId}`;
  }

  return GENERIC_ICON_TEXTURE;
}

/**
 * Quantizes durability ratio into 13-step vanilla uppercase ASCII letter codes `'A'..'M'`
 * so Bedrock JSON-UI string comparisons never coerce numeric characters.
 *
 * @param {number} current
 * @param {number} max
 * @returns {string}
 */
export function computeBarCode(current, max) {
  if (!Number.isFinite(max) || max <= 0) {
    return BAR_CODE_CHARS[0];
  }
  const cur = Number.isFinite(current) ? Math.max(0, Math.min(max, current)) : 0;
  const idx = cur <= 0 ? 0 : Math.max(0, Math.min(12, Math.ceil((cur / max) * 13) - 1));
  return BAR_CODE_CHARS[idx];
}

/**
 * Classifies durability ratio into a vanilla Minecraft `\u00a7` color code:
 * - `>= 0.75`: `"\u00a7a"` (green)
 * - `>= 0.50`: `"\u00a7e"` (yellow)
 * - `>= 0.25`: `"\u00a76"` (orange/gold)
 * - `< 0.25`:  `"\u00a7c"` (red)
 *
 * @param {number} current
 * @param {number} max
 * @returns {string}
 */
export function resolveDurabilityColorCode(current, max) {
  if (!Number.isFinite(max) || max <= 0) {
    return "\u00a7c";
  }
  const cur = Number.isFinite(current) ? Math.max(0, Math.min(max, current)) : 0;
  const ratio = cur / max;
  if (ratio >= 0.75) {
    return "\u00a7a";
  }
  if (ratio >= 0.5) {
    return "\u00a7e";
  }
  if (ratio >= 0.25) {
    return "\u00a76";
  }
  return "\u00a7c";
}

/**
 * Encodes a slot's current durability into a title payload with a strict 6-byte 7-bit ASCII prefix:
 * - Empty / non-durable (or non-shield in Offhand): `"!dv<Tag>:0"`
 * - Durable: `"!dv<Tag>:<BAR_A..M><colorCode><current>\u00a77/<max>"`
 *   - `[0..4]`  5-char slot tag (`!dvH:`, `!dvC:`, `!dvL:`, `!dvB:`, `!dvO:`, `!dvM:`)
 *   - `[5]`     1-char letter bar code (`"A"`..`"M"`)
 *   - `[6..]`   vanilla `\u00a7`-colored durability text sliced via `(#preserved_text - ('%.6s' * #preserved_text))`
 *
 * @param {string} slotKey
 * @param {{ typeId?: string, current: number, max: number } | null | undefined} itemInfo
 * @returns {string}
 */
export function encodeSlotPayload(slotKey, itemInfo) {
  const tag = SLOT_TAG_BY_KEY[slotKey];
  if (!tag) {
    return "";
  }
  if (!itemInfo || !Number.isFinite(itemInfo.max) || itemInfo.max <= 0) {
    return `${tag}0`;
  }
  if (slotKey === "Offhand" && !isShieldTypeId(itemInfo.typeId)) {
    return `${tag}0`;
  }
  const max = Math.max(1, Math.floor(itemInfo.max));
  const current = Math.max(0, Math.min(max, Math.floor(itemInfo.current ?? 0)));
  const barCode = computeBarCode(current, max);
  const colorCode = resolveDurabilityColorCode(current, max);
  return `${tag}${barCode}${colorCode}${current}\u00a77/${max}`;
}

/**
 * Encodes a slot's resolved icon texture path onto its sibling `!dv[U-Z]:` icon latch:
 * - Empty / non-durable (or non-shield in Offhand): `""` (not enqueued; `data_control` hides `slot_icon`)
 * - Durable: `"!dv<IconTag>:<texturePath>"`
 *
 * @param {string} slotKey
 * @param {{ typeId?: string, current: number, max: number } | null | undefined} itemInfo
 * @returns {string}
 */
export function encodeSlotIconPayload(slotKey, itemInfo) {
  const iconTag = ICON_TAG_BY_KEY[slotKey];
  if (!iconTag) {
    return "";
  }
  if (!itemInfo || !Number.isFinite(itemInfo.max) || itemInfo.max <= 0) {
    return "";
  }
  if (slotKey === "Offhand" && !isShieldTypeId(itemInfo.typeId)) {
    return "";
  }
  const max = Math.max(1, Math.floor(itemInfo.max));
  const current = Math.max(0, Math.min(max, Math.floor(itemInfo.current ?? 0)));
  const texturePath = resolveItemTexturePath(itemInfo.typeId, current);
  return `${iconTag}${texturePath}`;
}

/**
 * Per-player diff cache, deduplicated FIFO queue, and round-robin resync cursor.
 */
export class PlayerDurabilityState {
  constructor() {
    /** @type {Map<string, string>} */
    this.lastSent = new Map();
    /** @type {Map<string, string>} */
    this.pendingPayload = new Map();
    /** @type {string[]} */
    this.queue = [];
    /** @type {number} */
    this.resyncCursor = 0;
    /** @type {number} */
    this.lastChangeTick = 0;
    /** @type {number} */
    this.lastTitleSentTick = -Infinity;
    /** @type {number} */
    this.burstUntilTick = -Infinity;
  }

  /**
   * Opens or extends a bounded round-robin resync burst window.
   *
   * @param {number} currentTick
   * @param {number} [durationTicks=RESYNC_BURST_TICKS]
   */
  triggerBurst(currentTick, durationTicks = RESYNC_BURST_TICKS) {
    if (Number.isFinite(currentTick)) {
      this.burstUntilTick = Math.max(this.burstUntilTick, currentTick + durationTicks);
    }
  }

  /**
   * Enqueues `payload` for `slotKey` only if it differs from the last sent value.
   * Re-updating an already queued slot updates its pending payload in place.
   *
   * @param {string} slotKey
   * @param {string} payload
   * @param {number} [currentTick]
   * @returns {boolean} true if the queue has pending entries after this call
   */
  updateSlot(slotKey, payload, currentTick) {
    if (this.pendingPayload.has(slotKey)) {
      if (this.lastSent.get(slotKey) === payload) {
        this.pendingPayload.delete(slotKey);
        const idx = this.queue.indexOf(slotKey);
        if (idx !== -1) {
          this.queue.splice(idx, 1);
        }
      } else {
        if (this.pendingPayload.get(slotKey) !== payload && Number.isFinite(currentTick)) {
          this.lastChangeTick = currentTick;
        }
        this.pendingPayload.set(slotKey, payload);
      }
      return this.queue.length > 0;
    }

    if (this.lastSent.get(slotKey) !== payload) {
      this.pendingPayload.set(slotKey, payload);
      this.queue.push(slotKey);
      if (Number.isFinite(currentTick)) {
        this.lastChangeTick = currentTick;
      }
    }

    return this.queue.length > 0;
  }

  /**
   * Pops the next queued slot update and marks it as sent.
   *
   * @returns {{ slotKey: string, payload: string } | null}
   */
  shiftNext() {
    if (this.queue.length === 0) {
      return null;
    }
    const slotKey = this.queue.shift();
    const payload = this.pendingPayload.get(slotKey);
    this.pendingPayload.delete(slotKey);
    if (payload === undefined) {
      return null;
    }
    this.lastSent.set(slotKey, payload);
    return { slotKey, payload };
  }

  /**
   * @returns {boolean}
   */
  hasPending() {
    return this.queue.length > 0;
  }

  /**
   * Returns true if at least one cached slot holds a non-empty durability payload.
   *
   * @returns {boolean}
   */
  hasAnyEquippedSlot() {
    for (let i = 0; i < SLOT_SPECS.length; i++) {
      const spec = SLOT_SPECS[i];
      const payload = this.lastSent.get(spec.key);
      if (payload && payload !== `${spec.tag}0`) {
        return true;
      }
    }
    return false;
  }

  /**
   * Returns true when this player is eligible for a periodic round-robin resync tick:
   * - Fast burst phase (`currentTick <= burstUntilTick`): active when equipped or recently changed.
   * - Post-burst idle phase: 0 sends when all 6 slots are empty; slow `heartbeatIntervalTicks`
   *   recovery when equipped.
   *
   * @param {number} currentTick
   * @param {number} [idleTimeoutTicks=RESYNC_IDLE_TIMEOUT_TICKS]
   * @param {number} [heartbeatIntervalTicks=RESYNC_HEARTBEAT_INTERVAL_TICKS]
   * @returns {boolean}
   */
  shouldResync(
    currentTick,
    idleTimeoutTicks = RESYNC_IDLE_TIMEOUT_TICKS,
    heartbeatIntervalTicks = RESYNC_HEARTBEAT_INTERVAL_TICKS,
  ) {
    if (this.hasPending() || this.lastSent.size === 0) {
      return false;
    }
    if (currentTick <= this.burstUntilTick) {
      return this.hasAnyEquippedSlot() || currentTick - this.lastChangeTick <= idleTimeoutTicks;
    }
    if (!this.hasAnyEquippedSlot()) {
      return false;
    }
    return currentTick - this.lastTitleSentTick >= heartbeatIntervalTicks;
  }

  /**
   * Returns the next active cached channel payload in round-robin order and advances `resyncCursor`.
   * Cycles across all 6 durability keys plus `${spec.key}:icon` strictly for equipped slots.
   *
   * @returns {{ slotKey: string, payload: string } | null}
   */
  nextResyncPayload() {
    for (let i = 0; i < RESYNC_CHANNELS.length; i++) {
      const channel = RESYNC_CHANNELS[this.resyncCursor];
      this.resyncCursor = (this.resyncCursor + 1) % RESYNC_CHANNELS.length;
      if (channel.isIcon) {
        const durPayload = this.lastSent.get(channel.spec.key);
        if (!durPayload || durPayload === `${channel.spec.tag}0`) {
          continue;
        }
        const iconPayload = this.lastSent.get(channel.key);
        if (iconPayload) {
          return { slotKey: channel.key, payload: iconPayload };
        }
        continue;
      }
      const payload = this.lastSent.get(channel.key);
      if (payload) {
        return { slotKey: channel.key, payload };
      }
    }
    return null;
  }

  /**
   * Clears cached payloads and pending queue so all slots re-hydrate on next poll,
   * opening a fresh bounded resync burst window.
   *
   * @param {number} [currentTick]
   */
  reset(currentTick) {
    this.lastSent.clear();
    this.pendingPayload.clear();
    this.queue.length = 0;
    this.resyncCursor = 0;
    this.burstUntilTick = -Infinity;
    if (Number.isFinite(currentTick)) {
      this.lastChangeTick = currentTick;
      this.triggerBurst(currentTick);
    }
  }
}

/**
 * Reads durability metadata for a single equipment slot from a player's equippable component.
 * For `"Offhand"`, strictly returns durability only when the equipped item is a shield.
 *
 * @param {any} equippable
 * @param {any} equipmentSlot
 * @param {string} [slotKey]
 * @returns {{ typeId: string, current: number, max: number } | null}
 */
export function readEquipmentSlotDurability(equippable, equipmentSlot, slotKey = "") {
  if (!equippable || typeof equippable.getEquipment !== "function") {
    return null;
  }
  let item = null;
  try {
    item = equippable.getEquipment(equipmentSlot);
  } catch {
    return null;
  }
  if (!item || typeof item.getComponent !== "function") {
    return null;
  }
  let typeId = "";
  try {
    typeId = typeof item.typeId === "string" ? item.typeId : "";
  } catch {
    return null;
  }
  const resolvedSlotKey = slotKey || (typeof equipmentSlot === "string" ? equipmentSlot : "");
  if (resolvedSlotKey === "Offhand" && !isShieldTypeId(typeId)) {
    return null;
  }
  let max;
  let damage;
  try {
    const dur = item.getComponent("minecraft:durability");
    if (!dur) {
      return null;
    }
    max = dur.maxDurability;
    damage = dur.damage;
  } catch {
    return null;
  }
  if (!Number.isFinite(max) || max <= 0) {
    return null;
  }
  const safeDamage = Number.isFinite(damage) ? damage : 0;
  const current = Math.max(0, max - safeDamage);
  return {
    typeId,
    current,
    max,
  };
}

export const TITLE_DISPLAY_OPTIONS = Object.freeze({
  stayDuration: 8,
  fadeInDuration: 0,
  fadeOutDuration: 0,
});

/**
 * Creates and starts the Durability Viewer runtime controller using injected Bedrock APIs.
 *
 * @param {{
 *   systemApi: { runInterval: Function, clearRun: Function, runTimeout?: Function, currentTick?: number },
 *   worldApi: { getAllPlayers: Function, afterEvents: any },
 *   equipmentSlots: Record<string, any>
 * }} deps
 */
export function createDurabilityRuntime({ systemApi, worldApi, equipmentSlots }) {
  /** @type {Map<string, PlayerDurabilityState>} */
  const playerStates = new Map();
  /** @type {Map<string, number>} */
  const rehydrateTimers = new Map();
  /** @type {number | null} */
  let flushIntervalId = null;
  let fallbackTick = 0;

  const slotEntries = SLOT_SPECS.map((spec) => ({
    key: spec.key,
    eqSlot: equipmentSlots[spec.key],
  }));

  function getCurrentTick(advanceFallbackBy = 0) {
    if (typeof systemApi.currentTick === "number" && Number.isFinite(systemApi.currentTick)) {
      return systemApi.currentTick;
    }
    if (advanceFallbackBy > 0) {
      fallbackTick += advanceFallbackBy;
    }
    return fallbackTick;
  }

  function getOrCreateState(playerId) {
    let state = playerStates.get(playerId);
    if (!state) {
      state = new PlayerDurabilityState();
      playerStates.set(playerId, state);
    }
    return state;
  }

  function clearPlayerRehydrateTimer(playerId) {
    const timerId = rehydrateTimers.get(playerId);
    if (timerId === undefined) {
      return;
    }
    rehydrateTimers.delete(playerId);
    try {
      systemApi.clearRun(timerId);
    } catch {
      // Ignore already-cleared timeout handles
    }
  }

  function clearAllRehydrateTimers() {
    for (const timerId of rehydrateTimers.values()) {
      try {
        systemApi.clearRun(timerId);
      } catch {
        // Ignore already-cleared timeout handles
      }
    }
    rehydrateTimers.clear();
  }

  function hasAnyPendingQueue() {
    for (const state of playerStates.values()) {
      if (state.hasPending()) {
        return true;
      }
    }
    return false;
  }

  function stopFlushIfIdle() {
    if (flushIntervalId !== null && !hasAnyPendingQueue()) {
      try {
        systemApi.clearRun(flushIntervalId);
      } catch {
        // Ignore already-cleared interval handles
      }
      flushIntervalId = null;
    }
  }

  function flushOneTick() {
    if (!hasAnyPendingQueue()) {
      stopFlushIfIdle();
      return;
    }

    let players;
    try {
      players = worldApi.getAllPlayers();
    } catch {
      return;
    }

    if (players.length === 0) {
      playerStates.clear();
      clearAllRehydrateTimers();
      stopFlushIfIdle();
      return;
    }

    const currentTick = getCurrentTick(FLUSH_INTERVAL_TICKS);
    const onlineIds = new Set();
    let anyRemaining = false;

    for (let i = 0; i < players.length; i++) {
      try {
        const player = players[i];
        if (!player || !player.isValid) {
          continue;
        }
        const playerId = player.id;
        onlineIds.add(playerId);
        const state = playerStates.get(playerId);
        if (!state || !state.hasPending()) {
          continue;
        }

        const next = state.shiftNext();
        if (next && next.payload) {
          try {
            player.onScreenDisplay.setTitle(next.payload, TITLE_DISPLAY_OPTIONS);
            state.lastTitleSentTick = currentTick;
          } catch {
            // Ignore transient HUD display errors
          }
        }

        if (state.hasPending()) {
          anyRemaining = true;
        }
      } catch {
        // Isolate transient per-player errors (e.g. mid-tick disconnect)
      }
    }

    for (const trackedId of playerStates.keys()) {
      if (!onlineIds.has(trackedId)) {
        playerStates.delete(trackedId);
        clearPlayerRehydrateTimer(trackedId);
      }
    }

    if (!anyRemaining) {
      stopFlushIfIdle();
    }
  }

  function ensureFlushRunning() {
    if (flushIntervalId !== null) {
      return;
    }
    if (!hasAnyPendingQueue()) {
      return;
    }
    flushIntervalId = systemApi.runInterval(flushOneTick, FLUSH_INTERVAL_TICKS);
  }

  function pollPlayer(player, currentTick = getCurrentTick()) {
    if (!player || !player.isValid) {
      return false;
    }
    let equippable = null;
    try {
      equippable = player.getComponent("minecraft:equippable");
    } catch {
      return false;
    }
    if (!equippable) {
      return false;
    }

    const state = getOrCreateState(player.id);
    let queued = false;
    for (let s = 0; s < slotEntries.length; s++) {
      const { key, eqSlot } = slotEntries[s];
      const info = readEquipmentSlotDurability(equippable, eqSlot, key);
      const iconPayload = encodeSlotIconPayload(key, info);
      if (iconPayload && state.updateSlot(`${key}:icon`, iconPayload, currentTick)) {
        queued = true;
      }
      const payload = encodeSlotPayload(key, info);
      if (state.updateSlot(key, payload, currentTick)) {
        queued = true;
      }
    }
    return queued;
  }

  function pollAllPlayers() {
    let players;
    try {
      players = worldApi.getAllPlayers();
    } catch {
      return;
    }
    if (players.length === 0) {
      if (playerStates.size > 0) {
        playerStates.clear();
        stopFlushIfIdle();
      }
      if (rehydrateTimers.size > 0) {
        clearAllRehydrateTimers();
      }
      return;
    }

    const currentTick = getCurrentTick(POLL_INTERVAL_TICKS);
    let anyQueued = false;
    for (let i = 0; i < players.length; i++) {
      try {
        if (pollPlayer(players[i], currentTick)) {
          anyQueued = true;
        }
      } catch {
        // Isolate transient per-player errors (e.g. mid-tick disconnect)
      }
    }

    if (anyQueued) {
      ensureFlushRunning();
    }
  }

  function resyncTick() {
    if (playerStates.size === 0) {
      return;
    }

    let players;
    try {
      players = worldApi.getAllPlayers();
    } catch {
      return;
    }
    if (players.length === 0) {
      playerStates.clear();
      clearAllRehydrateTimers();
      stopFlushIfIdle();
      return;
    }

    const currentTick = getCurrentTick(RESYNC_INTERVAL_TICKS);
    for (let i = 0; i < players.length; i++) {
      try {
        const player = players[i];
        if (!player || !player.isValid) {
          continue;
        }
        const state = playerStates.get(player.id);
        if (
          !state ||
          !state.shouldResync(
            currentTick,
            RESYNC_IDLE_TIMEOUT_TICKS,
            RESYNC_HEARTBEAT_INTERVAL_TICKS,
          )
        ) {
          continue;
        }
        if (currentTick - state.lastTitleSentTick < FLUSH_INTERVAL_TICKS) {
          continue;
        }
        const next = state.nextResyncPayload();
        if (next && next.payload) {
          try {
            player.onScreenDisplay.setTitle(next.payload, TITLE_DISPLAY_OPTIONS);
            state.lastTitleSentTick = currentTick;
          } catch {
            // Ignore transient HUD display errors
          }
        }
      } catch {
        // Isolate transient per-player errors (e.g. mid-tick disconnect)
      }
    }
  }

  const pollIntervalId = systemApi.runInterval(pollAllPlayers, POLL_INTERVAL_TICKS);
  const resyncIntervalId = systemApi.runInterval(resyncTick, RESYNC_INTERVAL_TICKS);

  const onResetPlayer = (player) => {
    if (!player || !player.isValid) {
      return;
    }
    const playerId = player.id;
    clearPlayerRehydrateTimer(playerId);
    const currentTick = getCurrentTick();
    const state = getOrCreateState(playerId);
    state.reset(currentTick);
    if (pollPlayer(player, currentTick)) {
      ensureFlushRunning();
    }

    if (typeof systemApi.runTimeout === "function") {
      const timerId = systemApi.runTimeout(() => {
        rehydrateTimers.delete(playerId);
        if (!player.isValid) {
          return;
        }
        const delayedTick = getCurrentTick();
        const delayedState = getOrCreateState(playerId);
        delayedState.reset(delayedTick);
        if (pollPlayer(player, delayedTick)) {
          ensureFlushRunning();
        }
      }, SPAWN_REHYDRATE_DELAY_TICKS);
      rehydrateTimers.set(playerId, timerId);
    }
  };

  const onContainerClosed = (event) => {
    try {
      const entity = event?.closeSource?.entity;
      if (
        !entity ||
        !entity.isValid ||
        typeof entity.id !== "string" ||
        typeof entity.getComponent !== "function"
      ) {
        return;
      }
      if (entity.typeId !== undefined) {
        if (entity.typeId !== "minecraft:player") {
          return;
        }
      } else if (typeof entity.onScreenDisplay?.setTitle !== "function") {
        return;
      }
      const now = getCurrentTick();
      const state = getOrCreateState(entity.id);
      if (pollPlayer(entity, now)) {
        ensureFlushRunning();
      }
      if (state.hasAnyEquippedSlot() || state.hasPending()) {
        state.triggerBurst(now);
      }
    } catch {
      // Isolate transient container close errors
    }
  };

  worldApi.afterEvents.playerSpawn.subscribe((event) => {
    try {
      onResetPlayer(event.player);
    } catch {
      // Isolate transient spawn errors
    }
  });

  worldApi.afterEvents.playerDimensionChange.subscribe((event) => {
    try {
      onResetPlayer(event.player);
    } catch {
      // Isolate transient dimension change errors
    }
  });

  worldApi.afterEvents.blockContainerClosed?.subscribe(onContainerClosed);
  worldApi.afterEvents.entityContainerClosed?.subscribe(onContainerClosed);

  worldApi.afterEvents.playerLeave.subscribe((event) => {
    if (event && typeof event.playerId === "string") {
      clearPlayerRehydrateTimer(event.playerId);
      playerStates.delete(event.playerId);
      stopFlushIfIdle();
    }
  });

  return {
    playerStates,
    rehydrateTimers,
    pollIntervalId,
    resyncIntervalId,
    getFlushIntervalId: () => flushIntervalId,
    isFlushRunning: () => flushIntervalId !== null,
    pollAllPlayers,
    flushOneTick,
    resyncTick,
  };
}
