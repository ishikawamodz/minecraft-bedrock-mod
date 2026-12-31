/**
 * Essentials Behavior Pack entrypoint.
 *
 * Registers stable `es:` custom commands during `system.beforeEvents.startup`,
 * loads persisted world config & staged imports on `world.afterEvents.worldLoad`,
 * and wires TPS sampling, TPR expiry, player death handling, spawn import claims,
 * disconnect cleanup, and the generic `ishies:import_home` ScriptEvent channel.
 */

import { PlayerPermissionLevel, system, world } from "@minecraft/server";
import { PREFIX } from "./logic/config.js";
import { pruneExpiredRequests } from "./logic/tprLogic.js";
import { registerEssentialsCommands } from "./runtime/commands.js";
import { registerDeathHandler } from "./runtime/deathHandler.js";
import {
  EssentialsStateStore,
  clearTpsHudSlot,
  formatTpsHudLine,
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

  // Single 1 Hz (20-tick) scheduler: TPS/MSPT sampling + live TPS HUD + TPR timeout sweep
  stateStore.tpsTracker.recordSample(system.currentTick, Date.now());
  system.runInterval(() => {
    const nowTick = system.currentTick;
    stateStore.tpsTracker.recordSample(nowTick, Date.now());

    const hasTpsHud = stateStore.tpsHudModeByPlayer.size > 0;
    const expired =
      stateStore.tprState.byTarget.size > 0
        ? pruneExpiredRequests(stateStore.tprState, nowTick)
        : [];

    if (!hasTpsHud && expired.length === 0) {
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
        if (player.playerPermissionLevel !== PlayerPermissionLevel.Operator) {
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

    if (expired.length > 0) {
      for (const req of expired) {
        const requester = players.find((p) => p.isValid && p.id === req.requesterId);
        if (requester) {
          safeSendMessage(
            requester,
            `${PREFIX} \u00a7eYour teleport request to \u00a7f${req.targetName} \u00a7eexpired.`,
          );
        }
      }
    }
  }, 20);

  // Player death coordinates & safe public death chests
  registerDeathHandler(stateStore);

  // Auto-claim staged offline imported homes on player spawn
  world.afterEvents.playerSpawn.subscribe((event) => {
    const player = event?.player;
    if (player && player.isValid) {
      stateStore.claimPendingImportsForPlayer(player);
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
      if (typeof raw !== "string" || raw.length === 0 || raw.length > MAX_SCRIPT_EVENT_BYTES) {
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
      stateStore.importHomeForPlayer({
        playerName: String(payload.player ?? ""),
        homeName: String(payload.name ?? ""),
        x: payload.x,
        y: payload.y,
        z: payload.z,
        dimension: payload.dimension !== undefined ? String(payload.dimension) : undefined,
      });
    },
    { namespaces: ["ishies"] },
  );
});
