/**
 * Stable CustomCommandRegistry command registration for Essentials v1.2.1 (`es:` namespace).
 *
 * Every command sets `cheatsRequired: false`, validates arguments synchronously,
 * and defers all world/entity/property mutations inside `system.run(...)`.
 */

import {
  CommandPermissionLevel,
  CustomCommandParamType,
  CustomCommandStatus,
  EquipmentSlot,
  GameMode,
  ItemStack,
  Player,
  WeatherType,
  system,
  world,
} from "@minecraft/server";
import {
  DIMENSION_ENUM_VALUES,
  GAMEMODE_ENUM_VALUES,
  HELP_TOPIC_ENUM_VALUES,
  MAX_GIVE_AMOUNT,
  MAX_GIVE_STACKS,
  TIME_ACTION_ENUM_VALUES,
  TOGGLE_ENUM_VALUES,
  WEATHER_ENUM_VALUES,
  formatCommandHelp,
  giveStacksToContainer,
  isBlockedGiveItem,
  parseGameModeArg,
  parseGiveAmount,
  parseTimeCommand,
  parseToggleArg,
  parseWeatherCommand,
  splitItemStacks,
} from "../logic/adminLogic.js";
import {
  CONFIG_KEYS,
  PACK_VERSION,
  PREFIX,
  parseConfigValue,
  sanitizeDisplayText,
} from "../logic/config.js";
import {
  acceptShareInvite,
  countPendingImports,
  createShareInvite,
  denyShareInvite,
  listHomes,
  listSharesForHome,
  normalizeDimensionId,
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
import {
  applyPlayerTpsHudMode,
  formatCoords,
  isOperatorPlayer,
  playFeedbackSound,
  safeSendMessage,
} from "./stateStore.js";

const HOME_ACTIONS = [
  "set",
  "tp",
  "go",
  "teleport",
  "del",
  "delete",
  "remove",
  "list",
  "share",
  "accept",
  "deny",
  "unshare",
  "on",
  "off",
  "help",
];

const TPS_MODES = ["toggle", "actionbar", "subtitle", "off", "help"];

const CLEARABLE_EQUIPMENT_SLOTS = [
  EquipmentSlot.Head,
  EquipmentSlot.Chest,
  EquipmentSlot.Legs,
  EquipmentSlot.Feet,
  EquipmentSlot.Offhand,
];

/**
 * Checks whether a command origin has Operator (`CommandPermissionLevel.Admin`)
 * or server-console authority.
 *
 * @param {import("@minecraft/server").CustomCommandOrigin} origin
 * @returns {boolean}
 */
function isOperatorOrServerOrigin(origin) {
  const source = origin?.sourceEntity;
  if (source === undefined || source === null) {
    return true;
  }
  if (source instanceof Player) {
    return isOperatorPlayer(source);
  }
  return false;
}

/**
 * Verifies that an admin command origin is either the BDS console/server
 * (no `sourceEntity`) or an Operator `Player` (`CommandPermissionLevel.Admin`).
 *
 * @param {import("@minecraft/server").CustomCommandOrigin} origin
 * @returns {{ ok: true, player: import("@minecraft/server").Player | null } | { ok: false, result: { status: any, message: string } }}
 */
function requireOperatorOrServer(origin) {
  const source = origin?.sourceEntity;
  if (source instanceof Player) {
    if (!isOperatorPlayer(source)) {
      return {
        ok: false,
        result: {
          status: CustomCommandStatus.Failure,
          message: `${PREFIX} \u00a7cOnly Operators or the server console can use this command.`,
        },
      };
    }
    return { ok: true, player: source };
  }
  if (source !== undefined && source !== null) {
    return {
      ok: false,
      result: {
        status: CustomCommandStatus.Failure,
        message: `${PREFIX} \u00a7cThis command can only be executed by an Operator or the server console.`,
      },
    };
  }
  return { ok: true, player: null };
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
 * Resolves a `PlayerSelector` array or defaults to the calling `Player`.
 *
 * @param {import("@minecraft/server").CustomCommandOrigin} origin
 * @param {unknown} rawTargets
 * @param {string} cmdName
 * @returns {{ ok: true, targets: import("@minecraft/server").Player[] } | { ok: false, result: { status: any, message: string } }}
 */
function resolveSelectorOrSelf(origin, rawTargets, cmdName) {
  if (Array.isArray(rawTargets)) {
    const valid = rawTargets.filter((p) => p instanceof Player && p.isValid);
    if (valid.length === 0) {
      return {
        ok: false,
        result: {
          status: CustomCommandStatus.Failure,
          message: `${PREFIX} \u00a7cNo matching online players found.`,
        },
      };
    }
    return { ok: true, targets: valid };
  }
  const source = origin?.sourceEntity;
  if (source instanceof Player && source.isValid) {
    return { ok: true, targets: [source] };
  }
  return {
    ok: false,
    result: {
      status: CustomCommandStatus.Failure,
      message: `${PREFIX} \u00a7cSpecify a target player selector when running ${cmdName} from console.`,
    },
  };
}

/**
 * Formats a playerLookup failure into a clear user message.
 *
 * @param {{ reason: string, matches: string[] }} lookup
 * @param {string} rawInput
 * @returns {string}
 */
function formatLookupFailure(lookup, rawInput) {
  const safeInput = sanitizeDisplayText(String(rawInput ?? ""), 32);
  if (lookup.reason === "empty") {
    return `${PREFIX} \u00a7cPlease provide a player name.`;
  }
  if (lookup.reason === "self") {
    return `${PREFIX} \u00a7cYou cannot target yourself.`;
  }
  if (lookup.reason === "ambiguous") {
    return `${PREFIX} \u00a7eMultiple players match "${safeInput}": \u00a7f${lookup.matches.join(", ")}\u00a7e.`;
  }
  return `${PREFIX} \u00a7cPlayer "${safeInput}" is not online.`;
}

// ============================================================================
// Player Commands
// ============================================================================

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

function handleHelpCommand(origin, rawTopic) {
  const isOp = isOperatorOrServerOrigin(origin);
  const res = formatCommandHelp(rawTopic, isOp);
  return {
    status: res.ok ? CustomCommandStatus.Success : CustomCommandStatus.Failure,
    message: res.message,
  };
}

function joinTextArgs(...parts) {
  return parts
    .map((p) => sanitizeDisplayText(p, 64))
    .filter((p) => p.length > 0)
    .join(" ");
}

function handleHomeCommand(origin, stateStore, rawAction, arg1, arg2, arg3, arg4) {
  const trimmedAction =
    rawAction === undefined || rawAction === null ? "" : String(rawAction).trim().toLowerCase();
  const action = trimmedAction.length === 0 ? "list" : trimmedAction;

  if (action === "help") {
    return handleHelpCommand(origin, "home");
  }

  if (!HOME_ACTIONS.includes(action)) {
    return {
      status: CustomCommandStatus.Failure,
      message: `${PREFIX} \u00a7cUnknown home action. Use \u00a7f/es:home help \u00a7cfor usage.`,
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
    const record = stateStore.readPlayerHomeRecord(player);
    const ownHomes = listHomes(record.homes);
    const sharedHomes = stateStore.listLiveSharedHomesForPlayer(player);

    const lines = [];
    if (ownHomes.length === 0) {
      lines.push(`${PREFIX} \u00a77You have no personal homes. Use \u00a7a/es:home set [name]\u00a77.`);
    } else {
      const items = ownHomes.map((h) => {
        const shareCount = listSharesForHome(record, h.name).length;
        const badge = shareCount > 0 ? ` \u00a7d[${shareCount} shared]` : "";
        return `\u00a7f${h.name}${badge} \u00a77[${formatCoords(h)}\u00a77]`;
      });
      lines.push(
        `${PREFIX} \u00a7bHomes (${ownHomes.length}/${stateStore.config.maxHomes}): ${items.join("\u00a77, ")}`,
      );
    }

    if (sharedHomes.length > 0) {
      const sharedItems = sharedHomes.map(
        (s) => `\u00a7d${s.alias} \u00a77(by ${s.ownerName}) [${formatCoords(s)}\u00a77]`,
      );
      lines.push(`\u00a7bShared With You (${sharedHomes.length}): ${sharedItems.join("\u00a77, ")}`);
    }

    return {
      status: CustomCommandStatus.Success,
      message: lines.join("\n"),
    };
  }

  // --- Live Home Sharing: accept / deny ---
  if (action === "accept") {
    const query = joinTextArgs(arg1, arg2, arg3, arg4);
    const taken = acceptShareInvite(stateStore.shareInviteState, {
      recipientId: player.id,
      query,
      nowTick: system.currentTick,
    });
    if (!taken.ok) {
      return {
        status: CustomCommandStatus.Failure,
        message:
          taken.reason === "not_found"
            ? `${PREFIX} \u00a7cNo pending home share invite matching "${query}".`
            : `${PREFIX} \u00a7eYou have no pending home share invites.`,
      };
    }

    const inv = taken.invite;
    system.run(() => {
      if (!player.isValid) return;
      const res = stateStore.acceptHomeShare(player, inv.ownerId, inv.ownerName, inv.homeName);
      if (!res.ok) {
        safeSendMessage(
          player,
          res.reason === "not_found"
            ? `${PREFIX} \u00a7cThat home no longer exists.`
            : `${PREFIX} \u00a7cCould not accept home share.`,
        );
        playFeedbackSound(player, "error");
        return;
      }
      safeSendMessage(
        player,
        `${PREFIX} \u00a7aAccepted shared home \u00a7d${res.alias} \u00a77(by ${res.ownerName})\u00a7a. Use \u00a7f/es:home tp ${res.alias}\u00a7a.`,
      );
      playFeedbackSound(player, "success");

      const owner = world.getAllPlayers().find((p) => p.isValid && p.id === inv.ownerId);
      if (owner) {
        safeSendMessage(
          owner,
          `${PREFIX} \u00a7a${player.name} accepted your shared home \u00a7f${res.homeName}\u00a7a.`,
        );
        playFeedbackSound(owner, "notify");
      }
    });
    return { status: CustomCommandStatus.Success };
  }

  if (action === "deny") {
    const query = joinTextArgs(arg1, arg2, arg3, arg4);
    const taken = denyShareInvite(stateStore.shareInviteState, {
      recipientId: player.id,
      query,
      nowTick: system.currentTick,
    });
    if (!taken.ok) {
      return {
        status: CustomCommandStatus.Failure,
        message:
          taken.reason === "not_found"
            ? `${PREFIX} \u00a7cNo pending home share invite matching "${query}".`
            : `${PREFIX} \u00a7eYou have no pending home share invites.`,
      };
    }

    const inv = taken.invite;
    system.run(() => {
      const owner = world.getAllPlayers().find((p) => p.isValid && p.id === inv.ownerId);
      if (owner) {
        safeSendMessage(
          owner,
          `${PREFIX} \u00a7e${player.name} declined your share invite for home \u00a7f${inv.homeName}\u00a7e.`,
        );
      }
    });
    return {
      status: CustomCommandStatus.Success,
      message: `${PREFIX} \u00a7eDeclined shared home \u00a7f${inv.ownerName}:${inv.homeName}\u00a7e.`,
    };
  }

  // --- Live Home Sharing: share <home> <player...> ---
  if (action === "share") {
    const homeName = normalizeHomeName(arg1);
    if (!homeName) {
      return {
        status: CustomCommandStatus.Failure,
        message: `${PREFIX} \u00a7cInvalid home name. Usage: \u00a7f/es:home share <home> <player>`,
      };
    }
    const targetQuery = joinTextArgs(arg2, arg3, arg4);
    if (!targetQuery) {
      return {
        status: CustomCommandStatus.Failure,
        message: `${PREFIX} \u00a7cSpecify a player to share with. Usage: \u00a7f/es:home share <home> <player>`,
      };
    }

    const record = stateStore.readPlayerHomeRecord(player);
    if (!Object.prototype.hasOwnProperty.call(record.homes, homeName)) {
      return {
        status: CustomCommandStatus.Failure,
        message: `${PREFIX} \u00a7cHome "${homeName}" not found.`,
      };
    }

    const lookup = resolveOnlinePlayer(targetQuery, world.getAllPlayers(), player.name);
    if (!lookup.ok) {
      return {
        status: CustomCommandStatus.Failure,
        message: formatLookupFailure(lookup, targetQuery),
      };
    }
    const target = lookup.player;

    const alreadyShared = listSharesForHome(record, homeName).some((s) => s.id === target.id);
    if (alreadyShared) {
      return {
        status: CustomCommandStatus.Failure,
        message: `${PREFIX} \u00a7eHome \u00a7f${homeName} \u00a7eis already shared with \u00a7f${target.name}\u00a7e.`,
      };
    }

    const created = createShareInvite(stateStore.shareInviteState, {
      ownerId: player.id,
      ownerName: player.name,
      recipientId: target.id,
      recipientName: target.name,
      homeName,
      nowTick: system.currentTick,
    });
    if (!created.ok) {
      return {
        status: CustomCommandStatus.Failure,
        message:
          created.reason === "duplicate"
            ? `${PREFIX} \u00a7eYou already sent a pending share invite for \u00a7f${homeName} \u00a7eto \u00a7f${target.name}\u00a7e.`
            : `${PREFIX} \u00a7cCould not create home share invite.`,
      };
    }

    system.run(() => {
      safeSendMessage(
        target,
        `${PREFIX} \u00a7b${player.name} \u00a77wants to share home \u00a7f${homeName} \u00a77with you. Type \u00a7a/es:home accept \u00a77or \u00a7c/es:home deny \u00a77(60s).`,
      );
      playFeedbackSound(target, "notify");
    });

    return {
      status: CustomCommandStatus.Success,
      message: `${PREFIX} \u00a7aSent share invite for home \u00a7f${homeName} \u00a7ato \u00a7f${target.name}\u00a7a.`,
    };
  }

  // --- Live Home Sharing: unshare <home> [player...|all] (offline-safe) ---
  if (action === "unshare") {
    const homeName = normalizeHomeName(arg1);
    if (!homeName) {
      return {
        status: CustomCommandStatus.Failure,
        message: `${PREFIX} \u00a7cInvalid home name. Usage: \u00a7f/es:home unshare <home> [player]`,
      };
    }
    const targetQuery = joinTextArgs(arg2, arg3, arg4);

    system.run(() => {
      if (!player.isValid) return;
      const res = stateStore.unshareHome(player, homeName, targetQuery);
      if (!res.ok) {
        if (res.reason === "not_found") {
          safeSendMessage(player, `${PREFIX} \u00a7cHome "${homeName}" not found.`);
        } else if (res.reason === "no_shares") {
          safeSendMessage(player, `${PREFIX} \u00a7eHome \u00a7f${homeName} \u00a7eis not shared with anyone.`);
        } else if (res.reason === "ambiguous") {
          safeSendMessage(
            player,
            `${PREFIX} \u00a7eMultiple shared players match "${targetQuery}": \u00a7f${res.matches.join(", ")}\u00a7e.`,
          );
        } else {
          safeSendMessage(
            player,
            `${PREFIX} \u00a7cNo shared access found for "${targetQuery}" on home \u00a7f${homeName}\u00a7c.`,
          );
        }
        playFeedbackSound(player, "error");
        return;
      }
      const names = res.removed.map((r) => r.name).join(", ");
      safeSendMessage(
        player,
        `${PREFIX} \u00a7eRevoked access to home \u00a7f${res.homeName} \u00a7efrom: \u00a7f${names}\u00a7e.`,
      );
      playFeedbackSound(player, "success");

      const onlinePlayers = world.getAllPlayers();
      for (const removed of res.removed) {
        const onlineRec = onlinePlayers.find((p) => p.isValid && p.id === removed.id);
        if (onlineRec) {
          safeSendMessage(
            onlineRec,
            `${PREFIX} \u00a77${player.name} revoked your access to home \u00a7f${res.homeName}\u00a77.`,
          );
        }
      }
    });
    return { status: CustomCommandStatus.Success };
  }

  // --- Teleport (owned OR live shared alias / `owner:home`) ---
  if (action === "tp" || action === "go" || action === "teleport") {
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

    const preview = stateStore.resolveAccessibleHome(player, arg1);
    if (!preview.ok) {
      if (preview.reason === "invalid_name") {
        return {
          status: CustomCommandStatus.Failure,
          message: `${PREFIX} \u00a7cInvalid home reference. Use a home name, alias, or \u00a7fowner:home\u00a7c.`,
        };
      }
      if (preview.reason === "ambiguous") {
        return {
          status: CustomCommandStatus.Failure,
          message: `${PREFIX} \u00a7eMultiple shared homes match: \u00a7f${preview.matches.join(", ")}\u00a7e. Specify alias or \u00a7fowner:home\u00a7e.`,
        };
      }
      return {
        status: CustomCommandStatus.Failure,
        message: `${PREFIX} \u00a7cHome "${preview.name ?? String(arg1 ?? "home")}" not found.`,
      };
    }

    system.run(() => {
      if (!player.isValid) return;
      const tick = system.currentTick;
      if (stateStore.getCooldownRemainingSec(stateStore.homeCooldownUntilTick, player.id, tick) > 0) {
        return;
      }
      const latest = stateStore.resolveAccessibleHome(player, arg1);
      if (!latest.ok) {
        safeSendMessage(player, `${PREFIX} \u00a7cHome is no longer available.`);
        playFeedbackSound(player, "error");
        return;
      }
      const tp = stateStore.safeTeleport(player, latest.home);
      if (!tp.ok) {
        safeSendMessage(player, `${PREFIX} \u00a7c${tp.reason}`);
        playFeedbackSound(player, "error");
        return;
      }
      stateStore.setCooldownSec(
        stateStore.homeCooldownUntilTick,
        player.id,
        tick,
        stateStore.config.homeCooldownSec,
      );
      const label = latest.isShared
        ? `\u00a7d${latest.alias} \u00a77(by ${latest.ownerName})`
        : `\u00a7f${latest.name}`;
      safeSendMessage(
        player,
        `${PREFIX} \u00a7aTeleported to home ${label} \u00a7a(${formatCoords(latest.home)}\u00a7a).`,
      );
      playFeedbackSound(player, "teleport");
    });
    return { status: CustomCommandStatus.Success };
  }

  // --- Set / Delete (personal homes only) ---
  const normalizedName = normalizeHomeName(arg1);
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
        playFeedbackSound(player, "error");
        return;
      }
      if (!stateStore.writePlayerHomes(player, res.homes)) {
        safeSendMessage(player, `${PREFIX} \u00a7cFailed to save home "${normalizedName}".`);
        playFeedbackSound(player, "error");
        return;
      }
      safeSendMessage(
        player,
        `${PREFIX} \u00a7a${res.replaced ? "Updated" : "Set"} home \u00a7f${res.name} \u00a7aat ${formatCoords(res.home)}\u00a7a.`,
      );
      playFeedbackSound(player, "success");
    });
    return { status: CustomCommandStatus.Success };
  }

  // del / delete / remove
  const currentHomes = stateStore.readPlayerHomes(player);
  if (!Object.prototype.hasOwnProperty.call(currentHomes, normalizedName)) {
    return {
      status: CustomCommandStatus.Failure,
      message: `${PREFIX} \u00a7cHome "${normalizedName}" not found.`,
    };
  }

  system.run(() => {
    if (!player.isValid) return;
    const res = stateStore.deleteOwnedHome(player, normalizedName);
    if (!res.ok) {
      safeSendMessage(player, `${PREFIX} \u00a7cHome "${normalizedName}" not found.`);
      playFeedbackSound(player, "error");
      return;
    }
    const shareNote =
      res.revokedRecipients.length > 0
        ? ` \u00a77(revoked ${res.revokedRecipients.length} share(s))`
        : "";
    safeSendMessage(player, `${PREFIX} \u00a7eDeleted home \u00a7f${res.name}\u00a7e.${shareNote}`);
    playFeedbackSound(player, "success");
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
      const safeReq = sanitizeDisplayText(rawRequester, 32);
      return {
        status: CustomCommandStatus.Failure,
        message:
          lookup.reason === "not_found"
            ? `${PREFIX} \u00a7cNo pending teleport request from "${safeReq}".`
            : formatLookupFailure(lookup, safeReq),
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
    const safeDest = stateStore.resolveSafeTprDestination(target);
    if (!safeDest.ok) {
      safeSendMessage(target, `${PREFIX} \u00a7cTeleport cancelled: ${safeDest.reason}`);
      safeSendMessage(requester, `${PREFIX} \u00a7cTeleport cancelled: ${safeDest.reason}`);
      playFeedbackSound(target, "error");
      playFeedbackSound(requester, "error");
      return;
    }
    const tp = stateStore.safeTeleport(requester, safeDest.location);
    if (!tp.ok) {
      safeSendMessage(target, `${PREFIX} \u00a7cTeleport failed: ${tp.reason}`);
      safeSendMessage(requester, `${PREFIX} \u00a7cTeleport failed: ${tp.reason}`);
      playFeedbackSound(target, "error");
      playFeedbackSound(requester, "error");
      return;
    }
    safeSendMessage(
      target,
      `${PREFIX} \u00a7aAccepted teleport request from \u00a7f${requester.name}\u00a7a.`,
    );
    safeSendMessage(requester, `${PREFIX} \u00a7aTeleported to \u00a7f${target.name}\u00a7a.`);
    playFeedbackSound(target, "success");
    playFeedbackSound(requester, "teleport");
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
      const safeReq = sanitizeDisplayText(rawRequester, 32);
      return {
        status: CustomCommandStatus.Failure,
        message:
          lookup.reason === "not_found"
            ? `${PREFIX} \u00a7cNo pending teleport request from "${safeReq}".`
            : formatLookupFailure(lookup, safeReq),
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

  if (parsed.kind === "help") {
    return handleHelpCommand(origin, "tpr");
  }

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
      `${PREFIX} \u00a7b${player.name} \u00a77wants to teleport to you. Type \u00a7a/es:tpr accept \u00a77or \u00a7c/es:tpr deny \u00a77(${timeoutSec}s).`,
    );
    playFeedbackSound(target, "notify");
  });

  return {
    status: CustomCommandStatus.Success,
    message: `${PREFIX} \u00a7aSent teleport request to \u00a7f${target.name} \u00a77(expires in ${timeoutSec}s).`,
  };
}

