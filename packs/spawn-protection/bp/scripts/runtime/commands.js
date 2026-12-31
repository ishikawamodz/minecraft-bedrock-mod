/**
 * Stable custom command registration (`/sp:unstuck`, `/sp:spawn`, `/sp:rtp`).
 *
 * Bedrock automatically exposes `/unstuck`, `/spawn`, and `/rtp` chat shortcuts
 * for these namespaced commands; duplicate un-namespaced commands are never registered.
 * All commands set `permissionLevel: CommandPermissionLevel.Any` and `cheatsRequired: false`,
 * validate `origin.sourceEntity instanceof Player`, and defer world mutations via `system.run(...)`.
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
  MAX_ALLOWED_BUILDERS,
  PREFIX_SHORT,
  SPAWN_MAX_CENTER_COORD,
  SPAWN_RADIUS_MAX,
  SPAWN_RADIUS_MIN,
  formatSpawnDimensionName,
  normalizeBuilderName,
  normalizeSpawnDimensionArg,
  normalizeSpawnToggleTarget,
  validateSpawnRadius,
} from "../core/protectionRules.js";
import { NETHER_ID, OVERWORLD_ID, THE_END_ID, resolveDimensionCenter } from "../core/zoneMath.js";
import {
  executeLocalUnstuck,
  safeReturnToOverworldSpawn,
  startRtpTransfer,
} from "./safeTeleport.js";
import { evaluateWorldPosition, getWorldDefaultSpawnSafe } from "./stateStore.js";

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
          message: `${PREFIX_SHORT} \u00a7cOnly Operators or the server console can use this command.`,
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
 * Handler for local `/sp:unstuck` rescue (15s independent cooldown).
 *
 * @param {import("@minecraft/server").CustomCommandOrigin} origin
 * @param {import("./stateStore.js").SpawnProtectionStateStore} stateStore
 * @param {any} config
 */
function handleUnstuckCommand(origin, stateStore, config) {
  const liveConfig = stateStore?.config ?? config;
  const source = origin?.sourceEntity;
  if (!(source instanceof Player)) {
    return {
      status: CustomCommandStatus.Failure,
      message: `${PREFIX_SHORT} \u00a7c/sp:unstuck can only be executed by a player.`,
    };
  }

  if (!liveConfig?.unstuck?.enabled) {
    return {
      status: CustomCommandStatus.Failure,
      message: `${PREFIX_SHORT} \u00a7c/sp:unstuck is currently disabled.`,
    };
  }

  if (stateStore.isTransferPending(source)) {
    return {
      status: CustomCommandStatus.Failure,
      message: `${PREFIX_SHORT} \u00a7eA teleport is already in progress. Please wait.`,
    };
  }

  if (liveConfig.unstuck.protectedZoneOnly) {
    let inZone = false;
    try {
      inZone = evaluateWorldPosition(source.dimension.id, source.location, liveConfig).inside;
    } catch {
      inZone = false;
    }
    if (!inZone) {
      return {
        status: CustomCommandStatus.Failure,
        message: `${PREFIX_SHORT} \u00a7c/sp:unstuck can only be used inside a protected spawn zone.`,
      };
    }
  }

  const nowTick = system.currentTick;
  const remaining = stateStore.getCooldownRemainingSeconds(
    stateStore.unstuckCooldownUntilTick,
    source.id,
    nowTick,
  );
  if (remaining > 0) {
    return {
      status: CustomCommandStatus.Failure,
      message: `${PREFIX_SHORT} \u00a7ePlease wait \u00a76${remaining}s \u00a7ebefore using \u00a7a/sp:unstuck \u00a7eagain.`,
    };
  }

  system.run(() => {
    if (!source.isValid || stateStore.isTransferPending(source)) {
      return;
    }
    const tick = system.currentTick;
    if (stateStore.getCooldownRemainingSeconds(stateStore.unstuckCooldownUntilTick, source.id, tick) > 0) {
      return;
    }
    const cfg = stateStore?.config ?? config;
    stateStore.setCooldownSeconds(
      stateStore.unstuckCooldownUntilTick,
      source.id,
      tick,
      cfg.unstuck.unstuckCooldownSeconds ?? 15,
    );
    executeLocalUnstuck(source, stateStore, cfg);
  });

  return { status: CustomCommandStatus.Success };
}

