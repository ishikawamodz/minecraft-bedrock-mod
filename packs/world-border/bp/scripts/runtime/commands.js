/**
 * Stable `@minecraft/server` `2.12.0` custom command registration for World Border (`wb:`):
 * - Player commands (`CommandPermissionLevel.Any`, `cheatsRequired: false`):
 *   `/wb:status`, `/wb:help [topic]` (role-aware)
 * - Operator / console commands (`CommandPermissionLevel.Admin`, `cheatsRequired: false`):
 *   `/wb:gui` (in-game Operators only), `/wb:set <dimension> <diameter>`,
 *   `/wb:center <dimension> <x> <z>`, `/wb:toggle <dimension> [enabled]`
 *
 * Registers native Bedrock enums (`wb:dimension`, `wb:help_topic`) for tab-autocomplete
 * and defers all world-state / UI mutations via `system.run(...)`.
 */

import {
  CommandPermissionLevel,
  CustomCommandParamType,
  CustomCommandStatus,
  Player,
  PlayerPermissionLevel,
  system,
} from "@minecraft/server";
import { PACK_VERSION } from "../config.js";
import {
  MAX_CENTER_COORD,
  OVERWORLD_ID,
  PREFIX_SHORT,
  WB_DIMENSION_ENUM,
  WB_HELP_TOPICS,
  evaluateBorderPosition,
  formatDimensionName,
  normalizeDimensionArg,
} from "../core/borderMath.js";
import { isPlayerOperator } from "./borderStore.js";
import { openWorldBorderGui } from "./gui.js";

const SPAWN_PROTECTION_RTP_OVERLAP_DIAMETER = 2000;

const HELP_DOCS = Object.freeze({
  status: Object.freeze({
    adminOnly: false,
    usage: "/wb:status",
    description: "Show your current dimension's world border state, size, center, and distance to edge.",
    examples: ["/wb:status"],
  }),
  gui: Object.freeze({
    adminOnly: true,
    usage: "/wb:gui",
    description: "Open the icon-backed Operator World Border menu (presets, 8:1 Nether sync, radius/center editor).",
    examples: ["/wb:gui"],
  }),
  set: Object.freeze({
    adminOnly: true,
    usage: "/wb:set <dimension> <diameter>",
    description: "Set the world border diameter (64..60000000) for a dimension live.",
    examples: ["/wb:set overworld 24000", "/wb:set nether 3000", "/wb:set the_end 4000"],
  }),
  center: Object.freeze({
    adminOnly: true,
    usage: "/wb:center <dimension> <x> <z>",
    description: "Set the world border center (x, z) for a dimension live.",
    examples: ["/wb:center overworld 0 0", "/wb:center nether 0 0"],
  }),
  toggle: Object.freeze({
    adminOnly: true,
    usage: "/wb:toggle <dimension> [enabled]",
    description: "Enable, disable, or flip a dimension's world border live (omit [enabled] to flip).",
    examples: ["/wb:toggle the_end true", "/wb:toggle nether false", "/wb:toggle overworld"],
  }),
});

/**
 * Verifies that an admin command origin is either the BDS console/server
 * (no `sourceEntity`) or an Operator `Player`. Rejects non-Operator players.
 *
 * @param {import("@minecraft/server").CustomCommandOrigin} origin
 * @returns {{ ok: true } | { ok: false, result: { status: any, message: string } }}
 */
function requireOperatorOrServer(origin) {
  const source = origin?.sourceEntity;
  if (source instanceof Player) {
    if (source.playerPermissionLevel !== PlayerPermissionLevel.Operator) {
      return {
        ok: false,
        result: {
          status: CustomCommandStatus.Failure,
          message: `${PREFIX_SHORT} \u00a7cOnly Operators or the server console can modify the world border.`,
        },
      };
    }
  } else if (source !== undefined && source !== null) {
    return {
      ok: false,
      result: {
        status: CustomCommandStatus.Failure,
        message: `${PREFIX_SHORT} \u00a7cThis command can only be executed by an Operator or the server console.`,
      },
    };
  }
  return { ok: true };
}

/**
 * Handler for `/wb:status`.
 *
 * @param {import("@minecraft/server").CustomCommandOrigin} origin
 * @param {import("./borderStore.js").WorldBorderStore} store
 */
