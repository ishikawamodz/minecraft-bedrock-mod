/**
 * Stable `@minecraft/server` `2.6.0` custom command registration for Gallium (`ishiga:`):
 * - `/ga:tps` (Any - read-only): current / 1m / 5m rolling TPS and estimated MSPT
 * - `/ga:status` (GameDirectors / Op - read-only): TPS/MSPT, guard states, counters
 * - `/ga:hotspots` (GameDirectors / Op - read-only, on-demand): top 5 densest chunks
 * - `/ga:toggle <guard> <enabled>` (GameDirectors / Op): toggle & persist a guard
 * - `/ga:culling` (GameDirectors / Op - read-only): occlusion culling ray budget & cache stats
 *
 * All world-state mutations are deferred via `system.run(...)` out of the
 * command execution context.
 */

import {
  CommandPermissionLevel,
  CustomCommandParamType,
  CustomCommandStatus,
  PlayerPermissionLevel,
  system,
  world,
} from "@minecraft/server";
import { GUARD_NAMES, PREFIX, normalizeGuardName } from "../core/config.js";
import { formatHotspotReport, rankEntityHotspots } from "../core/hotspotScanner.js";
import { formatTpsSummary } from "../core/tpsTracker.js";

function requireOperatorOrServer(origin) {
  const source = origin?.sourceEntity;
  if (source === undefined || source === null) {
    return { ok: true };
  }

  let isValid = false;
  let isOp = false;
  try {
    isValid = Boolean(source.isValid);
    if (isValid) {
      const playerPerm = source.playerPermissionLevel;
      const cmdPerm = source.commandPermissionLevel;
      isOp =
        playerPerm === PlayerPermissionLevel.Operator ||
        (typeof cmdPerm === "number" && cmdPerm >= CommandPermissionLevel.GameDirectors);
    }
  } catch {
    isValid = false;
    isOp = false;
  }

  if (!isValid || !isOp) {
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

  const diag = engine.getDiagnostics();
  const total = store.getTotalInterventions();
  const lines = [
    `${PREFIX} ${formatTpsSummary(snap)}`,
    `\u00a77Guards: ${guardParts.join("\u00a77, ")}`,
    `\u00a77Culling: \u00a7a${diag.culledMobs}\u00a77/\u00a7f${diag.trackedMobs} \u00a77(rays \u00a7f${diag.rays}\u00a77/${diag.maxRays}) \u00a78| \u00a77Interventions: \u00a7f${total}`,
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

  return {
    status: CustomCommandStatus.Success,
    message:
      `${PREFIX} \u00a77Rays: \u00a7f${diag.rays}\u00a77/[${diag.minRays}..${diag.maxRays}] ` +
      `\u00a78| \u00a77Est: \u00a7f${estMs}ms/t ` +
      `\u00a78| \u00a77Culled: \u00a7a${diag.culledMobs}\u00a77/\u00a7f${diag.trackedMobs} \u00a78(${diag.piledMobs} piled, ${diag.trackedPlayers}p) ` +
      `\u00a78| \u00a77Cache: \u00a7f${hitRate}%`,
  };
}

export function handleHotspotsCommand(origin) {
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

export function handleToggleCommand(origin, store, rawGuard, rawEnabled) {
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
 * Registers `/ga:tps`, `/ga:status`, `/ga:hotspots`, `/ga:toggle`, and `/ga:culling`
 * during `system.beforeEvents.startup`.
 *
 * @param {import("@minecraft/server").StartupEvent} startupEvent
 * @param {import("./stateStore.js").GalliumStore} store
 * @param {import("./cullingEngine.js").OcclusionEngine} engine
 */
export function registerGalliumCommands(startupEvent, store, engine) {
  const registry = startupEvent?.customCommandRegistry;
  if (!registry) {
    return;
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
      name: "ga:status",
      description: "Show TPS/MSPT, guard states, culling summary, and intervention counts (Operators)",
      permissionLevel: CommandPermissionLevel.GameDirectors,
      cheatsRequired: false,
    },
    (origin) => handleStatusCommand(origin, store, engine),
  );

  registry.registerCommand(
    {
      name: "ga:hotspots",
      description: "Scan loaded chunks around online players and show top 5 entity hotspots (Operators)",
      permissionLevel: CommandPermissionLevel.GameDirectors,
      cheatsRequired: false,
    },
    (origin) => handleHotspotsCommand(origin),
  );

  registry.registerCommand(
    {
      name: "ga:toggle",
      description: "Enable or disable a Gallium lag-machine guard (Operators)",
      permissionLevel: CommandPermissionLevel.GameDirectors,
      cheatsRequired: false,
      mandatoryParameters: [
        { name: "guard", type: CustomCommandParamType.String },
        { name: "enabled", type: CustomCommandParamType.Boolean },
      ],
    },
    (origin, guard, enabled) => handleToggleCommand(origin, store, guard, enabled),
  );

  registry.registerCommand(
    {
      name: "ga:culling",
      description: "Show Gallium occlusion culling ray budget, estimated ms/tick, culled counts, and cache hit rate (Operators)",
      permissionLevel: CommandPermissionLevel.GameDirectors,
      cheatsRequired: false,
    },
    (origin) => handleCullingCommand(origin, engine),
  );
}
