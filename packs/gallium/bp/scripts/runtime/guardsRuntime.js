/**
 * Runtime event handlers and periodic sweeps for Gallium (`ishiga:`):
 *
 * - Event-driven runaway piston circuit breaker (`world.afterEvents.pistonActivate`)
 * - Event-driven explosion cascade throttle (`world.beforeEvents.explosion`)
 * - 100-tick staggered O(1)-idle sweep for stuck projectiles, 1x1 vehicle stack-bombs,
 *   and falling-block spikes (driven by Gallium's unified single scheduler)
 */

import { system, world } from "@minecraft/server";
import {
  ANCHOR_DEDUP_DISTANCE,
  ARMOR_STAND_TYPE,
  FALLING_BLOCK_TYPE,
  PISTON_BLOCK_TYPES,
  PREFIX,
  PROJECTILE_TYPES,
  SWEEP_SCAN_RADIUS,
  VEHICLE_ALL_TYPES,
  formatDimensionName,
} from "../core/config.js";
import {
  evaluateExplosionCascade,
  evaluatePistonActivation,
  runSweepWithIdleGate,
  selectExcessArmorStands,
  selectExcessFallingBlocks,
  selectExcessProjectiles,
  selectExcessVehicles,
} from "../core/guards.js";

export const SWEEP_PHASES = Object.freeze(["projectiles", "vehicles", "falling_blocks"]);

function entityHasPassengers(entity) {
  try {
    const rideable = entity.getComponent("minecraft:rideable");
    if (!rideable) {
      return false;
    }
    const riders = rideable.getRiders();
    return Array.isArray(riders) && riders.length > 0;
  } catch {
    return true;
  }
}

function safeRemoveEntity(entity) {
  try {
    if (!entity || !entity.isValid) {
      return false;
    }
    entity.remove();
    return true;
  } catch {
    return false;
  }
}

function queryUniqueEntitiesNearAnchors(dimension, anchors, typeIds) {
  /** @type {Map<string, import("@minecraft/server").Entity>} */
  const seen = new Map();

  for (const anchor of anchors) {
    const loc = { x: anchor.x, y: anchor.y, z: anchor.z };
    for (const typeId of typeIds) {
      let found;
      try {
        found = dimension.getEntities({
          type: typeId,
          location: loc,
          maxDistance: SWEEP_SCAN_RADIUS,
        });
      } catch {
        continue;
      }
      for (const entity of found) {
        try {
          if (!entity.isValid) {
            continue;
          }
          if (!seen.has(entity.id)) {
            seen.set(entity.id, entity);
          }
        } catch {
          // Ignore transient entity errors
        }
      }
    }
  }

  return [...seen.values()];
}

/**
 * Executes one periodic sweep tick for `phase` (`"all"`, `"projectiles"`, `"vehicles"`,
 * or `"falling_blocks"`). Accepts the shared `players` array from the unified scheduler.
 *
 * @param {import("./stateStore.js").GalliumStore} store
 * @param {"all" | "projectiles" | "vehicles" | "falling_blocks"} [phase="all"]
 * @param {readonly import("@minecraft/server").Player[]} [onlinePlayers]
 */
