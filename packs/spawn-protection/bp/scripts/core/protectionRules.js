/**
 * Pure protection policies, item/block/entity/effect classifiers, Adventure mode
 * state-machine transitions, rolling buff rules, explosion filtering, and UI messages.
 * Zero `@minecraft/server` imports so every rule is 100% unit-testable in Node.js.
 */

import { NETHER_ID, OVERWORLD_ID } from "./zoneMath.js";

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
 * Hazardous surface blocks never allowed as a safe landing column top block.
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
 * Blocks whose direct right-click/tap interaction is blocked inside protected zones.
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
  "anvil",
  "chipped_anvil",
  "damaged_anvil",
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
];

/**
 * Fluid, fire, and piston items blocked in the outer buffer (and inside spawn).
 * Explicitly excludes `milk_bucket` so players can drink milk.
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
]);

/**
 * Additional hazardous/entity-spawning items blocked in `playerInteractWithBlock` inside spawn.
 * Harmless food and drinkable potions are intentionally omitted.
 */
const PROTECTED_BLOCK_HAZARD_ITEMS = new Set([
  ...OUTER_BUFFER_HAZARD_ITEMS,
  "end_crystal",
  "minecart",
  "chest_minecart",
  "hopper_minecart",
  "tnt_minecart",
  "command_block_minecart",
  "armor_stand",
  "painting",
  "frame",
  "glow_frame",
  "item_frame",
  "glow_item_frame",
  "firework_rocket",
  "splash_potion",
  "lingering_potion",
  "experience_bottle",
  "wind_charge",
  "snowball",
  "egg",
  "blue_egg",
  "brown_egg",
]);

/**
 * Items blocked in `world.beforeEvents.itemUse` inside enabled protected zones.
 * `ender_pearl`, food, drinkable `potion`, `milk_bucket`, and `honey_bottle` are allowed.
 */
const PROTECTED_ZONE_BLOCKED_ITEM_USE = new Set([
  ...OUTER_BUFFER_HAZARD_ITEMS,
  "splash_potion",
  "lingering_potion",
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
  "wind_charge",
  "fishing_rod",
  "end_crystal",
  "firework_rocket",
  "experience_bottle",
]);

const TILLABLE_BLOCKS = new Set([
  "dirt",
  "grass",
  "grass_block",
  "coarse_dirt",
  "rooted_dirt",
  "dirt_with_roots",
  "mycelium",
  "podzol",
  "grass_path",
]);

const PATHABLE_BLOCKS = new Set([
  "dirt",
  "grass",
  "grass_block",
  "coarse_dirt",
  "rooted_dirt",
  "dirt_with_roots",
  "mycelium",
  "podzol",
  "campfire",
  "soul_campfire",
]);

