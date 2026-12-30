import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  BAR_CODE_CHARS,
  DURABILITY_FIELD_WIDTH,
  FLUSH_INTERVAL_TICKS,
  GENERIC_ICON_TEXTURE,
  PAYLOAD_TEXTURE_OFFSET,
  POLL_INTERVAL_TICKS,
  PlayerDurabilityState,
  RESYNC_IDLE_TIMEOUT_TICKS,
  RESYNC_INTERVAL_TICKS,
  SHIELD_ICON_TEXTURE,
  SLOT_SPECS,
  SLOT_TAG_BY_KEY,
  SPAWN_REHYDRATE_DELAY_TICKS,
  TITLE_DISPLAY_OPTIONS,
  computeBarCode,
  computeColorCode,
  createDurabilityRuntime,
  encodeSlotPayload,
  isShieldTypeId,
  readEquipmentSlotDurability,
  resolveItemTexturePath,
} from "../../packs/durability-viewer/bp/scripts/core/durabilityLogic.js";

describe("durability-viewer core/durabilityLogic.js — dynamic vanilla icons, 16-char letter-coded ASCII payload, resync & FIFO queue", () => {
  it("resolves vanilla Bedrock textures/items/* paths for all durable families with shield and custom fallbacks", () => {
    assert.equal(resolveItemTexturePath("minecraft:shield", 336), SHIELD_ICON_TEXTURE);
    assert.equal(resolveItemTexturePath("minecraft:elytra", 432), "textures/items/elytra");
    assert.equal(resolveItemTexturePath("minecraft:elytra", 2), "textures/items/elytra");
    assert.equal(resolveItemTexturePath("minecraft:elytra", 1), "textures/items/broken_elytra");
    assert.equal(resolveItemTexturePath("minecraft:elytra", 0), "textures/items/broken_elytra");
    assert.equal(resolveItemTexturePath("minecraft:bow", 384), "textures/items/bow_standby");
    assert.equal(resolveItemTexturePath("minecraft:crossbow", 464), "textures/items/crossbow_standby");
    assert.equal(resolveItemTexturePath("minecraft:fishing_rod", 384), "textures/items/fishing_rod_uncast");
    assert.equal(resolveItemTexturePath("minecraft:turtle_helmet", 275), "textures/items/turtle_helmet");

    for (const shortId of [
      "trident",
      "mace",
      "brush",
      "shears",
      "flint_and_steel",
      "carrot_on_a_stick",
      "warped_fungus_on_a_stick",
    ]) {
      assert.equal(resolveItemTexturePath(`minecraft:${shortId}`, 50), `textures/items/${shortId}`);
    }

    // Golden -> gold_<piece>
    assert.equal(resolveItemTexturePath("minecraft:golden_helmet", 77), "textures/items/gold_helmet");
    assert.equal(resolveItemTexturePath("minecraft:golden_chestplate", 112), "textures/items/gold_chestplate");
    assert.equal(resolveItemTexturePath("minecraft:golden_leggings", 105), "textures/items/gold_leggings");
    assert.equal(resolveItemTexturePath("minecraft:golden_boots", 91), "textures/items/gold_boots");
    assert.equal(resolveItemTexturePath("minecraft:golden_sword", 32), "textures/items/gold_sword");
    assert.equal(resolveItemTexturePath("minecraft:golden_pickaxe", 32), "textures/items/gold_pickaxe");
    assert.equal(resolveItemTexturePath("minecraft:golden_axe", 32), "textures/items/gold_axe");
    assert.equal(resolveItemTexturePath("minecraft:golden_shovel", 32), "textures/items/gold_shovel");
    assert.equal(resolveItemTexturePath("minecraft:golden_hoe", 32), "textures/items/gold_hoe");

    // Wooden -> wood_<piece>
    assert.equal(resolveItemTexturePath("minecraft:wooden_sword", 59), "textures/items/wood_sword");
    assert.equal(resolveItemTexturePath("minecraft:wooden_pickaxe", 59), "textures/items/wood_pickaxe");
    assert.equal(resolveItemTexturePath("minecraft:wooden_axe", 59), "textures/items/wood_axe");
    assert.equal(resolveItemTexturePath("minecraft:wooden_shovel", 59), "textures/items/wood_shovel");
    assert.equal(resolveItemTexturePath("minecraft:wooden_hoe", 59), "textures/items/wood_hoe");

    // Standard armor & tools (including copper)
    assert.equal(resolveItemTexturePath("minecraft:leather_helmet", 55), "textures/items/leather_helmet");
    assert.equal(resolveItemTexturePath("minecraft:chainmail_chestplate", 240), "textures/items/chainmail_chestplate");
    assert.equal(resolveItemTexturePath("minecraft:iron_leggings", 225), "textures/items/iron_leggings");
    assert.equal(resolveItemTexturePath("minecraft:copper_boots", 150), "textures/items/copper_boots");
    assert.equal(resolveItemTexturePath("minecraft:diamond_helmet", 363), "textures/items/diamond_helmet");
    assert.equal(resolveItemTexturePath("minecraft:netherite_boots", 481), "textures/items/netherite_boots");

    assert.equal(resolveItemTexturePath("minecraft:stone_sword", 131), "textures/items/stone_sword");
    assert.equal(resolveItemTexturePath("minecraft:copper_pickaxe", 200), "textures/items/copper_pickaxe");
    assert.equal(resolveItemTexturePath("minecraft:iron_axe", 250), "textures/items/iron_axe");
    assert.equal(resolveItemTexturePath("minecraft:diamond_shovel", 1561), "textures/items/diamond_shovel");
    assert.equal(resolveItemTexturePath("minecraft:netherite_hoe", 2031), "textures/items/netherite_hoe");

    // Spears (Bedrock 1.26 textures/items/spear/*)
    assert.equal(resolveItemTexturePath("minecraft:wooden_spear", 59), "textures/items/spear/wood_spear");
    assert.equal(resolveItemTexturePath("minecraft:stone_spear", 131), "textures/items/spear/stone_spear");
    assert.equal(resolveItemTexturePath("minecraft:copper_spear", 180), "textures/items/spear/copper_spear");
    assert.equal(resolveItemTexturePath("minecraft:iron_spear", 250), "textures/items/spear/iron_spear");
    assert.equal(resolveItemTexturePath("minecraft:golden_spear", 32), "textures/items/spear/gold_spear");
    assert.equal(resolveItemTexturePath("minecraft:diamond_spear", 1561), "textures/items/spear/diamond_spear");
    assert.equal(resolveItemTexturePath("minecraft:netherite_spear", 2031), "textures/items/spear/netherite_spear");

    // Unknown / custom-namespace fallback
    assert.equal(resolveItemTexturePath("custom:magic_wand", 100), GENERIC_ICON_TEXTURE);
    assert.equal(resolveItemTexturePath("minecraft:unknown_artifact", 100), GENERIC_ICON_TEXTURE);
    assert.equal(resolveItemTexturePath("", 100), GENERIC_ICON_TEXTURE);
    assert.equal(resolveItemTexturePath(null, 100), GENERIC_ICON_TEXTURE);
  });

  it("quantizes 13-step vanilla bar codes into 'A'..'M' and color codes into 'G'/'Y'/'O'/'R'", () => {
    assert.equal(BAR_CODE_CHARS, "ABCDEFGHIJKLM");
    for (let i = 1; i <= 13; i++) {
      assert.equal(computeBarCode(i, 13), BAR_CODE_CHARS[i - 1]);
    }
    assert.equal(computeBarCode(100, 100), "M");
    assert.equal(computeBarCode(93, 100), "M");
    assert.equal(computeBarCode(92, 100), "L");
    assert.equal(computeBarCode(50, 100), "G");
    assert.equal(computeBarCode(1, 100), "A");
    assert.equal(computeBarCode(0, 100), "A");
    assert.equal(computeBarCode(10, 0), "A");

    assert.equal(computeColorCode(100, 100), "G");
    assert.equal(computeColorCode(75, 100), "G");
    assert.equal(computeColorCode(74, 100), "Y");
    assert.equal(computeColorCode(50, 100), "Y");
    assert.equal(computeColorCode(49, 100), "O");
    assert.equal(computeColorCode(25, 100), "O");
    assert.equal(computeColorCode(24, 100), "R");
    assert.equal(computeColorCode(0, 100), "R");
    assert.equal(computeColorCode(10, 0), "R");
  });

  it("enforces Offhand shield-only filtering in isShieldTypeId, readEquipmentSlotDurability, and encodeSlotPayload", () => {
    assert.equal(isShieldTypeId("minecraft:shield"), true);
    assert.equal(isShieldTypeId("custom:tower_shield"), true);
    assert.equal(isShieldTypeId("minecraft:diamond_sword"), false);

    const makeItem = (typeId, current, max) => ({
      typeId,
      getComponent: (id) =>
        id === "minecraft:durability" ? { maxDurability: max, damage: max - current } : null,
    });

    const equippable = {
      getEquipment: (slot) => {
        if (slot === "OffhandShield") return makeItem("minecraft:shield", 300, 336);
        if (slot === "OffhandSword") return makeItem("minecraft:diamond_sword", 1000, 1561);
        if (slot === "Mainhand") return makeItem("minecraft:diamond_sword", 1000, 1561);
        return null;
      },
    };

    const shieldInfo = readEquipmentSlotDurability(equippable, "OffhandShield", "Offhand");
    assert.deepEqual(shieldInfo, {
      typeId: "minecraft:shield",
      current: 300,
      max: 336,
    });
    assert.equal(readEquipmentSlotDurability(equippable, "OffhandSword", "Offhand"), null);
    assert.equal(
      encodeSlotPayload("Offhand", { typeId: "minecraft:diamond_sword", current: 1000, max: 1561 }),
      "!dvO:0",
    );
    assert.equal(
      encodeSlotPayload("Offhand", { typeId: "minecraft:shield", current: 300, max: 336 }),
      "!dvO:LG300/336  textures/durability_viewer/icon_shield",
    );
    assert.ok(readEquipmentSlotDurability(equippable, "Mainhand", "Mainhand") !== null);
  });

  it("encodes all 6 slots with strict 7-bit ASCII 16-char fixed prefix, letter bar/color codes, 9-char padded durability, and texture path slice", () => {
    assert.equal(DURABILITY_FIELD_WIDTH, 9);
    assert.equal(PAYLOAD_TEXTURE_OFFSET, 16);
    assert.equal(SLOT_SPECS.length, 6);
    assert.deepEqual(SLOT_TAG_BY_KEY, {
      Offhand: "!dvO:",
      Mainhand: "!dvM:",
      Head: "!dvH:",
      Chest: "!dvC:",
      Legs: "!dvL:",
      Feet: "!dvB:",
    });

    assert.equal(encodeSlotPayload("Offhand", null), "!dvO:0");
    assert.equal(encodeSlotPayload("Mainhand", { typeId: "minecraft:stone", current: 0, max: 0 }), "!dvM:0");

    const sword = encodeSlotPayload("Mainhand", {
      typeId: "minecraft:diamond_sword",
      current: 1561,
      max: 1561,
    });
    assert.equal(sword, "!dvM:MG1561/1561textures/items/diamond_sword");
    assert.equal(sword.slice(0, 5), "!dvM:");
    assert.equal(sword.slice(5, 6), "M");
    assert.equal(sword.slice(6, 7), "G");
    assert.equal(sword.slice(7, 16), "1561/1561");
    assert.equal(sword.slice(16), "textures/items/diamond_sword");

    const brokenElytra = encodeSlotPayload("Chest", {
      typeId: "minecraft:elytra",
      current: 1,
      max: 432,
    });
    assert.equal(brokenElytra, "!dvC:AR1/432    textures/items/broken_elytra");
    assert.equal(brokenElytra.slice(5, 6), "A");
    assert.equal(brokenElytra.slice(6, 7), "R");
    assert.equal(brokenElytra.slice(7, 16), "1/432    ");
    assert.equal(brokenElytra.slice(16), "textures/items/broken_elytra");

    const midArmor = encodeSlotPayload("Head", {
      typeId: "minecraft:netherite_helmet",
      current: 244,
      max: 407,
    });
    assert.equal(midArmor, "!dvH:HY244/407  textures/items/netherite_helmet");
    assert.equal(midArmor.slice(5, 6), "H");
    assert.equal(midArmor.slice(6, 7), "Y");
    assert.equal(midArmor.slice(7, 16), "244/407  ");
    assert.equal(midArmor.slice(16), "textures/items/netherite_helmet");

    const warnBoots = encodeSlotPayload("Feet", {
      typeId: "minecraft:golden_boots",
      current: 30,
      max: 91,
    });
    assert.equal(warnBoots, "!dvB:EO30/91    textures/items/gold_boots");
    assert.equal(warnBoots.slice(5, 6), "E");
    assert.equal(warnBoots.slice(6, 7), "O");
    assert.equal(warnBoots.slice(16), "textures/items/gold_boots");

    // Modded item exceeding 9 chars clamps durability field so texture path ALWAYS starts at index 16
    const hugeModded = encodeSlotPayload("Mainhand", {
      typeId: "custom:mega_blade",
      current: 12345,
      max: 99999,
    });
    assert.equal(hugeModded.slice(7, 16).length, 9);
    assert.equal(hugeModded.slice(7, 16), "12345/999");
    assert.equal(hugeModded.slice(16), GENERIC_ICON_TEXTURE);

    // Strictly 7-bit ASCII (zero \u00a7 section codes or multibyte UTF-8 characters)
    for (const payload of [sword, brokenElytra, midArmor, warnBoots, hugeModded]) {
      assert.equal(
        [...payload].every((ch) => ch.charCodeAt(0) >= 0x20 && ch.charCodeAt(0) <= 0x7e),
        true,
        `expected pure 7-bit ASCII payload, got "${payload}"`,
      );
    }
  });

  it("diffs, deduplicates, cancels reverted updates, and flushes 1 slot per tick in FIFO order", () => {
    const state = new PlayerDurabilityState();
    assert.equal(state.hasPending(), false);

    state.updateSlot("Head", "!dvH:LG360/407  textures/items/netherite_helmet", 4);
    state.updateSlot("Chest", "!dvC:LG520/592  textures/items/netherite_chestplate", 4);
    state.updateSlot("Legs", "!dvL:LG490/555  textures/items/netherite_leggings", 4);
    state.updateSlot("Feet", "!dvB:LG425/481  textures/items/netherite_boots", 4);
    state.updateSlot("Head", "!dvH:LG359/407  textures/items/netherite_helmet", 4);
    assert.equal(state.queue.length, 4);

    assert.deepEqual(state.shiftNext(), {
      slotKey: "Head",
      payload: "!dvH:LG359/407  textures/items/netherite_helmet",
    });
    assert.deepEqual(state.shiftNext(), {
      slotKey: "Chest",
      payload: "!dvC:LG520/592  textures/items/netherite_chestplate",
    });
    assert.deepEqual(state.shiftNext(), {
      slotKey: "Legs",
      payload: "!dvL:LG490/555  textures/items/netherite_leggings",
    });
    assert.deepEqual(state.shiftNext(), {
      slotKey: "Feet",
      payload: "!dvB:LG425/481  textures/items/netherite_boots",
    });
    assert.equal(state.shiftNext(), null);

    assert.equal(state.updateSlot("Head", "!dvH:LG359/407  textures/items/netherite_helmet", 8), false);
    assert.equal(state.updateSlot("Head", "!dvH:LG358/407  textures/items/netherite_helmet", 8), true);
    assert.equal(state.updateSlot("Head", "!dvH:LG359/407  textures/items/netherite_helmet", 8), false);
    assert.equal(state.hasPending(), false);
  });

  it("uses stayDuration: 8, 4-tick flush interval, 10-tick round-robin resync, and stops cleanly after 120 idle empty ticks", () => {
    assert.equal(FLUSH_INTERVAL_TICKS, 4);
    assert.equal(SPAWN_REHYDRATE_DELAY_TICKS, 40);
    assert.equal(RESYNC_INTERVAL_TICKS, 10);
    assert.equal(RESYNC_IDLE_TIMEOUT_TICKS, 120);
    assert.deepEqual(TITLE_DISPLAY_OPTIONS, {
      stayDuration: 8,
      fadeInDuration: 0,
      fadeOutDuration: 0,
    });

    const intervals = new Map();
    const timeouts = new Map();
    let nextHandle = 1;
    const listeners = {
      playerSpawn: [],
      playerDimensionChange: [],
      playerLeave: [],
    };
    const systemApi = {
      currentTick: 0,
      runInterval(fn, ticks) {
        const id = nextHandle++;
        intervals.set(id, { fn, ticks });
        return id;
      },
      runTimeout(fn, ticks) {
        const id = nextHandle++;
        timeouts.set(id, { fn, ticks });
        return id;
      },
      clearRun(id) {
        intervals.delete(id);
        timeouts.delete(id);
      },
    };

    const titles = [];
    const equipment = {
      Offhand: { typeId: "minecraft:shield", current: 300, max: 336 },
      Mainhand: { typeId: "minecraft:diamond_pickaxe", current: 1500, max: 1561 },
      Head: null,
      Chest: null,
      Legs: null,
      Feet: null,
    };

    const makeItem = (spec) =>
      spec
        ? {
            typeId: spec.typeId,
            getComponent: (id) =>
              id === "minecraft:durability"
                ? { maxDurability: spec.max, damage: spec.max - spec.current }
                : null,
          }
        : null;

    const player = {
      id: "p1",
      isValid: true,
      getComponent: (id) =>
        id === "minecraft:equippable"
          ? { getEquipment: (slot) => makeItem(equipment[slot]) }
          : null,
      onScreenDisplay: {
        setTitle(text, opts) {
          titles.push({ text, opts });
        },
      },
    };

    let players = [];
    const worldApi = {
      getAllPlayers: () => players,
      afterEvents: {
        playerSpawn: { subscribe: (fn) => listeners.playerSpawn.push(fn) },
        playerDimensionChange: { subscribe: (fn) => listeners.playerDimensionChange.push(fn) },
        playerLeave: { subscribe: (fn) => listeners.playerLeave.push(fn) },
      },
    };

    const runtime = createDurabilityRuntime({
      systemApi,
      worldApi,
      equipmentSlots: {
        Offhand: "Offhand",
        Mainhand: "Mainhand",
        Head: "Head",
        Chest: "Chest",
        Legs: "Legs",
        Feet: "Feet",
      },
    });

    assert.equal(intervals.get(runtime.pollIntervalId).ticks, POLL_INTERVAL_TICKS);
    assert.equal(intervals.get(runtime.resyncIntervalId).ticks, RESYNC_INTERVAL_TICKS);
    assert.equal(runtime.isFlushRunning(), false);

    // Empty server: O(1) no-op, flush runner never starts, resync emits nothing
    runtime.pollAllPlayers();
    runtime.resyncTick();
    assert.equal(runtime.isFlushRunning(), false);
    assert.equal(titles.length, 0);

    // Player joins: poll queues 6 slots and starts demand-driven 4-tick flush runner
    players = [player];
    systemApi.currentTick = 4;
    runtime.pollAllPlayers();
    assert.equal(runtime.isFlushRunning(), true);
    assert.equal(intervals.get(runtime.getFlushIntervalId()).ticks, FLUSH_INTERVAL_TICKS);

    // While diff queue is active, resyncTick must not interleave
    systemApi.currentTick = 10;
    runtime.resyncTick();
    assert.equal(titles.length, 0);

    for (let t = 0; t < 6; t++) {
      systemApi.currentTick += FLUSH_INTERVAL_TICKS;
      runtime.flushOneTick();
    }
    assert.equal(titles.length, 6);
    assert.equal(runtime.isFlushRunning(), false);
    assert.equal(titles[0].text, "!dvO:LG300/336  textures/durability_viewer/icon_shield");
    assert.deepEqual(titles[0].opts, { stayDuration: 8, fadeInDuration: 0, fadeOutDuration: 0 });
    assert.equal(titles[1].text, "!dvM:MG1500/1561textures/items/diamond_pickaxe");
    assert.equal(titles[2].text, "!dvH:0");

    // Round-robin resync heals missed slots while any slot is equipped (cycles all 6 slots)
    const resyncPayloads = [];
    for (let r = 0; r < 6; r++) {
      systemApi.currentTick += RESYNC_INTERVAL_TICKS;
      const before = titles.length;
      runtime.resyncTick();
      assert.equal(titles.length, before + 1);
      resyncPayloads.push(titles[titles.length - 1].text);
    }
    assert.deepEqual(resyncPayloads, [
      "!dvO:LG300/336  textures/durability_viewer/icon_shield",
      "!dvM:MG1500/1561textures/items/diamond_pickaxe",
      "!dvH:0",
      "!dvC:0",
      "!dvL:0",
      "!dvB:0",
    ]);

    // Unequipping all items (including putting a non-shield durable item in Offhand) clears HUD
    equipment.Offhand = { typeId: "minecraft:flint_and_steel", current: 64, max: 64 };
    equipment.Mainhand = null;
    systemApi.currentTick += POLL_INTERVAL_TICKS;
    const unequipTick = systemApi.currentTick;
    runtime.pollAllPlayers();
    assert.equal(runtime.isFlushRunning(), true);
    while (runtime.isFlushRunning()) {
      systemApi.currentTick += FLUSH_INTERVAL_TICKS;
      runtime.flushOneTick();
    }
    assert.equal(titles[titles.length - 2].text, "!dvO:0");
    assert.equal(titles[titles.length - 1].text, "!dvM:0");

    // Within 120 ticks of unequip, resync still self-heals empty slots
    systemApi.currentTick = unequipTick + 40;
    const beforeRecentResync = titles.length;
    runtime.resyncTick();
    assert.equal(titles.length, beforeRecentResync + 1);

    // Beyond 120 idle ticks with all 6 slots empty -> ZERO setTitle calls
    systemApi.currentTick = unequipTick + RESYNC_IDLE_TIMEOUT_TICKS + 1;
    const beforeIdleResync = titles.length;
    runtime.resyncTick();
    systemApi.currentTick += RESYNC_INTERVAL_TICKS;
    runtime.resyncTick();
    assert.equal(titles.length, beforeIdleResync);

    // playerSpawn resets immediately AND schedules 40-tick delayed re-hydration
    equipment.Offhand = { typeId: "minecraft:shield", current: 300, max: 336 };
    listeners.playerSpawn[0]({ player });
    assert.equal(runtime.isFlushRunning(), true);
    assert.equal(runtime.rehydrateTimers.size, 1);
    const firstTimerId = runtime.rehydrateTimers.get("p1");
    assert.equal(timeouts.get(firstTimerId).ticks, SPAWN_REHYDRATE_DELAY_TICKS);

    // Drain immediate flush
    const beforeSpawnDrain = titles.length;
    for (let t = 0; t < 6; t++) {
      systemApi.currentTick += FLUSH_INTERVAL_TICKS;
      runtime.flushOneTick();
    }
    assert.equal(titles.length, beforeSpawnDrain + 6);
    assert.equal(runtime.isFlushRunning(), false);

    // Fire 40-tick delayed re-hydrate callback -> resets & re-queues all 6 slots
    timeouts.get(firstTimerId).fn();
    assert.equal(runtime.rehydrateTimers.size, 0);
    assert.equal(runtime.isFlushRunning(), true);
    systemApi.currentTick += FLUSH_INTERVAL_TICKS;
    runtime.flushOneTick();
    assert.equal(titles.length, beforeSpawnDrain + 7);

    // playerDimensionChange replaces/schedules timer and playerLeave cleans it up
    listeners.playerDimensionChange[0]({ player });
    assert.equal(runtime.rehydrateTimers.size, 1);
    const dimTimerId = runtime.rehydrateTimers.get("p1");
    listeners.playerLeave[0]({ playerId: "p1" });
    assert.equal(runtime.rehydrateTimers.size, 0);
    assert.equal(timeouts.has(dimTimerId), false);
    assert.equal(runtime.playerStates.size, 0);
    assert.equal(runtime.isFlushRunning(), false);

    // Empty-server idle in pollAllPlayers cleans up any remaining rehydrate timers
    listeners.playerSpawn[0]({ player });
    assert.equal(runtime.rehydrateTimers.size, 1);
    const idleTimerId = runtime.rehydrateTimers.get("p1");
    players = [];
    runtime.pollAllPlayers();
    assert.equal(runtime.rehydrateTimers.size, 0);
    assert.equal(timeouts.has(idleTimerId), false);
    assert.equal(runtime.isFlushRunning(), false);
  });
});