// ============================================================================
// Operator Admin Commands (Native Bedrock Autocomplete, cheatsRequired: false)
// ============================================================================

function handleGiveCommand(origin, rawTargets, itemType, rawAmount) {
  const auth = requireOperatorOrServer(origin);
  if (!auth.ok) return auth.result;

  const targetRes = resolveSelectorOrSelf(origin, rawTargets, "/es:give");
  if (!targetRes.ok) return targetRes.result;

  const itemId = typeof itemType?.id === "string" ? itemType.id : "";
  if (!itemId) {
    return {
      status: CustomCommandStatus.Failure,
      message: `${PREFIX} \u00a7cInvalid item type.`,
    };
  }
  if (isBlockedGiveItem(itemId)) {
    return {
      status: CustomCommandStatus.Failure,
      message: `${PREFIX} \u00a7cItem "${itemId}" is blocked from /es:give (technical/CBE item).`,
    };
  }

  const amountRes = parseGiveAmount(rawAmount);
  if (!amountRes.ok) {
    return {
      status: CustomCommandStatus.Failure,
      message: `${PREFIX} \u00a7c${amountRes.reason}`,
    };
  }

  const targets = targetRes.targets;
  const amount = amountRes.amount;

  system.run(() => {
    let probe;
    try {
      probe = new ItemStack(itemId, 1);
    } catch {
      if (auth.player) {
        safeSendMessage(auth.player, `${PREFIX} \u00a7cItem "${itemId}" cannot be spawned.`);
        playFeedbackSound(auth.player, "error");
      }
      return;
    }
    const maxStack = Math.max(1, probe.maxAmount ?? 64);
    const maxAllowed = Math.min(MAX_GIVE_AMOUNT, maxStack * MAX_GIVE_STACKS);
    if (amount > maxAllowed) {
      if (auth.player && auth.player.isValid) {
        safeSendMessage(
          auth.player,
          `${PREFIX} \u00a7cAmount ${amount} exceeds cap for ${itemId} (max ${maxAllowed} = ${MAX_GIVE_STACKS} stacks of ${maxStack}).`,
        );
        playFeedbackSound(auth.player, "error");
      }
      return;
    }
    const stackSizes = splitItemStacks(amount, maxStack);
    let givenPlayers = 0;
    let totalDropped = 0;
    let totalFailed = 0;

    for (const target of targets) {
      if (!target || !target.isValid) continue;
      let container = null;
      try {
        container = target.getComponent("minecraft:inventory")?.container ?? null;
      } catch {
        container = null;
      }
      if (!container) continue;

      const delivery = giveStacksToContainer({
        itemId,
        stackSizes,
        createItemStack: (id, count) => new ItemStack(id, count),
        addItem: (stack) => container.addItem(stack),
        spawnItem: (leftover) => {
          target.dimension.spawnItem(leftover, target.location);
        },
      });
      if (delivery.delivered > 0) {
        givenPlayers += 1;
        playFeedbackSound(target, "success");
      }
      totalDropped += delivery.droppedAtFeet;
      totalFailed += delivery.failed;
    }

    if (auth.player && auth.player.isValid) {
      const notes = [];
      if (totalDropped > 0) {
        notes.push(`${totalDropped} dropped at feet`);
      }
      if (totalFailed > 0) {
        notes.push(`${totalFailed} undelivered`);
      }
      const noteSuffix = notes.length > 0 ? ` \u00a77(${notes.join(", ")})` : "";
      safeSendMessage(
        auth.player,
        `${PREFIX} \u00a7aGave \u00a7f${amount}x ${itemId} \u00a7ato \u00a7f${givenPlayers} \u00a7aplayer(s)${noteSuffix}\u00a7a.`,
      );
    }
  });

  return { status: CustomCommandStatus.Success };
}

