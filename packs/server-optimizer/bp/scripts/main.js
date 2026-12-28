/**
 * Entry point for the Server Optimizer behavior pack (`ishiopt:`, `@minecraft/server` 2.6.0).
 *
 * Registers `/opt:*` custom commands on `system.beforeEvents.startup`, loads
 * persisted per-guard dynamic properties on `world.afterEvents.worldLoad`, and
 * starts event-driven lag-machine guards plus the O(1)-idle periodic sweep.
 */

import { system, world } from "@minecraft/server";
import { registerOptimizerCommands } from "./runtime/commands.js";
import { startOptimizerGuards } from "./runtime/guardsRuntime.js";
import { OptimizerStore } from "./runtime/stateStore.js";

const store = new OptimizerStore();

system.beforeEvents.startup.subscribe((startupEvent) => {
  registerOptimizerCommands(startupEvent, store);
});

world.afterEvents.worldLoad.subscribe(() => {
  store.loadFromWorld();
  startOptimizerGuards(store);
});
