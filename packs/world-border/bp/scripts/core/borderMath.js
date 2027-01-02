/**
 * Pure spatial math, Chebyshev square world-border evaluation, position clamping,
 * block-face offsetting, game-mode exemption rules, dynamic-property serialization,
 * bounded Nether vertical rescue scanning, and corner-deduplicated border wall grids.
 *
 * Zero `@minecraft/server` imports so every function is directly unit-testable in Node.js.
 */

export const OVERWORLD_ID = "minecraft:overworld";
export const NETHER_ID = "minecraft:nether";
export const THE_END_ID = "minecraft:the_end";

export const SUPPORTED_DIMENSIONS = Object.freeze([
  OVERWORLD_ID,
  NETHER_ID,
  THE_END_ID,
]);

export const PREFIX_SHORT = "\u00a78[\u00a7cWorld Border\u00a78]";

export const CONFIG_SCHEMA_VERSION = 1;
export const MAX_CENTER_COORD = 30000000;
export const NETHER_PORTAL_SCALE = 8;
export const NETHER_MAX_SAFE_FLOOR_Y = 120;
export const NETHER_RESCUE_MAX_BLOCK_READS = 400;
export const NETHER_RESCUE_PRIORITY_Y_RADIUS = 16;

export const WB_DIMENSION_ENUM = Object.freeze([
  "overworld",
  "nether",
  "the_end",
]);

export const WB_HELP_TOPICS = Object.freeze([
  "status",
  "gui",
  "set",
  "center",
  "toggle",
]);

export const WB_DIMENSION_PRESETS = Object.freeze({
  [OVERWORLD_ID]: Object.freeze([1000, 2000, 5000, 10000, 24000, 50000]),
  [NETHER_ID]: Object.freeze([128, 256, 625, 1250, 3000, 6250]),
  [THE_END_ID]: Object.freeze([1000, 2000, 4000, 10000, 20000]),
});

export const EDGE_CLIP_ITEMS = new Set([
  "minecraft:ender_pearl",
  "minecraft:chorus_fruit",
]);

export const DANGEROUS_FLOOR_BLOCKS = new Set([
  "minecraft:lava",
  "minecraft:flowing_lava",
  "minecraft:fire",
  "minecraft:soul_fire",
  "minecraft:magma",
  "minecraft:cactus",
  "minecraft:campfire",
  "minecraft:soul_campfire",
  "minecraft:sweet_berry_bush",
  "minecraft:wither_rose",
  "minecraft:powder_snow",
]);

export const FALL_GRACE_DAMAGE_CAUSES = new Set([
  "fall",
  "suffocation",
  "inwall",
  "flyintowall",
]);

/**
 * Normalizes a user-supplied dimension name into a canonical Bedrock dimension ID.
 * Accepts `overworld`, `nether`, `end`, `the_end`, and full `minecraft:*` IDs.
 *
 * @param {unknown} raw
 * @returns {string | null}
 */
export function normalizeDimensionArg(raw) {
  if (typeof raw !== "string") {
    return null;
  }
  const normalized = raw.trim().toLowerCase();
  if (normalized === "overworld" || normalized === "ow" || normalized === OVERWORLD_ID) {
    return OVERWORLD_ID;
  }
  if (normalized === "nether" || normalized === "the_nether" || normalized === NETHER_ID) {
    return NETHER_ID;
  }
  if (normalized === "end" || normalized === "the_end" || normalized === THE_END_ID) {
    return THE_END_ID;
  }
  return null;
}

/**
 * Returns a concise human-readable display name for a canonical dimension ID.
 *
 * @param {string} dimensionId
 * @returns {string}
 */
export function formatDimensionName(dimensionId) {
  if (dimensionId === OVERWORLD_ID) {
    return "Overworld";
  }
  if (dimensionId === NETHER_ID) {
    return "Nether";
  }
  if (dimensionId === THE_END_ID) {
    return "The End";
  }
  return String(dimensionId || "Unknown");
}

/**
 * Returns true ONLY for Creative and Spectator game modes.
 * Survival and Adventure players (including Survival Operators) return false so
 * enforcement matches Java Edition world border semantics.
 *
 * @param {unknown} gameMode
 * @returns {boolean}
 */
export function isBorderExemptMode(gameMode) {
  if (typeof gameMode !== "string") {
    return false;
  }
  const normalized = gameMode.trim().toLowerCase();
  return normalized === "creative" || normalized === "spectator";
}

/**
 * Returns true if a damage cause should be suppressed while fall grace is active.
 * Never suppresses `void` or `selfDestruct`.
 *
 * @param {unknown} cause
 * @returns {boolean}
 */
export function shouldCancelFallGraceDamage(cause) {
  if (typeof cause !== "string") {
    return false;
  }
  const normalized = cause.trim().toLowerCase();
  if (normalized === "void" || normalized === "selfdestruct") {
    return false;
  }
  return FALL_GRACE_DAMAGE_CAUSES.has(normalized);
}

