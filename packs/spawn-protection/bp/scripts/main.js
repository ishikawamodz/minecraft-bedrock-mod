/**
 * Spawn Protection Behavior Pack entrypoint.
 *
 * Registers stable custom commands during `system.beforeEvents.startup` and
 * initializes protection handlers and periodic runtime loops on `world.afterEvents.worldLoad`.
 */

import { system, world } from "@minecraft/server";
import { registerSpawnProtectionCommands } from "./runtime/commands.js";
import { registerProtectionHandlers } from "./runtime/protectionHandlers.js";
import { cleanupOrphanedRtpTickingAreas } from "./runtime/safeTeleport.js";
import { SpawnProtectionStateStore } from "./runtime/stateStore.js";
import { registerWorldLoops } from "./runtime/worldLoops.js";

const stateStore = new SpawnProtectionStateStore();
let started = false;

system.beforeEvents.startup.subscribe((startupEvent) => {
  registerSpawnProtectionCommands(startupEvent, stateStore);
});

world.afterEvents.worldLoad.subscribe(() => {
  if (started) {
    return;
  }
  started = true;
  stateStore.loadFromWorld();
  cleanupOrphanedRtpTickingAreas();
  registerProtectionHandlers(stateStore, stateStore.config);
  registerWorldLoops(stateStore, stateStore.config);
});
