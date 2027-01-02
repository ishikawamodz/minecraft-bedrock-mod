/**
 * Pure spatial math, block-face offsetting, zone boundary evaluation, RTP sampling,
 * bounded spiral / Nether vertical rescue scanning, and structured border wall grid math.
 * Zero `@minecraft/server` imports so every function is directly unit-testable in Node.js.
 */

export const OVERWORLD_ID = "minecraft:overworld";
export const NETHER_ID = "minecraft:nether";
export const THE_END_ID = "minecraft:the_end";

export const DEFAULT_SPAWN_Y_SENTINEL = 32767;
export const OVERWORLD_VALID_SPAWN_Y_MIN = -64;
export const OVERWORLD_VALID_SPAWN_Y_MAX = 320;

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
 * Returns true if a spawn Y value is trustworthy (finite, not the 32767 sentinel,
 * and inside [-64, 320]).
 *
 * @param {unknown} y
 * @returns {boolean}
 */
export function isTrustedSpawnY(y) {
  return (
    typeof y === "number" &&
    Number.isFinite(y) &&
    y !== DEFAULT_SPAWN_Y_SENTINEL &&
    y >= OVERWORLD_VALID_SPAWN_Y_MIN &&
    y <= OVERWORLD_VALID_SPAWN_Y_MAX
  );
}

/**
 * Resolves a safe fallback landing Y coordinate from an optional world defaultSpawn
 * location while strictly rejecting Bedrock's `Y = 32767` uninitialized sentinel and
 * clamping within `[minHeight + 2, safeHoldY]`.
 *
 * @param {{ y?: unknown } | null | undefined} defaultSpawn
 * @param {number} [safeHoldY=318]
 * @param {number} [minHeight=-64]
 * @param {number} [defaultFallbackY=100]
 * @returns {number}
 */
export function resolveSafeFallbackSpawnY(
  defaultSpawn,
  safeHoldY = 318,
  minHeight = OVERWORLD_VALID_SPAWN_Y_MIN,
  defaultFallbackY = 100,
) {
  const ceiling = Number.isFinite(safeHoldY) ? Math.floor(safeHoldY) : 318;
  const floor = Number.isFinite(minHeight) ? Math.floor(minHeight) + 2 : -62;
  const safeFloor = Math.min(floor, ceiling);
  if (defaultSpawn && isTrustedSpawnY(defaultSpawn.y)) {
    const candidate = Math.floor(defaultSpawn.y) + 1;
    return Math.max(safeFloor, Math.min(candidate, ceiling));
  }
  const fallback = Number.isFinite(defaultFallbackY) ? Math.floor(defaultFallbackY) : 100;
  return Math.max(safeFloor, Math.min(fallback, ceiling));
}

/**
 * Computes exact 1-chunk (16x16) block bounds `{ from, to }` containing `(x, z)`
 * for single-chunk `world.tickingAreaManager.createTickingArea(...)` probing.
 *
 * @param {number} x
 * @param {number} z
 * @returns {{ from: { x: number, y: number, z: number }, to: { x: number, y: number, z: number }, chunkX: number, chunkZ: number }}
 */
export function computeSingleChunkBounds(x, z) {
  const bx = Math.floor(Number(x) || 0);
  const bz = Math.floor(Number(z) || 0);
  const chunkX = Math.floor(bx / 16);
  const chunkZ = Math.floor(bz / 16);
  const minX = chunkX * 16;
  const minZ = chunkZ * 16;
  return {
    from: { x: minX, y: 0, z: minZ },
    to: { x: minX + 15, y: 0, z: minZ + 15 },
    chunkX,
    chunkZ,
  };
}

/**
 * Returns the dimension config object if configured, or null.
 *
 * @param {string} dimensionId
 * @param {any} config
 * @returns {{ enabled: boolean, radius: number, outerBuffer: number, centerOverride: { x: number, z: number } | null } | null}
 */
export function getDimensionConfig(dimensionId, config) {
  if (typeof dimensionId !== "string" || !config?.dimensions) {
    return null;
  }
  return config.dimensions[dimensionId] ?? null;
}

