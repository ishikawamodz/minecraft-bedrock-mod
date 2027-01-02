/**
 * Stable `@minecraft/server` `2.12.0` custom command registration for Gallium (`ishiga:`):
 * - Player commands (`CommandPermissionLevel.Any`, `cheatsRequired: false`):
 *   `/ga:tps`, `/ga:help [topic]` (role-aware)
 * - Operator / console commands (`CommandPermissionLevel.Admin`, `cheatsRequired: false`):
 *   `/ga:gui` (in-game Operators only), `/ga:status`, `/ga:culling`, `/ga:hotspots`,
 *   `/ga:toggle <target> [enabled]`, `/ga:crowd <cap>`
 *
 * Registers native Bedrock enums (`ga:toggle_target`, `ga:help_topic`) for tab-autocomplete
 * and defers all world-state / UI mutations via `system.run(...)`.
 */

import {
  CommandPermissionLevel,
  CustomCommandParamType,
  CustomCommandStatus,
  PlayerPermissionLevel,
  system,
  world,
} from "@minecraft/server";
import {
  GA_HELP_TOPICS,
  GA_TOGGLE_TARGET_ENUM,
  GUARD_NAMES,
  PACK_VERSION,
  PREFIX,
  SUBSYSTEM_NAMES,
  normalizeToggleTarget,
} from "../core/config.js";
import { formatHotspotReport } from "../core/hotspotScanner.js";
import {
  CROWD_MAX_CAP,
  CROWD_MIN_CAP,
  normalizeCrowdCap,
} from "../core/occlusionLogic.js";
import { formatTpsSummary } from "../core/tpsTracker.js";
import { openGalliumGui, scanLoadedHotspots } from "./gui.js";
import { isPlayerOperator } from "./stateStore.js";

const HELP_DOCS = Object.freeze({
  tps: Object.freeze({
    adminOnly: false,
    usage: "/ga:tps",
    description: "Show current, 1m, and 5m rolling TPS plus estimated MSPT.",
    examples: ["/ga:tps"],
  }),
  gui: Object.freeze({
    adminOnly: true,
    usage: "/ga:gui",
    description: "Open the icon-backed Operator Gallium dashboard (live telemetry, toggles, crowd cap & hotspots).",
    examples: ["/ga:gui"],
  }),
  status: Object.freeze({
    adminOnly: true,
    usage: "/ga:status",
    description: "Show TPS/MSPT, subsystem & guard states, culling summary, and intervention counts.",
    examples: ["/ga:status"],
  }),
  culling: Object.freeze({
    adminOnly: true,
    usage: "/ga:culling",
    description: "Show occlusion culling ray budget, estimated ms/tick, culled counts, and wall cache hit rate.",
    examples: ["/ga:culling"],
  }),
  hotspots: Object.freeze({
    adminOnly: true,
    usage: "/ga:hotspots",
    description: "Scan loaded chunks around online players and show the top 5 densest entity hotspots.",
    examples: ["/ga:hotspots"],
  }),
  toggle: Object.freeze({
    adminOnly: true,
    usage: "/ga:toggle <target> [enabled]",
    description: "Enable, disable, or flip a Gallium subsystem or guard live (omit [enabled] to flip).",
    examples: ["/ga:toggle culling false", "/ga:toggle fog", "/ga:toggle piston true"],
  }),
  crowd: Object.freeze({
    adminOnly: true,
    usage: "/ga:crowd <cap>",
    description: `Set opt-in visible mob crowd cap: 0 to disable or ${CROWD_MIN_CAP}-${CROWD_MAX_CAP} (presets: 0, 70, 40).`,
    examples: ["/ga:crowd 0", "/ga:crowd 70", "/ga:crowd 40"],
  }),
});