function handleGameModeCommand(origin, rawMode, rawTargets) {
  const auth = requireOperatorOrServer(origin);
  if (!auth.ok) return auth.result;

  const parsed = parseGameModeArg(rawMode);
  if (!parsed.ok) {
    return {
      status: CustomCommandStatus.Failure,
      message: `${PREFIX} \u00a7c${parsed.reason}`,
    };
  }
  if (parsed.help) {
    return handleHelpCommand(origin, "gamemode");
  }

  const targetRes = resolveSelectorOrSelf(origin, rawTargets, "/es:gamemode");
  if (!targetRes.ok) return targetRes.result;

  const modeEnum = GameMode[parsed.mode];
  if (modeEnum === undefined) {
    return {
      status: CustomCommandStatus.Failure,
      message: `${PREFIX} \u00a7cGameMode "${parsed.label}" is unavailable on this server.`,
    };
  }

  const targets = targetRes.targets;
  system.run(() => {
    let updated = 0;
    for (const target of targets) {
      if (!target || !target.isValid) continue;
      try {
        target.setGameMode(modeEnum);
        updated += 1;
        if (target.id !== auth.player?.id) {
          safeSendMessage(
            target,
            `${PREFIX} \u00a7aYour game mode was set to \u00a7f${parsed.label}\u00a7a.`,
          );
        }
      } catch {
        // Skip failed target
      }
    }
    if (auth.player && auth.player.isValid) {
      safeSendMessage(
        auth.player,
        `${PREFIX} \u00a7aSet game mode to \u00a7f${parsed.label} \u00a7afor \u00a7f${updated} \u00a7aplayer(s).`,
      );
      playFeedbackSound(auth.player, "success");
    }
  });

  return { status: CustomCommandStatus.Success };
}

