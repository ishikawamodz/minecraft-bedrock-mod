/**
 * Stable CustomCommandRegistry command registration for Essentials (`es:` namespace).
 *
 * Every command sets `cheatsRequired: false`, validates arguments synchronously,
 * and defers all world/entity/property mutations inside `system.run(...)`.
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
import { CONFIG_KEYS, PACK_VERSION, PREFIX, parseConfigValue } from "../logic/config.js";
import {
  countPendingImports,
  deleteHome,
  getHome,
  listHomes,
  normalizeHomeName,
  normalizePlayerKey,
  sanitizeLocation,
  setHome,
} from "../logic/homeLogic.js";
import { resolveOnlinePlayer } from "../logic/playerLookup.js";
import {
  acceptRequest,
  cancelRequest,
  countActiveRequests,
  createRequest,
  denyRequest,
  getIncomingRequests,
  getOutgoingRequests,
  parseTprCommandArgs,
} from "../logic/tprLogic.js";
import { openEssentialsGui } from "./gui.js";
import { applyPlayerTpsHudMode, formatCoords, safeSendMessage } from "./stateStore.js";

const HOME_ACTIONS = [
  "set",
  "tp",
  "go",
  "teleport",
  "del",
  "delete",
  "remove",
  "list",
  "on",
  "off",
];

const TPS_MODES = ["toggle", "actionbar", "subtitle", "off"];

/**
 * Verifies that an admin command origin is either the BDS console/server
 * (no `sourceEntity`) or an Operator `Player`.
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
 * Ensures the command origin is an online `Player`.
 *
 * @param {import("@minecraft/server").CustomCommandOrigin} origin
 * @param {string} cmdName
 * @returns {{ ok: true, player: import("@minecraft/server").Player } | { ok: false, result: { status: any, message: string } }}
 */
function requirePlayer(origin, cmdName) {
  const source = origin?.sourceEntity;
  if (!(source instanceof Player)) {
    return {
      ok: false,
      result: {
        status: CustomCommandStatus.Failure,
        message: `${PREFIX} \u00a7c${cmdName} can only be executed by a player.`,
      },
    };
  }
  return { ok: true, player: source };
}

/**
 * Formats a playerLookup failure into a clear user message.
 *
 * @param {{ reason: string, matches: string[] }} lookup
 * @param {string} rawInput
 * @returns {string}
 */
function formatLookupFailure(lookup, rawInput) {
  if (lookup.reason === "empty") {
    return `${PREFIX} \u00a7cPlease provide a player name.`;
  }
  if (lookup.reason === "self") {
    return `${PREFIX} \u00a7cYou cannot target yourself.`;
  }
  if (lookup.reason === "ambiguous") {
    return `${PREFIX} \u00a7eMultiple players match "${rawInput}": \u00a7f${lookup.matches.join(", ")}\u00a7e.`;
  }
  return `${PREFIX} \u00a7cPlayer "${rawInput}" is not online.`;
}

function handleGuiCommand(origin, stateStore) {
  const check = requirePlayer(origin, "/es:gui");
  if (!check.ok) return check.result;
  const player = check.player;

  system.run(() => {
    openEssentialsGui(player, stateStore);
  });

  return {
    status: CustomCommandStatus.Success,
    message: `${PREFIX} \u00a77Close chat to open Essentials menu...`,
  };
}

