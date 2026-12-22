import { system, world } from "@minecraft/server";

let cachedTick = -1;
/**
 * @type {Map<string, {
 *   dimension: any,
 *   locations: Array<{ x: number, y: number, z: number }>,
 *   entries: Array<{ player: any, id: string, location: { x: number, y: number, z: number } }>,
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
 * Returns a per-tick cached `playersByDim` location snapshot keyed by `system.currentTick`
 * so burst AoE damage and spawn waves call `world.getAllPlayers()` at most once per tick
 * across both the billboard and delta popup controllers.
 *
 * @param {boolean} [forceRefresh=false]
 * @returns {Map<string, {
 *   dimension: any,
 *   locations: Array<{ x: number, y: number, z: number }>,
 *   entries: Array<{ player: any, id: string, location: { x: number, y: number, z: number } }>,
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
   *   entries: Array<{ player: any, id: string, location: { x: number, y: number, z: number } }>,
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
      let group = playersByDim.get(dim.id);
      if (!group) {
        group = { dimension: dim, locations: [], entries: [] };
        playersByDim.set(dim.id, group);
      }
      group.locations.push(loc);
      group.entries.push({ player, id: player.id, location: loc });
    } catch {
      continue;
    }
  }

  cachedTick = currentTick;
  cachedPlayersByDim = playersByDim;
  return playersByDim;
}
