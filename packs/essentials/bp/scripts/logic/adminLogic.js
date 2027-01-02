/**
 * Pure admin command parsers, validation helpers, and Paradox-style help system
 * for Essentials v1.2.1.
 *
 * Pure ESM module (zero @minecraft/server imports, strict 7-bit ASCII).
 */

import { PACK_VERSION, PREFIX, sanitizeDisplayText } from "./config.js";

export const MAX_GIVE_AMOUNT = 2304;
export const MAX_GIVE_STACKS = 36;
export const MAX_WEATHER_DURATION_TICKS = 1000000;

export const BLOCKED_GIVE_ITEMS = new Set([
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
]);

/**
 * Returns true if `itemId` is a technical, CBE, or unobtainable item blocked from `/es:give`.
 *
 * @param {unknown} itemId
 * @returns {boolean}
 */
export function isBlockedGiveItem(itemId) {
  if (typeof itemId !== "string") return true;
  const normalized = itemId.trim().toLowerCase();
  if (normalized.length === 0) return true;
  const fullId = normalized.includes(":") ? normalized : `minecraft:${normalized}`;
  if (BLOCKED_GIVE_ITEMS.has(fullId)) return true;
  if (fullId === "minecraft:light_block" || fullId.startsWith("minecraft:light_block_")) {
    return true;
  }
  return false;
}

export const GAMEMODE_ENUM_VALUES = Object.freeze([
  "survival",
  "s",
  "0",
  "creative",
  "c",
  "1",
  "adventure",
  "a",
  "2",
  "spectator",
  "sp",
  "help",
]);

export const TIME_ACTION_ENUM_VALUES = Object.freeze([
  "day",
  "noon",
  "sunset",
  "night",
  "midnight",
  "sunrise",
  "set",
  "add",
  "query",
  "help",
]);

export const WEATHER_ENUM_VALUES = Object.freeze(["clear", "rain", "thunder", "help"]);

export const DIMENSION_ENUM_VALUES = Object.freeze(["overworld", "nether", "the_end"]);

export const TOGGLE_ENUM_VALUES = Object.freeze(["on", "off", "true", "false", "status", "help"]);

export const TIME_PRESETS = Object.freeze({
  day: 1000,
  noon: 6000,
  sunset: 12000,
  night: 13000,
  midnight: 18000,
  sunrise: 23000,
});

const GAMEMODE_ALIASES = Object.freeze({
  survival: Object.freeze({ mode: "Survival", label: "Survival" }),
  s: Object.freeze({ mode: "Survival", label: "Survival" }),
  "0": Object.freeze({ mode: "Survival", label: "Survival" }),
  creative: Object.freeze({ mode: "Creative", label: "Creative" }),
  c: Object.freeze({ mode: "Creative", label: "Creative" }),
  "1": Object.freeze({ mode: "Creative", label: "Creative" }),
  adventure: Object.freeze({ mode: "Adventure", label: "Adventure" }),
  a: Object.freeze({ mode: "Adventure", label: "Adventure" }),
  "2": Object.freeze({ mode: "Adventure", label: "Adventure" }),
  spectator: Object.freeze({ mode: "Spectator", label: "Spectator" }),
  sp: Object.freeze({ mode: "Spectator", label: "Spectator" }),
});

const WEATHER_ALIASES = Object.freeze({
  clear: Object.freeze({ weather: "Clear", label: "Clear" }),
  rain: Object.freeze({ weather: "Rain", label: "Rain" }),
  thunder: Object.freeze({ weather: "Thunder", label: "Thunder" }),
});

/**
 * Parses a `/es:gamemode` mode argument into a canonical Bedrock `GameMode` key.
 *
 * @param {unknown} raw
 * @returns {
 *   | { ok: true, help: true }
 *   | { ok: true, help: false, mode: "Survival" | "Creative" | "Adventure" | "Spectator", label: string }
 *   | { ok: false, reason: string }
 * }
 */
export function parseGameModeArg(raw) {
  const text = sanitizeDisplayText(String(raw ?? ""), 24).toLowerCase();
  if (text === "help") {
    return { ok: true, help: true };
  }
  const match = Object.prototype.hasOwnProperty.call(GAMEMODE_ALIASES, text)
    ? GAMEMODE_ALIASES[text]
    : null;
  if (!match) {
    const safeRaw = sanitizeDisplayText(String(raw ?? ""), 24);
    return {
      ok: false,
      reason: `Invalid gamemode "${safeRaw}". Use: survival (s/0), creative (c/1), adventure (a/2), spectator (sp).`,
    };
  }
  return { ok: true, help: false, mode: match.mode, label: match.label };
}