function handleStatusCommand(origin, store) {
  const source = origin?.sourceEntity;
  if (!(source instanceof Player)) {
    return {
      status: CustomCommandStatus.Failure,
      message: `${PREFIX_SHORT} \u00a7c/wb:status can only be executed by a player.`,
    };
  }

  let dimId = "";
  let loc = null;
  try {
    dimId = source.dimension.id;
    loc = source.location;
  } catch {
    return {
      status: CustomCommandStatus.Failure,
      message: `${PREFIX_SHORT} \u00a7cUnable to read your current location.`,
    };
  }

  const dimName = formatDimensionName(dimId);
  const dimCfg = store.getDimension(dimId);
  if (!dimCfg) {
    return {
      status: CustomCommandStatus.Failure,
      message: `${PREFIX_SHORT} \u00a7eNo world border is configured for \u00a7f${dimName}\u00a7e.`,
    };
  }

  const evalRes = evaluateBorderPosition({
    dimensionId: dimId,
    location: loc,
    config: store.config,
  });
  const radius = Math.floor(dimCfg.diameter / 2);
  const stateLabel = dimCfg.enabled ? "\u00a7aENABLED" : "\u00a7cDISABLED";
  const edgeText = dimCfg.enabled
    ? evalRes.outside
      ? `\u00a7c${Math.ceil(evalRes.overshoot)}m outside`
      : `\u00a7b${Math.floor(evalRes.distanceToEdge)}m to edge`
    : "\u00a77unbounded";

  return {
    status: CustomCommandStatus.Success,
    message:
      `${PREFIX_SHORT} \u00a7f${dimName}: ${stateLabel} \u00a78| ` +
      `\u00a77Size: \u00a7f${dimCfg.diameter} \u00a77(+/-${radius}) \u00a78| ` +
      `\u00a77Center: \u00a7f(${dimCfg.center.x}, ${dimCfg.center.z}) \u00a78| ${edgeText}`,
  };
}

/**
 * Handler for `/wb:help [topic]` (role-aware for players, Operators, and console).
 *
 * @param {import("@minecraft/server").CustomCommandOrigin} origin
 * @param {unknown} rawTopic
 */
function handleHelpCommand(origin, rawTopic) {
  const source = origin?.sourceEntity;
  const isOpOrConsole =
    source === undefined || source === null || (source instanceof Player && isPlayerOperator(source));
  const topic = typeof rawTopic === "string" ? rawTopic.trim().toLowerCase() : "";

  if (!topic) {
    const lines = [
      `${PREFIX_SHORT} \u00a7eWorld Border v${PACK_VERSION} Commands:`,
      "\u00a7a/wb:status \u00a77- Show current dimension border size, center & edge distance",
      "\u00a7a/wb:help [topic] \u00a77- Detailed command usage & examples",
    ];
    if (isOpOrConsole) {
      lines.push(
        "\u00a7f/wb:gui \u00a77- Open the Operator World Border menu (presets & editor)",
        "\u00a7f/wb:set <dimension> <diameter> \u00a77- Set border diameter (64..60000000)",
        "\u00a7f/wb:center <dimension> <x> <z> \u00a77- Set border center coordinates",
        "\u00a7f/wb:toggle <dimension> [enabled] \u00a77- Enable, disable, or flip border",
      );
    }
    return { status: CustomCommandStatus.Success, message: lines.join("\n") };
  }

  const doc = HELP_DOCS[topic];
  if (!doc || (doc.adminOnly && !isOpOrConsole)) {
    const visibleTopics = isOpOrConsole
      ? WB_HELP_TOPICS
      : WB_HELP_TOPICS.filter((t) => !HELP_DOCS[t]?.adminOnly);
    return {
      status: CustomCommandStatus.Failure,
      message: `${PREFIX_SHORT} \u00a7cUnknown help topic "${rawTopic}". Valid topics: \u00a7f${visibleTopics.join(", ")}\u00a7c.`,
    };
  }

  const lines = [
    `${PREFIX_SHORT} \u00a7eCommand Help: \u00a7f/wb:${topic}`,
    `\u00a77Usage: \u00a7f${doc.usage}`,
    `\u00a77Description: \u00a7f${doc.description}`,
    `\u00a77Examples: \u00a7f${doc.examples.join(" \u00a77| \u00a7f")}`,
  ];
  return { status: CustomCommandStatus.Success, message: lines.join("\n") };
}

/**
 * Handler for `/wb:gui` (in-game Operators only).
 *
 * @param {import("@minecraft/server").CustomCommandOrigin} origin
 * @param {import("./borderStore.js").WorldBorderStore} store
 */
