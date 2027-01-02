/**
 * Pure Mainhand & Offhand Dynamic Light core logic, light item table,
 * reference-counted multiplayer LightRegistry, persistent unloaded-chunk cleanup queue,
 * and crash-recovery codec.
 * Zero @minecraft/server runtime imports so all rules are unit-testable in Node.
 */

export const POLL_INTERVAL_TICKS = 2;
export const SELF_HEAL_INTERVAL_TICKS = 40;
export const PERSIST_INTERVAL_TICKS = 20;
export const LIGHT_YIELD_TICKS = 4;
export const MAX_PERSISTED_COORDS = 256;
export const ACTIVE_LIGHTS_PROPERTY = "ishito:active_lights";

export const ICICLE_BLOCK_ID = "minecraft:icicle";
export const POWDER_SNOW_BLOCK_ID = "minecraft:powder_snow";
export const ICICLE_MELT_LIGHT_THRESHOLD = 5;
export const ICICLE_SAFE_LIGHT_LEVEL = 4;
export const ICICLE_MAX_MELT_RADIUS = 10;

/**
 * Computes the clamped 3D bounding box `{ from, to }` covering the full Manhattan light-melt
 * radius (`max(1, min(10, round(lightLevel) - 5))`) around `coord` for a single native
 * `dimension.containsBlock(new BlockVolume(from, to), { includeTypes: ["minecraft:icicle"] }, true)` check.
 * Returns `null` when `lightLevel < ICICLE_MELT_LIGHT_THRESHOLD` (zero scan needed).
 *
 * @param {{ x: number, y: number, z: number } | null | undefined} coord
 * @param {number} lightLevel
 * @param {number} minY
 * @param {number} maxY
 * @returns {{
 *   radius: number,
 *   from: { x: number, y: number, z: number },
 *   to: { x: number, y: number, z: number }
 * } | null}
 */
export function computeIcicleMeltVolumeBounds(coord, lightLevel, minY, maxY) {
  if (
    !coord ||
    typeof coord !== "object" ||
    !Number.isFinite(coord.x) ||
    !Number.isFinite(coord.y) ||
    !Number.isFinite(coord.z) ||
    !Number.isFinite(lightLevel) ||
    lightLevel < ICICLE_MELT_LIGHT_THRESHOLD
  ) {
    return null;
  }
  const radius = Math.max(
    1,
    Math.min(ICICLE_MAX_MELT_RADIUS, Math.round(lightLevel) - ICICLE_MELT_LIGHT_THRESHOLD),
  );
  const cx = Math.floor(coord.x);
  const cy = Math.floor(coord.y);
  const cz = Math.floor(coord.z);
  const lowY = Number.isFinite(minY) ? Math.max(minY, cy - radius) : cy - radius;
  const highY = Number.isFinite(maxY) ? Math.min(maxY, cy + radius) : cy + radius;
  return {
    radius,
    from: { x: cx - radius, y: lowY, z: cz - radius },
    to: { x: cx + radius, y: highY, z: cz + radius },
  };
}

export const CLEANUP_OUTCOME = Object.freeze({
  CLEARED: "cleared",
  NOT_LIGHT: "not_light",
  OUT_OF_BOUNDS: "out_of_bounds",
  RETRY_UNLOADED: "retry_unloaded",
});

const VALID_ITEM_ID_REGEX = /^minecraft:[a-z0-9_]+$/;
const LIGHT_BLOCK_TYPE_REGEX = /^minecraft:light_block(?:_(?:[0-9]|1[0-5]))?$/;

/**
 * Verified Bedrock 26.70 Deep Freeze light-emitting item IDs (40 total).
 */