function handleHomeCommand(origin, stateStore, rawAction, rawName) {
  const trimmedAction =
    rawAction === undefined || rawAction === null ? "" : String(rawAction).trim().toLowerCase();
  const action = trimmedAction.length === 0 ? "list" : trimmedAction;

  if (!HOME_ACTIONS.includes(action)) {
    return {
      status: CustomCommandStatus.Failure,
      message: `${PREFIX} \u00a7cUnknown home action. Use: set, tp, go, del, remove, list, on, off.`,
    };
  }

  if (action === "on" || action === "off") {
    const auth = requireOperatorOrServer(origin);
    if (!auth.ok) return auth.result;
    const enabled = action === "on";
    system.run(() => {
      stateStore.config.homesEnabled = enabled;
      stateStore.saveConfigToWorld();
    });
    return {
      status: CustomCommandStatus.Success,
      message: enabled
        ? `${PREFIX} \u00a7aHomes are now \u00a7fENABLED\u00a7a.`
        : `${PREFIX} \u00a7eHomes are now \u00a7fDISABLED\u00a7e.`,
    };
  }

  const check = requirePlayer(origin, "/es:home");
  if (!check.ok) return check.result;
  const player = check.player;

  if (!stateStore.config.homesEnabled) {
    return {
      status: CustomCommandStatus.Failure,
      message: `${PREFIX} \u00a7cHomes are currently disabled.`,
    };
  }

  if (action === "list") {
    const homes = listHomes(stateStore.readPlayerHomes(player));
    if (homes.length === 0) {
      return {
        status: CustomCommandStatus.Success,
        message: `${PREFIX} \u00a77You have no homes set. Use \u00a7a/home set [name]\u00a77.`,
      };
    }
    const items = homes.map((h) => `\u00a7f${h.name} \u00a77[${formatCoords(h)}\u00a77]`);
    return {
      status: CustomCommandStatus.Success,
      message: `${PREFIX} \u00a7bHomes (${homes.length}/${stateStore.config.maxHomes}): ${items.join("\u00a77, ")}`,
    };
  }

  const normalizedName = normalizeHomeName(rawName);
  if (!normalizedName) {
    return {
      status: CustomCommandStatus.Failure,
      message: `${PREFIX} \u00a7cInvalid home name. Use 1-24 letters, numbers, "_" or "-".`,
    };
  }

  if (action === "set") {
    const loc = stateStore.capturePlayerLocation(player);
    if (!loc) {
      return {
        status: CustomCommandStatus.Failure,
        message: `${PREFIX} \u00a7cCould not read your current location.`,
      };
    }
    const currentHomes = stateStore.readPlayerHomes(player);
    const preview = setHome(currentHomes, normalizedName, loc, stateStore.config.maxHomes);
    if (!preview.ok) {
      if (preview.reason === "limit_reached") {
        return {
          status: CustomCommandStatus.Failure,
          message: `${PREFIX} \u00a7cHome limit reached (\u00a7f${preview.maxHomes}\u00a7c). Delete a home first.`,
        };
      }
      return {
        status: CustomCommandStatus.Failure,
        message: `${PREFIX} \u00a7cCould not set home "${normalizedName}".`,
      };
    }

    system.run(() => {
      if (!player.isValid) return;
      const latestLoc = stateStore.capturePlayerLocation(player) ?? loc;
      const latestHomes = stateStore.readPlayerHomes(player);
      const res = setHome(latestHomes, normalizedName, latestLoc, stateStore.config.maxHomes);
      if (!res.ok) {
        safeSendMessage(player, `${PREFIX} \u00a7cCould not set home "${normalizedName}".`);
        return;
      }
      if (!stateStore.writePlayerHomes(player, res.homes)) {
        safeSendMessage(player, `${PREFIX} \u00a7cFailed to save home "${normalizedName}".`);
        return;
      }
      safeSendMessage(
        player,
        `${PREFIX} \u00a7a${res.replaced ? "Updated" : "Set"} home \u00a7f${res.name} \u00a7aat ${formatCoords(res.home)}\u00a7a.`,
      );
    });
    return { status: CustomCommandStatus.Success };
  }

  if (action === "del" || action === "delete" || action === "remove") {
    const currentHomes = stateStore.readPlayerHomes(player);
    const preview = deleteHome(currentHomes, normalizedName);
    if (!preview.ok) {
      return {
        status: CustomCommandStatus.Failure,
        message: `${PREFIX} \u00a7cHome "${normalizedName}" not found.`,
      };
    }

    system.run(() => {
      if (!player.isValid) return;
      const latest = stateStore.readPlayerHomes(player);
      const res = deleteHome(latest, normalizedName);
      if (!res.ok) {
        safeSendMessage(player, `${PREFIX} \u00a7cHome "${normalizedName}" not found.`);
        return;
      }
      stateStore.writePlayerHomes(player, res.homes);
      safeSendMessage(player, `${PREFIX} \u00a7eDeleted home \u00a7f${res.name}\u00a7e.`);
    });
    return { status: CustomCommandStatus.Success };
  }

  // tp / go / teleport
  const remaining = stateStore.getCooldownRemainingSec(
    stateStore.homeCooldownUntilTick,
    player.id,
    system.currentTick,
  );
  if (remaining > 0) {
    return {
      status: CustomCommandStatus.Failure,
      message: `${PREFIX} \u00a7ePlease wait \u00a76${remaining}s \u00a7ebefore teleporting to a home again.`,
    };
  }

  const currentHomes = stateStore.readPlayerHomes(player);
  const found = getHome(currentHomes, normalizedName);
  if (!found.ok) {
    return {
      status: CustomCommandStatus.Failure,
      message: `${PREFIX} \u00a7cHome "${normalizedName}" not found.`,
    };
  }

  system.run(() => {
    if (!player.isValid) return;
    const tick = system.currentTick;
    if (stateStore.getCooldownRemainingSec(stateStore.homeCooldownUntilTick, player.id, tick) > 0) {
      return;
    }
    const latest = getHome(stateStore.readPlayerHomes(player), normalizedName);
    if (!latest.ok) {
      safeSendMessage(player, `${PREFIX} \u00a7cHome "${normalizedName}" not found.`);
      return;
    }
    const tp = stateStore.safeTeleport(player, latest.home, { recordBack: true });
    if (!tp.ok) {
      safeSendMessage(player, `${PREFIX} \u00a7c${tp.reason}`);
      return;
    }
    stateStore.setCooldownSec(
      stateStore.homeCooldownUntilTick,
      player.id,
      tick,
      stateStore.config.homeCooldownSec,
    );
    safeSendMessage(
      player,
      `${PREFIX} \u00a7aTeleported to home \u00a7f${latest.name} \u00a7a(${formatCoords(latest.home)}\u00a7a).`,
    );
  });

  return { status: CustomCommandStatus.Success };
}