const SHEARABLE_BLOCKS = new Set([
  "pumpkin",
  "beehive",
  "bee_nest",
  "cave_vines",
  "cave_vines_body_with_berries",
  "cave_vines_head_with_berries",
  "kelp",
  "twisting_vines",
  "weeping_vines",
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
    isMinecartItem(shortItem)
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
  if (!shortBlock || shortBlock === "ender_chest") {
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
 * Returns true if interacting with `blockTypeId` while holding `itemTypeId`
 * inside a protected zone should be cancelled.
 * Harmless food/potion consumption while looking at normal terrain blocks returns false.
 *
 * @param {unknown} blockTypeId
 * @param {unknown} itemTypeId
 * @returns {boolean}
 */
export function isBlockedBlockInteraction(blockTypeId, itemTypeId) {
  if (isGriefableBlock(blockTypeId)) {
    return true;
  }

  const shortItem = normalizeMinecraftId(itemTypeId);
  if (!shortItem || shortItem === "milk_bucket" || shortItem === "ender_pearl") {
    return false;
  }

  if (
    PROTECTED_BLOCK_HAZARD_ITEMS.has(shortItem) ||
    isFluidOrMobBucket(shortItem) ||
    isSpawnEggItem(shortItem) ||
    isBoatOrRaftItem(shortItem) ||
    isMinecartItem(shortItem)
  ) {
    return true;
  }

  const shortBlock = normalizeMinecraftId(blockTypeId);

  // Stripping logs/wood/stems/hyphae/bamboo or scraping copper with an axe
  if (shortItem.endsWith("_axe")) {
    if (
      shortBlock.includes("log") ||
      shortBlock.includes("wood") ||
      shortBlock.includes("stem") ||
      shortBlock.includes("hyphae") ||
      shortBlock.includes("bamboo_block") ||
      shortBlock.includes("copper")
    ) {
      return true;
    }
  }

  // Tilling dirt/grass with a hoe
  if (shortItem.endsWith("_hoe") && TILLABLE_BLOCKS.has(shortBlock)) {
    return true;
  }

  // Pathing dirt/grass or extinguishing campfires with a shovel
  if (shortItem.endsWith("_shovel") && PATHABLE_BLOCKS.has(shortBlock)) {
    return true;
  }

  // Waxing copper/signs with honeycomb
  if (shortItem === "honeycomb" && (shortBlock.includes("copper") || shortBlock.includes("sign"))) {
    return true;
  }

  // Bonemeal flora modification
  if (shortItem === "bone_meal") {
    return true;
  }

  // Shearing pumpkins/beehives/vines
  if (shortItem === "shears" && SHEARABLE_BLOCKS.has(shortBlock)) {
    return true;
  }

  // Brushing suspicious blocks
  if (shortItem === "brush" && shortBlock.includes("suspicious_")) {
    return true;
  }

  return false;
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
 * Supports both `@minecraft/server` enum values and plain string/number values for tests.
 *
 * @param {unknown} permissionLevel
 * @param {unknown} gameMode
 * @param {{ operatorLevel?: unknown, creativeMode?: unknown, spectatorMode?: unknown }} [enums]
 * @returns {boolean}
 */
export function isExemptPlayerState(permissionLevel, gameMode, enums = {}) {
  const opLevel = enums.operatorLevel ?? 2;
  if (permissionLevel === opLevel || permissionLevel === "Operator") {
    return true;
  }
  const creative = enums.creativeMode ?? "Creative";
  const spectator = enums.spectatorMode ?? "Spectator";
  if (gameMode === creative || gameMode === spectator) {
    return true;
  }
  if (typeof gameMode === "string") {
    const lower = gameMode.toLowerCase();
    if (lower === "creative" || lower === "spectator") {
      return true;
    }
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
 * remaining duration > 120 ticks.
 *
 * @param {{ amplifier?: number, duration?: number } | null | undefined} existingEffect
 * @param {number} desiredAmplifier
 * @returns {boolean}
 */
export function shouldApplyRollingBuff(existingEffect, desiredAmplifier) {
  if (!existingEffect) {
    return true;
  }
  if (typeof existingEffect.amplifier === "number" && existingEffect.amplifier > desiredAmplifier) {
    return false;
  }
  if (typeof existingEffect.duration === "number" && existingEffect.duration > 120) {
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
 * Formats the compact mobile-safe actionbar HUD line shown inside enabled protected zones.
 *
 * @param {string} dimensionId
 * @param {number} distanceToExit
 * @returns {string}
 */
export function formatZoneHudMessage(dimensionId, distanceToExit) {
  const dist = Math.max(0, Math.ceil(distanceToExit));
  if (dimensionId === OVERWORLD_ID) {
    return `Spawn Safe | ${dist}m | /sp:rtp - /sp:unstuck`;
  }
  if (dimensionId === NETHER_ID) {
    return `Nether Safe | ${dist}m | /sp:spawn`;
  }
  return `End Safe | ${dist}m | /sp:spawn`;
}

/**
 * Formats the concise rate-limited welcome / entry chat tip for non-exempt players.
 *
 * @param {string} dimensionId
 * @param {number} distanceToExit
 * @returns {string}
 */
export function formatWelcomeTip(dimensionId, distanceToExit) {
  const dist = Math.max(0, Math.ceil(distanceToExit));
  if (dimensionId === OVERWORLD_ID) {
    return `[Spawn Protection] Protected safe zone (${dist}m to Survival). Use /sp:rtp to explore, or /sp:unstuck or /sp:spawn if stuck.`;
  }
  if (dimensionId === NETHER_ID) {
    return `[Spawn Protection] Protected Nether zone (${dist}m to Survival). Walk past the border, or use /sp:spawn or /sp:unstuck to return to Overworld spawn.`;
  }
  return `[Spawn Protection] Protected End zone (${dist}m to Survival). Walk past the border, or use /sp:spawn or /sp:unstuck to return to Overworld spawn.`;
}
