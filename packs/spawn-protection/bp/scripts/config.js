/**
 * Spawn Protection Configuration
 *
 * Edit values in this file to customize protected zone sizes, rolling buffs,
 * hotbar HUD, staggered join guide, visual border grid, cooldowns, and RTP bounds.
 *
 * All distances use square Chebyshev distance: max(|x - cx|, |z - cz|) <= radius.
 * Stable @minecraft/server >= 2.12.0 + @minecraft/server-ui 2.0.0; no experimental toggles or cheats required.
 */

export const PACK_VERSION = "1.3.0";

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
   * enabled protected zones (throttled on 20s border bounces unless missing a buff,
   * e.g. after drinking milk) and refreshed via a demand-driven global 20s (400-tick)
   * loop whenever remaining duration <= 420 ticks (21s) for 30s (600 ticks).
   * Existing effects with a strictly higher amplifier are never overwritten,
   * and buffs fade naturally on exit (never stripped).
   */
  buffs: Object.freeze({
    enabled: true,
    refreshIntervalTicks: 400,
    entryCooldownTicks: 400,
    refreshThresholdTicks: 420,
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
   * Delayed to 80 ticks (4.0s) and 120 ticks (6.0s, +2.0s apart).
   */
  joinGuide: Object.freeze({
    enabled: true,
    firstDelayTicks: 80,
    secondDelayTicks: 120,
  }),

  /**
   * Visual boundary feedback:
   * - Primary paired PBR RP wall grid (`ishisp:border_marker`, 20-tick pulse matching
   *   1.0s particle lifetime for zero strobe overlap, 12-block trigger distance,
   *   +/-14 @ 3.0 spacing x 3 vertical rows, <= 36/player).
   * - Optional vanilla fallback (`minecraft:rising_border_dust_particle`) disabled by
   *   default so rising/scaling dust never stacks on top of the calm RP border wall.
   */
  visualBorder: Object.freeze({
    enabled: true,
    viewDistance: 12,
    particleId: "ishisp:border_marker",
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
    netherSearchRadius: 8,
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

  /**
   * PvP protection inside enabled protected zones (can be toggled live via `/sp:toggle pvp`).
   */
  pvp: Object.freeze({
    enabled: true,
  }),

  /**
   * Automatic Adventure Mode enforcement for non-exempt players inside enabled protected zones
   * (can be toggled live via `/sp:toggle adventure_mode`).
   */
  adventureMode: Object.freeze({
    enabled: true,
  }),
});

/**
 * Returns a fresh mutable deep copy of the default Spawn Protection configuration
 * for live in-memory overrides persisted in `ishisp:config_v1`.
 */
export function createDefaultConfig() {
  return {
    dimensions: {
      "minecraft:overworld": {
        enabled: CONFIG.dimensions["minecraft:overworld"].enabled,
        radius: CONFIG.dimensions["minecraft:overworld"].radius,
        outerBuffer: CONFIG.dimensions["minecraft:overworld"].outerBuffer,
        centerOverride: null,
      },
      "minecraft:nether": {
        enabled: CONFIG.dimensions["minecraft:nether"].enabled,
        radius: CONFIG.dimensions["minecraft:nether"].radius,
        outerBuffer: CONFIG.dimensions["minecraft:nether"].outerBuffer,
        centerOverride: { ...CONFIG.dimensions["minecraft:nether"].centerOverride },
      },
      "minecraft:the_end": {
        enabled: CONFIG.dimensions["minecraft:the_end"].enabled,
        radius: CONFIG.dimensions["minecraft:the_end"].radius,
        outerBuffer: CONFIG.dimensions["minecraft:the_end"].outerBuffer,
        centerOverride: { ...CONFIG.dimensions["minecraft:the_end"].centerOverride },
      },
    },
    buffs: {
      ...CONFIG.buffs,
      effects: CONFIG.buffs.effects.map((e) => ({ ...e })),
    },
    hud: { ...CONFIG.hud },
    joinGuide: { ...CONFIG.joinGuide },
    visualBorder: {
      ...CONFIG.visualBorder,
      primaryRowOffsets: [...CONFIG.visualBorder.primaryRowOffsets],
      fallbackRowOffsets: [...CONFIG.visualBorder.fallbackRowOffsets],
    },
    guidance: { ...CONFIG.guidance },
    spawn: { ...CONFIG.spawn },
    unstuck: { ...CONFIG.unstuck },
    rtp: { ...CONFIG.rtp },
    hostileMobs: { ...CONFIG.hostileMobs },
    pvp: { ...CONFIG.pvp },
    adventureMode: { ...CONFIG.adventureMode },
  };
}
