import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  FLUSH_INTERVAL_TICKS,
  ICON_CODES,
  MAX_DISPLAY_NAME_LENGTH,
  POLL_INTERVAL_TICKS,
  PlayerDurabilityState,
  RESYNC_IDLE_TIMEOUT_TICKS,
  RESYNC_INTERVAL_TICKS,
  SLOT_SPECS,
  SLOT_TAG_BY_KEY,
  SPAWN_REHYDRATE_DELAY_TICKS,
  TITLE_DISPLAY_OPTIONS,
  classifyIconCode,
  computeBarBucket,
  createDurabilityRuntime,
  encodeSlotPayload,
  formatItemDisplayName,
  readEquipmentSlotDurability,
  resolveDurabilityColorCode,
} from "../../packs/durability-viewer/bp/scripts/core/durabilityLogic.js";

describe("durability-viewer core/durabilityLogic.js — encoding, icons, buckets, resync & FIFO queue", () => {
  it("maps item typeIds and slot fallbacks to single-character icon codes", () => {
    assert.equal(classifyIconCode("minecraft:diamond_helmet", "Head"), ICON_CODES.HELMET);
    assert.equal(classifyIconCode("minecraft:turtle_helmet", "Head"), ICON_CODES.HELMET);
    assert.equal(classifyIconCode("minecraft:netherite_chestplate", "Chest"), ICON_CODES.CHESTPLATE);
    assert.equal(classifyIconCode("minecraft:elytra", "Chest"), ICON_CODES.ELYTRA);
    assert.equal(classifyIconCode("minecraft:iron_leggings", "Legs"), ICON_CODES.LEGGINGS);
    assert.equal(classifyIconCode("minecraft:golden_boots", "Feet"), ICON_CODES.BOOTS);
    assert.equal(classifyIconCode("minecraft:shield", "Offhand"), ICON_CODES.SHIELD);
    assert.equal(classifyIconCode("minecraft:diamond_sword", "Mainhand"), ICON_CODES.WEAPON);
    assert.equal(classifyIconCode("minecraft:diamond_axe", "Mainhand"), ICON_CODES.WEAPON);
    assert.equal(classifyIconCode("minecraft:mace", "Mainhand"), ICON_CODES.WEAPON);
    assert.equal(classifyIconCode("minecraft:trident", "Mainhand"), ICON_CODES.WEAPON);
    assert.equal(classifyIconCode("minecraft:diamond_pickaxe", "Mainhand"), ICON_CODES.TOOL);
    assert.equal(classifyIconCode("minecraft:iron_shovel", "Mainhand"), ICON_CODES.TOOL);
    assert.equal(classifyIconCode("minecraft:shears", "Mainhand"), ICON_CODES.TOOL);
    assert.equal(classifyIconCode("minecraft:brush", "Mainhand"), ICON_CODES.TOOL);
    assert.equal(classifyIconCode("minecraft:bow", "Mainhand"), ICON_CODES.RANGED);
    assert.equal(classifyIconCode("minecraft:crossbow", "Mainhand"), ICON_CODES.RANGED);
    assert.equal(classifyIconCode("minecraft:flint_and_steel", "Mainhand"), ICON_CODES.RANGED);
    assert.equal(classifyIconCode("custom:magic_wand", "Mainhand"), ICON_CODES.GENERIC);
    assert.equal(classifyIconCode("custom:crown", "Head"), ICON_CODES.HELMET);
  });

  it("formats item display names to <= 14-char ASCII labels and sanitizes custom nameTags", () => {
    assert.equal(MAX_DISPLAY_NAME_LENGTH, 14);
    assert.equal(formatItemDisplayName("minecraft:netherite_helmet"), "Neth. Helmet");
    assert.equal(formatItemDisplayName("minecraft:diamond_chestplate"), "Dia. Chest");
    assert.equal(formatItemDisplayName("minecraft:golden_leggings"), "Gold Legs");
    assert.equal(formatItemDisplayName("minecraft:iron_boots"), "Iron Boots");
    assert.equal(formatItemDisplayName("minecraft:shield"), "Shield");
    assert.equal(formatItemDisplayName("minecraft:stone_sword"), "Stone Sword");
    assert.equal(formatItemDisplayName("minecraft:diamond_pickaxe"), "Dia. Pickaxe");
    assert.equal(formatItemDisplayName("minecraft:elytra"), "Elytra");
    assert.equal(formatItemDisplayName("minecraft:flint_and_steel"), "Flint & Steel");

    // Length cap on very long typeIds
    const longId = formatItemDisplayName("minecraft:warped_fungus_on_a_stick");
    assert.ok(longId.length <= 14, `expected <= 14 chars, got "${longId}"`);

    // Custom nameTag sanitization: strips section codes, newlines, control chars, non-ASCII, caps at 14
    assert.equal(
      formatItemDisplayName("minecraft:diamond_sword", "\u00a7bExcalibur\n\u00a7cPrime\t!"),
      "Excalibur Prim",
    );
    assert.equal(
      formatItemDisplayName("minecraft:shield", "\u00a7l\u00a76Aegis\x00\x1f Shield"),
      "Aegis Shield",
    );
    // Falls back to formatted typeId when custom nameTag is empty after sanitization
    assert.equal(formatItemDisplayName("minecraft:netherite_chestplate", "\u00a7b\n\t"), "Neth. Chest");
  });

  it("quantizes bar buckets into '1'..'8' and selects exact vanilla durability color codes", () => {
    assert.equal(computeBarBucket(100, 100), "8");
    assert.equal(computeBarBucket(88, 100), "8");
    assert.equal(computeBarBucket(75, 100), "6");
    assert.equal(computeBarBucket(50, 100), "4");
    assert.equal(computeBarBucket(1, 100), "1");
    assert.equal(computeBarBucket(0, 100), "1");
    assert.equal(computeBarBucket(10, 0), "1");

    assert.equal(resolveDurabilityColorCode(100, 100), "\u00a7a");
    assert.equal(resolveDurabilityColorCode(75, 100), "\u00a7a");
    assert.equal(resolveDurabilityColorCode(74, 100), "\u00a7e");
    assert.equal(resolveDurabilityColorCode(50, 100), "\u00a7e");
    assert.equal(resolveDurabilityColorCode(49, 100), "\u00a76");
    assert.equal(resolveDurabilityColorCode(25, 100), "\u00a76");
    assert.equal(resolveDurabilityColorCode(24, 100), "\u00a7c");
    assert.equal(resolveDurabilityColorCode(0, 100), "\u00a7c");
  });

  it("enforces Offhand shield-only filtering in readEquipmentSlotDurability and encodeSlotPayload", () => {
    const makeItem = (typeId, current, max, nameTag = "") => ({
      typeId,
      nameTag,
      getComponent: (id) =>
        id === "minecraft:durability" ? { maxDurability: max, damage: max - current } : null,
    });

    const equippable = {
      getEquipment: (slot) => {
        if (slot === "OffhandShield") return makeItem("minecraft:shield", 300, 336, "Bulwark");
        if (slot === "OffhandSword") return makeItem("minecraft:diamond_sword", 1000, 1561);
        if (slot === "Mainhand") return makeItem("minecraft:diamond_sword", 1000, 1561);
        return null;
      },
    };

    const shieldInfo = readEquipmentSlotDurability(equippable, "OffhandShield", "Offhand");
    assert.deepEqual(shieldInfo, {
      typeId: "minecraft:shield",
      nameTag: "Bulwark",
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
      "!dvO:S8\u00a7fShield\n\u00a7a300\u00a77/336",
    );
    assert.ok(readEquipmentSlotDurability(equippable, "Mainhand", "Mainhand") !== null);
  });

  it("encodes all 6 slots with strict 5-char tags, 7-char prefixes, and 2-line name + current/max labels", () => {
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
    assert.equal(sword, "!dvM:W8\u00a7fDia. Sword\n\u00a7a1561\u00a77/1561");
    assert.equal(sword.slice(0, 5), "!dvM:");
    assert.equal(sword.slice(5, 6), "W");
    assert.equal(sword.slice(6, 7), "8");
    assert.equal(sword.slice(7), "\u00a7fDia. Sword\n\u00a7a1561\u00a77/1561");

    const lowElytra = encodeSlotPayload("Chest", {
      typeId: "minecraft:elytra",
      current: 40,
      max: 432,
    });
    assert.equal(lowElytra, "!dvC:E1\u00a7fElytra\n\u00a7c40\u00a77/432");

    const midArmor = encodeSlotPayload("Head", {
      typeId: "minecraft:netherite_helmet",
      current: 244,
      max: 407,
    });
    assert.equal(midArmor, "!dvH:H5\u00a7fNeth. Helmet\n\u00a7e244\u00a77/407");

    const warnBoots = encodeSlotPayload("Feet", {
      typeId: "minecraft:iron_boots",
      current: 60,
      max: 195,
    });
    assert.equal(warnBoots, "!dvB:B3\u00a7fIron Boots\n\u00a7660\u00a77/195");
  });

  it("diffs, deduplicates, cancels reverted updates, and flushes 1 slot per tick in FIFO order", () => {
    const state = new PlayerDurabilityState();
    assert.equal(state.hasPending(), false);

    state.updateSlot("Head", "!dvH:H8\u00a7fNeth. Helmet\n\u00a7a360\u00a77/407", 4);
    state.updateSlot("Chest", "!dvC:C8\u00a7fNeth. Chest\n\u00a7a520\u00a77/592", 4);
    state.updateSlot("Legs", "!dvL:L8\u00a7fNeth. Legs\n\u00a7a490\u00a77/555", 4);
    state.updateSlot("Feet", "!dvB:B8\u00a7fNeth. Boots\n\u00a7a425\u00a77/481", 4);
    state.updateSlot("Head", "!dvH:H8\u00a7fNeth. Helmet\n\u00a7a359\u00a77/407", 4);
    assert.equal(state.queue.length, 4);

    assert.deepEqual(state.shiftNext(), {
      slotKey: "Head",
      payload: "!dvH:H8\u00a7fNeth. Helmet\n\u00a7a359\u00a77/407",
    });
    assert.deepEqual(state.shiftNext(), {
      slotKey: "Chest",
      payload: "!dvC:C8\u00a7fNeth. Chest\n\u00a7a520\u00a77/592",
    });
    assert.deepEqual(state.shiftNext(), {
      slotKey: "Legs",
      payload: "!dvL:L8\u00a7fNeth. Legs\n\u00a7a490\u00a77/555",
    });
    assert.deepEqual(state.shiftNext(), {
      slotKey: "Feet",
      payload: "!dvB:B8\u00a7fNeth. Boots\n\u00a7a425\u00a77/481",
    });
    assert.equal(state.shiftNext(), null);

    assert.equal(state.updateSlot("Head", "!dvH:H8\u00a7fNeth. Helmet\n\u00a7a359\u00a77/407", 8), false);
    assert.equal(state.updateSlot("Head", "!dvH:H8\u00a7fNeth. Helmet\n\u00a7a358\u00a77/407", 8), true);
    assert.equal(state.updateSlot("Head", "!dvH:H8\u00a7fNeth. Helmet\n\u00a7a359\u00a77/407", 8), false);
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
            nameTag: spec.nameTag ?? "",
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
    assert.equal(titles[0].text, "!dvO:S8\u00a7fShield\n\u00a7a300\u00a77/336");
    assert.deepEqual(titles[0].opts, { stayDuration: 8, fadeInDuration: 0, fadeOutDuration: 0 });
    assert.equal(titles[1].text, "!dvM:P8\u00a7fDia. Pickaxe\n\u00a7a1500\u00a77/1561");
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
      "!dvO:S8\u00a7fShield\n\u00a7a300\u00a77/336",
      "!dvM:P8\u00a7fDia. Pickaxe\n\u00a7a1500\u00a77/1561",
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
