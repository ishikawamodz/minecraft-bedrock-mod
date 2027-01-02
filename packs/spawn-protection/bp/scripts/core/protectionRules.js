/**
 * Pure protection policies, item/block/entity/effect classifiers, Adventure mode
 * state-machine transitions, rolling buff rules, explosion filtering, 3-phase
 * hotbar HUD state machine, and standardized \u00a7-colored message formatters.
 * Zero `@minecraft/server` imports so every rule is 100% unit-testable in Node.js.
 */

import { NETHER_ID, OVERWORLD_ID, THE_END_ID } from "./zoneMath.js";

export const PREFIX_SHORT = "\u00a78[\u00a7aSpawn\u00a78]";
export const PREFIX_WELCOME = "\u00a78[\u00a7aSpawn Protection\u00a78]";

export const ACTIONBAR_ENTER_OVERWORLD = "\u00a7a\u00a7lSpawn Protected";
export const ACTIONBAR_ENTER_NETHER = "\u00a7c\u00a7lNether Spawn Protected";
export const ACTIONBAR_EXIT = "\u00a76\u00a7lWilderness \u00a78| \u00a77Building Enabled";

/**
 * Strips optional "minecraft:" prefix and lowercases an identifier.
 *
 * @param {unknown} rawId
 * @returns {string}
 */
export function normalizeMinecraftId(rawId) {
  if (typeof rawId !== "string") {
    return "";
  }
  const lower = rawId.trim().toLowerCase();
  return lower.startsWith("minecraft:") ? lower.slice("minecraft:".length) : lower;
}

/**
 * Normalizes a Bedrock `GameMode` enum value or string case-insensitively.
 *
 * @param {unknown} gameMode
 * @returns {string}
 */
export function normalizeGameMode(gameMode) {
  if (gameMode === null || gameMode === undefined) {
    return "";
  }
  return String(gameMode).trim().toLowerCase();
}

/**
 * Returns true when `gameMode` represents Survival mode (case-insensitive).
 *
 * @param {unknown} gameMode
 * @returns {boolean}
 */
export function isSurvivalGameMode(gameMode) {
  return normalizeGameMode(gameMode) === "survival";
}

/**
 * Returns true when `gameMode` represents Adventure mode (case-insensitive).
 *
 * @param {unknown} gameMode
 * @returns {boolean}
 */
export function isAdventureGameMode(gameMode) {
  return normalizeGameMode(gameMode) === "adventure";
}

/**
 * Negative status effects blocked on players inside enabled protected zones.
 */
export const NEGATIVE_EFFECT_IDS = new Set([
  "poison",
  "wither",
  "instant_damage",
  "slowness",
  "weakness",
  "mining_fatigue",
  "blindness",
  "darkness",
  "levitation",
  "fatal_poison",
  "oozing",
  "weaving",
  "wind_charged",
  "infested",
  "hunger",
  "nausea",
]);

/**
 * Returns true if the effect identifier represents a negative debuff blocked inside spawn.
 *
 * @param {unknown} effectType
 * @returns {boolean}
 */
export function isNegativeEffect(effectType) {
  const shortId = normalizeMinecraftId(effectType);
  return shortId.length > 0 && NEGATIVE_EFFECT_IDS.has(shortId);
}

/**
 * Hazardous surface blocks never allowed as a safe landing column floor block.
 */
export const HAZARDOUS_SURFACE_BLOCKS = new Set([
  "lava",
  "flowing_lava",
  "water",
  "flowing_water",
  "magma",
  "cactus",
  "powder_snow",
  "fire",
  "soul_fire",
  "campfire",
  "soul_campfire",
  "sweet_berry_bush",
  "wither_rose",
  "pointed_dripstone",
  "brittle_ice",
  "icicle",
]);

/**
 * Pure safe-surface validator used by `resolveSafeSurface(dimension, x, z)`.
 *
 * @param {{
 *   topTypeId: unknown,
 *   topIsLiquid: boolean,
 *   topY: number,
 *   maxHeight: number,
 *   above1Exists: boolean,
 *   above1IsAir: boolean,
 *   above1IsLiquid: boolean,
 *   above2Exists: boolean,
 *   above2IsAir: boolean,
 *   above2IsLiquid: boolean
 * }} col
 * @returns {boolean}
 */
export function isSafeSurfaceColumn(col) {
  if (!col || !Number.isFinite(col.topY) || !Number.isFinite(col.maxHeight)) {
    return false;
  }
  if (col.topY > col.maxHeight - 3) {
    return false;
  }
  if (col.topIsLiquid) {
    return false;
  }
  const shortTop = normalizeMinecraftId(col.topTypeId);
  if (!shortTop || HAZARDOUS_SURFACE_BLOCKS.has(shortTop)) {
    return false;
  }
  if (!col.above1Exists || !col.above2Exists) {
    return false;
  }
  if (!col.above1IsAir || col.above1IsLiquid) {
    return false;
  }
  if (!col.above2IsAir || col.above2IsLiquid) {
    return false;
  }
  return true;
}

/**
 * Pure safe floor + headroom validator used by Nether `/sp:unstuck` vertical scans.
 * Rejects air, liquids, hazardous floors, and any floor at or above `maxAllowedFloorY`
 * (keeping players strictly below the Nether bedrock roof).
 *
 * @param {{
 *   floorTypeId: unknown,
 *   floorIsAir: boolean,
 *   floorIsLiquid: boolean,
 *   floorY: number,
 *   minFloorY?: number,
 *   maxFloorY?: number,
 *   above1Exists: boolean,
 *   above1IsAir: boolean,
 *   above1IsLiquid: boolean,
 *   above2Exists: boolean,
 *   above2IsAir: boolean,
 *   above2IsLiquid: boolean
 * }} col
 * @returns {boolean}
 */
export function isSafeNetherFloorColumn(col) {
  if (!col || !Number.isFinite(col.floorY)) {
    return false;
  }
  const minY = typeof col.minFloorY === "number" ? col.minFloorY : 32;
  const maxY = typeof col.maxFloorY === "number" ? col.maxFloorY : 120;
  if (col.floorY < minY || col.floorY > maxY) {
    return false;
  }
  if (col.floorIsAir || col.floorIsLiquid) {
    return false;
  }
  const shortFloor = normalizeMinecraftId(col.floorTypeId);
  if (!shortFloor || HAZARDOUS_SURFACE_BLOCKS.has(shortFloor)) {
    return false;
  }
  if (!col.above1Exists || !col.above2Exists) {
    return false;
  }
  if (!col.above1IsAir || col.above1IsLiquid) {
    return false;
  }
  if (!col.above2IsAir || col.above2IsLiquid) {
    return false;
  }
  return true;
}