/**
 * Handler for `/sp:spawn` (30s independent cooldown, returns safely to Overworld spawn).
 *
 * @param {import("@minecraft/server").CustomCommandOrigin} origin
 * @param {import("./stateStore.js").SpawnProtectionStateStore} stateStore
 * @param {any} config
 */
function handleSpawnCommand(origin, stateStore, config) {
  const liveConfig = stateStore?.config ?? config;
  const source = origin?.sourceEntity;
  if (!(source instanceof Player)) {
    return {
      status: CustomCommandStatus.Failure,
      message: `${PREFIX_SHORT} \u00a7c/sp:spawn can only be executed by a player.`,
    };
  }

  if (!liveConfig?.spawn?.enabled) {
    return {
      status: CustomCommandStatus.Failure,
      message: `${PREFIX_SHORT} \u00a7c/sp:spawn is currently disabled.`,
    };
  }

  if (stateStore.isTransferPending(source)) {
    return {
      status: CustomCommandStatus.Failure,
      message: `${PREFIX_SHORT} \u00a7eA teleport is already in progress. Please wait.`,
    };
  }

  if (liveConfig.spawn.protectedZoneOnly) {
    let inZone = false;
    try {
      inZone = evaluateWorldPosition(source.dimension.id, source.location, liveConfig).inside;
    } catch {
      inZone = false;
    }
    if (!inZone) {
      return {
        status: CustomCommandStatus.Failure,
        message: `${PREFIX_SHORT} \u00a7c/sp:spawn can only be used inside a protected spawn zone.`,
      };
    }
  }

  const nowTick = system.currentTick;
  const remaining = stateStore.getCooldownRemainingSeconds(
    stateStore.spawnCooldownUntilTick,
    source.id,
    nowTick,
  );
  if (remaining > 0) {
    return {
      status: CustomCommandStatus.Failure,
      message: `${PREFIX_SHORT} \u00a7ePlease wait \u00a76${remaining}s \u00a7ebefore using \u00a7a/sp:spawn \u00a7eagain.`,
    };
  }

  system.run(() => {
    if (!source.isValid || stateStore.isTransferPending(source)) {
      return;
    }
    const tick = system.currentTick;
    if (stateStore.getCooldownRemainingSeconds(stateStore.spawnCooldownUntilTick, source.id, tick) > 0) {
      return;
    }
    const cfg = stateStore?.config ?? config;
    stateStore.setCooldownSeconds(
      stateStore.spawnCooldownUntilTick,
      source.id,
      tick,
      cfg.spawn.spawnCooldownSeconds ?? 30,
    );
    safeReturnToOverworldSpawn(source, stateStore, cfg, {
      notifyMessage: `${PREFIX_SHORT} \u00a7aSafely returned to Overworld spawn.`,
    });
  });

  return { status: CustomCommandStatus.Success };
}

/**
 * Handler for chunk-safe `/sp:rtp`.
 *
 * @param {import("@minecraft/server").CustomCommandOrigin} origin
 * @param {import("./stateStore.js").SpawnProtectionStateStore} stateStore
 * @param {any} config
 */