function handleTpCommand(origin, stateStore, rawTargets, rawDest) {
  const auth = requireOperatorOrServer(origin);
  if (!auth.ok) return auth.result;

  const first = Array.isArray(rawTargets)
    ? rawTargets.filter((p) => p instanceof Player && p.isValid)
    : [];
  if (first.length === 0) {
    return {
      status: CustomCommandStatus.Failure,
      message: `${PREFIX} \u00a7cNo matching target player found.`,
    };
  }

  let movers;
  let destinationPlayer;

  if (Array.isArray(rawDest) && rawDest.length > 0) {
    const validDest = rawDest.filter((p) => p instanceof Player && p.isValid);
    if (validDest.length !== 1) {
      return {
        status: CustomCommandStatus.Failure,
        message: `${PREFIX} \u00a7cDestination selector must match exactly 1 player.`,
      };
    }
    movers = first;
    destinationPlayer = validDest[0];
  } else {
    if (!auth.player || !auth.player.isValid) {
      return {
        status: CustomCommandStatus.Failure,
        message: `${PREFIX} \u00a7cSpecify both <target> and <destination> when running /es:tp from console.`,
      };
    }
    if (first.length !== 1) {
      return {
        status: CustomCommandStatus.Failure,
        message: `${PREFIX} \u00a7cDestination selector must match exactly 1 player.`,
      };
    }
    movers = [auth.player];
    destinationPlayer = first[0];
  }

  system.run(() => {
    if (!destinationPlayer.isValid) {
      if (auth.player) {
        safeSendMessage(auth.player, `${PREFIX} \u00a7cDestination player is no longer online.`);
      }
      return;
    }
    const destLoc = stateStore.capturePlayerLocation(destinationPlayer);
    if (!destLoc) return;

    let moved = 0;
    for (const mover of movers) {
      if (!mover || !mover.isValid) continue;
      const tp = stateStore.safeTeleport(mover, destLoc);
      if (tp.ok) {
        moved += 1;
        playFeedbackSound(mover, "teleport");
      }
    }
    if (auth.player && auth.player.isValid) {
      safeSendMessage(
        auth.player,
        `${PREFIX} \u00a7aTeleported \u00a7f${moved} \u00a7aplayer(s) to \u00a7f${destinationPlayer.name}\u00a7a.`,
      );
    }
  });

  return { status: CustomCommandStatus.Success };
}