/**
 * Explicitly safe non-container utility blocks that non-sneaking players may
 * interact with inside protected zones. Sneak-clicking with a block in hand
 * attempts placement and is always cancelled.
 */
export const SAFE_UTILITY_BLOCKS = new Set([
  "crafting_table",
  "ender_chest",
  "enchanting_table",
  "anvil",
  "chipped_anvil",
  "damaged_anvil",
  "stonecutter_block",
  "loom",
  "cartography_table",
  "smithing_table",
  "grindstone",
]);

/**
 * Explicitly safe non-placing held items allowed during `playerInteractWithBlock`
 * when clicking non-griefable terrain blocks inside or adjacent to spawn.
 *
 * Strictly excludes ALL placeable blocks, crops (`carrot`, `potato`, `sweet_berries`,
 * `glow_berries`, `cake`, `kelp`, `cocoa_beans`), fluid/powder-snow/mob buckets,
 * spawn eggs, boats, minecarts, armor stands, end crystals, flint & steel, fire charges,
 * bone meal, dyes, wax/honeycomb, axes, shovels, hoes, shears, and brushes.
 */
export const SAFE_NON_PLACING_ITEMS = new Set([
  // Non-placing edible foods & drinkables
  "apple",
  "golden_apple",
  "enchanted_golden_apple",
  "bread",
  "beef",
  "cooked_beef",
  "porkchop",
  "cooked_porkchop",
  "chicken",
  "cooked_chicken",
  "mutton",
  "cooked_mutton",
  "rabbit",
  "cooked_rabbit",
  "cod",
  "cooked_cod",
  "salmon",
  "cooked_salmon",
  "tropical_fish",
  "pufferfish",
  "baked_potato",
  "poisonous_potato",
  "beetroot",
  "beetroot_soup",
  "mushroom_stew",
  "rabbit_stew",
  "suspicious_stew",
  "cookie",
  "melon_slice",
  "pumpkin_pie",
  "dried_kelp",
  "golden_carrot",
  "rotten_flesh",
  "spider_eye",
  "chorus_fruit",
  "honey_bottle",
  "ominous_bottle",
  "potion",
  "milk_bucket",
  // Non-placing utility / combat / navigation items
  "ender_pearl",
  "bow",
  "crossbow",
  "trident",
  "shield",
  "fishing_rod",
  "spyglass",
  "goat_horn",
  "compass",
  "recovery_compass",
  "clock",
  "empty_map",
  "filled_map",
  "map",
]);

/**
 * Blocks whose direct right-click/tap interaction is always blocked inside protected zones.
 */
const BLOCKED_INTERACT_EXACT_BLOCKS = new Set([
  "chest",
  "trapped_chest",
  "barrel",
  "hopper",
  "furnace",
  "lit_furnace",
  "blast_furnace",
  "lit_blast_furnace",
  "smoker",
  "lit_smoker",
  "dispenser",
  "dropper",
  "crafter",
  "brewing_stand",
  "chiseled_bookshelf",
  "decorated_pot",
  "jukebox",
  "lectern",
  "composter",
  "cauldron",
  "lava_cauldron",
  "campfire",
  "soul_campfire",
  "beehive",
  "bee_nest",
  "shulker_box",
  "undyed_shulker_box",
  "frame",
  "glow_frame",
  "bed",
  "respawn_anchor",
  "tnt",
  "bell",
  "lever",
  "repeater",
  "unpowered_repeater",
  "powered_repeater",
  "comparator",
  "unpowered_comparator",
  "powered_comparator",
  "daylight_detector",
  "daylight_detector_inverted",
  "noteblock",
  "note_block",
  "flower_pot",
  "cake",
  "candle",
  "dragon_egg",
  "beacon",
  "command_block",
  "repeating_command_block",
  "chain_command_block",
  "structure_block",
  "jigsaw",
  "sweet_berry_bush",
  "cave_vines",
  "cave_vines_body_with_berries",
  "cave_vines_head_with_berries",
  "trial_spawner",
  "vault",
  "lodestone",
  "target",
  "copper_chest",
  "exposed_copper_chest",
  "weathered_copper_chest",
  "oxidized_copper_chest",
  "waxed_copper_chest",
  "waxed_exposed_copper_chest",
  "waxed_weathered_copper_chest",
  "waxed_oxidized_copper_chest",
  "copper_golem_statue",
  "dried_ghast",
  "creaking_heart",
  "heavy_core",
  "calibrated_sculk_sensor",
  "sculk_shrieker",
]);

const BLOCKED_INTERACT_BLOCK_SUFFIXES = [
  "_shulker_box",
  "_sign",
  "_button",
  "_door",
  "_trapdoor",
  "_fence_gate",
  "_candle",
  "_candle_cake",
  "_shelf",
  "_copper_chest",
  "_copper_golem_statue",
];

/**
 * Fluid, fire, piston, and cross-border projectile/potion items blocked in the outer
 * buffer (and inside spawn). Explicitly excludes `milk_bucket` so players can drink milk.
 */
const OUTER_BUFFER_HAZARD_ITEMS = new Set([
  "bucket",
  "water_bucket",
  "lava_bucket",
  "powder_snow_bucket",
  "cod_bucket",
  "salmon_bucket",
  "tropical_fish_bucket",
  "pufferfish_bucket",
  "axolotl_bucket",
  "tadpole_bucket",
  "flint_and_steel",
  "fire_charge",
  "piston",
  "sticky_piston",
  "slime",
  "honey_block",
  "brittle_ice",
  "wind_charge",
  "splash_potion",
  "lingering_potion",
]);

/**
 * Items blocked in `world.beforeEvents.itemUse` inside enabled protected zones.
 * `ender_pearl`, food, drinkable `potion`, `milk_bucket`, and `honey_bottle` are allowed.
 */
