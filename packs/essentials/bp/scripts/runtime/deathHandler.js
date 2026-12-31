/**
 * Player death handler: records last death coordinates (`ishies:last_death_v1`),
 * whispers death coordinates, and spawns a safe public single/double death chest
 * with a side-mounted waxed Oak wall sign (1-tick deferred) when enabled.
 */

import { BlockPermutation, system, world } from "@minecraft/server";
import { PREFIX } from "../logic/config.js";
import {
  chooseChestLayout,
  findChestPlacement,
  findDeathSignPlacement,
  formatDeathSignText,
  isReplaceableBlockType,
} from "../logic/deathChestLogic.js";
import { sanitizeLocation } from "../logic/homeLogic.js";
import { formatCoords, safeSendMessage } from "./stateStore.js";

const ITEM_CAPTURE_RADIUS = 3.5;
const ADJACENT_CHEST_TYPES = new Set(["minecraft:chest", "minecraft:trapped_chest"]);
const HORIZONTAL_OFFSETS = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];

/**
 * Attempts to capture dropped items at `deathLoc` and transfer them atomically
 * into 1 or 2 adjacent public `minecraft:chest` blocks.
 *
 * Guarantees zero item duplication and zero silent deletion: each item entity is
 * removed ONLY after its full `ItemStack` is placed into a dedicated empty chest slot,
 * and rolled back if `remove()` throws.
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
      if (!block || !isReplaceableBlockType(block.typeId)) {
        return false;
      }
      for (const [dx, dz] of HORIZONTAL_OFFSETS) {
        const neighbor = dimension.getBlock({ x: x + dx, y, z: z + dz });
        if (!neighbor || ADJACENT_CHEST_TYPES.has(neighbor.typeId)) {
          return false;
        }
      }
      return true;
    } catch {
      // Unloaded chunk or out-of-bounds: fail-closed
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

  // Place ALL chest blocks first before reading any minecraft:inventory component
  const placedPositions = [];
  for (const pos of placement.positions) {
    try {
      const block = dimension.getBlock(pos);
      if (!block || !isReplaceableBlockType(block.typeId)) {
        continue;
      }
      block.setType("minecraft:chest");
      placedPositions.push(pos);
    } catch {
      // Abort this block position if chunk unloaded mid-placement
    }
  }

  const revertPlacedChests = () => {
    for (const pos of placedPositions) {
      try {
        dimension.getBlock(pos)?.setType("minecraft:air");
      } catch {
        // Best-effort cleanup
      }
    }
  };

  if (placedPositions.length === 0) {
    safeSendMessage(
      player,
      `${PREFIX} \u00a7eCould not place a death chest safely; your items remain on the ground.`,
    );
    return;
  }

  /** @type {Array<import("@minecraft/server").Container>} */
  const containers = [];
  let c0 = null;
  try {
    c0 = dimension.getBlock(placedPositions[0])?.getComponent("minecraft:inventory")?.container ?? null;
  } catch {
    c0 = null;
  }

  if (c0 && c0.size >= 54) {
    // Merged double chest: use c0 only to avoid container aliasing
    containers.push(c0);
  } else {
    if (c0) {
      containers.push(c0);
    }
    if (placedPositions.length > 1) {
      try {
        const c1 =
          dimension.getBlock(placedPositions[1])?.getComponent("minecraft:inventory")?.container ?? null;
        if (c1) {
          containers.push(c1);
        }
      } catch {
        // Ignore unavailable second container
      }
    }
  }

  if (containers.length === 0) {
    revertPlacedChests();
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
    if (!entry.entity.isValid) {
      continue;
    }

    // Advance past exhausted containers and any already-occupied slots
    while (containerIdx < containers.length) {
      const container = containers[containerIdx];
      if (slotIdx >= container.size) {
        containerIdx += 1;
        slotIdx = 0;
        continue;
      }
      let existing;
      try {
        existing = container.getItem(slotIdx);
      } catch {
        containerIdx += 1;
        slotIdx = 0;
        continue;
      }
      if (existing !== undefined) {
        slotIdx += 1;
        continue;
      }
      break;
    }

    if (containerIdx >= containers.length) {
      break;
    }

    const targetContainer = containers[containerIdx];
    const targetSlot = slotIdx;
    let itemSet = false;
    try {
      targetContainer.setItem(targetSlot, entry.itemStack);
      itemSet = true;
      entry.entity.remove();
      slotIdx += 1;
      storedStacks += 1;
    } catch {
      if (itemSet) {
        try {
          targetContainer.setItem(targetSlot, undefined);
        } catch {
          // Best-effort rollback
        }
      }
      // Leave item safely on the ground if transfer or removal fails
    }
  }

  if (storedStacks === 0) {
    revertPlacedChests();
    return;
  }

  const remainingOnGround = captured.length - storedStacks;
  const primary = placedPositions[0];
  const chestLoc = {
    x: primary.x,
    y: primary.y,
    z: primary.z,
    dimensionId: deathLoc.dimensionId,
  };

  // Attach a side-mounted (or top standing fallback) waxed Oak sign if a replaceable block is free
  try {
    const isSignSpotFree = (x, y, z) => {
      try {
        const blk = dimension.getBlock({ x, y, z });
        return Boolean(blk && blk.isValid && isReplaceableBlockType(blk.typeId));
      } catch {
        return false;
      }
    };
    const signSpot = findDeathSignPlacement(placedPositions, deathLoc.dimensionId, isSignSpotFree);
    if (signSpot) {
      const signBlock = dimension.getBlock({ x: signSpot.x, y: signSpot.y, z: signSpot.z });
      if (signBlock && signBlock.isValid && isReplaceableBlockType(signBlock.typeId)) {
        const wasWater =
          signBlock.typeId === "minecraft:water" || signBlock.typeId === "minecraft:flowing_water";
        const signPerm =
          signSpot.kind === "standing"
            ? BlockPermutation.resolve("minecraft:standing_sign", {
                ground_sign_direction: signSpot.groundSignDirection,
              })
            : BlockPermutation.resolve("minecraft:wall_sign", {
                facing_direction: signSpot.facingDirection,
              });
        signBlock.setPermutation(signPerm);
        if (wasWater) {
          try {
            signBlock.setWaterlogged(true);
          } catch {
            // Best-effort waterlogging
          }
        }
        const signComp = signBlock.getComponent("minecraft:sign");
        if (signComp) {
          const signText = formatDeathSignText(
            player.name,
            chestLoc,
            storedStacks,
            stateStore.config.deathCoordsEnabled,
          );
          signComp.setText(signText);
          signComp.setWaxed(true);
        }
      }
    }
  } catch {
    // Non-fatal: chest and items remain safely stored even if sign placement fails
  }

  const locPart = stateStore.config.deathCoordsEnabled
    ? ` at ${formatCoords(chestLoc)} \u00a7a`
    : " ";

  if (remainingOnGround > 0) {
    safeSendMessage(
      player,
      `${PREFIX} \u00a7aDeath chest placed${locPart}(\u00a7f${storedStacks} \u00a7astack(s) stored; \u00a7e${remainingOnGround} \u00a7aoverflow stack(s) left on ground).`,
    );
  } else {
    safeSendMessage(
      player,
      `${PREFIX} \u00a7aDeath chest placed${locPart}(\u00a7f${storedStacks} \u00a7astack(s) stored).`,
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

    if (stateStore.config.deathCoordsEnabled) {
      safeSendMessage(
        deadEntity,
        `${PREFIX} \u00a7cYou died at ${formatCoords(deathLoc)}\u00a7c.`,
      );
    }

    if (stateStore.config.deathChestEnabled) {
      let keepInventory = false;
      try {
        keepInventory = world.gameRules.keepInventory === true;
      } catch {
        keepInventory = false;
      }
      if (!keepInventory) {
        system.run(() => {
          spawnDeathChestDeferred(deadEntity, deathLoc, stateStore);
        });
      }
    }
  });
}
