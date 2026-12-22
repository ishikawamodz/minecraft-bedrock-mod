/**
 * Pure-Node balanced 3-tier particle reducer and zero-blend flipbook throttler
 * for official vanilla Bedrock 1.26.70.3 particle & flipbook JSONs.
 *
 * 3-Tier Particle Reduction:
 *   - `PRESERVED_SINGLE_CUE_IDS` (keep = 1.0 / 100%): rare one-shot gameplay, boss,
 *     and navigation telegraphs never coin-flip invisible.
 *   - `TIER_1_IDS` (keep = 0.25 / 75% cut): heavy spam & overdraw (block break/slide
 *     also hard-capped at 6 crumbs per block, item debris, non-preserved explosions,
 *     bubble columns, basic bubbles, rain/water splashes, falling leaves, portals,
 *     end chest, spore blossom, mycelium dust, fireflies, snowflakes, dust plume,
 *     white smoke).
 *   - Default Tier 2 (keep = 0.25 / 75% cut): standard gameplay particles (campfire
 *     smoke, flames, basic smoke, drips, potion/mob/arrow spells, redstone/falling
 *     dust, enchanting table, conduit, endrod, etc.).
 *   - `TIER_3_IDS` (keep = 0.50 / 50% cut): important multi-particle / repeated
 *     feedback cues (crits, heart, villager happy/angry, crop growth, note, wax,
 *     stunned, smash ground).
 *
 * Additional optimizations & safety invariants:
 *   - `LINGERING_LIFETIME_IDS` (campfire smoke & falling leaves): 0.75x `max_lifetime`
 *     applied BEFORE manual-emitter creation-time gating.
 *   - `emitter_rate_manual`: scales `max_particles` AND gates `max_lifetime` once at
 *     creation with a non-zero early-expire floor (0.0001) plus a zero-1-frame-flash
 *     billboard size guard (`variable.particle_lifetime <= 0.0002 ? 0 : (...)`), with
 *     zero per-frame `expiration_expression` overhead and skipping event-bearing emitters.
 *   - Strips bounce/slide voxel collisions ONLY when no active `events` and
 *     `expire_on_contact !== true`.
 *   - Keeps 100% authentic vanilla visuals on surviving particles untouched.
 */

export const TIER_1_KEEP_RATIO = 0.25;
export const TIER_2_KEEP_RATIO = 0.25;
export const TIER_3_KEEP_RATIO = 0.5;
export const PRESERVED_KEEP_RATIO = 1.0;

export const BLOCK_BURST_MAX_PARTICLES = 6;
export const LINGERING_LIFETIME_SCALE = 0.75;

export const EARLY_EXPIRE_LIFETIME = 0.0001;
export const EARLY_EXPIRE_THRESHOLD = 0.0002;

/**
 * Rare one-shot gameplay, boss, and navigation cues preserved at 100% (`keep = 1.0`).
 */
export const PRESERVED_SINGLE_CUE_IDS = new Set([
  "minecraft:totem_particle",
  "minecraft:totem_manual",
  "minecraft:shriek_particle",
  "minecraft:sonic_explosion",
  "minecraft:vibration_signal",
  "minecraft:warden_dig",
  "minecraft:trial_spawner_detection",
  "minecraft:trial_spawner_detection_ominous",
  "minecraft:vault_connection_particle",
  "minecraft:eye_of_ender_bubble_particle",
  "minecraft:eyeofender_death_explode_particle",
  "minecraft:knockback_roar_particle",
  "minecraft:breeze_wind_explosion_emitter",
  "minecraft:wind_explosion_emitter",
  "minecraft:camera_shoot_explosion",
  "minecraft:creaking_heart_trail",
]);

/**
 * Tier 1 — Heavy spam & overdraw emitters (`keep = 0.25` / 75% cut).
 */
