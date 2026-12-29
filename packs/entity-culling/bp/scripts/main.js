// Entity Culling BP runtime entry (ishiec:).
// Per-player server-side occlusion leases for 93 non-boss vanilla entities.
// Co-authored with TheDemonTuan (occlusion-lease design used with permission).

import { system, world } from "@minecraft/server";
import { registerEntityCullingCommands } from "./runtime/commands.js";
import { OcclusionEngine } from "./runtime/cullingEngine.js";

const engine = new OcclusionEngine();

system.beforeEvents?.startup?.subscribe((event) => {
  registerEntityCullingCommands(event, engine);
});

world.afterEvents.worldLoad.subscribe(() => {
  engine.start();
});
