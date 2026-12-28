// @ts-check
import * as mc from "@minecraft/server";
import { createController } from "./controller.js";
import { createFogManager } from "./modules/fogManager.js";

let initialized = false;

mc.world.afterEvents.worldLoad.subscribe(() => {
  if (initialized) return;
  initialized = true;
  createController(mc).start();
  createFogManager(mc).start();
});