export function runPeriodicSweep(store, phase = "all", onlinePlayers) {
  let players = onlinePlayers;
  if (!players) {
    try {
      players = world.getPlayers();
    } catch {
      return;
    }
  }
  if (players.length === 0) {
    return;
  }

  const checkProjectiles =
    (phase === "all" || phase === "projectiles") && store.isGuardEnabled("projectiles");
  const checkVehicles =
    (phase === "all" || phase === "vehicles") && store.isGuardEnabled("vehicles");
  const checkFalling =
    (phase === "all" || phase === "falling_blocks") && store.isGuardEnabled("falling_blocks");
  if (!checkProjectiles && !checkVehicles && !checkFalling) {
    return;
  }

  /** @type {Array<{ dimId: string, x: number, y: number, z: number }>} */
  const playerCoords = [];
  /** @type {Map<string, import("@minecraft/server").Dimension>} */
  const dimsById = new Map();

  for (const player of players) {
    try {
      if (!player.isValid) {
        continue;
      }
      const dim = player.dimension;
      const loc = player.location;
      dimsById.set(dim.id, dim);
      playerCoords.push({ dimId: dim.id, x: loc.x, y: loc.y, z: loc.z });
    } catch {
      // Ignore invalid player
    }
  }

  if (playerCoords.length === 0) {
    return;
  }

  runSweepWithIdleGate({
    players: playerCoords,
    guards: {
      projectiles: checkProjectiles,
      vehicles: checkVehicles,
      falling_blocks: checkFalling,
    },
    minSpacing: ANCHOR_DEDUP_DISTANCE,
    onAnchorDimension: (dimId, dimAnchors) => {
      const dimension = dimsById.get(dimId);
      if (!dimension) {
        return;
      }
      const dimName = formatDimensionName(dimId);

      if (checkProjectiles) {
        const candidates = queryUniqueEntitiesNearAnchors(dimension, dimAnchors, PROJECTILE_TYPES);
        const { toRemove, alerts } = selectExcessProjectiles(candidates, { dimId });
        let removedCount = 0;
        for (const entity of toRemove) {
          if (safeRemoveEntity(entity)) {
            removedCount += 1;
          }
        }
        if (removedCount > 0) {
          store.recordIntervention("projectiles", removedCount);
        }
        for (const alert of alerts) {
          store.notifyOps(
            "projectiles",
            alert.chunkKey,
            `${PREFIX} \u00a7eTrimmed \u00a7f${alert.removed} \u00a7estuck projectiles (${alert.total} in 8x8x8 bucket) at \u00a7f${dimName} (${alert.x}, ${alert.y}, ${alert.z})\u00a7e.`,
          );
        }
      }

      if (checkVehicles) {
        const candidates = queryUniqueEntitiesNearAnchors(dimension, dimAnchors, VEHICLE_ALL_TYPES);
        const { toRemove, alerts } = selectExcessVehicles(candidates, {
          dimId,
          hasPassengers: entityHasPassengers,
        });
        let removedCount = 0;
        for (const entity of toRemove) {
          if (safeRemoveEntity(entity)) {
            removedCount += 1;
          }
        }
        if (removedCount > 0) {
          store.recordIntervention("vehicles", removedCount);
        }
        for (const alert of alerts) {
          if (alert.alertOnly) {
            store.notifyOps(
              "vehicles",
              alert.blockKey,
              `${PREFIX} \u00a76Vehicle stack alert: \u00a7f${alert.total} \u00a76protected vehicles (containers/named/occupied) at \u00a7f${dimName} (${alert.x}, ${alert.y}, ${alert.z})\u00a76 - none removed.`,
            );
          } else {
            store.notifyOps(
              "vehicles",
              alert.blockKey,
              `${PREFIX} \u00a7eTrimmed \u00a7f${alert.removed} \u00a7eplain empty vehicles (${alert.total} stacked in 1x1) at \u00a7f${dimName} (${alert.x}, ${alert.y}, ${alert.z})\u00a7e.`,
            );
          }
        }

        const standCandidates = queryUniqueEntitiesNearAnchors(dimension, dimAnchors, [ARMOR_STAND_TYPE]);
        const standRes = selectExcessArmorStands(standCandidates, { dimId });
        let standsRemoved = 0;
        for (const entity of standRes.toRemove) {
          if (safeRemoveEntity(entity)) {
            standsRemoved += 1;
          }
        }
        if (standsRemoved > 0) {
          store.recordIntervention("vehicles", standsRemoved);
        }
        for (const alert of standRes.alerts) {
          if (alert.alertOnly) {
            store.notifyOps(
              "vehicles",
              `stand:${alert.blockKey}`,
              `${PREFIX} \u00a76Armor stand stack alert: \u00a7f${alert.total} \u00a76protected stands (equipped/named/tagged) at \u00a7f${dimName} (${alert.x}, ${alert.y}, ${alert.z})\u00a76 - none removed.`,
            );
          } else {
            store.notifyOps(
              "vehicles",
              `stand:${alert.blockKey}`,
              `${PREFIX} \u00a7eTrimmed \u00a7f${alert.removed} \u00a7enaked armor stands (${alert.total} stacked in 1x1) at \u00a7f${dimName} (${alert.x}, ${alert.y}, ${alert.z})\u00a7e.`,
            );
          }
        }
      }

      if (checkFalling) {
        const candidates = queryUniqueEntitiesNearAnchors(dimension, dimAnchors, [FALLING_BLOCK_TYPE]);
        const { toRemove, alerts } = selectExcessFallingBlocks(candidates, { dimId });
        let removedCount = 0;
        for (const entity of toRemove) {
          if (safeRemoveEntity(entity)) {
            removedCount += 1;
          }
        }
        if (removedCount > 0) {
          store.recordIntervention("falling_blocks", removedCount);
        }
        for (const alert of alerts) {
          store.notifyOps(
            "falling_blocks",
            alert.chunkKey,
            `${PREFIX} \u00a7eTrimmed \u00a7f${alert.removed} \u00a7efalling blocks (${alert.total} active in chunk) at \u00a7f${dimName} chunk(${alert.cx}, ${alert.cz})\u00a7e.`,
          );
        }
      }
    },
  });
}