/**
 * Offsets a block location by one unit along a Bedrock `Direction` / `blockFace`
 * (`Up`, `Down`, `North`, `South`, `East`, `West`, matched case-insensitively).
 *
 * @param {{ x: number, y: number, z: number }} location
 * @param {unknown} blockFace
 * @returns {{ x: number, y: number, z: number }}
 */
export function offsetLocationByBlockFace(location, blockFace) {
  const x = Number(location?.x) || 0;
  const y = Number(location?.y) || 0;
  const z = Number(location?.z) || 0;
  const face = typeof blockFace === "string" ? blockFace.trim().toLowerCase() : "";

  if (face === "up") {
    return { x, y: y + 1, z };
  }
  if (face === "down") {
    return { x, y: y - 1, z };
  }
  if (face === "north") {
    return { x, y, z: z - 1 };
  }
  if (face === "south") {
    return { x, y, z: z + 1 };
  }
  if (face === "east") {
    return { x: x + 1, y, z };
  }
  if (face === "west") {
    return { x: x - 1, y, z };
  }
  return { x, y, z };
}

/**
 * Computes Chebyshev (L-infinity) horizontal distance `max(|x - cx|, |z - cz|)`.
 *
 * @param {{ x: number, z: number }} location
 * @param {{ x: number, z: number }} center
 * @returns {number}
 */
export function chebyshevDistance(location, center) {
  return Math.max(Math.abs(location.x - center.x), Math.abs(location.z - center.z));
}

/**
 * Evaluates a horizontal position against a dimension's square Chebyshev world border.
 *
 * @param {{
 *   dimensionId: string,
 *   location: { x: number, y?: number, z: number },
 *   config: any
 * }} params
 * @returns {{
 *   enabled: boolean,
 *   inside: boolean,
 *   outside: boolean,
 *   distance: number,
 *   halfWidth: number,
 *   diameter: number,
 *   overshoot: number,
 *   distanceToEdge: number,
 *   center: { x: number, z: number }
 * }}
 */
export function evaluateBorderPosition({ dimensionId, location, config }) {
  const dimCfg =
    typeof dimensionId === "string" && config?.dimensions
      ? config.dimensions[dimensionId] ?? null
      : null;

  const center =
    dimCfg?.center &&
    typeof dimCfg.center.x === "number" &&
    Number.isFinite(dimCfg.center.x) &&
    typeof dimCfg.center.z === "number" &&
    Number.isFinite(dimCfg.center.z)
      ? { x: Math.trunc(dimCfg.center.x), z: Math.trunc(dimCfg.center.z) }
      : { x: 0, z: 0 };

  if (!dimCfg || !dimCfg.enabled) {
    return {
      enabled: false,
      inside: true,
      outside: false,
      distance: 0,
      halfWidth: 0,
      diameter: 0,
      overshoot: 0,
      distanceToEdge: Infinity,
      center,
    };
  }

  const diameter = Math.max(0, Number(dimCfg.diameter) || 0);
  const halfWidth = diameter / 2;
  const distance = chebyshevDistance(location, center);
  const inside = distance <= halfWidth;
  const outside = !inside;
  const overshoot = outside ? distance - halfWidth : 0;
  const distanceToEdge = Math.abs(halfWidth - distance);

  return {
    enabled: true,
    inside,
    outside,
    distance,
    halfWidth,
    diameter,
    overshoot,
    distanceToEdge,
    center,
  };
}

/**
 * Clamps horizontal `x`/`z` coordinates strictly inside `center +/- (halfWidth - clampInset)`.
 * Preserves `y`.
 *
 * @param {{
 *   location: { x: number, y: number, z: number },
 *   center: { x: number, z: number },
 *   halfWidth: number,
 *   clampInset?: number
 * }} params
 * @returns {{ x: number, y: number, z: number }}
 */
export function computeClampedPosition({
  location,
  center,
  halfWidth,
  clampInset = 0.75,
}) {
  const inset = Math.max(0, Number(clampInset) || 0);
  const maxOffset = Math.max(0.5, halfWidth - inset);
  const minX = center.x - maxOffset;
  const maxX = center.x + maxOffset;
  const minZ = center.z - maxOffset;
  const maxZ = center.z + maxOffset;

  const clampedX = Math.min(maxX, Math.max(minX, location.x));
  const clampedZ = Math.min(maxZ, Math.max(minZ, location.z));

  return {
    x: clampedX,
    y: location.y,
    z: clampedZ,
  };
}

/**
 * Serializes per-dimension world border settings into a deterministic JSON string
 * for storage in a world dynamic property.
 *
 * @param {Record<string, { enabled: boolean, diameter: number, center: { x: number, z: number } }>} dimensions
 * @returns {string}
 */
