import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { parseJsonc } from "../../tools/lib/jsonc.mjs";
import {
  HEAVY_FLIPBOOK_TILES,
  shouldStripCollision,
} from "../../tools/lib/particleScaler.mjs";
import {
  VANILLA_MATERIALS,
  VIRTUAL_PARTICLE_TEXTURES,
  validateMolangExpression,
  validatePngFile,
} from "../../tools/checks/xref.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "../..");
const BP_DIR = path.join(REPO_ROOT, "packs/reduced-visuals/bp");
const RP_DIR = path.join(REPO_ROOT, "packs/reduced-visuals/rp");

const REQUIRED_LEAF_PNGS = [
  "textures/blocks/azalea_leaves.png",
  "textures/blocks/azalea_leaves_flowers.png",
  "textures/blocks/cherry_leaves.png",
  "textures/blocks/leaves_acacia.png",
  "textures/blocks/leaves_big_oak.png",
  "textures/blocks/leaves_birch.png",
  "textures/blocks/leaves_jungle.png",
  "textures/blocks/leaves_oak.png",
  "textures/blocks/leaves_spruce.png",
  "textures/blocks/mangrove_leaves.png",
  "textures/blocks/pale_oak_leaves.png",
  "textures/blocks/red_poplar_leaves.png",
  "textures/blocks/orange_poplar_leaves.png",
  "textures/blocks/yellow_poplar_leaves.png",
];

const FORBIDDEN_RP_PATHS = [
  "shaders",
  "materials",
  "entity",
  "attachables",
  "animations",
  "animation_controllers",
  "models",
  "water",
  "subpacks",
  "ui",
  "blocks.json",
  "biomes_client.json",
  "biomes",
  "sounds.json",
  "contents.json",
  "textures/entity",
  "textures/blocks/grass_side_snowed.png",
  "textures/terrain_texture.json",
  "textures/particle",
  "textures/environment",
  "textures/particle/particles.png",
  "textures/particle/campfire_smoke.png",
  "textures/environment/rain_splash.png",
  "textures/environment/weather.png",
];

const EXPECTED_FOGS = [
  {
    file: "clearer_overworld.json",
    identifier: "ishirv:clearer_overworld",
    distance: {
      air: {
        fog_start: 0.95,
        fog_end: 1.15,
        fog_color: "#ABD2FF",
        render_distance_type: "render",
      },
      weather: {
        fog_start: 0.65,
        fog_end: 1.05,
        fog_color: "#7E94AB",
        render_distance_type: "render",
      },
    },
  },
  {
    file: "clearer_nether.json",
    identifier: "ishirv:clearer_nether",
    distance: {
      air: {
        fog_start: 0.65,
        fog_end: 1.15,
        fog_color: "#330808",
        render_distance_type: "render",
      },
    },
  },
  {
    file: "clearer_end.json",
    identifier: "ishirv:clearer_end",
    distance: {
      air: {
        fog_start: 0.75,
        fog_end: 1.15,
        fog_color: "#14101A",
        render_distance_type: "render",
      },
    },
  },
];

const FORBIDDEN_BP_SCRIPTS = [
  "scripts/modules/controlPanel.js",
  "scripts/modules/entityGuard.js",
  "scripts/modules/projectileCleanup.js",
  "scripts/modules/monitor.js",
];

function walkFiles(dir, ext) {
  const out = [];
  function visit(current) {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) visit(full);
      else if (entry.isFile() && entry.name.endsWith(ext)) out.push(full);
    }
  }
  visit(dir);
  out.sort();
  return out;
}