/**
 * Resolves the `{ x, z }` center for a dimension from its config and an optional
 * world default spawn location. Never trusts `.y` from defaultSpawn.
 *
 * @param {string} dimensionId
 * @param {any} config
 * @param {{ x?: number, y?: number, z?: number } | null | undefined} [defaultSpawn]
 * @returns {{ x: number, z: number }}
 */
export function resolveDimensionCenter(dimensionId, config, defaultSpawn = null) {
  const dimCfg = getDimensionConfig(dimensionId, config);
  const override = dimCfg?.centerOverride;
  if (
    override &&
    typeof override.x === "number" &&
    Number.isFinite(override.x) &&
    typeof override.z === "number" &&
    Number.isFinite(override.z)
  ) {
    return { x: Math.floor(override.x), z: Math.floor(override.z) };
  }

  if (
    defaultSpawn &&
    typeof defaultSpawn.x === "number" &&
    Number.isFinite(defaultSpawn.x) &&
    typeof defaultSpawn.z === "number" &&
    Number.isFinite(defaultSpawn.z)
  ) {
    return { x: Math.floor(defaultSpawn.x), z: Math.floor(defaultSpawn.z) };
  }

  return { x: 0, z: 0 };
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
 * Classifies a horizontal location relative to a dimension's protected zone.
 *
 * @param {{ dimensionId: string, location: { x: number, z: number }, config: any, defaultSpawn?: { x?: number, y?: number, z?: number } | null }} params
 * @returns {{
 *   enabled: boolean,
 *   inside: boolean,
 *   inOuterBuffer: boolean,
 *   distance: number,
 *   radius: number,
 *   outerBuffer: number,
 *   distanceToExit: number,
 *   distanceToEdge: number,
 *   center: { x: number, z: number }
 * }}
 */
export function evaluateZonePosition({ dimensionId, location, config, defaultSpawn = null }) {
  const dimCfg = getDimensionConfig(dimensionId, config);
  const center = resolveDimensionCenter(dimensionId, config, defaultSpawn);
  if (!dimCfg || !dimCfg.enabled) {
    return {
      enabled: false,
      inside: false,
      inOuterBuffer: false,
      distance: Infinity,
      radius: 0,
      outerBuffer: 0,
      distanceToExit: 0,
      distanceToEdge: Infinity,
      center,
    };
  }

  const radius = Math.max(0, Number(dimCfg.radius) || 0);
  const outerBuffer = Math.max(0, Number(dimCfg.outerBuffer) || 0);
  const distance = chebyshevDistance(location, center);
  const inside = distance <= radius;
  const inOuterBuffer = !inside && outerBuffer > 0 && distance <= radius + outerBuffer;
  const distanceToExit = inside ? Math.max(0, Math.ceil(radius - distance)) : 0;
  const distanceToEdge = Math.abs(radius - distance);

  return {
    enabled: true,
    inside,
    inOuterBuffer,
    distance,
    radius,
    outerBuffer,
    distanceToExit,
    distanceToEdge,
    center,
  };
}

/**
 * Computes runtime-clamped RTP bounds guaranteeing landing spots always clear
 * Overworld spawn radius + outerBuffer + 24 blocks.
 *
 * @param {any} config
 * @returns {{ effectiveMinRadius: number, effectiveMaxRadius: number }}
 */
export function computeEffectiveRtpBounds(config) {
  const ow = config?.dimensions?.[OVERWORLD_ID] ?? { radius: 500, outerBuffer: 8 };
  const rtp = config?.rtp ?? { minRadius: 532, maxRadius: 1000 };
  const owRadius = Math.max(0, Number(ow.radius) || 0);
  const owBuffer = Math.max(0, Number(ow.outerBuffer) || 0);
  const effectiveMinRadius = Math.max(
    Number(rtp.minRadius) || 0,
    owRadius + owBuffer + 24,
  );
  const effectiveMaxRadius = Math.max(
    Number(rtp.maxRadius) || 0,
    effectiveMinRadius + 64,
  );
  return { effectiveMinRadius, effectiveMaxRadius };
}

/**
 * Samples an integer `{ x, z }` point uniformly in the Chebyshev square annulus
 * `effectiveMinRadius <= max(|x - cx|, |z - cz|) <= effectiveMaxRadius`.
 *
 * @param {{ x: number, z: number }} center
 * @param {number} minRadius
 * @param {number} maxRadius
 * @param {() => number} [rng=Math.random]
 * @returns {{ x: number, z: number }}
 */
export function sampleRtpCoordinate(center, minRadius, maxRadius, rng = Math.random) {
  const minR = Math.max(1, Math.ceil(minRadius));
  const maxR = Math.max(minR, Math.floor(maxRadius));
  const span = 2 * maxR + 1;

  // Rejection sampling inside [-maxR, maxR]^2 gives exact uniform area density
  for (let i = 0; i < 64; i++) {
    const dx = Math.floor(rng() * span) - maxR;
    const dz = Math.floor(rng() * span) - maxR;
    if (Math.max(Math.abs(dx), Math.abs(dz)) >= minR) {
      return { x: Math.floor(center.x) + dx, z: Math.floor(center.z) + dz };
    }
  }

  // Deterministic fallback guaranteed inside [minR, maxR]
  const dist = minR + Math.floor(rng() * (maxR - minR + 1));
  const side = Math.floor(rng() * 4);
  const along = Math.floor(rng() * (2 * dist + 1)) - dist;
  let dx = 0;
  let dz = 0;
  if (side === 0) {
    dx = dist;
    dz = along;
  } else if (side === 1) {
    dx = -dist;
    dz = along;
  } else if (side === 2) {
    dx = along;
    dz = dist;
  } else {
    dx = along;
    dz = -dist;
  }
  return { x: Math.floor(center.x) + dx, z: Math.floor(center.z) + dz };
}

/**
 * Generates integer `(dx, dz)` spiral offsets from radius 1 up to `maxRadius`
 * (excluding `(0, 0)` which callers check first).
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
 * around `origin`, clamped strictly inside the square protected zone
 * `chebyshevDistance(pt, zoneCenter) <= zoneRadius`.
 *
 * @param {{ x: number, z: number }} origin
 * @param {number} maxRadius
 * @param {{ x: number, z: number }} zoneCenter
 * @param {number} zoneRadius
 * @returns {Array<{ x: number, z: number }>}
 */
export function generateBoundedZoneSpiral(origin, maxRadius, zoneCenter, zoneRadius) {
  const ox = Math.floor(origin.x);
  const oz = Math.floor(origin.z);
  const cx = Math.floor(zoneCenter.x);
  const cz = Math.floor(zoneCenter.z);
  const rLimit = Math.max(0, Number(zoneRadius) || 0);
  const candidates = [];

  if (chebyshevDistance({ x: ox, z: oz }, { x: cx, z: cz }) <= rLimit) {
    candidates.push({ x: ox, z: oz });
  }

  const offsets = generateSpiralOffsets(maxRadius);
  for (let i = 0; i < offsets.length; i++) {
    const x = ox + offsets[i].dx;
    const z = oz + offsets[i].dz;
    if (chebyshevDistance({ x, z }, { x: cx, z: cz }) <= rLimit) {
      candidates.push({ x, z });
    }
  }
  return candidates;
}

/**
 * Generates integer Y coordinates expanding outward from `startY` (`+0, +1, -1, +2, -2, ...`)
 * strictly clamped inside `[minY, maxY]`. Used by Nether `/sp:unstuck` so bedrock roof
 * (`y >= 127`) is never sampled.
 *
 * @param {number} startY
 * @param {number} minY
 * @param {number} maxY
 * @returns {number[]}
 */
export function generateExpandingYWindow(startY, minY, maxY) {
  const low = Math.floor(minY);
  const high = Math.floor(maxY);
  if (low > high) {
    return [];
  }
  const anchor = Math.min(high, Math.max(low, Math.floor(startY)));
  const ys = [anchor];
  const maxDelta = Math.max(high - anchor, anchor - low);
  for (let d = 1; d <= maxDelta; d++) {
    if (anchor + d <= high) {
      ys.push(anchor + d);
    }
    if (anchor - d >= low) {
      ys.push(anchor - d);
    }
  }
  return ys;
}

export const NETHER_UNSTUCK_MAX_BLOCK_READS = 400;
export const NETHER_UNSTUCK_PRIORITY_Y_RADIUS = 16;

/**
 * Pure bounded sequential Nether rescue scanner used by `findLocalNetherRescueSpot`.
 *
 * Scans each loaded column sequentially across Y using a 3-slot sliding cache
 * (`floor`, `above1`, `above2`) so every `(x, y, z)` coordinate is read at most ONCE
 * instead of 3x. Prioritizes `+/-priorityYRadius` (`16`) around `origin.y - 1` across
 * candidate columns before scanning the remaining `[minY, maxY]` window, and enforces
 * a strict synchronous `maxBlockReads` (`<= 400`) cap.
 *
 * @param {{
 *   origin: { x: number, y: number, z: number },
 *   zoneCenter: { x: number, z: number },
 *   zoneRadius: number,
 *   searchRadius: number,
 *   minY: number,
 *   maxY: number,
 *   priorityYRadius?: number,
 *   maxBlockReads?: number,
 *   isChunkLoaded: (x: number, y: number, z: number) => boolean,
 *   readBlock: (x: number, y: number, z: number) => { typeId?: unknown, isAir?: boolean, isLiquid?: boolean } | null | undefined,
 *   isSafeFloor: (col: {
 *     floorTypeId: unknown,
 *     floorIsAir: boolean,
 *     floorIsLiquid: boolean,
 *     floorY: number,
 *     minFloorY: number,
 *     maxFloorY: number,
 *     above1Exists: boolean,
 *     above1IsAir: boolean,
 *     above1IsLiquid: boolean,
 *     above2Exists: boolean,
 *     above2IsAir: boolean,
 *     above2IsLiquid: boolean,
 *   }) => boolean
 * }} params
 * @returns {{ spot: { x: number, y: number, z: number } | null, blockReads: number, exhausted: boolean }}
 */
export function scanNetherRescueColumns({
  origin,
  zoneCenter,
  zoneRadius,
  searchRadius,
  minY,
  maxY,
  priorityYRadius = NETHER_UNSTUCK_PRIORITY_Y_RADIUS,
  maxBlockReads = NETHER_UNSTUCK_MAX_BLOCK_READS,
  isChunkLoaded,
  readBlock,
  isSafeFloor,
}) {
  const bx = Math.floor(origin.x);
  const by = Math.floor(origin.y);
  const bz = Math.floor(origin.z);
  const lowY = Math.floor(minY);
  const highY = Math.floor(maxY);
  const readCap = Math.max(0, Math.floor(maxBlockReads));
  if (lowY > highY || readCap === 0) {
    return { spot: null, blockReads: 0, exhausted: readCap === 0 };
  }

  const columns = generateBoundedZoneSpiral(
    { x: bx, z: bz },
    searchRadius,
    zoneCenter,
    zoneRadius,
  );
  const anchorY = Math.min(highY, Math.max(lowY, by - 1));
  const halfWin = Math.max(0, Math.floor(priorityYRadius));
  const prioLow = Math.max(lowY, anchorY - halfWin);
  const prioHigh = Math.min(highY, anchorY + halfWin);

  const chunkLoadedCache = new Map();
  const loadedColumns = [];
  /** @type {Array<{ low0: any, low1: any, high1: any, high2: any } | null>} */
  const boundaryCache = [];
  let blockReads = 0;
  let exhausted = false;
  let sameSpotFallback = null;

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
    const standingY = floorY + 1;
    if (x !== bx || standingY !== by || z !== bz) {
      return { x, y: standingY, z };
    }
    if (!sameSpotFallback) {
      sameSpotFallback = { x, y: standingY, z };
    }
    return null;
  };

  // Pass 1: Prioritize +/-priorityYRadius around player's current Y with 3-slot sliding cache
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

  // Pass 2: Scan remaining [minY, maxY] outside the priority window without re-reading boundary cells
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
        // Scan downward from prioLow - 1 to lowY reusing saved.low0 (prioLow) & saved.low1 (prioLow + 1)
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

  return { spot: sameSpotFallback, blockReads, exhausted };
}