function handleRtpCommand(origin, stateStore, config) {
  const liveConfig = stateStore?.config ?? config;
  const source = origin?.sourceEntity;
  if (!(source instanceof Player)) {
    return {
      status: CustomCommandStatus.Failure,
      message: `${PREFIX_SHORT} \u00a7c/sp:rtp can only be executed by a player.`,
    };
  }

  if (!liveConfig?.rtp?.enabled) {
    return {
      status: CustomCommandStatus.Failure,
      message: `${PREFIX_SHORT} \u00a7c/sp:rtp is currently disabled.`,
    };
  }

  if (stateStore.isTransferPending(source)) {
    return {
      status: CustomCommandStatus.Failure,
      message: `${PREFIX_SHORT} \u00a7eA teleport is already in progress. Please wait.`,
    };
  }

  let dimId = "";
  let inZone = false;
  try {
    dimId = source.dimension.id;
    inZone = evaluateWorldPosition(dimId, source.location, liveConfig).inside;
  } catch {
    dimId = "";
    inZone = false;
  }

  if (dimId !== OVERWORLD_ID) {
    if (inZone) {
      return {
        status: CustomCommandStatus.Failure,
        message: `${PREFIX_SHORT} \u00a7eYou must be in Overworld spawn to use \u00a7a/sp:rtp\u00a7e. Run \u00a7a/sp:spawn \u00a7efirst.`,
      };
    }
    return {
      status: CustomCommandStatus.Failure,
      message: `${PREFIX_SHORT} \u00a7c/sp:rtp can only be used from inside Overworld spawn protection.`,
    };
  }

  if (!inZone) {
    return {
      status: CustomCommandStatus.Failure,
      message: `${PREFIX_SHORT} \u00a7c/sp:rtp can only be used from inside Overworld spawn protection.`,
    };
  }

  const nowTick = system.currentTick;
  const remaining = stateStore.getCooldownRemainingSeconds(
    stateStore.rtpCooldownUntilTick,
    source.id,
    nowTick,
  );
  if (remaining > 0) {
    return {
      status: CustomCommandStatus.Failure,
      message: `${PREFIX_SHORT} \u00a7ePlease wait \u00a76${remaining}s \u00a7ebefore using \u00a7a/sp:rtp \u00a7eagain.`,
    };
  }

  if (stateStore.globalRtpThrottleUntilTick > nowTick) {
    const globalWait = Math.max(1, Math.ceil((stateStore.globalRtpThrottleUntilTick - nowTick) / 20));
    return {
      status: CustomCommandStatus.Failure,
      message: `${PREFIX_SHORT} \u00a7eServer RTP is busy. Please try again in \u00a76${globalWait}s\u00a7e.`,
    };
  }

  system.run(() => {
    if (!source.isValid || stateStore.isTransferPending(source)) {
      return;
    }
    const tick = system.currentTick;
    if (
      stateStore.getCooldownRemainingSeconds(stateStore.rtpCooldownUntilTick, source.id, tick) > 0 ||
      stateStore.globalRtpThrottleUntilTick > tick
    ) {
      return;
    }
    startRtpTransfer(source, stateStore, stateStore?.config ?? config);
  });

  return { status: CustomCommandStatus.Success };
}

/**
 * Handler for `/sp:status` (Operators / server console).
 *
 * @param {import("@minecraft/server").CustomCommandOrigin} origin
 * @param {import("./stateStore.js").SpawnProtectionStateStore} stateStore
 */
function handleStatusCommand(origin, stateStore) {
  const auth = requireOperatorOrServer(origin);
  if (!auth.ok) {
    return auth.result;
  }

  const cfg = stateStore.config;
  const defaultSpawn = getWorldDefaultSpawnSafe();
  const fmtFlag = (v) => (v ? "\u00a7aON" : "\u00a7cOFF");
  const fmtDim = (dimId, label) => {
    const d = cfg.dimensions[dimId];
    const c = resolveDimensionCenter(dimId, cfg, defaultSpawn);
    return `\u00a7f${label}: ${fmtFlag(d.enabled)} \u00a77(r=${d.radius}, ${c.x},${c.z})`;
  };

  const buildersCount = stateStore.allowedBuilders.size;
  const message =
    `${PREFIX_SHORT} ${fmtDim(OVERWORLD_ID, "OW")} \u00a78| ${fmtDim(NETHER_ID, "Nether")} \u00a78| ${fmtDim(THE_END_ID, "End")}\n` +
    `\u00a77Toggles: buffs=${fmtFlag(cfg.buffs.enabled)}\u00a77 pvp=${fmtFlag(cfg.pvp.enabled)}\u00a77 hostiles=${fmtFlag(cfg.hostileMobs.enabled)}\u00a77 border=${fmtFlag(cfg.visualBorder.enabled)}\u00a77 adventure=${fmtFlag(cfg.adventureMode.enabled)}\u00a77 \u00a78| \u00a77Builders: \u00a7f${buildersCount}`;

  return { status: CustomCommandStatus.Success, message };
}

/**
 * Handler for `/sp:toggle <target> <enabled>` (Operators / server console).
 *
 * @param {import("@minecraft/server").CustomCommandOrigin} origin
 * @param {import("./stateStore.js").SpawnProtectionStateStore} stateStore
 * @param {unknown} rawTarget
 * @param {unknown} rawEnabled
 */
function handleToggleCommand(origin, stateStore, rawTarget, rawEnabled) {
  const auth = requireOperatorOrServer(origin);
  if (!auth.ok) {
    return auth.result;
  }

  const target = normalizeSpawnToggleTarget(rawTarget);
  if (!target) {
    return {
      status: CustomCommandStatus.Failure,
      message: `${PREFIX_SHORT} \u00a7cInvalid target. Use: overworld, nether, the_end, buffs, pvp, hostiles, border, adventure_mode.`,
    };
  }

  const enabled = Boolean(rawEnabled);
  system.run(() => {
    stateStore.setToggle(target, enabled);
  });

  const label = enabled ? "\u00a7aENABLED" : "\u00a7cDISABLED";
  return {
    status: CustomCommandStatus.Success,
    message: `${PREFIX_SHORT} \u00a7f${target} \u00a77is now ${label}\u00a77.`,
  };
}