export function serializeBorderOverrides(dimensions) {
  const out = {};
  for (let i = 0; i < SUPPORTED_DIMENSIONS.length; i++) {
    const dimId = SUPPORTED_DIMENSIONS[i];
    const entry = dimensions?.[dimId];
    if (!entry) {
      continue;
    }
    out[dimId] = {
      enabled: Boolean(entry.enabled),
      diameter: Math.round(Number(entry.diameter) || 0),
      center: {
        x: Math.trunc(Number(entry.center?.x) || 0),
        z: Math.trunc(Number(entry.center?.z) || 0),
      },
    };
  }
  return JSON.stringify({
    v: CONFIG_SCHEMA_VERSION,
    dimensions: out,
  });
}

/**
 * Deserializes and strictly validates persisted world border overrides, clamping
 * diameters and centers to safe bounds and falling back gracefully to `baseConfig`
 * defaults on any corruption or missing field.
 *
 * @param {unknown} raw
 * @param {any} baseConfig
 * @returns {Record<string, { enabled: boolean, diameter: number, center: { x: number, z: number } }>}
 */
export function deserializeBorderOverrides(raw, baseConfig) {
  const minDiameter = Number(baseConfig?.limits?.minDiameter) || 64;
  const maxDiameter = Number(baseConfig?.limits?.maxDiameter) || 60000000;

  const result = {};
  for (let i = 0; i < SUPPORTED_DIMENSIONS.length; i++) {
    const dimId = SUPPORTED_DIMENSIONS[i];
    const baseDim = baseConfig?.dimensions?.[dimId] ?? {
      enabled: false,
      diameter: 4000,
      center: { x: 0, z: 0 },
    };
    result[dimId] = {
      enabled: Boolean(baseDim.enabled),
      diameter: Math.min(maxDiameter, Math.max(minDiameter, Math.round(Number(baseDim.diameter) || minDiameter))),
      center: {
        x: Math.trunc(Number(baseDim.center?.x) || 0),
        z: Math.trunc(Number(baseDim.center?.z) || 0),
      },
    };
  }

  if (typeof raw !== "string" || raw.length === 0) {
    return result;
  }

  let parsed = null;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return result;
  }

  if (
    !parsed ||
    typeof parsed !== "object" ||
    parsed.v !== CONFIG_SCHEMA_VERSION ||
    !parsed.dimensions ||
    typeof parsed.dimensions !== "object"
  ) {
    return result;
  }

  for (let i = 0; i < SUPPORTED_DIMENSIONS.length; i++) {
    const dimId = SUPPORTED_DIMENSIONS[i];
    const override = parsed.dimensions[dimId];
    if (!override || typeof override !== "object") {
      continue;
    }

    if (typeof override.enabled === "boolean") {
      result[dimId].enabled = override.enabled;
    }

    if (typeof override.diameter === "number" && Number.isFinite(override.diameter)) {
      const clampedDiameter = Math.min(
        maxDiameter,
        Math.max(minDiameter, Math.round(override.diameter)),
      );
      result[dimId].diameter = clampedDiameter;
    }

    if (
      override.center &&
      typeof override.center === "object" &&
      typeof override.center.x === "number" &&
      Number.isFinite(override.center.x) &&
      typeof override.center.z === "number" &&
      Number.isFinite(override.center.z)
    ) {
      result[dimId].center = {
        x: Math.min(MAX_CENTER_COORD, Math.max(-MAX_CENTER_COORD, Math.trunc(override.center.x))),
        z: Math.min(MAX_CENTER_COORD, Math.max(-MAX_CENTER_COORD, Math.trunc(override.center.z))),
      };
    }
  }

  return result;
}

/**
 * Pure safety check for a 3-block vertical standing column (`floor`, `above1`, `above2`).
 *
 * @param {{
 *   floorTypeId: unknown,
 *   floorIsAir: boolean,
 *   floorIsLiquid: boolean,
 *   floorY: number,
 *   minFloorY: number,
 *   maxFloorY: number,
 *   above1Exists: boolean,
 *   above1IsAir: boolean,
 *   above1IsLiquid: boolean,
 *   above2Exists: boolean,
 *   above2IsAir: boolean,
 *   above2IsLiquid: boolean,
 * }} col
 * @returns {boolean}
 */
export function isSafeStandingColumn(col) {
  if (!col) {
    return false;
  }
  if (col.floorY < col.minFloorY || col.floorY > col.maxFloorY) {
    return false;
  }
  if (col.floorIsAir || col.floorIsLiquid) {
    return false;
  }
  if (typeof col.floorTypeId === "string" && DANGEROUS_FLOOR_BLOCKS.has(col.floorTypeId)) {
    return false;
  }
  if (!col.above1Exists || !col.above1IsAir || col.above1IsLiquid) {
    return false;
  }
  if (!col.above2Exists || !col.above2IsAir || col.above2IsLiquid) {
    return false;
  }
  return true;
}

/**
 * Generates integer `(dx, dz)` spiral offsets from radius 1 up to `maxRadius`.
 *
 * @param {number} maxRadius
 * @returns {Array<{ dx: number, dz: number }>}
 */