/**
 * Parses `/es:time <action> [value]` arguments.
 *
 * @param {unknown} rawAction
 * @param {unknown} [rawValue]
 * @returns {
 *   | { ok: true, kind: "help" }
 *   | { ok: true, kind: "query" }
 *   | { ok: true, kind: "set", ticks: number, label: string }
 *   | { ok: true, kind: "add", ticks: number }
 *   | { ok: false, reason: string }
 * }
 */
export function parseTimeCommand(rawAction, rawValue) {
  const action = sanitizeDisplayText(String(rawAction ?? ""), 24).toLowerCase();
  if (action === "help") {
    return { ok: true, kind: "help" };
  }
  if (action === "query") {
    return { ok: true, kind: "query" };
  }
  if (Object.prototype.hasOwnProperty.call(TIME_PRESETS, action)) {
    return { ok: true, kind: "set", ticks: TIME_PRESETS[action], label: action };
  }
  if (action === "set") {
    if (typeof rawValue !== "number" || !Number.isFinite(rawValue) || rawValue < 0 || rawValue > 24000000) {
      return { ok: false, reason: "Provide a non-negative integer tick value for /es:time set <ticks>." };
    }
    const ticks = Math.trunc(rawValue);
    return { ok: true, kind: "set", ticks, label: `${ticks}` };
  }
  if (action === "add") {
    if (typeof rawValue !== "number" || !Number.isFinite(rawValue) || Math.trunc(rawValue) === 0) {
      return { ok: false, reason: "Provide a non-zero integer tick amount for /es:time add <ticks>." };
    }
    return { ok: true, kind: "add", ticks: Math.trunc(rawValue) };
  }
  return {
    ok: false,
    reason: "Invalid time action. Use: day, noon, sunset, night, midnight, sunrise, set, add, query, help.",
  };
}

/**
 * Parses `/es:weather <type> [duration]` arguments.
 *
 * @param {unknown} rawType
 * @param {unknown} [rawDuration]
 * @returns {
 *   | { ok: true, kind: "help" }
 *   | { ok: true, kind: "set", weather: "Clear" | "Rain" | "Thunder", label: string, duration: number | undefined }
 *   | { ok: false, reason: string }
 * }
 */
export function parseWeatherCommand(rawType, rawDuration) {
  const type = sanitizeDisplayText(String(rawType ?? ""), 24).toLowerCase();
  if (type === "help") {
    return { ok: true, kind: "help" };
  }
  const match = Object.prototype.hasOwnProperty.call(WEATHER_ALIASES, type)
    ? WEATHER_ALIASES[type]
    : null;
  if (!match) {
    const safeRaw = sanitizeDisplayText(String(rawType ?? ""), 24);
    return { ok: false, reason: `Invalid weather "${safeRaw}". Use: clear, rain, thunder.` };
  }
  if (rawDuration === undefined || rawDuration === null) {
    return { ok: true, kind: "set", weather: match.weather, label: match.label, duration: undefined };
  }
  if (
    typeof rawDuration !== "number" ||
    !Number.isFinite(rawDuration) ||
    rawDuration < 0 ||
    rawDuration > MAX_WEATHER_DURATION_TICKS
  ) {
    return {
      ok: false,
      reason: `Duration must be between 0 and ${MAX_WEATHER_DURATION_TICKS} ticks.`,
    };
  }
  return {
    ok: true,
    kind: "set",
    weather: match.weather,
    label: match.label,
    duration: Math.trunc(rawDuration),
  };
}

/**
 * Validates and clamps a `/es:give` item count (`1..2304`, default `1`).
 *
 * @param {unknown} rawAmount
 * @returns {{ ok: true, amount: number } | { ok: false, reason: string }}
 */
export function parseGiveAmount(rawAmount) {
  if (rawAmount === undefined || rawAmount === null) {
    return { ok: true, amount: 1 };
  }
  if (typeof rawAmount !== "number" || !Number.isFinite(rawAmount)) {
    return { ok: false, reason: `Amount must be an integer between 1 and ${MAX_GIVE_AMOUNT}.` };
  }
  const n = Math.trunc(rawAmount);
  if (n < 1 || n > MAX_GIVE_AMOUNT) {
    return { ok: false, reason: `Amount must be between 1 and ${MAX_GIVE_AMOUNT}.` };
  }
  return { ok: true, amount: n };
}

/**
 * Splits a total item count into valid stack sizes respecting `maxStackSize`.
 *
 * @param {number} totalAmount
 * @param {number} maxStackSize
 * @returns {number[]}
 */
