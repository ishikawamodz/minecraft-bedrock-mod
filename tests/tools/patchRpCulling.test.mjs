import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import {
  DEFAULT_REPO_ROOT,
  deriveDeterministicUuidV4,
  loadGalliumMetadata,
  patchAttachable,
  patchClientEntity,
  resolveEffectivePackFiles,
  runPatchRpCulling,
} from "../../tools/patch-rp-culling.mjs";
import { readZipEntries } from "../../tools/lib/zip.mjs";

const THIS_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(THIS_DIR, "..", "..");
const PATCHER_CLI = path.join(REPO_ROOT, "tools", "patch-rp-culling.mjs");

const RFC4122_V4_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function writeFileEnsure(filePath, content) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content, "utf8");
}

/**
 * Builds a synthetic obfuscated third-party RP fixture with SP0/SP1/SP2 subpacks,
 * JSONC comments, UTF-8 BOM, custom textures/models that must NOT be copied,
 * player entity, *.player.json attachable, old format_version attachable,
 * arrow-containing attachable, and modern 1.26.30 armor attachable.
 */
function createSyntheticThirdPartyRp(baseDir) {
  const sourceUuid = "11223344-5566-4777-8899-aabbccddeeff";

  // manifest.json with UTF-8 BOM and JSONC comments
  const manifestText = [
    "\uFEFF{",
    "  // Synthetic third-party mob-animation RP for tests",
    '  "format_version": 2,',
    '  "header": {',
    '    "name": "pack.name",',
    '    "description": "Synthetic animations pack",',
    `    "uuid": "${sourceUuid}",`,
    '    "version": [1, 9, 0],',
    '    "min_engine_version": [1, 21, 0]',
    "  },",
    '  "modules": [',
    "    {",
    '      "type": "resources",',
    '      "uuid": "22334455-6677-4888-99aa-bbccddeeff00",',
    '      "version": [1, 9, 0]',
    "    }",
    "  ],",
    '  "subpacks": [',
    '    { "folder_name": "SP0", "name": "Low", "memory_tier": 0 },',
    '    { "folder_name": "SP1", "name": "Medium", "memory_tier": 1 },',
    '    { "folder_name": "SP2", "name": "High", "memory_tier": 2 }',
    "  ]",
    "}",
    "",
  ].join("\n");
  writeFileEnsure(path.join(baseDir, "manifest.json"), manifestText);

  writeFileEnsure(
    path.join(baseDir, "texts", "en_US.lang"),
    "\uFEFFpack.name=\u00a7bSynthetic Motion RP\u00a7r\npack.description=Test pack\n",
  );

  // Dummy third-party assets that must NEVER be copied into the overlay
  writeFileEnsure(path.join(baseDir, "textures", "entity", "husk_custom.png"), "PNGDATA");
  writeFileEnsure(path.join(baseDir, "models", "entity", "husk_custom.geo.json"), "{}");
  writeFileEnsure(path.join(baseDir, "sounds", "mob", "custom.ogg"), "OGGDATA");

  // Root obfuscated minecraft:husk entity with string + object render_controllers,
  // an unsafe ';' condition, and custom scripts.scale / animations / textures / sounds
  const rootHusk = {
    format_version: "1.10.0",
    "minecraft:client_entity": {
      description: {
        identifier: "minecraft:husk",
        materials: { default: "custom_husk_mat" },
        textures: { default: "textures/entity/husk_custom" },
        geometry: { default: "geometry.custom_husk" },
        animations: {
          walk: "animation.custom.husk.walk",
          idle: "animation.custom.husk.idle",
        },
        sound_effects: { step: "mob.husk.step" },
        particle_effects: { dust: "custom:husk_dust" },
        scripts: {
          scale: "query.is_baby ? 0.55 : 1.0625",
          variables: { "variable.custom_flag": "public" },
          initialize: ["v.custom_timer = 0;"],
          pre_animation: ["v.custom_timer = q.life_time;"],
          animate: ["walk", { idle: "!q.is_moving" }],
        },
        render_controllers: [
          "controller.render.custom_husk_base",
          { "controller.render.custom_husk_overlay": "q.variant == 1" },
          { "controller.render.custom_husk_complex": "t.a = 1; return t.a > 0;" },
        ],
      },
    },
  };
  writeFileEnsure(
    path.join(baseDir, "entity", "dse.json"),
    `// Root husk\n${JSON.stringify(rootHusk, null, 2)}\n`,
  );

  // Root villager_v2 that will be overridden in SP1 under a DIFFERENT filename
  const rootVillager = {
    format_version: "1.10.0",
    "minecraft:client_entity": {
      description: {
        identifier: "minecraft:villager_v2",
        materials: { default: "villager_v2" },
        textures: { default: "textures/entity/root_villager" },
        geometry: { default: "geometry.root_villager" },
        render_controllers: ["controller.render.root_villager"],
      },
    },
  };
  writeFileEnsure(
    path.join(baseDir, "entity", "root_vil.json"),
    `${JSON.stringify(rootVillager, null, 2)}\n`,
  );

  // SP1 override for minecraft:villager_v2 using a different obfuscated filename
  const sp1Villager = {
    format_version: "1.10.0",
    "minecraft:client_entity": {
      description: {
        identifier: "minecraft:villager_v2",
        materials: { default: "villager_v2_sp1" },
        textures: { default: "textures/entity/sp1_villager" },
        geometry: { default: "geometry.sp1_villager" },
        scripts: { scale: "0.9375" },
        render_controllers: ["controller.render.sp1_villager"],
      },
    },
  };
  writeFileEnsure(
    path.join(baseDir, "subpacks", "SP1", "entity", "sp1_vil_override.json"),
    `${JSON.stringify(sp1Villager, null, 2)}\n`,
  );

  // Ensure SP0 and SP2 directories exist
  fs.mkdirSync(path.join(baseDir, "subpacks", "SP0"), { recursive: true });
  fs.mkdirSync(path.join(baseDir, "subpacks", "SP2"), { recursive: true });

  // minecraft:player entity (MUST NEVER be patched)
  const playerEntity = {
    format_version: "1.10.0",
    "minecraft:client_entity": {
      description: {
        identifier: "minecraft:player",
        materials: { default: "entity_alphatest" },
        textures: { default: "textures/entity/steve" },
        geometry: { default: "geometry.humanoid.custom" },
        render_controllers: ["controller.render.player.third_person"],
      },
    },
  };
  writeFileEnsure(
    path.join(baseDir, "entity", "player_custom.json"),
    `${JSON.stringify(playerEntity, null, 2)}\n`,
  );

  // 1. *.player.json attachable (MUST NOT be patched)
  const playerAttachable = {
    format_version: "1.26.30",
    "minecraft:attachable": {
      description: {
        identifier: "minecraft:diamond_chestplate",
        render_controllers: ["controller.render.armor"],
      },
    },
  };
  writeFileEnsure(
    path.join(baseDir, "attachables", "diamond_chestplate.player.json"),
    `${JSON.stringify(playerAttachable, null, 2)}\n`,
  );

  // 2. format_version "1.8.0" attachable (MUST be skipped)
  const oldAttachable = {
    format_version: "1.8.0",
    "minecraft:attachable": {
      description: {
        identifier: "minecraft:iron_helmet",
        render_controllers: ["controller.render.armor"],
      },
    },
  };
  writeFileEnsure(
    path.join(baseDir, "attachables", "iron_helmet.json"),
    `${JSON.stringify(oldAttachable, null, 2)}\n`,
  );

  // 3. Attachable with existing "->" in render_controllers (MUST be skipped)
  const arrowAttachable = {
    format_version: "1.10.0",
    "minecraft:attachable": {
      description: {
        identifier: "minecraft:golden_boots",
        render_controllers: [
          { "controller.render.armor": "c.owning_entity -> v.custom_visible" },
        ],
      },
    },
  };
  writeFileEnsure(
    path.join(baseDir, "attachables", "golden_boots.json"),
    `${JSON.stringify(arrowAttachable, null, 2)}\n`,
  );

  // 4. Armor attachable with format_version "1.26.30" (MUST be patched with <= 1 arrow)
  const modernArmorAttachable = {
    format_version: "1.26.30",
    "minecraft:attachable": {
      description: {
        identifier: "minecraft:diamond_chestplate",
        materials: { default: "armor" },
        textures: { default: "textures/models/armor/diamond_1" },
        geometry: { default: "geometry.humanoid.armor.chestplate" },
        render_controllers: [
          "controller.render.armor.v2",
          { "controller.render.armor.trim": "q.is_enchanted" },
        ],
      },
    },
  };
  writeFileEnsure(
    path.join(baseDir, "attachables", "diamond_chestplate.json"),
    `${JSON.stringify(modernArmorAttachable, null, 2)}\n`,
  );

  // 5. Non-Gallium custom attachable (MUST be skipped)
  const customAttachable = {
    format_version: "1.10.0",
    "minecraft:attachable": {
      description: {
        identifier: "custom:fancy_cape",
        render_controllers: ["controller.render.custom_cape"],
      },
    },
  };
  writeFileEnsure(
    path.join(baseDir, "attachables", "custom_cape.json"),
    `${JSON.stringify(customAttachable, null, 2)}\n`,
  );

  return { sourceUuid };
}