export function generateSpiralOffsets(maxRadius) {
  const limit = Math.max(0, Math.floor(maxRadius));
  const offsets = [];
  for (let r = 1; r <= limit; r++) {
    for (let dx = -r; dx <= r; dx++) {
      offsets.push({ dx, dz: -r });
      offsets.push({ dx, dz: r });
    }
    for (let dz = -r + 1; dz <= r - 1; dz++) {
      offsets.push({ dx: -r, dz });
      offsets.push({ dx: r, dz });
    }
  }
  return offsets;
}

/**
 * Generates integer `{ x, z }` coordinates in a local spiral (`radius 0..maxRadius`)
 * around `origin`, strictly bounded inside `center +/- (halfWidth - inset)`.
 *
 * @param {{ x: number, z: number }} origin
 * @param {number} maxRadius
 * @param {{ x: number, z: number }} center
 * @param {number} halfWidth
 * @param {number} [inset=1]
 * @returns {Array<{ x: number, z: number }>}
 */
export function generateBoundedBorderSpiral(origin, maxRadius, center, halfWidth, inset = 1) {
  const ox = Math.floor(origin.x);
  const oz = Math.floor(origin.z);
  const cx = Math.floor(center.x);
  const cz = Math.floor(center.z);
  const limit = Math.max(0.5, halfWidth - Math.max(0, inset));
  const candidates = [];

  if (chebyshevDistance({ x: ox, z: oz }, { x: cx, z: cz }) <= limit) {
    candidates.push({ x: ox, z: oz });
  }

  const offsets = generateSpiralOffsets(maxRadius);
  for (let i = 0; i < offsets.length; i++) {
    const x = ox + offsets[i].dx;
    const z = oz + offsets[i].dz;
    if (chebyshevDistance({ x, z }, { x: cx, z: cz }) <= limit) {
      candidates.push({ x, z });
    }
  }
  return candidates;
}

/**
 * Pure bounded sequential Nether rescue scanner with a 3-slot sliding cache
 * (`floor`, `above1`, `above2`) so each `(x, y, z)` cell is read at most once.
 *
 * Guarantees `blockReads <= maxBlockReads` (default `400`) and strictly clamps
 * `highY <= 120` so Nether bedrock roof (`y >= 127`) is NEVER sampled or chosen.
 *
 * @param {{
 *   origin: { x: number, y: number, z: number },
 *   center: { x: number, z: number },
 *   halfWidth: number,
 *   searchRadius?: number,
 *   minY?: number,
 *   maxY?: number,
 *   priorityYRadius?: number,
 *   maxBlockReads?: number,
 *   isChunkLoaded: (x: number, y: number, z: number) => boolean,
 *   readBlock: (x: number, y: number, z: number) => { typeId?: unknown, isAir?: boolean, isLiquid?: boolean } | null | undefined,
 *   isSafeFloor?: (col: any) => boolean
 * }} params
 * @returns {{ spot: { x: number, y: number, z: number } | null, blockReads: number, exhausted: boolean }}
 */