function isOriginOperatorOrConsole(origin) {
  const source = origin?.sourceEntity;
  if (source === undefined || source === null) {
    return true;
  }
  try {
    if (!source.isValid) {
      return false;
    }
    const playerPerm = source.playerPermissionLevel;
    const cmdPerm = source.commandPermissionLevel;
    return (
      playerPerm === PlayerPermissionLevel.Operator ||
      (typeof cmdPerm === "number" && cmdPerm >= CommandPermissionLevel.Admin)
    );
  } catch {
    return false;
  }
}

function requireOperatorOrServer(origin) {
  if (!isOriginOperatorOrConsole(origin)) {
    return {
      ok: false,
      result: {
        status: CustomCommandStatus.Failure,
        message: `${PREFIX} \u00a7cOnly Operators or the server console can use this command.`,
      },
    };
  }
  return { ok: true };
}

export function handleTpsCommand(store) {
  const snap = store.tpsTracker.getSnapshot(Date.now());
  return {
    status: CustomCommandStatus.Success,
    message: `${PREFIX} ${formatTpsSummary(snap)}`,
  };
}

export function handleHelpCommand(origin, rawTopic) {
  const isOpOrConsole = isOriginOperatorOrConsole(origin);
  const topic = typeof rawTopic === "string" ? rawTopic.trim().toLowerCase() : "";

  if (!topic) {
    const lines = [
      `${PREFIX} \u00a7bGallium v${PACK_VERSION} Commands:`,
      "\u00a7a/ga:tps \u00a77- Show current, 1m & 5m rolling TPS and Est. MSPT",
      "\u00a7a/ga:help [topic] \u00a77- Detailed command usage & examples",
    ];
    if (isOpOrConsole) {
      lines.push(
        "\u00a7f/ga:gui \u00a77- Open the Operator Gallium dashboard",
        "\u00a7f/ga:status \u00a77- Show TPS, subsystems, guards & culling summary",
        "\u00a7f/ga:culling \u00a77- Show ray budget, ms/t, culled counts & cache hit rate",
        "\u00a7f/ga:hotspots \u00a77- Scan loaded chunks for top 5 entity hotspots",
        "\u00a7f/ga:toggle <target> [enabled] \u00a77- Toggle a subsystem or guard live",
        "\u00a7f/ga:crowd <cap> \u00a77- Set visible mob cap (0 or 20-200; presets 0/70/40)",
      );
    }
    return { status: CustomCommandStatus.Success, message: lines.join("\n") };
  }

  const doc = HELP_DOCS[topic];
  if (!doc || (doc.adminOnly && !isOpOrConsole)) {
    const visibleTopics = isOpOrConsole
      ? GA_HELP_TOPICS
      : GA_HELP_TOPICS.filter((t) => !HELP_DOCS[t]?.adminOnly);
    return {
      status: CustomCommandStatus.Failure,
      message: `${PREFIX} \u00a7cUnknown help topic "${rawTopic}". Valid topics: \u00a7f${visibleTopics.join(", ")}\u00a7c.`,
    };
  }

  const lines = [
    `${PREFIX} \u00a7bCommand Help: \u00a7f/ga:${topic}`,
    `\u00a77Usage: \u00a7f${doc.usage}`,
    `\u00a77Description: \u00a7f${doc.description}`,
    `\u00a77Examples: \u00a7f${doc.examples.join(" \u00a77| \u00a7f")}`,
  ];
  return { status: CustomCommandStatus.Success, message: lines.join("\n") };
}

export function handleGuiCommand(origin, store, engine, hooks = {}) {
  const source = origin?.sourceEntity;
  if (!source || source.typeId !== "minecraft:player") {
    return {
      status: CustomCommandStatus.Failure,
      message: `${PREFIX} \u00a7c/ga:gui can only be opened by an in-game Operator.`,
    };
  }
  if (!isPlayerOperator(source)) {
    return {
      status: CustomCommandStatus.Failure,
      message: `${PREFIX} \u00a7cOnly Operators can open /ga:gui.`,
    };
  }

  system.run(() => {
    openGalliumGui(source, store, engine, hooks);
  });

  return {
    status: CustomCommandStatus.Success,
    message: `${PREFIX} \u00a77Close chat to open Gallium menu...`,
  };
}

