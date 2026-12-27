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
  CustomCommandStatus,
  Player,
  system,
} from "@minecraft/server";
import { PREFIX_SHORT } from "../core/protectionRules.js";
import { OVERWORLD_ID } from "../core/zoneMath.js";
import {
  executeLocalUnstuck,
  safeReturnToOverworldSpawn,
  startRtpTransfer,
} from "./safeTeleport.js";
import { evaluateWorldPosition } from "./stateStore.js";

/**
 * Handler for local `/sp:unstuck` rescue (15s independent cooldown).
 *
 * @param {import("@minecraft/server").CustomCommandOrigin} origin
 * @param {import("./stateStore.js").SpawnProtectionStateStore} stateStore
 * @param {any} config
 */
function handleUnstuckCommand(origin, stateStore, config) {
  const source = origin?.sourceEntity;
  if (!(source instanceof Player)) {
    return {
      status: CustomCommandStatus.Failure,
      message: `${PREFIX_SHORT} \u00a7c/sp:unstuck can only be executed by a player.`,
    };
  }

  if (!config?.unstuck?.enabled) {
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

  if (config.unstuck.protectedZoneOnly) {
    let inZone = false;
    try {
      inZone = evaluateWorldPosition(source.dimension.id, source.location, config).inside;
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
    stateStore.setCooldownSeconds(
      stateStore.unstuckCooldownUntilTick,
      source.id,
      tick,
      config.unstuck.unstuckCooldownSeconds ?? 15,
    );
    executeLocalUnstuck(source, stateStore, config);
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
  const source = origin?.sourceEntity;
  if (!(source instanceof Player)) {
    return {
      status: CustomCommandStatus.Failure,
      message: `${PREFIX_SHORT} \u00a7c/sp:spawn can only be executed by a player.`,
    };
  }

  if (!config?.spawn?.enabled) {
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

  if (config.spawn.protectedZoneOnly) {
    let inZone = false;
    try {
      inZone = evaluateWorldPosition(source.dimension.id, source.location, config).inside;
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
    stateStore.setCooldownSeconds(
      stateStore.spawnCooldownUntilTick,
      source.id,
      tick,
      config.spawn.spawnCooldownSeconds ?? 30,
    );
    safeReturnToOverworldSpawn(source, stateStore, config, {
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
  const source = origin?.sourceEntity;
  if (!(source instanceof Player)) {
    return {
      status: CustomCommandStatus.Failure,
      message: `${PREFIX_SHORT} \u00a7c/sp:rtp can only be executed by a player.`,
    };
  }

  if (!config?.rtp?.enabled) {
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
    inZone = evaluateWorldPosition(dimId, source.location, config).inside;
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
    startRtpTransfer(source, stateStore, config);
  });

  return { status: CustomCommandStatus.Success };
}

/**
 * Registers `/sp:unstuck`, `/sp:spawn`, and `/sp:rtp` during `system.beforeEvents.startup`.
 *
 * @param {import("@minecraft/server").StartupEvent} startupEvent
 * @param {import("./stateStore.js").SpawnProtectionStateStore} stateStore
 * @param {any} config
 */
export function registerSpawnProtectionCommands(startupEvent, stateStore, config) {
  const registry = startupEvent.customCommandRegistry;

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
}