function handleTpPosCommand(origin, stateStore, rawLocation, rawTargets, rawDimension) {
  const auth = requireOperatorOrServer(origin);
  if (!auth.ok) return auth.result;

  const targetRes = resolveSelectorOrSelf(origin, rawTargets, "/es:tppos");
  if (!targetRes.ok) return targetRes.result;

  if (!rawLocation || typeof rawLocation !== "object") {
    return {
      status: CustomCommandStatus.Failure,
      message: `${PREFIX} \u00a7cProvide valid coordinates: \u00a7f/es:tppos <x y z> [targets] [dimension]`,
    };
  }

  const defaultDim = auth.player?.dimension?.id ?? targetRes.targets[0]?.dimension?.id ?? "minecraft:overworld";
  const resolvedDim =
    rawDimension !== undefined && rawDimension !== null
      ? normalizeDimensionId(rawDimension)
      : normalizeDimensionId(defaultDim);
  if (!resolvedDim) {
    return {
      status: CustomCommandStatus.Failure,
      message: `${PREFIX} \u00a7cInvalid dimension. Use: overworld, nether, the_end.`,
    };
  }

  const cleanLoc = sanitizeLocation({
    x: rawLocation.x,
    y: rawLocation.y,
    z: rawLocation.z,
    dimensionId: resolvedDim,
  });
  if (!cleanLoc) {
    return {
      status: CustomCommandStatus.Failure,
      message: `${PREFIX} \u00a7cCoordinates are out of bounds.`,
    };
  }

  const targets = targetRes.targets;
  system.run(() => {
    let moved = 0;
    for (const target of targets) {
      if (!target || !target.isValid) continue;
      const tp = stateStore.safeTeleport(target, cleanLoc);
      if (tp.ok) {
        moved += 1;
        playFeedbackSound(target, "teleport");
      }
    }
    if (auth.player && auth.player.isValid) {
      safeSendMessage(
        auth.player,
        `${PREFIX} \u00a7aTeleported \u00a7f${moved} \u00a7aplayer(s) to ${formatCoords(cleanLoc)}\u00a7a.`,
      );
    }
  });

  return { status: CustomCommandStatus.Success };
}

function handleTimeCommand(origin, rawAction, rawValue) {
  const auth = requireOperatorOrServer(origin);
  if (!auth.ok) return auth.result;

  const parsed = parseTimeCommand(rawAction, rawValue);
  if (!parsed.ok) {
    return {
      status: CustomCommandStatus.Failure,
      message: `${PREFIX} \u00a7c${parsed.reason}`,
    };
  }
  if (parsed.kind === "help") {
    return handleHelpCommand(origin, "time");
  }
  if (parsed.kind === "query") {
    const tod = world.getTimeOfDay();
    const day = world.getDay();
    return {
      status: CustomCommandStatus.Success,
      message: `${PREFIX} \u00a7bWorld Time: \u00a7f${tod} ticks \u00a77(Day \u00a7f${day}\u00a77)`,
    };
  }

  system.run(() => {
    if (parsed.kind === "set") {
      world.setTimeOfDay(parsed.ticks % 24000);
      if (auth.player && auth.player.isValid) {
        safeSendMessage(
          auth.player,
          `${PREFIX} \u00a7aSet time to \u00a7f${parsed.label} \u00a77(${parsed.ticks % 24000} ticks).`,
        );
        playFeedbackSound(auth.player, "success");
      }
    } else if (parsed.kind === "add") {
      const next = (((world.getTimeOfDay() + parsed.ticks) % 24000) + 24000) % 24000;
      world.setTimeOfDay(next);
      if (auth.player && auth.player.isValid) {
        safeSendMessage(
          auth.player,
          `${PREFIX} \u00a7aAdded \u00a7f${parsed.ticks} \u00a7aticks (now \u00a7f${next}\u00a7a).`,
        );
        playFeedbackSound(auth.player, "success");
      }
    }
  });

  return { status: CustomCommandStatus.Success };
}