test("loadGalliumMetadata reads all 93 cullable entities, 55 attachables, 29 armor gates, and 14 leaves dynamically", () => {
  const meta = loadGalliumMetadata(DEFAULT_REPO_ROOT);

  assert.equal(meta.cullableEntityNames.length, 93);
  assert.equal(meta.baseDistByIdentifier.size, 93);
  assert.equal(meta.attachableIdentifiers.size, 55);
  assert.equal(meta.humanoidArmorIdentifiers.size, 29);
  assert.equal(meta.leafBlockTextures.length, 14);
  assert.deepEqual(meta.galliumVersion, [1, 3, 0]);
  assert.equal(meta.galliumVersionString, "1.3.0");
  assert.equal(meta.baseDistByIdentifier.get("minecraft:villager_v2"), 209);
  assert.equal(meta.baseDistByIdentifier.get("minecraft:allay"), 66);
  assert.ok(meta.attachableIdentifiers.has("minecraft:diamond_chestplate"));
  assert.ok(meta.humanoidArmorIdentifiers.has("minecraft:diamond_chestplate"));
  assert.ok(!meta.humanoidArmorIdentifiers.has("minecraft:bow"));
  assert.ok(meta.leaseAnimationRaw.length > 0);
  for (const leaf of meta.leafBlockTextures) {
    assert.ok(leaf.relPath.startsWith("textures/blocks/") && leaf.relPath.endsWith(".png"));
    assert.ok(leaf.data.length > 0);
  }

  for (const [id, dist] of meta.baseDistByIdentifier) {
    assert.ok(
      Number.isInteger(dist) && dist > 0,
      `Expected positive integer BASE_DIST for ${id}, got ${dist}`,
    );
  }
});