export function splitItemStacks(totalAmount, maxStackSize) {
  const total = Number.isFinite(totalAmount) ? Math.max(0, Math.trunc(totalAmount)) : 0;
  const cap = Number.isFinite(maxStackSize) && maxStackSize >= 1 ? Math.trunc(maxStackSize) : 64;
  const stacks = [];
  let remaining = total;
  while (remaining > 0) {
    const take = Math.min(remaining, cap);
    stacks.push(take);
    remaining -= take;
  }
  return stacks;
}

/**
 * Delivers pre-split item stacks to a container with Bedrock 26.70 `addItem()`
 * remainder safety:
 * - Never drops 0-amount or invalid remainder stacks
 * - Isolates per-stack `addItem()` and `spawnItem()` errors so remaining stacks/targets
 *   are never aborted
 * - Tracks exact inventory-inserted, floor-dropped, and undelivered item counts.
 *
 * @template TStack
 * @param {{
 *   itemId: string,
 *   stackSizes: number[],
 *   createItemStack: (itemId: string, count: number) => TStack,
 *   addItem: (stack: TStack) => ({ amount?: number } | undefined | null),
 *   spawnItem?: (stack: any) => void
 * }} params
 * @returns {{
 *   addedToInventory: number,
 *   droppedAtFeet: number,
 *   failed: number,
 *   delivered: number
 * }}
 */
export function giveStacksToContainer({ itemId, stackSizes, createItemStack, addItem, spawnItem }) {
  let addedToInventory = 0;
  let droppedAtFeet = 0;
  let failed = 0;

  if (!Array.isArray(stackSizes) || typeof createItemStack !== "function" || typeof addItem !== "function") {
    return { addedToInventory: 0, droppedAtFeet: 0, failed: 0, delivered: 0 };
  }

  for (const rawCount of stackSizes) {
    const count = Number.isFinite(rawCount) ? Math.max(0, Math.trunc(rawCount)) : 0;
    if (count <= 0) continue;

    let stack;
    try {
      stack = createItemStack(itemId, count);
    } catch {
      failed += count;
      continue;
    }

    let leftover;
    try {
      leftover = addItem(stack);
    } catch {
      // Fallback: try dropping the full stack if addItem threw transiently
      if (typeof spawnItem === "function") {
        try {
          spawnItem(stack);
          droppedAtFeet += count;
        } catch {
          failed += count;
        }
      } else {
        failed += count;
      }
      continue;
    }

    if (leftover === undefined || leftover === null) {
      addedToInventory += count;
      continue;
    }

    const rawRem = typeof leftover.amount === "number" && Number.isFinite(leftover.amount)
      ? Math.trunc(leftover.amount)
      : 0;
    const rem = Math.min(count, Math.max(0, rawRem));
    addedToInventory += Math.max(0, count - rem);

    if (rem > 0) {
      if (typeof spawnItem === "function") {
        try {
          spawnItem(leftover);
          droppedAtFeet += rem;
        } catch {
          failed += rem;
        }
      } else {
        failed += rem;
      }
    }
  }

  return {
    addedToInventory,
    droppedAtFeet,
    failed,
    delivered: addedToInventory + droppedAtFeet,
  };
}

/**
 * Parses an optional toggle enum argument (`on|off|true|false|status|help`).
 *
 * @param {unknown} raw
 * @returns {{ kind: "status" } | { kind: "help" } | { kind: "set", enabled: boolean } | { kind: "invalid" }}
 */
export function parseToggleArg(raw) {
  if (raw === undefined || raw === null) {
    return { kind: "status" };
  }
  if (typeof raw === "boolean") {
    return { kind: "set", enabled: raw };
  }
  const text = String(raw).trim().toLowerCase();
  if (text.length === 0 || text === "status") return { kind: "status" };
  if (text === "help") return { kind: "help" };
  if (text === "on" || text === "true" || text === "1") return { kind: "set", enabled: true };
  if (text === "off" || text === "false" || text === "0") return { kind: "set", enabled: false };
  return { kind: "invalid" };
}

// ============================================================================
// Paradox-style `/es:help` & per-command `help` documentation
// ============================================================================