/**
 * Handler for `/sp:set <dimension> <radius>` (Operators / server console).
 *
 * @param {import("@minecraft/server").CustomCommandOrigin} origin
 * @param {import("./stateStore.js").SpawnProtectionStateStore} stateStore
 * @param {unknown} rawDimension
 * @param {unknown} rawRadius
 */
function handleSetCommand(origin, stateStore, rawDimension, rawRadius) {
  const auth = requireOperatorOrServer(origin);
  if (!auth.ok) {
    return auth.result;
  }

  const dimId = normalizeSpawnDimensionArg(rawDimension);
  if (!dimId) {
    return {
      status: CustomCommandStatus.Failure,
      message: `${PREFIX_SHORT} \u00a7cInvalid dimension. Use overworld, nether, or the_end.`,
    };
  }

  const radius = validateSpawnRadius(rawRadius);
  if (radius === null) {
    return {
      status: CustomCommandStatus.Failure,
      message: `${PREFIX_SHORT} \u00a7cRadius must be between \u00a7f${SPAWN_RADIUS_MIN} \u00a7cand \u00a7f${SPAWN_RADIUS_MAX}\u00a7c.`,
    };
  }

  const dimName = formatSpawnDimensionName(dimId);
  system.run(() => {
    stateStore.setDimensionRadius(dimId, radius);
  });

  return {
    status: CustomCommandStatus.Success,
    message: `${PREFIX_SHORT} \u00a7aSet \u00a7f${dimName} \u00a7aspawn protection radius to \u00a7f${radius}\u00a7a.`,
  };
}

/**
 * Handler for `/sp:center <dimension> <x> <z>` (Operators / server console).
 *
 * @param {import("@minecraft/server").CustomCommandOrigin} origin
 * @param {import("./stateStore.js").SpawnProtectionStateStore} stateStore
 * @param {unknown} rawDimension
 * @param {unknown} rawX
 * @param {unknown} rawZ
 */
function handleCenterCommand(origin, stateStore, rawDimension, rawX, rawZ) {
  const auth = requireOperatorOrServer(origin);
  if (!auth.ok) {
    return auth.result;
  }

  const dimId = normalizeSpawnDimensionArg(rawDimension);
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
    Math.abs(x) > SPAWN_MAX_CENTER_COORD ||
    Math.abs(z) > SPAWN_MAX_CENTER_COORD
  ) {
    return {
      status: CustomCommandStatus.Failure,
      message: `${PREFIX_SHORT} \u00a7cCenter coordinates must be between -${SPAWN_MAX_CENTER_COORD} and ${SPAWN_MAX_CENTER_COORD}.`,
    };
  }

  const ix = Math.trunc(x);
  const iz = Math.trunc(z);
  const dimName = formatSpawnDimensionName(dimId);

  system.run(() => {
    stateStore.setDimensionCenter(dimId, ix, iz);
  });

  return {
    status: CustomCommandStatus.Success,
    message: `${PREFIX_SHORT} \u00a7aSet \u00a7f${dimName} \u00a7aspawn center to \u00a7f(${ix}, ${iz})\u00a7a.`,
  };
}

/**
 * Handler for `/sp:allow <player> <enabled>` (Operators / server console).
 *
 * @param {import("@minecraft/server").CustomCommandOrigin} origin
 * @param {import("./stateStore.js").SpawnProtectionStateStore} stateStore
 * @param {unknown} rawPlayerName
 * @param {unknown} rawEnabled
 */
function handleAllowCommand(origin, stateStore, rawPlayerName, rawEnabled) {
  const auth = requireOperatorOrServer(origin);
  if (!auth.ok) {
    return auth.result;
  }

  const name = normalizeBuilderName(rawPlayerName);
  if (!name) {
    return {
      status: CustomCommandStatus.Failure,
      message: `${PREFIX_SHORT} \u00a7cProvide a valid player name.`,
    };
  }

  const enabled = Boolean(rawEnabled);
  if (enabled && !stateStore.allowedBuilders.has(name) && stateStore.allowedBuilders.size >= MAX_ALLOWED_BUILDERS) {
    return {
      status: CustomCommandStatus.Failure,
      message: `${PREFIX_SHORT} \u00a7cAllowed builder list is full (max ${MAX_ALLOWED_BUILDERS}).`,
    };
  }

  system.run(() => {
    stateStore.setAllowedBuilder(name, enabled);
  });

  return {
    status: CustomCommandStatus.Success,
    message: enabled
      ? `${PREFIX_SHORT} \u00a7aGranted spawn build access to \u00a7f${name}\u00a7a.`
      : `${PREFIX_SHORT} \u00a7eRevoked spawn build access from \u00a7f${name}\u00a7e.`,
  };
}

