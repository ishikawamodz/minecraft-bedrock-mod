/**
 * Stable `@minecraft/server` `2.6.0` custom command registration for World Border:
 * - `/wb:status` (Any player, `cheatsRequired: false`, `origin.sourceEntity instanceof Player` guard)
 * - `/wb:set <dimension> <diameter>` (Operators + BDS console, `cheatsRequired: false`)
 * - `/wb:center <dimension> <x> <z>` (Operators + BDS console, `cheatsRequired: false`)
 * - `/wb:toggle <dimension> <enabled>` (Operators + BDS console, `cheatsRequired: false`)
 *
 * All world-state mutations are deferred via `system.run(...)` out of the `before`
 * command execution context.
 */

import {
  CommandPermissionLevel,
  CustomCommandParamType,
  CustomCommandStatus,
  Player,
  PlayerPermissionLevel,
  system,
} from "@minecraft/server";
import {
  MAX_CENTER_COORD,
  OVERWORLD_ID,
  PREFIX_SHORT,
  evaluateBorderPosition,
  formatDimensionName,
  normalizeDimensionArg,
} from "../core/borderMath.js";

const SPAWN_PROTECTION_RTP_OVERLAP_DIAMETER = 2000;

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
      message: `${PREFIX_SHORT} \u00a7cInvalid dimension. Use overworld, nether, or end.`,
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
      message: `${PREFIX_SHORT} \u00a7cInvalid dimension. Use overworld, nether, or end.`,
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
 * Handler for `/wb:toggle <dimension> <enabled>`.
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
      message: `${PREFIX_SHORT} \u00a7cInvalid dimension. Use overworld, nether, or end.`,
    };
  }

  const enabled = Boolean(rawEnabled);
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
 * Registers `/wb:status`, `/wb:set`, `/wb:center`, and `/wb:toggle` during
 * `system.beforeEvents.startup`.
 *
 * @param {import("@minecraft/server").StartupEvent} startupEvent
 * @param {import("./borderStore.js").WorldBorderStore} store
 */
export function registerWorldBorderCommands(startupEvent, store) {
  const registry = startupEvent.customCommandRegistry;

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
      name: "wb:set",
      description: "Set the world border diameter for a dimension (Operators / console)",
      permissionLevel: CommandPermissionLevel.Admin,
      cheatsRequired: false,
      mandatoryParameters: [
        { name: "dimension", type: CustomCommandParamType.String },
        { name: "diameter", type: CustomCommandParamType.Integer },
      ],
    },
    (origin, dimension, diameter) => handleSetCommand(origin, store, dimension, diameter),
  );

  registry.registerCommand(
    {
      name: "wb:center",
      description: "Set the world border center (x, z) for a dimension (Operators / console)",
      permissionLevel: CommandPermissionLevel.Admin,
      cheatsRequired: false,
      mandatoryParameters: [
        { name: "dimension", type: CustomCommandParamType.String },
        { name: "x", type: CustomCommandParamType.Integer },
        { name: "z", type: CustomCommandParamType.Integer },
      ],
    },
    (origin, dimension, x, z) => handleCenterCommand(origin, store, dimension, x, z),
  );

  registry.registerCommand(
    {
      name: "wb:toggle",
      description: "Enable or disable the world border for a dimension (Operators / console)",
      permissionLevel: CommandPermissionLevel.Admin,
      cheatsRequired: false,
      mandatoryParameters: [
        { name: "dimension", type: CustomCommandParamType.String },
        { name: "enabled", type: CustomCommandParamType.Boolean },
      ],
    },
    (origin, dimension, enabled) => handleToggleCommand(origin, store, dimension, enabled),
  );
}
