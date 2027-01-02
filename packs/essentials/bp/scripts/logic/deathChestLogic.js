/**
 * Pure death chest placement, dimension height clamping, replaceable-block whitelist,
 * and single/double/overflow capacity calculation.
 *
 * Public chests only (no owner lock). Never overwrites solid or container blocks.
 * Pure ESM module (zero @minecraft/server imports).
 */

import { sanitizeDisplayText } from "./config.js";
import { NETHER_ID, OVERWORLD_ID, THE_END_ID } from "./homeLogic.js";

export const SINGLE_CHEST_SLOTS = 27;
export const DOUBLE_CHEST_SLOTS = 54;

export const DIMENSION_HEIGHT_BOUNDS = Object.freeze({
  [OVERWORLD_ID]: Object.freeze({ minY: -64, maxY: 319 }),
  [NETHER_ID]: Object.freeze({ minY: 0, maxY: 127 }),
  [THE_END_ID]: Object.freeze({ minY: 0, maxY: 255 }),
});

/**
 * Strict whitelist of non-solid, non-valuable replaceable blocks where a death chest
 * may safely be placed without destroying player structures, containers, or bedrock.
 */
export const REPLACEABLE_BLOCK_IDS = new Set([
  "minecraft:air",
  "minecraft:cave_air",
  "minecraft:void_air",
  "minecraft:water",
  "minecraft:flowing_water",
  "minecraft:snow_layer",
  "minecraft:short_grass",
  "minecraft:tall_grass",
  "minecraft:fern",
  "minecraft:large_fern",
  "minecraft:deadbush",
  "minecraft:seagrass",
  "minecraft:vine",
  "minecraft:glow_lichen",
  "minecraft:structure_void",
  "minecraft:light_block",
]);

for (let level = 0; level <= 15; level++) {
  REPLACEABLE_BLOCK_IDS.add(`minecraft:light_block_${level}`);
}

const HORIZONTAL_NEIGHBORS = Object.freeze([
  Object.freeze([1, 0]),
  Object.freeze([-1, 0]),
  Object.freeze([0, 1]),
  Object.freeze([0, -1]),
]);

/**
 * Computes chest layout requirements for a given number of dropped item stacks.
 *
 * @param {number} stackCount
 * @returns {{
 *   kind: "none" | "single" | "double",
 *   chests: 0 | 1 | 2,
 *   capacity: number,
 *   overflow: number
 * }}
 */
export function chooseChestLayout(stackCount) {
  const count = Number.isFinite(stackCount) ? Math.max(0, Math.trunc(stackCount)) : 0;
  if (count <= 0) {
    return { kind: "none", chests: 0, capacity: 0, overflow: 0 };
  }
  if (count <= SINGLE_CHEST_SLOTS) {
    return { kind: "single", chests: 1, capacity: SINGLE_CHEST_SLOTS, overflow: 0 };
  }
  return {
    kind: "double",
    chests: 2,
    capacity: DOUBLE_CHEST_SLOTS,
    overflow: Math.max(0, count - DOUBLE_CHEST_SLOTS),
  };
}

/**
 * Returns the vertical height bounds for a Bedrock dimension.
 *
 * @param {string} dimensionId
 * @returns {{ minY: number, maxY: number }}
 */
export function getDimensionBounds(dimensionId) {
  return typeof dimensionId === "string" &&
    Object.prototype.hasOwnProperty.call(DIMENSION_HEIGHT_BOUNDS, dimensionId)
    ? DIMENSION_HEIGHT_BOUNDS[dimensionId]
    : DIMENSION_HEIGHT_BOUNDS[OVERWORLD_ID];
}

/**
 * Clamps a death Y coordinate inside dimension height bounds.
 * Void deaths (`y < minY`) clamp to `minY + 1` so chests never attempt to overwrite
 * bedrock floor layers or out-of-bounds coordinates.
 *
 * @param {number} rawY
 * @param {string} dimensionId
 * @returns {number}
 */