function handleTprAccept(target, stateStore, rawRequester) {
  if (!stateStore.config.tprEnabled) {
    return {
      status: CustomCommandStatus.Failure,
      message: `${PREFIX} \u00a7cTeleport requests are currently disabled.`,
    };
  }

  let requestedId = null;
  if (typeof rawRequester === "string" && rawRequester.trim().length > 0) {
    const incomingRequesters = getIncomingRequests(
      stateStore.tprState,
      target.id,
      system.currentTick,
    ).map((r) => ({ id: r.requesterId, name: r.requesterName }));
    const lookup = resolveOnlinePlayer(rawRequester, incomingRequesters, target.name);
    if (!lookup.ok) {
      return {
        status: CustomCommandStatus.Failure,
        message:
          lookup.reason === "not_found"
            ? `${PREFIX} \u00a7cNo pending teleport request from "${rawRequester}".`
            : formatLookupFailure(lookup, rawRequester),
      };
    }
    requestedId = lookup.player.id;
  }

  const accepted = acceptRequest(stateStore.tprState, {
    targetId: target.id,
    requesterId: requestedId,
    nowTick: system.currentTick,
  });

  if (!accepted.ok) {
    return {
      status: CustomCommandStatus.Failure,
      message:
        accepted.reason === "not_found"
          ? `${PREFIX} \u00a7cNo pending teleport request from that player.`
          : `${PREFIX} \u00a7eYou have no pending teleport requests.`,
    };
  }

  const req = accepted.request;
  system.run(() => {
    if (!target.isValid) return;
    const requester = world.getAllPlayers().find((p) => p.isValid && p.id === req.requesterId);
    if (!requester) {
      safeSendMessage(target, `${PREFIX} \u00a7c${req.requesterName} is no longer online.`);
      return;
    }
    const dest = stateStore.capturePlayerLocation(target);
    if (!dest) {
      safeSendMessage(target, `${PREFIX} \u00a7cCould not read your current location.`);
      return;
    }
    const tp = stateStore.safeTeleport(requester, dest, { recordBack: true });
    if (!tp.ok) {
      safeSendMessage(target, `${PREFIX} \u00a7cTeleport failed: ${tp.reason}`);
      safeSendMessage(requester, `${PREFIX} \u00a7cTeleport failed: ${tp.reason}`);
      return;
    }
    safeSendMessage(
      target,
      `${PREFIX} \u00a7aAccepted teleport request from \u00a7f${requester.name}\u00a7a.`,
    );
    safeSendMessage(requester, `${PREFIX} \u00a7aTeleported to \u00a7f${target.name}\u00a7a.`);
  });

  return { status: CustomCommandStatus.Success };
}

function handleTprDeny(target, stateStore, rawRequester) {
  let requestedId = null;
  if (typeof rawRequester === "string" && rawRequester.trim().length > 0) {
    const incomingRequesters = getIncomingRequests(
      stateStore.tprState,
      target.id,
      system.currentTick,
    ).map((r) => ({ id: r.requesterId, name: r.requesterName }));
    const lookup = resolveOnlinePlayer(rawRequester, incomingRequesters, target.name);
    if (!lookup.ok) {
      return {
        status: CustomCommandStatus.Failure,
        message:
          lookup.reason === "not_found"
            ? `${PREFIX} \u00a7cNo pending teleport request from "${rawRequester}".`
            : formatLookupFailure(lookup, rawRequester),
      };
    }
    requestedId = lookup.player.id;
  }

  const denied = denyRequest(stateStore.tprState, {
    targetId: target.id,
    requesterId: requestedId,
    nowTick: system.currentTick,
  });

  if (!denied.ok) {
    return {
      status: CustomCommandStatus.Failure,
      message:
        denied.reason === "not_found"
          ? `${PREFIX} \u00a7cNo pending teleport request from that player.`
          : `${PREFIX} \u00a7eYou have no pending teleport requests.`,
    };
  }

  const req = denied.request;
  system.run(() => {
    const requester = world.getAllPlayers().find((p) => p.isValid && p.id === req.requesterId);
    if (requester) {
      safeSendMessage(requester, `${PREFIX} \u00a7c${target.name} denied your teleport request.`);
    }
  });

  return {
    status: CustomCommandStatus.Success,
    message: `${PREFIX} \u00a7eDenied teleport request from \u00a7f${req.requesterName}\u00a7e.`,
  };
}

