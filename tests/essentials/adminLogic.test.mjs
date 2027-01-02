import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  HELP_DOCS,
  HELP_TOPIC_ENUM_VALUES,
  MAX_GIVE_AMOUNT,
  MAX_GIVE_STACKS,
  formatCommandHelp,
  formatHelpOverview,
  giveStacksToContainer,
  isBlockedGiveItem,
  parseGameModeArg,
  parseGiveAmount,
  parseTimeCommand,
  parseToggleArg,
  parseWeatherCommand,
  splitItemStacks,
} from "../../packs/essentials/bp/scripts/logic/adminLogic.js";

describe("essentials/adminLogic", () => {
  it("parses gamemode aliases, numeric shorthands, and help", () => {
    assert.deepEqual(parseGameModeArg("survival"), { ok: true, help: false, mode: "Survival", label: "Survival" });
    assert.deepEqual(parseGameModeArg("s"), { ok: true, help: false, mode: "Survival", label: "Survival" });
    assert.deepEqual(parseGameModeArg("0"), { ok: true, help: false, mode: "Survival", label: "Survival" });
    assert.deepEqual(parseGameModeArg("c"), { ok: true, help: false, mode: "Creative", label: "Creative" });
    assert.deepEqual(parseGameModeArg("1"), { ok: true, help: false, mode: "Creative", label: "Creative" });
    assert.deepEqual(parseGameModeArg("a"), { ok: true, help: false, mode: "Adventure", label: "Adventure" });
    assert.deepEqual(parseGameModeArg("2"), { ok: true, help: false, mode: "Adventure", label: "Adventure" });
    assert.deepEqual(parseGameModeArg("sp"), { ok: true, help: false, mode: "Spectator", label: "Spectator" });
    assert.deepEqual(parseGameModeArg("help"), { ok: true, help: true });
    assert.equal(parseGameModeArg("godmode").ok, false);
  });

  it("parses time presets, set/add/query, and help", () => {
    assert.deepEqual(parseTimeCommand("day"), { ok: true, kind: "set", ticks: 1000, label: "day" });
    assert.deepEqual(parseTimeCommand("midnight"), { ok: true, kind: "set", ticks: 18000, label: "midnight" });
    assert.deepEqual(parseTimeCommand("set", 6000), { ok: true, kind: "set", ticks: 6000, label: "6000" });
    assert.deepEqual(parseTimeCommand("add", 1500), { ok: true, kind: "add", ticks: 1500 });
    assert.deepEqual(parseTimeCommand("query"), { ok: true, kind: "query" });
    assert.deepEqual(parseTimeCommand("help"), { ok: true, kind: "help" });
    assert.equal(parseTimeCommand("set", -5).ok, false);
    assert.equal(parseTimeCommand("add", 0).ok, false);
    assert.equal(parseTimeCommand("bogus").ok, false);
  });

  it("parses weather types, optional duration bounds, and help", () => {
    assert.deepEqual(parseWeatherCommand("clear"), {
      ok: true,
      kind: "set",
      weather: "Clear",
      label: "Clear",
      duration: undefined,
    });
    assert.deepEqual(parseWeatherCommand("rain", 6000), {
      ok: true,
      kind: "set",
      weather: "Rain",
      label: "Rain",
      duration: 6000,
    });
    assert.deepEqual(parseWeatherCommand("thunder", 0), {
      ok: true,
      kind: "set",
      weather: "Thunder",
      label: "Thunder",
      duration: 0,
    });
    assert.deepEqual(parseWeatherCommand("help"), { ok: true, kind: "help" });
    assert.equal(parseWeatherCommand("rain", -1).ok, false);
    assert.equal(parseWeatherCommand("snow").ok, false);
  });

  it("validates give amounts, stack caps, blocked technical/CBE items, and stack splitting", () => {
    assert.equal(MAX_GIVE_STACKS, 36);
    assert.deepEqual(parseGiveAmount(undefined), { ok: true, amount: 1 });
    assert.deepEqual(parseGiveAmount(64), { ok: true, amount: 64 });
    assert.deepEqual(parseGiveAmount(MAX_GIVE_AMOUNT), { ok: true, amount: MAX_GIVE_AMOUNT });
    assert.equal(parseGiveAmount(0).ok, false);
    assert.equal(parseGiveAmount(MAX_GIVE_AMOUNT + 1).ok, false);

    // Unstackable cap: Math.min(2304, 1 * 36) === 36
    assert.equal(Math.min(MAX_GIVE_AMOUNT, 1 * MAX_GIVE_STACKS), 36);

    for (const blocked of [
      "minecraft:command_block",
      "minecraft:chain_command_block",
      "minecraft:repeating_command_block",
      "minecraft:structure_block",
      "minecraft:structure_void",
      "minecraft:jigsaw",
      "minecraft:barrier",
      "minecraft:allow",
      "minecraft:deny",
      "minecraft:border_block",
      "minecraft:bedrock",
      "minecraft:invisible_bedrock",
      "minecraft:debug_stick",
      "minecraft:knowledge_book",
      "minecraft:moving_block",
      "minecraft:piston_arm_collision",
      "minecraft:sticky_piston_arm_collision",
      "minecraft:flowing_water",
      "minecraft:flowing_lava",
      "minecraft:light_block",
      "minecraft:light_block_15",
      "command_block",
      "",
    ]) {
      assert.equal(isBlockedGiveItem(blocked), true, `Expected ${blocked} to be blocked`);
    }

    for (const allowed of ["minecraft:diamond", "minecraft:diamond_sword", "minecraft:torch", "cooked_beef"]) {
      assert.equal(isBlockedGiveItem(allowed), false, `Expected ${allowed} to be allowed`);
    }

    assert.deepEqual(splitItemStacks(130, 64), [64, 64, 2]);
    assert.deepEqual(splitItemStacks(3, 1), [1, 1, 1]);
    assert.deepEqual(splitItemStacks(0, 64), []);
  });

  it("parses toggle enum arguments cleanly", () => {
    assert.deepEqual(parseToggleArg(undefined), { kind: "status" });
    assert.deepEqual(parseToggleArg("status"), { kind: "status" });
    assert.deepEqual(parseToggleArg("help"), { kind: "help" });
    assert.deepEqual(parseToggleArg("on"), { kind: "set", enabled: true });
    assert.deepEqual(parseToggleArg("off"), { kind: "set", enabled: false });
    assert.deepEqual(parseToggleArg("invalid"), { kind: "invalid" });
  });

  it("renders Paradox-style /es:help overview and enforces Operator visibility", () => {
    assert.equal(HELP_TOPIC_ENUM_VALUES.includes("back"), false);
    for (const cmd of ["give", "gamemode", "tp", "tppos", "time", "weather", "heal", "feed", "clear"]) {
      assert.ok(HELP_DOCS[cmd], `Missing HELP_DOCS entry for ${cmd}`);
    }

    const playerOverview = formatHelpOverview(false);
    assert.ok(playerOverview.includes("/es:home"));
    assert.equal(playerOverview.includes("/es:give"), false);

    const opOverview = formatHelpOverview(true);
    assert.ok(opOverview.includes("/es:give"));
    assert.ok(opOverview.includes("/es:tppos"));

    const homeHelp = formatCommandHelp("home", false);
    assert.equal(homeHelp.ok, true);
    assert.ok(homeHelp.message.includes("share"));

    const giveAsPlayer = formatCommandHelp("give", false);
    assert.equal(giveAsPlayer.ok, false);

    const giveAsOp = formatCommandHelp("give", true);
    assert.equal(giveAsOp.ok, true);
    assert.ok(giveAsOp.message.includes("/es:give"));
  });

  it("blocks prototype-key lookups and strips NUL/BiDi from error echoes in admin parsers", () => {
    for (const protoKey of ["toString", "constructor", "prototype", "__proto__", "valueOf"]) {
      assert.equal(parseGameModeArg(protoKey).ok, false);
      assert.equal(parseWeatherCommand(protoKey).ok, false);
      assert.equal(formatCommandHelp(protoKey, true).ok, false);
    }

    const gmErr = parseGameModeArg("bad\u0000\u202emode");
    assert.equal(gmErr.ok, false);
    assert.equal(gmErr.reason.includes("\u0000"), false);
    assert.equal(gmErr.reason.includes("\u202e"), false);

    const wErr = parseWeatherCommand("acid\u202e\u0000rain");
    assert.equal(wErr.ok, false);
    assert.equal(wErr.reason.includes("\u0000"), false);
    assert.equal(wErr.reason.includes("\u202e"), false);

    const hErr = formatCommandHelp("fake\u0000\u2066topic", true);
    assert.equal(hErr.ok, false);
    assert.equal(hErr.message.includes("\u0000"), false);
    assert.equal(hErr.message.includes("\u2066"), false);
  });

  it("handles /es:give addItem() remainders, 0-amount leftovers, and per-stack errors safely", () => {
    const spawned = [];

    // 1. Partial inventory fit: 64 fully fits, next 64 leaves 20, final 10 leaves 10
    let call = 0;
    const res1 = giveStacksToContainer({
      itemId: "minecraft:diamond",
      stackSizes: [64, 64, 10],
      createItemStack: (id, amount) => ({ typeId: id, amount }),
      addItem: (stack) => {
        call += 1;
        if (call === 1) return undefined;
        if (call === 2) return { typeId: stack.typeId, amount: 20 };
        return { typeId: stack.typeId, amount: 10 };
      },
      spawnItem: (rem) => spawned.push(rem),
    });
    assert.deepEqual(res1, {
      addedToInventory: 108,
      droppedAtFeet: 30,
      failed: 0,
      delivered: 138,
    });
    assert.deepEqual(
      spawned.map((s) => s.amount),
      [20, 10],
    );

    // 2. Zero-amount leftover must NEVER be passed to spawnItem
    const zeroSpawned = [];
    const res2 = giveStacksToContainer({
      itemId: "minecraft:torch",
      stackSizes: [16],
      createItemStack: (id, amount) => ({ typeId: id, amount }),
      addItem: () => ({ typeId: "minecraft:torch", amount: 0 }),
      spawnItem: (rem) => zeroSpawned.push(rem),
    });
    assert.deepEqual(res2, {
      addedToInventory: 16,
      droppedAtFeet: 0,
      failed: 0,
      delivered: 16,
    });
    assert.equal(zeroSpawned.length, 0);

    // 3. Per-stack addItem/spawnItem throws are isolated and counted accurately
    const fallbackSpawned = [];
    let idx = 0;
    const res3 = giveStacksToContainer({
      itemId: "minecraft:emerald",
      stackSizes: [32, 32, 16],
      createItemStack: (id, amount) => ({ typeId: id, amount }),
      addItem: (stack) => {
        idx += 1;
        if (idx === 1) throw new Error("transient container error");
        if (idx === 2) return { typeId: stack.typeId, amount: 12 };
        return undefined;
      },
      spawnItem: (rem) => {
        if (rem.amount === 12) throw new Error("chunk unloaded");
        fallbackSpawned.push(rem.amount);
      },
    });
    assert.deepEqual(res3, {
      addedToInventory: 36,
      droppedAtFeet: 32,
      failed: 12,
      delivered: 68,
    });
    assert.deepEqual(fallbackSpawned, [32]);
  });
});