export const LIGHT_LEVELS = Object.freeze({
  "minecraft:torch": 14,
  "minecraft:soul_torch": 10,
  "minecraft:redstone_torch": 7,
  "minecraft:copper_torch": 14,
  "minecraft:lantern": 15,
  "minecraft:soul_lantern": 10,
  "minecraft:copper_lantern": 15,
  "minecraft:exposed_copper_lantern": 15,
  "minecraft:weathered_copper_lantern": 15,
  "minecraft:oxidized_copper_lantern": 15,
  "minecraft:waxed_copper_lantern": 15,
  "minecraft:waxed_exposed_copper_lantern": 15,
  "minecraft:waxed_weathered_copper_lantern": 15,
  "minecraft:waxed_oxidized_copper_lantern": 15,
  "minecraft:lit_pumpkin": 15,
  "minecraft:glowstone": 15,
  "minecraft:sea_lantern": 15,
  "minecraft:shroomlight": 15,
  "minecraft:ochre_froglight": 15,
  "minecraft:pearlescent_froglight": 15,
  "minecraft:verdant_froglight": 15,
  "minecraft:campfire": 15,
  "minecraft:beacon": 15,
  "minecraft:conduit": 15,
  "minecraft:soul_campfire": 10,
  "minecraft:crying_obsidian": 10,
  "minecraft:end_rod": 14,
  "minecraft:glow_lichen": 7,
  "minecraft:magma": 3,
  "minecraft:sea_pickle": 6,
  "minecraft:small_amethyst_bud": 1,
  "minecraft:medium_amethyst_bud": 2,
  "minecraft:large_amethyst_bud": 4,
  "minecraft:amethyst_cluster": 5,
  "minecraft:ice_crystal": 4,
  "minecraft:ender_chest": 7,
  "minecraft:sculk_catalyst": 6,
  "minecraft:torchflower": 6,
  "minecraft:lava_bucket": 15,
  "minecraft:glow_berries": 10,
});

/**
 * Returns the light level (1..15) for a glowing item typeId, or 0 if not light-emitting.
 *
 * @param {unknown} typeId
 * @returns {number}
 */
export function getItemLightLevel(typeId) {
  if (typeof typeId !== "string" || !Object.hasOwn(LIGHT_LEVELS, typeId)) {
    return 0;
  }
  return LIGHT_LEVELS[typeId];
}

/**
 * Validates that an item typeId is a safe vanilla minecraft identifier AND emits light.
 *
 * @param {unknown} typeId
 * @returns {boolean}
 */
export function isValidEquippableItemId(typeId) {
  return typeof typeId === "string" && VALID_ITEM_ID_REGEX.test(typeId) && getItemLightLevel(typeId) > 0;
}

/**
 * Checks whether an ItemStack carries custom metadata (nameTag, lore, dynamic properties,
 * enchantments, keepOnDeath, lockMode, or Adventure canPlaceOn/canDestroy rules) that would
 * be stripped or bypassed if transferred via `replaceitem`.
 * Fails closed (`true`) if any metadata property or reader throws unexpectedly.
 *
 * @param {any} item
 * @returns {boolean}
 */
export function hasProtectedMetadata(item) {
  if (!item || typeof item !== "object") {
    return true;
  }
  try {
    if (typeof item.nameTag === "string" && item.nameTag.length > 0) {
      return true;
    }
    if (item.keepOnDeath === true) {
      return true;
    }
    if (item.lockMode !== undefined && item.lockMode !== null) {
      const mode = String(item.lockMode).trim().toLowerCase();
      if (mode.length > 0 && mode !== "none") {
        return true;
      }
    }
  } catch {
    return true;
  }
  try {
    if (typeof item.getLore === "function") {
      const lore = item.getLore();
      if (!Array.isArray(lore) || lore.length > 0) {
        return true;
      }
    }
  } catch {
    return true;
  }
  try {
    if (typeof item.getDynamicPropertyIds === "function") {
      const ids = item.getDynamicPropertyIds();
      if (!Array.isArray(ids) || ids.length > 0) {
        return true;
      }
    }
  } catch {
    return true;
  }
  try {
    if (typeof item.getCanPlaceOn === "function") {
      const canPlaceOn = item.getCanPlaceOn();
      if (!Array.isArray(canPlaceOn) || canPlaceOn.length > 0) {
        return true;
      }
    }
  } catch {
    return true;
  }
  try {
    if (typeof item.getCanDestroy === "function") {
      const canDestroy = item.getCanDestroy();
      if (!Array.isArray(canDestroy) || canDestroy.length > 0) {
        return true;
      }
    }
  } catch {
    return true;
  }
  let ench = undefined;
  try {
    if (typeof item.getComponent === "function") {
      ench = item.getComponent("minecraft:enchantable");
    }
  } catch {
    // Non-enchantable items may throw on getComponent; treat as no enchantments
    ench = undefined;
  }
  if (ench && typeof ench.getEnchantments === "function") {
    try {
      const enchants = ench.getEnchantments();
      if (!Array.isArray(enchants) || enchants.length > 0) {
        return true;
      }
    } catch {
      return true;
    }
  }
  let dur = undefined;
  try {
    if (typeof item.getComponent === "function") {
      dur = item.getComponent("minecraft:durability");
    }
  } catch {
    // Non-durable items may throw on getComponent; treat as no durability
    dur = undefined;
  }
  if (dur && typeof dur === "object") {
    try {
      if (typeof dur.damage === "number" && dur.damage > 0) {
        return true;
      }
    } catch {
      return true;
    }
  }
  return false;
}