function handleTprCancel(requester, stateStore) {
  const res = cancelRequest(stateStore.tprState, {
    requesterId: requester.id,
    nowTick: system.currentTick,
  });

  if (!res.ok) {
    return {
      status: CustomCommandStatus.Failure,
      message: `${PREFIX} \u00a7eYou have no active outgoing teleport requests.`,
    };
  }

  system.run(() => {
    const players = world.getAllPlayers();
    for (const req of res.cancelled) {
      const target = players.find((p) => p.isValid && p.id === req.targetId);
      if (target) {
        safeSendMessage(target, `${PREFIX} \u00a77${requester.name} cancelled their teleport request.`);
      }
    }
  });

  return {
    status: CustomCommandStatus.Success,
    message: `${PREFIX} \u00a7eCancelled \u00a7f${res.cancelled.length} \u00a7eoutgoing teleport request(s).`,
  };
}

function handleTprToggle(player, stateStore) {
  const prefs = stateStore.readPlayerPrefs(player);
  const nextVal = !prefs.tpToggle;

  system.run(() => {
    if (!player.isValid) return;
    const latest = stateStore.readPlayerPrefs(player);
    latest.tpToggle = nextVal;
    stateStore.writePlayerPrefs(player, latest);
  });

  return {
    status: CustomCommandStatus.Success,
    message: nextVal
      ? `${PREFIX} \u00a7aIncoming teleport requests are now \u00a7fENABLED\u00a7a.`
      : `${PREFIX} \u00a7eIncoming teleport requests are now \u00a7fDISABLED\u00a7e.`,
  };
}

function handleTprList(player, stateStore) {
  const nowTick = system.currentTick;
  const incoming = getIncomingRequests(stateStore.tprState, player.id, nowTick);
  const outgoing = getOutgoingRequests(stateStore.tprState, player.id, nowTick);
  const inText = incoming.length > 0 ? incoming.map((r) => r.requesterName).join(", ") : "none";
  const outText = outgoing.length > 0 ? outgoing.map((r) => r.targetName).join(", ") : "none";
  return {
    status: CustomCommandStatus.Success,
    message: `${PREFIX} \u00a7bPending TPR \u00a77| Incoming: \u00a7f${inText} \u00a77| Outgoing: \u00a7f${outText}`,
  };
}

function handleTprCommand(origin, stateStore, arg1, arg2, arg3, arg4) {
  const parsed = parseTprCommandArgs(arg1, arg2, arg3, arg4);

  if (parsed.kind === "set_enabled") {
    const auth = requireOperatorOrServer(origin);
    if (!auth.ok) return auth.result;
    const enabled = parsed.enabled;
    system.run(() => {
      stateStore.config.tprEnabled = enabled;
      stateStore.saveConfigToWorld();
    });
    return {
      status: CustomCommandStatus.Success,
      message: enabled
        ? `${PREFIX} \u00a7aTeleport requests are now \u00a7fENABLED\u00a7a.`
        : `${PREFIX} \u00a7eTeleport requests are now \u00a7fDISABLED\u00a7e.`,
    };
  }

  const check = requirePlayer(origin, "/es:tpr");
  if (!check.ok) return check.result;
  const player = check.player;

  if (parsed.kind === "accept") {
    return handleTprAccept(player, stateStore, parsed.query);
  }
  if (parsed.kind === "deny") {
    return handleTprDeny(player, stateStore, parsed.query);
  }
  if (parsed.kind === "cancel") {
    return handleTprCancel(player, stateStore);
  }
  if (parsed.kind === "toggle") {
    return handleTprToggle(player, stateStore);
  }
  if (parsed.kind === "list") {
    return handleTprList(player, stateStore);
  }

  // parsed.kind === "send"
  if (!stateStore.config.tprEnabled) {
    return {
      status: CustomCommandStatus.Failure,
      message: `${PREFIX} \u00a7cTeleport requests are currently disabled.`,
    };
  }

  const players = world.getAllPlayers();
  const lookup = resolveOnlinePlayer(parsed.query, players, player.name);
  if (!lookup.ok) {
    return {
      status: CustomCommandStatus.Failure,
      message: formatLookupFailure(lookup, parsed.query),
    };
  }

  const target = lookup.player;
  const targetPrefs = stateStore.readPlayerPrefs(target);
  if (!targetPrefs.tpToggle) {
    return {
      status: CustomCommandStatus.Failure,
      message: `${PREFIX} \u00a7c${target.name} has teleport requests disabled.`,
    };
  }

  const nowTick = system.currentTick;
  const created = createRequest(stateStore.tprState, {
    requesterId: player.id,
    requesterName: player.name,
    targetId: target.id,
    targetName: target.name,
    nowTick,
    cooldownSec: stateStore.config.tprCooldownSec,
    timeoutSec: stateStore.config.tprTimeoutSec,
    targetAcceptsTpr: true,
  });

  if (!created.ok) {
    if (created.reason === "duplicate") {
      return {
        status: CustomCommandStatus.Failure,
        message: `${PREFIX} \u00a7eYou already have an active teleport request to \u00a7f${target.name}\u00a7e.`,
      };
    }
    if (created.reason === "cooldown") {
      return {
        status: CustomCommandStatus.Failure,
        message: `${PREFIX} \u00a7ePlease wait \u00a76${created.remainingSec}s \u00a7ebefore sending another request.`,
      };
    }
    return {
      status: CustomCommandStatus.Failure,
      message: `${PREFIX} \u00a7cCould not create teleport request.`,
    };
  }

  const timeoutSec = stateStore.config.tprTimeoutSec;
  system.run(() => {
    safeSendMessage(
      target,
      `${PREFIX} \u00a7b${player.name} \u00a77wants to teleport to you. Type \u00a7a/tpr accept \u00a77or \u00a7c/tpr deny \u00a77(${timeoutSec}s).`,
    );
  });

  return {
    status: CustomCommandStatus.Success,
    message: `${PREFIX} \u00a7aSent teleport request to \u00a7f${target.name} \u00a77(expires in ${timeoutSec}s).`,
  };
}