test("deriveDeterministicUuidV4 produces valid RFC-4122 v4 deterministic UUIDs", () => {
  const a1 = deriveDeterministicUuidV4("gallium-rp-overlay:header:abc:SP1");
  const a2 = deriveDeterministicUuidV4("gallium-rp-overlay:header:abc:SP1");
  const b1 = deriveDeterministicUuidV4("gallium-rp-overlay:module:abc:SP1");
  const c1 = deriveDeterministicUuidV4("gallium-rp-overlay:header:abc:SP2");

  assert.match(a1, RFC4122_V4_REGEX);
  assert.match(b1, RFC4122_V4_REGEX);
  assert.match(c1, RFC4122_V4_REGEX);
  assert.equal(a1, a2);
  assert.notEqual(a1, b1);
  assert.notEqual(a1, c1);
});

test("patchClientEntity is non-destructive, idempotent, and guards unsafe Molang", () => {
  const original = {
    format_version: "1.10.0",
    "minecraft:client_entity": {
      description: {
        identifier: "minecraft:husk",
        materials: { default: "husk_mat" },
        textures: { default: "textures/entity/husk" },
        geometry: { default: "geometry.husk" },
        animations: { walk: "animation.husk.walk" },
        scripts: {
          scale: "1.0625",
          initialize: ["v.existing = 1;"],
          pre_animation: ["v.existing = q.life_time;"],
          animate: ["walk"],
        },
        render_controllers: [
          "controller.render.husk",
          { "controller.render.overlay": "q.is_baby" },
          { "controller.render.already": "!v.ishiga_gone && q.is_moving" },
          { "controller.render.semicolon": "t.x = 1; return t.x;" },
          { "controller.render.arrow": "c.owning_entity -> v.foo" },
        ],
      },
    },
  };

  const res = patchClientEntity(original, 160, "entity/dse.json");
  assert.equal(res.patched, true);
  assert.equal(res.wrappedCount, 2);
  assert.equal(res.warnings.length, 2);

  const desc = res.doc["minecraft:client_entity"].description;
  // Original properties preserved verbatim
  assert.deepEqual(desc.materials, original["minecraft:client_entity"].description.materials);
  assert.deepEqual(desc.textures, original["minecraft:client_entity"].description.textures);
  assert.deepEqual(desc.geometry, original["minecraft:client_entity"].description.geometry);
  assert.deepEqual(desc.animations, original["minecraft:client_entity"].description.animations);
  assert.equal(desc.scripts.scale, "1.0625");
  assert.deepEqual(desc.scripts.animate, ["walk"]);

  // Injected scripts
  assert.equal(desc.scripts.variables["variable.ishiga_gone"], "public");
  assert.equal(desc.scripts.initialize.length, 2);
  assert.equal(desc.scripts.initialize[0], "v.existing = 1;");
  assert.ok(desc.scripts.initialize[1].includes("v.ishiga_reach = 1;"));

  assert.equal(desc.scripts.pre_animation.length, 3);
  assert.ok(desc.scripts.pre_animation[0].includes("t.ishiga_slow"));
  assert.ok(!desc.scripts.pre_animation[0].includes("t.slow"));
  assert.ok(
    desc.scripts.pre_animation[1].includes("!q.is_in_ui && q.distance_from_camera > 8.0"),
  );
  assert.ok(desc.scripts.pre_animation[1].includes("math.max(64.0, 160 * v.ishiga_reach)"));
  assert.equal(desc.scripts.pre_animation[2], "v.existing = q.life_time;");

  // Wrapped render_controllers
  assert.deepEqual(desc.render_controllers[0], { "controller.render.husk": "!v.ishiga_gone" });
  assert.deepEqual(desc.render_controllers[1], {
    "controller.render.overlay": "!v.ishiga_gone && (q.is_baby)",
  });
  assert.deepEqual(desc.render_controllers[2], {
    "controller.render.already": "!v.ishiga_gone && q.is_moving",
  });
  assert.deepEqual(desc.render_controllers[3], {
    "controller.render.semicolon": "t.x = 1; return t.x;",
  });
  assert.deepEqual(desc.render_controllers[4], {
    "controller.render.arrow": "c.owning_entity -> v.foo",
  });

  // Idempotency check
  const second = patchClientEntity(res.doc, 160, "entity/dse.json");
  assert.equal(second.doc["minecraft:client_entity"].description.scripts.initialize.length, 2);
  assert.equal(second.doc["minecraft:client_entity"].description.scripts.pre_animation.length, 3);
});

test("patchAttachable enforces 55-set, non-player filename, format_version >= 1.10.0, and <= 1 arrow", () => {
  const { attachableIdentifiers } = loadGalliumMetadata(DEFAULT_REPO_ROOT);

  const playerSkipped = patchAttachable(
    {
      format_version: "1.26.30",
      "minecraft:attachable": {
        description: {
          identifier: "minecraft:diamond_chestplate",
          render_controllers: ["controller.render.armor"],
        },
      },
    },
    "attachables/diamond_chestplate.player.json",
    attachableIdentifiers,
  );
  assert.equal(playerSkipped.patched, false);
  assert.match(playerSkipped.skipReason, /player/i);

  const oldVerSkipped = patchAttachable(
    {
      format_version: "1.8.0",
      "minecraft:attachable": {
        description: {
          identifier: "minecraft:iron_helmet",
          render_controllers: ["controller.render.armor"],
        },
      },
    },
    "attachables/iron_helmet.json",
    attachableIdentifiers,
  );
  assert.equal(oldVerSkipped.patched, false);
  assert.match(oldVerSkipped.skipReason, /1\.10\.0/);

  const arrowSkipped = patchAttachable(
    {
      format_version: "1.10.0",
      "minecraft:attachable": {
        description: {
          identifier: "minecraft:golden_boots",
          render_controllers: [{ "controller.render.armor": "c.owning_entity -> v.flag" }],
        },
      },
    },
    "attachables/golden_boots.json",
    attachableIdentifiers,
  );
  assert.equal(arrowSkipped.patched, false);
  assert.equal(arrowSkipped.warnings.length, 1);

  const okArmor = patchAttachable(
    {
      format_version: "1.26.30",
      "minecraft:attachable": {
        description: {
          identifier: "minecraft:diamond_chestplate",
          render_controllers: [
            "controller.render.armor.v2",
            { "controller.render.armor.trim": "q.is_enchanted" },
          ],
        },
      },
    },
    "attachables/diamond_chestplate.json",
    attachableIdentifiers,
  );
  assert.equal(okArmor.patched, true);
  assert.equal(okArmor.wrappedCount, 2);

  const rcs = okArmor.doc["minecraft:attachable"].description.render_controllers;
  assert.deepEqual(rcs[0], {
    "controller.render.armor.v2": "!(c.owning_entity -> v.ishiga_gone)",
  });
  assert.deepEqual(rcs[1], {
    "controller.render.armor.trim": "!(c.owning_entity -> v.ishiga_gone) && (q.is_enchanted)",
  });
  for (const rc of rcs) {
    for (const cond of Object.values(rc)) {
      const arrows = cond.match(/->/g) ?? [];
      assert.ok(arrows.length <= 1, `Expected <= 1 arrow in "${cond}", got ${arrows.length}`);
    }
  }
});

