/**
 * Entry point for the World Border behavior pack (`@minecraft/server` 2.12.0 +
 * `@minecraft/server-ui` 2.0.0).
 *
 * Registers `/wb:*` commands & native `wb:*` enums on `system.beforeEvents.startup`,
 * loads persisted dynamic-property overrides on `world.afterEvents.worldLoad`,
 * activates synchronous `beforeEvents` enforcement and 5-tick + visual border
 * loops, and cleans up transient per-player state on `playerLeave`.
 */

import { system, world } from "@minecraft/server";
import { startBorderLoops } from "./runtime/borderLoops.js";
import { WorldBorderStore } from "./runtime/borderStore.js";
import { registerWorldBorderCommands } from "./runtime/commands.js";
import { registerEnforcementHandlers } from "./runtime/enforcementHandlers.js";

const store = new WorldBorderStore();

system.beforeEvents.startup.subscribe((startupEvent) => {
  registerWorldBorderCommands(startupEvent, store);
});

world.afterEvents.worldLoad.subscribe(() => {
  store.loadFromWorld();
  registerEnforcementHandlers(store);
  startBorderLoops(store);
});

world.afterEvents.playerLeave.subscribe((event) => {
  store.clearPlayer(event.playerId);
});