function handleBackCommand(origin, stateStore, rawEnabled) {
  if (rawEnabled !== undefined && rawEnabled !== null) {
    const auth = requireOperatorOrServer(origin);
    if (!auth.ok) return auth.result;
    const enabled = Boolean(rawEnabled);
    system.run(() => {
      stateStore.config.backEnabled = enabled;
      stateStore.saveConfigToWorld();
    });
    return {
      status: CustomCommandStatus.Success,
      message: enabled
        ? `${PREFIX} \u00a7a/back is now \u00a7fENABLED\u00a7a.`
        : `${PREFIX} \u00a7e/back is now \u00a7fDISABLED\u00a7e.`,
    };
  }

  const check = requirePlayer(origin, "/es:back");
  if (!check.ok) return check.result;
  const player = check.player;

  if (!stateStore.config.backEnabled) {
    return {
      status: CustomCommandStatus.Failure,
      message: `${PREFIX} \u00a7c/back is currently disabled.`,
    };
  }

  const remaining = stateStore.getCooldownRemainingSec(
    stateStore.backCooldownUntilTick,
    player.id,
    system.currentTick,
  );
  if (remaining > 0) {
    return {
      status: CustomCommandStatus.Failure,
      message: `${PREFIX} \u00a7ePlease wait \u00a76${remaining}s \u00a7ebefore using \u00a7a/back \u00a7eagain.`,
    };
  }

  let targetLoc = stateStore.backLocations.get(player.id) ?? null;
  if (!targetLoc && stateStore.config.backOnDeath) {
    targetLoc = stateStore.readPlayerLastDeath(player);
  }
  if (!targetLoc) {
    return {
      status: CustomCommandStatus.Failure,
      message: `${PREFIX} \u00a7eNo previous location recorded yet.`,
    };
  }

  system.run(() => {
    if (!player.isValid) return;
    const tick = system.currentTick;
    if (stateStore.getCooldownRemainingSec(stateStore.backCooldownUntilTick, player.id, tick) > 0) {
      return;
    }
    const tp = stateStore.safeTeleport(player, targetLoc, { recordBack: true });
    if (!tp.ok) {
      safeSendMessage(player, `${PREFIX} \u00a7c${tp.reason}`);
      return;
    }
    stateStore.setCooldownSec(
      stateStore.backCooldownUntilTick,
      player.id,
      tick,
      stateStore.config.backCooldownSec,
    );
    safeSendMessage(player, `${PREFIX} \u00a7aReturned to ${formatCoords(targetLoc)}\u00a7a.`);
  });

  return { status: CustomCommandStatus.Success };
}