/**
 * Validates that an ItemStack's amount is an integer within [1, min(64, maxAmount)].
 *
 * @param {any} item
 * @returns {boolean}
 */
export function isValidOffhandSwapAmount(item) {
  if (!item || typeof item !== "object") {
    return false;
  }
  const amount = item.amount;
  if (!Number.isInteger(amount) || amount < 1) {
    return false;
  }
  const maxAllowed =
    Number.isInteger(item.maxAmount) && item.maxAmount > 0 ? Math.min(64, item.maxAmount) : 64;
  return amount <= maxAllowed;
}

/**
 * Builds the validated synchronous `replaceitem` command for moving a glowing item to offhand,
 * or returns `null` if either `typeId` or `amount` fails strict validation.
 *
 * @param {unknown} typeId
 * @param {unknown} amount
 * @returns {string | null}
 */
export function buildOffhandReplaceItemCommand(typeId, amount) {
  if (!isValidEquippableItemId(typeId) || !Number.isInteger(amount) || amount < 1 || amount > 64) {
    return null;
  }
  return `replaceitem entity @s slot.weapon.offhand 0 keep ${typeId} ${amount}`;
}

/**
 * Resolves the flattened Bedrock 1.21.20+ light block identifier for a light level (1..15).
 *
 * @param {number} level
 * @returns {string}
 */
export function lightBlockIdForLevel(level) {
  const numeric = typeof level === "number" && Number.isFinite(level) ? Math.round(level) : 1;
  const clamped = Math.min(15, Math.max(1, numeric));
  return `minecraft:light_block_${clamped}`;
}

/**
 * Returns true for both flattened 1.21.20+ light_block_0..15 AND legacy v1.0.0 light_block.
 *
 * @param {unknown} typeId
 * @returns {boolean}
 */
export function isLightBlockTypeId(typeId) {
  return typeof typeId === "string" && LIGHT_BLOCK_TYPE_REGEX.test(typeId);
}

/**
 * Checks whether a world block is safe to receive a dynamic light block:
 * strictly valid air or non-waterlogged light block; explicitly rejects `minecraft:powder_snow`,
 * liquids (`isLiquid`), and waterlogged blocks (`isWaterlogged`).
 *
 * @param {any} block
 * @returns {boolean}
 */
export function isReplaceableForLightBlock(block) {
  if (!block || !block.isValid) {
    return false;
  }
  if (block.isWaterlogged === true || block.isLiquid === true) {
    return false;
  }
  if (block.typeId === POWDER_SNOW_BLOCK_ID) {
    return false;
  }
  return block.isAir === true || isLightBlockTypeId(block.typeId);
}

/**
 * Offsets an integer block location by a Bedrock `Direction` / `blockFace` string.
 *
 * @param {{ x: number, y: number, z: number } | null | undefined} location
 * @param {unknown} blockFace
 * @returns {{ x: number, y: number, z: number } | null}
 */
export function offsetLocationByBlockFace(location, blockFace) {
  if (
    !location ||
    typeof location !== "object" ||
    !Number.isFinite(location.x) ||
    !Number.isFinite(location.y) ||
    !Number.isFinite(location.z)
  ) {
    return null;
  }
  const x = Math.floor(location.x);
  const y = Math.floor(location.y);
  const z = Math.floor(location.z);
  const face = String(blockFace ?? "").trim().toLowerCase();
  if (face === "up") return { x, y: y + 1, z };
  if (face === "down") return { x, y: y - 1, z };
  if (face === "north") return { x, y, z: z - 1 };
  if (face === "south") return { x, y, z: z + 1 };
  if (face === "east") return { x: x + 1, y, z };
  if (face === "west") return { x: x - 1, y, z };
  return null;
}

/**
 * Caps a dynamic light level to `ICICLE_SAFE_LIGHT_LEVEL` (4) whenever a Bedrock 26.70
 * `minecraft:icicle` is detected nearby so dynamic lighting never melts or drops ceiling icicles.
 *
 * @param {number} level
 * @param {boolean} hasNearbyIcicle
 * @returns {number}
 */
export function resolveIcicleSafeLightLevel(level, hasNearbyIcicle) {
  if (!Number.isFinite(level) || level <= 0) {
    return 0;
  }
  if (hasNearbyIcicle && level >= ICICLE_MELT_LIGHT_THRESHOLD) {
    return ICICLE_SAFE_LIGHT_LEVEL;
  }
  return level;
}

