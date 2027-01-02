import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  BAR_CODE_CHARS,
  FLUSH_INTERVAL_TICKS,
  GENERIC_ICON_TEXTURE,
  ICON_TAG_BY_KEY,
  POLL_INTERVAL_TICKS,
  PlayerDurabilityState,
  RESYNC_BURST_TICKS,
  RESYNC_HEARTBEAT_INTERVAL_TICKS,
  RESYNC_IDLE_TIMEOUT_TICKS,
  RESYNC_INTERVAL_TICKS,
  SHIELD_ICON_TEXTURE,
  SLOT_SPECS,
  SLOT_TAG_BY_KEY,
  SPAWN_REHYDRATE_DELAY_TICKS,
  TITLE_DISPLAY_OPTIONS,
  computeBarCode,
  createDurabilityRuntime,
  encodeSlotIconPayload,
  encodeSlotPayload,
  isShieldTypeId,
  readEquipmentSlotDurability,
  resolveDurabilityColorCode,
  resolveItemTexturePath,
} from "../../packs/durability-viewer/bp/scripts/core/durabilityLogic.js";

describe("durability-viewer core/durabilityLogic.js — dual-channel icon & durability payloads, resync & FIFO queue", () => {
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

  it("quantizes 13-step vanilla bar codes into 'A'..'M' and resolves vanilla \\u00a7 color codes", () => {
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

    assert.equal(resolveDurabilityColorCode(100, 100), "\u00a7a");
    assert.equal(resolveDurabilityColorCode(75, 100), "\u00a7a");
    assert.equal(resolveDurabilityColorCode(74, 100), "\u00a7e");
    assert.equal(resolveDurabilityColorCode(50, 100), "\u00a7e");
    assert.equal(resolveDurabilityColorCode(49, 100), "\u00a76");
    assert.equal(resolveDurabilityColorCode(25, 100), "\u00a76");
    assert.equal(resolveDurabilityColorCode(24, 100), "\u00a7c");
    assert.equal(resolveDurabilityColorCode(0, 100), "\u00a7c");
    assert.equal(resolveDurabilityColorCode(10, 0), "\u00a7c");
  });

  it("enforces Offhand shield-only filtering in isShieldTypeId, readEquipmentSlotDurability, encodeSlotPayload, and encodeSlotIconPayload", () => {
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
      encodeSlotIconPayload("Offhand", { typeId: "minecraft:diamond_sword", current: 1000, max: 1561 }),
      "",
    );
    assert.equal(
      encodeSlotPayload("Offhand", { typeId: "minecraft:shield", current: 300, max: 336 }),
      "!dvO:L\u00a7a300\u00a77/336",
    );
    assert.equal(
      encodeSlotIconPayload("Offhand", { typeId: "minecraft:shield", current: 300, max: 336 }),
      "!dvU:textures/durability_viewer/icon_shield",
    );
    assert.ok(readEquipmentSlotDurability(equippable, "Mainhand", "Mainhand") !== null);
  });

  it("encodes all 6 slots with 6-byte ASCII prefix + \\u00a7 tail durability and sibling 5-byte !dv[U-Z]: icon payloads", () => {
    assert.equal(SLOT_SPECS.length, 6);
    assert.deepEqual(SLOT_TAG_BY_KEY, {
      Offhand: "!dvO:",
      Mainhand: "!dvM:",
      Head: "!dvH:",
      Chest: "!dvC:",
      Legs: "!dvL:",
      Feet: "!dvB:",
    });
    assert.deepEqual(ICON_TAG_BY_KEY, {
      Offhand: "!dvU:",
      Mainhand: "!dvV:",
      Head: "!dvW:",
      Chest: "!dvX:",
      Legs: "!dvY:",
      Feet: "!dvZ:",
    });
    assert.deepEqual(
      SLOT_SPECS.map((s) => ({ key: s.key, tag: s.tag, iconTag: s.iconTag })),
      [
        { key: "Offhand", tag: "!dvO:", iconTag: "!dvU:" },
        { key: "Mainhand", tag: "!dvM:", iconTag: "!dvV:" },
        { key: "Head", tag: "!dvH:", iconTag: "!dvW:" },
        { key: "Chest", tag: "!dvC:", iconTag: "!dvX:" },
        { key: "Legs", tag: "!dvL:", iconTag: "!dvY:" },
        { key: "Feet", tag: "!dvB:", iconTag: "!dvZ:" },
      ],
    );

    assert.equal(encodeSlotPayload("Offhand", null), "!dvO:0");
    assert.equal(encodeSlotPayload("Mainhand", { typeId: "minecraft:stone", current: 0, max: 0 }), "!dvM:0");
    assert.equal(encodeSlotPayload("Unknown", { typeId: "minecraft:diamond_sword", current: 10, max: 10 }), "");
    assert.equal(encodeSlotIconPayload("Offhand", null), "");
    assert.equal(encodeSlotIconPayload("Mainhand", { typeId: "minecraft:stone", current: 0, max: 0 }), "");
    assert.equal(encodeSlotIconPayload("Unknown", { typeId: "minecraft:diamond_sword", current: 10, max: 10 }), "");

    const sword = encodeSlotPayload("Mainhand", {
      typeId: "minecraft:diamond_sword",
      current: 1561,
      max: 1561,
    });
    assert.equal(sword, "!dvM:M\u00a7a1561\u00a77/1561");
    assert.equal(sword.slice(0, 5), "!dvM:");
    assert.equal(sword.slice(5, 6), "M");
    assert.equal(sword.slice(6), "\u00a7a1561\u00a77/1561");
    assert.equal(
      encodeSlotIconPayload("Mainhand", { typeId: "minecraft:diamond_sword", current: 1561, max: 1561 }),
      "!dvV:textures/items/diamond_sword",
    );

    const brokenElytra = encodeSlotPayload("Chest", {
      typeId: "minecraft:elytra",
      current: 1,
      max: 432,
    });
    assert.equal(brokenElytra, "!dvC:A\u00a7c1\u00a77/432");
    assert.equal(brokenElytra.slice(5, 6), "A");
    assert.equal(brokenElytra.slice(6), "\u00a7c1\u00a77/432");
    assert.equal(
      encodeSlotIconPayload("Chest", { typeId: "minecraft:elytra", current: 1, max: 432 }),
      "!dvX:textures/items/broken_elytra",
    );

    const midArmor = encodeSlotPayload("Head", {
      typeId: "minecraft:netherite_helmet",
      current: 244,
      max: 407,
    });
    assert.equal(midArmor, "!dvH:H\u00a7e244\u00a77/407");
    assert.equal(midArmor.slice(5, 6), "H");
    assert.equal(midArmor.slice(6), "\u00a7e244\u00a77/407");
    assert.equal(
      encodeSlotIconPayload("Head", { typeId: "minecraft:netherite_helmet", current: 244, max: 407 }),
      "!dvW:textures/items/netherite_helmet",
    );

    const warnBoots = encodeSlotPayload("Feet", {
      typeId: "minecraft:golden_boots",
      current: 30,
      max: 91,
    });
    assert.equal(warnBoots, "!dvB:E\u00a7630\u00a77/91");
    assert.equal(warnBoots.slice(5, 6), "E");
    assert.equal(warnBoots.slice(6), "\u00a7630\u00a77/91");
    assert.equal(
      encodeSlotIconPayload("Feet", { typeId: "minecraft:golden_boots", current: 30, max: 91 }),
      "!dvZ:textures/items/gold_boots",
    );

    const customBladeIcon = encodeSlotIconPayload("Mainhand", {
      typeId: "custom:mega_blade",
      current: 12345,
      max: 99999,
    });
    assert.equal(customBladeIcon, `!dvV:${GENERIC_ICON_TEXTURE}`);

    // Strictly 6 pure 7-bit ASCII bytes [0..5] before first \u00a7 so %.5s and %.6s never split UTF-8
    for (const payload of [sword, brokenElytra, midArmor, warnBoots]) {
      const prefix6 = payload.slice(0, 6);
      assert.equal(Buffer.byteLength(prefix6, "utf8"), 6);
      assert.equal(
        [...prefix6].every((ch) => ch.charCodeAt(0) >= 0x20 && ch.charCodeAt(0) <= 0x7e),
        true,
        `expected pure 7-bit ASCII 6-byte prefix, got "${prefix6}"`,
      );
      assert.equal(payload.charCodeAt(6), 0x00a7);
    }

    // All icon payloads are strictly 7-bit ASCII with 5-byte !dv[U-Z]: prefix
    for (const iconPayload of [
      encodeSlotIconPayload("Offhand", { typeId: "minecraft:shield", current: 300, max: 336 }),
      encodeSlotIconPayload("Mainhand", { typeId: "minecraft:diamond_spear", current: 1561, max: 1561 }),
      encodeSlotIconPayload("Legs", { typeId: "minecraft:netherite_leggings", current: 555, max: 555 }),
      customBladeIcon,
    ]) {
      assert.match(iconPayload.slice(0, 5), /^!dv[U-Z]:$/);
      assert.equal(
        [...iconPayload].every((ch) => ch.charCodeAt(0) >= 0x20 && ch.charCodeAt(0) <= 0x7e),
        true,
        `expected pure 7-bit ASCII icon payload, got "${iconPayload}"`,
      );
    }
  });

  it("diffs, deduplicates, cancels reverted updates, and flushes 1 slot per tick in FIFO order", () => {
    const state = new PlayerDurabilityState();
    assert.equal(state.hasPending(), false);

    state.updateSlot("Head", "!dvH:L\u00a7a360\u00a77/407", 4);
    state.updateSlot("Chest", "!dvC:L\u00a7a520\u00a77/592", 4);
    state.updateSlot("Legs", "!dvL:L\u00a7a490\u00a77/555", 4);
    state.updateSlot("Feet", "!dvB:L\u00a7a425\u00a77/481", 4);
    state.updateSlot("Head", "!dvH:L\u00a7a359\u00a77/407", 4);
    assert.equal(state.queue.length, 4);

    assert.deepEqual(state.shiftNext(), {
      slotKey: "Head",
      payload: "!dvH:L\u00a7a359\u00a77/407",
    });
    assert.deepEqual(state.shiftNext(), {
      slotKey: "Chest",
      payload: "!dvC:L\u00a7a520\u00a77/592",
    });
    assert.deepEqual(state.shiftNext(), {
      slotKey: "Legs",
      payload: "!dvL:L\u00a7a490\u00a77/555",
    });
    assert.deepEqual(state.shiftNext(), {
      slotKey: "Feet",
      payload: "!dvB:L\u00a7a425\u00a77/481",
    });
    assert.equal(state.shiftNext(), null);

    assert.equal(state.updateSlot("Head", "!dvH:L\u00a7a359\u00a77/407", 8), false);
    assert.equal(state.updateSlot("Head", "!dvH:L\u00a7a358\u00a77/407", 8), true);
    assert.equal(state.updateSlot("Head", "!dvH:L\u00a7a359\u00a77/407", 8), false);
    assert.equal(state.hasPending(), false);
  });

  it("enqueues icon before durability, sends 0 extra icon titles on durability loss, resyncs during lifecycle bursts, and emits 0 titles when empty idle", () => {
    assert.equal(FLUSH_INTERVAL_TICKS, 4);
    assert.equal(SPAWN_REHYDRATE_DELAY_TICKS, 40);
    assert.equal(RESYNC_INTERVAL_TICKS, 8);
    assert.equal(RESYNC_IDLE_TIMEOUT_TICKS, 120);
    assert.equal(RESYNC_BURST_TICKS, 96);
    assert.equal(RESYNC_HEARTBEAT_INTERVAL_TICKS, 160);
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
      blockContainerClosed: [],
      entityContainerClosed: [],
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
      typeId: "minecraft:player",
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
        blockContainerClosed: { subscribe: (fn) => listeners.blockContainerClosed.push(fn) },
        entityContainerClosed: { subscribe: (fn) => listeners.entityContainerClosed.push(fn) },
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

    // Player joins via playerSpawn: queues 2 icons before their durability payloads + 4 empty armor slots = 8
    // and opens a 96-tick resync burst window.
    players = [player];
    systemApi.currentTick = 4;
    listeners.playerSpawn[0]({ player });
    assert.equal(runtime.isFlushRunning(), true);
    assert.equal(intervals.get(runtime.getFlushIntervalId()).ticks, FLUSH_INTERVAL_TICKS);
    assert.equal(runtime.rehydrateTimers.size, 1);
    const joinTimerId = runtime.rehydrateTimers.get("p1");
    assert.equal(timeouts.get(joinTimerId).ticks, SPAWN_REHYDRATE_DELAY_TICKS);

    // While diff queue is active, resyncTick must not interleave
    systemApi.currentTick = 8;
    runtime.resyncTick();
    assert.equal(titles.length, 0);

    for (let t = 0; t < 8; t++) {
      systemApi.currentTick += FLUSH_INTERVAL_TICKS;
      runtime.flushOneTick();
    }
    assert.equal(titles.length, 8);
    assert.equal(runtime.isFlushRunning(), false);
    assert.equal(titles[0].text, "!dvU:textures/durability_viewer/icon_shield");
    assert.deepEqual(titles[0].opts, { stayDuration: 8, fadeInDuration: 0, fadeOutDuration: 0 });
    assert.equal(titles[1].text, "!dvO:L\u00a7a300\u00a77/336");
    assert.equal(titles[2].text, "!dvV:textures/items/diamond_pickaxe");
    assert.equal(titles[3].text, "!dvM:M\u00a7a1500\u00a77/1561");
    assert.equal(titles[4].text, "!dvH:0");
    assert.equal(titles[5].text, "!dvC:0");
    assert.equal(titles[6].text, "!dvL:0");
    assert.equal(titles[7].text, "!dvB:0");

    // Durability loss without texture change sends ONLY the durability title (0 duplicate icon titles)
    equipment.Mainhand = { typeId: "minecraft:diamond_pickaxe", current: 1499, max: 1561 };
    systemApi.currentTick += POLL_INTERVAL_TICKS;
    const beforeDurLoss = titles.length;
    runtime.pollAllPlayers();
    assert.equal(runtime.isFlushRunning(), true);
    while (runtime.isFlushRunning()) {
      systemApi.currentTick += FLUSH_INTERVAL_TICKS;
      runtime.flushOneTick();
    }
    assert.equal(titles.length, beforeDurLoss + 1);
    assert.equal(titles[titles.length - 1].text, "!dvM:M\u00a7a1499\u00a77/1561");

    // During an active 96-tick burst (e.g. after container close), round-robin resync cycles all 8 active channels
    listeners.blockContainerClosed[0]({ closeSource: { entity: player } });
    const resyncPayloads = [];
    for (let r = 0; r < 8; r++) {
      systemApi.currentTick += RESYNC_INTERVAL_TICKS;
      const before = titles.length;
      runtime.resyncTick();
      assert.equal(titles.length, before + 1);
      resyncPayloads.push(titles[titles.length - 1].text);
    }
    assert.deepEqual(resyncPayloads, [
      "!dvU:textures/durability_viewer/icon_shield",
      "!dvO:L\u00a7a300\u00a77/336",
      "!dvV:textures/items/diamond_pickaxe",
      "!dvM:M\u00a7a1499\u00a77/1561",
      "!dvH:0",
      "!dvC:0",
      "!dvL:0",
      "!dvB:0",
    ]);

    // Unequipping all items (including putting a non-shield durable item in Offhand) clears HUD with 0 icon titles
    equipment.Offhand = { typeId: "minecraft:flint_and_steel", current: 64, max: 64 };
    equipment.Mainhand = null;
    systemApi.currentTick += POLL_INTERVAL_TICKS;
    const unequipTick = systemApi.currentTick;
    const beforeUnequip = titles.length;
    runtime.pollAllPlayers();
    assert.equal(runtime.isFlushRunning(), true);
    while (runtime.isFlushRunning()) {
      systemApi.currentTick += FLUSH_INTERVAL_TICKS;
      runtime.flushOneTick();
    }
    assert.equal(titles.length, beforeUnequip + 2);
    assert.equal(titles[titles.length - 2].text, "!dvO:0");
    assert.equal(titles[titles.length - 1].text, "!dvM:0");

    // Beyond the burst window with all 6 slots empty -> ZERO setTitle calls
    systemApi.currentTick = unequipTick + RESYNC_BURST_TICKS + 1;
    const beforeIdleResync = titles.length;
    runtime.resyncTick();
    systemApi.currentTick += RESYNC_INTERVAL_TICKS;
    runtime.resyncTick();
    assert.equal(titles.length, beforeIdleResync);

    // Fire 40-tick delayed re-hydrate callback -> resets & re-queues all active channels
    equipment.Offhand = { typeId: "minecraft:shield", current: 300, max: 336 };
    const beforeDelayed = titles.length;
    timeouts.get(joinTimerId).fn();
    assert.equal(runtime.rehydrateTimers.size, 0);
    assert.equal(runtime.isFlushRunning(), true);
    systemApi.currentTick += FLUSH_INTERVAL_TICKS;
    runtime.flushOneTick();
    assert.equal(titles.length, beforeDelayed + 1);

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

  it("limits post-burst equipped idle resync to slow 160-tick heartbeat (<= 2 titles over 200 idle ticks)", () => {
    const listeners = {
      playerSpawn: [],
      playerDimensionChange: [],
      blockContainerClosed: [],
      entityContainerClosed: [],
      playerLeave: [],
    };
    let nextHandle = 1;
    const systemApi = {
      currentTick: 0,
      runInterval: () => nextHandle++,
      runTimeout: () => nextHandle++,
      clearRun: () => {},
    };
    const titles = [];
    const equipment = {
      Offhand: null,
      Mainhand: { typeId: "minecraft:diamond_pickaxe", current: 1561, max: 1561 },
      Head: { typeId: "minecraft:netherite_helmet", current: 407, max: 407 },
      Chest: { typeId: "minecraft:netherite_chestplate", current: 592, max: 592 },
      Legs: { typeId: "minecraft:netherite_leggings", current: 555, max: 555 },
      Feet: { typeId: "minecraft:netherite_boots", current: 481, max: 481 },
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
      id: "p-idle",
      typeId: "minecraft:player",
      isValid: true,
      getComponent: (id) =>
        id === "minecraft:equippable"
          ? { getEquipment: (slot) => makeItem(equipment[slot]) }
          : null,
      onScreenDisplay: {
        setTitle(text) {
          titles.push({ tick: systemApi.currentTick, text });
        },
      },
    };
    const worldApi = {
      getAllPlayers: () => [player],
      afterEvents: {
        playerSpawn: { subscribe: (fn) => listeners.playerSpawn.push(fn) },
        playerDimensionChange: { subscribe: (fn) => listeners.playerDimensionChange.push(fn) },
        blockContainerClosed: { subscribe: (fn) => listeners.blockContainerClosed.push(fn) },
        entityContainerClosed: { subscribe: (fn) => listeners.entityContainerClosed.push(fn) },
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

    // Spawn at tick 0 -> 96-tick burst -> drain initial queue (11 titles: 5 icons + 6 durability slots)
    listeners.playerSpawn[0]({ player });
    while (runtime.isFlushRunning()) {
      systemApi.currentTick += FLUSH_INTERVAL_TICKS;
      runtime.flushOneTick();
    }
    // Advance past the 96-tick burst window
    systemApi.currentTick = RESYNC_BURST_TICKS + RESYNC_INTERVAL_TICKS;
    const titlesBeforeIdle = titles.length;

    // Simulate 200 idle ticks with resyncTick every 8 ticks
    for (let elapsed = 0; elapsed < 200; elapsed += RESYNC_INTERVAL_TICKS) {
      runtime.resyncTick();
      systemApi.currentTick += RESYNC_INTERVAL_TICKS;
    }

    const idleTitlesSent = titles.length - titlesBeforeIdle;
    assert.ok(
      idleTitlesSent <= 2,
      `expected <= 2 heartbeat setTitle calls over 200 post-burst idle ticks, got ${idleTitlesSent}`,
    );
    assert.ok(
      idleTitlesSent >= 1,
      `expected at least 1 equipped recovery heartbeat over 200 idle ticks, got ${idleTitlesSent}`,
    );
  });

  it("does NOT trigger a 96-tick resync burst on continuous Mainhand durability loss (1561 -> 1560 -> 1559)", () => {
    let nextHandle = 1;
    const systemApi = {
      currentTick: 100,
      runInterval: () => nextHandle++,
      runTimeout: () => nextHandle++,
      clearRun: () => {},
    };
    const titles = [];
    const equipment = {
      Offhand: null,
      Mainhand: { typeId: "minecraft:diamond_pickaxe", current: 1561, max: 1561 },
      Head: { typeId: "minecraft:diamond_helmet", current: 363, max: 363 },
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
      id: "p-mine",
      typeId: "minecraft:player",
      isValid: true,
      getComponent: (id) =>
        id === "minecraft:equippable"
          ? { getEquipment: (slot) => makeItem(equipment[slot]) }
          : null,
      onScreenDisplay: {
        setTitle(text) {
          titles.push(text);
        },
      },
    };
    const worldApi = {
      getAllPlayers: () => [player],
      afterEvents: {
        playerSpawn: { subscribe: () => {} },
        playerDimensionChange: { subscribe: () => {} },
        blockContainerClosed: { subscribe: () => {} },
        entityContainerClosed: { subscribe: () => {} },
        playerLeave: { subscribe: () => {} },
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

    // Initial poll + drain (outside any burst window)
    runtime.pollAllPlayers();
    while (runtime.isFlushRunning()) {
      systemApi.currentTick += FLUSH_INTERVAL_TICKS;
      runtime.flushOneTick();
    }

    const state = runtime.playerStates.get("p-mine");
    assert.equal(state.burstUntilTick, -Infinity);

    // Mine two blocks: 1561 -> 1560 -> 1559
    for (const nextDur of [1560, 1559]) {
      equipment.Mainhand = { typeId: "minecraft:diamond_pickaxe", current: nextDur, max: 1561 };
      systemApi.currentTick += POLL_INTERVAL_TICKS;
      const before = titles.length;
      runtime.pollAllPlayers();
      while (runtime.isFlushRunning()) {
        systemApi.currentTick += FLUSH_INTERVAL_TICKS;
        runtime.flushOneTick();
      }
      assert.equal(titles.length, before + 1);
      assert.equal(titles[titles.length - 1], `!dvM:M\u00a7a${nextDur}\u00a77/1561`);
      assert.equal(state.burstUntilTick, -Infinity, "normal durability loss must NOT open a burst window");

      // Immediate resyncTick 8 ticks later must emit 0 titles
      systemApi.currentTick += RESYNC_INTERVAL_TICKS;
      const beforeResync = titles.length;
      runtime.resyncTick();
      assert.equal(titles.length, beforeResync);
    }
  });

  it("triggers immediate poll and 96-tick burst on blockContainerClosed and entityContainerClosed without clearing lastSent", () => {
    const listeners = {
      blockContainerClosed: [],
      entityContainerClosed: [],
    };
    let nextHandle = 1;
    const systemApi = {
      currentTick: 200,
      runInterval: () => nextHandle++,
      runTimeout: () => nextHandle++,
      clearRun: () => {},
    };
    const titles = [];
    const equipment = {
      Offhand: null,
      Mainhand: { typeId: "minecraft:diamond_sword", current: 1500, max: 1561 },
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
      id: "p-chest",
      typeId: "minecraft:player",
      isValid: true,
      getComponent: (id) =>
        id === "minecraft:equippable"
          ? { getEquipment: (slot) => makeItem(equipment[slot]) }
          : null,
      onScreenDisplay: {
        setTitle(text) {
          titles.push(text);
        },
      },
    };
    const worldApi = {
      getAllPlayers: () => [player],
      afterEvents: {
        playerSpawn: { subscribe: () => {} },
        playerDimensionChange: { subscribe: () => {} },
        blockContainerClosed: { subscribe: (fn) => listeners.blockContainerClosed.push(fn) },
        entityContainerClosed: { subscribe: (fn) => listeners.entityContainerClosed.push(fn) },
        playerLeave: { subscribe: () => {} },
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

    runtime.pollAllPlayers();
    while (runtime.isFlushRunning()) {
      systemApi.currentTick += FLUSH_INTERVAL_TICKS;
      runtime.flushOneTick();
    }
    const state = runtime.playerStates.get("p-chest");
    const lastSentSizeBefore = state.lastSent.size;
    assert.ok(lastSentSizeBefore >= 7);

    // Equip helmet inside chest and close block container -> immediate poll + 96-tick burst, lastSent preserved
    equipment.Head = { typeId: "minecraft:iron_helmet", current: 165, max: 165 };
    systemApi.currentTick = 300;
    listeners.blockContainerClosed[0]({ closeSource: { entity: player } });
    assert.equal(state.lastSent.size, lastSentSizeBefore, "blockContainerClosed must not wipe lastSent");
    assert.equal(state.burstUntilTick, 300 + RESYNC_BURST_TICKS);
    assert.equal(runtime.isFlushRunning(), true);
    while (runtime.isFlushRunning()) {
      systemApi.currentTick += FLUSH_INTERVAL_TICKS;
      runtime.flushOneTick();
    }

    // Non-player entity closing container is safely ignored
    listeners.entityContainerClosed[0]({
      closeSource: { entity: { id: "m1", typeId: "minecraft:villager", isValid: true, getComponent: () => null } },
    });
    assert.equal(runtime.playerStates.has("m1"), false);

    // Player closing entity container (e.g. chest minecart) extends burst without clearing lastSent
    systemApi.currentTick = 500;
    const sizeBeforeEntityClose = state.lastSent.size;
    listeners.entityContainerClosed[0]({ closeSource: { entity: player } });
    assert.equal(state.lastSent.size, sizeBeforeEntityClose);
    assert.equal(state.burstUntilTick, 500 + RESYNC_BURST_TICKS);
  });

  it("emits strictly 0 setTitle calls for an all-empty player after the burst/clear window ends", () => {
    const listeners = { playerSpawn: [] };
    let nextHandle = 1;
    const systemApi = {
      currentTick: 0,
      runInterval: () => nextHandle++,
      runTimeout: () => nextHandle++,
      clearRun: () => {},
    };
    const titles = [];
    const player = {
      id: "p-empty",
      typeId: "minecraft:player",
      isValid: true,
      getComponent: (id) =>
        id === "minecraft:equippable" ? { getEquipment: () => null } : null,
      onScreenDisplay: {
        setTitle(text) {
          titles.push(text);
        },
      },
    };
    const worldApi = {
      getAllPlayers: () => [player],
      afterEvents: {
        playerSpawn: { subscribe: (fn) => listeners.playerSpawn.push(fn) },
        playerDimensionChange: { subscribe: () => {} },
        blockContainerClosed: { subscribe: () => {} },
        entityContainerClosed: { subscribe: () => {} },
        playerLeave: { subscribe: () => {} },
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

    listeners.playerSpawn[0]({ player });
    while (runtime.isFlushRunning()) {
      systemApi.currentTick += FLUSH_INTERVAL_TICKS;
      runtime.flushOneTick();
    }

    // Advance past burst window and simulate 400 idle ticks (well past 160-tick heartbeat)
    systemApi.currentTick = RESYNC_BURST_TICKS + RESYNC_INTERVAL_TICKS;
    const beforeIdle = titles.length;
    for (let elapsed = 0; elapsed < 400; elapsed += RESYNC_INTERVAL_TICKS) {
      runtime.resyncTick();
      systemApi.currentTick += RESYNC_INTERVAL_TICKS;
    }
    assert.equal(titles.length, beforeIdle, "all-empty player must emit strictly 0 setTitle calls after burst ends");
  });

  it("isolates throwing Bedrock 26.70 ItemStack getters and mid-tick invalid players without aborting other players", () => {
    const throwingTypeItem = {
      get typeId() {
        throw new Error("ItemStack removed");
      },
      getComponent: () => null,
    };
    const throwingDurItem = {
      typeId: "minecraft:diamond_sword",
      getComponent: () => ({
        get maxDurability() {
          throw new Error("Component invalidated");
        },
        get damage() {
          return 0;
        },
      }),
    };
    assert.equal(
      readEquipmentSlotDurability({ getEquipment: () => throwingTypeItem }, "Mainhand", "Mainhand"),
      null,
    );
    assert.equal(
      readEquipmentSlotDurability({ getEquipment: () => throwingDurItem }, "Mainhand", "Mainhand"),
      null,
    );

    const titles = [];
    const badPlayer = {
      isValid: true,
      get id() {
        throw new Error("Player disconnected mid-tick");
      },
      getComponent: () => ({ getEquipment: () => null }),
    };
    const goodPlayer = {
      id: "p-good",
      typeId: "minecraft:player",
      isValid: true,
      getComponent: (id) =>
        id === "minecraft:equippable"
          ? {
              getEquipment: (slot) =>
                slot === "Mainhand"
                  ? {
                      typeId: "minecraft:iron_pickaxe",
                      getComponent: () => ({ maxDurability: 250, damage: 10 }),
                    }
                  : null,
            }
          : null,
      onScreenDisplay: {
        setTitle(text) {
          titles.push(text);
        },
      },
    };

    let nextHandle = 1;
    const systemApi = {
      currentTick: 10,
      runInterval: () => nextHandle++,
      runTimeout: () => nextHandle++,
      clearRun: () => {},
    };
    const worldApi = {
      getAllPlayers: () => [badPlayer, goodPlayer],
      afterEvents: {
        playerSpawn: { subscribe: () => {} },
        playerDimensionChange: { subscribe: () => {} },
        blockContainerClosed: { subscribe: () => {} },
        entityContainerClosed: { subscribe: () => {} },
        playerLeave: { subscribe: () => {} },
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

    assert.doesNotThrow(() => runtime.pollAllPlayers());
    assert.equal(runtime.isFlushRunning(), true);
    assert.doesNotThrow(() => runtime.flushOneTick());
    assert.equal(titles.length, 1, "goodPlayer must still receive durability titles despite badPlayer throwing");
    assert.doesNotThrow(() => runtime.resyncTick());
  });
});