const PROTECTED_ZONE_BLOCKED_ITEM_USE = new Set([
  ...OUTER_BUFFER_HAZARD_ITEMS,
  "minecart",
  "chest_minecart",
  "hopper_minecart",
  "tnt_minecart",
  "command_block_minecart",
  "bow",
  "crossbow",
  "trident",
  "snowball",
  "egg",
  "blue_egg",
  "brown_egg",
  "fishing_rod",
  "end_crystal",
  "firework_rocket",
  "experience_bottle",
]);

function isBoatOrRaftItem(shortItem) {
  return (
    shortItem === "boat" ||
    shortItem.endsWith("_boat") ||
    shortItem.endsWith("_chest_boat") ||
    shortItem.endsWith("_raft") ||
    shortItem.endsWith("_chest_raft")
  );
}

function isMinecartItem(shortItem) {
  return shortItem === "minecart" || shortItem.endsWith("_minecart");
}

function isSpawnEggItem(shortItem) {
  return shortItem.endsWith("_spawn_egg") || shortItem === "spawn_egg";
}

function isFluidOrMobBucket(shortItem) {
  return shortItem !== "milk_bucket" && (shortItem === "bucket" || shortItem.endsWith("_bucket"));
}

function isSpearItem(shortItem) {
  return shortItem === "spear" || shortItem.endsWith("_spear");
}

/**
 * Returns true if `blockTypeId` is an explicitly safe non-container utility block.
 *
 * @param {unknown} blockTypeId
 * @returns {boolean}
 */
export function isSafeUtilityBlock(blockTypeId) {
  const shortBlock = normalizeMinecraftId(blockTypeId);
  return shortBlock.length > 0 && SAFE_UTILITY_BLOCKS.has(shortBlock);
}

/**
 * Returns true if `itemTypeId` is in the explicit safe non-placing item allowlist.
 *
 * @param {unknown} itemTypeId
 * @returns {boolean}
 */
export function isSafeNonPlacingItem(itemTypeId) {
  const shortItem = normalizeMinecraftId(itemTypeId);
  return shortItem.length > 0 && SAFE_NON_PLACING_ITEMS.has(shortItem);
}

/**
 * Returns true if using/placing `itemTypeId` is blocked inside the outer buffer ring.
 * Blocks water/lava/powder-snow/mob buckets, flint & steel, fire charges, and pistons.
 *
 * @param {unknown} itemTypeId
 * @returns {boolean}
 */
export function isOuterBufferBlockedItem(itemTypeId) {
  const shortItem = normalizeMinecraftId(itemTypeId);
  if (!shortItem) {
    return false;
  }
  return OUTER_BUFFER_HAZARD_ITEMS.has(shortItem) || isFluidOrMobBucket(shortItem);
}

/**
 * Returns true if `world.beforeEvents.itemUse` should be cancelled inside an
 * enabled protected zone. Explicitly allows `minecraft:ender_pearl`, food, and
 * drinkable potions / milk.
 *
 * @param {unknown} itemTypeId
 * @returns {boolean}
 */
export function isProtectedZoneBlockedItemUse(itemTypeId) {
  const shortItem = normalizeMinecraftId(itemTypeId);
  if (!shortItem || shortItem === "ender_pearl" || shortItem === "milk_bucket") {
    return false;
  }
  if (
    PROTECTED_ZONE_BLOCKED_ITEM_USE.has(shortItem) ||
    isFluidOrMobBucket(shortItem) ||
    isSpawnEggItem(shortItem) ||
    isBoatOrRaftItem(shortItem) ||
    isMinecartItem(shortItem) ||
    isSpearItem(shortItem)
  ) {
    return true;
  }
  return false;
}

/**
 * Returns true if a block itself is griefable/mutable on direct interaction inside spawn.
 *
 * @param {unknown} blockTypeId
 * @returns {boolean}
 */
export function isGriefableBlock(blockTypeId) {
  const shortBlock = normalizeMinecraftId(blockTypeId);
  if (!shortBlock || SAFE_UTILITY_BLOCKS.has(shortBlock)) {
    return false;
  }
  if (BLOCKED_INTERACT_EXACT_BLOCKS.has(shortBlock)) {
    return true;
  }
  for (const suffix of BLOCKED_INTERACT_BLOCK_SUFFIXES) {
    if (shortBlock.endsWith(suffix)) {
      return true;
    }
  }
  if (shortBlock.includes("shulker_box") || shortBlock.includes("sign")) {
    return true;
  }
  return false;
}

/**
 * Default-deny defense-in-depth policy for `world.beforeEvents.playerInteractWithBlock`,
 * evaluating BOTH the clicked block cell (`blockInside`) and the adjacent placement
 * cell (`adjacentInside` via `offsetLocationByBlockFace`) plus outer-buffer hazards.
 *
 * When either cell is inside an enabled protected zone, interaction is cancelled by
 * default unless:
 *   1. The clicked block is NOT a griefable block inside spawn AND the held item is
 *      in `SAFE_NON_PLACING_ITEMS`, OR
 *   2. The clicked block is in `SAFE_UTILITY_BLOCKS` AND `!isSneaking` (sneak-clicking
 *      with a block in hand attempts placement and is cancelled), OR
 *   3. The held item is empty (`shortItem.length === 0`) and the clicked block is NOT
 *      a griefable block inside spawn (empty-hand terrain taps cannot place or mutate
 *      non-griefable blocks).
 *
 * @param {{
 *   blockTypeId: unknown,
 *   itemTypeId: unknown,
 *   isSneaking?: boolean,
 *   blockInside: boolean,
 *   adjacentInside: boolean,
 *   blockInOuterBuffer?: boolean,
 *   adjacentInOuterBuffer?: boolean
 * }} params
 * @returns {{ cancel: boolean, reason: "zone" | "outer_buffer" | null }}
 */