export function handleStatusCommand(origin, store, engine) {
  const auth = requireOperatorOrServer(origin);
  if (!auth.ok) {
    return auth.result;
  }

  const snap = store.tpsTracker.getSnapshot(Date.now());
  const guardParts = GUARD_NAMES.map((name) => {
    const on = store.isGuardEnabled(name);
    const state = on ? "\u00a7aON" : "\u00a7cOFF";
    const count = store.counters[name] ?? 0;
    return `\u00a7f${name}\u00a77:${state}\u00a78(${count})`;
  });
  const subParts = SUBSYSTEM_NAMES.map((name) => {
    const on = typeof store.isSubsystemEnabled === "function" ? store.isSubsystemEnabled(name) : true;
    const state = on ? "\u00a7aON" : "\u00a7cOFF";
    return `\u00a7f${name}\u00a77:${state}`;
  });

  const diag = engine.getDiagnostics();
  const total = store.getTotalInterventions();
  const crowdLabel = diag.crowdCap > 0 ? `${diag.crowdCap}` : "OFF";
  const lines = [
    `${PREFIX} ${formatTpsSummary(snap)}`,
    `\u00a77Subsystems: ${subParts.join("\u00a77, ")}`,
    `\u00a77Guards: ${guardParts.join("\u00a77, ")}`,
    `\u00a77Culling: \u00a7a${diag.culledMobs}\u00a77/\u00a7f${diag.trackedMobs} \u00a77(rays \u00a7f${diag.rays}\u00a77/${diag.maxRays}, crowd \u00a7f${crowdLabel}\u00a77, \u00a7f${diag.overMobs}\u00a77 over) \u00a78| \u00a77Interventions: \u00a7f${total}`,
  ];

  return {
    status: CustomCommandStatus.Success,
    message: lines.join("\n"),
  };
}

export function handleCullingCommand(origin, engine) {
  const auth = requireOperatorOrServer(origin);
  if (!auth.ok) {
    return auth.result;
  }

  const diag = engine.getDiagnostics();
  const totalLookups = diag.cacheHits + diag.cacheMisses;
  const hitRate = totalLookups > 0 ? Math.round((diag.cacheHits / totalLookups) * 100) : 0;
  const estMs = Number.isFinite(diag.lastAvgMsPerTick) ? diag.lastAvgMsPerTick.toFixed(2) : "0.00";
  const stateLabel = diag.enabled ? "\u00a7aON" : "\u00a7cOFF";
  const crowdLabel = diag.crowdCap > 0 ? `${diag.crowdCap}` : "OFF";

  return {
    status: CustomCommandStatus.Success,
    message:
      `${PREFIX} \u00a77State: ${stateLabel} ` +
      `\u00a78| \u00a77Rays: \u00a7f${diag.rays}\u00a77/[${diag.minRays}..${diag.maxRays}] ` +
      `\u00a78| \u00a77Est: \u00a7f${estMs}ms/t ` +
      `\u00a78| \u00a77Culled: \u00a7a${diag.culledMobs}\u00a77/\u00a7f${diag.trackedMobs} \u00a78(${diag.piledMobs} piled, ${diag.overMobs} over, crowd ${crowdLabel}, ${diag.trackedPlayers}p) ` +
      `\u00a78| \u00a77Cache: \u00a7f${hitRate}%`,
  };
}

export function handleHotspotsCommand(origin) {
  const auth = requireOperatorOrServer(origin);
  if (!auth.ok) {
    return auth.result;
  }

  const scan = scanLoadedHotspots();
  if (!scan.ok) {
    return {
      status: CustomCommandStatus.Failure,
      message: `${PREFIX} \u00a7cUnable to query online players.`,
    };
  }
  if (scan.totalScanned === 0 && scan.hotspots.length === 0) {
    let hasPlayers = false;
    try {
      hasPlayers = world.getPlayers().length > 0;
    } catch {
      hasPlayers = false;
    }
    if (!hasPlayers) {
      return {
        status: CustomCommandStatus.Success,
        message: `${PREFIX} \u00a77No online players; no active chunks to scan.`,
      };
    }
  }

  return {
    status: CustomCommandStatus.Success,
    message: formatHotspotReport(scan.hotspots, scan.totalScanned),
  };
}