function handleGuiCommand(origin, store) {
  const source = origin?.sourceEntity;
  if (!(source instanceof Player)) {
    return {
      status: CustomCommandStatus.Failure,
      message: `${PREFIX_SHORT} \u00a7c/wb:gui can only be opened by an in-game Operator.`,
    };
  }
  if (!isPlayerOperator(source)) {
    return {
      status: CustomCommandStatus.Failure,
      message: `${PREFIX_SHORT} \u00a7cOnly Operators can open /wb:gui.`,
    };
  }

  system.run(() => {
    openWorldBorderGui(source, store);
  });

  return {
    status: CustomCommandStatus.Success,
    message: `${PREFIX_SHORT} \u00a77Close chat to open World Border menu...`,
  };
}

/**
 * Handler for `/wb:set <dimension> <diameter>`.
 *
 * @param {import("@minecraft/server").CustomCommandOrigin} origin
 * @param {import("./borderStore.js").WorldBorderStore} store
 * @param {unknown} rawDimension
 * @param {unknown} rawDiameter
 */
function handleSetCommand(origin, store, rawDimension, rawDiameter) {
  const auth = requireOperatorOrServer(origin);
  if (!auth.ok) {
    return auth.result;
  }

  const dimId = normalizeDimensionArg(rawDimension);
  if (!dimId) {
    return {
      status: CustomCommandStatus.Failure,
      message: `${PREFIX_SHORT} \u00a7cInvalid dimension. Use overworld, nether, or the_end.`,
    };
  }

  const minD = store.config.limits.minDiameter;
  const maxD = store.config.limits.maxDiameter;
  const diameter = Number(rawDiameter);
  if (!Number.isFinite(diameter) || diameter < minD || diameter > maxD) {
    return {
      status: CustomCommandStatus.Failure,
      message: `${PREFIX_SHORT} \u00a7cDiameter must be between \u00a7f${minD} \u00a7cand \u00a7f${maxD}\u00a7c.`,
    };
  }

  const rounded = Math.round(diameter);
  const radius = Math.floor(rounded / 2);
  const dimName = formatDimensionName(dimId);

  system.run(() => {
    store.setDiameter(dimId, rounded);
  });

  const overlapNote =
    dimId === OVERWORLD_ID && rounded < SPAWN_PROTECTION_RTP_OVERLAP_DIAMETER
      ? " \u00a76(Warning: Overworld diameter < 2000 may overlap /sp:rtp if Spawn Protection is installed.)"
      : "";

  return {
    status: CustomCommandStatus.Success,
    message:
      `${PREFIX_SHORT} \u00a7aSet \u00a7f${dimName} \u00a7aborder diameter to \u00a7f${rounded} ` +
      `\u00a77(+/-${radius})\u00a7a.${overlapNote}`,
  };
}

/**
 * Handler for `/wb:center <dimension> <x> <z>`.
 *
 * @param {import("@minecraft/server").CustomCommandOrigin} origin
 * @param {import("./borderStore.js").WorldBorderStore} store
 * @param {unknown} rawDimension
 * @param {unknown} rawX
 * @param {unknown} rawZ
 */
function handleCenterCommand(origin, store, rawDimension, rawX, rawZ) {
  const auth = requireOperatorOrServer(origin);
  if (!auth.ok) {
    return auth.result;
  }

  const dimId = normalizeDimensionArg(rawDimension);
  if (!dimId) {
    return {
      status: CustomCommandStatus.Failure,
      message: `${PREFIX_SHORT} \u00a7cInvalid dimension. Use overworld, nether, or the_end.`,
    };
  }

  const x = Number(rawX);
  const z = Number(rawZ);
  if (
    !Number.isFinite(x) ||
    !Number.isFinite(z) ||
    Math.abs(x) > MAX_CENTER_COORD ||
    Math.abs(z) > MAX_CENTER_COORD
  ) {
    return {
      status: CustomCommandStatus.Failure,
      message: `${PREFIX_SHORT} \u00a7cCenter coordinates must be between -${MAX_CENTER_COORD} and ${MAX_CENTER_COORD}.`,
    };
  }

  const ix = Math.trunc(x);
  const iz = Math.trunc(z);
  const dimName = formatDimensionName(dimId);

  system.run(() => {
    store.setCenter(dimId, ix, iz);
  });

  return {
    status: CustomCommandStatus.Success,
    message: `${PREFIX_SHORT} \u00a7aSet \u00a7f${dimName} \u00a7aborder center to \u00a7f(${ix}, ${iz})\u00a7a.`,
  };
}

/**
 * Handler for `/wb:toggle <dimension> [enabled]`.
 * Omits `enabled` to flip the current dimension state.
 *
 * @param {import("@minecraft/server").CustomCommandOrigin} origin
 * @param {import("./borderStore.js").WorldBorderStore} store
 * @param {unknown} rawDimension
 * @param {unknown} rawEnabled
 */