export function shouldCancelBlockInteraction({
  blockTypeId,
  itemTypeId,
  isSneaking = false,
  blockInside,
  adjacentInside,
  blockInOuterBuffer = false,
  adjacentInOuterBuffer = false,
}) {
  if (blockInside || adjacentInside) {
    // Griefable/interactive blocks inside spawn are always protected even if holding food or empty-handed
    if (blockInside && isGriefableBlock(blockTypeId)) {
      return { cancel: true, reason: "zone" };
    }

    // Explicitly safe non-container utility blocks when not sneaking
    if (isSafeUtilityBlock(blockTypeId) && !isSneaking) {
      return { cancel: false, reason: null };
    }

    // Empty-hand clicks on non-griefable blocks (inside spawn or cross-border) cannot place or grief
    const shortItem = normalizeMinecraftId(itemTypeId);
    if (shortItem.length === 0) {
      return { cancel: false, reason: null };
    }

    // Explicitly safe non-placing held items (food, potions, milk, pearl, bow, shield, maps, etc.)
    if (isSafeNonPlacingItem(itemTypeId)) {
      return { cancel: false, reason: null };
    }

    // Default-deny: cancels ALL placeable blocks, buckets, spawn eggs, boats, minecarts,
    // armor stands, end crystals, flint & steel, fire charges, bone meal, dyes, wax, tools, etc.
    return { cancel: true, reason: "zone" };
  }

  if ((blockInOuterBuffer || adjacentInOuterBuffer) && isOuterBufferBlockedItem(itemTypeId)) {
    return { cancel: true, reason: "outer_buffer" };
  }

  return { cancel: false, reason: null };
}

/**
 * Convenience predicate for in-zone block interaction checks.
 *
 * @param {unknown} blockTypeId
 * @param {unknown} itemTypeId
 * @param {boolean} [isSneaking=false]
 * @returns {boolean}
 */
export function isBlockedBlockInteraction(blockTypeId, itemTypeId, isSneaking = false) {
  return shouldCancelBlockInteraction({
    blockTypeId,
    itemTypeId,
    isSneaking,
    blockInside: true,
    adjacentInside: true,
    blockInOuterBuffer: false,
    adjacentInOuterBuffer: false,
  }).cancel;
}

const PROTECTED_NON_PLAYER_ENTITIES = new Set([
  "villager",
  "villager_v2",
  "wandering_trader",
  "armor_stand",
  "painting",
  "item_frame",
  "glow_item_frame",
  "iron_golem",
  "snow_golem",
  "allay",
  "sniffer",
  "armadillo",
  "happy_ghast",
  "camel",
  "horse",
  "donkey",
  "mule",
  "llama",
  "trader_llama",
  "wolf",
  "cat",
  "parrot",
  "ocelot",
  "fox",
  "axolotl",
  "cow",
  "mooshroom",
  "pig",
  "sheep",
  "chicken",
  "rabbit",
  "turtle",
  "bee",
  "goat",
  "frog",
  "tadpole",
  "squid",
  "glow_squid",
  "dolphin",
  "panda",
  "polar_bear",
  "strider",
  "bat",
  "cod",
  "salmon",
  "pufferfish",
  "tropical_fish",
  "skeleton_horse",
  "zombie_horse",
  "nautilus",
  "zombie_nautilus",
  "camel_husk",
  "copper_golem",
  "leash_knot",
  "ender_crystal",
  "end_crystal",
  "minecart",
  "chest_minecart",
  "hopper_minecart",
  "tnt_minecart",
  "command_block_minecart",
  "boat",
  "chest_boat",
]);

const ENTITY_MUTATION_ITEMS = new Set([
  "lead",
  "shears",
  "brush",
  "name_tag",
  "saddle",
  "bucket",
  "water_bucket",
  "wheat",
  "carrot",
  "potato",
  "beetroot",
  "wheat_seeds",
  "melon_seeds",
  "pumpkin_seeds",
  "beetroot_seeds",
  "torchflower_seeds",
  "pitcher_pod",
  "golden_apple",
  "enchanted_golden_apple",
  "golden_carrot",
  "hay_block",
  "sugar",
  "apple",
  "bone",
  "cod",
  "salmon",
  "tropical_fish",
  "sweet_berries",
  "glow_berries",
  "bamboo",
  "seagrass",
  "slime_ball",
  "crimson_fungus",
  "warped_fungus",
  "dandelion",
  "poppy",
  "cactus",
  "spider_eye",
  "rotten_flesh",
  "beef",
  "porkchop",
  "chicken",
  "mutton",
  "rabbit",
]);

/**
 * Returns true if interacting with a target entity inside a protected zone should
 * be cancelled for a non-exempt player.
 *
 * @param {{ targetTypeId: unknown, itemTypeId?: unknown, isTamed?: boolean, isPassiveFamily?: boolean }} params
 * @returns {boolean}
 */
export function isBlockedEntityInteraction({
  targetTypeId,
  itemTypeId = "",
  isTamed = false,
  isPassiveFamily = false,
}) {
  if (isTamed || isPassiveFamily) {
    return true;
  }
  const shortTarget = normalizeMinecraftId(targetTypeId);
  if (
    PROTECTED_NON_PLAYER_ENTITIES.has(shortTarget) ||
    isMinecartItem(shortTarget) ||
    isBoatOrRaftItem(shortTarget)
  ) {
    return true;
  }
  const shortItem = normalizeMinecraftId(itemTypeId);
  if (
    shortItem &&
    (ENTITY_MUTATION_ITEMS.has(shortItem) ||
      shortItem.endsWith("_dye") ||
      shortItem.endsWith("_harness"))
  ) {
    return true;
  }
  return false;
}

/**
 * Returns true if a non-player entity is protected from non-exempt damage inside spawn.
 *
 * @param {{ targetTypeId: unknown, isTamed?: boolean, isPassiveFamily?: boolean, isMonster?: boolean }} params
 * @returns {boolean}
 */
export function isProtectedEntityFromDamage({
  targetTypeId,
  isTamed = false,
  isPassiveFamily = false,
  isMonster = false,
}) {
  if (isTamed) {
    return true;
  }
  if (isMonster) {
    return false;
  }
  if (isPassiveFamily) {
    return true;
  }
  const shortTarget = normalizeMinecraftId(targetTypeId);
  return (
    PROTECTED_NON_PLAYER_ENTITIES.has(shortTarget) ||
    isMinecartItem(shortTarget) ||
    isBoatOrRaftItem(shortTarget)
  );
}

/**
 * Evaluates whether a player is exempt from spawn restrictions (Operator, Creative, or Spectator).
 * Supports `@minecraft/server` enum values and plain string/number values case-insensitively.
 *
 * @param {unknown} permissionLevel
 * @param {unknown} gameMode
 * @param {{ operatorLevel?: unknown, creativeMode?: unknown, spectatorMode?: unknown }} [enums]
 * @returns {boolean}
 */
