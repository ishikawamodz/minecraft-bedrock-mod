import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
  BLOCK_BURST_MAX_PARTICLES,
  CAPPED_BURST_IDS,
  EARLY_EXPIRE_LIFETIME,
  EARLY_EXPIRE_THRESHOLD,
  HEAVY_FLIPBOOK_TILES,
  LINGERING_LIFETIME_IDS,
  LINGERING_LIFETIME_SCALE,
  MANUAL_POOL_CAPS,
  PRESERVED_KEEP_RATIO,
  PRESERVED_SINGLE_CUE_IDS,
  TIER_1_IDS,
  TIER_1_KEEP_RATIO,
  TIER_2_KEEP_RATIO,
  TIER_3_IDS,
  TIER_3_KEEP_RATIO,
  gateManualLifetime,
  probabilisticSmallInstant,
  reduceVanillaParticle,
  resolveParticleTier,
  scaleFlipbookTextures,
  scaleLingeringLifetime,
  scaleMolangScalar,
  shouldStripCollision,
} from "../../tools/lib/particleScaler.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SCALER_SOURCE_PATH = path.resolve(__dirname, "../../tools/lib/particleScaler.mjs");

describe("tools/lib/particleScaler.mjs — 3-tier constants, disjoint sets & scaleMolangScalar", () => {
  it("exports balanced 3-tier constants with zero legacy hardcoded 0.3 in particleScaler.mjs", () => {
    assert.equal(TIER_1_KEEP_RATIO, 0.15);
    assert.equal(TIER_2_KEEP_RATIO, 0.25);
    assert.equal(TIER_3_KEEP_RATIO, 0.5);
    assert.equal(PRESERVED_KEEP_RATIO, 1.0);
    assert.equal(BLOCK_BURST_MAX_PARTICLES, 6);
    assert.equal(LINGERING_LIFETIME_SCALE, 0.75);
    assert.equal(EARLY_EXPIRE_LIFETIME, 0.0001);
    assert.equal(EARLY_EXPIRE_THRESHOLD, 0.0002);
    assert.ok(EARLY_EXPIRE_LIFETIME > 0);
    assert.ok(EARLY_EXPIRE_THRESHOLD > EARLY_EXPIRE_LIFETIME);
    assert.equal(MANUAL_POOL_CAPS["minecraft:cherry_leaves_particle"], 60);
    assert.equal(MANUAL_POOL_CAPS["minecraft:biome_tinted_leaves_particle"], 60);
    assert.equal(MANUAL_POOL_CAPS["minecraft:bubble_column_up_particle"], 40);
    assert.equal(MANUAL_POOL_CAPS["minecraft:bubble_column_down_particle"], 40);
    assert.equal(MANUAL_POOL_CAPS["minecraft:mob_portal"], 40);
    assert.equal(MANUAL_POOL_CAPS["minecraft:spore_blossom_ambient_particle"], 40);

    const src = fs.readFileSync(SCALER_SOURCE_PATH, "utf8");
    assert.equal(/\b0\.3\b/.test(src), false, "particleScaler.mjs must not contain hardcoded 0.3");
  });

  it("enforces pairwise disjoint PRESERVED_SINGLE_CUE_IDS, TIER_1_IDS, and TIER_3_IDS and routes campfire smoke to Tier 2", () => {
    for (const id of PRESERVED_SINGLE_CUE_IDS) {
      assert.equal(TIER_1_IDS.has(id), false, `overlap PRESERVED & TIER_1: ${id}`);
      assert.equal(TIER_3_IDS.has(id), false, `overlap PRESERVED & TIER_3: ${id}`);
      assert.deepEqual(resolveParticleTier(id), { tier: "preserved", ratio: 1.0 });
    }
    for (const id of TIER_1_IDS) {
      assert.equal(TIER_3_IDS.has(id), false, `overlap TIER_1 & TIER_3: ${id}`);
      assert.deepEqual(resolveParticleTier(id), { tier: "tier1", ratio: 0.15 });
    }
    for (const id of TIER_3_IDS) {
      assert.deepEqual(resolveParticleTier(id), { tier: "tier3", ratio: 0.5 });
    }

    // Campfire smoke intentionally stays in Tier 2 (0.25) so campfires stay clearly lit
    assert.deepEqual(resolveParticleTier("minecraft:campfire_smoke_particle"), { tier: "tier2", ratio: 0.25 });
    assert.deepEqual(resolveParticleTier("minecraft:campfire_tall_smoke_particle"), { tier: "tier2", ratio: 0.25 });
    assert.deepEqual(resolveParticleTier("minecraft:basic_flame_particle"), { tier: "tier2", ratio: 0.25 });
    assert.deepEqual(resolveParticleTier(undefined), { tier: "tier2", ratio: 0.25 });

    // Capped burst IDs are Tier 1
    assert.equal(CAPPED_BURST_IDS.has("minecraft:block_destruct"), true);
    assert.equal(CAPPED_BURST_IDS.has("minecraft:block_slide"), true);
    assert.equal(CAPPED_BURST_IDS.size, 2);

    // Lingering lifetime IDs cover campfire smoke + all 6 falling leaf emitters
    for (const id of [
      "minecraft:campfire_smoke_particle",
      "minecraft:campfire_tall_smoke_particle",
      "minecraft:cherry_leaves_particle",
      "minecraft:biome_tinted_leaves_particle",
      "minecraft:pale_oak_leaves_particle",
      "minecraft:red_poplar_leaves_particle",
      "minecraft:orange_poplar_leaves_particle",
      "minecraft:yellow_poplar_leaves_particle",
    ]) {
      assert.equal(LINGERING_LIFETIME_IDS.has(id), true, `missing lingering ID ${id}`);
    }
  });

  it("scales finite numbers, f-suffixed strings, and Molang expressions with floors, probabilistic rounding, and optional maxCap", () => {
    // Default ratio = TIER_2_KEEP_RATIO (0.25)
    assert.deepEqual(scaleMolangScalar(100), { value: 25, changed: true });
    assert.deepEqual(scaleMolangScalar(20), { value: 5, changed: true });
    assert.deepEqual(scaleMolangScalar(100, { ratio: 0.15 }), { value: 15, changed: true });
    assert.deepEqual(scaleMolangScalar(100, { ratio: 0.5 }), { value: 50, changed: true });
    assert.deepEqual(scaleMolangScalar(100, { ratio: 1.0 }), { value: 100, changed: false });
    assert.deepEqual(scaleMolangScalar(100, { ratio: 0.15, maxCap: 6 }), { value: 6, changed: true });
    assert.deepEqual(scaleMolangScalar(3, { minFloor: 1, minInputToScale: 2 }), {
      value: 1,
      changed: true,
    });
    assert.deepEqual(scaleMolangScalar(2, { minFloor: 1, minInputToScale: 2 }), {
      value: 2,
      changed: false,
    });
    assert.deepEqual(scaleMolangScalar(0), { value: 0, changed: false });
    assert.deepEqual(scaleMolangScalar(Number.NaN), { value: Number.NaN, changed: false });

    // Non-rounded float scaling (spawn_rate) with and without 1.0 floor
    assert.deepEqual(
      scaleMolangScalar(31, { minFloor: 0, minInputToScale: 0, roundToInt: false }),
      { value: 7.75, changed: true },
    );
    assert.deepEqual(
      scaleMolangScalar(3, { ratio: 0.15, minFloor: 0, minInputToScale: 0, roundToInt: false }),
      { value: 0.45, changed: true },
    );
    assert.deepEqual(
      scaleMolangScalar(2, { minFloor: 1, minInputToScale: 1, roundToInt: false }),
      { value: 1, changed: true },
    );

    // f-suffixed Bedrock floats
    assert.deepEqual(scaleMolangScalar("100.0f"), { value: 25, changed: true });
    assert.deepEqual(scaleMolangScalar(" 40F ", { ratio: 0.5 }), { value: 20, changed: true });

    // Probabilistic fractional rounding with maxCap (block_destruct / block_slide)
    const probCapped = scaleMolangScalar("variable.emitter_particles_count", {
      ratio: 0.15,
      minFloor: 1,
      maxCap: 6,
      roundToInt: true,
      probabilistic: true,
      tempVar: "temp.rv_s",
    });
    assert.equal(probCapped.changed, true);
    assert.equal(
      probCapped.value,
      "temp.rv_s = (variable.emitter_particles_count) * 0.15; return temp.rv_s > 0 ? math.min(6, math.floor(temp.rv_s) + (math.random(0, 1) < (temp.rv_s - math.floor(temp.rv_s)) ? 1 : 0)) : 0;",
    );

    // Evaluate generated probabilistic expression for n = 0, n = 1, and n = 64
    const evalProb = (expr, count, randVal) => {
      const temp = {};
      const variable = { emitter_particles_count: count };
      const math = {
        min: Math.min,
        floor: Math.floor,
        random: () => randVal,
      };
      return new Function("temp", "variable", "math", expr)(temp, variable, math);
    };
    assert.equal(evalProb(probCapped.value, 0, 0.0), 0);
    assert.equal(evalProb(probCapped.value, 0, 0.99), 0);
    // n = 1 -> scaled 0.15 -> returns 1 only when random < 0.15 (85% cut!)
    assert.equal(evalProb(probCapped.value, 1, 0.05), 1);
    assert.equal(evalProb(probCapped.value, 1, 0.149), 1);
    assert.equal(evalProb(probCapped.value, 1, 0.15), 0);
    assert.equal(evalProb(probCapped.value, 1, 0.99), 0);
    // n = 64 -> scaled 9.6 -> capped cleanly at 6
    assert.equal(evalProb(probCapped.value, 64, 0.0), 6);
    assert.equal(evalProb(probCapped.value, 64, 0.99), 6);

    const intRes = scaleMolangScalar("variable.particle_count ?? 48.0;", {
      ratio: 0.5,
      minFloor: 2,
      roundToInt: true,
      tempVar: "temp.rv_m",
    });
    assert.equal(intRes.changed, true);
    assert.equal(
      intRes.value,
      "temp.rv_m = (variable.particle_count ?? 48.0); return temp.rv_m > 0 ? math.max(2, math.round(temp.rv_m * 0.5)) : 0;",
    );

    // Dynamic steady spawn_rate with minFloor = 0 has NO 1.0 floor
    const floatNoFloor = scaleMolangScalar("Math.random(1, 4)", {
      ratio: 0.25,
      minFloor: 0,
      minInputToScale: 0,
      roundToInt: false,
      tempVar: "temp.rv_r",
    });
    assert.equal(floatNoFloor.changed, true);
    assert.equal(
      floatNoFloor.value,
      "temp.rv_r = (Math.random(1, 4)); return temp.rv_r > 0 ? temp.rv_r * 0.25 : 0;",
    );

    const multiOk = scaleMolangScalar(
      "t.base = Math.random(10, 20); return t.base + 5;",
      { ratio: 0.25, minFloor: 1, roundToInt: true, tempVar: "temp.rv_n" },
    );
    assert.equal(multiOk.changed, true);
    assert.equal(
      multiOk.value,
      "t.base = Math.random(10, 20); temp.rv_n = (t.base + 5); return temp.rv_n > 0 ? math.max(1, math.round(temp.rv_n * 0.25)) : 0;",
    );

    // Unsafe multi-statement forms -> skip cleanly
    assert.deepEqual(scaleMolangScalar("t.x > 0 ? { return 10; }; return 20;"), {
      value: "t.x > 0 ? { return 10; }; return 20;",
      changed: false,
    });
    assert.deepEqual(scaleMolangScalar("t.x = 5; t.y = t.x * 2;"), {
      value: "t.x = 5; t.y = t.x * 2;",
      changed: false,
    });
  });

  it("probabilisticSmallInstant emits exact tier probabilities and returns null for ratio >= 1", () => {
    assert.equal(probabilisticSmallInstant(1, 0.15), "math.random(0, 1) < 0.15 ? 1 : 0");
    assert.equal(probabilisticSmallInstant(1, 0.25), "math.random(0, 1) < 0.25 ? 1 : 0");
    assert.equal(probabilisticSmallInstant(2, 0.25), "math.random(0, 1) < 0.5 ? 1 : 0");
    assert.equal(probabilisticSmallInstant(1, 0.5), "math.random(0, 1) < 0.5 ? 1 : 0");
    assert.equal(probabilisticSmallInstant(1, 1.0), null);
    assert.equal(probabilisticSmallInstant(3, 0.25), null);
    assert.equal(probabilisticSmallInstant(0, 0.25), null);
  });
});