export const TIER_1_IDS = new Set([
  // Block break & slide (also hard-capped to max 6 crumbs via CAPPED_BURST_IDS)
  "minecraft:block_destruct",
  "minecraft:block_slide",
  // Item break debris
  "minecraft:breaking_item_icon",
  "minecraft:breaking_item_terrain",
  // Non-preserved explosions
  "minecraft:cauldron_explosion_emitter",
  "minecraft:death_explosion_emitter",
  "minecraft:egg_destroy_emitter",
  "minecraft:misc_fire_vapor_particle",
  "minecraft:explosion_particle",
  "minecraft:explosion_manual",
  "minecraft:huge_explosion_lab_misc_emitter",
  "minecraft:huge_explosion_emitter",
  "minecraft:large_explosion",
  "minecraft:dragon_death_explosion_emitter",
  "minecraft:dragon_destroy_block",
  "minecraft:dragon_dying_explosion",
  // Bubble columns & basic bubbles
  "minecraft:bubble_column_bubble",
  "minecraft:bubble_column_down_particle",
  "minecraft:bubble_column_up_particle",
  "minecraft:basic_bubble_particle",
  "minecraft:basic_bubble_particle_manual",
  "minecraft:cauldron_bubble_particle",
  "minecraft:underwater_torch_particle",
  "minecraft:sponge_absorb_water_particle",
  "minecraft:squid_ink_bubble",
  "minecraft:nautilus_bubbles_particle",
  // Rain & water splashes
  "minecraft:rain_splash_particle",
  "minecraft:water_splash_particle",
  "minecraft:water_splash_particle_manual",
  "minecraft:cauldron_splash_particle",
  "minecraft:water_wake_particle",
  // Falling leaves
  "minecraft:cherry_leaves_particle",
  "minecraft:biome_tinted_leaves_particle",
  "minecraft:pale_oak_leaves_particle",
  "minecraft:red_poplar_leaves_particle",
  "minecraft:orange_poplar_leaves_particle",
  "minecraft:yellow_poplar_leaves_particle",
  // Portals & end chest
  "minecraft:basic_portal_particle",
  "minecraft:mob_portal",
  "minecraft:portal_directional",
  "minecraft:portal_east_west",
  "minecraft:portal_north_south",
  "minecraft:portal_reverse_particle",
  "minecraft:end_chest",
  // Ambient biome & smoke spam
  "minecraft:spore_blossom_ambient_particle",
  "minecraft:spore_blossom_shower_particle",
  "minecraft:mycelium_dust_particle",
  "minecraft:firefly_particle",
  "minecraft:snowflake_particle",
  "minecraft:dust_plume",
  "minecraft:white_smoke_particle",
]);

/**
 * Tier 3 — Important non-preserved multi-particle / repeated feedback cues (`keep = 0.50` / 50% cut).
 * Strictly disjoint from `PRESERVED_SINGLE_CUE_IDS` and `TIER_1_IDS`.
 */
export const TIER_3_IDS = new Set([
  "minecraft:critical_hit_emitter",
  "minecraft:magic_critical_hit_emitter",
  "minecraft:basic_crit_particle",
  "minecraft:heart_particle",
  "minecraft:villager_happy",
  "minecraft:villager_angry",
  "minecraft:crop_growth_emitter",
  "minecraft:crop_growth_area_emitter",
  "minecraft:note_particle",
  "minecraft:wax_particle",
  "minecraft:stunned_emitter",
  "minecraft:smash_ground_particle",
  "minecraft:smash_ground_particle_center",
]);

/**
 * Instant burst emitters hard-capped to `BLOCK_BURST_MAX_PARTICLES` (6 crumbs per block).
 */
export const CAPPED_BURST_IDS = new Set([
  "minecraft:block_destruct",
  "minecraft:block_slide",
]);

/**
 * Long-lived lingering emitters whose `max_lifetime` is trimmed by 0.75x BEFORE manual gating.
 */
export const LINGERING_LIFETIME_IDS = new Set([
  "minecraft:campfire_smoke_particle",
  "minecraft:campfire_tall_smoke_particle",
  "minecraft:cherry_leaves_particle",
  "minecraft:biome_tinted_leaves_particle",
  "minecraft:pale_oak_leaves_particle",
  "minecraft:red_poplar_leaves_particle",
  "minecraft:orange_poplar_leaves_particle",
  "minecraft:yellow_poplar_leaves_particle",
]);

