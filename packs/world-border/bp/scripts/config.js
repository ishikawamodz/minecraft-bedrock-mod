/**
 * Default configuration for the World Border add-on.
 *
 * Runtime adjustments made via /wb:set, /wb:center, and /wb:toggle are persisted
 * into world dynamic property `ishiwb:config_v1` and layered on top of these defaults.
 */

export const PACK_VERSION = "1.1.0";

export const DEFAULT_WORLD_BORDER_CONFIG = Object.freeze({
  dimensions: Object.freeze({
    "minecraft:overworld": Object.freeze({
      enabled: true,
      diameter: 24000,
      center: Object.freeze({ x: 0, z: 0 }),
    }),
    "minecraft:nether": Object.freeze({
      enabled: true,
      diameter: 3000,
      center: Object.freeze({ x: 0, z: 0 }),
    }),
    "minecraft:the_end": Object.freeze({
      enabled: false,
      diameter: 4000,
      center: Object.freeze({ x: 0, z: 0 }),
    }),
  }),
  limits: Object.freeze({
    minDiameter: 64,
    maxDiameter: 60000000,
    clampInset: 0.75,
    mountClampInset: 1.5,
    pearlEdgeGuardDistance: 8,
    portalVerifyDelayTicks: 4,
    largeOvershootThreshold: 4,
    fallGraceTicks: 60,
    denyCooldownTicks: 40,
  }),
  visualBorder: Object.freeze({
    enabled: true,
    viewDistance: 28,
    particleId: "ishiwb:border_wall",
    intervalTicks: 20,
    primaryMaxParticles: 36,
    primarySpacing: 3.0,
    primaryHalfSpan: 14,
    primaryRowOffsets: Object.freeze([0.5, 2.8, 5.1]),
    dualFallbackEnabled: false,
    fallbackParticleId: "minecraft:rising_border_dust_particle",
    fallbackIntervalTicks: 14,
    fallbackMaxParticles: 16,
    fallbackSpacing: 4.0,
    fallbackHalfSpan: 12,
    fallbackRowOffsets: Object.freeze([1.0, 3.5]),
  }),
  netherRescue: Object.freeze({
    searchRadius: 8,
    minY: 32,
    maxY: 120,
    priorityYRadius: 16,
    maxBlockReads: 400,
  }),
  enforcement: Object.freeze({
    loopIntervalTicks: 5,
    surfaceSpiralRadius: 8,
    warnSoundId: "note.bass",
  }),
});

/**
 * Creates a mutable deep clone of the default World Border configuration.
 *
 * @returns {{
 *   dimensions: Record<string, { enabled: boolean, diameter: number, center: { x: number, z: number } }>,
 *   limits: {
 *     minDiameter: number,
 *     maxDiameter: number,
 *     clampInset: number,
 *     largeOvershootThreshold: number,
 *     fallGraceTicks: number,
 *     denyCooldownTicks: number,
 *   },
 *   visualBorder: {
 *     enabled: boolean,
 *     viewDistance: number,
 *     particleId: string,
 *     intervalTicks: number,
 *     primaryMaxParticles: number,
 *     primarySpacing: number,
 *     primaryHalfSpan: number,
 *     primaryRowOffsets: number[],
 *     dualFallbackEnabled: boolean,
 *     fallbackParticleId: string,
 *     fallbackIntervalTicks: number,
 *     fallbackMaxParticles: number,
 *     fallbackSpacing: number,
 *     fallbackHalfSpan: number,
 *     fallbackRowOffsets: number[],
 *   },
 *   netherRescue: {
 *     searchRadius: number,
 *     minY: number,
 *     maxY: number,
 *     priorityYRadius: number,
 *     maxBlockReads: number,
 *   },
 *   enforcement: {
 *     loopIntervalTicks: number,
 *     surfaceSpiralRadius: number,
 *     warnSoundId: string,
 *   },
 * }}
 */
export function createDefaultConfig() {
  const dimensions = {};
  for (const [dimId, cfg] of Object.entries(DEFAULT_WORLD_BORDER_CONFIG.dimensions)) {
    dimensions[dimId] = {
      enabled: cfg.enabled,
      diameter: cfg.diameter,
      center: { x: cfg.center.x, z: cfg.center.z },
    };
  }
  return {
    dimensions,
    limits: { ...DEFAULT_WORLD_BORDER_CONFIG.limits },
    visualBorder: {
      ...DEFAULT_WORLD_BORDER_CONFIG.visualBorder,
      primaryRowOffsets: [...DEFAULT_WORLD_BORDER_CONFIG.visualBorder.primaryRowOffsets],
      fallbackRowOffsets: [...DEFAULT_WORLD_BORDER_CONFIG.visualBorder.fallbackRowOffsets],
    },
    netherRescue: { ...DEFAULT_WORLD_BORDER_CONFIG.netherRescue },
    enforcement: { ...DEFAULT_WORLD_BORDER_CONFIG.enforcement },
  };
}
