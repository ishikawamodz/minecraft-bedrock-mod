import { world } from "@minecraft/server";
import { suppressCreeperExplosionBlocks } from "./core/explosionFilter.js";

world.beforeEvents.explosion.subscribe((event) => {
  suppressCreeperExplosionBlocks(event);
});
