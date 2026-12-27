/**
 * Spawn Protection Configuration
 *
 * Edit values in this file to customize protected zone sizes, rolling buffs,
 * hotbar HUD, staggered join guide, visual border grid, cooldowns, and RTP bounds.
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
   * Non-destructive rolling spawn buffs applied immediately on enter/spawn inside
   * enabled protected zones and refreshed every 20s (400 ticks) for 30s (600 ticks).
   * Existing effects with a strictly higher amplifier or > 600 ticks remaining
   * are never overwritten, and buffs fade naturally on exit (never stripped).
   */
  buffs: Object.freeze({
    enabled: true,
    refreshIntervalTicks: 400,
    durationTicks: 600,
    showParticles: false,
    effects: Object.freeze([
      Object.freeze({ id: "minecraft:speed", amplifier: 1 }),        // Speed II
      Object.freeze({ id: "minecraft:regeneration", amplifier: 0 }), // Regeneration I
      Object.freeze({ id: "minecraft:saturation", amplifier: 0 }),   // Saturation I
    ]),
  }),

  /**
   * 3-phase hotbar (`setActionBar`) status flow:
   *   Enter (`50` ticks / 2.5s) -> Inside distance (`Border: <dist>m`) -> Exit one-shot.
   * Note: If `java-saturation` is active simultaneously, temporary Actionbar
   * contention may occur until its separate JSON-UI remodel PR removes Actionbar
   * transport; set `hud.enabled: false` if you prefer to silence it meanwhile.
   */
  hud: Object.freeze({
    enabled: true,
    enterHoldTicks: 50,
    keepaliveTicks: 20,
  }),

  /**
   * Staggered 2-part join onboarding chat guide sent strictly on `initialSpawn`.
   */
  joinGuide: Object.freeze({
    enabled: true,
    firstDelayTicks: 30,
    secondDelayTicks: 70,
  }),

  /**
   * Visual boundary feedback:
   * - Primary paired PBR RP wall grid (`ishisp:border_marker`, 8-tick pulse, <= 24/player).
   * - Low-cost vanilla fallback (`minecraft:rising_border_dust_particle`, 12-tick pulse,
   *   <= 8/player) so clients skipping optional server RPs still see the border clearly.
   */
  visualBorder: Object.freeze({
    enabled: true,
    activationDistance: 16,
    particleId: "ishisp:border_marker",
    primaryIntervalTicks: 8,
    primaryMaxParticles: 24,
    primarySpacing: 2.0,
    primaryHalfSpan: 8,
    primaryRowOffsets: Object.freeze([1.0, 2.6]),
    dualFallbackEnabled: true,
    fallbackParticleId: "minecraft:rising_border_dust_particle",
    fallbackIntervalTicks: 12,
    fallbackMaxParticles: 8,
    fallbackSpacing: 4.0,
    fallbackHalfSpan: 8,
    fallbackRowOffsets: Object.freeze([1.6]),
  }),

  /**
   * Deny-message rate limiting.
   */
  guidance: Object.freeze({
    denyMessageCooldownTicks: 40,
  }),

  /**
   * Settings for `/sp:spawn` (safe return to Overworld spawn center).
   */
  spawn: Object.freeze({
    enabled: true,
    spawnCooldownSeconds: 30,
    protectedZoneOnly: true,
    chunkWaitTimeoutTicks: 80,
    spiralSearchRadius: 8,
  }),

  /**
   * Settings for local `/sp:unstuck` rescue (independent from `/sp:spawn` cooldown).
   */
  unstuck: Object.freeze({
    enabled: true,
    unstuckCooldownSeconds: 15,
    protectedZoneOnly: true,
    overworldSearchRadius: 16,
    netherSearchRadius: 12,
    netherMinY: 32,
    netherMaxY: 120,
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