export const HELP_DOCS = Object.freeze({
  gui: Object.freeze({
    name: "gui",
    category: "player",
    usage: "/es:gui",
    description: "Open the icon-backed Essentials menu with audio feedback.",
    examples: ["/es:gui"],
  }),
  home: Object.freeze({
    name: "home",
    category: "player",
    usage: "/es:home [list|set|tp|del|share|accept|deny|unshare|on|off|help] [arg1] [arg2]",
    description:
      "Manage cross-dimension personal homes and live offline-safe shared homes (tp supports owner:home).",
    examples: [
      "/es:home set base",
      "/es:home tp base",
      "/es:home share base Alex",
      "/es:home accept",
      "/es:home tp Steve:base",
      "/es:home unshare base Alex",
    ],
  }),
  tpr: Object.freeze({
    name: "tpr",
    category: "player",
    usage: "/es:tpr <player|accept|deny|cancel|toggle|list|on|off|help> [args...]",
    description: "Send or manage player-to-player teleport requests (supports unquoted spaces).",
    examples: ["/es:tpr Alex", "/es:tpr accept", "/es:tpr deny", "/es:tpr toggle", "/es:tpr help"],
  }),
  help: Object.freeze({
    name: "help",
    category: "player",
    usage: "/es:help [command]",
    description: "Display Paradox-style command overview or detailed usage for a specific command.",
    examples: ["/es:help", "/es:help home", "/es:help give"],
  }),
  give: Object.freeze({
    name: "give",
    category: "admin",
    usage: "/es:give <targets> <item> [amount]",
    description: "Give items directly to players with native Bedrock item & selector autocomplete (1-2304).",
    examples: ["/es:give @s minecraft:diamond 64", "/es:give @a minecraft:cooked_beef 16"],
  }),
  gamemode: Object.freeze({
    name: "gamemode",
    category: "admin",
    usage: "/es:gamemode <survival|creative|adventure|spectator|s|c|a|sp|0|1|2|help> [targets]",
    description: "Change your own or target players' game mode without enabling cheats.",
    examples: ["/es:gamemode c", "/es:gamemode survival @a", "/es:gamemode help"],
  }),
  tp: Object.freeze({
    name: "tp",
    category: "admin",
    usage: "/es:tp <target> [destination]",
    description: "Teleport yourself to a player, or teleport target player(s) to a destination player.",
    examples: ["/es:tp @p", "/es:tp Alex @s"],
  }),
  tppos: Object.freeze({
    name: "tppos",
    category: "admin",
    usage: "/es:tppos <x y z> [targets] [overworld|nether|the_end]",
    description: "Teleport yourself or target player(s) to exact or relative (~ ~ ~) coordinates.",
    examples: ["/es:tppos 0 80 0", "/es:tppos ~ ~10 ~ @s", "/es:tppos 0 64 0 @s nether"],
  }),
  time: Object.freeze({
    name: "time",
    category: "admin",
    usage: "/es:time <day|noon|sunset|night|midnight|sunrise|set|add|query|help> [ticks]",
    description: "Set, advance, or query the world time of day.",
    examples: ["/es:time day", "/es:time set 6000", "/es:time add 1000", "/es:time query"],
  }),
  weather: Object.freeze({
    name: "weather",
    category: "admin",
    usage: "/es:weather <clear|rain|thunder|help> [durationTicks]",
    description: "Change Overworld weather with optional duration in ticks.",
    examples: ["/es:weather clear", "/es:weather rain 6000", "/es:weather thunder"],
  }),
  heal: Object.freeze({
    name: "heal",
    category: "admin",
    usage: "/es:heal [targets]",
    description: "Restore full health and extinguish fire for yourself or target player(s).",
    examples: ["/es:heal", "/es:heal @a"],
  }),
  feed: Object.freeze({
    name: "feed",
    category: "admin",
    usage: "/es:feed [targets]",
    description: "Restore full hunger and saturation for yourself or target player(s).",
    examples: ["/es:feed", "/es:feed @a"],
  }),
  clear: Object.freeze({
    name: "clear",
    category: "admin",
    usage: "/es:clear [targets] [item] [maxCount]",
    description: "Clear entire inventory (and armor) or remove up to maxCount of a specific item.",
    examples: ["/es:clear @s", "/es:clear @p minecraft:cobblestone 64"],
  }),
  deathcoords: Object.freeze({
    name: "deathcoords",
    category: "admin",
    usage: "/es:deathcoords [on|off|status|help]",
    description: "Check or toggle world-wide death coordinate whispers.",
    examples: ["/es:deathcoords", "/es:deathcoords on", "/es:deathcoords off"],
  }),
  deathchest: Object.freeze({
    name: "deathchest",
    category: "admin",
    usage: "/es:deathchest [on|off|status|help]",
    description: "Check or toggle world-wide waxed-sign public death chests.",
    examples: ["/es:deathchest", "/es:deathchest on", "/es:deathchest off"],
  }),
  tps: Object.freeze({
    name: "tps",
    category: "admin",
    usage: "/es:tps [toggle|actionbar|subtitle|off|help]",
    description: "Toggle live 1 Hz TPS/MSPT HUD or print current TPS from console.",
    examples: ["/es:tps", "/es:tps actionbar", "/es:tps subtitle", "/es:tps off"],
  }),
  status: Object.freeze({
    name: "status",
    category: "admin",
    usage: "/es:status",
    description: "Display active Essentials config, TPR queue, pending imports, and TPS/MSPT.",
    examples: ["/es:status"],
  }),
  config: Object.freeze({
    name: "config",
    category: "admin",
    usage: "/es:config <key|help> [value]",
    description: "Update an Essentials configuration value live and persist to world.",
    examples: ["/es:config maxHomes 15", "/es:config homeCooldownSec 10", "/es:config help"],
  }),
  importhome: Object.freeze({
    name: "importhome",
    category: "admin",
    usage: "/es:importhome <playerName> <homeName> <x> <y> <z> [dimension]",
    description: "Import a home directly for an online player or stage it for offline migration.",
    examples: ["/es:importhome Steve base 100 64 -200 overworld"],
  }),
});