/**
 * Case-insensitive check for Spectator game mode.
 *
 * @param {unknown} gameMode
 * @returns {boolean}
 */
export function isSpectatorMode(gameMode) {
  return String(gameMode ?? "").trim().toLowerCase() === "spectator";
}

/**
 * Resolves the effective held light level (brighter hand wins; 0 when Spectator, dead, or invisible).
 *
 * @param {{
 *   mainhandTypeId?: unknown,
 *   offhandTypeId?: unknown,
 *   isSpectator: boolean,
 *   isAlive: boolean,
 *   isInvisible?: boolean
 * }} params
 * @returns {number}
 */
export function resolveHeldLightLevel({
  mainhandTypeId,
  offhandTypeId,
  isSpectator,
  isAlive,
  isInvisible = false,
}) {
  if (isSpectator || !isAlive || isInvisible) {
    return 0;
  }
  return Math.max(getItemLightLevel(mainhandTypeId), getItemLightLevel(offhandTypeId));
}

/**
 * Clamps a floored Y coordinate strictly within [minY, maxY].
 *
 * @param {number} y
 * @param {number} minY
 * @param {number} maxY
 * @returns {number}
 */
export function clampYToRange(y, minY, maxY) {
  const floored = Math.floor(y);
  return Math.min(maxY, Math.max(minY, floored));
}

/**
 * Builds a canonical lookup key for a block coordinate.
 *
 * @param {{ dimId: string, x: number, y: number, z: number }} coord
 * @returns {string}
 */
export function makeCoordKey(coord) {
  return `${coord.dimId}|${coord.x}|${coord.y}|${coord.z}`;
}

function normalizeCoord(raw) {
  if (!raw || typeof raw !== "object") {
    return null;
  }
  const { dimId, x, y, z } = raw;
  if (
    typeof dimId !== "string" ||
    dimId.length === 0 ||
    typeof x !== "number" ||
    !Number.isInteger(x) ||
    typeof y !== "number" ||
    !Number.isInteger(y) ||
    typeof z !== "number" ||
    !Number.isInteger(z)
  ) {
    return null;
  }
  return { dimId, x, y, z };
}

/**
 * Classifies an error thrown by `@minecraft/server` 2.0.0 `dimension.getBlock` / `block.setType`.
 * `LocationOutOfWorldBoundariesError` drops immediately so invalid coords never clog the cap;
 * `LocationInUnloadedChunkError` (and transient chunk errors) retain the coord for retry.
 *
 * @param {unknown} err
 * @returns {"out_of_bounds" | "retry_unloaded"}
 */
export function classifyGetBlockError(err) {
  const name = err && typeof err === "object" && typeof err.name === "string" ? err.name : "";
  if (name === "LocationOutOfWorldBoundariesError") {
    return CLEANUP_OUTCOME.OUT_OF_BOUNDS;
  }
  if (name === "LocationInUnloadedChunkError") {
    return CLEANUP_OUTCOME.RETRY_UNLOADED;
  }
  return CLEANUP_OUTCOME.RETRY_UNLOADED;
}

/**
 * Returns true if the cleanup outcome means the coordinate must stay in `pendingCleanups`.
 *
 * @param {string} outcome
 * @returns {boolean}
 */
export function shouldRetainPendingCleanup(outcome) {
  return outcome === CLEANUP_OUTCOME.RETRY_UNLOADED;
}

/**
 * Returns dimension-appropriate inclusive fallback block Y bounds when `dim.heightRange`
 * is temporarily unavailable.
 *
 * @param {unknown} dimId
 * @returns {{ min: number, max: number }}
 */
export function getDimensionFallbackYBounds(dimId) {
  if (dimId === "minecraft:nether") {
    return { min: 0, max: 127 };
  }
  if (dimId === "minecraft:the_end") {
    return { min: 0, max: 255 };
  }
  return { min: -64, max: 319 };
}

/**
 * Checks whether integer `y` lies within a dimension's half-open `[min, max)` height range
 * (e.g. Overworld `[-64, 320)` -> valid block Y `-64..319`, Nether `[0, 128)` -> `0..127`).
 *
 * @param {number} y
 * @param {{ min?: number, max?: number } | null | undefined} heightRange
 * @returns {boolean}
 */
export function isCoordWithinHeightRange(y, heightRange) {
  if (!Number.isFinite(y)) {
    return false;
  }
  if (!heightRange || typeof heightRange !== "object") {
    return true;
  }
  if (Number.isFinite(heightRange.min) && y < heightRange.min) {
    return false;
  }
  if (Number.isFinite(heightRange.max) && y >= heightRange.max) {
    return false;
  }
  return true;
}