function handleToggleCommand(origin, store, rawDimension, rawEnabled) {
  const auth = requireOperatorOrServer(origin);
  if (!auth.ok) {
    return auth.result;
  }

  const dimId = normalizeDimensionArg(rawDimension);
  if (!dimId) {
    return {
      status: CustomCommandStatus.Failure,
      message: `${PREFIX_SHORT} \u00a7cInvalid dimension. Use overworld, nether, or the_end.`,
    };
  }

  const current = Boolean(store.getDimension(dimId)?.enabled);
  const enabled = typeof rawEnabled === "boolean" ? rawEnabled : !current;
  const dimName = formatDimensionName(dimId);

  system.run(() => {
    store.setEnabled(dimId, enabled);
  });

  const label = enabled ? "\u00a7aENABLED" : "\u00a7cDISABLED";
  return {
    status: CustomCommandStatus.Success,
    message: `${PREFIX_SHORT} \u00a7f${dimName} \u00a77world border is now ${label}\u00a77.`,
  };
}

/**
 * Registers `/wb:status`, `/wb:help`, `/wb:gui`, `/wb:set`, `/wb:center`, and `/wb:toggle`
 * with native `wb:*` enums during `system.beforeEvents.startup`.
 *
 * @param {import("@minecraft/server").StartupEvent} startupEvent
 * @param {import("./borderStore.js").WorldBorderStore} store
 */
export function registerWorldBorderCommands(startupEvent, store) {
  const registry = startupEvent.customCommandRegistry;
  const opLevel = CommandPermissionLevel.Admin;
  const hasEnums =
    typeof registry.registerEnum === "function" &&
    CustomCommandParamType.Enum !== undefined;

  if (hasEnums) {
    registry.registerEnum("wb:dimension", [...WB_DIMENSION_ENUM]);
    registry.registerEnum("wb:help_topic", [...WB_HELP_TOPICS]);
  }

  registry.registerCommand(
    {
      name: "wb:status",
      description: "Show the current dimension world border size, center, and distance to edge",
      permissionLevel: CommandPermissionLevel.Any,
      cheatsRequired: false,
    },
    (origin) => handleStatusCommand(origin, store),
  );

  registry.registerCommand(
    {
      name: "wb:help",
      description: "Show World Border command usage and examples",
      permissionLevel: CommandPermissionLevel.Any,
      cheatsRequired: false,
      optionalParameters: [
        hasEnums
          ? { name: "wb:help_topic", type: CustomCommandParamType.Enum }
          : { name: "topic", type: CustomCommandParamType.String },
      ],
    },
    (origin, topic) => handleHelpCommand(origin, topic),
  );

  registry.registerCommand(
    {
      name: "wb:gui",
      description: "Open the interactive icon-backed World Border menu (Operators)",
      permissionLevel: opLevel,
      cheatsRequired: false,
    },
    (origin) => handleGuiCommand(origin, store),
  );

  registry.registerCommand(
    {
      name: "wb:set",
      description: "Set the world border diameter for a dimension (Operators / console)",
      permissionLevel: opLevel,
      cheatsRequired: false,
      mandatoryParameters: [
        hasEnums
          ? { name: "wb:dimension", type: CustomCommandParamType.Enum }
          : { name: "dimension", type: CustomCommandParamType.String },
        { name: "diameter", type: CustomCommandParamType.Integer },
      ],
    },
    (origin, dimension, diameter) => handleSetCommand(origin, store, dimension, diameter),
  );

  registry.registerCommand(
    {
      name: "wb:center",
      description: "Set the world border center (x, z) for a dimension (Operators / console)",
      permissionLevel: opLevel,
      cheatsRequired: false,
      mandatoryParameters: [
        hasEnums
          ? { name: "wb:dimension", type: CustomCommandParamType.Enum }
          : { name: "dimension", type: CustomCommandParamType.String },
        { name: "x", type: CustomCommandParamType.Integer },
        { name: "z", type: CustomCommandParamType.Integer },
      ],
    },
    (origin, dimension, x, z) => handleCenterCommand(origin, store, dimension, x, z),
  );

  registry.registerCommand(
    {
      name: "wb:toggle",
      description: "Enable, disable, or flip the world border for a dimension (Operators / console)",
      permissionLevel: opLevel,
      cheatsRequired: false,
      mandatoryParameters: [
        hasEnums
          ? { name: "wb:dimension", type: CustomCommandParamType.Enum }
          : { name: "dimension", type: CustomCommandParamType.String },
      ],
      optionalParameters: [
        { name: "enabled", type: CustomCommandParamType.Boolean },
      ],
    },
    (origin, dimension, enabled) => handleToggleCommand(origin, store, dimension, enabled),
  );
}
