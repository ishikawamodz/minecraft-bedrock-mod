import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { packBillboardGlyphSlots } from "../../packs/heartbar/bp/scripts/core/billboardLogic.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "../..");
const BP_ENTITY_PATH = path.join(REPO_ROOT, "packs/heartbar/bp/entities/ishihb/health_billboard.json");
const RP_ENTITY_PATH = path.join(REPO_ROOT, "packs/heartbar/rp/entity/ishihb/health_billboard.entity.json");
const RP_ANIM_PATH = path.join(
  REPO_ROOT,
  "packs/heartbar/rp/animations/ishihb/health_billboard.animation.json",
);
const RP_GEO_PATH = path.join(REPO_ROOT, "packs/heartbar/rp/models/entity/ishihb/health_billboard.geo.json");
const RP_RC_PATH = path.join(
  REPO_ROOT,
  "packs/heartbar/rp/render_controllers/ishihb/health_billboard.render_controllers.json",
);
const RP_GLYPH_DIR = path.join(REPO_ROOT, "packs/heartbar/rp/textures/ishihb");
const RP_PARTICLE_PATH = path.join(
  REPO_ROOT,
  "packs/heartbar/rp/particles/ishihb/health_delta.particle.json",
);
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function decodeRgbaPng(filePath) {
  const buf = fs.readFileSync(filePath);
  assert.ok(buf.length >= 33, `${filePath}: PNG too short`);
  assert.ok(buf.subarray(0, 8).equals(PNG_SIGNATURE), `${filePath}: invalid PNG signature`);

  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  const idatChunks = [];
  let sawIend = false;

  let offset = 8;
  while (offset + 12 <= buf.length) {
    const len = buf.readUInt32BE(offset);
    const type = buf.subarray(offset + 4, offset + 8).toString("ascii");
    const dataStart = offset + 8;
    const dataEnd = dataStart + len;
    assert.ok(dataEnd + 4 <= buf.length, `${filePath}: truncated chunk ${type}`);
    const data = buf.subarray(dataStart, dataEnd);

    if (type === "IHDR") {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
    } else if (type === "IDAT") {
      idatChunks.push(data);
    } else if (type === "IEND") {
      sawIend = true;
      break;
    }
    offset = dataEnd + 4;
  }

  assert.equal(sawIend, true, `${filePath}: missing IEND`);
  assert.equal(bitDepth, 8, `${filePath}: expected 8-bit`);
  assert.equal(colorType, 6, `${filePath}: expected RGBA (colorType 6)`);

  const inflated = zlib.inflateSync(Buffer.concat(idatChunks));
  const stride = width * 4;
  assert.equal(inflated.length, (stride + 1) * height, `${filePath}: unexpected inflated length`);

  const rgba = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y++) {
    assert.equal(inflated[y * (stride + 1)], 0, `${filePath}: expected filter type 0`);
    inflated.copy(rgba, y * stride, y * (stride + 1) + 1, (y + 1) * (stride + 1));
  }
  return { width, height, rgba };
}

function evaluateClientMolang(scripts, props, distanceFromCamera) {
  const v = {};
  const q = {
    property: (name) => props[name] ?? 0,
    distance_from_camera: distanceFromCamera,
  };
  const math = {
    clamp: (val, min, max) => Math.min(max, Math.max(min, val)),
    floor: (val) => Math.floor(val),
    mod: (a, b) => a % b,
  };

  const runLines = (lines) => {
    for (const raw of lines) {
      const expr = raw.trim().replace(/;$/, "");
      const fn = new Function("v", "q", "math", `${expr};`);
      fn(v, q, math);
    }
  };

  runLines(scripts.initialize);
  runLines(scripts.pre_animation);
  return v;
}