/**
 * Registers event-driven guards (`pistonActivate`, `explosion`).
 * Periodic TPS sampling and staggered sweeps are driven by Gallium's unified scheduler.
 *
 * @param {import("./stateStore.js").GalliumStore} store
 */
export function subscribeGuardEvents(store) {
  store.tpsTracker.resetBaseline();

  // 1. Event-driven runaway piston circuit breaker (zero polling cost)
  world.afterEvents.pistonActivate.subscribe((event) => {
    if (!store.isGuardEnabled("piston")) {
      return;
    }
    let block;
    let dim;
    let loc;
    let blockTypeId;
    try {
      block = event.block;
      dim = event.dimension;
      loc = block.location;
      blockTypeId = block.typeId;
    } catch {
      return;
    }

    const res = evaluatePistonActivation({
      tracker: store.pistonWindow,
      dimId: dim.id,
      location: loc,
      blockTypeId,
      nowTick: system.currentTick,
    });

    if (!res.tripped || !res.shouldBreak) {
      return;
    }

    const bx = Math.floor(loc.x);
    const by = Math.floor(loc.y);
    const bz = Math.floor(loc.z);
    const dimName = formatDimensionName(dim.id);

    system.run(() => {
      try {
        const liveBlock = dim.getBlock({ x: bx, y: by, z: bz });
        if (!liveBlock || !PISTON_BLOCK_TYPES.has(liveBlock.typeId)) {
          return;
        }
        dim.runCommand(`setblock ${bx} ${by} ${bz} air destroy`);
        store.recordIntervention("piston", 1);
        store.notifyOps(
          "piston",
          res.chunkKey,
          `${PREFIX} \u00a7cRunaway piston circuit breaker tripped \u00a77(${res.count} activations/2s)\u00a7c: popped piston losslessly at \u00a7f${dimName} (${bx}, ${by}, ${bz})\u00a7c.`,
        );
      } catch {
        // Ignore if chunk unloaded before deferred break
      }
    });
  });

  // 2. Event-driven explosion cascade throttle (coexists cleanly with no-grief-creeper)
  world.beforeEvents.explosion.subscribe((event) => {
    if (!store.isGuardEnabled("explosion")) {
      return;
    }

    let loc = null;
    try {
      if (event.source && event.source.location) {
        loc = event.source.location;
      }
    } catch {
      loc = null;
    }

    if (!loc) {
      try {
        const impacted = event.getImpactedBlocks();
        if (Array.isArray(impacted) && impacted.length > 0 && impacted[0]?.location) {
          loc = impacted[0].location;
        }
      } catch {
        loc = null;
      }
    }

    let dimId = "minecraft:overworld";
    try {
      if (event.dimension?.id) {
        dimId = event.dimension.id;
      }
    } catch {
      dimId = "minecraft:overworld";
    }

    const res = evaluateExplosionCascade({
      tracker: store.explosionWindow,
      dimId,
      location: loc,
      nowTick: system.currentTick,
    });

    if (!res.cancel) {
      return;
    }

    event.cancel = true;
    store.recordIntervention("explosion", 1);

    const locText =
      loc && Number.isFinite(loc.x) && Number.isFinite(loc.y) && Number.isFinite(loc.z)
        ? `(${Math.floor(loc.x)}, ${Math.floor(loc.y)}, ${Math.floor(loc.z)})`
        : "unknown coords";
    const dimName = formatDimensionName(dimId);
    const chunkKey = res.chunkKey;
    const count = res.count;

    system.run(() => {
      store.notifyOps(
        "explosion",
        chunkKey,
        `${PREFIX} \u00a7cExplosion cascade throttled \u00a77(${count} explosions/1s)\u00a7c at \u00a7f${dimName} ${locText}\u00a7c.`,
      );
    });
  });
}
