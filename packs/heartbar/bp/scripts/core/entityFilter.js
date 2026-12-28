export const INTERNAL_NAMESPACE_PREFIX = "ishihb:";

export const EXCLUDED_ENTITY_TYPES = new Set([
  "minecraft:armor_stand",
  "minecraft:boat",
  "minecraft:chest_boat",
  "minecraft:minecart",
  "minecraft:chest_minecart",
  "minecraft:hopper_minecart",
  "minecraft:tnt_minecart",
  "minecraft:command_block_minecart",
  "minecraft:npc",
  "minecraft:ender_crystal",
  "minecraft:falling_block",
  "minecraft:tnt",
  "minecraft:item",
  "minecraft:xp_orb",
  "minecraft:leash_knot",
  "minecraft:painting",
  "minecraft:frame",
  "minecraft:glow_frame",
  "minecraft:lightning_bolt",
  "minecraft:area_effect_cloud",
  "minecraft:arrow",
  "minecraft:thrown_trident",
  "minecraft:snowball",
  "minecraft:egg",
  "minecraft:ender_pearl",
  "minecraft:eye_of_ender_signal",
  "minecraft:fireball",
  "minecraft:small_fireball",
  "minecraft:dragon_fireball",
  "minecraft:wither_skull",
  "minecraft:wither_skull_dangerous",
  "minecraft:splash_potion",
  "minecraft:lingering_potion",
  "minecraft:xp_bottle",
  "minecraft:fishing_hook",
  "minecraft:fireworks_rocket",
  "minecraft:shulker_bullet",
  "minecraft:llama_spit",
  "minecraft:wind_charge_projectile",
  "minecraft:breeze_wind_charge_projectile",
  "minecraft:ominous_item_spawner",
  "minecraft:evocation_fang",
  // Verified Villager News 1.1 non-inanimate invulnerable ghost villager & interactive prop
  "oreville_vn:ulaaut",
  "oreville_vn:xvahmf",
]);

/**
 * Case-insensitive check for Spectator game mode.
 *
 * @param {unknown} gameMode
 * @returns {boolean}
 */
export function isSpectatorGameMode(gameMode) {
  if (gameMode === null || gameMode === undefined) {
    return false;
  }
  return String(gameMode).trim().toLowerCase() === "spectator";
}

/**
 * Determines whether a player's native nameTag should display the HeartBar line.
 * Shown for BOTH full-HP and damaged standing players; hidden while sneaking,
 * invisible, in Spectator mode, or dead/invalid HP.
 *
 * @param {{
 *   isSneaking?: boolean,
 *   isInvisible?: boolean,
 *   isSpectator?: boolean,
 *   currentHealth?: number,
 *   maxHealth?: number,
 * }} state
 * @returns {boolean}
 */
export function shouldShowPlayerHealth({
  isSneaking = false,
  isInvisible = false,
  isSpectator = false,
  currentHealth = 0,
  maxHealth = 0,
} = {}) {
  return (
    !isSneaking &&
    !isInvisible &&
    !isSpectator &&
    Number.isFinite(currentHealth) &&
    currentHealth > 0 &&
    Number.isFinite(maxHealth) &&
    maxHealth > 0
  );
}

/**
 * Returns true if the Bedrock entity typeId represents an eligible non-player mob.
 * Excludes players, internal `ishihb:` entities, and non-living/utility entities.
 *
 * @param {unknown} typeId
 * @returns {boolean}
 */
export function isEligibleMobType(typeId) {
  if (typeof typeId !== "string" || typeId.length === 0) {
    return false;
  }
  if (typeId === "minecraft:player") {
    return false;
  }
  if (typeId.startsWith(INTERNAL_NAMESPACE_PREFIX)) {
    return false;
  }
  if (EXCLUDED_ENTITY_TYPES.has(typeId)) {
    return false;
  }
  return true;
}