/**
 * Converts a Bedrock half-open `Dimension.heightRange` (`[min, max)`) into inclusive
 * integer block Y bounds `[min, max - 1]`, falling back safely per dimension when unavailable.
 *
 * @param {{ min?: number, max?: number } | null | undefined} heightRange
 * @param {string | number} [dimIdOrFallbackMin=-64]
 * @param {number} [fallbackMax=319]
 * @returns {{ min: number, max: number }}
 */
export function resolveInclusiveBlockYBounds(
  heightRange,
  dimIdOrFallbackMin = -64,
  fallbackMax = 319,
) {
  if (
    heightRange &&
    typeof heightRange === "object" &&
    Number.isFinite(heightRange.min) &&
    Number.isFinite(heightRange.max) &&
    heightRange.max > heightRange.min
  ) {
    const min = Math.floor(heightRange.min);
    const max = Math.max(min, Math.floor(heightRange.max) - 1);
    return { min, max };
  }
  if (typeof dimIdOrFallbackMin === "string") {
    return getDimensionFallbackYBounds(dimIdOrFallbackMin);
  }
  return { min: dimIdOrFallbackMin, max: fallbackMax };
}

/**
 * Executes a single light-block cleanup probe + `setType("minecraft:air")` (or `"minecraft:water"`
 * if waterlogged so water sources are never deleted) via injected world IO.
 * Pure helper so `@minecraft/server` error handling is 100% unit-testable in Node.
 *
 * @param {{ dimId: string, x: number, y: number, z: number }} coord
 * @param {{ getDimension: (dimId: string) => any }} io
 * @returns {"cleared" | "not_light" | "out_of_bounds" | "retry_unloaded"}
 */
export function attemptLightBlockCleanup(coord, io) {
  const normalized = normalizeCoord(coord);
  if (!normalized || !io || typeof io.getDimension !== "function") {
    return CLEANUP_OUTCOME.OUT_OF_BOUNDS;
  }

  let dim;
  try {
    dim = io.getDimension(normalized.dimId);
  } catch {
    return CLEANUP_OUTCOME.OUT_OF_BOUNDS;
  }
  if (!dim || typeof dim.getBlock !== "function") {
    return CLEANUP_OUTCOME.OUT_OF_BOUNDS;
  }

  try {
    if (!isCoordWithinHeightRange(normalized.y, dim.heightRange)) {
      return CLEANUP_OUTCOME.OUT_OF_BOUNDS;
    }
  } catch {
    // Ignore unavailable heightRange; let getBlock decide
  }

  let block;
  try {
    block = dim.getBlock({ x: normalized.x, y: normalized.y, z: normalized.z });
  } catch (err) {
    return classifyGetBlockError(err);
  }

  if (!block || !block.isValid) {
    return CLEANUP_OUTCOME.RETRY_UNLOADED;
  }

  if (isLightBlockTypeId(block.typeId)) {
    try {
      block.setType(block.isWaterlogged === true ? "minecraft:water" : "minecraft:air");
      return CLEANUP_OUTCOME.CLEARED;
    } catch (err) {
      return classifyGetBlockError(err);
    }
  }

  return CLEANUP_OUTCOME.NOT_LIGHT;
}

/**
 * Builds the prioritized persisted coordinate list (capped at `maxCoords`):
 * ALL valid active coordinates are included first; remaining slots are filled with the
 * MOST RECENT deduplicated `pendingCleanups` coordinates not already active.
 *
 * @param {Iterable<{ dimId: string, x: number, y: number, z: number }>} activeCoords
 * @param {Iterable<{ dimId: string, x: number, y: number, z: number }>} [pendingCoords=[]]
 * @param {number} [maxCoords=MAX_PERSISTED_COORDS]
 * @returns {Array<{ dimId: string, x: number, y: number, z: number }>}
 */
