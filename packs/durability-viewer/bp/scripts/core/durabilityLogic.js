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
export const RESYNC_INTERVAL_TICKS = 10;
export const RESYNC_IDLE_TIMEOUT_TICKS = 120;
export const MAX_DISPLAY_NAME_LENGTH = 14;

export const SLOT_SPECS = Object.freeze([
  Object.freeze({ key: "Offhand", tag: "!dvO:" }),
  Object.freeze({ key: "Mainhand", tag: "!dvM:" }),
  Object.freeze({ key: "Head", tag: "!dvH:" }),
  Object.freeze({ key: "Chest", tag: "!dvC:" }),
  Object.freeze({ key: "Legs", tag: "!dvL:" }),
  Object.freeze({ key: "Feet", tag: "!dvB:" }),
]);

export const SLOT_TAG_BY_KEY = Object.freeze({
  Offhand: "!dvO:",
  Mainhand: "!dvM:",
  Head: "!dvH:",
  Chest: "!dvC:",
  Legs: "!dvL:",
  Feet: "!dvB:",
});

export const ICON_CODES = Object.freeze({
  HELMET: "H",
  CHESTPLATE: "C",
  ELYTRA: "E",
  LEGGINGS: "L",
  BOOTS: "B",
  SHIELD: "S",
  WEAPON: "W",
  TOOL: "P",
  RANGED: "R",
  GENERIC: "T",
});

const WORD_ABBREVIATIONS = Object.freeze({
  netherite: "Neth.",
  diamond: "Dia.",
  golden: "Gold",
  chainmail: "Chain",
  chestplate: "Chest",
  leggings: "Legs",
  and: "&",
});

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
 * Sanitizes an optional custom `nameTag` or formats a Minecraft `typeId` into a
 * concise <= 14-char 7-bit ASCII label so Line 1 never wraps inside a HUD card.
 *
 * @param {string | null | undefined} typeId
 * @param {string | null | undefined} [nameTag]
 * @returns {string}
 */
export function formatItemDisplayName(typeId, nameTag = "") {
  if (typeof nameTag === "string" && nameTag.length > 0) {
    const cleaned = nameTag
      .replace(/\u00a7./g, "")
      .replace(/\u00a7/g, "")
      .replace(/[\x00-\x1f\x7f]+/g, " ")
      .replace(/[^\x20-\x7e]/g, "")
      .replace(/\s+/g, " ")
      .trim();
    if (cleaned.length > 0) {
      return cleaned.slice(0, MAX_DISPLAY_NAME_LENGTH).trimEnd();
    }
  }

  const rawId = String(typeId ?? "")
    .trim()
    .replace(/^[^:]+:/, "")
    .replace(/[\x00-\x1f\x7f]+/g, "_")
    .replace(/[^\x20-\x7e]/g, "");

  const tokens = rawId
    .split(/[_\s]+/)
    .map((t) => t.trim())
    .filter((t) => t.length > 0);

  if (tokens.length === 0) {
    return "Item";
  }

  const formatted = tokens
    .map((token) => {
      const lower = token.toLowerCase();
      if (Object.prototype.hasOwnProperty.call(WORD_ABBREVIATIONS, lower)) {
        return WORD_ABBREVIATIONS[lower];
      }
      return lower.charAt(0).toUpperCase() + lower.slice(1);
    })
    .join(" ");

  return formatted.slice(0, MAX_DISPLAY_NAME_LENGTH).trimEnd() || "Item";
}

/**
 * Maps a Minecraft item typeId and equipment slot key to a single-character icon code.
 *
 * @param {string | null | undefined} typeId
 * @param {string} [slotKey]
 * @returns {string}
 */
export function classifyIconCode(typeId, slotKey = "") {
  const id = String(typeId ?? "")
    .toLowerCase()
    .replace(/^minecraft:/, "");

  if (id.includes("elytra")) {
    return ICON_CODES.ELYTRA;
  }
  if (id.includes("shield")) {
    return ICON_CODES.SHIELD;
  }
  if (id.includes("helmet") || id.includes("turtle_shell")) {
    return ICON_CODES.HELMET;
  }
  if (id.includes("chestplate")) {
    return ICON_CODES.CHESTPLATE;
  }
  if (id.includes("leggings")) {
    return ICON_CODES.LEGGINGS;
  }
  if (id.includes("boots")) {
    return ICON_CODES.BOOTS;
  }
  if (/(?:pickaxe|shovel|hoe|shears|brush)$/.test(id)) {
    return ICON_CODES.TOOL;
  }
  if (/(?:sword|axe|mace|trident|spear)$/.test(id)) {
    return ICON_CODES.WEAPON;
  }
  if (/(?:bow|crossbow|fishing_rod|flint_and_steel|on_a_stick)$/.test(id)) {
    return ICON_CODES.RANGED;
  }

  switch (slotKey) {
    case "Head":
      return ICON_CODES.HELMET;
    case "Chest":
      return ICON_CODES.CHESTPLATE;
    case "Legs":
      return ICON_CODES.LEGGINGS;
    case "Feet":
      return ICON_CODES.BOOTS;
    default:
      return ICON_CODES.GENERIC;
  }
}

