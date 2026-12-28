/**
 * Stable `@minecraft/server` `2.6.0` custom command registration for Server Optimizer:
 * - `/opt:tps` (Any - read-only): current / 1m / 5m rolling TPS and estimated MSPT
 * - `/opt:status` (GameDirectors / Op - read-only): TPS/MSPT, guard states, counters
 * - `/opt:hotspots` (GameDirectors / Op - read-only, on-demand): top 5 densest chunks
 * - `/opt:toggle <guard> <enabled>` (GameDirectors / Op): toggle & persist a guard
 *
 * All world-state mutations are deferred via `system.run(...)` out of the
 * command execution context.
 */

import {
  CommandPermissionLevel,
  CustomCommandParamType,
  CustomCommandStatus,
  Player,
  PlayerPermissionLevel,
  system,
  world,
} from "@minecraft/server";
import { GUARD_NAMES, PREFIX, normalizeGuardName } from "../core/config.js";
import { formatHotspotReport, rankEntityHotspots } from "../core/hotspotScanner.js";
import { formatTpsSummary } from "../core/tpsTracker.js";

/**
 * Verifies that an Op command origin is either the BDS console/server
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
          message: `${PREFIX} \u00a7cOnly Operators or the server console can use this command.`,
        },
      };
    }
  } else if (source !== undefined && source !== null) {
    return {
      ok: false,
      result: {
        status: CustomCommandStatus.Failure,
        message: `${PREFIX} \u00a7cThis command can only be executed by an Operator or the server console.`,
      },
    };
  }
  return { ok: true };
}

/**
 * Handler for `/opt:tps`.
 *
 * @param {import("./stateStore.js").OptimizerStore} store
 */
function handleTpsCommand(store) {
  const snap = store.tpsTracker.getSnapshot(Date.now());
  return {
    status: CustomCommandStatus.Success,
    message: `${PREFIX} ${formatTpsSummary(snap)}`,
  };
}

/**
 * Handler for `/opt:status`.
 *
 * @param {import("@minecraft/server").CustomCommandOrigin} origin
 * @param {import("./stateStore.js").OptimizerStore} store
 */
function handleStatusCommand(origin, store) {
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

  const total = store.getTotalInterventions();
  const lines = [
    `${PREFIX} ${formatTpsSummary(snap)}`,
    `\u00a77Guards: ${guardParts.join("\u00a77, ")}`,
    `\u00a77Total interventions since load: \u00a7f${total}`,
  ];

  return {
    status: CustomCommandStatus.Success,
    message: lines.join("\n"),
  };
}

/**
 * Handler for `/opt:hotspots` (read-only, on-demand scan across active dimensions).
 * Never mutates or deletes any entity.
 *
 * @param {import("@minecraft/server").CustomCommandOrigin} origin
 */
function handleHotspotsCommand(origin) {
  const auth = requireOperatorOrServer(origin);
  if (!auth.ok) {
    return auth.result;
  }

  let players;
  try {
    players = world.getPlayers();
  } catch {
    return {
      status: CustomCommandStatus.Failure,
      message: `${PREFIX} \u00a7cUnable to query online players.`,
    };
  }

  if (players.length === 0) {
    return {
      status: CustomCommandStatus.Success,
      message: `${PREFIX} \u00a77No online players; no active chunks to scan.`,
    };
  }

  /** @type {Map<string, import("@minecraft/server").Dimension>} */
  const activeDims = new Map();
  for (const player of players) {
    try {
      if (!player.isValid) {
        continue;
      }
      const dim = player.dimension;
      activeDims.set(dim.id, dim);
    } catch {
      // Ignore invalid player
    }
  }

  /** @type {Array<{ dimId: string, typeId: string, x: number, z: number }>} */
  const samples = [];
  for (const [dimId, dim] of activeDims) {
    let entities;
    try {
      entities = dim.getEntities();
    } catch {
      continue;
    }
    for (const entity of entities) {
      try {
        if (!entity.isValid) {
          continue;
        }
        const loc = entity.location;
        samples.push({
          dimId,
          typeId: entity.typeId,
          x: loc.x,
          z: loc.z,
        });
      } catch {
        // Ignore transient entity errors
      }
    }
  }

  const hotspots = rankEntityHotspots(samples);
  return {
    status: CustomCommandStatus.Success,
    message: formatHotspotReport(hotspots, samples.length),
  };
}

/**
 * Handler for `/opt:toggle <guard> <enabled>`.
 *
 * @param {import("@minecraft/server").CustomCommandOrigin} origin
 * @param {import("./stateStore.js").OptimizerStore} store
 * @param {unknown} rawGuard
 * @param {unknown} rawEnabled
 */
function handleToggleCommand(origin, store, rawGuard, rawEnabled) {
  const auth = requireOperatorOrServer(origin);
  if (!auth.ok) {
    return auth.result;
  }

  const guardName = normalizeGuardName(rawGuard);
  if (!guardName) {
    return {
      status: CustomCommandStatus.Failure,
      message: `${PREFIX} \u00a7cInvalid guard. Valid guards: \u00a7f${GUARD_NAMES.join(", ")}\u00a7c.`,
    };
  }

  const enabled = Boolean(rawEnabled);
  system.run(() => {
    store.setGuardEnabled(guardName, enabled);
  });

  const label = enabled ? "\u00a7aENABLED" : "\u00a7cDISABLED";
  return {
    status: CustomCommandStatus.Success,
    message: `${PREFIX} \u00a77Guard \u00a7f${guardName} \u00a77is now ${label}\u00a77.`,
  };
}

/**
 * Registers `/opt:tps`, `/opt:status`, `/opt:hotspots`, and `/opt:toggle`
 * during `system.beforeEvents.startup`.
 *
 * @param {import("@minecraft/server").StartupEvent} startupEvent
 * @param {import("./stateStore.js").OptimizerStore} store
 */
export function registerOptimizerCommands(startupEvent, store) {
  const registry = startupEvent.customCommandRegistry;

  registry.registerCommand(
    {
      name: "opt:tps",
      description: "Show current, 1m, and 5m rolling TPS and estimated MSPT",
      permissionLevel: CommandPermissionLevel.Any,
      cheatsRequired: false,
    },
    () => handleTpsCommand(store),
  );

  registry.registerCommand(
    {
      name: "opt:status",
      description: "Show TPS/MSPT, guard states, and total intervention counts (Operators)",
      permissionLevel: CommandPermissionLevel.GameDirectors,
      cheatsRequired: false,
    },
    (origin) => handleStatusCommand(origin, store),
  );

  registry.registerCommand(
    {
      name: "opt:hotspots",
      description: "Scan loaded chunks around online players and show top 5 entity hotspots (Operators)",
      permissionLevel: CommandPermissionLevel.GameDirectors,
      cheatsRequired: false,
    },
    (origin) => handleHotspotsCommand(origin),
  );

  registry.registerCommand(
    {
      name: "opt:toggle",
      description: "Enable or disable a Server Optimizer guard (Operators)",
      permissionLevel: CommandPermissionLevel.GameDirectors,
      cheatsRequired: false,
      mandatoryParameters: [
        { name: "guard", type: CustomCommandParamType.String },
        { name: "enabled", type: CustomCommandParamType.Boolean },
      ],
    },
    (origin, guard, enabled) => handleToggleCommand(origin, store, guard, enabled),
  );
}
