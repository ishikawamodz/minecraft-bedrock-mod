/**
 * Spawn Protection Configuration
 *
 * Edit values in this file to customize protected zone sizes, rolling buffs,
 * visual borders, cooldowns, and random teleport (RTP) bounds.
 *
 * All distances use square Chebyshev distance: max(|x - cx|, |z - cz|) <= radius.
 * Stable @minecraft/server >= 2.6.0 only; no experimental toggles or cheats required.
 */

export const CONFIG = Object.freeze({
  /**
   * Per-dimension safe zones keyed by canonical Bedrock dimension ID.
   *
   * - enabled: Toggle spawn protection in this dimension.
   * - radius: Half-width of the protected square zone around center.
   * - outerBuffer: Extra ring outside `radius` where fluids, fire, and pistons
   *   are blocked to prevent cross-border griefing.
   * - centerOverride: `{ x, z }` coordinates or `null`.
   *   When `null` (Overworld default), `{ x, z }` is read dynamically from
   *   `world.getDefaultSpawnLocation()` with `{ x: 0, z: 0 }` fallback.
   *   Note: `.y` from `world.getDefaultSpawnLocation()` is NEVER trusted outside
   *   `[-64, 320]` because Bedrock defaults `defaultSpawn.y` to `32767`.
   */
  dimensions: Object.freeze({
    "minecraft:overworld": Object.freeze({
      enabled: true,
      radius: 500,
      outerBuffer: 8,
      centerOverride: null,
    }),
    "minecraft:nether": Object.freeze({
      enabled: true,
      radius: 64,
      outerBuffer: 4,
      centerOverride: Object.freeze({ x: 0, z: 0 }),
    }),
    // Disabled by default: enabling protection in The End blocks the Ender Dragon
    // fight on the main island around (0, 0).
    "minecraft:the_end": Object.freeze({
      enabled: false,
      radius: 100,
      outerBuffer: 4,
      centerOverride: Object.freeze({ x: 0, z: 0 }),
    }),
  }),

  /**
   * Non-destructive rolling spawn buffs applied inside enabled protected zones.
   * Existing effects with a strictly higher amplifier or > 120 ticks remaining
   * are never overwritten, and buffs are never forcibly stripped on exit.
   */
  buffs: Object.freeze({
    enabled: true,
    refreshIntervalTicks: 40,
    durationTicks: 80,
    showParticles: false,
    effects: Object.freeze([
      Object.freeze({ id: "minecraft:speed", amplifier: 1 }),        // Speed II
      Object.freeze({ id: "minecraft:regeneration", amplifier: 0 }), // Regeneration I
      Object.freeze({ id: "minecraft:saturation", amplifier: 0 }),   // Saturation I
    ]),
  }),

  /**
   * Visual boundary feedback (dynamic zero-Molang particle curtain and
   * throttled mobile-friendly actionbar HUD).
   */
  visualBorder: Object.freeze({
    enabled: true,
    activationDistance: 18,
    particleId: "minecraft:endrod",
    maxParticlesPerPlayerPerTick: 16,
    hudIntervalTicks: 20,
  }),

  /**
   * Player guidance tips and deny-message rate limiting.
   */
  guidance: Object.freeze({
    enabled: true,
    chatTipCooldownSeconds: 120,
    denyMessageCooldownTicks: 40,
  }),

  /**
   * Shared settings for `/sp:unstuck` and `/sp:spawn`.
   */
  unstuck: Object.freeze({
    enabled: true,
    cooldownSeconds: 30,
    protectedZoneOnly: true,
    chunkWaitTimeoutTicks: 80,
    spiralSearchRadius: 8,
  }),

  /**
   * Chunk-safe two-stage `/sp:rtp` settings.
   * Runtime clamping enforces:
   *   effectiveMinRadius = Math.max(minRadius, overworld.radius + overworld.outerBuffer + 24)
   *   effectiveMaxRadius = Math.max(maxRadius, effectiveMinRadius + 64)
   */
  rtp: Object.freeze({
    enabled: true,
    minRadius: 532,
    maxRadius: 1000,
    cooldownSeconds: 300,
    retryCooldownSeconds: 5,
    globalThrottleSeconds: 3,
    maxAttempts: 5,
    chunkWaitTimeoutTicks: 80,
    holdY: 318,
    fallGraceTicks: 60,
    overworldOnly: true,
  }),

  /**
   * Hostile mob removal inside enabled protected zones (uses `entity.remove()`
   * so zero loot or XP drops occur).
   */
  hostileMobs: Object.freeze({
    enabled: true,
    sweepIntervalTicks: 40,
    sweepRadius: 64,
    preserveNamedMobs: true,
  }),
});