/**
 * Hard upper caps on oversized `minecraft:emitter_rate_manual` `max_particles` pools
 * so large vanilla pools (e.g., 2000 falling leaves -> 500, 1000 bubble columns -> 250)
 * remain bounded while preserving authentic vanilla particle visuals.
 */
export const MANUAL_POOL_CAPS = Object.freeze({
  "minecraft:biome_tinted_leaves_particle": 60,
  "minecraft:cherry_leaves_particle": 60,
  "minecraft:pale_oak_leaves_particle": 60,
  "minecraft:red_poplar_leaves_particle": 60,
  "minecraft:orange_poplar_leaves_particle": 60,
  "minecraft:yellow_poplar_leaves_particle": 60,
  "minecraft:bubble_column_up_particle": 40,
  "minecraft:bubble_column_down_particle": 40,
  "minecraft:mob_portal": 40,
  "minecraft:spore_blossom_ambient_particle": 40,
});

/**
 * Exact vanilla 1.26.70.3 `atlas_tile` names for heavy flipbooks that receive
 * `ticks_per_frame` clamped to `[3, 40]` AND explicit `"blend_frames": false`.
 */
export const HEAVY_FLIPBOOK_TILES = new Set([
  "still_water_grey",
  "flowing_water_grey",
  "cauldron_water",
  "still_lava",
  "flowing_lava",
  "portal",
  "kelp_a",
  "kelp_b",
  "kelp_c",
  "kelp_d",
  "kelp_top",
  "kelp_top_bulb",
  "seagrass_short",
  "seagrass_tall_bot_a",
  "seagrass_tall_bot_b",
  "seagrass_tall_top_a",
  "seagrass_tall_top_b",
  "fire_0",
  "fire_1",
  "soul_fire_0",
  "soul_fire_1",
  "campfire_fire",
  "soul_campfire_fire",
  "magma",
  "bubble_column_outer",
  "bubble_column_up_top",
  "bubble_column_down_top",
  "bubble_column_mid",
]);

const NUMERIC_LITERAL_REGEX = /^\d+(?:\.\d+)?f?$/i;
const RETURN_WORD_REGEX = /\breturn\b/i;
const RETURN_WORD_GLOBAL_REGEX = /\breturn\b/gi;

/**
 * Resolves the balanced tier name and keep ratio for a vanilla particle identifier.
 *
 * @param {unknown} identifier
 * @returns {{ tier: "preserved" | "tier1" | "tier2" | "tier3", ratio: number }}
 */
export function resolveParticleTier(identifier) {
  if (typeof identifier === "string") {
    if (PRESERVED_SINGLE_CUE_IDS.has(identifier)) {
      return { tier: "preserved", ratio: PRESERVED_KEEP_RATIO };
    }
    if (TIER_1_IDS.has(identifier)) {
      return { tier: "tier1", ratio: TIER_1_KEEP_RATIO };
    }
    if (TIER_3_IDS.has(identifier)) {
      return { tier: "tier3", ratio: TIER_3_KEEP_RATIO };
    }
  }
  return { tier: "tier2", ratio: TIER_2_KEEP_RATIO };
}

/**
 * Parses a number or numeric literal string (including optional trailing `f`) into a finite number,
 * or returns null if the value is a Molang expression or non-numeric type.
 *
 * @param {unknown} value
 * @returns {number | null}
 */
function parseNumericLiteral(value) {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (NUMERIC_LITERAL_REGEX.test(trimmed)) {
      const parsed = Number(trimmed.replace(/f$/i, ""));
      return Number.isFinite(parsed) ? parsed : null;
    }
  }
  return null;
}

/**
 * Returns a single-expression Molang scalar or finite number string safe to embed inside
 * a ternary or parenthesized product, rejecting multi-statement or brace-scoped syntax.
 *
 * @param {unknown} value
 * @returns {string | null}
 */
function extractSingleExpr(value) {
  if (typeof value === "number") {
    return Number.isFinite(value) ? String(value) : null;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (
      trimmed.length === 0 ||
      trimmed.includes(";") ||
      trimmed.includes("{") ||
      trimmed.includes("}") ||
      RETURN_WORD_REGEX.test(trimmed)
    ) {
      return null;
    }
    return trimmed;
  }
  return null;
}