describe("tools/lib/particleScaler.mjs — scaleLingeringLifetime & gateManualLifetime", () => {
  it("scales numeric and single-expression lingering lifetimes by 0.75x and skips ';', '{', '}' expressions", () => {
    assert.deepEqual(scaleLingeringLifetime(5), { value: 3.75, changed: true });
    assert.deepEqual(scaleLingeringLifetime(9), { value: 6.75, changed: true });
    assert.deepEqual(scaleLingeringLifetime(15), { value: 11.25, changed: true });
    assert.deepEqual(scaleLingeringLifetime("15.0f"), { value: 11.25, changed: true });
    assert.deepEqual(scaleLingeringLifetime("Math.random(8, 12)"), {
      value: "(Math.random(8, 12)) * 0.75",
      changed: true,
    });

    // Multi-statement or brace-scoped expressions MUST NOT be wrapped
    for (const unsafe of [
      "t.a = 5; return t.a;",
      "t.flag ? { return 10; } : 5",
      "v.x = 1; v.x + 2",
      "{ v.a }",
    ]) {
      assert.deepEqual(scaleLingeringLifetime(unsafe), { value: unsafe, changed: false });
    }
  });

  it("gates manual max_lifetime with non-zero 0.0001 floor, wraps string & versioned billboard.size, adds NO expiration_expression, and skips events", () => {
    const components = {
      "minecraft:emitter_rate_manual": { max_particles: 100 },
      "minecraft:particle_lifetime_expression": {
        max_lifetime: "Math.random(0.6, 2.0)",
      },
      "minecraft:particle_appearance_billboard": {
        size: [0.1, "0.1 + variable.particle_random_1 * 0.1"],
      },
    };

    const res = gateManualLifetime(components, 0.25);
    assert.deepEqual(res, { changed: true, sizeGuarded: true });
    assert.equal(
      components["minecraft:particle_lifetime_expression"].max_lifetime,
      "math.random(0, 1) < 0.25 ? (Math.random(0.6, 2.0)) : 0.0001",
    );
    assert.equal(
      "expiration_expression" in components["minecraft:particle_lifetime_expression"],
      false,
    );
    assert.deepEqual(components["minecraft:particle_appearance_billboard"].size, [
      "variable.particle_lifetime <= 0.0002 ? 0 : (0.1)",
      "variable.particle_lifetime <= 0.0002 ? 0 : (0.1 + variable.particle_random_1 * 0.1)",
    ]);

    // Versioned { expression, version } billboard.size entries (e.g., poplar leaves) are guarded too
    const versionedComps = {
      "minecraft:emitter_rate_manual": { max_particles: 2000 },
      "minecraft:particle_lifetime_expression": { max_lifetime: 11.25 },
      "minecraft:particle_appearance_billboard": {
        size: [
          { expression: "v.particle_random_1 > 0.5 ? 0.1 : 0.15", version: 12 },
          { expression: "v.particle_random_1 > 0.5 ? 0.1 : 0.15", version: 12 },
        ],
      },
    };
    assert.deepEqual(gateManualLifetime(versionedComps, 0.15), { changed: true, sizeGuarded: true });
    assert.deepEqual(versionedComps["minecraft:particle_appearance_billboard"].size, [
      {
        expression: "variable.particle_lifetime <= 0.0002 ? 0 : (v.particle_random_1 > 0.5 ? 0.1 : 0.15)",
        version: 12,
      },
      {
        expression: "variable.particle_lifetime <= 0.0002 ? 0 : (v.particle_random_1 > 0.5 ? 0.1 : 0.15)",
        version: 12,
      },
    ]);

    // Ratio >= 1 is a no-op
    assert.deepEqual(gateManualLifetime(components, 1.0), { changed: false, sizeGuarded: false });

    // Event-bearing emitters are skipped untouched
    for (const eventField of [
      { creation_event: "spawn_sound" },
      { expiration_event: "pop_event" },
      { timeline: { "0.1": "smoke" } },
    ]) {
      const comps = {
        "minecraft:particle_lifetime_expression": { max_lifetime: 1.5 },
        "minecraft:particle_lifetime_events": eventField,
        "minecraft:particle_appearance_billboard": { size: [0.1, 0.1] },
      };
      const snapshot = structuredClone(comps);
      assert.deepEqual(gateManualLifetime(comps, 0.25), { changed: false, sizeGuarded: false });
      assert.deepEqual(comps, snapshot);
    }
  });
});

