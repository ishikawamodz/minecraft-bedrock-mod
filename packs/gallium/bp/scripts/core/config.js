/**
 * Pure configuration constants, guard identifiers, and formatting helpers for
 * Gallium (`ishiga:`). Zero `@minecraft/server` runtime imports.
 */

export const PACK_VERSION = "1.3.0";

export const PREFIX = "\u00a78[\u00a7bGallium\u00a78]\u00a7r";

export const GUARD_NAMES = Object.freeze([
  "piston",
  "explosion",
  "projectiles",
  "vehicles",
  "falling_blocks",
]);

export const GUARD_PROPERTY_KEYS = Object.freeze({
  piston: "ishiga:guard_piston",
  explosion: "ishiga:guard_explosion",
  projectiles: "ishiga:guard_projectiles",
  vehicles: "ishiga:guard_vehicles",
  falling_blocks: "ishiga:guard_falling_blocks",
});

export const SUBSYSTEM_NAMES = Object.freeze([
  "culling",
  "items",
  "xp",
  "fog",
]);

export const SUBSYSTEM_PROPERTY_KEYS = Object.freeze({
  culling: "ishiga:sub_culling",
  items: "ishiga:sub_items",
  xp: "ishiga:sub_xp",
  fog: "ishiga:sub_fog",
});

export const CROWD_CAP_PROPERTY_KEY = "ishiga:crowd_cap";

export const TOGGLE_TARGET_NAMES = Object.freeze([
  ...GUARD_NAMES,
  ...SUBSYSTEM_NAMES,
]);

export const GA_TOGGLE_TARGET_ENUM = Object.freeze([
  ...SUBSYSTEM_NAMES,
  ...GUARD_NAMES,
]);

export const GA_HELP_TOPICS = Object.freeze([
  "tps",
  "gui",
  "status",
  "culling",
  "hotspots",
  "toggle",
  "crowd",
]);

export const LEGACY_PRESET_PROPERTY = "rvperf:preset";
export const LEGACY_BASE_RTS_PROPERTY = "rvperf:base_rts";

export const FOG_USER_ID = "ishiga_clear_fog";
export const LEGACY_FOG_USER_ID = "ishirv_clear_fog";

/** @type {Readonly<Record<string, string>>} */
export const DIMENSION_FOG_MAP = Object.freeze({
  "minecraft:overworld": "ishiga:clearer_overworld",
  "minecraft:nether": "ishiga:clearer_nether",
  "minecraft:the_end": "ishiga:clearer_end",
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

export const ARMOR_STAND_TYPE = "minecraft:armor_stand";
export const ARMOR_STAND_BLOCK_CAP = 16;

export const FALLING_BLOCK_TYPE = "minecraft:falling_block";
export const FALLING_BLOCK_CHUNK_CAP = 64;

export const HOTSPOT_FLAG_THRESHOLD = 60;
export const HOTSPOT_TOP_COUNT = 5;
export const HOTSPOT_TOP_TYPES = 3;

export const OP_ALERT_COOLDOWN_MS = 30_000;

export const ITEM_PACK_CONFIG = Object.freeze({
  calmIntervalTicks: 120,
  busyIntervalTicks: 40,
  busyThreshold: 48,
  minItems: 16,
  scanRadius: 48,
  cellSize: 4,
  playerSafeRadius: 4,
  sliceSize: 24,
  maxBucket: 64,
});

export const XP_CLUMP_CONFIG = Object.freeze({
  calmIntervalTicks: 80,
  busyIntervalTicks: 30,
  busyThreshold: 32,
  minOrbs: 12,
  scanRadius: 32,
  cellSize: 3,
  playerSafeRadius: 8,
  minClumpDistance: 0.5,
  maxClumpDistance: 4,
  maxMovedPerPass: 24,
  cooldownTicks: 40,
  sliceSize: 24,
  maxBucket: 48,
});

export function createDefaultGuards() {
  return {
    piston: true,
    explosion: true,
    projectiles: true,
    vehicles: true,
    falling_blocks: true,
  };
}

export function createDefaultCounters() {
  return {
    piston: 0,
    explosion: 0,
    projectiles: 0,
    vehicles: 0,
    falling_blocks: 0,
  };
}

export function createDefaultSubsystems() {
  return {
    culling: true,
    items: true,
    xp: true,
    fog: true,
  };
}

export function normalizeGuardName(raw) {
  if (typeof raw !== "string") {
    return null;
  }
  const normalized = raw.trim().toLowerCase();
  return GUARD_NAMES.includes(normalized) ? normalized : null;
}

export function normalizeSubsystemName(raw) {
  if (typeof raw !== "string") {
    return null;
  }
  const normalized = raw.trim().toLowerCase();
  return SUBSYSTEM_NAMES.includes(normalized) ? normalized : null;
}

export function normalizeToggleTarget(raw) {
  const guard = normalizeGuardName(raw);
  if (guard) {
    return { kind: "guard", name: guard };
  }
  const subsystem = normalizeSubsystemName(raw);
  if (subsystem) {
    return { kind: "subsystem", name: subsystem };
  }
  return null;
}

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
