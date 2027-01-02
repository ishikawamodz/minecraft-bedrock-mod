/**
 * Essentials Behavior Pack entrypoint.
 *
 * Registers stable `es:` custom commands during `system.beforeEvents.startup`,
 * loads persisted world config & staged imports on `world.afterEvents.worldLoad`,
 * and wires TPS sampling, TPR expiry, player death handling, spawn import claims,
 * disconnect cleanup, and the generic `ishies:import_home` ScriptEvent channel.
 */

import { system, world } from "@minecraft/server";
import { PREFIX, utf8ByteLength } from "./logic/config.js";
import { pruneExpiredShareInvites } from "./logic/homeLogic.js";
import { pruneExpiredRequests } from "./logic/tprLogic.js";
import { registerEssentialsCommands } from "./runtime/commands.js";
import { registerDeathHandler } from "./runtime/deathHandler.js";
import {
  EssentialsStateStore,
  clearTpsHudSlot,
  formatTpsHudLine,
  isOperatorPlayer,
  renderTpsHudForPlayer,
  safeSendMessage,
} from "./runtime/stateStore.js";

const SCRIPT_EVENT_IMPORT_HOME = "ishies:import_home";
const MAX_SCRIPT_EVENT_BYTES = 512;

const stateStore = new EssentialsStateStore();
let started = false;

system.beforeEvents.startup.subscribe((startupEvent) => {
  registerEssentialsCommands(startupEvent, stateStore);
});

world.afterEvents.worldLoad.subscribe(() => {
  if (started) {
    return;
  }
  started = true;

  stateStore.loadFromWorld();

  // Single 1 Hz (20-tick) scheduler: TPS/MSPT sampling + live TPS HUD + TPR & share invite timeout sweep
  stateStore.tpsTracker.recordSample(system.currentTick, Date.now());
  system.runInterval(() => {
    const nowTick = system.currentTick;
    stateStore.tpsTracker.recordSample(nowTick, Date.now());

    const hasTpsHud = stateStore.tpsHudModeByPlayer.size > 0;
    const expiredTpr =
      stateStore.tprState.byTarget.size > 0
        ? pruneExpiredRequests(stateStore.tprState, nowTick)
        : [];
    const expiredShares =
      stateStore.shareInviteState.byRecipient.size > 0
        ? pruneExpiredShareInvites(stateStore.shareInviteState, nowTick)
        : [];

    if (!hasTpsHud && expiredTpr.length === 0 && expiredShares.length === 0) {
      return;
    }

    let players;
    try {
      players = world.getAllPlayers();
    } catch {
      return;
    }

    if (hasTpsHud) {
      const hudLine = formatTpsHudLine(stateStore.tpsTracker.getMetrics());
      const onlineIds = new Set();
      for (const player of players) {
        if (!player || !player.isValid) {
          continue;
        }
        onlineIds.add(player.id);
        const mode = stateStore.tpsHudModeByPlayer.get(player.id);
        if (!mode) {
          continue;
        }
        if (!isOperatorPlayer(player)) {
          clearTpsHudSlot(player, mode);
          stateStore.tpsHudModeByPlayer.delete(player.id);
          continue;
        }
        renderTpsHudForPlayer(player, mode, hudLine);
      }
      for (const playerId of stateStore.tpsHudModeByPlayer.keys()) {
        if (!onlineIds.has(playerId)) {
          stateStore.tpsHudModeByPlayer.delete(playerId);
        }
      }
    }

    if (expiredTpr.length > 0) {
      for (const req of expiredTpr) {
        const requester = players.find((p) => p.isValid && p.id === req.requesterId);
        if (requester) {
          safeSendMessage(
            requester,
            `${PREFIX} \u00a7eYour teleport request to \u00a7f${req.targetName} \u00a7eexpired.`,
          );
        }
      }
    }

    if (expiredShares.length > 0) {
      for (const inv of expiredShares) {
        const owner = players.find((p) => p.isValid && p.id === inv.ownerId);
        if (owner) {
          safeSendMessage(
            owner,
            `${PREFIX} \u00a7eYour home share invite (\u00a7f${inv.homeName}\u00a7e) to \u00a7f${inv.recipientName} \u00a7eexpired.`,
          );
        }
      }
    }
  }, 20);

  // Player death coordinates & safe public death chests with waxed oak signs
  registerDeathHandler(stateStore);

  // First-join legacy & Paradox AntiCheat home migration + staged offline import claims
  world.afterEvents.playerSpawn.subscribe((event) => {
    const player = event?.player;
    if (player && player.isValid) {
      stateStore.migratePlayerHomesOnJoin(player);
    }
  });

  // Clean up per-player transient state on disconnect
  world.afterEvents.playerLeave.subscribe((event) => {
    if (event?.playerId) {
      stateStore.cleanupPlayer(event.playerId);
    }
  });

  // Generic ScriptEvent migration channel: `ishies:import_home`
  // Payload JSON: { player, name, x, y, z, dimension? }
  system.afterEvents.scriptEventReceive.subscribe(
    (event) => {
      if (event.id !== SCRIPT_EVENT_IMPORT_HOME) {
        return;
      }
      const raw = event.message;
      if (typeof raw !== "string" || raw.length === 0 || utf8ByteLength(raw) > MAX_SCRIPT_EVENT_BYTES) {
        return;
      }
      let payload;
      try {
        payload = JSON.parse(raw);
      } catch {
        return;
      }
      if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
        return;
      }
      const hasOwn = (k) => Object.prototype.hasOwnProperty.call(payload, k);
      stateStore.importHomeForPlayer({
        playerName: hasOwn("player") ? String(payload.player ?? "") : "",
        homeName: hasOwn("name") ? String(payload.name ?? "") : "",
        x: hasOwn("x") ? payload.x : undefined,
        y: hasOwn("y") ? payload.y : undefined,
        z: hasOwn("z") ? payload.z : undefined,
        dimension: hasOwn("dimension") && payload.dimension !== undefined ? String(payload.dimension) : undefined,
      });
    },
    { namespaces: ["ishies"] },
  );
});
