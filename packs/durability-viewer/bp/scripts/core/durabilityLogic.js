/**
 * Pure durability encoding, icon classification, bar bucket quantization,
 * diffing/1-per-tick FIFO queueing, and dependency-injected runtime controller
 * for Durability Viewer BP.
 *
 * Strictly zero `@minecraft/server` imports so all logic is directly unit-testable.
 */

export const POLL_INTERVAL_TICKS = 4;
export const FLUSH_INTERVAL_TICKS = 2;
export const SPAWN_REHYDRATE_DELAY_TICKS = 40;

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
 * Resolves the Minecraft section color code for a durability ratio:
 * >=75% cyan (`\u00a7b`), 50-74% green (`\u00a7a`), 25-49% yellow (`\u00a7e`), <25% red (`\u00a7c`).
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
    return "\u00a7b";
  }
  if (ratio >= 0.5) {
    return "\u00a7a";
  }
  if (ratio >= 0.25) {
    return "\u00a7e";
  }
  return "\u00a7c";
}

/**
 * Encodes a slot's current durability into a fixed-prefix title payload:
 * - Empty / non-durable: `"!dv<Tag>:0"`
 * - Durable: `"!dv<Tag>:<ICON><BUCKET>\u00a7<color><current>\u00a77/<max>"` (7-char prefix)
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
  const max = Math.max(1, Math.floor(itemInfo.max));
  const current = Math.max(0, Math.min(max, Math.floor(itemInfo.current ?? 0)));
  const icon = classifyIconCode(itemInfo.typeId, slotKey);
  const bucket = computeBarBucket(current, max);
  const color = resolveDurabilityColorCode(current, max);
  return `${tag}${icon}${bucket}${color}${current}\u00a77/${max}`;
}

/**
 * Per-player diff cache and deduplicated FIFO queue flushing at most 1 slot payload per tick.
 */
export class PlayerDurabilityState {
  constructor() {
    /** @type {Map<string, string>} */
    this.lastSent = new Map();
    /** @type {Map<string, string>} */
    this.pendingPayload = new Map();
    /** @type {string[]} */
    this.queue = [];
  }

  /**
   * Enqueues `payload` for `slotKey` only if it differs from the last sent value.
   * Re-updating an already queued slot updates its pending payload in place.
   *
   * @param {string} slotKey
   * @param {string} payload
   * @returns {boolean} true if the queue has pending entries after this call
   */
  updateSlot(slotKey, payload) {
    if (this.pendingPayload.has(slotKey)) {
      if (this.lastSent.get(slotKey) === payload) {
        this.pendingPayload.delete(slotKey);
        const idx = this.queue.indexOf(slotKey);
        if (idx !== -1) {
          this.queue.splice(idx, 1);
        }
      } else {
        this.pendingPayload.set(slotKey, payload);
      }
      return this.queue.length > 0;
    }

    if (this.lastSent.get(slotKey) !== payload) {
      this.pendingPayload.set(slotKey, payload);
      this.queue.push(slotKey);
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
   * Clears cached payloads and pending queue so all slots re-hydrate on next poll.
   */
  reset() {
    this.lastSent.clear();
    this.pendingPayload.clear();
    this.queue.length = 0;
  }
}

/**
 * Reads durability metadata for a single equipment slot from a player's equippable component.
 *
 * @param {any} equippable
 * @param {any} equipmentSlot
 * @returns {{ typeId: string, current: number, max: number } | null}
 */
export function readEquipmentSlotDurability(equippable, equipmentSlot) {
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
  return {
    typeId: typeof item.typeId === "string" ? item.typeId : "",
    current,
    max,
  };
}

const TITLE_DISPLAY_OPTIONS = Object.freeze({
  stayDuration: 4,
  fadeInDuration: 0,
  fadeOutDuration: 0,
});

/**
 * Creates and starts the Durability Viewer runtime controller using injected Bedrock APIs.
 *
 * @param {{
 *   systemApi: { runInterval: Function, clearRun: Function, runTimeout?: Function },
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

  const slotEntries = SLOT_SPECS.map((spec) => ({
    key: spec.key,
    eqSlot: equipmentSlots[spec.key],
  }));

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

  function pollPlayer(player) {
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
      const info = readEquipmentSlotDurability(equippable, eqSlot);
      const payload = encodeSlotPayload(key, info);
      if (state.updateSlot(key, payload)) {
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

    let anyQueued = false;
    for (let i = 0; i < players.length; i++) {
      if (pollPlayer(players[i])) {
        anyQueued = true;
      }
    }

    if (anyQueued) {
      ensureFlushRunning();
    }
  }

  const pollIntervalId = systemApi.runInterval(pollAllPlayers, POLL_INTERVAL_TICKS);

  const onResetPlayer = (player) => {
    if (!player || !player.isValid) {
      return;
    }
    const playerId = player.id;
    clearPlayerRehydrateTimer(playerId);
    const state = getOrCreateState(playerId);
    state.reset();
    if (pollPlayer(player)) {
      ensureFlushRunning();
    }

    if (typeof systemApi.runTimeout === "function") {
      const timerId = systemApi.runTimeout(() => {
        rehydrateTimers.delete(playerId);
        if (!player.isValid) {
          return;
        }
        const delayedState = getOrCreateState(playerId);
        delayedState.reset();
        if (pollPlayer(player)) {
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
    getFlushIntervalId: () => flushIntervalId,
    isFlushRunning: () => flushIntervalId !== null,
    pollAllPlayers,
    flushOneTick,
  };
}