export function buildPersistedLightCoords(
  activeCoords,
  pendingCoords = [],
  maxCoords = MAX_PERSISTED_COORDS,
) {
  const cap = Number.isInteger(maxCoords) && maxCoords > 0 ? maxCoords : MAX_PERSISTED_COORDS;
  const activeSeen = new Set();
  const result = [];

  if (activeCoords && typeof activeCoords[Symbol.iterator] === "function") {
    for (const raw of activeCoords) {
      const coord = normalizeCoord(raw);
      if (!coord) {
        continue;
      }
      const key = makeCoordKey(coord);
      if (activeSeen.has(key)) {
        continue;
      }
      activeSeen.add(key);
      result.push(coord);
      if (result.length >= cap) {
        return result;
      }
    }
  }

  const remaining = cap - result.length;
  if (remaining <= 0 || !pendingCoords || typeof pendingCoords[Symbol.iterator] !== "function") {
    return result;
  }

  // Keep only the latest occurrence of each pending key so recency ordering is exact
  /** @type {Map<string, { dimId: string, x: number, y: number, z: number }>} */
  const pendingByKey = new Map();
  for (const raw of pendingCoords) {
    const coord = normalizeCoord(raw);
    if (!coord) {
      continue;
    }
    const key = makeCoordKey(coord);
    if (activeSeen.has(key)) {
      continue;
    }
    if (pendingByKey.has(key)) {
      pendingByKey.delete(key);
    }
    pendingByKey.set(key, coord);
  }

  const uniquePending = Array.from(pendingByKey.values());
  const mostRecent =
    uniquePending.length > remaining
      ? uniquePending.slice(uniquePending.length - remaining)
      : uniquePending;
  for (const coord of mostRecent) {
    result.push(coord);
  }
  return result;
}

/**
 * Serializes active + most-recent pending light coordinates with active-first priority.
 *
 * @param {Iterable<{ dimId: string, x: number, y: number, z: number }>} activeCoords
 * @param {Iterable<{ dimId: string, x: number, y: number, z: number }>} [pendingCoords=[]]
 * @param {number} [maxCoords=MAX_PERSISTED_COORDS]
 * @returns {string}
 */
export function serializePersistedLightCoords(
  activeCoords,
  pendingCoords = [],
  maxCoords = MAX_PERSISTED_COORDS,
) {
  return JSON.stringify(buildPersistedLightCoords(activeCoords, pendingCoords, maxCoords));
}

/**
 * Deduplicates and serializes light coordinates, capped at MAX_PERSISTED_COORDS.
 *
 * @param {Array<{ dimId: string, x: number, y: number, z: number }>} coords
 * @returns {string}
 */
export function serializeLightCoords(coords) {
  if (!Array.isArray(coords)) {
    return "[]";
  }
  return JSON.stringify(buildPersistedLightCoords(coords, [], MAX_PERSISTED_COORDS));
}

/**
 * Safely deserializes a persisted light coordinate JSON payload.
 *
 * @param {unknown} raw
 * @returns {Array<{ dimId: string, x: number, y: number, z: number }>}
 */
export function deserializeLightCoords(raw) {
  if (typeof raw !== "string" || raw.trim().length === 0) {
    return [];
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) {
    return [];
  }
  return buildPersistedLightCoords(parsed, [], MAX_PERSISTED_COORDS);
}

/**
 * Pure recency-ordered tracker for unloaded/pending light-block cleanup coordinates.
 * Guarantees active lights owned by `LightRegistry` are never cleared during retries
 * and unloaded coordinates are retained until confirmed cleared, non-light, or out of bounds.
 */
export class PendingCleanupQueue {
  /**
   * @param {number} [maxEntries=MAX_PERSISTED_COORDS]
   */
  constructor(maxEntries = MAX_PERSISTED_COORDS) {
    /** @type {Map<string, { dimId: string, x: number, y: number, z: number }>} */
    this.entries = new Map();
    this.maxEntries =
      Number.isInteger(maxEntries) && maxEntries > 0 ? maxEntries : MAX_PERSISTED_COORDS;
  }

  get size() {
    return this.entries.size;
  }