/**
 * Returns true when an event property (`creation_event`, `expiration_event`, or `timeline`)
 * is declared with a non-empty value.
 *
 * @param {unknown} value
 * @returns {boolean}
 */
function hasDeclaredEvent(value) {
  if (value === undefined || value === null) {
    return false;
  }
  if (typeof value === "string") {
    return value.trim().length > 0;
  }
  if (Array.isArray(value)) {
    return value.length > 0;
  }
  if (typeof value === "object") {
    return Object.keys(value).length > 0;
  }
  return Boolean(value);
}

/**
 * Scales a lingering emitter's `max_lifetime` by `scale` (default 0.75x) BEFORE any
 * manual-emitter ternary gating.
 * - Numeric literals (including `f`-suffixed strings) scale directly to 4 decimal places.
 * - Single-expression strings without `;`, `{`, `}`, or `return` wrap as `(<expr>) * 0.75`.
 * - Multi-statement or brace-scoped expressions are skipped untouched.
 *
 * @param {unknown} value
 * @param {number} [scale=LINGERING_LIFETIME_SCALE]
 * @returns {{ value: unknown, changed: boolean }}
 */
export function scaleLingeringLifetime(value, scale = LINGERING_LIFETIME_SCALE) {
  if (!Number.isFinite(scale) || scale <= 0 || scale === 1) {
    return { value, changed: false };
  }

  const numeric = parseNumericLiteral(value);
  if (numeric !== null) {
    if (numeric <= 0) {
      return { value, changed: false };
    }
    const scaled = Number((numeric * scale).toFixed(4));
    return { value: scaled, changed: scaled !== numeric };
  }

  const single = extractSingleExpr(value);
  if (single === null) {
    return { value, changed: false };
  }

  return { value: `(${single}) * ${scale}`, changed: true };
}

/**
 * Generates a creation-time probabilistic Molang expression for small integer
 * instant bursts (`n === 1` or `n === 2`) achieving exact expected `ratio` retention.
 *
 * @param {number} n
 * @param {number} [ratio=TIER_2_KEEP_RATIO]
 * @returns {string | null}
 */
export function probabilisticSmallInstant(n, ratio = TIER_2_KEEP_RATIO) {
  if (!Number.isInteger(n) || (n !== 1 && n !== 2)) {
    return null;
  }
  if (!Number.isFinite(ratio) || ratio <= 0 || ratio >= 1) {
    return null;
  }
  const prob =
    n === 1
      ? Number(Math.min(1, ratio).toFixed(2))
      : Number(Math.min(1, 2 * ratio).toFixed(2));
  return `math.random(0, 1) < ${prob} ? 1 : 0`;
}

/**
 * Gates a `minecraft:emitter_rate_manual` particle's `max_lifetime` once at
 * particle creation so `(1 - ratio)` of spawned particles expire immediately at
 * `EARLY_EXPIRE_LIFETIME` (0.0001 > 0, preventing divide-by-zero NaN) and renders
 * those culled particles at size 0x0 on frame 0 (zero 1-frame flash).
 *
 * Never adds `expiration_expression` (zero per-frame overhead on surviving particles)
 * and skips emitters that declare `creation_event`, `expiration_event`, or `timeline`.
 *
 * @param {Record<string, any>} components
 * @param {number} [ratio=TIER_2_KEEP_RATIO]
 * @returns {{ changed: boolean, sizeGuarded: boolean }}
 */