/**
 * Quantizes durability ratio into integer bucket `'1'..'8'` for static-width JSON-UI bars.
 *
 * @param {number} current
 * @param {number} max
 * @returns {string}
 */
export function computeBarBucket(current, max) {
  if (!Number.isFinite(max) || max <= 0) {
    return "1";
  }
  const cur = Number.isFinite(current) ? Math.max(0, Math.min(max, current)) : 0;
  if (cur <= 0) {
    return "1";
  }
  return String(Math.max(1, Math.min(8, Math.ceil((cur / max) * 8))));
}

/**
 * Resolves the Minecraft section color code for a durability ratio (vanilla palette):
 * >=75% green (`\u00a7a`), 50-74% yellow (`\u00a7e`), 25-49% orange/gold (`\u00a76`), <25% red (`\u00a7c`).
 *
 * @param {number} current
 * @param {number} max
 * @returns {string}
 */
export function resolveDurabilityColorCode(current, max) {
  if (!Number.isFinite(max) || max <= 0) {
    return "\u00a7c";
  }
  const ratio = (Number.isFinite(current) ? Math.max(0, current) : 0) / max;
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
 * Encodes a slot's current durability into a fixed-prefix title payload:
 * - Empty / non-durable (or non-shield in Offhand): `"!dv<Tag>:0"`
 * - Durable: `"!dv<Tag>:<ICON><BUCKET>\u00a7f<displayName>\n<color><current>\u00a77/<max>"`
 *
 * @param {string} slotKey
 * @param {{ typeId?: string, nameTag?: string, current: number, max: number } | null | undefined} itemInfo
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
  const icon = classifyIconCode(itemInfo.typeId, slotKey);
  const bucket = computeBarBucket(current, max);
  const color = resolveDurabilityColorCode(current, max);
  const displayName = formatItemDisplayName(itemInfo.typeId, itemInfo.nameTag);
  return `${tag}${icon}${bucket}\u00a7f${displayName}\n${color}${current}\u00a77/${max}`;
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
   * Returns true when this player is eligible for a periodic round-robin resync tick.
   *
   * @param {number} currentTick
   * @param {number} [idleTimeoutTicks]
   * @returns {boolean}
   */
  shouldResync(currentTick, idleTimeoutTicks = RESYNC_IDLE_TIMEOUT_TICKS) {
    if (this.hasPending() || this.lastSent.size === 0) {
      return false;
    }
    if (this.hasAnyEquippedSlot()) {
      return true;
    }
    return currentTick - this.lastChangeTick <= idleTimeoutTicks;
  }

  /**
   * Returns the next cached slot payload in round-robin order and advances `resyncCursor`.
   *
   * @returns {{ slotKey: string, payload: string } | null}
   */
  nextResyncPayload() {
    for (let i = 0; i < SLOT_SPECS.length; i++) {
      const spec = SLOT_SPECS[this.resyncCursor];
      this.resyncCursor = (this.resyncCursor + 1) % SLOT_SPECS.length;
      const payload = this.lastSent.get(spec.key);
      if (payload) {
        return { slotKey: spec.key, payload };
      }
    }
    return null;
  }

  /**
   * Clears cached payloads and pending queue so all slots re-hydrate on next poll.
   *
   * @param {number} [currentTick]
   */
  reset(currentTick) {
    this.lastSent.clear();
    this.pendingPayload.clear();
    this.queue.length = 0;
    this.resyncCursor = 0;
    if (Number.isFinite(currentTick)) {
      this.lastChangeTick = currentTick;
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
 * @returns {{ typeId: string, nameTag: string, current: number, max: number } | null}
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
  const typeId = typeof item.typeId === "string" ? item.typeId : "";
  const resolvedSlotKey = slotKey || (typeof equipmentSlot === "string" ? equipmentSlot : "");
  if (resolvedSlotKey === "Offhand" && !isShieldTypeId(typeId)) {
    return null;
  }
  let dur = null;
  try {
    dur = item.getComponent("minecraft:durability");
  } catch {
    return null;
  }
  if (!dur || !Number.isFinite(dur.maxDurability) || dur.maxDurability <= 0) {
    return null;
  }
  const max = dur.maxDurability;
  const damage = Number.isFinite(dur.damage) ? dur.damage : 0;
  const current = Math.max(0, max - damage);
  let nameTag = "";
  try {
    if (typeof item.nameTag === "string") {
      nameTag = item.nameTag;
    }
  } catch {
    nameTag = "";
  }
  return {
    typeId,
    nameTag,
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
      if (pollPlayer(players[i], currentTick)) {
        anyQueued = true;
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
      const player = players[i];
      if (!player || !player.isValid) {
        continue;
      }
      const state = playerStates.get(player.id);
      if (!state || !state.shouldResync(currentTick, RESYNC_IDLE_TIMEOUT_TICKS)) {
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
