/**
 * Spawn Protection Behavior Pack entrypoint.
 *
 * Registers stable custom commands during `system.beforeEvents.startup` and
 * initializes protection handlers and periodic runtime loops on `world.afterEvents.worldLoad`.
 */

import { system, world } from "@minecraft/server";
import { CONFIG } from "./config.js";
import { registerSpawnProtectionCommands } from "./runtime/commands.js";
import { registerProtectionHandlers } from "./runtime/protectionHandlers.js";
import { SpawnProtectionStateStore } from "./runtime/stateStore.js";
import { registerWorldLoops } from "./runtime/worldLoops.js";

const stateStore = new SpawnProtectionStateStore();
let started = false;

system.beforeEvents.startup.subscribe((startupEvent) => {
  registerSpawnProtectionCommands(startupEvent, stateStore, CONFIG);
});

world.afterEvents.worldLoad.subscribe(() => {
  if (started) {
    return;
  }
  started = true;
  registerProtectionHandlers(stateStore, CONFIG);
  registerWorldLoops(stateStore, CONFIG);
});
