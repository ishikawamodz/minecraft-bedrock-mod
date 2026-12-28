import { system, world } from "@minecraft/server";

let cachedTick = -1;
/**
 * @type {Map<string, {
 *   dimension: any,
 *   locations: Array<{ x: number, y: number, z: number }>,
 *   entries: Array<{
 *     player: any,
 *     id: string,
 *     location: { x: number, y: number, z: number },
 *     headLocation: { x: number, y: number, z: number },
 *   }>,
 * }> | null}
 */
let cachedPlayersByDim = null;

/**
 * Invalidates the per-tick player location snapshot (e.g., after `playerSpawn`
 * or `playerDimensionChange` fires mid-tick).
 */
export function invalidatePlayerSnapshot() {
  cachedTick = -1;
  cachedPlayersByDim = null;
}

/**
 * Returns a per-tick cached `playersByDim` location & headLocation snapshot keyed by
 * `system.currentTick` so burst AoE damage, spawn waves, and LOS raycasts call
 * `world.getAllPlayers()` and `player.getHeadLocation()` at most once per tick across
 * both the billboard and delta popup controllers.
 *
 * @param {boolean} [forceRefresh=false]
 * @returns {Map<string, {
 *   dimension: any,
 *   locations: Array<{ x: number, y: number, z: number }>,
 *   entries: Array<{
 *     player: any,
 *     id: string,
 *     location: { x: number, y: number, z: number },
 *     headLocation: { x: number, y: number, z: number },
 *   }>,
 * }> | null}
 */
export function getPlayersByDimSnapshot(forceRefresh = false) {
  const currentTick = system.currentTick;
  if (!forceRefresh && cachedPlayersByDim !== null && cachedTick === currentTick) {
    return cachedPlayersByDim;
  }

  let players;
  try {
    players = world.getAllPlayers();
  } catch {
    return null;
  }

  /**
   * @type {Map<string, {
   *   dimension: any,
   *   locations: Array<{ x: number, y: number, z: number }>,
   *   entries: Array<{
   *     player: any,
   *     id: string,
   *     location: { x: number, y: number, z: number },
   *     headLocation: { x: number, y: number, z: number },
   *   }>,
   * }>}
   */
  const playersByDim = new Map();

  for (const player of players) {
    if (!player || !player.isValid) {
      continue;
    }
    try {
      const dim = player.dimension;
      const loc = player.location;
      if (!Number.isFinite(loc.x) || !Number.isFinite(loc.y) || !Number.isFinite(loc.z)) {
        continue;
      }
      let headLocation;
      try {
        const head = player.getHeadLocation();
        if (head && Number.isFinite(head.x) && Number.isFinite(head.y) && Number.isFinite(head.z)) {
          headLocation = head;
        }
      } catch {
        headLocation = undefined;
      }
      if (!headLocation) {
        headLocation = { x: loc.x, y: loc.y + 1.62, z: loc.z };
      }

      let group = playersByDim.get(dim.id);
      if (!group) {
        group = { dimension: dim, locations: [], entries: [] };
        playersByDim.set(dim.id, group);
      }
      group.locations.push(loc);
      group.entries.push({ player, id: player.id, location: loc, headLocation });
    } catch {
      continue;
    }
  }

  cachedTick = currentTick;
  cachedPlayersByDim = playersByDim;
  return playersByDim;
}
