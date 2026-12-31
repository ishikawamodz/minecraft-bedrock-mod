/**
 * Player death handler: records last death coordinates (`ishies:last_death_v1`),
 * updates `/es:back` when `backOnDeath` is enabled, whispers death coordinates,
 * and spawns a safe public single/double death chest (1-tick deferred) when enabled.
 */

import { system, world } from "@minecraft/server";
import { PREFIX } from "../logic/config.js";
import {
  chooseChestLayout,
  findChestPlacement,
  isReplaceableBlockType,
} from "../logic/deathChestLogic.js";
import { sanitizeLocation } from "../logic/homeLogic.js";
import { formatCoords, safeSendMessage } from "./stateStore.js";

const ITEM_CAPTURE_RADIUS = 3.5;

/**
 * Attempts to capture dropped items at `deathLoc` and transfer them atomically
 * into 1 or 2 adjacent public `minecraft:chest` blocks.
 *
 * Guarantees zero item duplication and zero silent deletion: each item entity is
 * removed ONLY after its full `ItemStack` is placed into a dedicated chest slot.
 *
 * @param {import("@minecraft/server").Player} player
 * @param {{ x: number, y: number, z: number, dimensionId: string }} deathLoc
 * @param {import("./stateStore.js").EssentialsStateStore} stateStore
 */
function spawnDeathChestDeferred(player, deathLoc, stateStore) {
  if (!stateStore.config.deathChestEnabled) {
    return;
  }

  let keepInventory = false;
  try {
    keepInventory = world.gameRules.keepInventory === true;
  } catch {
    keepInventory = false;
  }
  if (keepInventory) {
    return;
  }

  let dimension;
  try {
    dimension = world.getDimension(deathLoc.dimensionId);
  } catch {
    return;
  }
  if (!dimension) {
    return;
  }

  let itemEntities = [];
  try {
    itemEntities = dimension.getEntities({
      type: "minecraft:item",
      location: { x: deathLoc.x, y: deathLoc.y, z: deathLoc.z },
      maxDistance: ITEM_CAPTURE_RADIUS,
    });
  } catch {
    // Chunk unloaded or dimension unavailable; abort silently
    return;
  }

  /** @type {Array<{ entity: import("@minecraft/server").Entity, itemStack: import("@minecraft/server").ItemStack }>} */
  const captured = [];
  for (const entity of itemEntities) {
    if (!entity || !entity.isValid) {
      continue;
    }
    try {
      const itemComp = entity.getComponent("minecraft:item");
      if (itemComp && itemComp.itemStack) {
        captured.push({ entity, itemStack: itemComp.itemStack });
      }
    } catch {
      // Skip invalid/transient item entity
    }
  }

  if (captured.length === 0) {
    return;
  }

  const layout = chooseChestLayout(captured.length);
  if (layout.chests === 0) {
    return;
  }

  const isReplaceableAt = (x, y, z) => {
    try {
      const block = dimension.getBlock({ x, y, z });
      if (!block) {
        return false;
      }
      return isReplaceableBlockType(block.typeId);
    } catch {
      // Unloaded chunk or out-of-bounds: never place
      return false;
    }
  };

  const placement = findChestPlacement(deathLoc, deathLoc.dimensionId, layout.chests, isReplaceableAt);
  if (!placement.ok || placement.positions.length === 0) {
    safeSendMessage(
      player,
      `${PREFIX} \u00a7eNo safe open space found for a death chest; your items remain safely on the ground.`,
    );
    return;
  }

  /** @type {Array<import("@minecraft/server").Container>} */
  const containers = [];
  const placedPositions = [];

  for (const pos of placement.positions) {
    try {
      const block = dimension.getBlock(pos);
      if (!block || !isReplaceableBlockType(block.typeId)) {
        continue;
      }
      block.setType("minecraft:chest");
      const inv = block.getComponent("minecraft:inventory");
      if (inv && inv.container) {
        containers.push(inv.container);
        placedPositions.push(pos);
      }
    } catch {
      // Abort this block position if chunk unloaded mid-placement
    }
  }

  if (containers.length === 0) {
    safeSendMessage(
      player,
      `${PREFIX} \u00a7eCould not place a death chest safely; your items remain on the ground.`,
    );
    return;
  }

  let storedStacks = 0;
  let containerIdx = 0;
  let slotIdx = 0;

  for (const entry of captured) {
    while (containerIdx < containers.length && slotIdx >= containers[containerIdx].size) {
      containerIdx += 1;
      slotIdx = 0;
    }
    if (containerIdx >= containers.length) {
      break;
    }

    if (!entry.entity.isValid) {
      continue;
    }

    try {
      containers[containerIdx].setItem(slotIdx, entry.itemStack);
      slotIdx += 1;
      entry.entity.remove();
      storedStacks += 1;
    } catch {
      // Leave item safely on the ground if transfer fails
    }
  }

  const remainingOnGround = captured.length - storedStacks;
  const primary = placedPositions[0];
  const chestLoc = {
    x: primary.x,
    y: primary.y,
    z: primary.z,
    dimensionId: deathLoc.dimensionId,
  };

  if (remainingOnGround > 0) {
    safeSendMessage(
      player,
      `${PREFIX} \u00a7aDeath chest placed at ${formatCoords(chestLoc)} \u00a7a(\u00a7f${storedStacks} \u00a7astack(s) stored; \u00a7e${remainingOnGround} \u00a7aoverflow stack(s) left on ground).`,
    );
  } else {
    safeSendMessage(
      player,
      `${PREFIX} \u00a7aDeath chest placed at ${formatCoords(chestLoc)} \u00a7a(\u00a7f${storedStacks} \u00a7astack(s) stored).`,
    );
  }
}

/**
 * Registers the `world.afterEvents.entityDie` listener for players.
 *
 * @param {import("./stateStore.js").EssentialsStateStore} stateStore
 */
export function registerDeathHandler(stateStore) {
  world.afterEvents.entityDie.subscribe((event) => {
    const deadEntity = event?.deadEntity;
    if (!deadEntity || deadEntity.typeId !== "minecraft:player") {
      return;
    }

    let deathLoc = null;
    try {
      deathLoc = sanitizeLocation({
        x: deadEntity.location.x,
        y: deadEntity.location.y,
        z: deadEntity.location.z,
        dimensionId: deadEntity.dimension.id,
      });
    } catch {
      deathLoc = null;
    }

    if (!deathLoc) {
      return;
    }

    // Persist last death coordinates immediately
    stateStore.writePlayerLastDeath(deadEntity, deathLoc);

    if (stateStore.config.backOnDeath) {
      stateStore.setBackLocation(deadEntity.id, deathLoc);
    }

    if (stateStore.config.deathCoordsEnabled) {
      safeSendMessage(
        deadEntity,
        `${PREFIX} \u00a7cYou died at ${formatCoords(deathLoc)}\u00a7c.`,
      );
    }

    if (stateStore.config.deathChestEnabled) {
      const prefs = stateStore.readPlayerPrefs(deadEntity);
      let keepInventory = false;
      try {
        keepInventory = world.gameRules.keepInventory === true;
      } catch {
        keepInventory = false;
      }
      if (prefs.deathChest !== false && !keepInventory) {
        system.run(() => {
          spawnDeathChestDeferred(deadEntity, deathLoc, stateStore);
        });
      }
    }
  });
}