export function scanNetherSafeLanding({
  origin,
  center,
  halfWidth,
  searchRadius = 8,
  minY = 32,
  maxY = NETHER_MAX_SAFE_FLOOR_Y,
  priorityYRadius = NETHER_RESCUE_PRIORITY_Y_RADIUS,
  maxBlockReads = NETHER_RESCUE_MAX_BLOCK_READS,
  isChunkLoaded,
  readBlock,
  isSafeFloor = isSafeStandingColumn,
}) {
  const bx = Math.floor(origin.x);
  const by = Math.floor(origin.y);
  const bz = Math.floor(origin.z);
  const lowY = Math.max(1, Math.floor(minY));
  const highY = Math.min(NETHER_MAX_SAFE_FLOOR_Y, Math.floor(maxY));
  const readCap = Math.max(0, Math.floor(maxBlockReads));

  if (lowY > highY || readCap === 0) {
    return { spot: null, blockReads: 0, exhausted: readCap === 0 };
  }

  const columns = generateBoundedBorderSpiral(
    { x: bx, z: bz },
    searchRadius,
    center,
    halfWidth,
    1,
  );
  const anchorY = Math.min(highY, Math.max(lowY, by - 1));
  const halfWin = Math.max(0, Math.floor(priorityYRadius));
  const prioLow = Math.max(lowY, anchorY - halfWin);
  const prioHigh = Math.min(highY, anchorY + halfWin);

  const chunkLoadedCache = new Map();
  const loadedColumns = [];
  const boundaryCache = [];
  let blockReads = 0;
  let exhausted = false;

  const readCapped = (x, y, z) => {
    if (blockReads >= readCap) {
      exhausted = true;
      return { hitCap: true, block: null };
    }
    blockReads++;
    let block = null;
    try {
      block = readBlock(x, y, z) ?? null;
    } catch {
      block = null;
    }
    return { hitCap: false, block };
  };

  const evalFloor = (x, z, floorY, floor, above1, above2) => {
    if (!floor) {
      return null;
    }
    const safe = isSafeFloor({
      floorTypeId: floor.typeId,
      floorIsAir: Boolean(floor.isAir),
      floorIsLiquid: Boolean(floor.isLiquid),
      floorY,
      minFloorY: lowY,
      maxFloorY: highY,
      above1Exists: Boolean(above1),
      above1IsAir: Boolean(above1?.isAir),
      above1IsLiquid: Boolean(above1?.isLiquid),
      above2Exists: Boolean(above2),
      above2IsAir: Boolean(above2?.isAir),
      above2IsLiquid: Boolean(above2?.isLiquid),
    });
    if (!safe) {
      return null;
    }
    return { x: x + 0.5, y: floorY + 1, z: z + 0.5 };
  };

  // Pass 1: Prioritize +/-priorityYRadius around current Y using 3-slot sliding cache
  for (let i = 0; i < columns.length && !exhausted; i++) {
    const col = columns[i];
    const chunkKey = `${col.x >> 4},${col.z >> 4}`;
    let loaded = chunkLoadedCache.get(chunkKey);
    if (loaded === undefined) {
      try {
        loaded = Boolean(isChunkLoaded(col.x, lowY, col.z));
      } catch {
        loaded = false;
      }
      chunkLoadedCache.set(chunkKey, loaded);
    }
    if (!loaded) {
      continue;
    }

    const r0 = readCapped(col.x, prioLow, col.z);
    if (r0.hitCap) {
      break;
    }
    const r1 = readCapped(col.x, prioLow + 1, col.z);
    if (r1.hitCap) {
      break;
    }

    let floor = r0.block;
    let above1 = r1.block;
    const saved = { low0: floor, low1: above1, high1: null, high2: null };

    for (let floorY = prioLow; floorY <= prioHigh; floorY++) {
      const r2 = readCapped(col.x, floorY + 2, col.z);
      if (r2.hitCap) {
        break;
      }
      const above2 = r2.block;
      const found = evalFloor(col.x, col.z, floorY, floor, above1, above2);
      if (found) {
        return { spot: found, blockReads, exhausted: false };
      }
      if (floorY === prioHigh) {
        saved.high1 = above1;
        saved.high2 = above2;
      }
      floor = above1;
      above1 = above2;
    }

    loadedColumns.push(col);
    boundaryCache.push(saved);
  }

  // Pass 2: Scan remaining [lowY, highY] outside the priority window without re-reading boundary cells
  if (!exhausted && (prioHigh < highY || prioLow > lowY)) {
    for (let i = 0; i < loadedColumns.length && !exhausted; i++) {
      const col = loadedColumns[i];
      const saved = boundaryCache[i];

      if (prioHigh < highY) {
        let floor = saved.high1;
        let above1 = saved.high2;
        for (let floorY = prioHigh + 1; floorY <= highY; floorY++) {
          const r2 = readCapped(col.x, floorY + 2, col.z);
          if (r2.hitCap) {
            break;
          }
          const above2 = r2.block;
          const found = evalFloor(col.x, col.z, floorY, floor, above1, above2);
          if (found) {
            return { spot: found, blockReads, exhausted: false };
          }
          floor = above1;
          above1 = above2;
        }
      }

      if (!exhausted && prioLow > lowY) {
        let above1 = saved.low0;
        let above2 = saved.low1;
        for (let floorY = prioLow - 1; floorY >= lowY; floorY--) {
          const rFloor = readCapped(col.x, floorY, col.z);
          if (rFloor.hitCap) {
            break;
          }
          const floor = rFloor.block;
          const found = evalFloor(col.x, col.z, floorY, floor, above1, above2);
          if (found) {
            return { spot: found, blockReads, exhausted: false };
          }
          above2 = above1;
          above1 = floor;
        }
      }
    }
  }

  return { spot: null, blockReads, exhausted };
}

/**
 * Computes structured, corner-deduplicated, strictly bounded wall grid points along
 * the nearest world border face(s) (`center +/- halfWidth`) when a player is within
 * `viewDistance` of an enabled world border.
 *
 * @param {{
 *   location: { x: number, y: number, z: number },
 *   center: { x: number, z: number },
 *   halfWidth: number,
 *   viewDistance?: number,
 *   maxParticles: number,
 *   spacing?: number,
 *   halfSpan?: number,
 *   rowOffsets?: readonly number[],
 *   minY?: number,
 *   maxY?: number
 * }} params
 * @returns {Array<{ x: number, y: number, z: number }>}
 */