export function gateManualLifetime(components, ratio = TIER_2_KEEP_RATIO) {
  if (!components || typeof components !== "object" || Array.isArray(components)) {
    return { changed: false, sizeGuarded: false };
  }
  if (!Number.isFinite(ratio) || ratio <= 0 || ratio >= 1) {
    return { changed: false, sizeGuarded: false };
  }

  const particleLifetimeComp = components["minecraft:particle_lifetime_expression"];
  if (
    !particleLifetimeComp ||
    typeof particleLifetimeComp !== "object" ||
    Array.isArray(particleLifetimeComp) ||
    !("max_lifetime" in particleLifetimeComp)
  ) {
    return { changed: false, sizeGuarded: false };
  }

  const baseExpr = extractSingleExpr(particleLifetimeComp.max_lifetime);
  if (baseExpr === null) {
    return { changed: false, sizeGuarded: false };
  }

  const lifetimeEvents = components["minecraft:particle_lifetime_events"];
  if (lifetimeEvents && typeof lifetimeEvents === "object" && !Array.isArray(lifetimeEvents)) {
    if (
      hasDeclaredEvent(lifetimeEvents.creation_event) ||
      hasDeclaredEvent(lifetimeEvents.expiration_event) ||
      hasDeclaredEvent(lifetimeEvents.timeline)
    ) {
      return { changed: false, sizeGuarded: false };
    }
  }

  const prob = Number(Math.min(1, Math.max(0, ratio)).toFixed(2));
  particleLifetimeComp.max_lifetime = `math.random(0, 1) < ${prob} ? (${baseExpr}) : ${EARLY_EXPIRE_LIFETIME}`;

  let sizeGuarded = false;
  const billboard = components["minecraft:particle_appearance_billboard"];
  if (
    billboard &&
    typeof billboard === "object" &&
    !Array.isArray(billboard) &&
    Array.isArray(billboard.size) &&
    billboard.size.length === 2
  ) {
    const guardSizeEntry = (entry) => {
      const expr = extractSingleExpr(entry);
      if (expr !== null) {
        return `variable.particle_lifetime <= ${EARLY_EXPIRE_THRESHOLD} ? 0 : (${expr})`;
      }
      if (
        entry &&
        typeof entry === "object" &&
        !Array.isArray(entry) &&
        typeof entry.expression === "string"
      ) {
        const inner = extractSingleExpr(entry.expression);
        if (inner !== null) {
          return {
            ...entry,
            expression: `variable.particle_lifetime <= ${EARLY_EXPIRE_THRESHOLD} ? 0 : (${inner})`,
          };
        }
      }
      return null;
    };
    const sx = guardSizeEntry(billboard.size[0]);
    const sy = guardSizeEntry(billboard.size[1]);
    if (sx !== null && sy !== null) {
      billboard.size = [sx, sy];
      sizeGuarded = true;
    }
  }

  return { changed: true, sizeGuarded };
}

/**
 * Scales a Bedrock particle scalar (number, numeric string, or Molang expression)
 * by `ratio` while respecting minimum floors, optional `maxCap`, optional probabilistic
 * fractional rounding for dynamic instant counts, and safe multi-statement Molang rewriting.
 *
 * @param {unknown} value
 * @param {{
 *   ratio?: number,
 *   minFloor?: number,
 *   maxCap?: number,
 *   roundToInt?: boolean,
 *   probabilistic?: boolean,
 *   tempVar?: string,
 *   minInputToScale?: number,
 * }} [options]
 * @returns {{ value: unknown, changed: boolean }}
 */
