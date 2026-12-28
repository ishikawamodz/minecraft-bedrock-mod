import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  EXCLUDED_ENTITY_TYPES,
  INTERNAL_NAMESPACE_PREFIX,
  isEligibleMobType,
  isSpectatorGameMode,
  shouldShowPlayerHealth,
} from "../../packs/heartbar/bp/scripts/core/entityFilter.js";

describe("entityFilter", () => {
  it("exports INTERNAL_NAMESPACE_PREFIX and expected non-living EXCLUDED_ENTITY_TYPES", () => {
    assert.equal(INTERNAL_NAMESPACE_PREFIX, "ishihb:");
    for (const typeId of [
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
    ]) {
      assert.ok(EXCLUDED_ENTITY_TYPES.has(typeId), `expected ${typeId} in EXCLUDED_ENTITY_TYPES`);
      assert.equal(isEligibleMobType(typeId), false, `expected ${typeId} to be ineligible`);
    }
  });

  it("detects Spectator game mode case-insensitively", () => {
    assert.equal(isSpectatorGameMode("Spectator"), true);
    assert.equal(isSpectatorGameMode("spectator"), true);
    assert.equal(isSpectatorGameMode("SPECTATOR"), true);
    assert.equal(isSpectatorGameMode("Survival"), false);
    assert.equal(isSpectatorGameMode("Creative"), false);
    assert.equal(isSpectatorGameMode("Adventure"), false);
    assert.equal(isSpectatorGameMode(""), false);
    assert.equal(isSpectatorGameMode(null), false);
    assert.equal(isSpectatorGameMode(undefined), false);
  });

  it("controls player health bar visibility across standing, crouching, invisible, spectator, and dead states", () => {
    // Standing full HP -> shown
    assert.equal(
      shouldShowPlayerHealth({
        isSneaking: false,
        isInvisible: false,
        isSpectator: false,
        currentHealth: 20,
        maxHealth: 20,
      }),
      true,
    );

    // Standing damaged -> shown
    assert.equal(
      shouldShowPlayerHealth({
        isSneaking: false,
        isInvisible: false,
        isSpectator: false,
        currentHealth: 7.5,
        maxHealth: 20,
      }),
      true,
    );

    // Crouching full HP -> hidden
    assert.equal(
      shouldShowPlayerHealth({
        isSneaking: true,
        isInvisible: false,
        isSpectator: false,
        currentHealth: 20,
        maxHealth: 20,
      }),
      false,
    );

    // Crouching damaged -> hidden
    assert.equal(
      shouldShowPlayerHealth({
        isSneaking: true,
        isInvisible: false,
        isSpectator: false,
        currentHealth: 10,
        maxHealth: 20,
      }),
      false,
    );

    // Invisible -> hidden
    assert.equal(
      shouldShowPlayerHealth({
        isSneaking: false,
        isInvisible: true,
        isSpectator: false,
        currentHealth: 20,
        maxHealth: 20,
      }),
      false,
    );

    // Spectator -> hidden
    assert.equal(
      shouldShowPlayerHealth({
        isSneaking: false,
        isInvisible: false,
        isSpectator: true,
        currentHealth: 20,
        maxHealth: 20,
      }),
      false,
    );

    // Dead / 0 HP / invalid HP -> hidden
    assert.equal(
      shouldShowPlayerHealth({
        isSneaking: false,
        isInvisible: false,
        isSpectator: false,
        currentHealth: 0,
        maxHealth: 20,
      }),
      false,
    );
    assert.equal(
      shouldShowPlayerHealth({
        isSneaking: false,
        isInvisible: false,
        isSpectator: false,
        currentHealth: -2,
        maxHealth: 20,
      }),
      false,
    );
    assert.equal(
      shouldShowPlayerHealth({
        isSneaking: false,
        isInvisible: false,
        isSpectator: false,
        currentHealth: Number.NaN,
        maxHealth: 20,
      }),
      false,
    );
    assert.equal(
      shouldShowPlayerHealth({
        isSneaking: false,
        isInvisible: false,
        isSpectator: false,
        currentHealth: 20,
        maxHealth: 0,
      }),
      false,
    );
  });

  it("filters eligible mob types and excludes players, internal ishihb entities, and non-living utility entities", () => {
    // Eligible vanilla mobs, bosses, and living Villager News NPCs
    assert.equal(isEligibleMobType("minecraft:cow"), true);
    assert.equal(isEligibleMobType("minecraft:zombie"), true);
    assert.equal(isEligibleMobType("minecraft:villager"), true);
    assert.equal(isEligibleMobType("minecraft:villager_v2"), true);
    assert.equal(isEligibleMobType("minecraft:warden"), true);
    assert.equal(isEligibleMobType("minecraft:ender_dragon"), true);
    assert.equal(isEligibleMobType("minecraft:wither"), true);
    assert.equal(isEligibleMobType("oreville_vn:xcrjxf"), true);
    assert.equal(isEligibleMobType("oreville_vn:villager"), true);

    // Excluded types (including verified Villager News 1.1 ghost villager & invulnerable prop)
    assert.equal(EXCLUDED_ENTITY_TYPES.has("oreville_vn:ulaaut"), true);
    assert.equal(EXCLUDED_ENTITY_TYPES.has("oreville_vn:xvahmf"), true);
    assert.equal(isEligibleMobType("oreville_vn:ulaaut"), false);
    assert.equal(isEligibleMobType("oreville_vn:xvahmf"), false);
    assert.equal(isEligibleMobType("minecraft:player"), false);
    assert.equal(isEligibleMobType("ishihb:billboard"), false);
    assert.equal(isEligibleMobType("ishihb:health_anchor"), false);
    assert.equal(isEligibleMobType("minecraft:armor_stand"), false);
    assert.equal(isEligibleMobType("minecraft:boat"), false);
    assert.equal(isEligibleMobType("minecraft:npc"), false);
    assert.equal(isEligibleMobType("minecraft:item"), false);
    assert.equal(isEligibleMobType(""), false);
    assert.equal(isEligibleMobType(null), false);
    assert.equal(isEligibleMobType(undefined), false);
  });
});