export function computeBorderWallPoints({
  location,
  center,
  halfWidth,
  viewDistance = 28,
  maxParticles,
  spacing = 3.0,
  halfSpan = 14,
  rowOffsets = [0.5, 2.8, 5.1],
  minY = -64,
  maxY = 320,
}) {
  const cap = Math.max(0, Math.floor(maxParticles));
  if (cap === 0 || halfWidth <= 0 || viewDistance <= 0) {
    return [];
  }

  const dist = chebyshevDistance(location, center);
  if (Math.abs(dist - halfWidth) > viewDistance) {
    return [];
  }

  const step = Math.max(0.5, Number(spacing) || 3.0);
  const span = Math.max(0, Number(halfSpan) || 0);
  const minBoundX = center.x - halfWidth;
  const maxBoundX = center.x + halfWidth;
  const minBoundZ = center.z - halfWidth;
  const maxBoundZ = center.z + halfWidth;

  const edges = [];
  if (Math.abs(location.x - maxBoundX) <= viewDistance + 0.5) {
    edges.push({ axis: "x", fixed: maxBoundX, along: location.z, clampMin: minBoundZ, clampMax: maxBoundZ });
  }
  if (Math.abs(location.x - minBoundX) <= viewDistance + 0.5) {
    edges.push({ axis: "x", fixed: minBoundX, along: location.z, clampMin: minBoundZ, clampMax: maxBoundZ });
  }
  if (Math.abs(location.z - maxBoundZ) <= viewDistance + 0.5) {
    edges.push({ axis: "z", fixed: maxBoundZ, along: location.x, clampMin: minBoundX, clampMax: maxBoundX });
  }
  if (Math.abs(location.z - minBoundZ) <= viewDistance + 0.5) {
    edges.push({ axis: "z", fixed: minBoundZ, along: location.x, clampMin: minBoundX, clampMax: maxBoundX });
  }

  if (edges.length === 0) {
    return [];
  }

  const rows = Array.isArray(rowOffsets) && rowOffsets.length > 0 ? rowOffsets : [0.5, 2.8, 5.1];
  const yValues = [];
  const seenY = new Set();
  for (let i = 0; i < rows.length; i++) {
    const rawY = location.y + rows[i];
    const clampedY = Math.min(maxY - 1, Math.max(minY + 1, rawY));
    const yKey = clampedY.toFixed(2);
    if (!seenY.has(yKey)) {
      seenY.add(yKey);
      yValues.push(clampedY);
    }
  }

  const seenPoints = new Set();
  const candidates = [];

  for (let ei = 0; ei < edges.length; ei++) {
    const edge = edges[ei];
    const minCoord = Math.max(edge.clampMin, edge.along - span);
    const maxCoord = Math.min(edge.clampMax, edge.along + span);
    if (minCoord > maxCoord) {
      continue;
    }

    const firstGrid = Math.ceil((minCoord - 1e-6) / step) * step;
    const coords = [];
    for (let c = firstGrid; c <= maxCoord + 1e-6; c += step) {
      coords.push(Math.min(edge.clampMax, Math.max(edge.clampMin, c)));
    }
    if (coords.length === 0) {
      coords.push(Math.min(edge.clampMax, Math.max(edge.clampMin, edge.along)));
    }

    for (let ci = 0; ci < coords.length; ci++) {
      const coord = coords[ci];
      for (let yi = 0; yi < yValues.length; yi++) {
        const y = yValues[yi];
        const x = edge.axis === "x" ? edge.fixed : coord;
        const z = edge.axis === "x" ? coord : edge.fixed;
        const key = `${Math.round(x * 2)},${Math.round(y * 2)},${Math.round(z * 2)}`;
        if (seenPoints.has(key)) {
          continue;
        }
        seenPoints.add(key);
        const dx = x - location.x;
        const dz = z - location.z;
        candidates.push({ x, y, z, distSq: dx * dx + dz * dz });
      }
    }
  }

  if (candidates.length > cap) {
    candidates.sort((a, b) => a.distSq - b.distSq);
  }

  const result = [];
  const limit = Math.min(cap, candidates.length);
  for (let i = 0; i < limit; i++) {
    result.push({ x: candidates[i].x, y: candidates[i].y, z: candidates[i].z });
  }
  return result;
}

/**
 * Computes the exact 8:1 linked Nether diameter for a given Overworld diameter,
 * clamped to `[minDiameter, maxDiameter]`.
 *
 * @param {number} overworldDiameter
 * @param {number} [minDiameter=64]
 * @param {number} [maxDiameter=60000000]
 * @returns {number}
 */
export function computeLinkedNetherDiameter(
  overworldDiameter,
  minDiameter = 64,
  maxDiameter = 60000000,
) {
  const raw = Math.round((Number(overworldDiameter) || minDiameter) / NETHER_PORTAL_SCALE);
  return Math.min(maxDiameter, Math.max(minDiameter, raw));
}

/**
 * Computes the exact 8:1 linked Nether center `{ x, z }` for a given Overworld center.
 *
 * @param {{ x: number, z: number }} overworldCenter
 * @returns {{ x: number, z: number }}
 */
export function computeLinkedNetherCenter(overworldCenter) {
  const rawX = Math.trunc((Number(overworldCenter?.x) || 0) / NETHER_PORTAL_SCALE);
  const rawZ = Math.trunc((Number(overworldCenter?.z) || 0) / NETHER_PORTAL_SCALE);
  return {
    x: Math.min(MAX_CENTER_COORD, Math.max(-MAX_CENTER_COORD, rawX)),
    z: Math.min(MAX_CENTER_COORD, Math.max(-MAX_CENTER_COORD, rawZ)),
  };
}