export function clampDeathY(rawY, dimensionId) {
  const { minY, maxY } = getDimensionBounds(dimensionId);
  if (!Number.isFinite(rawY)) {
    return minY + 1;
  }
  const floored = Math.floor(rawY);
  if (floored < minY) {
    return minY + 1;
  }
  if (floored > maxY) {
    return maxY;
  }
  return floored;
}

/**
 * Checks whether a block type ID is safe to replace with a death chest.
 *
 * @param {unknown} typeId
 * @returns {boolean}
 */
export function isReplaceableBlockType(typeId) {
  return typeof typeId === "string" && REPLACEABLE_BLOCK_IDS.has(typeId);
}

/**
 * Builds the compact 3x3x3 candidate offset list ordered center-first, then by
 * squared Euclidean distance (with y >= 0 preferred before y < 0 on ties).
 *
 * @returns {Array<[number, number, number]>}
 */
export function buildCandidateOffsets() {
  const offsets = [];
  for (let dx = -1; dx <= 1; dx++) {
    for (let dy = -1; dy <= 1; dy++) {
      for (let dz = -1; dz <= 1; dz++) {
        offsets.push([dx, dy, dz]);
      }
    }
  }
  offsets.sort((a, b) => {
    const distA = a[0] * a[0] + a[1] * a[1] + a[2] * a[2];
    const distB = b[0] * b[0] + b[1] * b[1] + b[2] * b[2];
    if (distA !== distB) return distA - distB;
    // Prefer same-level or above before below
    const yRankA = a[1] === 0 ? 0 : a[1] > 0 ? 1 : 2;
    const yRankB = b[1] === 0 ? 0 : b[1] > 0 ? 1 : 2;
    if (yRankA !== yRankB) return yRankA - yRankB;
    if (a[0] !== b[0]) return a[0] - b[0];
    return a[2] - b[2];
  });
  return offsets;
}

const CANDIDATE_OFFSETS = Object.freeze(buildCandidateOffsets());

/**
 * Searches the compact 3x3x3 neighborhood around a clamped death origin for
 * 1 or 2 adjacent replaceable block positions.
 *
 * @param {{ x: number, y: number, z: number }} rawOrigin
 * @param {string} dimensionId
 * @param {1 | 2} chestsNeeded
 * @param {(x: number, y: number, z: number) => boolean} isReplaceableAt
 * @returns {{
 *   ok: boolean,
 *   positions: Array<{ x: number, y: number, z: number }>,
 *   downgradedToSingle: boolean
 * }}
 */
export function findChestPlacement(rawOrigin, dimensionId, chestsNeeded, isReplaceableAt) {
  if (!rawOrigin || typeof isReplaceableAt !== "function") {
    return { ok: false, positions: [], downgradedToSingle: false };
  }

  const { minY, maxY } = getDimensionBounds(dimensionId);
  const baseX = Math.floor(rawOrigin.x);
  const baseY = clampDeathY(rawOrigin.y, dimensionId);
  const baseZ = Math.floor(rawOrigin.z);

  let fallbackSingle = null;

  for (const [dx, dy, dz] of CANDIDATE_OFFSETS) {
    const x = baseX + dx;
    const y = baseY + dy;
    const z = baseZ + dz;
    if (y < minY || y > maxY) {
      continue;
    }
    if (!isReplaceableAt(x, y, z)) {
      continue;
    }

    if (chestsNeeded === 1) {
      return { ok: true, positions: [{ x, y, z }], downgradedToSingle: false };
    }

    if (!fallbackSingle) {
      fallbackSingle = { x, y, z };
    }

    for (const [nx, nz] of HORIZONTAL_NEIGHBORS) {
      const x2 = x + nx;
      const z2 = z + nz;
      if (isReplaceableAt(x2, y, z2)) {
        return {
          ok: true,
          positions: [
            { x, y, z },
            { x: x2, y, z: z2 },
          ],
          downgradedToSingle: false,
        };
      }
    }
  }

  if (fallbackSingle) {
    return { ok: true, positions: [fallbackSingle], downgradedToSingle: true };
  }

  return { ok: false, positions: [], downgradedToSingle: false };
}