export function scaleMolangScalar(
  value,
  {
    ratio = TIER_2_KEEP_RATIO,
    minFloor = 1,
    maxCap = undefined,
    roundToInt = true,
    probabilistic = false,
    tempVar = "temp.rv_n",
    minInputToScale = 2,
  } = {},
) {
  const hasCap = typeof maxCap === "number" && Number.isFinite(maxCap) && maxCap >= minFloor;
  if (!Number.isFinite(ratio) || ratio <= 0 || (ratio >= 1 && !hasCap)) {
    return { value, changed: false };
  }

  const applyNumeric = (n) => {
    let next;
    if (roundToInt) {
      next = Math.max(minFloor, Math.round(n * ratio));
    } else if (minFloor > 0) {
      next = Number(Math.max(minFloor, n * ratio).toFixed(2));
    } else {
      const scaled = Number((n * ratio).toFixed(2));
      next = n > 0 ? Math.max(0.01, scaled) : 0;
    }
    if (hasCap) {
      next = Math.min(maxCap, next);
    }
    return next;
  };

  if (typeof value === "number") {
    if (!Number.isFinite(value) || value <= minInputToScale) {
      return { value, changed: false };
    }
    const next = applyNumeric(value);
    return { value: next, changed: next !== value };
  }

  if (typeof value !== "string") {
    return { value, changed: false };
  }

  const trimmedRaw = value.trim();
  if (NUMERIC_LITERAL_REGEX.test(trimmedRaw)) {
    const n = Number(trimmedRaw.replace(/f$/i, ""));
    if (!Number.isFinite(n) || n <= minInputToScale) {
      return { value: n, changed: false };
    }
    const next = applyNumeric(n);
    return { value: next, changed: next !== n };
  }

  const expr = trimmedRaw.replace(/;+\s*$/, "").trim();
  if (expr.length === 0) {
    return { value, changed: false };
  }

  const wrapScaled = (rhs) => {
    if (probabilistic && roundToInt) {
      const rounded = `math.floor(${tempVar}) + (math.random(0, 1) < (${tempVar} - math.floor(${tempVar})) ? 1 : 0)`;
      const bounded = hasCap ? `math.min(${maxCap}, ${rounded})` : rounded;
      return `${tempVar} = (${rhs}) * ${ratio}; return ${tempVar} > 0 ? ${bounded} : 0;`;
    }
    if (roundToInt) {
      const floored = `math.max(${minFloor}, math.round(${tempVar} * ${ratio}))`;
      const bounded = hasCap ? `math.min(${maxCap}, ${floored})` : floored;
      return `${tempVar} = (${rhs}); return ${tempVar} > 0 ? ${bounded} : 0;`;
    }
    const scaled =
      minFloor > 0
        ? `math.max(math.min(${tempVar}, ${minFloor}), ${tempVar} * ${ratio})`
        : `${tempVar} * ${ratio}`;
    const bounded = hasCap ? `math.min(${maxCap}, ${scaled})` : scaled;
    return `${tempVar} = (${rhs}); return ${tempVar} > 0 ? ${bounded} : 0;`;
  };

  // Single-expression Molang (no semicolons and no `return` keyword)
  if (!expr.includes(";") && !RETURN_WORD_REGEX.test(expr)) {
    return { value: wrapScaled(expr), changed: true };
  }

  // Multi-statement Molang: rewrite ONLY if there is exactly one `return` and it starts the final statement
  const returnMatches = expr.match(RETURN_WORD_GLOBAL_REGEX);
  if (!returnMatches || returnMatches.length !== 1) {
    return { value, changed: false };
  }

  const statements = expr
    .split(";")
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  if (statements.length === 0) {
    return { value, changed: false };
  }

  const lastStmt = statements[statements.length - 1];
  if (!/^return\b/i.test(lastStmt)) {
    return { value, changed: false };
  }

  const rhs = lastStmt.replace(/^return\s*/i, "").trim();
  if (rhs.length === 0) {
    return { value, changed: false };
  }

  const prefix = statements.slice(0, -1).join("; ");
  const scaledTail = wrapScaled(rhs);
  const next = prefix.length > 0 ? `${prefix}; ${scaledTail}` : scaledTail;
  return { value: next, changed: true };
}

/**
 * Returns true ONLY when a `minecraft:particle_motion_collision` component represents
 * expensive bounce/slide voxel collision with NO active `events` (absent or empty `[]`)
 * and `expire_on_contact !== true`.
 *
 * @param {unknown} collisionComp
 * @returns {boolean}
 */
export function shouldStripCollision(collisionComp) {
  if (!collisionComp || typeof collisionComp !== "object" || Array.isArray(collisionComp)) {
    return false;
  }
  const comp = /** @type {{ events?: unknown, expire_on_contact?: unknown }} */ (collisionComp);
  if (comp.expire_on_contact === true) {
    return false;
  }
  if ("events" in comp && comp.events !== undefined) {
    if (Array.isArray(comp.events)) {
      if (comp.events.length > 0) {
        return false;
      }
    } else if (comp.events && typeof comp.events === "object") {
      if (Object.keys(comp.events).length > 0) {
        return false;
      }
    } else if (comp.events !== null) {
      return false;
    }
  }
  return true;
}

