/**
 * Pure spatial math, zone boundary evaluation, RTP sampling, spiral offsets,
 * and dynamic border particle curtain point generation.
 * Zero `@minecraft/server` imports so every function is directly unit-testable in Node.js.
 */

export const OVERWORLD_ID = "minecraft:overworld";
export const NETHER_ID = "minecraft:nether";
export const THE_END_ID = "minecraft:the_end";

export const DEFAULT_SPAWN_Y_SENTINEL = 32767;
export const OVERWORLD_VALID_SPAWN_Y_MIN = -64;
export const OVERWORLD_VALID_SPAWN_Y_MAX = 320;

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
 * Computes strictly bounded particle positions along the nearest perimeter segment(s)
 * of a square protected zone when the player is within `activationDistance`.
 *
 * @param {{
 *   location: { x: number, y: number, z: number },
 *   center: { x: number, z: number },
 *   radius: number,
 *   activationDistance: number,
 *   maxParticles: number,
 *   minY?: number,
 *   maxY?: number,
 *   phase?: number
 * }} params
 * @returns {Array<{ x: number, y: number, z: number }>}
 */
export function computeBorderParticlePoints({
  location,
  center,
  radius,
  activationDistance,
  maxParticles,
  minY = -64,
  maxY = 320,
  phase = 0,
}) {
  const cap = Math.max(0, Math.floor(maxParticles));
  if (cap === 0 || radius <= 0 || activationDistance <= 0) {
    return [];
  }

  const dist = chebyshevDistance(location, center);
  if (Math.abs(dist - radius) > activationDistance) {
    return [];
  }

  const minX = center.x - radius;
  const maxX = center.x + radius;
  const minZ = center.z - radius;
  const maxZ = center.z + radius;

  // Identify edges within activationDistance of player
  const edges = [];
  if (Math.abs(location.x - maxX) <= activationDistance) {
    edges.push({ axis: "x", fixed: maxX + 0.5, along: location.z, clampMin: minZ, clampMax: maxZ });
  }
  if (Math.abs(location.x - minX) <= activationDistance) {
    edges.push({ axis: "x", fixed: minX + 0.5, along: location.z, clampMin: minZ, clampMax: maxZ });
  }
  if (Math.abs(location.z - maxZ) <= activationDistance) {
    edges.push({ axis: "z", fixed: maxZ + 0.5, along: location.x, clampMin: minX, clampMax: maxX });
  }
  if (Math.abs(location.z - minZ) <= activationDistance) {
    edges.push({ axis: "z", fixed: minZ + 0.5, along: location.x, clampMin: minX, clampMax: maxX });
  }

  if (edges.length === 0) {
    return [];
  }

  // Sort closest edge first
  edges.sort((a, b) => {
    const da = a.axis === "x" ? Math.abs(location.x - a.fixed) : Math.abs(location.z - a.fixed);
    const db = b.axis === "x" ? Math.abs(location.x - b.fixed) : Math.abs(location.z - b.fixed);
    return da - db;
  });

  const points = [];
  const yBase = Math.floor(location.y);
  const yLow = Math.max(minY + 1, yBase - 1);
  const yHigh = Math.min(maxY - 1, yBase + 4);
  const yHeights = [];
  for (let y = yLow; y <= yHigh && yHeights.length < 4; y += 1.5) {
    yHeights.push(y + 0.3);
  }
  if (yHeights.length === 0) {
    yHeights.push(Math.min(maxY - 1, Math.max(minY + 1, location.y + 1)));
  }

  const activeEdges = edges.slice(0, 2);
  const perEdgeBudget = Math.max(1, Math.floor(cap / activeEdges.length));
  const colsPerEdge = Math.max(1, Math.floor(perEdgeBudget / yHeights.length));
  const halfSpan = Math.min(6, colsPerEdge * 1.5);
  const jitter = (phase % 2) * 0.5;

  for (const edge of activeEdges) {
    const startAlong = Math.max(edge.clampMin, Math.min(edge.clampMax, edge.along - halfSpan));
    const endAlong = Math.max(edge.clampMin, Math.min(edge.clampMax, edge.along + halfSpan));
    const step = colsPerEdge > 1 ? (endAlong - startAlong) / (colsPerEdge - 1) : 0;

    for (let c = 0; c < colsPerEdge && points.length < cap; c++) {
      const coord = Math.max(
        edge.clampMin,
        Math.min(edge.clampMax, startAlong + c * step + jitter),
      );
      for (let yi = 0; yi < yHeights.length && points.length < cap; yi++) {
        const y = yHeights[yi];
        if (edge.axis === "x") {
          points.push({ x: edge.fixed, y, z: coord });
        } else {
          points.push({ x: coord, y, z: edge.fixed });
        }
      }
    }
  }

  return points.slice(0, cap);
}
