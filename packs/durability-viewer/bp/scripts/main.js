import { world } from "@minecraft/server";
import { startDurabilityViewer } from "./runtime/durabilityController.js";

world.afterEvents.worldLoad.subscribe(() => {
  startDurabilityViewer();
});