/**
 * Deep-clones a vanilla particle document and reduces emitted particle count using the
 * balanced 3-tier ratio (or an optional explicit `ratioOverride`), applies probabilistic
 * fractional rounding on dynamic instant bursts (plus the 6-crumb cap on `CAPPED_BURST_IDS`),
 * trims lingering `max_lifetime` by 0.75x on `LINGERING_LIFETIME_IDS` BEFORE manual-emitter
 * gating, enforces `MANUAL_POOL_CAPS` on oversized manual pools, removes the 1.0 floor on
 * slow steady `spawn_rate` emitters, and strips non-contact-expiring bounce/slide collisions.
 * Never mutates UV, flipbook, tinting, lighting, motion, shape, material, or texture.
 *
 * @param {Record<string, any>} particleDoc
 * @param {number} [ratioOverride]
 * @returns {{
 *   doc: Record<string, any>,
 *   changed: boolean,
 *   collisionStripped: boolean,
 *   scaledFields: string[],
 *   tier: "preserved" | "tier1" | "tier2" | "tier3",
 *   ratio: number,
 * }}
 */
export function reduceVanillaParticle(particleDoc, ratioOverride = undefined) {
  const doc = structuredClone(particleDoc);
  const identifier = doc?.particle_effect?.description?.identifier;
  const resolved = resolveParticleTier(identifier);
  const ratio = ratioOverride === undefined ? resolved.ratio : ratioOverride;
  const tier = resolved.tier;
  const isPreservedCue = tier === "preserved" && ratioOverride === undefined;

  const comps = doc?.particle_effect?.components;
  if (!comps || typeof comps !== "object" || Array.isArray(comps)) {
    return { doc, changed: false, collisionStripped: false, scaledFields: [], tier, ratio };
  }

  let changed = false;
  let collisionStripped = false;
  const scaledFields = [];

  // 0. Lingering lifetime trim (0.75x) BEFORE manual-emitter gating
  const isLingering =
    typeof identifier === "string" && LINGERING_LIFETIME_IDS.has(identifier);
  if (isLingering) {
    const lifetimeComp = comps["minecraft:particle_lifetime_expression"];
    if (
      lifetimeComp &&
      typeof lifetimeComp === "object" &&
      !Array.isArray(lifetimeComp) &&
      "max_lifetime" in lifetimeComp
    ) {
      const trimmed = scaleLingeringLifetime(lifetimeComp.max_lifetime, LINGERING_LIFETIME_SCALE);
      if (trimmed.changed) {
        lifetimeComp.max_lifetime = trimmed.value;
        changed = true;
        scaledFields.push("minecraft:particle_lifetime_expression.max_lifetime(lingering)");
      }
    }
  }

  if (!isPreservedCue && ratio < 1) {
    const burstCap =
      typeof identifier === "string" && CAPPED_BURST_IDS.has(identifier)
        ? BLOCK_BURST_MAX_PARTICLES
        : undefined;
    const manualPoolCap =
      typeof identifier === "string" && identifier in MANUAL_POOL_CAPS
        ? MANUAL_POOL_CAPS[identifier]
        : undefined;

    // 1. Instant emitter: probabilistic emission for 1/2-particle clutter, probabilistic
    // fractional rounding for dynamic Molang expressions, and numeric scaling for >= 3
    const instant = comps["minecraft:emitter_rate_instant"];
    if (instant && typeof instant === "object" && !Array.isArray(instant) && "num_particles" in instant) {
      const rawNum = parseNumericLiteral(instant.num_particles);
      if (rawNum === 1 || rawNum === 2) {
        const probExpr = probabilisticSmallInstant(rawNum, ratio);
        if (probExpr !== null) {
          instant.num_particles = probExpr;
          changed = true;
          scaledFields.push("minecraft:emitter_rate_instant.num_particles");
        }
      } else {
        const res = scaleMolangScalar(instant.num_particles, {
          ratio,
          minFloor: 1,
          maxCap: burstCap,
          minInputToScale: 2,
          roundToInt: true,
          probabilistic: true,
          tempVar: "temp.rv_s",
        });
        if (res.changed) {
          instant.num_particles = res.value;
          changed = true;
          scaledFields.push("minecraft:emitter_rate_instant.num_particles");
        }
      }
    }

    // 2. Steady emitter: scale max_particles and spawn_rate without a 1.0 floor on slow rates
    const steady = comps["minecraft:emitter_rate_steady"];
    if (steady && typeof steady === "object" && !Array.isArray(steady)) {
      const rawMaxNum = "max_particles" in steady ? parseNumericLiteral(steady.max_particles) : null;
      const skipSpawnRate = rawMaxNum !== null && rawMaxNum <= 2;

      if ("max_particles" in steady) {
        const res = scaleMolangScalar(steady.max_particles, {
          ratio,
          minFloor: 2,
          minInputToScale: 2,
          roundToInt: true,
          tempVar: "temp.rv_m",
        });
        if (res.changed) {
          steady.max_particles = res.value;
          changed = true;
          scaledFields.push("minecraft:emitter_rate_steady.max_particles");
        }
      }

      if ("spawn_rate" in steady && !skipSpawnRate) {
        const res = scaleMolangScalar(steady.spawn_rate, {
          ratio,
          minFloor: 0,
          minInputToScale: 0,
          roundToInt: false,
          tempVar: "temp.rv_r",
        });
        if (res.changed) {
          steady.spawn_rate = res.value;
          changed = true;
          scaledFields.push("minecraft:emitter_rate_steady.spawn_rate");
        }
      }
    }

    // 3. Manual emitter: scale max_particles (respecting MANUAL_POOL_CAPS) AND gate creation-time max_lifetime
    const manual = comps["minecraft:emitter_rate_manual"];
    if (manual && typeof manual === "object" && !Array.isArray(manual)) {
      if ("max_particles" in manual) {
        const res = scaleMolangScalar(manual.max_particles, {
          ratio,
          minFloor: 2,
          maxCap: manualPoolCap,
          minInputToScale: 2,
          roundToInt: true,
          tempVar: "temp.rv_m",
        });
        if (res.changed) {
          manual.max_particles = res.value;
          changed = true;
          scaledFields.push("minecraft:emitter_rate_manual.max_particles");
        }
      }

      const gateRes = gateManualLifetime(comps, ratio);
      if (gateRes.changed) {
        changed = true;
        scaledFields.push("minecraft:particle_lifetime_expression.max_lifetime");
        if (gateRes.sizeGuarded) {
          scaledFields.push("minecraft:particle_appearance_billboard.size");
        }
      }
    }
  }

  // 4. Strip bounce/slide voxel collisions only when no events and expire_on_contact !== true
  if ("minecraft:particle_motion_collision" in comps) {
    if (shouldStripCollision(comps["minecraft:particle_motion_collision"])) {
      delete comps["minecraft:particle_motion_collision"];
      collisionStripped = true;
      changed = true;
    }
  }

  return { doc, changed, collisionStripped, scaledFields, tier, ratio };
}