export function isExemptPlayerState(permissionLevel, gameMode, enums = {}) {
  const opLevel = enums.operatorLevel ?? 2;
  if (
    (opLevel !== undefined && permissionLevel === opLevel) ||
    (typeof permissionLevel === "number" && permissionLevel >= 2) ||
    (typeof permissionLevel === "string" && permissionLevel.trim().toLowerCase() === "operator")
  ) {
    return true;
  }
  const creative = enums.creativeMode;
  const spectator = enums.spectatorMode;
  if (
    (creative !== undefined && gameMode === creative) ||
    (spectator !== undefined && gameMode === spectator)
  ) {
    return true;
  }
  const normalizedMode = normalizeGameMode(gameMode);
  if (normalizedMode === "creative" || normalizedMode === "spectator") {
    return true;
  }
  return false;
}

/**
 * Decides the Adventure Mode enforcement action for a player.
 *
 * @param {{
 *   isExempt: boolean,
 *   isPendingTransfer: boolean,
 *   isInsideZone: boolean,
 *   isSurvival: boolean,
 *   isAdventure: boolean,
 *   managedAdventure: boolean
 * }} state
 * @returns {{ action: "none" | "enter_adventure" | "restore_survival" | "clear_flag" }}
 */
export function decideAdventureTransition(state) {
  if (state.isPendingTransfer) {
    return { action: "none" };
  }

  if (state.isExempt) {
    if (state.managedAdventure) {
      return { action: state.isAdventure ? "restore_survival" : "clear_flag" };
    }
    return { action: "none" };
  }

  if (state.isInsideZone) {
    if (state.isSurvival) {
      return { action: "enter_adventure" };
    }
    return { action: "none" };
  }

  // Outside protected zone or in a disabled dimension
  if (state.managedAdventure) {
    return { action: state.isAdventure ? "restore_survival" : "clear_flag" };
  }

  return { action: "none" };
}

/**
 * Pure non-destructive rolling buff check.
 * Returns false if the player already holds a strictly higher amplifier or
 * remaining duration > `maxDurationTicks` (default 600 ticks = 30s).
 *
 * @param {{ amplifier?: number, duration?: number } | null | undefined} existingEffect
 * @param {number} desiredAmplifier
 * @param {number} [maxDurationTicks=600]
 * @returns {boolean}
 */
export function shouldApplyRollingBuff(existingEffect, desiredAmplifier, maxDurationTicks = 600) {
  if (!existingEffect) {
    return true;
  }
  if (typeof existingEffect.amplifier === "number" && existingEffect.amplifier > desiredAmplifier) {
    return false;
  }
  if (typeof existingEffect.duration === "number" && existingEffect.duration > maxDurationTicks) {
    return false;
  }
  return true;
}

/**
 * Pure entry-buff throttle check with milk-cleared bypass.
 * Returns true if the player is missing any spawn buff (first entry or drank milk
 * and re-entered) OR the border-bounce cooldown (`cooldownTicks`, default 400) has elapsed.
 *
 * @param {{
 *   currentTick: number,
 *   lastEntryBuffTick?: number | null,
 *   cooldownTicks?: number,
 *   hasAllSpawnBuffs?: boolean
 * }} params
 * @returns {boolean}
 */
export function shouldGrantEntryBuffs({
  currentTick,
  lastEntryBuffTick = null,
  cooldownTicks = 400,
  hasAllSpawnBuffs = false,
}) {
  if (!hasAllSpawnBuffs) {
    return true;
  }
  if (typeof lastEntryBuffTick !== "number" || !Number.isFinite(lastEntryBuffTick)) {
    return true;
  }
  return currentTick >= lastEntryBuffTick + cooldownTicks;
}

/**
 * Pure global-loop buff refresh check.
 * Skips if `existingAmplifier > desiredAmplifier` OR `existingDuration > refreshThresholdTicks`
 * (default 420 ticks / 21s). Returns true if missing or `existingDuration <= refreshThresholdTicks`,
 * preventing 5s dropouts on a shared 400-tick global loop while skipping players who entered < 9s ago.
 *
 * @param {{
 *   existingAmplifier?: number | null,
 *   existingDuration?: number | null,
 *   desiredAmplifier: number,
 *   refreshThresholdTicks?: number
 * }} params
 * @returns {boolean}
 */
export function shouldRefreshSpawnBuff({
  existingAmplifier = null,
  existingDuration = null,
  desiredAmplifier,
  refreshThresholdTicks = 420,
}) {
  if (
    typeof existingAmplifier !== "number" ||
    !Number.isFinite(existingAmplifier) ||
    typeof existingDuration !== "number" ||
    !Number.isFinite(existingDuration) ||
    existingDuration <= 0
  ) {
    return true;
  }
  if (existingAmplifier > desiredAmplifier) {
    return false;
  }
  if (existingDuration > refreshThresholdTicks) {
    return false;
  }
  return true;
}

/**
 * Pure explosion decision helper ensuring clean composition with `no-grief-creeper`.
 *
 * @param {{ sourceInZone: boolean, hasSource: boolean, impactedCount: number, filteredCount: number }} params
 * @returns {"cancel" | "filter" | "allow"}
 */
export function decideExplosionAction({ sourceInZone, hasSource, impactedCount, filteredCount }) {
  if (sourceInZone || (!hasSource && impactedCount > 0 && filteredCount === 0)) {
    return "cancel";
  }
  if (filteredCount !== impactedCount) {
    return "filter";
  }
  return "allow";
}

/**
 * Formats Phase 1 (Enter) hotbar Actionbar text for a dimension.
 *
 * @param {string} dimensionId
 * @returns {string}
 */
export function formatEnterActionbar(dimensionId) {
  if (dimensionId === NETHER_ID) {
    return ACTIONBAR_ENTER_NETHER;
  }
  return ACTIONBAR_ENTER_OVERWORLD;
}

/**
 * Formats Phase 2 (Inside Spawn) hotbar Actionbar border-distance text.
 *
 * @param {number} distanceToExit
 * @returns {string}
 */
export function formatDistanceActionbar(distanceToExit) {
  const dist = Math.max(0, Math.ceil(distanceToExit));
  return `\u00a77Border: \u00a7e${dist}m`;
}

