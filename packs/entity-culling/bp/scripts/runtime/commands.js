// Stable @minecraft/server 2.6.0 custom command registration for Entity Culling (ishiec:).
// Registers /ec:status (GameDirectors / Op, cheatsRequired: false).

import {
  CommandPermissionLevel,
  CustomCommandStatus,
  PlayerPermissionLevel,
} from "@minecraft/server";

const PREFIX = "\u00a78[\u00a7bEntity Culling\u00a78]";

/**
 * Throw-safe Op/console permission check.
 * Allows server console (no sourceEntity) or a valid Operator player.
 *
 * @param {import("@minecraft/server").CustomCommandOrigin | undefined} origin
 * @returns {{ ok: true } | { ok: false, result: { status: any, message: string } }}
 */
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
        message: `${PREFIX} \u00a7cOnly Operators or the server console can use /ec:status.`,
      },
    };
  }

  return { ok: true };
}

/**
 * Handles `/ec:status`.
 *
 * @param {import("@minecraft/server").CustomCommandOrigin | undefined} origin
 * @param {import("./cullingEngine.js").OcclusionEngine} engine
 */
export function handleStatusCommand(origin, engine) {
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
      `\u00a78| \u00a77Culled: \u00a7a${diag.culledMobs}\u00a77/\u00a7f${diag.trackedMobs} \u00a78(${diag.trackedPlayers}p) ` +
      `\u00a78| \u00a77Cache: \u00a7f${hitRate}%`,
  };
}

/**
 * Registers `/ec:status` during `system.beforeEvents.startup`.
 *
 * @param {import("@minecraft/server").StartupEvent} startupEvent
 * @param {import("./cullingEngine.js").OcclusionEngine} engine
 */
export function registerEntityCullingCommands(startupEvent, engine) {
  const registry = startupEvent?.customCommandRegistry;
  if (!registry) {
    return;
  }

  registry.registerCommand(
    {
      name: "ec:status",
      description: "Show Entity Culling ray budget, estimated ms/tick, culled counts, and cache hit rate (Operators)",
      permissionLevel: CommandPermissionLevel.GameDirectors,
      cheatsRequired: false,
    },
    (origin) => handleStatusCommand(origin, engine),
  );
}