/**
 * Pure flipbook animation throttler for Mojang's official `flipbook_textures.json`.
 * - Heavy tiles (`HEAVY_FLIPBOOK_TILES`): `ticks_per_frame = clamp(round(base * 2.5), 3, 40)`
 *   AND explicitly sets `"blend_frames": false`.
 * - All other tiles: `ticks_per_frame = clamp(round(base * 2.5), 2, 40)` while preserving
 *   vanilla `blend_frames` and all other metadata verbatim.
 *
 * @param {Array<Record<string, any>>} flipbooks
 * @param {number} [multiplier=2.5]
 * @param {number} [maxTicks=40]
 * @returns {Array<Record<string, any>>}
 */
export function scaleFlipbookTextures(flipbooks, multiplier = 2.5, maxTicks = 40) {
  if (!Array.isArray(flipbooks)) {
    throw new TypeError("scaleFlipbookTextures expects an array of flipbook entries");
  }
  return flipbooks.map((entry) => {
    const cloned = structuredClone(entry);
    const baseTicks = entry?.ticks_per_frame ?? 1;
    const isHeavy =
      typeof entry?.atlas_tile === "string" && HEAVY_FLIPBOOK_TILES.has(entry.atlas_tile);
    const minTicks = isHeavy ? 3 : 2;
    cloned.ticks_per_frame = Math.min(maxTicks, Math.max(minTicks, Math.round(baseTicks * multiplier)));
    if (isHeavy) {
      cloned.blend_frames = false;
    }
    return cloned;
  });
}