function handleDeathCoordsCommand(origin, stateStore, rawEnabled) {
  const auth = requireOperatorOrServer(origin);
  if (!auth.ok) return auth.result;

  if (rawEnabled === undefined || rawEnabled === null) {
    const state = stateStore.config.deathCoordsEnabled ? "\u00a7aON" : "\u00a7cOFF";
    return {
      status: CustomCommandStatus.Success,
      message: `${PREFIX} \u00a7bDeath Coordinates: ${state}`,
    };
  }

  const nextVal = Boolean(rawEnabled);
  system.run(() => {
    stateStore.config.deathCoordsEnabled = nextVal;
    stateStore.saveConfigToWorld();
  });

  return {
    status: CustomCommandStatus.Success,
    message: nextVal
      ? `${PREFIX} \u00a7aDeath coordinates are now \u00a7fENABLED\u00a7a.`
      : `${PREFIX} \u00a7eDeath coordinates are now \u00a7fDISABLED\u00a7e.`,
  };
}

function handleDeathChestCommand(origin, stateStore, rawEnabled) {
  const auth = requireOperatorOrServer(origin);
  if (!auth.ok) return auth.result;

  if (rawEnabled === undefined || rawEnabled === null) {
    const state = stateStore.config.deathChestEnabled ? "\u00a7aON" : "\u00a7cOFF";
    return {
      status: CustomCommandStatus.Success,
      message: `${PREFIX} \u00a7bDeath Chest: ${state}`,
    };
  }

  const nextVal = Boolean(rawEnabled);
  system.run(() => {
    stateStore.config.deathChestEnabled = nextVal;
    stateStore.saveConfigToWorld();
  });

  return {
    status: CustomCommandStatus.Success,
    message: nextVal
      ? `${PREFIX} \u00a7aDeath chests are now \u00a7fENABLED\u00a7a.`
      : `${PREFIX} \u00a7eDeath chests are now \u00a7fDISABLED\u00a7e.`,
  };
}

function handleTpsCommand(origin, stateStore, rawMode) {
  if (origin?.sourceEntity === undefined || origin?.sourceEntity === null) {
    const m = stateStore.tpsTracker.getMetrics();
    const color = m.tps20 >= 18 ? "\u00a7a" : m.tps20 >= 14 ? "\u00a7e" : "\u00a7c";
    return {
      status: CustomCommandStatus.Success,
      message: `${PREFIX} \u00a7bTPS (20t/100t): ${color}${m.tps20.toFixed(1)}\u00a77/\u00a7f${m.tps100.toFixed(1)} \u00a77| \u00a7bMSPT: \u00a7f${m.mspt.toFixed(1)}ms`,
    };
  }

  const playerCheck = requirePlayer(origin, "/es:tps");
  if (!playerCheck.ok) return playerCheck.result;
  const auth = requireOperatorOrServer(origin);
  if (!auth.ok) return auth.result;

  const player = playerCheck.player;
  const modeArg =
    rawMode === undefined || rawMode === null ? "toggle" : String(rawMode).trim().toLowerCase();

  if (!TPS_MODES.includes(modeArg)) {
    return {
      status: CustomCommandStatus.Failure,
      message: `${PREFIX} \u00a7cInvalid TPS HUD mode. Use: toggle, actionbar, subtitle, off.`,
    };
  }

  const currentMode = stateStore.tpsHudModeByPlayer.get(player.id) ?? null;
  let nextMode;
  if (modeArg === "toggle") {
    nextMode = currentMode ? null : "actionbar";
  } else if (modeArg === "off") {
    nextMode = null;
  } else {
    nextMode = modeArg;
  }

  system.run(() => {
    applyPlayerTpsHudMode(stateStore, player, nextMode);
  });

  const m = stateStore.tpsTracker.getMetrics();
  const color = m.tps20 >= 18 ? "\u00a7a" : m.tps20 >= 14 ? "\u00a7e" : "\u00a7c";
  const hudState = nextMode ? `\u00a7a${nextMode.toUpperCase()}` : "\u00a7eOFF";
  return {
    status: CustomCommandStatus.Success,
    message: `${PREFIX} \u00a7bLive TPS HUD: ${hudState} \u00a77| TPS: ${color}${m.tps20.toFixed(1)}\u00a77/\u00a7f${m.tps100.toFixed(1)} \u00a77(${m.mspt.toFixed(1)}ms)`,
  };
}