test("runPatchRpCulling full pipeline with SP1 subpack, ZIP readback, and report verification", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "gallium-patch-rp-"));
  try {
    const inputDir = path.join(tmpDir, "third_party_rp");
    const { sourceUuid } = createSyntheticThirdPartyRp(inputDir);
    const outPath = path.join(tmpDir, "out", "gallium-overlay-sp1.mcpack");

    const { summary, reportText } = runPatchRpCulling({
      inputDir,
      outPath,
      subpack: "SP1",
    });

    assert.ok(fs.existsSync(outPath));
    assert.ok(fs.existsSync(`${outPath}.report.txt`));
    assert.equal(fs.readFileSync(`${outPath}.report.txt`, "utf8"), reportText);
    assert.ok(!reportText.includes("\r\n"), "Audit report must use LF line endings");

    const entries = readZipEntries(outPath);

    // Required root overlay files
    assert.ok(entries.has("manifest.json"));
    assert.ok(entries.has("texts/en_US.lang"));
    assert.ok(entries.has("animations/lease.animation.json"));

    // Patched entities: dse.json (husk) and sp1_vil_override.json (villager_v2 from SP1,
    // shadowing root_vil.json by identifier deduplication)
    assert.ok(entries.has("entity/dse.json"));
    assert.ok(entries.has("entity/sp1_vil_override.json"));
    assert.ok(!entries.has("entity/root_vil.json"), "Root villager must be shadowed by SP1");
    assert.ok(!entries.has("entity/player_custom.json"), "minecraft:player must never be patched");

    // Patched attachables: ONLY diamond_chestplate.json (1.26.30)
    assert.ok(entries.has("attachables/diamond_chestplate.json"));
    assert.ok(!entries.has("attachables/diamond_chestplate.player.json"));
    assert.ok(!entries.has("attachables/iron_helmet.json"));
    assert.ok(!entries.has("attachables/golden_boots.json"));
    assert.ok(!entries.has("attachables/custom_cape.json"));

    // Zero third-party textures/models/sounds copied
    for (const entryName of entries.keys()) {
      assert.ok(!entryName.startsWith("textures/"), `Unexpected texture entry: ${entryName}`);
      assert.ok(!entryName.startsWith("models/"), `Unexpected model entry: ${entryName}`);
      assert.ok(!entryName.startsWith("sounds/"), `Unexpected sound entry: ${entryName}`);
    }

    // Verify manifest.json invariants
    const manifest = JSON.parse(entries.get("manifest.json").toString("utf8"));
    assert.equal(manifest.format_version, 2);
    assert.deepEqual(manifest.header.version, [1, 3, 0]);
    assert.deepEqual(manifest.header.min_engine_version, [1, 21, 120]);
    assert.deepEqual(manifest.capabilities, ["pbr"]);
    assert.equal(manifest.metadata.product_type, "addon");
    assert.equal(manifest.dependencies, undefined);
    assert.equal(manifest.pack_scope, undefined);
    assert.match(manifest.header.uuid, RFC4122_V4_REGEX);
    assert.match(manifest.modules[0].uuid, RFC4122_V4_REGEX);
    assert.notEqual(manifest.header.uuid, manifest.modules[0].uuid);
    assert.notEqual(manifest.header.uuid, sourceUuid);
    assert.notEqual(manifest.modules[0].uuid, sourceUuid);

    const galliumMeta = loadGalliumMetadata(DEFAULT_REPO_ROOT);
    assert.ok(!galliumMeta.reservedUuids.has(manifest.header.uuid));
    assert.ok(!galliumMeta.reservedUuids.has(manifest.modules[0].uuid));

    // Verify texts/en_US.lang
    const lang = entries.get("texts/en_US.lang").toString("utf8");
    assert.ok(lang.includes("pack.name=Gallium Overlay - Synthetic Motion RP (SP1) v1.3.0"));

    // Verify animations/lease.animation.json matches Gallium verbatim
    assert.deepEqual(
      entries.get("animations/lease.animation.json"),
      galliumMeta.leaseAnimationRaw,
    );

    // Verify patched husk preserves scripts.scale and uses t.ishiga_slow + !q.is_in_ui
    const huskDoc = JSON.parse(entries.get("entity/dse.json").toString("utf8"));
    const huskDesc = huskDoc["minecraft:client_entity"].description;
    assert.equal(huskDesc.scripts.scale, "query.is_baby ? 0.55 : 1.0625");
    assert.equal(huskDesc.scripts.variables["variable.ishiga_gone"], "public");
    assert.equal(huskDesc.scripts.variables["variable.custom_flag"], "public");
    assert.ok(huskDesc.scripts.pre_animation[0].includes("t.ishiga_slow"));
    assert.ok(!huskDesc.scripts.pre_animation[0].includes("t.slow"));
    assert.ok(
      huskDesc.scripts.pre_animation[1].includes("!q.is_in_ui && q.distance_from_camera > 8.0"),
    );
    assert.deepEqual(huskDesc.render_controllers[0], {
      "controller.render.custom_husk_base": "!v.ishiga_gone",
    });
    assert.deepEqual(huskDesc.render_controllers[1], {
      "controller.render.custom_husk_overlay": "!v.ishiga_gone && (q.variant == 1)",
    });
    assert.deepEqual(huskDesc.render_controllers[2], {
      "controller.render.custom_husk_complex": "t.a = 1; return t.a > 0;",
    });

    // Verify patched armor attachable has <= 1 arrow per statement
    const armorDoc = JSON.parse(
      entries.get("attachables/diamond_chestplate.json").toString("utf8"),
    );
    for (const rc of armorDoc["minecraft:attachable"].description.render_controllers) {
      for (const cond of Object.values(rc)) {
        const arrows = cond.match(/->/g) ?? [];
        assert.ok(arrows.length <= 1);
      }
    }

    // Verify determinism across repeated runs
    const outPath2 = path.join(tmpDir, "out", "gallium-overlay-sp1-second.mcpack");
    const run2 = runPatchRpCulling({
      inputDir,
      outPath: outPath2,
      subpack: "SP1",
    });
    assert.equal(run2.summary.overlayHeaderUuid, summary.overlayHeaderUuid);
    assert.equal(run2.summary.overlayModuleUuid, summary.overlayModuleUuid);
    assert.deepEqual(fs.readFileSync(outPath), fs.readFileSync(outPath2));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("CLI supports --no-attachables, custom --report, and rejects invalid --subpack with valid list", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "gallium-patch-cli-"));
  try {
    const inputDir = path.join(tmpDir, "rp");
    createSyntheticThirdPartyRp(inputDir);

    // 1. Invalid subpack must exit non-zero and list SP0, SP1, SP2
    const badProc = spawnSync(
      process.execPath,
      [
        PATCHER_CLI,
        "--input",
        inputDir,
        "--out",
        path.join(tmpDir, "bad.mcpack"),
        "--subpack",
        "SP99",
      ],
      { encoding: "utf8" },
    );
    assert.notEqual(badProc.status, 0);
    assert.match(badProc.stderr, /SP0/);
    assert.match(badProc.stderr, /SP1/);
    assert.match(badProc.stderr, /SP2/);

    // 2. Valid run with --no-attachables and custom --report
    const outPath = path.join(tmpDir, "no-att.mcpack");
    const customReport = path.join(tmpDir, "custom-audit.txt");
    const okProc = spawnSync(
      process.execPath,
      [
        PATCHER_CLI,
        "--input",
        inputDir,
        "--out",
        outPath,
        "--subpack",
        "SP2",
        "--report",
        customReport,
        "--no-attachables",
      ],
      { encoding: "utf8" },
    );
    assert.equal(okProc.status, 0, okProc.stderr);
    assert.ok(fs.existsSync(outPath));
    assert.ok(fs.existsSync(customReport));

    const entries = readZipEntries(outPath);
    for (const entryName of entries.keys()) {
      assert.ok(
        !entryName.startsWith("attachables/"),
        `--no-attachables should omit ${entryName}`,
      );
    }
    const reportBody = fs.readFileSync(customReport, "utf8");
    assert.match(reportBody, /--no-attachables/);
    assert.match(reportBody, /Subpack:\s+SP2/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("resolveEffectivePackFiles preserves sibling obfuscated attachables sharing an identifier", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "gallium-patch-siblings-"));
  try {
    const makeArmor = (tag) =>
      `${JSON.stringify(
        {
          format_version: "1.26.30",
          "minecraft:attachable": {
            description: {
              identifier: "minecraft:diamond_chestplate",
              textures: { default: `textures/models/armor/${tag}` },
              render_controllers: ["controller.render.armor.v2"],
            },
          },
        },
        null,
        2,
      )}\n`;

    // Case 1: Two obfuscated attachables sharing minecraft:diamond_chestplate in the SAME subpack
    const sameSubpackDir = path.join(tmpDir, "same_subpack");
    writeFileEnsure(
      path.join(sameSubpackDir, "subpacks", "SP1", "attachables", "obf_a.json"),
      makeArmor("sp1_a"),
    );
    writeFileEnsure(
      path.join(sameSubpackDir, "subpacks", "SP1", "attachables", "obf_b.json"),
      makeArmor("sp1_b"),
    );

    const resSame = resolveEffectivePackFiles(sameSubpackDir, "SP1");
    const samePaths = resSame.attachables.map((a) => a.relPath);
    assert.deepEqual(samePaths, ["attachables/obf_a.json", "attachables/obf_b.json"]);

    // Case 2: Exact-path subpack override when root has both obf_a.json and obf_b.json
    const rootSiblingsDir = path.join(tmpDir, "root_siblings");
    writeFileEnsure(
      path.join(rootSiblingsDir, "attachables", "obf_a.json"),
      makeArmor("root_a"),
    );
    writeFileEnsure(
      path.join(rootSiblingsDir, "attachables", "obf_b.json"),
      makeArmor("root_b"),
    );
    writeFileEnsure(
      path.join(rootSiblingsDir, "subpacks", "SP2", "attachables", "obf_a.json"),
      makeArmor("sp2_a"),
    );

    const resOverride = resolveEffectivePackFiles(rootSiblingsDir, "SP2");
    const byPath = new Map(resOverride.attachables.map((a) => [a.relPath, a]));
    assert.deepEqual([...byPath.keys()], ["attachables/obf_a.json", "attachables/obf_b.json"]);
    assert.equal(byPath.get("attachables/obf_a.json").sourceLayer, "subpacks/SP2");
    assert.equal(
      byPath.get("attachables/obf_a.json").doc["minecraft:attachable"].description.textures.default,
      "textures/models/armor/sp2_a",
    );
    assert.equal(byPath.get("attachables/obf_b.json").sourceLayer, "root");
    assert.equal(
      byPath.get("attachables/obf_b.json").doc["minecraft:attachable"].description.textures.default,
      "textures/models/armor/root_b",
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("patchClientEntity and patchAttachable skip empty or whitespace render_controllers conditions with warning", () => {
  const { attachableIdentifiers } = loadGalliumMetadata(DEFAULT_REPO_ROOT);

  const entityRes = patchClientEntity(
    {
      format_version: "1.10.0",
      "minecraft:client_entity": {
        description: {
          identifier: "minecraft:husk",
          render_controllers: [
            { "controller.render.empty": "" },
            { "controller.render.spaces": "   \t  " },
            "controller.render.valid",
          ],
        },
      },
    },
    160,
    "entity/husk_empty.json",
  );
  assert.equal(entityRes.patched, true);
  assert.equal(entityRes.wrappedCount, 1);
  assert.equal(entityRes.warnings.length, 2);
  for (const w of entityRes.warnings) {
    assert.match(w, /empty condition; skipped wrapping/);
  }
  const entityRcs = entityRes.doc["minecraft:client_entity"].description.render_controllers;
  assert.deepEqual(entityRcs[0], { "controller.render.empty": "" });
  assert.deepEqual(entityRcs[1], { "controller.render.spaces": "   \t  " });
  assert.deepEqual(entityRcs[2], { "controller.render.valid": "!v.ishiga_gone" });
  assert.ok(!JSON.stringify(entityRcs).includes("&& ()"));

  const attachableAllEmpty = patchAttachable(
    {
      format_version: "1.26.30",
      "minecraft:attachable": {
        description: {
          identifier: "minecraft:diamond_chestplate",
          render_controllers: [
            { "controller.render.empty": "" },
            { "controller.render.spaces": "   " },
          ],
        },
      },
    },
    "attachables/diamond_chestplate.json",
    attachableIdentifiers,
  );
  assert.equal(attachableAllEmpty.patched, false);
  assert.equal(attachableAllEmpty.wrappedCount, 0);
  assert.equal(attachableAllEmpty.warnings.length, 2);
  for (const w of attachableAllEmpty.warnings) {
    assert.match(w, /empty condition; skipped wrapping/);
  }

  const attachableMixed = patchAttachable(
    {
      format_version: "1.26.30",
      "minecraft:attachable": {
        description: {
          identifier: "minecraft:diamond_chestplate",
          render_controllers: [
            { "controller.render.empty": "  " },
            "controller.render.armor.v2",
          ],
        },
      },
    },
    "attachables/diamond_chestplate.json",
    attachableIdentifiers,
  );
  assert.equal(attachableMixed.patched, true);
  assert.equal(attachableMixed.wrappedCount, 1);
  assert.equal(attachableMixed.warnings.length, 1);
  assert.match(attachableMixed.warnings[0], /empty condition; skipped wrapping/);
  const attRcs = attachableMixed.doc["minecraft:attachable"].description.render_controllers;
  assert.deepEqual(attRcs[0], { "controller.render.empty": "  " });
  assert.deepEqual(attRcs[1], {
    "controller.render.armor.v2": "!(c.owning_entity -> v.ishiga_gone)",
  });
  assert.ok(!JSON.stringify(attRcs).includes("&& ()"));
});

test("patchAttachable applies <= 32.0 distance gate to 29 humanoid armor IDs with <= 1 arrow and leaves non-armor uncapped", () => {
  const { attachableIdentifiers, humanoidArmorIdentifiers } = loadGalliumMetadata(DEFAULT_REPO_ROOT);
  assert.equal(humanoidArmorIdentifiers.size, 29);

  // Every one of the 29 humanoid armor identifiers gets the <= 32.0 gate
  for (const armorId of humanoidArmorIdentifiers) {
    const res = patchAttachable(
      {
        format_version: "1.26.30",
        "minecraft:attachable": {
          description: {
            identifier: armorId,
            render_controllers: [
              "controller.render.armor.v2",
              { "controller.render.armor.trim": "q.is_enchanted" },
            ],
          },
        },
      },
      `attachables/${armorId.replace("minecraft:", "")}.json`,
      attachableIdentifiers,
      humanoidArmorIdentifiers,
    );
    assert.equal(res.patched, true);
    assert.equal(res.armorDistanceGated, true);
    assert.equal(res.wrappedCount, 2);

    const rcs = res.doc["minecraft:attachable"].description.render_controllers;
    assert.deepEqual(rcs[0], {
      "controller.render.armor.v2":
        "!(c.owning_entity -> v.ishiga_gone) && (q.is_owner_identifier_any('minecraft:player', 'minecraft:armor_stand') || q.distance_from_camera <= 32.0)",
    });
    assert.deepEqual(rcs[1], {
      "controller.render.armor.trim":
        "!(c.owning_entity -> v.ishiga_gone) && (q.is_owner_identifier_any('minecraft:player', 'minecraft:armor_stand') || q.distance_from_camera <= 32.0) && (q.is_enchanted)",
    });
    for (const rc of rcs) {
      for (const cond of Object.values(rc)) {
        const arrows = cond.match(/->/g) ?? [];
        assert.equal(arrows.length, 1, `Expected 1 arrow in "${cond}", got ${arrows.length}`);
      }
    }
  }

  // Non-armor attachable from the 55-set remains uncapped (no <= 32.0 clause)
  const nonArmorId = [...attachableIdentifiers].find((id) => !humanoidArmorIdentifiers.has(id));
  assert.ok(nonArmorId, "Expected at least one non-armor attachable in Gallium 55-set");
  const nonArmorRes = patchAttachable(
    {
      format_version: "1.10.0",
      "minecraft:attachable": {
        description: {
          identifier: nonArmorId,
          render_controllers: [
            "controller.render.non_armor",
            { "controller.render.non_armor.glow": "q.is_enchanted" },
          ],
        },
      },
    },
    "attachables/non_armor.json",
    attachableIdentifiers,
    humanoidArmorIdentifiers,
  );
  assert.equal(nonArmorRes.patched, true);
  assert.equal(nonArmorRes.armorDistanceGated, false);
  assert.deepEqual(nonArmorRes.doc["minecraft:attachable"].description.render_controllers, [
    { "controller.render.non_armor": "!(c.owning_entity -> v.ishiga_gone)" },
    { "controller.render.non_armor.glow": "!(c.owning_entity -> v.ishiga_gone) && (q.is_enchanted)" },
  ]);
});

test("SP2 flipbook scaling, PBR particle scaling, --no-particles/--no-flipbooks, and --include-leaves", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "gallium-patch-visuals-"));
  try {
    const inputDir = path.join(tmpDir, "third_party_visuals_rp");
    createSyntheticThirdPartyRp(inputDir);

    // Root flipbook_textures.json (will be shadowed by SP2)
    writeFileEnsure(
      path.join(inputDir, "textures", "flipbook_textures.json"),
      `${JSON.stringify(
        [
          {
            flipbook_texture: "textures/blocks/root_water_still",
            atlas_tile: "still_water_grey",
            ticks_per_frame: 1,
            blend_frames: true,
          },
        ],
        null,
        2,
      )}\n`,
    );

    // SP2 flipbook_textures.json with UTF-8 BOM, JSONC comment, heavy tile + custom PBR tile
    writeFileEnsure(
      path.join(inputDir, "subpacks", "SP2", "textures", "flipbook_textures.json"),
      `\uFEFF// SP2 custom flipbooks\n${JSON.stringify(
        [
          {
            flipbook_texture: "textures/blocks/sp2_pbr_water_still",
            atlas_tile: "still_water_grey",
            ticks_per_frame: 2,
            blend_frames: true,
          },
          {
            flipbook_texture: "textures/blocks/sp2_pbr_neon_block",
            atlas_tile: "custom_neon_tile",
            ticks_per_frame: 2,
            blend_frames: true,
          },
        ],
        null,
        2,
      )}\n`,
    );

    // Root particle (will be shadowed by SP2 override with different relative path)
    writeFileEnsure(
      path.join(inputDir, "particles", "root_smoke.json"),
      `${JSON.stringify(
        {
          format_version: "1.10.0",
          particle_effect: {
            description: {
              identifier: "minecraft:basic_smoke_particle",
              basic_render_parameters: {
                material: "particles_alpha",
                texture: "textures/particle/root_pbr_smoke",
              },
            },
            components: {
              "minecraft:emitter_rate_steady": {
                spawn_rate: 20,
                max_particles: 40,
              },
            },
          },
        },
        null,
        2,
      )}\n`,
    );

    // SP2 nested particle overriding minecraft:basic_smoke_particle with custom PBR texture
    writeFileEnsure(
      path.join(inputDir, "subpacks", "SP2", "particles", "nested", "sp2_smoke.json"),
      `${JSON.stringify(
        {
          format_version: "1.10.0",
          particle_effect: {
            description: {
              identifier: "minecraft:basic_smoke_particle",
              basic_render_parameters: {
                material: "particles_alpha",
                texture: "textures/particle/sp2_pbr_smoke",
              },
            },
            components: {
              "minecraft:emitter_rate_steady": {
                spawn_rate: 20,
                max_particles: 40,
              },
            },
          },
        },
        null,
        2,
      )}\n`,
    );

    // Preserved single-cue particle (must NOT be emitted because scaling leaves it unchanged)
    writeFileEnsure(
      path.join(inputDir, "particles", "totem_cue.json"),
      `${JSON.stringify(
        {
          format_version: "1.10.0",
          particle_effect: {
            description: {
              identifier: "minecraft:totem_particle",
              basic_render_parameters: {
                material: "particles_alpha",
                texture: "textures/particle/sp2_pbr_totem",
              },
            },
            components: {
              "minecraft:emitter_rate_instant": {
                num_particles: 16,
              },
            },
          },
        },
        null,
        2,
      )}\n`,
    );

    // 1. Default SP2 run: scales flipbooks + particles, gates armor <= 32.0, omits leaves
    const defaultOut = path.join(tmpDir, "out", "sp2-default.mcpack");
    const { summary, reportText } = runPatchRpCulling({
      inputDir,
      outPath: defaultOut,
      subpack: "SP2",
    });

    const entries = readZipEntries(defaultOut);

    // Verify armor <= 32.0 gate in generated archive
    const armorDoc = JSON.parse(
      entries.get("attachables/diamond_chestplate.json").toString("utf8"),
    );
    assert.deepEqual(armorDoc["minecraft:attachable"].description.render_controllers[0], {
      "controller.render.armor.v2":
        "!(c.owning_entity -> v.ishiga_gone) && (q.is_owner_identifier_any('minecraft:player', 'minecraft:armor_stand') || q.distance_from_camera <= 32.0)",
    });

    // Verify SP2 flipbooks scaled in-place preserving custom texture paths
    assert.ok(entries.has("textures/flipbook_textures.json"));
    const flipbooks = JSON.parse(entries.get("textures/flipbook_textures.json").toString("utf8"));
    assert.equal(flipbooks.length, 2);
    assert.equal(flipbooks[0].flipbook_texture, "textures/blocks/sp2_pbr_water_still");
    assert.equal(flipbooks[0].atlas_tile, "still_water_grey");
    assert.equal(flipbooks[0].ticks_per_frame, 5);
    assert.equal(flipbooks[0].blend_frames, false);
    assert.equal(flipbooks[1].flipbook_texture, "textures/blocks/sp2_pbr_neon_block");
    assert.equal(flipbooks[1].ticks_per_frame, 5);

    // Verify SP2 particle scaled in-place, shadowing root, preserving custom PBR texture
    assert.ok(entries.has("particles/nested/sp2_smoke.json"));
    assert.ok(!entries.has("particles/root_smoke.json"), "SP2 particle must shadow root by ID");
    assert.ok(!entries.has("particles/totem_cue.json"), "Unchanged preserved particle must be omitted");
    const scaledParticle = JSON.parse(entries.get("particles/nested/sp2_smoke.json").toString("utf8"));
    assert.equal(
      scaledParticle.particle_effect.description.identifier,
      "minecraft:basic_smoke_particle",
    );
    assert.equal(
      scaledParticle.particle_effect.description.basic_render_parameters.texture,
      "textures/particle/sp2_pbr_smoke",
    );
    assert.equal(
      scaledParticle.particle_effect.components["minecraft:emitter_rate_steady"].max_particles,
      10,
    );
    assert.equal(
      scaledParticle.particle_effect.components["minecraft:emitter_rate_steady"].spawn_rate,
      5,
    );

    // Verify leaves are NOT included by default
    for (const entryName of entries.keys()) {
      assert.ok(
        !entryName.startsWith("textures/blocks/"),
        `Leaf texture ${entryName} must not be included without --include-leaves`,
      );
    }

    // Verify audit report counts
    assert.equal(summary.flipbookEntriesScaled, 2);
    assert.equal(summary.flipbooksSourceLayer, "subpacks/SP2");
    assert.equal(summary.patchedParticles.length, 1);
    assert.equal(summary.skippedParticles.length, 1);
    assert.equal(summary.includedLeaves.length, 0);
    assert.match(reportText, /Particles scaled:\s+1/);
    assert.match(reportText, /Flipbooks scaled:\s+2 \(layer=subpacks\/SP2\)/);
    assert.match(reportText, /Fast leaf textures:\s+0/);

    // 2. CLI run with --no-particles --no-flipbooks --include-leaves
    const flagsOut = path.join(tmpDir, "out", "sp2-flags.mcpack");
    const flagsReport = path.join(tmpDir, "out", "sp2-flags.report.txt");
    const proc = spawnSync(
      process.execPath,
      [
        PATCHER_CLI,
        "--input",
        inputDir,
        "--out",
        flagsOut,
        "--subpack",
        "SP2",
        "--report",
        flagsReport,
        "--no-particles",
        "--no-flipbooks",
        "--include-leaves",
      ],
      { encoding: "utf8" },
    );
    assert.equal(proc.status, 0, proc.stderr);
    assert.match(proc.stdout, /0\/2 particles, 0 flipbook\(s\), 14 leaf texture\(s\)/);

    const flagEntries = readZipEntries(flagsOut);
    assert.ok(!flagEntries.has("textures/flipbook_textures.json"));
    for (const entryName of flagEntries.keys()) {
      assert.ok(!entryName.startsWith("particles/"), `--no-particles should omit ${entryName}`);
    }

    // Verify all 14 Gallium fast opaque leaf PNGs were copied byte-for-byte
    const galliumMeta = loadGalliumMetadata(DEFAULT_REPO_ROOT);
    assert.equal(galliumMeta.leafBlockTextures.length, 14);
    let leafCount = 0;
    for (const leaf of galliumMeta.leafBlockTextures) {
      assert.ok(flagEntries.has(leaf.relPath), `Missing leaf texture ${leaf.relPath}`);
      assert.deepEqual(flagEntries.get(leaf.relPath), leaf.data);
      leafCount += 1;
    }
    assert.equal(leafCount, 14);

    const flagsReportBody = fs.readFileSync(flagsReport, "utf8");
    assert.match(flagsReportBody, /Scale Particles:\s+no \(--no-particles\)/);
    assert.match(flagsReportBody, /Scale Flipbooks:\s+no \(--no-flipbooks\)/);
    assert.match(flagsReportBody, /Include Leaves:\s+yes \(--include-leaves\)/);
    assert.match(flagsReportBody, /Fast leaf textures:\s+14/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("tools/patch-rp-culling.mjs and this test file adhere to strict 7-bit ASCII LF hygiene", () => {
  for (const filePath of [PATCHER_CLI, fileURLToPath(import.meta.url)]) {
    const buf = fs.readFileSync(filePath);
    for (let i = 0; i < buf.length; i++) {
      const b = buf[i];
      assert.ok(b !== 0x0d, `${filePath}: found CR byte at offset ${i}`);
      assert.ok(b <= 0x7f, `${filePath}: found non-ASCII byte 0x${b.toString(16)} at offset ${i}`);
    }
  }
});
