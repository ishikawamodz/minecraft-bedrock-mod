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
import { OVERWORLD_ID } from "../core/zoneMath.js";
import { safeReturnToOverworldSpawn, startRtpTransfer } from "./safeTeleport.js";
import { evaluateWorldPosition } from "./stateStore.js";

/**
 * Shared handler for `/sp:unstuck` and `/sp:spawn`.
 *
 * @param {import("@minecraft/server").CustomCommandOrigin} origin
 * @param {import("./stateStore.js").SpawnProtectionStateStore} stateStore
 * @param {any} config
 * @param {string} commandLabel
 */
function handleSpawnReturnCommand(origin, stateStore, config, commandLabel) {
  const source = origin?.sourceEntity;
  if (!(source instanceof Player)) {
    return {
      status: CustomCommandStatus.Failure,
      message: `${commandLabel} can only be executed by a player.`,
    };
  }

  if (!config?.unstuck?.enabled) {
    return {
      status: CustomCommandStatus.Failure,
      message: `${commandLabel} is currently disabled.`,
    };
  }

  if (stateStore.isTransferPending(source)) {
    return {
      status: CustomCommandStatus.Failure,
      message: "A teleport is already in progress. Please wait.",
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
        message: `${commandLabel} can only be used while inside a protected spawn zone.`,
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
      message: `Please wait ${remaining}s before using /sp:spawn or /sp:unstuck again.`,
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
      config.unstuck.cooldownSeconds ?? 30,
    );
    safeReturnToOverworldSpawn(source, stateStore, config, {
      notifyMessage: "[Spawn Protection] Safely returned to Overworld spawn.",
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
      message: "/sp:rtp can only be executed by a player.",
    };
  }

  if (!config?.rtp?.enabled) {
    return {
      status: CustomCommandStatus.Failure,
      message: "/sp:rtp is currently disabled.",
    };
  }

  if (stateStore.isTransferPending(source)) {
    return {
      status: CustomCommandStatus.Failure,
      message: "A teleport is already in progress. Please wait.",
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
        message: "You must be in Overworld spawn to use /sp:rtp. Run /sp:spawn first.",
      };
    }
    return {
      status: CustomCommandStatus.Failure,
      message: "/sp:rtp can only be used from inside Overworld spawn protection.",
    };
  }

  if (!inZone) {
    return {
      status: CustomCommandStatus.Failure,
      message: "/sp:rtp can only be used from inside Overworld spawn protection.",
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
      message: `Please wait ${remaining}s before using /sp:rtp again.`,
    };
  }

  if (stateStore.globalRtpThrottleUntilTick > nowTick) {
    const globalWait = Math.max(1, Math.ceil((stateStore.globalRtpThrottleUntilTick - nowTick) / 20));
    return {
      status: CustomCommandStatus.Failure,
      message: `Server RTP is busy. Please try again in ${globalWait}s.`,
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
      description: "Safely return to Overworld spawn if stuck inside a protected zone",
      permissionLevel: CommandPermissionLevel.Any,
      cheatsRequired: false,
    },
    (origin) => handleSpawnReturnCommand(origin, stateStore, config, "/sp:unstuck"),
  );

  registry.registerCommand(
    {
      name: "sp:spawn",
      description: "Return to Overworld spawn from inside a protected zone",
      permissionLevel: CommandPermissionLevel.Any,
      cheatsRequired: false,
    },
    (origin) => handleSpawnReturnCommand(origin, stateStore, config, "/sp:spawn"),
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