/**
 * Resolves the effective arrival coordinates on `playerDimensionChange`.
 * Uses `toLocation` when valid; otherwise projects `fromLocation` across the
 * Overworld <-> Nether 8:1 portal coordinate scale so arrival clamping never misses
 * a dimension transition even if `toLocation` is transiently unavailable.
 *
 * @param {{
 *   fromDimensionId?: string,
 *   fromLocation?: { x: number, y: number, z: number } | null,
 *   toDimensionId?: string,
 *   toLocation?: { x: number, y: number, z: number } | null,
 * }} params
 * @returns {{ x: number, y: number, z: number } | null}
 */
export function projectPortalArrivalLocation({
  fromDimensionId,
  fromLocation,
  toDimensionId,
  toLocation,
}) {
  if (
    toLocation &&
    typeof toLocation.x === "number" &&
    Number.isFinite(toLocation.x) &&
    typeof toLocation.y === "number" &&
    Number.isFinite(toLocation.y) &&
    typeof toLocation.z === "number" &&
    Number.isFinite(toLocation.z)
  ) {
    return { x: toLocation.x, y: toLocation.y, z: toLocation.z };
  }

  if (
    !fromLocation ||
    typeof fromLocation.x !== "number" ||
    !Number.isFinite(fromLocation.x) ||
    typeof fromLocation.y !== "number" ||
    !Number.isFinite(fromLocation.y) ||
    typeof fromLocation.z !== "number" ||
    !Number.isFinite(fromLocation.z)
  ) {
    return null;
  }

  if (fromDimensionId === OVERWORLD_ID && toDimensionId === NETHER_ID) {
    return {
      x: fromLocation.x / NETHER_PORTAL_SCALE,
      y: Math.min(NETHER_MAX_SAFE_FLOOR_Y, Math.max(32, fromLocation.y)),
      z: fromLocation.z / NETHER_PORTAL_SCALE,
    };
  }
  if (fromDimensionId === NETHER_ID && toDimensionId === OVERWORLD_ID) {
    return {
      x: fromLocation.x * NETHER_PORTAL_SCALE,
      y: fromLocation.y,
      z: fromLocation.z * NETHER_PORTAL_SCALE,
    };
  }
  return { x: fromLocation.x, y: fromLocation.y, z: fromLocation.z };
}

/**
 * Evaluates a `playerDimensionChange` arrival against the destination dimension's
 * border, preserving Overworld <-> Nether 8:1 portal semantics.
 *
 * @param {{
 *   fromDimensionId?: string,
 *   fromLocation?: { x: number, y: number, z: number } | null,
 *   toDimensionId?: string,
 *   toLocation?: { x: number, y: number, z: number } | null,
 *   config: any,
 * }} params
 * @returns {{
 *   arrivalLocation: { x: number, y: number, z: number } | null,
 *   evaluation: ReturnType<typeof evaluateBorderPosition> | null,
 *   needsClamp: boolean,
 *   isNetherCrossing: boolean,
 * }}
 */
export function evaluateDimensionChangeArrival({
  fromDimensionId,
  fromLocation,
  toDimensionId,
  toLocation,
  config,
}) {
  const isNetherCrossing =
    (fromDimensionId === OVERWORLD_ID && toDimensionId === NETHER_ID) ||
    (fromDimensionId === NETHER_ID && toDimensionId === OVERWORLD_ID);

  if (typeof toDimensionId !== "string" || toDimensionId.length === 0) {
    return {
      arrivalLocation: null,
      evaluation: null,
      needsClamp: false,
      isNetherCrossing,
    };
  }

  const arrivalLocation = projectPortalArrivalLocation({
    fromDimensionId,
    fromLocation,
    toDimensionId,
    toLocation,
  });
  if (!arrivalLocation) {
    return {
      arrivalLocation: null,
      evaluation: null,
      needsClamp: false,
      isNetherCrossing,
    };
  }

  const evaluation = evaluateBorderPosition({
    dimensionId: toDimensionId,
    location: arrivalLocation,
    config,
  });

  return {
    arrivalLocation,
    evaluation,
    needsClamp: evaluation.enabled && evaluation.outside,
    isNetherCrossing,
  };
}

/**
 * Returns true if a player is already outside the border OR within `proximityBlocks`
 * of a border edge while looking outward toward that edge (e.g. throwing an Ender
 * Pearl through the border wall). Allows throwing pearls inward toward the world.
 *
 * @param {{
 *   location: { x: number, z: number },
 *   viewDirection?: { x: number, z: number } | null,
 *   center: { x: number, z: number },
 *   halfWidth: number,
 *   proximityBlocks?: number,
 * }} params
 * @returns {boolean}
 */
