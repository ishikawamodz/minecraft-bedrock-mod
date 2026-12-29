import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  ICON_CODES,
  POLL_INTERVAL_TICKS,
  PlayerDurabilityState,
  SLOT_SPECS,
  SLOT_TAG_BY_KEY,
  classifyIconCode,
  computeBarBucket,
  createDurabilityRuntime,
  encodeSlotPayload,
  resolveDurabilityColorCode,
} from "../../packs/durability-viewer/bp/scripts/core/durabilityLogic.js";

describe("durability-viewer core/durabilityLogic.js — encoding, icons, buckets & FIFO queue", () => {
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

  it("quantizes bar buckets into '1'..'8' and selects exact durability color codes", () => {
    assert.equal(computeBarBucket(100, 100), "8");
    assert.equal(computeBarBucket(88, 100), "8");
    assert.equal(computeBarBucket(75, 100), "6");
    assert.equal(computeBarBucket(50, 100), "4");
    assert.equal(computeBarBucket(1, 100), "1");
    assert.equal(computeBarBucket(0, 100), "1");
    assert.equal(computeBarBucket(10, 0), "1");

    assert.equal(resolveDurabilityColorCode(75, 100), "\u00a7b");
    assert.equal(resolveDurabilityColorCode(74, 100), "\u00a7a");
    assert.equal(resolveDurabilityColorCode(50, 100), "\u00a7a");
    assert.equal(resolveDurabilityColorCode(49, 100), "\u00a7e");
    assert.equal(resolveDurabilityColorCode(25, 100), "\u00a7e");
    assert.equal(resolveDurabilityColorCode(24, 100), "\u00a7c");
  });

  it("encodes all 6 slots with strict 5-char tags and 7-char fixed prefixes", () => {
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
    assert.equal(sword, "!dvM:W8\u00a7b1561\u00a77/1561");
    assert.equal(sword.slice(0, 5), "!dvM:");
    assert.equal(sword.slice(5, 6), "W");
    assert.equal(sword.slice(6, 7), "8");
    assert.equal(sword.slice(7), "\u00a7b1561\u00a77/1561");

    const lowElytra = encodeSlotPayload("Chest", {
      typeId: "minecraft:elytra",
      current: 40,
      max: 432,
    });
    assert.equal(lowElytra, "!dvC:E1\u00a7c40\u00a77/432");
  });

  it("diffs, deduplicates, cancels reverted updates, and flushes 1 slot per tick in FIFO order", () => {
    const state = new PlayerDurabilityState();
    assert.equal(state.hasPending(), false);

    // Enqueue 4 armor hits simultaneously
    state.updateSlot("Head", "!dvH:H8\u00a7b360\u00a77/363");
    state.updateSlot("Chest", "!dvC:C8\u00a7b520\u00a77/528");
    state.updateSlot("Legs", "!dvL:L8\u00a7b490\u00a77/495");
    state.updateSlot("Feet", "!dvB:B8\u00a7b425\u00a77/429");
    // Re-updating Head before flush updates in-place without duplicating queue entry
    state.updateSlot("Head", "!dvH:H8\u00a7b359\u00a77/363");
    assert.equal(state.queue.length, 4);

    assert.deepEqual(state.shiftNext(), { slotKey: "Head", payload: "!dvH:H8\u00a7b359\u00a77/363" });
    assert.deepEqual(state.shiftNext(), { slotKey: "Chest", payload: "!dvC:C8\u00a7b520\u00a77/528" });
    assert.deepEqual(state.shiftNext(), { slotKey: "Legs", payload: "!dvL:L8\u00a7b490\u00a77/495" });
    assert.deepEqual(state.shiftNext(), { slotKey: "Feet", payload: "!dvB:B8\u00a7b425\u00a77/429" });
    assert.equal(state.shiftNext(), null);

    // Unchanged value does not enqueue
    assert.equal(state.updateSlot("Head", "!dvH:H8\u00a7b359\u00a77/363"), false);

    // Changed then reverted before flush removes itself from queue
    assert.equal(state.updateSlot("Head", "!dvH:H8\u00a7b358\u00a77/363"), true);
    assert.equal(state.updateSlot("Head", "!dvH:H8\u00a7b359\u00a77/363"), false);
    assert.equal(state.hasPending(), false);
  });

  it("runs O(1) idle when empty, polls every 4 ticks, flushes 1 setTitle/tick on demand, and resets on spawn/dim/leave", () => {
    const intervals = new Map();
    let nextHandle = 1;
    const listeners = {
      playerSpawn: [],
      playerDimensionChange: [],
      playerLeave: [],
    };
    const systemApi = {
      runInterval(fn, ticks) {
        const id = nextHandle++;
        intervals.set(id, { fn, ticks });
        return id;
      },
      clearRun(id) {
        intervals.delete(id);
      },
    };

    const titles = [];
    let equipment = {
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
    assert.equal(runtime.isFlushRunning(), false);

    // Empty server: O(1) no-op, flush runner never starts
    runtime.pollAllPlayers();
    assert.equal(runtime.isFlushRunning(), false);
    assert.equal(titles.length, 0);

    // Player joins: poll queues all 6 slots and starts demand-driven 1-tick flush runner
    players = [player];
    runtime.pollAllPlayers();
    assert.equal(runtime.isFlushRunning(), true);

    // Flush 6 ticks -> 1 setTitle per tick, then flush runner auto-stops!
    for (let t = 0; t < 6; t++) {
      runtime.flushOneTick();
    }
    assert.equal(titles.length, 6);
    assert.equal(runtime.isFlushRunning(), false);
    assert.equal(titles[0].text, "!dvO:S8\u00a7b300\u00a77/336");
    assert.deepEqual(titles[0].opts, { stayDuration: 0, fadeInDuration: 0, fadeOutDuration: 0 });
    assert.equal(titles[1].text, "!dvM:P8\u00a7b1500\u00a77/1561");
    assert.equal(titles[2].text, "!dvH:0");

    // Re-poll with zero changes: zero new titles, flush runner stays stopped
    runtime.pollAllPlayers();
    assert.equal(runtime.isFlushRunning(), false);
    assert.equal(titles.length, 6);

    // playerDimensionChange resets cache and immediately re-hydrates
    listeners.playerDimensionChange[0]({ player });
    assert.equal(runtime.isFlushRunning(), true);
    runtime.flushOneTick();
    assert.equal(titles.length, 7);

    // playerLeave cleans up map state and stops flush runner
    listeners.playerLeave[0]({ playerId: "p1" });
    assert.equal(runtime.playerStates.size, 0);
    assert.equal(runtime.isFlushRunning(), false);
  });
});