describe("tools/lib/particleScaler.mjs — reduceVanillaParticle across all 3 tiers + preserved cues", () => {
  it("strips bounce/slide collisions without active events and preserves expire_on_contact and event-emitting collisions", () => {
    assert.equal(
      shouldStripCollision({ collision_drag: 5, coefficient_of_restitution: 0.1, collision_radius: 0.1 }),
      true,
    );
    assert.equal(shouldStripCollision({ collision_drag: 5, collision_radius: 0.1, events: [] }), true);
    assert.equal(shouldStripCollision({ collision_radius: 0.01, expire_on_contact: true }), false);
    assert.equal(shouldStripCollision({ collision_radius: 0.01, events: [{ event: "hit" }] }), false);
    assert.equal(shouldStripCollision(null), false);
  });

  it("applies probabilistic rounding on dynamic instant bursts, caps heavy manual pools, removes 1.0 steady spawn_rate floor, and preserves cues", () => {
    // Tier 1 capped burst: block_destruct (probabilistic fractional rounding + max-6 cap)
    const blockDestruct = {
      format_version: "1.10.0",
      particle_effect: {
        description: {
          identifier: "minecraft:block_destruct",
          basic_render_parameters: { material: "particles_alpha", texture: "atlas.terrain" },
        },
        components: {
          "minecraft:emitter_rate_instant": { num_particles: "variable.emitter_particles_count" },
          "minecraft:particle_motion_collision": { collision_drag: 5, collision_radius: 0.1 },
        },
      },
    };
    const rBlock = reduceVanillaParticle(blockDestruct);
    assert.equal(rBlock.tier, "tier1");
    assert.equal(rBlock.ratio, 0.15);
    assert.equal(rBlock.collisionStripped, true);
    assert.equal(
      rBlock.doc.particle_effect.components["minecraft:emitter_rate_instant"].num_particles,
      "temp.rv_s = (variable.emitter_particles_count) * 0.15; return temp.rv_s > 0 ? math.min(6, math.floor(temp.rv_s) + (math.random(0, 1) < (temp.rv_s - math.floor(temp.rv_s)) ? 1 : 0)) : 0;",
    );

    // Tier 1 + lingering 0.75x + MANUAL_POOL_CAPS (2000 * 0.15 = 300 -> capped at 60)
    const cherry = {
      format_version: "1.10.0",
      particle_effect: {
        description: {
          identifier: "minecraft:cherry_leaves_particle",
          basic_render_parameters: { material: "particles_alpha", texture: "textures/particle/particles" },
        },
        components: {
          "minecraft:emitter_rate_manual": { max_particles: 2000 },
          "minecraft:particle_lifetime_expression": { max_lifetime: 15 },
          "minecraft:particle_appearance_billboard": { size: [0.1, 0.1] },
        },
      },
    };
    const rCherry = reduceVanillaParticle(cherry);
    assert.equal(rCherry.tier, "tier1");
    assert.equal(rCherry.doc.particle_effect.components["minecraft:emitter_rate_manual"].max_particles, 60);
    assert.equal(
      rCherry.doc.particle_effect.components["minecraft:particle_lifetime_expression"].max_lifetime,
      "math.random(0, 1) < 0.15 ? (11.25) : 0.0001",
    );

    // Tier 1 bubble column manual pool cap (1000 * 0.15 = 150 -> capped at 40)
    const bubbleUp = {
      format_version: "1.10.0",
      particle_effect: {
        description: {
          identifier: "minecraft:bubble_column_up_particle",
          basic_render_parameters: { material: "particles_alpha", texture: "textures/particle/particles" },
        },
        components: {
          "minecraft:emitter_rate_manual": { max_particles: 1000 },
          "minecraft:particle_lifetime_expression": { max_lifetime: 1.5 },
          "minecraft:particle_appearance_billboard": { size: [0.1, 0.1] },
        },
      },
    };
    const rBubble = reduceVanillaParticle(bubbleUp);
    assert.equal(rBubble.doc.particle_effect.components["minecraft:emitter_rate_manual"].max_particles, 40);

    // Dynamic steady spawn_rate has no 1.0 floor (nectar_drip_particle)
    const nectar = {
      format_version: "1.10.0",
      particle_effect: {
        description: {
          identifier: "minecraft:nectar_drip_particle",
          basic_render_parameters: { material: "particles_alpha", texture: "textures/particle/particles" },
        },
        components: {
          "minecraft:emitter_rate_steady": {
            spawn_rate: "Math.random(1, 4)",
            max_particles: 20,
          },
        },
      },
    };
    const rNectar = reduceVanillaParticle(nectar);
    assert.equal(
      rNectar.doc.particle_effect.components["minecraft:emitter_rate_steady"].spawn_rate,
      "temp.rv_r = (Math.random(1, 4)); return temp.rv_r > 0 ? temp.rv_r * 0.25 : 0;",
    );
    assert.equal(rNectar.doc.particle_effect.components["minecraft:emitter_rate_steady"].max_particles, 5);

    // Tier 2 + lingering 0.75x BEFORE manual gating: campfire_smoke_particle (5 -> 3.75 -> gated at 0.25)
    const campfire = {
      format_version: "1.10.0",
      particle_effect: {
        description: {
          identifier: "minecraft:campfire_smoke_particle",
          basic_render_parameters: { material: "particles_blend", texture: "textures/particle/campfire_smoke" },
        },
        components: {
          "minecraft:emitter_rate_manual": { max_particles: 200 },
          "minecraft:particle_lifetime_expression": { max_lifetime: 5 },
          "minecraft:particle_appearance_billboard": { size: [0.75, 0.75] },
        },
      },
    };
    const rCamp = reduceVanillaParticle(campfire);
    assert.equal(rCamp.tier, "tier2");
    assert.equal(rCamp.ratio, 0.25);
    assert.equal(rCamp.doc.particle_effect.components["minecraft:emitter_rate_manual"].max_particles, 50);
    assert.equal(
      rCamp.doc.particle_effect.components["minecraft:particle_lifetime_expression"].max_lifetime,
      "math.random(0, 1) < 0.25 ? (3.75) : 0.0001",
    );

    // Tier 3 (0.50): critical_hit_emitter
    const crit = {
      format_version: "1.10.0",
      particle_effect: {
        description: {
          identifier: "minecraft:critical_hit_emitter",
          basic_render_parameters: { material: "particles_alpha", texture: "textures/particle/particles" },
        },
        components: {
          "minecraft:emitter_rate_steady": {
            spawn_rate: 520,
            max_particles: "variable.particle_count ?? 48.0",
          },
        },
      },
    };
    const rCrit = reduceVanillaParticle(crit);
    assert.equal(rCrit.tier, "tier3");
    assert.equal(rCrit.ratio, 0.5);
    assert.equal(rCrit.doc.particle_effect.components["minecraft:emitter_rate_steady"].spawn_rate, 260);
    assert.equal(
      rCrit.doc.particle_effect.components["minecraft:emitter_rate_steady"].max_particles,
      "temp.rv_m = (variable.particle_count ?? 48.0); return temp.rv_m > 0 ? math.max(2, math.round(temp.rv_m * 0.5)) : 0;",
    );

    // Preserved cue (1.0): sonic_explosion keeps num_particles = 1 and only strips bounce/slide collision
    const sonic = {
      format_version: "1.10.0",
      particle_effect: {
        description: {
          identifier: "minecraft:sonic_explosion",
          basic_render_parameters: { material: "particles_alpha", texture: "textures/particle/sonic_explosion" },
        },
        components: {
          "minecraft:emitter_rate_instant": { num_particles: 1 },
          "minecraft:particle_motion_collision": { collision_drag: 5, collision_radius: 0.1 },
        },
      },
    };
    const rSonic = reduceVanillaParticle(sonic);
    assert.equal(rSonic.tier, "preserved");
    assert.equal(rSonic.ratio, 1.0);
    assert.equal(rSonic.changed, true);
    assert.equal(rSonic.collisionStripped, true);
    assert.equal(rSonic.doc.particle_effect.components["minecraft:emitter_rate_instant"].num_particles, 1);

    // Preserved multi-particle cue (1.0): totem_particle unchanged
    const totem = {
      format_version: "1.10.0",
      particle_effect: {
        description: {
          identifier: "minecraft:totem_particle",
          basic_render_parameters: { material: "particles_alpha", texture: "textures/particle/particles" },
        },
        components: {
          "minecraft:emitter_rate_steady": { spawn_rate: 320, max_particles: 48 },
        },
      },
    };
    const rTotem = reduceVanillaParticle(totem);
    assert.equal(rTotem.tier, "preserved");
    assert.equal(rTotem.changed, false);
    assert.equal(rTotem.doc.particle_effect.components["minecraft:emitter_rate_steady"].max_particles, 48);
    assert.equal(rTotem.doc.particle_effect.components["minecraft:emitter_rate_steady"].spawn_rate, 320);
  });
});

