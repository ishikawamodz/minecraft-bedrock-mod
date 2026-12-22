import { MolangVariableMap, system, world } from "@minecraft/server";
import {
  DELTA_PARTICLE_ID,
  MAX_POPUPS_PER_TICK,
  POPUP_MAX_DISTANCE,
  buildDeltaPopupChars,
  computeHealthDelta,
  computePopupMotion,
  computePopupOrigin,
  shouldEmitDeltaPopup,
} from "../core/deltaPopupLogic.js";
import { isEligibleMobType } from "../core/entityFilter.js";
import {
  isEntityInanimate,
  isEntityInvisible,
  isPlayerSpectator,
  readEntityHealth,
} from "./healthReader.js";
import { getPlayersByDimSnapshot } from "./playerSnapshot.js";

const POPUP_MAX_DIST_SQ = POPUP_MAX_DISTANCE * POPUP_MAX_DISTANCE;

/**
 * Fast zero-allocation early-exit proximity check for mob popups using the shared
 * per-tick `playersByDim` location snapshot.
 * Returns true as soon as any valid player in the same dimension is within `POPUP_MAX_DIST_SQ`.
 *
 * @param {{ x: number, y: number, z: number }} entityLoc
 * @param {string} dimId
 * @returns {boolean}
 */
function hasAnyPlayerWithinPopupRange(entityLoc, dimId) {
  const playersByDim = getPlayersByDimSnapshot();
  if (!playersByDim) {
    return false;
  }
  const group = playersByDim.get(dimId);
  if (!group) {
    return false;
  }
  const locations = group.locations;
  for (let i = 0; i < locations.length; i++) {
    const pLoc = locations[i];
    const dx = entityLoc.x - pLoc.x;
    const dy = entityLoc.y - pLoc.y;
    const dz = entityLoc.z - pLoc.z;
    if (dx * dx + dy * dy + dz * dz <= POPUP_MAX_DIST_SQ) {
      return true;
    }
  }
  return false;
}

/**
 * Finds the nearest eligible other player squared distance and collects all other valid viewers
 * within `POPUP_MAX_DISTANCE` (32 blocks) in the same dimension from the per-tick snapshot.
 *
 * @param {{ x: number, y: number, z: number }} entityLoc
 * @param {string} dimId
 * @param {string} excludePlayerId
 * @returns {{ nearestPlayerDistSq: number, viewers: any[] }}
 */
function findOtherNearbyPopupViewers(entityLoc, dimId, excludePlayerId) {
  const playersByDim = getPlayersByDimSnapshot();
  if (!playersByDim) {
    return { nearestPlayerDistSq: Number.POSITIVE_INFINITY, viewers: [] };
  }
  const group = playersByDim.get(dimId);
  if (!group) {
    return { nearestPlayerDistSq: Number.POSITIVE_INFINITY, viewers: [] };
  }

  let best = Number.POSITIVE_INFINITY;
  const viewers = [];
  const entries = group.entries;
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    if (entry.id === excludePlayerId || !entry.player.isValid) {
      continue;
    }
    const pLoc = entry.location;
    const dx = entityLoc.x - pLoc.x;
    const dy = entityLoc.y - pLoc.y;
    const dz = entityLoc.z - pLoc.z;
    const dSq = dx * dx + dy * dy + dz * dz;
    if (dSq < best) {
      best = dSq;
    }
    if (dSq <= POPUP_MAX_DIST_SQ) {
      viewers.push(entry.player);
    }
  }
  return { nearestPlayerDistSq: best, viewers };
}

/**
 * Creates the zero-entity `-health` / `+health` floating particle popup controller.
 * Fast-rejects ineligible/inanimate/crouching/invisible/spectator entities before reading
 * health or scanning players, clamps popups to effective `[0, maxHealth]` HP gained/lost,
 * uses a shared per-tick `playersByDim` location snapshot with zero-allocation early-exit
 * proximity checks for mobs, hides a player's own popups from their 1st-person camera via
 * per-viewer `player.spawnParticle`, allocates a fresh per-slot `MolangVariableMap`, and
 * enforces `MAX_POPUPS_PER_TICK = 12`.
 */