function handleWeatherCommand(origin, rawType, rawDuration) {
  const auth = requireOperatorOrServer(origin);
  if (!auth.ok) return auth.result;

  const parsed = parseWeatherCommand(rawType, rawDuration);
  if (!parsed.ok) {
    return {
      status: CustomCommandStatus.Failure,
      message: `${PREFIX} \u00a7c${parsed.reason}`,
    };
  }
  if (parsed.kind === "help") {
    return handleHelpCommand(origin, "weather");
  }

  const weatherEnum = WeatherType[parsed.weather];
  if (weatherEnum === undefined) {
    return {
      status: CustomCommandStatus.Failure,
      message: `${PREFIX} \u00a7cWeather type "${parsed.label}" is unavailable.`,
    };
  }

  system.run(() => {
    try {
      const overworld = world.getDimension("minecraft:overworld");
      if (parsed.duration !== undefined) {
        overworld.setWeather(weatherEnum, parsed.duration);
      } else {
        overworld.setWeather(weatherEnum);
      }
      if (auth.player && auth.player.isValid) {
        const durNote = parsed.duration !== undefined ? ` \u00a77(${parsed.duration} ticks)` : "";
        safeSendMessage(
          auth.player,
          `${PREFIX} \u00a7aWeather set to \u00a7f${parsed.label}\u00a7a${durNote}.`,
        );
        playFeedbackSound(auth.player, "success");
      }
    } catch {
      if (auth.player && auth.player.isValid) {
        safeSendMessage(auth.player, `${PREFIX} \u00a7cFailed to update Overworld weather.`);
      }
    }
  });

  return { status: CustomCommandStatus.Success };
}

function handleHealCommand(origin, rawTargets) {
  const auth = requireOperatorOrServer(origin);
  if (!auth.ok) return auth.result;

  const targetRes = resolveSelectorOrSelf(origin, rawTargets, "/es:heal");
  if (!targetRes.ok) return targetRes.result;

  const targets = targetRes.targets;
  system.run(() => {
    let healed = 0;
    for (const target of targets) {
      if (!target || !target.isValid) continue;
      try {
        const health = target.getComponent("minecraft:health");
        if (health) {
          health.resetToMaxValue();
        }
        target.extinguishFire(true);
        healed += 1;
        playFeedbackSound(target, "success");
        if (target.id !== auth.player?.id) {
          safeSendMessage(target, `${PREFIX} \u00a7aYou have been healed.`);
        }
      } catch {
        // Ignore transient failure
      }
    }
    if (auth.player && auth.player.isValid) {
      safeSendMessage(auth.player, `${PREFIX} \u00a7aHealed \u00a7f${healed} \u00a7aplayer(s).`);
    }
  });

  return { status: CustomCommandStatus.Success };
}

function handleFeedCommand(origin, rawTargets) {
  const auth = requireOperatorOrServer(origin);
  if (!auth.ok) return auth.result;

  const targetRes = resolveSelectorOrSelf(origin, rawTargets, "/es:feed");
  if (!targetRes.ok) return targetRes.result;

  const targets = targetRes.targets;
  system.run(() => {
    let fed = 0;
    for (const target of targets) {
      if (!target || !target.isValid) continue;
      try {
        const hunger = target.getComponent("minecraft:player.hunger");
        if (hunger) {
          hunger.setCurrentValue(hunger.effectiveMax ?? 20);
        }
        const sat = target.getComponent("minecraft:player.saturation");
        if (sat) {
          sat.setCurrentValue(sat.effectiveMax ?? 20);
        }
        const exh = target.getComponent("minecraft:player.exhaustion");
        if (exh) {
          exh.setCurrentValue(0);
        }
        fed += 1;
        playFeedbackSound(target, "success");
        if (target.id !== auth.player?.id) {
          safeSendMessage(target, `${PREFIX} \u00a7aYour hunger and saturation have been restored.`);
        }
      } catch {
        // Ignore transient failure
      }
    }
    if (auth.player && auth.player.isValid) {
      safeSendMessage(auth.player, `${PREFIX} \u00a7aFed \u00a7f${fed} \u00a7aplayer(s).`);
    }
  });

  return { status: CustomCommandStatus.Success };
}

function handleClearCommand(origin, rawTargets, itemType, rawMaxCount) {
  const auth = requireOperatorOrServer(origin);
  if (!auth.ok) return auth.result;

  const targetRes = resolveSelectorOrSelf(origin, rawTargets, "/es:clear");
  if (!targetRes.ok) return targetRes.result;

  const filterItemId = typeof itemType?.id === "string" ? itemType.id : null;
  let maxCount = Number.POSITIVE_INFINITY;
  if (rawMaxCount !== undefined && rawMaxCount !== null) {
    if (typeof rawMaxCount !== "number" || !Number.isFinite(rawMaxCount) || rawMaxCount < 0) {
      return {
        status: CustomCommandStatus.Failure,
        message: `${PREFIX} \u00a7cmaxCount must be a non-negative integer.`,
      };
    }
    maxCount = Math.trunc(rawMaxCount);
  }

  const targets = targetRes.targets;
  system.run(() => {
    let totalCleared = 0;

    for (const target of targets) {
      if (!target || !target.isValid) continue;
      let remaining = maxCount;

      const container = target.getComponent("minecraft:inventory")?.container;
      if (container) {
        for (let slot = 0; slot < container.size && remaining > 0; slot++) {
          const stack = container.getItem(slot);
          if (!stack) continue;
          if (filterItemId && stack.typeId !== filterItemId) continue;

          if (remaining >= stack.amount) {
            totalCleared += stack.amount;
            remaining -= stack.amount;
            container.setItem(slot, undefined);
          } else {
            totalCleared += remaining;
            stack.amount -= remaining;
            remaining = 0;
            container.setItem(slot, stack);
          }
        }
      }

      const equip = target.getComponent("minecraft:equippable");
      if (equip && remaining > 0) {
        for (const eqSlot of CLEARABLE_EQUIPMENT_SLOTS) {
          if (remaining <= 0) break;
          const stack = equip.getEquipment(eqSlot);
          if (!stack) continue;
          if (filterItemId && stack.typeId !== filterItemId) continue;

          if (remaining >= stack.amount) {
            totalCleared += stack.amount;
            remaining -= stack.amount;
            equip.setEquipment(eqSlot, undefined);
          } else {
            totalCleared += remaining;
            stack.amount -= remaining;
            remaining = 0;
            equip.setEquipment(eqSlot, stack);
          }
        }
      }
    }

    if (auth.player && auth.player.isValid) {
      const itemLabel = filterItemId ? ` (${filterItemId})` : "";
      safeSendMessage(
        auth.player,
        `${PREFIX} \u00a7eCleared \u00a7f${totalCleared} \u00a7eitem(s)${itemLabel} across \u00a7f${targets.length} \u00a7eplayer(s).`,
      );
      playFeedbackSound(auth.player, "success");
    }
  });

  return { status: CustomCommandStatus.Success };
}