  /**
   * Adds or refreshes a coordinate as the most recent pending cleanup.
   * Evicts the oldest entry if the in-memory queue exceeds `maxEntries`.
   *
   * @param {{ dimId: string, x: number, y: number, z: number }} rawCoord
   * @returns {boolean} True when the coordinate is newly inserted
   */
  add(rawCoord) {
    const coord = normalizeCoord(rawCoord);
    if (!coord) {
      return false;
    }
    const key = makeCoordKey(coord);
    const existed = this.entries.has(key);
    if (existed) {
      this.entries.delete(key);
    }
    this.entries.set(key, coord);
    while (this.entries.size > this.maxEntries) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey === undefined) {
        break;
      }
      this.entries.delete(oldestKey);
    }
    return !existed;
  }

  /**
   * Removes a coordinate from pending cleanups (e.g., when re-acquired by `LightRegistry`).
   *
   * @param {{ dimId: string, x: number, y: number, z: number }} rawCoord
   * @returns {boolean}
   */
  delete(rawCoord) {
    if (this.entries.size === 0) {
      return false;
    }
    const coord = normalizeCoord(rawCoord);
    if (!coord) {
      return false;
    }
    return this.entries.delete(makeCoordKey(coord));
  }

  /**
   * @param {{ dimId: string, x: number, y: number, z: number }} rawCoord
   * @returns {boolean}
   */
  has(rawCoord) {
    if (this.entries.size === 0) {
      return false;
    }
    const coord = normalizeCoord(rawCoord);
    if (!coord) {
      return false;
    }
    return this.entries.has(makeCoordKey(coord));
  }

  /**
   * Seeds coordinates (e.g., from persisted `ishito:active_lights` on `worldLoad`).
   *
   * @param {Iterable<{ dimId: string, x: number, y: number, z: number }>} coords
   */
  seed(coords) {
    if (!coords || typeof coords[Symbol.iterator] !== "function") {
      return;
    }
    for (const coord of coords) {
      this.add(coord);
    }
  }

  /**
   * Returns pending coordinates ordered oldest -> most recent.
   *
   * @returns {Array<{ dimId: string, x: number, y: number, z: number }>}
   */
  values() {
    const out = [];
    for (const coord of this.entries.values()) {
      out.push({ ...coord });
    }
    return out;
  }

  /**
   * Retries every pending cleanup coordinate, skipping any currently owned by `registry`.
   * Strictly O(1) no-op when `size === 0`.
   *
   * @param {LightRegistry | null | undefined} registry
   * @param {(coord: { dimId: string, x: number, y: number, z: number }) => string} clearFn
   * @returns {{
   *   attempted: number,
   *   cleared: number,
   *   dropped: number,
   *   retained: number,
   *   skippedActive: number,
   *   changed: boolean
   * }}
   */
  retryAll(registry, clearFn) {
    if (this.entries.size === 0) {
      return { attempted: 0, cleared: 0, dropped: 0, retained: 0, skippedActive: 0, changed: false };
    }
    let attempted = 0;
    let cleared = 0;
    let dropped = 0;
    let retained = 0;
    let skippedActive = 0;
    let changed = false;

    for (const [key, coord] of Array.from(this.entries.entries())) {
      if (registry && registry.getCellLevel(coord) > 0) {
        this.entries.delete(key);
        skippedActive++;
        changed = true;
        continue;
      }
      attempted++;
      const outcome = clearFn(coord);
      if (shouldRetainPendingCleanup(outcome)) {
        retained++;
      } else {
        this.entries.delete(key);
        changed = true;
        if (outcome === CLEANUP_OUTCOME.CLEARED) {
          cleared++;
        } else {
          dropped++;
        }
      }
    }

    return { attempted, cleared, dropped, retained, skippedActive, changed };
  }
}

/**
 * Reference-counted multiplayer light cell registry.
 * Tracks multiple holders sharing a single block cell without brightness downgrades or premature clears.
 */
export class LightRegistry {
  constructor() {
    /** @type {Map<string, { dimId: string, x: number, y: number, z: number, level: number, key: string }>} */
    this.holders = new Map();
    /** @type {Map<string, { coord: { dimId: string, x: number, y: number, z: number }, holders: Map<string, number> }>} */
    this.cells = new Map();
  }

  /**
   * @param {string} holderId
   * @returns {boolean}
   */
  hasHolder(holderId) {
    return this.holders.has(holderId);
  }

  /**
   * @param {string} holderId
   * @returns {{ dimId: string, x: number, y: number, z: number, level: number } | null}
   */
  getHolder(holderId) {
    const entry = this.holders.get(holderId);
    if (!entry) {
      return null;
    }
    return {
      dimId: entry.dimId,
      x: entry.x,
      y: entry.y,
      z: entry.z,
      level: entry.level,
    };
  }

  /**
   * Returns the maximum active light level at a coordinate, or 0 if unlit.
   *
   * @param {{ dimId: string, x: number, y: number, z: number }} coord
   * @returns {number}
   */
  getCellLevel(coord) {
    return this._maxLevelAt(makeCoordKey(coord));
  }

  /**
   * @param {string} key
   * @returns {number}
   */
  _maxLevelAt(key) {
    const cell = this.cells.get(key);
    if (!cell || cell.holders.size === 0) {
      return 0;
    }
    let maxLvl = 0;
    for (const lvl of cell.holders.values()) {
      if (lvl > maxLvl) {
        maxLvl = lvl;
      }
    }
    return maxLvl;
  }

