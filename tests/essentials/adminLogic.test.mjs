import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  HELP_DOCS,
  HELP_TOPIC_ENUM_VALUES,
  MAX_GIVE_AMOUNT,
  MAX_GIVE_STACKS,
  formatCommandHelp,
  formatHelpOverview,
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
});