export function createDeltaPopupController() {
  let started = false;
  let lastPopupTick = -1;
  let popupsThisTick = 0;

  function start() {
    if (started) {
      return;
    }
    started = true;

    world.afterEvents.entityHealthChanged.subscribe((event) => {
      if (
        !Number.isFinite(event.oldValue) ||
        !Number.isFinite(event.newValue) ||
        event.oldValue === event.newValue
      ) {
        return;
      }

      const entity = event.entity;
      if (!entity || !entity.isValid) {
        return;
      }

      const typeId = entity.typeId;
      const isPlayer = typeId === "minecraft:player";

      // Fast-reject before touching minecraft:health or world.getAllPlayers()
      if (!isPlayer && (!isEligibleMobType(typeId) || isEntityInanimate(entity))) {
        return;
      }

      let isSneaking = false;
      let isSpectator = false;
      if (isPlayer) {
        try {
          isSneaking = Boolean(entity.isSneaking);
        } catch {
          return;
        }
        if (isSneaking) {
          return;
        }
        isSpectator = isPlayerSpectator(entity);
        if (isSpectator) {
          return;
        }
      }

      const isInvisible = isEntityInvisible(entity);
      if (isInvisible) {
        return;
      }

      const maxHealth = readEntityHealth(entity)?.max;
      const delta = computeHealthDelta(event.oldValue, event.newValue, maxHealth);
      if (!delta) {
        return;
      }

      let location;
      let dimension;
      let dimId;
      try {
        location = entity.location;
        dimension = entity.dimension;
        dimId = dimension.id;
      } catch {
        return;
      }

      if (
        !location ||
        !Number.isFinite(location.x) ||
        !Number.isFinite(location.y) ||
        !Number.isFinite(location.z)
      ) {
        return;
      }

      let viewers = null;
      let nearestPlayerDistSq;
      if (isPlayer) {
        // Exclude the player themselves so 1st-person combat stays uncluttered
        const result = findOtherNearbyPopupViewers(location, dimId, entity.id);
        nearestPlayerDistSq = result.nearestPlayerDistSq;
        viewers = result.viewers;
      } else {
        if (!hasAnyPlayerWithinPopupRange(location, dimId)) {
          return;
        }
        nearestPlayerDistSq = 0;
      }

      if (
        !shouldEmitDeltaPopup({
          typeId,
          isSneaking,
          isInvisible,
          isInanimate: false,
          isSpectator,
          nearestPlayerDistSq,
        })
      ) {
        return;
      }

      if (isPlayer && (!viewers || viewers.length === 0)) {
        return;
      }

      const currentTick = system.currentTick;
      if (currentTick !== lastPopupTick) {
        lastPopupTick = currentTick;
        popupsThisTick = 0;
      }
      if (popupsThisTick >= MAX_POPUPS_PER_TICK) {
        return;
      }

      const slots = buildDeltaPopupChars(delta.kind, delta.amount);
      if (slots.length === 0) {
        return;
      }

      let headLocation;
      try {
        headLocation = entity.getHeadLocation();
      } catch {
        headLocation = undefined;
      }

      let maxY = Number.POSITIVE_INFINITY;
      try {
        const dimMax = dimension?.heightRange?.max;
        if (Number.isFinite(dimMax)) {
          maxY = dimMax;
        }
      } catch {
        maxY = Number.POSITIVE_INFINITY;
      }

      popupsThisTick += 1;

      const motion = computePopupMotion(delta.kind, Math.random(), isPlayer);
      const origin = computePopupOrigin({
        typeId,
        location,
        headLocation,
        ox: motion.ox,
        oz: motion.oz,
        isPlayer,
        maxY,
      });

      for (const slot of slots) {
        // Allocate a fresh MolangVariableMap per character slot (official Microsoft Learn pattern)
        const vars = new MolangVariableMap();
        vars.setFloat("variable.ishihb_vx", motion.vx);
        vars.setFloat("variable.ishihb_vy", motion.vy);
        vars.setFloat("variable.ishihb_vz", motion.vz);
        vars.setFloat("variable.ishihb_ay", motion.ay);
        vars.setFloat("variable.ishihb_u", slot.u);
        vars.setFloat("variable.ishihb_v", slot.v);

        if (isPlayer) {
          for (const viewer of viewers) {
            try {
              if (viewer.isValid) {
                viewer.spawnParticle(DELTA_PARTICLE_ID, origin, vars);
              }
            } catch {
              // Ignore if viewer disconnected or unloaded mid-tick
            }
          }
        } else {
          try {
            dimension.spawnParticle(DELTA_PARTICLE_ID, origin, vars);
          } catch {
            // Ignore if chunk unloaded or particle spawn fails mid-tick
          }
        }
      }
    });
  }

  return {
    start,
  };
}