function handleStatusCommand(origin, stateStore) {
  const auth = requireOperatorOrServer(origin);
  if (!auth.ok) return auth.result;

  const c = stateStore.config;
  const tprQueue = countActiveRequests(stateStore.tprState, system.currentTick);
  const pendingImports = countPendingImports(stateStore.pendingImports);
  const m = stateStore.tpsTracker.getMetrics();

  return {
    status: CustomCommandStatus.Success,
    message: [
      `${PREFIX} \u00a7bStatus v${PACK_VERSION} \u00a77| TPS: \u00a7f${m.tps20.toFixed(1)}/${m.tps100.toFixed(1)} \u00a77(${m.mspt.toFixed(1)}ms)`,
      `\u00a77Homes: \u00a7f${c.homesEnabled ? "ON" : "OFF"} (max ${c.maxHomes}, cd ${c.homeCooldownSec}s) \u00a77| TPR: \u00a7f${c.tprEnabled ? "ON" : "OFF"} (cd ${c.tprCooldownSec}s, to ${c.tprTimeoutSec}s, queue ${tprQueue})`,
      `\u00a77Back: \u00a7f${c.backEnabled ? "ON" : "OFF"} (onDeath ${c.backOnDeath ? "ON" : "OFF"}, cd ${c.backCooldownSec}s) \u00a77| DeathCoords: \u00a7f${c.deathCoordsEnabled ? "ON" : "OFF"} \u00a77| DeathChest: \u00a7f${c.deathChestEnabled ? "ON" : "OFF"} \u00a77| StagedImports: \u00a7f${pendingImports}`,
    ].join("\n"),
  };
}

function handleConfigCommand(origin, stateStore, key, rawValue) {
  const auth = requireOperatorOrServer(origin);
  if (!auth.ok) return auth.result;

  const parsed = parseConfigValue(key, rawValue);
  if (!parsed.ok) {
    return {
      status: CustomCommandStatus.Failure,
      message: `${PREFIX} \u00a7c${parsed.reason}`,
    };
  }

  system.run(() => {
    stateStore.config[parsed.key] = parsed.value;
    stateStore.saveConfigToWorld();
  });

  return {
    status: CustomCommandStatus.Success,
    message: `${PREFIX} \u00a7aSet \u00a7f${parsed.key} \u00a7a= \u00a7e${String(parsed.value)}\u00a7a.`,
  };
}

function handleImportHomeCommand(origin, stateStore, playerName, homeName, x, y, z, dimension) {
  const auth = requireOperatorOrServer(origin);
  if (!auth.ok) return auth.result;

  const cleanPlayer = normalizePlayerKey(String(playerName ?? ""));
  if (!cleanPlayer) {
    return {
      status: CustomCommandStatus.Failure,
      message: `${PREFIX} \u00a7cInvalid player name "${String(playerName ?? "")}".`,
    };
  }

  const cleanName = normalizeHomeName(homeName);
  if (!cleanName) {
    return {
      status: CustomCommandStatus.Failure,
      message: `${PREFIX} \u00a7cInvalid home name "${String(homeName ?? "")}".`,
    };
  }

  const cleanLoc = sanitizeLocation({
    x,
    y,
    z,
    dimensionId: dimension !== undefined ? String(dimension) : undefined,
  });
  if (!cleanLoc) {
    return {
      status: CustomCommandStatus.Failure,
      message: `${PREFIX} \u00a7cInvalid coordinates or dimension.`,
    };
  }

  system.run(() => {
    const res = stateStore.importHomeForPlayer({
      playerName: String(playerName ?? ""),
      homeName: cleanName,
      x: cleanLoc.x,
      y: cleanLoc.y,
      z: cleanLoc.z,
      dimension: cleanLoc.dimensionId,
    });
    const caller = origin?.sourceEntity;
    if (caller instanceof Player) {
      if (!res.ok) {
        safeSendMessage(caller, `${PREFIX} \u00a7cImport failed: ${res.reason}`);
      } else {
        const verb = res.mode === "online" ? "Imported directly to" : "Staged for offline player";
        safeSendMessage(
          caller,
          `${PREFIX} \u00a7a${verb} \u00a7f${res.playerName}\u00a7a: \u00a7e${res.homeName} \u00a7aat ${formatCoords(res.home)}\u00a7a.`,
        );
      }
    } else if (!res.ok) {
      console.warn(`[Essentials] Import failed: ${res.reason}`);
    } else {
      const verb = res.mode === "online" ? "Imported directly to" : "Staged for offline player";
      console.info(
        `[Essentials] ${verb} ${res.playerName}: ${res.homeName} at ${Math.floor(res.home.x)}, ${Math.floor(res.home.y)}, ${Math.floor(res.home.z)} (${res.home.dimensionId}).`,
      );
    }
  });

  return { status: CustomCommandStatus.Success };
}

/**
 * Registers all Essentials custom commands and enums during `system.beforeEvents.startup`.
 *
 * @param {import("@minecraft/server").StartupEvent} startupEvent
 * @param {import("./stateStore.js").EssentialsStateStore} stateStore
 */