describe("tools/lib/particleScaler.mjs — scaleFlipbookTextures (2.5x, zero-blend heavy tiles)", () => {
  it("clamps heavy tiles to [3, 40] with blend_frames: false and non-heavy tiles to [2, 40] preserving blend_frames & metadata", () => {
    assert.equal(HEAVY_FLIPBOOK_TILES.has("still_water_grey"), true);
    assert.equal(HEAVY_FLIPBOOK_TILES.has("fire_0"), true);
    assert.equal(HEAVY_FLIPBOOK_TILES.has("portal"), true);
    assert.equal(HEAVY_FLIPBOOK_TILES.has("prismarine"), false);

    const input = [
      {
        flipbook_texture: "textures/blocks/water_still_grey",
        atlas_tile: "still_water_grey",
        ticks_per_frame: 2,
        blend_frames: true,
        frames: [0, 1, 2],
      },
      {
        flipbook_texture: "textures/blocks/fire_0",
        atlas_tile: "fire_0",
        atlas_index: 0,
        replicate: 2,
      },
      {
        flipbook_texture: "textures/blocks/prismarine_rough",
        atlas_tile: "prismarine",
        atlas_tile_variant: 0,
        ticks_per_frame: 300,
      },
      {
        flipbook_texture: "textures/blocks/sea_lantern",
        atlas_tile: "sea_lantern",
        ticks_per_frame: 5,
        blend_frames: true,
      },
      {
        flipbook_texture: "textures/blocks/stonecutter2_saw",
        atlas_tile: "stonecutter2_saw",
        ticks_per_frame: 1,
      },
    ];
    const snapshot = structuredClone(input);

    const out = scaleFlipbookTextures(input);
    assert.deepEqual(input, snapshot, "must not mutate input");
    assert.equal(out.length, 5);

    // Heavy water: 2 * 2.5 = 5, blend_frames forced false, frames preserved
    assert.equal(out[0].ticks_per_frame, 5);
    assert.equal(out[0].blend_frames, false);
    assert.deepEqual(out[0].frames, [0, 1, 2]);

    // Heavy fire with omitted ticks_per_frame -> defaults to 1 -> round(2.5) = 3, blend_frames forced false
    assert.equal(out[1].ticks_per_frame, 3);
    assert.equal(out[1].blend_frames, false);
    assert.equal(out[1].atlas_index, 0);
    assert.equal(out[1].replicate, 2);

    // Non-heavy prismarine: capped at 40, blend_frames untouched (absent)
    assert.equal(out[2].ticks_per_frame, 40);
    assert.equal("blend_frames" in out[2], false);
    assert.equal(out[2].atlas_tile_variant, 0);

    // Non-heavy sea_lantern: 5 * 2.5 = 13, vanilla blend_frames: true preserved
    assert.equal(out[3].ticks_per_frame, 13);
    assert.equal(out[3].blend_frames, true);

    // Non-heavy low-multiplier floor is 2, heavy floor is 3
    const lowMult = scaleFlipbookTextures(
      [
        { flipbook_texture: "a", atlas_tile: "fire_0", ticks_per_frame: 1 },
        { flipbook_texture: "b", atlas_tile: "stonecutter2_saw", ticks_per_frame: 1 },
      ],
      1.5,
    );
    assert.equal(lowMult[0].ticks_per_frame, 3);
    assert.equal(lowMult[0].blend_frames, false);
    assert.equal(lowMult[1].ticks_per_frame, 2);

    assert.throws(() => scaleFlipbookTextures(/** @type {any} */ ({})), TypeError);
  });
});