export function handleToggleCommand(origin, store, rawTarget, rawEnabled, hooks = {}) {
  const auth = requireOperatorOrServer(origin);
  if (!auth.ok) {
    return auth.result;
  }

  const target = normalizeToggleTarget(rawTarget);
  if (!target) {
    return {
      status: CustomCommandStatus.Failure,
      message:
        `${PREFIX} \u00a7cInvalid target. Valid guards: \u00a7f${GUARD_NAMES.join(", ")}\u00a7c. ` +
        `Valid subsystems: \u00a7f${SUBSYSTEM_NAMES.join(", ")}\u00a7c.`,
    };
  }

  const current =
    target.kind === "guard"
      ? store.isGuardEnabled(target.name)
      : typeof store.isSubsystemEnabled === "function"
        ? store.isSubsystemEnabled(target.name)
        : true;
  const enabled = typeof rawEnabled === "boolean" ? rawEnabled : !current;

  system.run(() => {
    if (target.kind === "guard") {
      store.setGuardEnabled(target.name, enabled);
    } else {
      store.setSubsystemEnabled(target.name, enabled);
      if (target.name === "culling") {
        let players = [];
        try {
          players = world.getPlayers();
        } catch {
          players = [];
        }
        hooks.engine?.setEnabled(enabled, players);
      } else if (target.name === "fog") {
        hooks.fogManager?.setEnabled(enabled);
      } else if (target.name === "xp" && !enabled) {
        hooks.xpClumper?.resetIdle();
      }
    }
  });

  const label = enabled ? "\u00a7aENABLED" : "\u00a7cDISABLED";
  const kindLabel = target.kind === "guard" ? "Guard" : "Subsystem";
  return {
    status: CustomCommandStatus.Success,
    message: `${PREFIX} \u00a77${kindLabel} \u00a7f${target.name} \u00a77is now ${label}\u00a77.`,
  };
}

export function handleCrowdCommand(origin, store, engine, rawCap) {
  const auth = requireOperatorOrServer(origin);
  if (!auth.ok) {
    return auth.result;
  }

  const cap = normalizeCrowdCap(rawCap);
  if (cap === null) {
    return {
      status: CustomCommandStatus.Failure,
      message:
        `${PREFIX} \u00a7cInvalid crowd cap. Use \u00a7f0 \u00a7c(disable) or \u00a7f${CROWD_MIN_CAP}-${CROWD_MAX_CAP} ` +
        `\u00a7c(recommended presets: 0, 70, 40).`,
    };
  }

  system.run(() => {
    store.setCrowdCap(cap);
    let players = [];
    try {
      players = world.getPlayers();
    } catch {
      players = [];
    }
    engine?.setCrowdCap(cap, players);
  });

  if (cap === 0) {
    return {
      status: CustomCommandStatus.Success,
      message: `${PREFIX} \u00a77Crowd cap \u00a7cDISABLED \u00a77(0 = pure vanilla).`,
    };
  }
  return {
    status: CustomCommandStatus.Success,
    message: `${PREFIX} \u00a77Crowd cap set to \u00a7a${cap} \u00a77visible mobs.`,
  };
}

/**
 * Registers `/ga:tps`, `/ga:help`, `/ga:gui`, `/ga:status`, `/ga:hotspots`,
 * `/ga:toggle`, `/ga:culling`, and `/ga:crowd` with native `ga:*` enums during
 * `system.beforeEvents.startup`.
 *
 * @param {import("@minecraft/server").StartupEvent} startupEvent
 * @param {import("./stateStore.js").GalliumStore} store
 * @param {import("./cullingEngine.js").OcclusionEngine} engine
 * @param {{ fogManager?: { setEnabled: (enabled: boolean) => void }, xpClumper?: { resetIdle: () => void } }} [hooks]
 */