export function registerEssentialsCommands(startupEvent, stateStore) {
  const registry = startupEvent.customCommandRegistry;
  const opLevel = CommandPermissionLevel.GameDirectors ?? CommandPermissionLevel.Admin;

  registry.registerEnum("es:home_action", HOME_ACTIONS);
  registry.registerEnum("es:tps_mode", TPS_MODES);
  registry.registerEnum("es:config_key", [...CONFIG_KEYS]);

  // Player commands (CommandPermissionLevel.Any)
  registry.registerCommand(
    {
      name: "es:gui",
      description: "Open the touch-friendly Essentials menu",
      permissionLevel: CommandPermissionLevel.Any,
      cheatsRequired: false,
    },
    (origin) => handleGuiCommand(origin, stateStore),
  );

  registry.registerCommand(
    {
      name: "es:home",
      description: "Manage or teleport to personal homes (list, set, tp/go, del/remove, on/off)",
      permissionLevel: CommandPermissionLevel.Any,
      cheatsRequired: false,
      optionalParameters: [
        { name: "es:home_action", type: CustomCommandParamType.Enum },
        { name: "name", type: CustomCommandParamType.String },
      ],
    },
    (origin, action, name) => handleHomeCommand(origin, stateStore, action, name),
  );

  registry.registerCommand(
    {
      name: "es:tpr",
      description: "Send or manage teleport requests (<player>|accept|deny|cancel|toggle|list|on|off)",
      permissionLevel: CommandPermissionLevel.Any,
      cheatsRequired: false,
      mandatoryParameters: [{ name: "targetOrAction", type: CustomCommandParamType.String }],
      optionalParameters: [
        { name: "arg2", type: CustomCommandParamType.String },
        { name: "arg3", type: CustomCommandParamType.String },
        { name: "arg4", type: CustomCommandParamType.String },
      ],
    },
    (origin, arg1, arg2, arg3, arg4) =>
      handleTprCommand(origin, stateStore, arg1, arg2, arg3, arg4),
  );

  registry.registerCommand(
    {
      name: "es:back",
      description: "Teleport back to your previous location or toggle /back (Operators)",
      permissionLevel: CommandPermissionLevel.Any,
      cheatsRequired: false,
      optionalParameters: [{ name: "enabled", type: CustomCommandParamType.Boolean }],
    },
    (origin, enabled) => handleBackCommand(origin, stateStore, enabled),
  );

  // Operator commands (CommandPermissionLevel.GameDirectors)
  registry.registerCommand(
    {
      name: "es:deathcoords",
      description: "Check or toggle world-wide death coordinates (Operators)",
      permissionLevel: opLevel,
      cheatsRequired: false,
      optionalParameters: [{ name: "enabled", type: CustomCommandParamType.Boolean }],
    },
    (origin, enabled) => handleDeathCoordsCommand(origin, stateStore, enabled),
  );

  registry.registerCommand(
    {
      name: "es:deathchest",
      description: "Check or toggle world-wide death chests (Operators)",
      permissionLevel: opLevel,
      cheatsRequired: false,
      optionalParameters: [{ name: "enabled", type: CustomCommandParamType.Boolean }],
    },
    (origin, enabled) => handleDeathChestCommand(origin, stateStore, enabled),
  );

  registry.registerCommand(
    {
      name: "es:tps",
      description: "Toggle live 1 Hz TPS/MSPT HUD (toggle, actionbar, subtitle, off) (Operators)",
      permissionLevel: opLevel,
      cheatsRequired: false,
      optionalParameters: [{ name: "es:tps_mode", type: CustomCommandParamType.Enum }],
    },
    (origin, mode) => handleTpsCommand(origin, stateStore, mode),
  );

  registry.registerCommand(
    {
      name: "es:status",
      description: "Show active Essentials config, TPR queue, pending imports, and TPS",
      permissionLevel: opLevel,
      cheatsRequired: false,
    },
    (origin) => handleStatusCommand(origin, stateStore),
  );

  registry.registerCommand(
    {
      name: "es:config",
      description: "Update an Essentials configuration value live",
      permissionLevel: opLevel,
      cheatsRequired: false,
      mandatoryParameters: [
        { name: "es:config_key", type: CustomCommandParamType.Enum },
        { name: "value", type: CustomCommandParamType.String },
      ],
    },
    (origin, key, value) => handleConfigCommand(origin, stateStore, key, value),
  );

  registry.registerCommand(
    {
      name: "es:importhome",
      description: "Import a home directly for an online player or stage it for offline migration",
      permissionLevel: opLevel,
      cheatsRequired: false,
      mandatoryParameters: [
        { name: "playerName", type: CustomCommandParamType.String },
        { name: "homeName", type: CustomCommandParamType.String },
        { name: "x", type: CustomCommandParamType.Float },
        { name: "y", type: CustomCommandParamType.Float },
        { name: "z", type: CustomCommandParamType.Float },
      ],
      optionalParameters: [{ name: "dimension", type: CustomCommandParamType.String }],
    },
    (origin, playerName, homeName, x, y, z, dimension) =>
      handleImportHomeCommand(origin, stateStore, playerName, homeName, x, y, z, dimension),
  );
}