describe("reduced-visuals manifests, icons, pure-vanilla BP 10.7.3 & RP 10.7.3 layout", () => {
  it("preserves exact BP/RP UUIDs, lockstep versions (BP 10.7.3, RP 10.7.3), PBR capability, zero server-ui, and zero subpacks", () => {
    const bpManifest = parseJsonc(fs.readFileSync(path.join(BP_DIR, "manifest.json"), "utf8"), "bp/manifest.json");
    assert.equal(bpManifest.header.uuid, "20d19cbc-5ae2-4eab-8053-a08cd9a689d3");
    assert.deepEqual(bpManifest.header.version, [10, 7, 3]);
    assert.deepEqual(bpManifest.header.min_engine_version, [1, 21, 120]);
    assert.equal(bpManifest.modules[0].uuid, "2ab2d270-3196-4082-90de-6522e75bb2ed");
    assert.deepEqual(bpManifest.modules[0].version, [10, 7, 3]);
    assert.deepEqual(bpManifest.dependencies, [
      { module_name: "@minecraft/server", version: "2.0.0" },
      { uuid: "d94c08d0-020c-4110-b5f3-73de83ca8047", version: [10, 7, 3] },
    ]);
    assert.equal(fs.existsSync(path.join(BP_DIR, "README.md")), false);
    assert.equal(validatePngFile(path.join(BP_DIR, "pack_icon.png")).ok, true);

    for (const rel of FORBIDDEN_BP_SCRIPTS) {
      assert.equal(fs.existsSync(path.join(BP_DIR, rel)), false, `BP must NOT contain ${rel}`);
    }

    // All BP scripts must be strictly 7-bit ASCII UTF-8 LF with zero .remove() in xpClumper.js
    const bpScripts = walkFiles(path.join(BP_DIR, "scripts"), ".js");
    assert.equal(bpScripts.length, 7);
    for (const scriptPath of bpScripts) {
      const raw = fs.readFileSync(scriptPath);
      assert.equal(raw.includes(0x0d), false, `${scriptPath}: must use LF line endings`);
      for (let i = 0; i < raw.length; i++) {
        assert.ok(raw[i] <= 0x7f, `${scriptPath}: contains non-ASCII byte 0x${raw[i].toString(16)} at offset ${i}`);
      }
    }
    const xpSrc = fs.readFileSync(path.join(BP_DIR, "scripts/modules/xpClumper.js"), "utf8");
    assert.equal(xpSrc.includes(".remove("), false, "xpClumper.js must NEVER call .remove()");

    const rpManifest = parseJsonc(fs.readFileSync(path.join(RP_DIR, "manifest.json"), "utf8"), "rp/manifest.json");
    assert.equal(rpManifest.header.uuid, "d94c08d0-020c-4110-b5f3-73de83ca8047");
    assert.deepEqual(rpManifest.header.version, [10, 7, 3]);
    assert.deepEqual(rpManifest.header.min_engine_version, [1, 21, 120]);
    assert.equal(rpManifest.modules[0].uuid, "4ebef8a4-c6c1-40d2-bd50-cfed65e8ab7b");
    assert.deepEqual(rpManifest.modules[0].version, [10, 7, 3]);
    assert.deepEqual(rpManifest.capabilities, ["pbr"]);
    assert.equal("pack_scope" in rpManifest, false);
    assert.equal("pack_scope" in rpManifest.header, false);
    assert.equal("subpacks" in rpManifest, false);
    assert.equal("dependencies" in rpManifest, false);
    assert.equal(validatePngFile(path.join(RP_DIR, "pack_icon.png")).ok, true);
  });

  it("drops all dead/non-FPS RP directories, entity overrides, local textures/entity, and particle/weather overrides", () => {
    for (const rel of FORBIDDEN_RP_PATHS) {
      assert.equal(fs.existsSync(path.join(RP_DIR, rel)), false, `RP must NOT contain ${rel}`);
    }
  });

  it("ships exactly 3 custom-namespaced 1.16.100 clearer fog JSON files omitting water, lava, lava_resistance, powder_snow, and volumetric", () => {
    const fogsDir = path.join(RP_DIR, "fogs");
    const fogFiles = walkFiles(fogsDir, ".json");
    assert.equal(fogFiles.length, 3);
    assert.deepEqual(
      fogFiles.map((f) => path.basename(f)),
      EXPECTED_FOGS.map((e) => e.file).sort(),
    );

    const omittedDistanceKeys = ["water", "lava", "lava_resistance", "powder_snow"];
    for (const expected of EXPECTED_FOGS) {
      const fullPath = path.join(fogsDir, expected.file);
      const raw = fs.readFileSync(fullPath);
      assert.equal(raw.includes(0x0d), false, `${expected.file}: must use LF line endings`);
      for (let i = 0; i < raw.length; i++) {
        assert.ok(raw[i] <= 0x7f, `${expected.file}: contains non-ASCII byte 0x${raw[i].toString(16)} at offset ${i}`);
      }

      const doc = parseJsonc(raw.toString("utf8"), fullPath);
      assert.equal(doc.format_version, "1.16.100");
      const settings = doc["minecraft:fog_settings"];
      assert.ok(settings && typeof settings === "object");
      assert.equal(settings.description?.identifier, expected.identifier);
      assert.equal(settings.description.identifier.startsWith("minecraft:"), false);
      assert.equal("volumetric" in settings, false, `${expected.file} must omit volumetric`);
      assert.deepEqual(settings.distance, expected.distance);
      for (const forbiddenKey of omittedDistanceKeys) {
        assert.equal(
          forbiddenKey in settings.distance,
          false,
          `${expected.file} must omit distance.${forbiddenKey}`,
        );
      }
    }
  });

  it("bundles 14 opaque fast leaf PNGs, exact 14-entry sorted textures_list.json, and 83 zero-blend scaled 1.26.70.3 flipbooks", () => {
    for (const rel of REQUIRED_LEAF_PNGS) {
      const full = path.join(RP_DIR, rel);
      assert.equal(fs.existsSync(full), true, `Missing required leaf texture ${rel}`);
      const pngCheck = validatePngFile(full);
      assert.equal(pngCheck.ok, true, pngCheck.error);
    }

    const texListPath = path.join(RP_DIR, "textures/textures_list.json");
    const texList = parseJsonc(fs.readFileSync(texListPath, "utf8"), texListPath);
    const expectedSorted = REQUIRED_LEAF_PNGS.map((t) => t.replace(/\.png$/, "")).sort();
    assert.equal(texList.length, 14);
    assert.deepEqual(texList, expectedSorted);

    const flipbookPath = path.join(RP_DIR, "textures/flipbook_textures.json");
    const flipbook = parseJsonc(fs.readFileSync(flipbookPath, "utf8"), flipbookPath);
    assert.equal(Array.isArray(flipbook), true);
    assert.equal(flipbook.length, 83);

    const seenTiles = new Set();
    let heavyCount = 0;
    for (const entry of flipbook) {
      assert.equal(typeof entry.flipbook_texture, "string");
      assert.equal(typeof entry.atlas_tile, "string");
      seenTiles.add(entry.atlas_tile);
      assert.ok(
        Number.isInteger(entry.ticks_per_frame) && entry.ticks_per_frame >= 2 && entry.ticks_per_frame <= 40,
        `${entry.atlas_tile}: ticks_per_frame ${entry.ticks_per_frame} must be in [2, 40]`,
      );
      if (HEAVY_FLIPBOOK_TILES.has(entry.atlas_tile)) {
        heavyCount++;
        assert.equal(entry.blend_frames, false, `${entry.atlas_tile} must have blend_frames: false`);
        assert.ok(
          entry.ticks_per_frame >= 3 && entry.ticks_per_frame <= 40,
          `heavy ${entry.atlas_tile}: ticks_per_frame ${entry.ticks_per_frame} must be in [3, 40]`,
        );
      }
    }
    assert.ok(heavyCount >= 28, `expected heavy flipbook entries >= 28, got ${heavyCount}`);
    for (const tile of HEAVY_FLIPBOOK_TILES) {
      assert.equal(seenTiles.has(tile), true, `HEAVY_FLIPBOOK_TILES contains unmatched tile "${tile}"`);
    }
  });

  it("ships 181 balanced 3-tier vanilla 1.26.70.3 particles with max-6 block burst cap, lingering lifetime trim, and zero legacy 0.3 rate/gating expressions", () => {
    const particlesDir = path.join(RP_DIR, "particles");
    const files = walkFiles(particlesDir, ".json");
    assert.equal(files.length, 181);

    const seenIds = new Set();
    const byId = new Map();
    const texList = new Set(
      parseJsonc(fs.readFileSync(path.join(RP_DIR, "textures/textures_list.json"), "utf8"), "textures_list.json"),
    );

    const molangRe = /\b(?:q|query|v|variable|t|temp|c|context|math)\.[a-z_]/i;
    function assertValidMolang(node, file) {
      if (typeof node === "string") {
        if (molangRe.test(node)) {
          const res = validateMolangExpression(node);
          assert.equal(res.ok, true, `${file}: invalid Molang "${node}" (${res.reason})`);
        }
      } else if (Array.isArray(node)) {
        for (const item of node) assertValidMolang(item, file);
      } else if (node && typeof node === "object") {
        for (const val of Object.values(node)) assertValidMolang(val, file);
      }
    }

    const vanillaTexRe = /^\/?textures\/[a-z0-9_/-]+(?:\.(?:png|tga))?$/i;

    for (const full of files) {
      const rel = path.relative(particlesDir, full).split(path.sep).join("/");
      const parsed = parseJsonc(fs.readFileSync(full, "utf8"), full);
      const desc = parsed?.particle_effect?.description;
      const id = desc?.identifier;
      assert.equal(typeof id, "string", `${rel}: missing particle identifier`);
      assert.equal(seenIds.has(id), false, `${rel}: duplicate particle identifier "${id}"`);
      seenIds.add(id);
      byId.set(id, parsed);

      const components = parsed?.particle_effect?.components ?? {};
      if ("minecraft:particle_motion_collision" in components) {
        assert.equal(
          shouldStripCollision(components["minecraft:particle_motion_collision"]),
          false,
          `${rel}: contains strippable bounce/slide minecraft:particle_motion_collision`,
        );
      }

      // Verify zero legacy 0.3 inside scaler-generated emitter-rate or manual-gating expressions
      // (while leaving authentic vanilla Mojang 0.3 literals in color/speed/lifetime formulas intact)
      const instantNum = components["minecraft:emitter_rate_instant"]?.num_particles;
      if (typeof instantNum === "string") {
        assert.equal(
          /\* 0\.3\b|< 0\.3\b/.test(instantNum),
          false,
          `${rel}: legacy 0.3 in instant num_particles "${instantNum}"`,
        );
      }
      const steady = components["minecraft:emitter_rate_steady"];
      if (steady) {
        for (const field of [steady.max_particles, steady.spawn_rate]) {
          if (typeof field === "string") {
            assert.equal(
              /\* 0\.3\b/.test(field),
              false,
              `${rel}: legacy 0.3 in steady emitter "${field}"`,
            );
          }
        }
      }
      const manualMax = components["minecraft:emitter_rate_manual"]?.max_particles;
      if (typeof manualMax === "string") {
        assert.equal(
          /\* 0\.3\b/.test(manualMax),
          false,
          `${rel}: legacy 0.3 in manual max_particles "${manualMax}"`,
        );
      }
      const maxLife = components["minecraft:particle_lifetime_expression"]?.max_lifetime;
      if (typeof maxLife === "string") {
        assert.equal(
          /^math\.random\(0, 1\) < 0\.3\b/.test(maxLife),
          false,
          `${rel}: legacy 0.3 in manual max_lifetime gate "${maxLife}"`,
        );
      }

      const brp = desc?.basic_render_parameters ?? {};
      assert.equal(VANILLA_MATERIALS.has(brp.material), true, `${rel}: invalid material "${brp.material}"`);

      if (!VIRTUAL_PARTICLE_TEXTURES.has(brp.texture)) {
        const normalized = String(brp.texture ?? "").replace(/^\/+/, "").replace(/\.(?:png|tga)$/i, "");
        const localExists = fs.existsSync(path.join(RP_DIR, `${normalized}.png`));
        if (localExists) {
          assert.equal(texList.has(normalized), true, `${rel}: local texture "${brp.texture}" not in textures_list.json`);
        } else {
          assert.equal(
            vanillaTexRe.test(String(brp.texture ?? "")),
            true,
            `${rel}: unbundled texture "${brp.texture}" must be a valid vanilla textures/* path`,
          );
        }
      }

      assertValidMolang(parsed, rel);
    }

    // 1. block_destruct & block_slide: Tier 1 (0.25) + probabilistic fractional rounding + max-6 cap + collision stripped
    for (const blockId of ["minecraft:block_destruct", "minecraft:block_slide"]) {
      const doc = byId.get(blockId);
      assert.ok(doc, `missing ${blockId}`);
      assert.equal(
        doc.particle_effect.components["minecraft:emitter_rate_instant"].num_particles,
        "temp.rv_s = (variable.emitter_particles_count) * 0.25; return temp.rv_s > 0 ? math.min(6, math.floor(temp.rv_s) + (math.random(0, 1) < (temp.rv_s - math.floor(temp.rv_s)) ? 1 : 0)) : 0;",
      );
      assert.equal("minecraft:particle_motion_collision" in doc.particle_effect.components, false);
    }

    // 2. campfire_smoke & campfire_smoke_tall: Tier 2 (0.25) + lingering 0.75x (5 -> 3.75, 9 -> 6.75) BEFORE manual gate
    const camp = byId.get("minecraft:campfire_smoke_particle");
    assert.ok(camp, "missing minecraft:campfire_smoke_particle");
    assert.equal(camp.particle_effect.components["minecraft:emitter_rate_manual"].max_particles, 50);
    assert.equal(
      camp.particle_effect.components["minecraft:particle_lifetime_expression"].max_lifetime,
      "math.random(0, 1) < 0.25 ? (3.75) : 0.0001",
    );
    assert.match(
      String(camp.particle_effect.components["minecraft:particle_appearance_billboard"].size[0]),
      /^variable\.particle_lifetime <= 0\.0002 \? 0 : \(/,
    );

    const campTall = byId.get("minecraft:campfire_tall_smoke_particle");
    assert.ok(campTall, "missing minecraft:campfire_tall_smoke_particle");
    assert.equal(campTall.particle_effect.components["minecraft:emitter_rate_manual"].max_particles, 50);
    assert.equal(
      campTall.particle_effect.components["minecraft:particle_lifetime_expression"].max_lifetime,
      "math.random(0, 1) < 0.25 ? (6.75) : 0.0001",
    );

    // 3. Falling leaves: Tier 1 (0.25) + lingering 0.75x + capped manual pool <= 60 + zero-flash size guard
    for (const leafId of [
      "minecraft:cherry_leaves_particle",
      "minecraft:biome_tinted_leaves_particle",
      "minecraft:pale_oak_leaves_particle",
      "minecraft:red_poplar_leaves_particle",
      "minecraft:orange_poplar_leaves_particle",
      "minecraft:yellow_poplar_leaves_particle",
    ]) {
      const leaf = byId.get(leafId);
      assert.ok(leaf, `missing ${leafId}`);
      assert.equal(leaf.particle_effect.components["minecraft:emitter_rate_manual"].max_particles, 60);
      assert.equal(
        leaf.particle_effect.components["minecraft:particle_lifetime_expression"].max_lifetime,
        "math.random(0, 1) < 0.25 ? (11.25) : 0.0001",
      );
      const size0 = leaf.particle_effect.components["minecraft:particle_appearance_billboard"].size[0];
      const sizeExpr = typeof size0 === "object" && size0 !== null ? size0.expression : String(size0);
      assert.match(sizeExpr, /^variable\.particle_lifetime <= 0\.0002 \? 0 : \(/);
    }

    // 4. Heavy manual pools capped safely (bubble columns, mob_portal, spore_blossom_ambient <= 40)
    for (const cappedId of [
      "minecraft:bubble_column_up_particle",
      "minecraft:bubble_column_down_particle",
      "minecraft:mob_portal",
      "minecraft:spore_blossom_ambient_particle",
    ]) {
      const doc = byId.get(cappedId);
      assert.ok(doc, `missing ${cappedId}`);
      assert.equal(doc.particle_effect.components["minecraft:emitter_rate_manual"].max_particles, 40);
    }

    // 5. Slow steady emitters have no 1.0 floor (nectar_drip dynamic + portal_reverse numeric 0.75)
    const nectar = byId.get("minecraft:nectar_drip_particle");
    assert.ok(nectar, "missing minecraft:nectar_drip_particle");
    assert.equal(
      nectar.particle_effect.components["minecraft:emitter_rate_steady"].spawn_rate,
      "temp.rv_r = (Math.random(1, 4)); return temp.rv_r > 0 ? temp.rv_r * 0.25 : 0;",
    );
    const portalRev = byId.get("minecraft:portal_reverse_particle");
    assert.ok(portalRev, "missing minecraft:portal_reverse_particle");
    assert.equal(portalRev.particle_effect.components["minecraft:emitter_rate_steady"].spawn_rate, 0.75);

    // 6. basic_flame: Tier 2 (0.25), manual 100 -> 25, zero-flash size guard, NO expiration_expression
    const flame = byId.get("minecraft:basic_flame_particle");
    assert.ok(flame, "missing minecraft:basic_flame_particle");
    assert.equal(flame.particle_effect.components["minecraft:emitter_rate_manual"].max_particles, 25);
    assert.equal(
      flame.particle_effect.components["minecraft:particle_lifetime_expression"].max_lifetime,
      "math.random(0, 1) < 0.25 ? (Math.random(0.6, 2.0)) : 0.0001",
    );
    assert.equal("expiration_expression" in flame.particle_effect.components["minecraft:particle_lifetime_expression"], false);

    // 7. critical_hit_emitter: Tier 3 (0.50)
    const crit = byId.get("minecraft:critical_hit_emitter");
    assert.ok(crit, "missing minecraft:critical_hit_emitter");
    assert.equal(crit.particle_effect.components["minecraft:emitter_rate_steady"].spawn_rate, 260);
    assert.equal(
      crit.particle_effect.components["minecraft:emitter_rate_steady"].max_particles,
      "temp.rv_m = (variable.particle_count ?? 48.0); return temp.rv_m > 0 ? math.max(2, math.round(temp.rv_m * 0.5)) : 0;",
    );

    // 8. sonic_explosion: Preserved cue (keep = 1.0 -> num_particles = 1) with bounce/slide collision stripped
    const sonic = byId.get("minecraft:sonic_explosion");
    assert.ok(sonic, "missing minecraft:sonic_explosion");
    assert.equal(sonic.particle_effect.components["minecraft:emitter_rate_instant"].num_particles, 1);
    assert.equal("minecraft:particle_motion_collision" in sonic.particle_effect.components, false);

    // 9. dripstone_water_drip: Tier 2 (0.25) preserving collision events
    const drip = byId.get("minecraft:stalactite_water_drip_particle");
    assert.ok(drip, "missing minecraft:stalactite_water_drip_particle");
    assert.equal(drip.particle_effect.components["minecraft:emitter_rate_manual"].max_particles, 13);
    assert.ok(drip.particle_effect.components["minecraft:particle_motion_collision"]?.events?.length > 0);
  });
});