describe("Unified mob billboard & delta popup BP/RP assets", () => {
  it("provides 12 valid 16x16 RGBA glyph PNGs with 5x7 Mojangles bounds, slashed 0, and [0,180,255] PBR sets", () => {
    const glyphNames = ["0", "1", "2", "3", "4", "5", "6", "7", "8", "9", "slash", "heart"];

    for (const name of glyphNames) {
      const pngPath = path.join(RP_GLYPH_DIR, `glyph_${name}.png`);
      assert.ok(fs.existsSync(pngPath), `missing ${pngPath}`);

      const { width, height, rgba } = decodeRgbaPng(pngPath);
      assert.equal(width, 16, `glyph_${name}.png width`);
      assert.equal(height, 16, `glyph_${name}.png height`);

      let opaqueCount = 0;
      const seenColors = new Set();

      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const off = (y * width + x) * 4;
          const r = rgba[off];
          const g = rgba[off + 1];
          const b = rgba[off + 2];
          const a = rgba[off + 3];

          if (name === "heart") {
            if (x < 2 || x > 13 || y < 2 || y > 13) {
              assert.equal(
                a,
                0,
                `glyph_heart.png expected transparent margin at (${x},${y}), got alpha ${a}`,
              );
              continue;
            }
          } else {
            // 5x7 Mojangles glyphs + 1px outline occupy strictly x=4..10, y=3..11 (>=3px transparent margin on all 4 sides)
            if (x < 4 || x > 10 || y < 3 || y > 11) {
              assert.equal(
                a,
                0,
                `glyph_${name}.png expected transparent margin outside [4..10, 3..11] at (${x},${y}), got alpha ${a}`,
              );
              continue;
            }
          }

          if (a > 0) {
            assert.equal(a, 255, `glyph_${name}.png pixel at (${x},${y}) must be fully opaque`);
            opaqueCount += 1;
            const hex =
              "#" + [r, g, b].map((v) => v.toString(16).padStart(2, "0").toUpperCase()).join("");
            seenColors.add(hex);
          }
        }
      }

      assert.ok(opaqueCount >= 24, `glyph_${name}.png expected >=24 opaque pixels, got ${opaqueCount}`);
      if (name === "heart") {
        assert.ok(seenColors.has("#1A0404"), "glyph_heart.png missing dark outline #1A0404");
        assert.ok(seenColors.has("#FF1A1A"), "glyph_heart.png missing red core #FF1A1A");
        assert.ok(seenColors.has("#B80000"), "glyph_heart.png missing shading #B80000");
        assert.ok(
          seenColors.has("#FFFFFF") || seenColors.has("#FF9999"),
          "glyph_heart.png missing highlight",
        );
      } else {
        assert.ok(seenColors.has("#FFFFFF"), `glyph_${name}.png missing crisp white core #FFFFFF`);
        assert.ok(seenColors.has("#181818"), `glyph_${name}.png missing dark outline #181818`);
      }

      if (name === "0") {
        const pxAt = (x, y) => {
          const off = (y * width + x) * 4;
          return [rgba[off], rgba[off + 1], rgba[off + 2], rgba[off + 3]];
        };
        // Authentic 5x7 Mojangles slashed zero interior diagonal (8,6) -> (7,7) -> (6,8)
        assert.deepEqual(pxAt(8, 6), [255, 255, 255, 255], "glyph_0.png missing upper-right slash pixel");
        assert.deepEqual(pxAt(7, 7), [255, 255, 255, 255], "glyph_0.png missing center slash pixel");
        assert.deepEqual(pxAt(6, 8), [255, 255, 255, 255], "glyph_0.png missing lower-left slash pixel");
      }

      // Companion PBR texture_set.json
      const tsPath = path.join(RP_GLYPH_DIR, `glyph_${name}.texture_set.json`);
      assert.ok(fs.existsSync(tsPath), `missing ${tsPath}`);
      const ts = JSON.parse(fs.readFileSync(tsPath, "utf8"));
      assert.equal(ts.format_version, "1.16.100");
      assert.equal(ts["minecraft:texture_set"]?.color, `glyph_${name}`);
      assert.deepEqual(ts["minecraft:texture_set"]?.metalness_emissive_roughness, [0, 180, 255]);
    }
  });

  it("centers billboard with negative -v.center_x in health_billboard.animation.json", () => {
    const animDoc = JSON.parse(fs.readFileSync(RP_ANIM_PATH, "utf8"));
    const bones = animDoc.animations?.["animation.ishihb.health_billboard.face_camera"]?.bones;
    assert.ok(bones, "missing face_camera animation bones");
    assert.deepEqual(bones.center?.position, ["-v.center_x", 0, 0]);
    assert.deepEqual(bones.billboard_yaw?.rotation, [0, "q.camera_rotation(1) - q.body_y_rotation - 180", 0]);
    assert.deepEqual(bones.billboard_pitch?.rotation, ["-q.camera_rotation(0)", 0, 0]);
  });

  it("defines a 14-bone geometry with uniform [6.4, 6.4, 0] quads, 2.8 kerning at 4.4 + (i - 1) * 2.8, and visible_bounds_width >= 4.5", () => {
    const geoDoc = JSON.parse(fs.readFileSync(RP_GEO_PATH, "utf8"));
    const geo = geoDoc["minecraft:geometry"]?.[0];
    assert.ok(geo, "missing minecraft:geometry[0]");
    assert.equal(geo.description.identifier, "geometry.ishihb.health_billboard");
    assert.ok(geo.description.visible_bounds_width >= 4.5);
    assert.equal(geo.description.visible_bounds_height, 2.0);
    assert.deepEqual(geo.description.visible_bounds_offset, [0, 0.5, 0]);
    assert.equal(geo.bones.length, 14);

    const ancestorNames = ["root", "billboard_yaw", "billboard_pitch", "center"];
    for (const name of ancestorNames) {
      assert.ok(!name.startsWith("s"), `ancestor bone ${name} must not start with "s"`);
      assert.ok(
        geo.bones.some((b) => b.name === name),
        `missing ancestor bone ${name}`,
      );
    }

    for (let i = 0; i <= 9; i++) {
      const bone = geo.bones.find((b) => b.name === `s${i}`);
      assert.ok(bone, `missing slot bone s${i}`);
      assert.equal(bone.parent, "center");
      assert.equal(bone.cubes.length, 1);
      const cube = bone.cubes[0];
      assert.deepEqual(cube.size, [6.4, 6.4, 0], `s${i} must have uniform [6.4, 6.4, 0] quad size`);
      const expectedX = i === 0 ? 0 : Number((4.4 + (i - 1) * 2.8).toFixed(1));
      assert.deepEqual(cube.origin, [expectedX, -3.2, 0], `s${i} origin mismatch`);
      assert.deepEqual(Object.keys(cube.uv), ["north"], `s${i} must map UV only on north face`);
    }
  });

  it("defines 10 render controllers with ignore_lighting: true, s* masking (never *), and Geometry.default", () => {
    const rcDoc = JSON.parse(fs.readFileSync(RP_RC_PATH, "utf8"));
    const rcs = rcDoc.render_controllers;
    const expectedIds = [
      "controller.render.ishihb.heart",
      "controller.render.ishihb.slot1",
      "controller.render.ishihb.slot2",
      "controller.render.ishihb.slot3",
      "controller.render.ishihb.slot4",
      "controller.render.ishihb.slot5",
      "controller.render.ishihb.slot6",
      "controller.render.ishihb.slot7",
      "controller.render.ishihb.slot8",
      "controller.render.ishihb.slot9",
    ];
    assert.deepEqual(Object.keys(rcs), expectedIds);

    for (const id of expectedIds) {
      const def = rcs[id];
      assert.equal(def.geometry, "Geometry.default", `${id} must declare Geometry.default`);
      assert.equal(def.ignore_lighting, true, `${id} must declare "ignore_lighting": true`);
      assert.ok(Array.isArray(def.part_visibility), `${id} missing part_visibility`);
      const hasSStarFalse = def.part_visibility.some((entry) => entry["s*"] === false);
      const hasWildcardFalse = def.part_visibility.some((entry) => entry["*"] === false);
      assert.equal(hasSStarFalse, true, `${id} must mask slots with { "s*": false }`);
      assert.equal(hasWildcardFalse, false, `${id} must NEVER use { "*": false }`);
    }
  });

  it("defines a ghost-proof BP entity with ONLY ishihb:hp and ishihb:max_hp, zero breathable, and TTL timers", () => {
    const bpDoc = JSON.parse(fs.readFileSync(BP_ENTITY_PATH, "utf8"));
    const ent = bpDoc["minecraft:entity"];
    assert.equal(ent.description.identifier, "ishihb:health_billboard");
    assert.equal(ent.description.is_spawnable, false);
    assert.equal(ent.description.is_summonable, true);
    assert.equal(ent.description.is_experimental, false);
    assert.deepEqual(Object.keys(ent.description.properties).sort(), ["ishihb:hp", "ishihb:max_hp"]);
    assert.equal(ent.description.properties["ishihb:hp"].default, 0);
    assert.equal(ent.description.properties["ishihb:hp"].client_sync, true);
    assert.equal(ent.description.properties["ishihb:max_hp"].default, 20);
    assert.equal(ent.description.properties["ishihb:max_hp"].client_sync, true);

    const rawText = fs.readFileSync(BP_ENTITY_PATH, "utf8");
    assert.ok(!rawText.includes("ishihb:visible"), "billboard must NOT define ishihb:visible");
    assert.ok(!rawText.includes("ishihb:damaged"), "billboard must NOT define ishihb:damaged");
    assert.ok(!rawText.includes("ishihb:hovered"), "billboard must NOT define ishihb:hovered");
    assert.ok(!rawText.includes("minecraft:persistent"), "billboard must NEVER be persistent");
    assert.ok(!rawText.includes("minecraft:nameable"), "billboard must NEVER be nameable");
    assert.ok(!rawText.includes("minecraft:breathable"), "billboard must NOT include minecraft:breathable");

    assert.ok(ent.components["minecraft:type_family"].family.includes("inanimate"));
    assert.equal("minecraft:breathable" in ent.components, false);

    assert.equal(ent.component_groups["ishihb:ttl_a"]["minecraft:timer"].time_down_event.event, "ishihb:expire");
    assert.equal(ent.component_groups["ishihb:ttl_b"]["minecraft:timer"].time_down_event.event, "ishihb:expire");
    assert.ok("minecraft:instant_despawn" in ent.component_groups["ishihb:despawn_now"]);
    assert.ok(ent.events["ishihb:expire"].add.component_groups.includes("ishihb:despawn_now"));
  });

  it("gates RP client entity visibility on hp > 0 with 32.0 block range and matches packBillboardGlyphSlots (centerX = 3.4 + len * 1.4)", () => {
    const rawText = fs.readFileSync(RP_ENTITY_PATH, "utf8");
    assert.ok(!rawText.includes("%"), "RP client entity Molang must contain zero % operators");
    assert.ok(rawText.includes("math.mod"), "RP client entity Molang must use math.mod");
    assert.ok(rawText.includes("32.0"), "RP client entity Molang must enforce 32.0 distance cutoff");
    assert.ok(!rawText.includes("ishihb:visible"), "RP Molang must NOT reference ishihb:visible");

    const rpDoc = JSON.parse(rawText);
    const desc = rpDoc["minecraft:client_entity"].description;
    assert.equal(desc.materials.default, "entity_alphatest");
    assert.ok(
      desc.scripts.initialize.some((line) => line.includes("v.visible")),
      "initialize must zero-init v.visible",
    );

    // Default frame-0 spawn (ishihb:hp == 0) stays hidden until synced
    const hiddenFrameZero = evaluateClientMolang(
      desc.scripts,
      { "ishihb:hp": 0, "ishihb:max_hp": 20 },
      8.0,
    );
    assert.equal(Boolean(hiddenFrameZero.visible), false, "billboard must stay hidden when ishihb:hp == 0");

    const pairs = [
      [1, 1],
      [10, 10],
      [20, 20],
      [9, 100],
      [14, 20],
      [85, 100],
      [499, 500],
      [9, 9999],
      [9998, 9999],
      [0, 20],
    ];

    for (const [hp, maxHp] of pairs) {
      const expected = packBillboardGlyphSlots(hp, maxHp);
      const v = evaluateClientMolang(
        desc.scripts,
        { "ishihb:hp": hp, "ishihb:max_hp": maxHp },
        12.0,
      );
      assert.equal(Boolean(v.visible), expected.visible, `Molang visible mismatch for ${hp}/${maxHp}`);
      assert.equal(Boolean(v.in_range), true, `Molang in_range should be true at 12.0 blocks`);
      assert.equal(v.len, expected.len, `Molang len mismatch for ${hp}/${maxHp}`);
      assert.ok(
        Math.abs(v.center_x - expected.centerX) < 1e-9,
        `Molang center_x mismatch for ${hp}/${maxHp}`,
      );

      if (expected.visible) {
        const molangSlots = [v.c1, v.c2, v.c3, v.c4, v.c5, v.c6, v.c7, v.c8, v.c9].slice(0, v.len);
        assert.deepEqual(molangSlots, expected.slots, `Molang slots mismatch for ${hp}/${maxHp}`);
      }
    }

    // Verify exact 32.0 vs 32.01 camera distance cutoff
    const at32 = evaluateClientMolang(
      desc.scripts,
      { "ishihb:hp": 20, "ishihb:max_hp": 20 },
      32.0,
    );
    const past32 = evaluateClientMolang(
      desc.scripts,
      { "ishihb:hp": 20, "ishihb:max_hp": 20 },
      32.01,
    );
    assert.equal(Boolean(at32.in_range), true);
    assert.equal(Boolean(past32.in_range), false);
  });

  it("provides valid 128x384 5x7 Mojangles delta_popups.png atlas, PBR set, and tuned hover particle definition", () => {
    const atlasPath = path.join(RP_GLYPH_DIR, "delta_popups.png");
    assert.ok(fs.existsSync(atlasPath), "missing delta_popups.png");

    const { width, height, rgba } = decodeRgbaPng(atlasPath);
    assert.equal(width, 128, "delta_popups.png width must be 128");
    assert.equal(height, 384, "delta_popups.png height must be 384");

    for (let row = 0; row < 24; row++) {
      const seenColors = new Set();
      let opaqueCount = 0;
      const isHeal = row >= 12;

      for (let ly = 0; ly < 16; ly++) {
        const ay = row * 16 + ly;
        for (let x = 0; x < 128; x++) {
          const off = (ay * 128 + x) * 4;
          const r = rgba[off];
          const g = rgba[off + 1];
          const b = rgba[off + 2];
          const a = rgba[off + 3];
          // 5x7 Mojangles glyphs + 1px outline occupy strictly x=60..66, y=3..11
          const inAllowedBox = x >= 60 && x <= 66 && ly >= 3 && ly <= 11;

          if (!inAllowedBox) {
            assert.equal(
              a,
              0,
              `delta_popups.png row ${row} pixel (${x},${ly}) outside [60..66, 3..11] must be transparent`,
            );
            continue;
          }

          if (a > 0) {
            assert.equal(a, 255, `delta_popups.png row ${row} pixel (${x},${ly}) must be fully opaque`);
            opaqueCount += 1;
            const hex =
              "#" + [r, g, b].map((v) => v.toString(16).padStart(2, "0").toUpperCase()).join("");
            seenColors.add(hex);
          }
        }
      }

      assert.ok(opaqueCount >= 24, `delta_popups.png row ${row} expected >=24 opaque pixels, got ${opaqueCount}`);
      if (isHeal) {
        assert.ok(seenColors.has("#2BFF2B"), `delta_popups.png heal row ${row} missing #2BFF2B`);
        assert.ok(seenColors.has("#042B04"), `delta_popups.png heal row ${row} missing #042B04`);
        assert.equal(seenColors.size, 2, `delta_popups.png heal row ${row} unexpected extra colors`);
      } else {
        assert.ok(seenColors.has("#FF2424"), `delta_popups.png damage row ${row} missing #FF2424`);
        assert.ok(seenColors.has("#2B0404"), `delta_popups.png damage row ${row} missing #2B0404`);
        assert.equal(seenColors.size, 2, `delta_popups.png damage row ${row} unexpected extra colors`);
      }
    }

    // Companion PBR texture_set.json
    const tsPath = path.join(RP_GLYPH_DIR, "delta_popups.texture_set.json");
    assert.ok(fs.existsSync(tsPath), "missing delta_popups.texture_set.json");
    const ts = JSON.parse(fs.readFileSync(tsPath, "utf8"));
    assert.equal(ts.format_version, "1.16.100");
    assert.equal(ts["minecraft:texture_set"]?.color, "delta_popups");
    assert.deepEqual(ts["minecraft:texture_set"]?.metalness_emissive_roughness, [0, 180, 255]);

    // Particle definition invariants
    assert.ok(fs.existsSync(RP_PARTICLE_PATH), "missing health_delta.particle.json");
    const rawParticle = fs.readFileSync(RP_PARTICLE_PATH, "utf8");
    assert.ok(!rawParticle.includes("%"), "particle Molang must contain zero % operators");
    assert.ok(
      !rawParticle.includes("minecraft:particle_appearance_lighting"),
      "particle must omit minecraft:particle_appearance_lighting to render full-bright",
    );

    const varMatches = rawParticle.match(/variable\.[A-Za-z0-9_]+/g) ?? [];
    for (const vName of varMatches) {
      assert.equal(vName, vName.toLowerCase(), `Molang variable "${vName}" must be strictly lowercase`);
    }

    const pDoc = JSON.parse(rawParticle);
    const eff = pDoc.particle_effect;
    assert.equal(eff.description.identifier, "ishihb:health_delta");
    assert.equal(eff.description.basic_render_parameters.material, "particles_alpha");
    assert.equal(eff.description.basic_render_parameters.texture, "textures/ishihb/delta_popups");

    const comps = eff.components;
    assert.equal("minecraft:particle_appearance_lighting" in comps, false);
    assert.equal(comps["minecraft:particle_lifetime_expression"].max_lifetime, 0.78);
    assert.deepEqual(comps["minecraft:particle_initial_speed"], [
      "variable.ishihb_vx",
      "variable.ishihb_vy",
      "variable.ishihb_vz",
    ]);
    assert.equal(comps["minecraft:particle_motion_dynamic"].linear_drag_coefficient, 2.1);
    assert.deepEqual(comps["minecraft:particle_motion_dynamic"].linear_acceleration, [
      0,
      "variable.ishihb_ay",
      0,
    ]);

    const bb = comps["minecraft:particle_appearance_billboard"];
    assert.equal(bb.facing_camera_mode, "rotate_xyz");
    assert.ok(Array.isArray(bb.size) && bb.size.length === 2);
    assert.ok(bb.size[0].includes("0.64 * math.clamp(variable.particle_age / 0.07, 0.4, 1.0)"));
    assert.ok(bb.size[0].includes("/ 0.18, 0.0, 1.0)"));
    assert.ok(bb.size[1].includes("0.16 * math.clamp(variable.particle_age / 0.07, 0.4, 1.0)"));
    assert.equal(bb.uv.texture_width, 128);
    assert.equal(bb.uv.texture_height, 384);
    assert.deepEqual(bb.uv.uv, ["variable.ishihb_u", "variable.ishihb_v"]);
    assert.deepEqual(bb.uv.uv_size, [64, 16]);
  });

  it("declares lockstep 0.6.10 manifests/lang with [1, 26, 70] and wires demand-driven sleep loops + clustered scans", () => {
    const bpManifest = JSON.parse(
      fs.readFileSync(path.join(REPO_ROOT, "packs/heartbar/bp/manifest.json"), "utf8"),
    );
    const rpManifest = JSON.parse(
      fs.readFileSync(path.join(REPO_ROOT, "packs/heartbar/rp/manifest.json"), "utf8"),
    );
    assert.deepEqual(bpManifest.header.version, [0, 6, 10]);
    assert.deepEqual(rpManifest.header.version, [0, 6, 10]);
    assert.deepEqual(bpManifest.header.min_engine_version, [1, 26, 70]);
    assert.deepEqual(rpManifest.header.min_engine_version, [1, 26, 70]);
    assert.deepEqual(bpManifest.modules[0].version, [0, 6, 10]);
    assert.deepEqual(bpManifest.modules[1].version, [0, 6, 10]);
    assert.deepEqual(rpManifest.modules[0].version, [0, 6, 10]);

    const bpLang = fs.readFileSync(path.join(REPO_ROOT, "packs/heartbar/bp/texts/en_US.lang"), "utf8");
    const rpLang = fs.readFileSync(path.join(REPO_ROOT, "packs/heartbar/rp/texts/en_US.lang"), "utf8");
    assert.match(bpLang, /^pack\.name=HeartBar BP v0\.6\.10$/m);
    assert.match(rpLang, /^pack\.name=HeartBar RP v0\.6\.10$/m);

    const ctrlSrc = fs.readFileSync(
      path.join(REPO_ROOT, "packs/heartbar/bp/scripts/runtime/billboardController.js"),
      "utf8",
    );
    assert.ok(ctrlSrc.includes("clusterPlayersZeroMiss"), "tickRangeScan must cluster player queries");
    assert.ok(ctrlSrc.includes("function ensureSyncLoopRunning()"), "must define ensureSyncLoopRunning");
    assert.ok(ctrlSrc.includes("function stopSyncLoopIfIdle()"), "must define stopSyncLoopIfIdle");
    assert.ok(ctrlSrc.includes("system.clearRun(syncIntervalId)"), "must clear 1-tick sync interval when idle");
    assert.ok(ctrlSrc.includes("clampLosRayMaxDistance"), "must clamp getBlockFromRay maxDistance to [1, 128]");
  });
});