export const HELP_TOPIC_ENUM_VALUES = Object.freeze(Object.keys(HELP_DOCS));

/**
 * Formats the Paradox-style `/es:help` overview banner and command list.
 *
 * @param {boolean} isOperator
 * @returns {string}
 */
export function formatHelpOverview(isOperator) {
  const lines = [
    `\u00a78======== \u00a7bEssentials \u00a7fv${PACK_VERSION} \u00a77Help \u00a78========`,
    "\u00a7ePlayer Commands:",
    "  \u00a7f/es:gui \u00a78- \u00a77Open the interactive menu",
    "  \u00a7f/es:home \u00a78- \u00a77Manage personal & live shared homes",
    "  \u00a7f/es:tpr \u00a78- \u00a77Send/accept/deny teleport requests",
    "  \u00a7f/es:help [cmd] \u00a78- \u00a77Show detailed command usage",
  ];

  if (isOperator) {
    lines.push(
      "\u00a7cOperator Admin Commands:",
      "  \u00a7f/es:give \u00a78| \u00a7f/es:gamemode \u00a78| \u00a7f/es:tp \u00a78| \u00a7f/es:tppos",
      "  \u00a7f/es:time \u00a78| \u00a7f/es:weather \u00a78| \u00a7f/es:heal \u00a78| \u00a7f/es:feed \u00a78| \u00a7f/es:clear",
      "\u00a7bOperator Server & Config:",
      "  \u00a7f/es:tps \u00a78| \u00a7f/es:status \u00a78| \u00a7f/es:config \u00a78| \u00a7f/es:deathcoords \u00a78| \u00a7f/es:deathchest \u00a78| \u00a7f/es:importhome",
    );
  }

  lines.push("\u00a77Tip: Run \u00a7a/es:help <command> \u00a77or \u00a7a/es:<cmd> help \u00a77for examples.");
  return lines.join("\n");
}

/**
 * Formats Paradox-style detailed help for a single command topic.
 *
 * @param {unknown} rawTopic
 * @param {boolean} isOperator
 * @returns {{ ok: true, message: string } | { ok: false, message: string }}
 */
export function formatCommandHelp(rawTopic, isOperator) {
  const topic = sanitizeDisplayText(String(rawTopic ?? ""), 32)
    .toLowerCase()
    .replace(/^\/?es:/, "");
  if (!topic) {
    return { ok: true, message: formatHelpOverview(isOperator) };
  }

  const doc = Object.prototype.hasOwnProperty.call(HELP_DOCS, topic) ? HELP_DOCS[topic] : null;
  if (!doc) {
    const safeRaw = sanitizeDisplayText(String(rawTopic ?? ""), 32);
    return {
      ok: false,
      message: `${PREFIX} \u00a7cUnknown help topic "${safeRaw}". Run \u00a7f/es:help \u00a7cfor a list of commands.`,
    };
  }

  if (doc.category === "admin" && !isOperator) {
    return {
      ok: false,
      message: `${PREFIX} \u00a7c/es:${doc.name} is an Operator-only command.`,
    };
  }

  const permBadge = doc.category === "admin" ? "\u00a7cOperator" : "\u00a7aEveryone";
  const lines = [
    `\u00a78-------- \u00a7bHelp: \u00a7f/es:${doc.name} \u00a78(${permBadge}\u00a78) --------`,
    `\u00a77Usage: \u00a7f${doc.usage}`,
    `\u00a77Description: \u00a7f${doc.description}`,
    `\u00a77Examples: \u00a7a${doc.examples.join(" \u00a78| \u00a7a")}`,
  ];
  return { ok: true, message: lines.join("\n") };
}