export function isFacingOutwardNearBorder({
  location,
  viewDirection,
  center,
  halfWidth,
  proximityBlocks = 8,
}) {
  if (!location || !center || halfWidth <= 0) {
    return false;
  }
  const dist = chebyshevDistance(location, center);
  if (dist > halfWidth) {
    return true;
  }
  const prox = Math.max(0, Number(proximityBlocks) || 0);
  if (halfWidth - dist > prox) {
    return false;
  }

  const hasView =
    viewDirection &&
    typeof viewDirection.x === "number" &&
    Number.isFinite(viewDirection.x) &&
    typeof viewDirection.z === "number" &&
    Number.isFinite(viewDirection.z);

  if (!hasView) {
    return halfWidth - dist <= 2;
  }

  const nearPosX = center.x + halfWidth - location.x <= prox;
  const nearNegX = location.x - (center.x - halfWidth) <= prox;
  const nearPosZ = center.z + halfWidth - location.z <= prox;
  const nearNegZ = location.z - (center.z - halfWidth) <= prox;

  if (nearPosX && viewDirection.x > 0.05) {
    return true;
  }
  if (nearNegX && viewDirection.x < -0.05) {
    return true;
  }
  if (nearPosZ && viewDirection.z > 0.05) {
    return true;
  }
  if (nearNegZ && viewDirection.z < -0.05) {
    return true;
  }
  return false;
}

/**
 * Computes the inward clamp inset for foot vs mounted-rider enforcement.
 * Mounted riders use a wider inset (`mountInset`, default 1.5 blocks) so wider
 * mount hitboxes (boats, horses, camels, happy ghasts) and dismount offsets stay
 * strictly inside the border.
 *
 * @param {number} baseInset
 * @param {boolean} isMounted
 * @param {number} [mountInset=1.5]
 * @returns {number}
 */
export function computeEffectiveClampInset(baseInset, isMounted, mountInset = 1.5) {
  const base = Math.max(0.25, Number(baseInset) || 0.75);
  if (!isMounted) {
    return base;
  }
  return Math.max(base, Number(mountInset) || 1.5);
}

/**
 * Returns true if a cached `lastSafe` location belongs to `dimensionId`, has finite
 * coordinates, and lies strictly inside the current border for `dimensionId`.
 *
 * @param {{ dimensionId?: string, x?: number, y?: number, z?: number } | null | undefined} lastSafe
 * @param {string} dimensionId
 * @param {any} config
 * @returns {boolean}
 */
export function isValidLastSafeLocation(lastSafe, dimensionId, config) {
  if (!lastSafe || lastSafe.dimensionId !== dimensionId) {
    return false;
  }
  if (
    typeof lastSafe.x !== "number" ||
    !Number.isFinite(lastSafe.x) ||
    typeof lastSafe.y !== "number" ||
    !Number.isFinite(lastSafe.y) ||
    typeof lastSafe.z !== "number" ||
    !Number.isFinite(lastSafe.z)
  ) {
    return false;
  }
  const evalRes = evaluateBorderPosition({
    dimensionId,
    location: lastSafe,
    config,
  });
  return evalRes.inside;
}

/**
 * Parses a strict whole-number input from either a finite integer or a trimmed
 * decimal string (`/^-?\d+$/`). Rejects partial parses, decimals, and empty strings.
 *
 * @param {unknown} raw
 * @returns {number | null}
 */
export function parseWholeNumberInput(raw) {
  if (typeof raw === "number") {
    return Number.isInteger(raw) && Number.isFinite(raw) ? raw : null;
  }
  if (typeof raw !== "string") {
    return null;
  }
  const trimmed = raw.trim();
  if (!/^-?\d+$/.test(trimmed)) {
    return null;
  }
  const parsed = Number.parseInt(trimmed, 10);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

/**
 * Validates a radius `textField` input against `[ceil(minDiameter/2), floor(maxDiameter/2)]`
 * and returns `{ radius, diameter }` or `null` if invalid.
 *
 * @param {unknown} raw
 * @param {number} [minDiameter=64]
 * @param {number} [maxDiameter=60000000]
 * @returns {{ radius: number, diameter: number } | null}
 */
export function validateRadiusInput(raw, minDiameter = 64, maxDiameter = 60000000) {
  const radius = parseWholeNumberInput(raw);
  if (radius === null) {
    return null;
  }
  const minRadius = Math.ceil(minDiameter / 2);
  const maxRadius = Math.floor(maxDiameter / 2);
  if (radius < minRadius || radius > maxRadius) {
    return null;
  }
  const diameter = Math.min(maxDiameter, Math.max(minDiameter, radius * 2));
  return { radius, diameter };
}

/**
 * Validates a border center coordinate `textField` input against `[-MAX_CENTER_COORD, MAX_CENTER_COORD]`.
 *
 * @param {unknown} raw
 * @returns {number | null}
 */
export function validateCenterCoordInput(raw) {
  const value = parseWholeNumberInput(raw);
  if (value === null || Math.abs(value) > MAX_CENTER_COORD) {
    return null;
  }
  return value;
}