/**
 * Pure 3-phase hotbar (`setActionBar`) state machine:
 * - Phase 1 (Enter, first `enterHoldTicks` = 50 ticks): `Spawn Protected` (Nether: `Nether Spawn Protected`).
 * - Phase 2 (Inside after 50 ticks): `Border: <dist>m` (on distance change or 20-tick keepalive).
 * - Phase 3 (Exit, one-shot): `Wilderness | Building Enabled`.
 * Suppressed completely during pending `/sp:rtp` or `/sp:spawn` transfers.
 *
 * @param {{
 *   hudEnabled: boolean,
 *   isPendingTransfer: boolean,
 *   dimensionId: string,
 *   inZone: boolean,
 *   justEntered: boolean,
 *   justExited: boolean,
 *   distanceToExit: number,
 *   nowTick: number,
 *   prevState?: {
 *     phase: "none" | "enter" | "distance" | "exit",
 *     enterUntilTick: number,
 *     lastDistance: number | null,
 *     lastSentTick: number | null
 *   } | null,
 *   enterHoldTicks?: number,
 *   keepaliveTicks?: number
 * }} params
 * @returns {{
 *   send: boolean,
 *   text: string | null,
 *   nextState: {
 *     phase: "none" | "enter" | "distance" | "exit",
 *     enterUntilTick: number,
 *     lastDistance: number | null,
 *     lastSentTick: number | null
 *   }
 * }}
 */
export function evaluateActionbarHud({
  hudEnabled,
  isPendingTransfer,
  dimensionId,
  inZone,
  justEntered,
  justExited,
  distanceToExit,
  nowTick,
  prevState = null,
  enterHoldTicks = 50,
  keepaliveTicks = 20,
}) {
  const base = prevState ?? {
    phase: "none",
    enterUntilTick: 0,
    lastDistance: null,
    lastSentTick: null,
  };

  if (!hudEnabled || isPendingTransfer) {
    return { send: false, text: null, nextState: { ...base } };
  }

  // Phase 3: One-shot exit indicator
  if (justExited && !inZone) {
    return {
      send: true,
      text: ACTIONBAR_EXIT,
      nextState: {
        phase: "exit",
        enterUntilTick: 0,
        lastDistance: null,
        lastSentTick: nowTick,
      },
    };
  }

  if (!inZone) {
    return {
      send: false,
      text: null,
      nextState: {
        phase: base.phase === "exit" ? "exit" : "none",
        enterUntilTick: 0,
        lastDistance: null,
        lastSentTick: base.lastSentTick,
      },
    };
  }

  // Inside an enabled protected zone
  const enterUntilTick = justEntered ? nowTick + enterHoldTicks : base.enterUntilTick;

  // Phase 1: First `enterHoldTicks` (50 ticks / 2.5s) on enter
  if (justEntered || nowTick < enterUntilTick) {
    const keepaliveDue =
      base.lastSentTick === null || nowTick - base.lastSentTick >= keepaliveTicks;
    const send = justEntered || base.phase !== "enter" || keepaliveDue;
    return {
      send,
      text: send ? formatEnterActionbar(dimensionId) : null,
      nextState: {
        phase: "enter",
        enterUntilTick,
        lastDistance: null,
        lastSentTick: send ? nowTick : base.lastSentTick,
      },
    };
  }

  // Phase 2: Border distance display after enter hold window expires
  const dist = Math.max(0, Math.ceil(distanceToExit));
  const keepaliveDue =
    base.lastSentTick === null || nowTick - base.lastSentTick >= keepaliveTicks;
  const send = base.phase !== "distance" || base.lastDistance !== dist || keepaliveDue;
  return {
    send,
    text: send ? formatDistanceActionbar(dist) : null,
    nextState: {
      phase: "distance",
      enterUntilTick,
      lastDistance: dist,
      lastSentTick: send ? nowTick : base.lastSentTick,
    },
  };
}

/**
 * Formats Part 1 of the staggered join onboarding guide (`+80` ticks / 4.0s on `initialSpawn`).
 *
 * @param {number} overworldRadius
 * @returns {string}
 */
export function formatJoinGuidePart1(overworldRadius) {
  const radius = Math.max(0, Math.floor(Number(overworldRadius) || 0));
  return (
    `${PREFIX_WELCOME} \u00a7fWelcome! Spawn is safe within \u00a7e${radius}\u00a7f blocks.\n` +
    "\u00a77PvP, griefing, and hostile mobs are disabled inside spawn."
  );
}

/**
 * Formats Part 2 of the staggered join onboarding guide (`+120` ticks / 6.0s on `initialSpawn`).
 *
 * @returns {string}
 */
export function formatJoinGuidePart2() {
  return (
    "\u00a7a/sp:gui \u00a78- \u00a77Open Spawn Protection menu  \u00a78|  \u00a7a/sp:rtp \u00a78- \u00a77Teleport to wilderness\n" +
    "\u00a7a/sp:spawn \u00a78- \u00a77Return to spawn  \u00a78|  \u00a7a/sp:unstuck \u00a78- \u00a77Escape trapped blocks"
  );
}

/**
 * Per-session join welcome tracker that eliminates the outside-zone join alert bug.
 * Ensures the staggered onboarding guide is sent ONLY when a player spawns inside an
 * enabled protected zone and at most once per login session (cleared on `playerLeave`).
 */
export class SessionWelcomeTracker {
  constructor() {
    /** @type {Set<string>} */
    this._welcomedPlayerIds = new Set();
  }

  /**
   * Returns true if `playerId` is inside a protected zone and has not yet been welcomed
   * during the current session.
   *
   * @param {unknown} playerId
   * @param {boolean} inProtectedZone
   * @returns {boolean}
   */
  shouldSendWelcome(playerId, inProtectedZone) {
    if (typeof playerId !== "string" || playerId.length === 0 || !inProtectedZone) {
      return false;
    }
    return !this._welcomedPlayerIds.has(playerId);
  }

  /**
   * Atomically checks `shouldSendWelcome(playerId, inProtectedZone)` and marks `playerId`
   * welcomed when returning true. Returns false without mutating state when outside spawn.
   *
   * @param {unknown} playerId
   * @param {boolean} inProtectedZone
   * @returns {boolean}
   */
  tryConsumeWelcome(playerId, inProtectedZone) {
    if (!this.shouldSendWelcome(playerId, inProtectedZone)) {
      return false;
    }
    this._welcomedPlayerIds.add(playerId);
    return true;
  }