  /**
   * Updates or assigns a holder's light block coordinate and level.
   * Returns `{ oldOp, newOp }` describing the minimal block mutations required.
   *
   * @param {string} holderId
   * @param {{ dimId: string, x: number, y: number, z: number }} pos
   * @param {number} level
   * @returns {{
   *   oldOp: null | { action: "clear", coord: { dimId: string, x: number, y: number, z: number } } | { action: "update", coord: { dimId: string, x: number, y: number, z: number }, level: number },
   *   newOp: null | { action: "place", coord: { dimId: string, x: number, y: number, z: number }, level: number }
   * }}
   */
  setHolderLight(holderId, pos, level) {
    const x = Math.floor(pos.x);
    const y = Math.floor(pos.y);
    const z = Math.floor(pos.z);
    const newLevel = Math.min(15, Math.max(1, Math.round(level)));
    const prev = this.holders.get(holderId);

    // Zero-allocation fast path when holder stays in the exact same cell at the same light level
    if (
      prev &&
      prev.dimId === pos.dimId &&
      prev.x === x &&
      prev.y === y &&
      prev.z === z &&
      prev.level === newLevel
    ) {
      return { oldOp: null, newOp: null };
    }

    const coord = { dimId: pos.dimId, x, y, z };
    const newKey = makeCoordKey(coord);

    // Same cell update (different light level)
    if (prev && prev.key === newKey) {
      const prevCellMax = this._maxLevelAt(newKey);
      const cell = this.cells.get(newKey);
      prev.level = newLevel;
      cell.holders.set(holderId, newLevel);
      const nextCellMax = this._maxLevelAt(newKey);
      if (nextCellMax === prevCellMax) {
        return { oldOp: null, newOp: null };
      }
      return {
        oldOp: null,
        newOp: { action: "place", coord: { ...cell.coord }, level: nextCellMax },
      };
    }

    // Leaving previous cell (if any)
    let oldOp = null;
    if (prev) {
      const oldCell = this.cells.get(prev.key);
      if (oldCell) {
        const prevOldMax = this._maxLevelAt(prev.key);
        oldCell.holders.delete(holderId);
        if (oldCell.holders.size === 0) {
          this.cells.delete(prev.key);
          oldOp = { action: "clear", coord: { ...oldCell.coord } };
        } else {
          const nextOldMax = this._maxLevelAt(prev.key);
          if (nextOldMax !== prevOldMax) {
            oldOp = { action: "update", coord: { ...oldCell.coord }, level: nextOldMax };
          }
        }
      }
    }

    // Entering new cell
    const prevNewMax = this._maxLevelAt(newKey);
    let newCell = this.cells.get(newKey);
    if (!newCell) {
      newCell = { coord: { ...coord }, holders: new Map() };
      this.cells.set(newKey, newCell);
    }
    newCell.holders.set(holderId, newLevel);
    this.holders.set(holderId, { ...coord, level: newLevel, key: newKey });

    const nextNewMax = this._maxLevelAt(newKey);
    const newOp =
      nextNewMax > prevNewMax
        ? { action: "place", coord: { ...newCell.coord }, level: nextNewMax }
        : null;

    return { oldOp, newOp };
  }

  /**
   * Removes a holder and returns the resulting cell clear/update operation, or null.
   *
   * @param {string} holderId
   * @returns {null | { action: "clear", coord: { dimId: string, x: number, y: number, z: number } } | { action: "update", coord: { dimId: string, x: number, y: number, z: number }, level: number }}
   */
  removeHolder(holderId) {
    const prev = this.holders.get(holderId);
    if (!prev) {
      return null;
    }
    this.holders.delete(holderId);

    const cell = this.cells.get(prev.key);
    if (!cell) {
      return null;
    }
    const prevMax = this._maxLevelAt(prev.key);
    cell.holders.delete(holderId);

    if (cell.holders.size === 0) {
      this.cells.delete(prev.key);
      return { action: "clear", coord: { ...cell.coord } };
    }

    const nextMax = this._maxLevelAt(prev.key);
    if (nextMax !== prevMax) {
      return { action: "update", coord: { ...cell.coord }, level: nextMax };
    }
    return null;
  }

  /**
   * Returns a deduplicated array of all currently lit coordinates.
   *
   * @returns {Array<{ dimId: string, x: number, y: number, z: number }>}
   */
  getAllActiveCoords() {
    const coords = [];
    for (const cell of this.cells.values()) {
      coords.push({ ...cell.coord });
    }
    return coords;
  }
}