export function registerGalliumCommands(startupEvent, store, engine, hooks = {}) {
  const registry = startupEvent?.customCommandRegistry;
  if (!registry) {
    return;
  }

  const opLevel = CommandPermissionLevel.Admin;
  const hasEnums =
    typeof registry.registerEnum === "function" &&
    CustomCommandParamType.Enum !== undefined;

  if (hasEnums) {
    registry.registerEnum("ga:toggle_target", [...GA_TOGGLE_TARGET_ENUM]);
    registry.registerEnum("ga:help_topic", [...GA_HELP_TOPICS]);
  }

  registry.registerCommand(
    {
      name: "ga:tps",
      description: "Show current, 1m, and 5m rolling TPS and estimated MSPT",
      permissionLevel: CommandPermissionLevel.Any,
      cheatsRequired: false,
    },
    () => handleTpsCommand(store),
  );

  registry.registerCommand(
    {
      name: "ga:help",
      description: "Show Gallium command usage and examples",
      permissionLevel: CommandPermissionLevel.Any,
      cheatsRequired: false,
      optionalParameters: [
        hasEnums
          ? { name: "ga:help_topic", type: CustomCommandParamType.Enum }
          : { name: "topic", type: CustomCommandParamType.String },
      ],
    },
    (origin, topic) => handleHelpCommand(origin, topic),
  );

  registry.registerCommand(
    {
      name: "ga:gui",
      description: "Open the interactive icon-backed Gallium dashboard (Operators)",
      permissionLevel: opLevel,
      cheatsRequired: false,
    },
    (origin) => handleGuiCommand(origin, store, engine, hooks),
  );

  registry.registerCommand(
    {
      name: "ga:status",
      description: "Show TPS/MSPT, subsystem & guard states, culling summary, and intervention counts (Operators)",
      permissionLevel: opLevel,
      cheatsRequired: false,
    },
    (origin) => handleStatusCommand(origin, store, engine),
  );

  registry.registerCommand(
    {
      name: "ga:hotspots",
      description: "Scan loaded chunks around online players and show top 5 entity hotspots (Operators)",
      permissionLevel: opLevel,
      cheatsRequired: false,
    },
    (origin) => handleHotspotsCommand(origin),
  );

  registry.registerCommand(
    {
      name: "ga:toggle",
      description: "Enable, disable, or flip a Gallium subsystem or guard live (Operators)",
      permissionLevel: opLevel,
      cheatsRequired: false,
      mandatoryParameters: [
        hasEnums
          ? { name: "ga:toggle_target", type: CustomCommandParamType.Enum }
          : { name: "target", type: CustomCommandParamType.String },
      ],
      optionalParameters: [
        { name: "enabled", type: CustomCommandParamType.Boolean },
      ],
    },
    (origin, target, enabled) =>
      handleToggleCommand(origin, store, target, enabled, {
        engine,
        fogManager: hooks.fogManager,
        xpClumper: hooks.xpClumper,
      }),
  );

  registry.registerCommand(
    {
      name: "ga:culling",
      description: "Show Gallium occlusion culling ray budget, estimated ms/tick, culled counts, and cache hit rate (Operators)",
      permissionLevel: opLevel,
      cheatsRequired: false,
    },
    (origin) => handleCullingCommand(origin, engine),
  );

  registry.registerCommand(
    {
      name: "ga:crowd",
      description: "Set opt-in visible mob crowd cap: 0 to disable or 20-200 (presets: 0, 70, 40) (Operators)",
      permissionLevel: opLevel,
      cheatsRequired: false,
      mandatoryParameters: [
        { name: "cap", type: CustomCommandParamType.Integer },
      ],
    },
    (origin, cap) => handleCrowdCommand(origin, store, engine, cap),
  );
}