  /**
   * Marks `playerId` as welcomed for the current session.
   *
   * @param {unknown} playerId
   */
  markWelcomed(playerId) {
    if (typeof playerId === "string" && playerId.length > 0) {
      this._welcomedPlayerIds.add(playerId);
    }
  }

  /**
   * Returns true if `playerId` has already been welcomed this session.
   *
   * @param {unknown} playerId
   * @returns {boolean}
   */
  hasWelcomed(playerId) {
    return typeof playerId === "string" && this._welcomedPlayerIds.has(playerId);
  }

  /**
   * Clears per-player session state on `playerLeave`.
   *
   * @param {unknown} playerId
   */
  deletePlayer(playerId) {
    if (typeof playerId === "string") {
      this._welcomedPlayerIds.delete(playerId);
    }
  }

  /**
   * Clears all tracked session entries.
   */
  clear() {
    this._welcomedPlayerIds.clear();
  }

  /**
   * Number of currently tracked welcomed players.
   *
   * @returns {number}
   */
  get size() {
    return this._welcomedPlayerIds.size;
  }
}

export const SPAWN_RADIUS_MIN = 16;
export const SPAWN_RADIUS_MAX = 10000;
export const SPAWN_MAX_CENTER_COORD = 30000000;
export const MAX_ALLOWED_BUILDERS = 64;

export const SP_DIMENSION_ENUM = Object.freeze([
  "overworld",
  "nether",
  "the_end",
]);

export const SP_HELP_TOPICS = Object.freeze([
  "gui",
  "rtp",
  "spawn",
  "unstuck",
  "status",
  "toggle",
  "set",
  "center",
  "allow",
]);

export const SP_TOGGLE_TARGETS = Object.freeze([
  "overworld",
  "nether",
  "the_end",
  "buffs",
  "pvp",
  "hostiles",
  "border",
  "adventure_mode",
]);

/**
 * Returns true if `gameMode` is eligible to receive Spawn Protection rolling buffs
 * (`Survival` or `Adventure`). Strictly decoupled from Operator / builder exemption
 * so Survival Operators and allowed builders receive buffs while Creative & Spectator skip them.
 *
 * @param {unknown} gameMode
 * @param {{ survivalMode?: unknown, adventureMode?: unknown }} [enums]
 * @returns {boolean}
 */
export function isBuffEligibleGameMode(gameMode, enums = {}) {
  if (
    (enums.survivalMode !== undefined && gameMode === enums.survivalMode) ||
    (enums.adventureMode !== undefined && gameMode === enums.adventureMode)
  ) {
    return true;
  }
  const normalized = normalizeGameMode(gameMode);
  return normalized === "survival" || normalized === "adventure";
}

/**
 * Normalizes a player name for the `ishisp:allowed_builders` allowlist.
 *
 * @param {unknown} rawName
 * @returns {string | null}
 */
export function normalizeBuilderName(rawName) {
  if (typeof rawName !== "string") {
    return null;
  }
  const cleaned = rawName.trim().replace(/^@/, "").toLowerCase();
  if (cleaned.length === 0 || cleaned.length > 64) {
    return null;
  }
  return cleaned;
}

/**
 * Evaluates strict edit/build exemption inside protected spawn zones:
 * ONLY Operators OR explicitly allowed players (`ishisp:allowed_builders`) are exempt.
 * Non-Operator, non-allowed players are strictly blocked.
 *
 * @param {unknown} permissionLevel
 * @param {unknown} playerName
 * @param {Set<string> | readonly string[] | null | undefined} allowedBuilders
 * @param {{ operatorLevel?: unknown }} [enums]
 * @returns {boolean}
 */
export function isEditExemptPlayerState(permissionLevel, playerName, allowedBuilders = null, enums = {}) {
  const opLevel = enums.operatorLevel ?? 2;
  if (
    (opLevel !== undefined && permissionLevel === opLevel) ||
    (typeof permissionLevel === "number" && permissionLevel >= 2) ||
    (typeof permissionLevel === "string" && permissionLevel.trim().toLowerCase() === "operator")
  ) {
    return true;
  }
  const normalizedName = normalizeBuilderName(playerName);
  if (!normalizedName || !allowedBuilders) {
    return false;
  }
  if (allowedBuilders instanceof Set) {
    return allowedBuilders.has(normalizedName);
  }
  if (Array.isArray(allowedBuilders)) {
    return allowedBuilders.includes(normalizedName);
  }
  return false;
}

/**
 * Normalizes a user-supplied dimension argument to a canonical Bedrock dimension ID.
 *
 * @param {unknown} raw
 * @returns {string | null}
 */
export function normalizeSpawnDimensionArg(raw) {
  if (typeof raw !== "string") {
    return null;
  }
  const key = raw.trim().toLowerCase();
  if (key === "overworld" || key === "ow" || key === OVERWORLD_ID) {
    return OVERWORLD_ID;
  }
  if (key === "nether" || key === NETHER_ID) {
    return NETHER_ID;
  }
  if (key === "the_end" || key === "end" || key === THE_END_ID) {
    return THE_END_ID;
  }
  return null;
}

/**
 * Formats a canonical dimension ID for chat status output.
 *
 * @param {string} dimensionId
 * @returns {string}
 */
export function formatSpawnDimensionName(dimensionId) {
  if (dimensionId === OVERWORLD_ID) return "Overworld";
  if (dimensionId === NETHER_ID) return "Nether";
  if (dimensionId === THE_END_ID) return "The End";
  return dimensionId;
}

/**
 * Normalizes a `/sp:toggle <target> <enabled>` target argument.
 *
 * @param {unknown} raw
 * @returns {string | null}
 */
export function normalizeSpawnToggleTarget(raw) {
  if (typeof raw !== "string") {
    return null;
  }
  const key = raw.trim().toLowerCase();
  if (key === "overworld" || key === "ow" || key === OVERWORLD_ID) return "overworld";
  if (key === "nether" || key === NETHER_ID) return "nether";
  if (key === "the_end" || key === "end" || key === THE_END_ID) return "the_end";
  if (key === "buffs" || key === "buff") return "buffs";
  if (key === "pvp") return "pvp";
  if (key === "hostiles" || key === "hostile" || key === "hostile_mobs") return "hostiles";
  if (key === "border" || key === "visual_border") return "border";
  if (key === "adventure_mode" || key === "adventure" || key === "adventuremode") return "adventure_mode";
  return null;
}