/**
 * Bedrock `minecraft:wall_sign` cardinal offsets and matching `facing_direction` states:
 *   2 = North (-Z), 3 = South (+Z), 4 = West (-X), 5 = East (+X).
 */
export const WALL_SIGN_SIDES = Object.freeze([
  Object.freeze({ dx: 0, dz: 1, facingDirection: 3 }),
  Object.freeze({ dx: 0, dz: -1, facingDirection: 2 }),
  Object.freeze({ dx: 1, dz: 0, facingDirection: 5 }),
  Object.freeze({ dx: -1, dz: 0, facingDirection: 4 }),
]);

/**
 * Finds the first safe replaceable horizontal side adjacent to a placed death chest
 * for mounting a `minecraft:wall_sign` (`kind: "wall"`), falling back to a top-mounted
 * `minecraft:standing_sign` (`kind: "standing"`, `y + 1` above `chestPositions[0]`) if
 * all horizontal faces are blocked.
 *
 * @param {Array<{ x: number, y: number, z: number }>} chestPositions
 * @param {string} dimensionId
 * @param {(x: number, y: number, z: number) => boolean} isReplaceableAt
 * @returns {
 *   | { kind: "wall", x: number, y: number, z: number, facingDirection: number }
 *   | { kind: "standing", x: number, y: number, z: number, groundSignDirection: number }
 *   | null
 * }
 */
export function findDeathSignPlacement(chestPositions, dimensionId, isReplaceableAt) {
  if (!Array.isArray(chestPositions) || chestPositions.length === 0 || typeof isReplaceableAt !== "function") {
    return null;
  }

  const { minY, maxY } = getDimensionBounds(dimensionId);
  const occupied = new Set(chestPositions.map((p) => `${p.x},${p.y},${p.z}`));

  for (const chest of chestPositions) {
    if (!chest || chest.y < minY || chest.y > maxY) {
      continue;
    }
    for (const side of WALL_SIGN_SIDES) {
      const sx = chest.x + side.dx;
      const sy = chest.y;
      const sz = chest.z + side.dz;
      if (occupied.has(`${sx},${sy},${sz}`)) {
        continue;
      }
      if (isReplaceableAt(sx, sy, sz)) {
        return { kind: "wall", x: sx, y: sy, z: sz, facingDirection: side.facingDirection };
      }
    }
  }

  // Fallback: standing sign on top of primary chest (`y + 1`) if within maxY and unoccupied
  const primary = chestPositions[0];
  if (primary && primary.y + 1 >= minY && primary.y + 1 <= maxY) {
    const sy = primary.y + 1;
    if (!occupied.has(`${primary.x},${sy},${primary.z}`) && isReplaceableAt(primary.x, sy, primary.z)) {
      return { kind: "standing", x: primary.x, y: sy, z: primary.z, groundSignDirection: 0 };
    }
  }

  return null;
}

/**
 * Formats a concise 4-line label for a waxed death chest Oak wall sign.
 * Respects `includeCoords` so coordinates are omitted when `deathCoordsEnabled` is false.
 *
 * @param {string} playerName
 * @param {{ x: number, y: number, z: number, dimensionId: string }} chestLoc
 * @param {number} stackCount
 * @param {boolean} [includeCoords=true]
 * @returns {string}
 */
export function formatDeathSignText(playerName, chestLoc, stackCount, includeCoords = true) {
  const safeName = sanitizeDisplayText(String(playerName ?? "Player"), 15) || "Player";
  const count = Number.isFinite(stackCount) ? Math.max(0, Math.trunc(stackCount)) : 0;
  const dimShort =
    chestLoc?.dimensionId === NETHER_ID
      ? "Nether"
      : chestLoc?.dimensionId === THE_END_ID
        ? "The End"
        : "Overworld";
  const line3 = includeCoords
    ? `${Math.floor(chestLoc.x)} ${Math.floor(chestLoc.y)} ${Math.floor(chestLoc.z)}`
    : dimShort;
  const line4 = `${count} ${count === 1 ? "stack" : "stacks"}`;
  return `R.I.P.\n${safeName}\n${line3}\n${line4}`;
}

