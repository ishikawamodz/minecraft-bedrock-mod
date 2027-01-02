/**
 * Pure explosion source filter for No Grief Creeper.
 * Covers both normal and charged creepers (both share "minecraft:creeper").
 */

export const NO_BLOCK_GRIEF_TYPES = new Set(["minecraft:creeper"]);

/**
 * Returns true if block destruction should be cancelled for the given explosion source typeId.
 *
 * @param {unknown} typeId
 * @returns {boolean}
 */
export function shouldPreventBlockDamage(typeId) {
  return typeof typeId === "string" && NO_BLOCK_GRIEF_TYPES.has(typeId);
}

/**
 * Safely checks whether block damage should be suppressed for an explosion event source.
 * Bedrock marks exploding creepers as invalid (isValid === false) before firing
 * world.beforeEvents.explosion while source.typeId remains readable, so we do NOT
 * gate on source.isValid and instead guard the read in try/catch.
 *
 * @param {unknown} source
 * @returns {boolean}
 */
export function shouldSuppressExplosionBlocks(source) {
  if (!source || typeof source !== "object") {
    return false;
  }
  try {
    return shouldPreventBlockDamage(/** @type {{ typeId?: unknown }} */ (source).typeId);
  } catch {
    return false;
  }
}

/**
 * Safely clears impacted blocks for a creeper `beforeEvents.explosion` event while
 * preserving entity damage, knockback, and sibling-pack composability.
 *
 * @param {unknown} event
 * @returns {boolean} true if block damage was suppressed
 */
export function suppressCreeperExplosionBlocks(event) {
  if (!event || typeof event !== "object") {
    return false;
  }
  const ev = /** @type {{ source?: unknown, setImpactedBlocks?: unknown }} */ (event);
  if (!shouldSuppressExplosionBlocks(ev.source)) {
    return false;
  }
  if (typeof ev.setImpactedBlocks !== "function") {
    return false;
  }
  try {
    ev.setImpactedBlocks([]);
    return true;
  } catch {
    return false;
  }
}