/**
 * Clamps a spawn protection radius to `[SPAWN_RADIUS_MIN, SPAWN_RADIUS_MAX]` (`16..10000`).
 *
 * @param {unknown} raw
 * @returns {number | null}
 */
export function validateSpawnRadius(raw) {
  const n = Number(raw);
  if (!Number.isFinite(n) || n < SPAWN_RADIUS_MIN || n > SPAWN_RADIUS_MAX) {
    return null;
  }
  return Math.round(n);
}

/**
 * Serializes live Spawn Protection config overrides to JSON for `ishisp:config_v1`.
 *
 * @param {any} config
 * @returns {string}
 */
export function serializeSpawnConfigOverrides(config) {
  const dims = {};
  for (const dimId of [OVERWORLD_ID, NETHER_ID, THE_END_ID]) {
    const d = config?.dimensions?.[dimId];
    if (!d) continue;
    dims[dimId] = {
      enabled: Boolean(d.enabled),
      radius: Math.min(SPAWN_RADIUS_MAX, Math.max(SPAWN_RADIUS_MIN, Math.round(Number(d.radius) || 64))),
      centerOverride:
        d.centerOverride && Number.isFinite(d.centerOverride.x) && Number.isFinite(d.centerOverride.z)
          ? {
              x: Math.min(SPAWN_MAX_CENTER_COORD, Math.max(-SPAWN_MAX_CENTER_COORD, Math.trunc(d.centerOverride.x))),
              z: Math.min(SPAWN_MAX_CENTER_COORD, Math.max(-SPAWN_MAX_CENTER_COORD, Math.trunc(d.centerOverride.z))),
            }
          : null,
    };
  }
  return JSON.stringify({
    dimensions: dims,
    buffs: { enabled: config?.buffs?.enabled !== false },
    pvp: { enabled: config?.pvp?.enabled !== false },
    hostileMobs: { enabled: config?.hostileMobs?.enabled !== false },
    visualBorder: { enabled: config?.visualBorder?.enabled !== false },
    adventureMode: { enabled: config?.adventureMode?.enabled !== false },
  });
}

/**
 * Safely merges persisted `ishisp:config_v1` JSON into a mutable `config` object.
 * Invalid or corrupt fields are ignored without throwing.
 *
 * @param {unknown} raw
 * @param {any} targetConfig
 * @returns {any}
 */
export function applySpawnConfigOverrides(raw, targetConfig) {
  if (typeof raw !== "string" || raw.length === 0) {
    return targetConfig;
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return targetConfig;
  }
  if (!parsed || typeof parsed !== "object") {
    return targetConfig;
  }

  if (parsed.dimensions && typeof parsed.dimensions === "object") {
    for (const dimId of [OVERWORLD_ID, NETHER_ID, THE_END_ID]) {
      const saved = parsed.dimensions[dimId];
      const dst = targetConfig?.dimensions?.[dimId];
      if (!saved || typeof saved !== "object" || !dst) {
        continue;
      }
      if (typeof saved.enabled === "boolean") {
        dst.enabled = saved.enabled;
      }
      const validRadius = validateSpawnRadius(saved.radius);
      if (validRadius !== null) {
        dst.radius = validRadius;
      }
      if (saved.centerOverride === null) {
        dst.centerOverride = null;
      } else if (
        saved.centerOverride &&
        typeof saved.centerOverride === "object" &&
        Number.isFinite(saved.centerOverride.x) &&
        Number.isFinite(saved.centerOverride.z)
      ) {
        dst.centerOverride = {
          x: Math.min(SPAWN_MAX_CENTER_COORD, Math.max(-SPAWN_MAX_CENTER_COORD, Math.trunc(saved.centerOverride.x))),
          z: Math.min(SPAWN_MAX_CENTER_COORD, Math.max(-SPAWN_MAX_CENTER_COORD, Math.trunc(saved.centerOverride.z))),
        };
      }
    }
  }

  if (typeof parsed.buffs?.enabled === "boolean" && targetConfig.buffs) {
    targetConfig.buffs.enabled = parsed.buffs.enabled;
  }
  if (typeof parsed.pvp?.enabled === "boolean" && targetConfig.pvp) {
    targetConfig.pvp.enabled = parsed.pvp.enabled;
  }
  if (typeof parsed.hostileMobs?.enabled === "boolean" && targetConfig.hostileMobs) {
    targetConfig.hostileMobs.enabled = parsed.hostileMobs.enabled;
  }
  if (typeof parsed.visualBorder?.enabled === "boolean" && targetConfig.visualBorder) {
    targetConfig.visualBorder.enabled = parsed.visualBorder.enabled;
  }
  if (typeof parsed.adventureMode?.enabled === "boolean" && targetConfig.adventureMode) {
    targetConfig.adventureMode.enabled = parsed.adventureMode.enabled;
  }

  return targetConfig;
}

/**
 * Serializes the `ishisp:allowed_builders` Set into a bounded JSON string (`<= 64` names).
 *
 * @param {Set<string> | readonly string[]} builders
 * @returns {string}
 */
export function serializeAllowedBuilders(builders) {
  const unique = [];
  const seen = new Set();
  for (const raw of builders ?? []) {
    const name = normalizeBuilderName(raw);
    if (!name || seen.has(name)) {
      continue;
    }
    seen.add(name);
    unique.push(name);
    if (unique.length >= MAX_ALLOWED_BUILDERS) {
      break;
    }
  }
  unique.sort();
  return JSON.stringify(unique);
}

/**
 * Deserializes `ishisp:allowed_builders` JSON into a bounded `Set<string>` (`<= 64` names).
 *
 * @param {unknown} raw
 * @returns {Set<string>}
 */
export function deserializeAllowedBuilders(raw) {
  const out = new Set();
  if (typeof raw !== "string" || raw.length === 0) {
    return out;
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return out;
  }
  if (!Array.isArray(parsed)) {
    return out;
  }
  for (let i = 0; i < parsed.length && out.size < MAX_ALLOWED_BUILDERS; i++) {
    const name = normalizeBuilderName(parsed[i]);
    if (name) {
      out.add(name);
    }
  }
  return out;
}