/**
 * Computes structured, corner-deduplicated, strictly bounded grid points along the
 * nearest border face(s) (`center +/- (radius + 0.5)`) when a player is within
 * `viewDistance` (or legacy `activationDistance`) of an enabled protected zone perimeter.
 *
 * @param {{
 *   location: { x: number, y: number, z: number },
 *   center: { x: number, z: number },
 *   radius: number,
 *   viewDistance?: number,
 *   activationDistance?: number,
 *   maxParticles: number,
 *   spacing?: number,
 *   halfSpan?: number,
 *   rowOffsets?: readonly number[],
 *   minY?: number,
 *   maxY?: number
 * }} params
 * @returns {Array<{ x: number, y: number, z: number }>}
 */
export function computeBorderParticlePoints({
  location,
  center,
  radius,
  viewDistance,
  activationDistance,
  maxParticles,
  spacing = 3.0,
  halfSpan = 14,
  rowOffsets = [0.5, 2.8, 5.1],
  minY = -64,
  maxY = 320,
}) {
  const triggerDistance =
    typeof viewDistance === "number" ? viewDistance : (activationDistance ?? 28);
  const cap = Math.max(0, Math.floor(maxParticles));
  if (cap === 0 || radius <= 0 || triggerDistance <= 0) {
    return [];
  }

  const dist = chebyshevDistance(location, center);
  if (Math.abs(dist - radius) > triggerDistance) {
    return [];
  }

  const step = Math.max(0.5, Number(spacing) || 3.0);
  const span = Math.max(0, Number(halfSpan) || 0);
  const edgeOffset = radius + 0.5;
  const minBoundX = center.x - edgeOffset;
  const maxBoundX = center.x + edgeOffset;
  const minBoundZ = center.z - edgeOffset;
  const maxBoundZ = center.z + edgeOffset;

  const edges = [];
  if (Math.abs(location.x - maxBoundX) <= triggerDistance + 0.5) {
    edges.push({ axis: "x", fixed: maxBoundX, along: location.z, clampMin: minBoundZ, clampMax: maxBoundZ });
  }
  if (Math.abs(location.x - minBoundX) <= triggerDistance + 0.5) {
    edges.push({ axis: "x", fixed: minBoundX, along: location.z, clampMin: minBoundZ, clampMax: maxBoundZ });
  }
  if (Math.abs(location.z - maxBoundZ) <= triggerDistance + 0.5) {
    edges.push({ axis: "z", fixed: maxBoundZ, along: location.x, clampMin: minBoundX, clampMax: maxBoundX });
  }
  if (Math.abs(location.z - minBoundZ) <= triggerDistance + 0.5) {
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
    // Snap horizontal grid to world spacing so wall columns never jitter as player walks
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

export const HOSTILE_SWEEP_MERGE_DISTANCE = 24;

/**
 * Zero-miss greedy spatial player clustering helper using the triangle-inequality
 * exact bound (`queryRadius = R + Math.ceil(cluster.maxOffset)`).
 * Accepts points with `{ x, y, z, dimId? }` and never clusters across different dimensions.
 *
 * @template {{ x: number, y: number, z: number, dimId?: string }} T
 * @param {readonly T[]} points
 * @param {number} [mergeDistance=HOSTILE_SWEEP_MERGE_DISTANCE]
 * @returns {Array<{ anchor: T, members: T[], maxOffset: number }>}
 */
export function clusterPlayersZeroMiss(points, mergeDistance = HOSTILE_SWEEP_MERGE_DISTANCE) {
  if (!Array.isArray(points) || points.length === 0) {
    return [];
  }
  const maxMerge = Number.isFinite(mergeDistance) && mergeDistance > 0 ? mergeDistance : 0;
  /** @type {Array<{ anchor: T, members: T[], maxOffset: number, _dim: string }>} */
  const internal = [];

  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y) || !Number.isFinite(p.z)) {
      continue;
    }
    const dimId = p.dimId ?? "";
    let placed = false;
    for (let c = 0; c < internal.length; c++) {
      const cluster = internal[c];
      if (cluster._dim !== dimId) {
        continue;
      }
      const dist = Math.hypot(
        p.x - cluster.anchor.x,
        p.y - cluster.anchor.y,
        p.z - cluster.anchor.z,
      );
      if (dist <= maxMerge) {
        cluster.members.push(p);
        if (dist > cluster.maxOffset) {
          cluster.maxOffset = dist;
        }
        placed = true;
        break;
      }
    }
    if (!placed) {
      internal.push({ anchor: p, members: [p], maxOffset: 0, _dim: dimId });
    }
  }

  return internal.map(({ anchor, members, maxOffset }) => ({ anchor, members, maxOffset }));
}