/**
 * Registers player commands (`/sp:unstuck`, `/sp:spawn`, `/sp:rtp`) and Operator/console
 * admin commands (`/sp:status`, `/sp:toggle`, `/sp:set`, `/sp:center`, `/sp:allow`)
 * during `system.beforeEvents.startup`.
 *
 * @param {import("@minecraft/server").StartupEvent} startupEvent
 * @param {import("./stateStore.js").SpawnProtectionStateStore} stateStore
 * @param {any} [config]
 */
export function registerSpawnProtectionCommands(startupEvent, stateStore, config = stateStore?.config) {
  const registry = startupEvent.customCommandRegistry;
  const opLevel = CommandPermissionLevel.GameDirectors ?? CommandPermissionLevel.Admin;

  registry.registerCommand(
    {
      name: "sp:unstuck",
      description: "Escape to a nearby safe spot if trapped inside a protected spawn zone",
      permissionLevel: CommandPermissionLevel.Any,
      cheatsRequired: false,
    },
    (origin) => handleUnstuckCommand(origin, stateStore, config),
  );

  registry.registerCommand(
    {
      name: "sp:spawn",
      description: "Return to Overworld spawn from inside a protected zone",
      permissionLevel: CommandPermissionLevel.Any,
      cheatsRequired: false,
    },
    (origin) => handleSpawnCommand(origin, stateStore, config),
  );

  registry.registerCommand(
    {
      name: "sp:rtp",
      description: "Randomly teleport outside Overworld spawn protection",
      permissionLevel: CommandPermissionLevel.Any,
      cheatsRequired: false,
    },
    (origin) => handleRtpCommand(origin, stateStore, config),
  );

  registry.registerCommand(
    {
      name: "sp:status",
      description: "Show live Spawn Protection zones, toggles, and allowed builder count",
      permissionLevel: opLevel,
      cheatsRequired: false,
    },
    (origin) => handleStatusCommand(origin, stateStore),
  );

  registry.registerCommand(
    {
      name: "sp:toggle",
      description: "Enable or disable a Spawn Protection dimension or subsystem live",
      permissionLevel: opLevel,
      cheatsRequired: false,
      mandatoryParameters: [
        { name: "target", type: CustomCommandParamType.String },
        { name: "enabled", type: CustomCommandParamType.Boolean },
      ],
    },
    (origin, target, enabled) => handleToggleCommand(origin, stateStore, target, enabled),
  );

  registry.registerCommand(
    {
      name: "sp:set",
      description: "Set Spawn Protection radius (16..10000) for a dimension live",
      permissionLevel: opLevel,
      cheatsRequired: false,
      mandatoryParameters: [
        { name: "dimension", type: CustomCommandParamType.String },
        { name: "radius", type: CustomCommandParamType.Integer },
      ],
    },
    (origin, dimension, radius) => handleSetCommand(origin, stateStore, dimension, radius),
  );

  registry.registerCommand(
    {
      name: "sp:center",
      description: "Set Spawn Protection center (x, z) for a dimension live",
      permissionLevel: opLevel,
      cheatsRequired: false,
      mandatoryParameters: [
        { name: "dimension", type: CustomCommandParamType.String },
        { name: "x", type: CustomCommandParamType.Integer },
        { name: "z", type: CustomCommandParamType.Integer },
      ],
    },
    (origin, dimension, x, z) => handleCenterCommand(origin, stateStore, dimension, x, z),
  );

  registry.registerCommand(
    {
      name: "sp:allow",
      description: "Grant or revoke spawn build exemption for a player",
      permissionLevel: opLevel,
      cheatsRequired: false,
      mandatoryParameters: [
        { name: "player", type: CustomCommandParamType.String },
        { name: "enabled", type: CustomCommandParamType.Boolean },
      ],
    },
    (origin, player, enabled) => handleAllowCommand(origin, stateStore, player, enabled),
  );
}