// ============================================================================
// Operator Server & Config Commands
// ============================================================================

function handleDeathCoordsCommand(origin, stateStore, rawArg) {
  const auth = requireOperatorOrServer(origin);
  if (!auth.ok) return auth.result;

  const parsed = parseToggleArg(rawArg);
  if (parsed.kind === "help") {
    return handleHelpCommand(origin, "deathcoords");
  }
  if (parsed.kind === "status") {
    const state = stateStore.config.deathCoordsEnabled ? "\u00a7aON" : "\u00a7cOFF";
    return {
      status: CustomCommandStatus.Success,
      message: `${PREFIX} \u00a7bDeath Coordinates: ${state}`,
    };
  }
  if (parsed.kind === "invalid") {
    return {
      status: CustomCommandStatus.Failure,
      message: `${PREFIX} \u00a7cInvalid argument. Use: on, off, status, help.`,
    };
  }

  const nextVal = parsed.enabled;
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

function handleDeathChestCommand(origin, stateStore, rawArg) {
  const auth = requireOperatorOrServer(origin);
  if (!auth.ok) return auth.result;

  const parsed = parseToggleArg(rawArg);
  if (parsed.kind === "help") {
    return handleHelpCommand(origin, "deathchest");
  }
  if (parsed.kind === "status") {
    const state = stateStore.config.deathChestEnabled ? "\u00a7aON" : "\u00a7cOFF";
    return {
      status: CustomCommandStatus.Success,
      message: `${PREFIX} \u00a7bDeath Chest: ${state}`,
    };
  }
  if (parsed.kind === "invalid") {
    return {
      status: CustomCommandStatus.Failure,
      message: `${PREFIX} \u00a7cInvalid argument. Use: on, off, status, help.`,
    };
  }

  const nextVal = parsed.enabled;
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
  const modeArg =
    rawMode === undefined || rawMode === null ? "toggle" : String(rawMode).trim().toLowerCase();

  if (modeArg === "help") {
    return handleHelpCommand(origin, "tps");
  }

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
  if (!TPS_MODES.includes(modeArg)) {
    return {
      status: CustomCommandStatus.Failure,
      message: `${PREFIX} \u00a7cInvalid TPS HUD mode. Use: toggle, actionbar, subtitle, off, help.`,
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
      `\u00a77DeathCoords: \u00a7f${c.deathCoordsEnabled ? "ON" : "OFF"} \u00a77| DeathChest: \u00a7f${c.deathChestEnabled ? "ON" : "OFF"} \u00a77| StagedImports: \u00a7f${pendingImports}`,
    ].join("\n"),
  };
}

function handleConfigCommand(origin, stateStore, key, rawValue) {
  const auth = requireOperatorOrServer(origin);
  if (!auth.ok) return auth.result;

  if (typeof key === "string" && key.trim().toLowerCase() === "help") {
    return handleHelpCommand(origin, "config");
  }
  if (rawValue === undefined || rawValue === null) {
    return {
      status: CustomCommandStatus.Failure,
      message: `${PREFIX} \u00a7cProvide a value. Usage: \u00a7f/es:config <key> <value>`,
    };
  }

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
    const safePlayer = sanitizeDisplayText(String(playerName ?? ""), 32);
    return {
      status: CustomCommandStatus.Failure,
      message: `${PREFIX} \u00a7cInvalid player name "${safePlayer}".`,
    };
  }

  const cleanName = normalizeHomeName(homeName);
  if (!cleanName) {
    const safeHome = sanitizeDisplayText(String(homeName ?? ""), 32);
    return {
      status: CustomCommandStatus.Failure,
      message: `${PREFIX} \u00a7cInvalid home name "${safeHome}".`,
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
 * Registers all Essentials v1.2.1 custom commands and enums during `system.beforeEvents.startup`.
 *
 * @param {import("@minecraft/server").StartupEvent} startupEvent
 * @param {import("./stateStore.js").EssentialsStateStore} stateStore
 */
export function registerEssentialsCommands(startupEvent, stateStore) {
  const registry = startupEvent.customCommandRegistry;
  const opLevel = CommandPermissionLevel.Admin;

  registry.registerEnum("es:home_action", HOME_ACTIONS);
  registry.registerEnum("es:tps_mode", TPS_MODES);
  registry.registerEnum("es:config_key", [...CONFIG_KEYS, "help"]);
  registry.registerEnum("es:help_topic", [...HELP_TOPIC_ENUM_VALUES]);
  registry.registerEnum("es:gamemode_arg", [...GAMEMODE_ENUM_VALUES]);
  registry.registerEnum("es:time_action", [...TIME_ACTION_ENUM_VALUES]);
  registry.registerEnum("es:weather_type", [...WEATHER_ENUM_VALUES]);
  registry.registerEnum("es:dimension", [...DIMENSION_ENUM_VALUES]);
  registry.registerEnum("es:toggle_arg", [...TOGGLE_ENUM_VALUES]);

  // --- Player commands (CommandPermissionLevel.Any) ---
  registry.registerCommand(
    {
      name: "es:gui",
      description: "Open the icon-backed Essentials menu",
      permissionLevel: CommandPermissionLevel.Any,
      cheatsRequired: false,
    },
    (origin) => handleGuiCommand(origin, stateStore),
  );

  registry.registerCommand(
    {
      name: "es:help",
      description: "Show Paradox-style Essentials command help and usage examples",
      permissionLevel: CommandPermissionLevel.Any,
      cheatsRequired: false,
      optionalParameters: [{ name: "es:help_topic", type: CustomCommandParamType.Enum }],
    },
    (origin, topic) => handleHelpCommand(origin, topic),
  );

  registry.registerCommand(
    {
      name: "es:home",
      description: "Manage personal & live shared homes (list, set, tp, del, share, accept, deny, unshare, help)",
      permissionLevel: CommandPermissionLevel.Any,
      cheatsRequired: false,
      optionalParameters: [
        { name: "es:home_action", type: CustomCommandParamType.Enum },
        { name: "arg1", type: CustomCommandParamType.String },
        { name: "arg2", type: CustomCommandParamType.String },
        { name: "arg3", type: CustomCommandParamType.String },
        { name: "arg4", type: CustomCommandParamType.String },
      ],
    },
    (origin, action, arg1, arg2, arg3, arg4) =>
      handleHomeCommand(origin, stateStore, action, arg1, arg2, arg3, arg4),
  );

  registry.registerCommand(
    {
      name: "es:tpr",
      description: "Send or manage teleport requests (<player>|accept|deny|cancel|toggle|list|on|off|help)",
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

  // --- Operator Admin commands (native Bedrock autocomplete) ---
  registry.registerCommand(
    {
      name: "es:give",
      description: "Give items to players with native Bedrock autocomplete (Operators)",
      permissionLevel: opLevel,
      cheatsRequired: false,
      mandatoryParameters: [
        { name: "targets", type: CustomCommandParamType.PlayerSelector },
        { name: "item", type: CustomCommandParamType.ItemType },
      ],
      optionalParameters: [{ name: "amount", type: CustomCommandParamType.Integer }],
    },
    (origin, targets, item, amount) => handleGiveCommand(origin, targets, item, amount),
  );

  registry.registerCommand(
    {
      name: "es:gamemode",
      description: "Change game mode for yourself or target players (Operators)",
      permissionLevel: opLevel,
      cheatsRequired: false,
      mandatoryParameters: [{ name: "es:gamemode_arg", type: CustomCommandParamType.Enum }],
      optionalParameters: [{ name: "targets", type: CustomCommandParamType.PlayerSelector }],
    },
    (origin, mode, targets) => handleGameModeCommand(origin, mode, targets),
  );

  registry.registerCommand(
    {
      name: "es:tp",
      description: "Teleport yourself to a player or teleport players to another player (Operators)",
      permissionLevel: opLevel,
      cheatsRequired: false,
      mandatoryParameters: [{ name: "target", type: CustomCommandParamType.PlayerSelector }],
      optionalParameters: [{ name: "destination", type: CustomCommandParamType.PlayerSelector }],
    },
    (origin, target, destination) => handleTpCommand(origin, stateStore, target, destination),
  );

  registry.registerCommand(
    {
      name: "es:tppos",
      description: "Teleport yourself or players to exact or relative coordinates (Operators)",
      permissionLevel: opLevel,
      cheatsRequired: false,
      mandatoryParameters: [{ name: "location", type: CustomCommandParamType.Location }],
      optionalParameters: [
        { name: "targets", type: CustomCommandParamType.PlayerSelector },
        { name: "es:dimension", type: CustomCommandParamType.Enum },
      ],
    },
    (origin, location, targets, dimension) =>
      handleTpPosCommand(origin, stateStore, location, targets, dimension),
  );

  registry.registerCommand(
    {
      name: "es:time",
      description: "Set, add, or query world time of day (Operators)",
      permissionLevel: opLevel,
      cheatsRequired: false,
      mandatoryParameters: [{ name: "es:time_action", type: CustomCommandParamType.Enum }],
      optionalParameters: [{ name: "value", type: CustomCommandParamType.Integer }],
    },
    (origin, action, value) => handleTimeCommand(origin, action, value),
  );

  registry.registerCommand(
    {
      name: "es:weather",
      description: "Set Overworld weather (clear, rain, thunder) with optional duration (Operators)",
      permissionLevel: opLevel,
      cheatsRequired: false,
      mandatoryParameters: [{ name: "es:weather_type", type: CustomCommandParamType.Enum }],
      optionalParameters: [{ name: "duration", type: CustomCommandParamType.Integer }],
    },
    (origin, type, duration) => handleWeatherCommand(origin, type, duration),
  );

  registry.registerCommand(
    {
      name: "es:heal",
      description: "Restore full health and extinguish fire for yourself or target players (Operators)",
      permissionLevel: opLevel,
      cheatsRequired: false,
      optionalParameters: [{ name: "targets", type: CustomCommandParamType.PlayerSelector }],
    },
    (origin, targets) => handleHealCommand(origin, targets),
  );

  registry.registerCommand(
    {
      name: "es:feed",
      description: "Restore full hunger and saturation for yourself or target players (Operators)",
      permissionLevel: opLevel,
      cheatsRequired: false,
      optionalParameters: [{ name: "targets", type: CustomCommandParamType.PlayerSelector }],
    },
    (origin, targets) => handleFeedCommand(origin, targets),
  );

  registry.registerCommand(
    {
      name: "es:clear",
      description: "Clear inventory or remove specific items from players (Operators)",
      permissionLevel: opLevel,
      cheatsRequired: false,
      optionalParameters: [
        { name: "targets", type: CustomCommandParamType.PlayerSelector },
        { name: "item", type: CustomCommandParamType.ItemType },
        { name: "maxCount", type: CustomCommandParamType.Integer },
      ],
    },
    (origin, targets, item, maxCount) => handleClearCommand(origin, targets, item, maxCount),
  );

  // --- Operator Server & Config commands ---
  registry.registerCommand(
    {
      name: "es:deathcoords",
      description: "Check or toggle world-wide death coordinates (Operators)",
      permissionLevel: opLevel,
      cheatsRequired: false,
      optionalParameters: [{ name: "es:toggle_arg", type: CustomCommandParamType.Enum }],
    },
    (origin, arg) => handleDeathCoordsCommand(origin, stateStore, arg),
  );

  registry.registerCommand(
    {
      name: "es:deathchest",
      description: "Check or toggle world-wide waxed-sign death chests (Operators)",
      permissionLevel: opLevel,
      cheatsRequired: false,
      optionalParameters: [{ name: "es:toggle_arg", type: CustomCommandParamType.Enum }],
    },
    (origin, arg) => handleDeathChestCommand(origin, stateStore, arg),
  );

  registry.registerCommand(
    {
      name: "es:tps",
      description: "Toggle live 1 Hz TPS/MSPT HUD (toggle, actionbar, subtitle, off, help) (Operators)",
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
      mandatoryParameters: [{ name: "es:config_key", type: CustomCommandParamType.Enum }],
      optionalParameters: [{ name: "value", type: CustomCommandParamType.String }],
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
      optionalParameters: [{ name: "es:dimension", type: CustomCommandParamType.Enum }],
    },
    (origin, playerName, homeName, x, y, z, dimension) =>
      handleImportHomeCommand(origin, stateStore, playerName, homeName, x, y, z, dimension),
  );
}
