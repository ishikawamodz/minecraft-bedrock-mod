/**
 * Pure configuration constants, guard identifiers, and formatting helpers for
 * Server Optimizer (`ishiopt:`). Zero `@minecraft/server` runtime imports.
 */

export const PREFIX = "\u00a78[\u00a7bOpt\u00a78]\u00a7r";

export const GUARD_NAMES = Object.freeze([
  "piston",
  "explosion",
  "projectiles",
  "vehicles",
  "falling_blocks",
]);

export const GUARD_PROPERTY_KEYS = Object.freeze({
  piston: "ishiopt:guard_piston",
  explosion: "ishiopt:guard_explosion",
  projectiles: "ishiopt:guard_projectiles",
  vehicles: "ishiopt:guard_vehicles",
  falling_blocks: "ishiopt:guard_falling_blocks",
});

export const TPS_SAMPLE_TICKS = 20;
export const TPS_IDLE_RESET_MS = 5000;
export const TPS_MAX = 20.0;

export const PISTON_WINDOW_TICKS = 40;
export const PISTON_TRIP_THRESHOLD = 180;
export const PISTON_BLOCK_TYPES = new Set([
  "minecraft:piston",
  "minecraft:sticky_piston",
]);

export const EXPLOSION_WINDOW_TICKS = 20;
export const EXPLOSION_MAX_PER_WINDOW = 10;

export const SWEEP_INTERVAL_TICKS = 100;
export const ANCHOR_DEDUP_DISTANCE = 24;
export const SWEEP_SCAN_RADIUS = 64;

export const PROJECTILE_TYPES = Object.freeze([
  "minecraft:arrow",
  "minecraft:small_fireball",
  "minecraft:fireball",
]);
export const PROJECTILE_TYPE_SET = new Set(PROJECTILE_TYPES);
export const PROJECTILE_BUCKET_SIZE = 8;
export const PROJECTILE_BUCKET_CAP = 40;

export const VEHICLE_ALL_TYPES = Object.freeze([
  "minecraft:minecart",
  "minecraft:chest_minecart",
  "minecraft:hopper_minecart",
  "minecraft:tnt_minecart",
  "minecraft:command_block_minecart",
  "minecraft:boat",
  "minecraft:chest_boat",
]);
export const VEHICLE_ALL_TYPE_SET = new Set(VEHICLE_ALL_TYPES);
export const VEHICLE_CONTAINER_TYPES = new Set([
  "minecraft:chest_minecart",
  "minecraft:hopper_minecart",
  "minecraft:chest_boat",
]);
export const VEHICLE_TRIMMABLE_TYPES = new Set([
  "minecraft:minecart",
  "minecraft:boat",
]);
export const VEHICLE_BLOCK_CAP = 24;

export const FALLING_BLOCK_TYPE = "minecraft:falling_block";
export const FALLING_BLOCK_CHUNK_CAP = 64;

export const HOTSPOT_FLAG_THRESHOLD = 60;
export const HOTSPOT_TOP_COUNT = 5;
export const HOTSPOT_TOP_TYPES = 3;

export const OP_ALERT_COOLDOWN_MS = 30_000;

/**
 * Returns a fresh mutable guard-enable map with all 5 guards enabled.
 *
 * @returns {{ piston: boolean, explosion: boolean, projectiles: boolean, vehicles: boolean, falling_blocks: boolean }}
 */
export function createDefaultGuards() {
  return {
    piston: true,
    explosion: true,
    projectiles: true,
    vehicles: true,
    falling_blocks: true,
  };
}

/**
 * Returns a fresh mutable intervention counter map initialized to zero.
 *
 * @returns {{ piston: number, explosion: number, projectiles: number, vehicles: number, falling_blocks: number }}
 */
export function createDefaultCounters() {
  return {
    piston: 0,
    explosion: 0,
    projectiles: 0,
    vehicles: 0,
    falling_blocks: 0,
  };
}

/**
 * Normalizes and validates a user-supplied guard name for `/opt:toggle`.
 *
 * @param {unknown} raw
 * @returns {string | null}
 */
export function normalizeGuardName(raw) {
  if (typeof raw !== "string") {
    return null;
  }
  const normalized = raw.trim().toLowerCase();
  return GUARD_NAMES.includes(normalized) ? normalized : null;
}

/**
 * Formats a Bedrock dimension ID into a concise human-readable label.
 *
 * @param {string} dimId
 * @returns {string}
 */
export function formatDimensionName(dimId) {
  switch (dimId) {
    case "minecraft:overworld":
    case "overworld":
      return "Overworld";
    case "minecraft:nether":
    case "nether":
      return "Nether";
    case "minecraft:the_end":
    case "the_end":
      return "The End";
    default:
      return typeof dimId === "string" ? dimId.replace(/^minecraft:/, "") : "Unknown";
  }
}
