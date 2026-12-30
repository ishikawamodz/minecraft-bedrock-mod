import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { CULLABLE_ENTITY_NAMES } from "../../packs/gallium/bp/scripts/core/occlusionLogic.js";

const ROOT = path.resolve(import.meta.dirname, "../..");
const BP_DIR = path.join(ROOT, "packs/gallium/bp");
const RP_DIR = path.join(ROOT, "packs/gallium/rp");

describe("Gallium manifests, RP assets, and Default+Still invariants", () => {
  it("declares lockstep 1.0.2 manifests with mutual BP <-> RP UUID dependencies and product_type addon", () => {
    const bp = JSON.parse(fs.readFileSync(path.join(BP_DIR, "manifest.json"), "utf8"));
    const rp = JSON.parse(fs.readFileSync(path.join(RP_DIR, "manifest.json"), "utf8"));

    assert.deepEqual(bp.header.version, [1, 0, 2]);
    assert.deepEqual(rp.header.version, [1, 0, 2]);
    assert.equal(bp.metadata?.product_type, "addon");
    assert.equal(rp.metadata?.product_type, "addon");
    assert.deepEqual(bp.metadata?.authors, ["ishikawamodz", "TheDemonTuan"]);
    assert.deepEqual(rp.metadata?.authors, ["ishikawamodz", "TheDemonTuan"]);
    assert.ok(rp.capabilities?.includes("pbr"));

    const serverDep = bp.dependencies.find((d) => d.module_name === "@minecraft/server");
    assert.equal(serverDep?.version, "2.6.0");

    const bpToRp = bp.dependencies.find((d) => d.uuid === rp.header.uuid);
    assert.deepEqual(bpToRp?.version, [1, 0, 2]);

    const rpToBp = rp.dependencies.find((d) => d.uuid === bp.header.uuid);
    assert.deepEqual(rpToBp?.version, [1, 0, 2]);

    const bpLang = fs.readFileSync(path.join(BP_DIR, "texts/en_US.lang"), "utf8");
    const rpLang = fs.readFileSync(path.join(RP_DIR, "texts/en_US.lang"), "utf8");
    assert.match(bpLang, /^pack\.name=Gallium BP v1\.0\.2$/m);
    assert.match(rpLang, /^pack\.name=Gallium RP v1\.0\.2$/m);
  });

  it("enforces exact 1-to-1 parity between BP CULLABLE_ENTITY_NAMES and RP entity/*.entity.json files", () => {
    const rpEntityNames = fs
      .readdirSync(path.join(RP_DIR, "entity"))
      .filter((f) => f.endsWith(".entity.json"))
      .map((f) => f.slice(0, -".entity.json".length))
      .sort();
    const bpEntityNames = [...CULLABLE_ENTITY_NAMES].sort();
    assert.deepEqual(bpEntityNames, rpEntityNames);
  });

  it("preserves 3 ishiga clearer fogs, 14 fast opaque leaf PNGs, 83 flipbooks, and 181 particles", () => {
    const fogFiles = fs.readdirSync(path.join(RP_DIR, "fogs")).sort();
    assert.deepEqual(fogFiles, ["clearer_end.json", "clearer_nether.json", "clearer_overworld.json"]);
    for (const f of fogFiles) {
      const parsed = JSON.parse(fs.readFileSync(path.join(RP_DIR, "fogs", f), "utf8"));
      const id = parsed["minecraft:fog_settings"].description.identifier;
      assert.ok(id.startsWith("ishiga:clearer_"), `expected ishiga:clearer_* fog ID, got ${id}`);
    }

    const leafFiles = fs.readdirSync(path.join(RP_DIR, "textures/blocks")).filter((f) => f.endsWith(".png"));
    assert.equal(leafFiles.length, 14);

    const flipbooks = JSON.parse(fs.readFileSync(path.join(RP_DIR, "textures/flipbook_textures.json"), "utf8"));
    assert.equal(flipbooks.length, 83);

    const particles = fs.readdirSync(path.join(RP_DIR, "particles")).filter((f) => f.endsWith(".json"));
    assert.equal(particles.length, 181);
  });

  it("includes exactly 93 non-boss Default entities, 55 uncapped Default attachables, and 43 non-boss still leg-freeze transitions", () => {
    const entityFiles = fs.readdirSync(path.join(RP_DIR, "entity")).filter((f) => f.endsWith(".json")).sort();
    assert.equal(entityFiles.length, 93);
    for (const boss of ["elder_guardian.entity.json", "warden.entity.json", "wither.entity.json"]) {
      assert.ok(!entityFiles.includes(boss), `boss entity ${boss} must be excluded`);
    }

    let stillEntityCount = 0;
    for (const f of entityFiles) {
      const txt = fs.readFileSync(path.join(RP_DIR, "entity", f), "utf8");
      assert.ok(!txt.includes("tdt_"), `${f} must not reference tdt_* identifiers`);
      assert.ok(!txt.includes("> 43 * v.ishiga_reach"), `${f} must keep Default draw distance, not Balanced 43`);
      const parsed = JSON.parse(txt);
      const anims = parsed["minecraft:client_entity"].description.animations ?? {};
      if (anims.ishiga_still) {
        assert.ok(anims.ishiga_still.startsWith("animation.ishiga."), `${f} ishiga_still must use ishiga namespace`);
        stillEntityCount += 1;
      }
    }
    assert.equal(stillEntityCount, 43);

    // Verify pig keeps Default 99 * v.ishiga_reach and conditional saddle without < 32 gate
    const pigTxt = fs.readFileSync(path.join(RP_DIR, "entity/pig.entity.json"), "utf8");
    assert.ok(pigTxt.includes("99 * v.ishiga_reach"));
    assert.ok(!pigTxt.includes("< 32"));

    // Verify villager_v2 & zombie_villager_v2 keep Default render controllers + ishiga_still
    for (const vFile of ["villager_v2.entity.json", "zombie_villager_v2.entity.json"]) {
      const vParsed = JSON.parse(fs.readFileSync(path.join(RP_DIR, "entity", vFile), "utf8"));
      assert.ok(vParsed["minecraft:client_entity"].description.animations.ishiga_still);
    }

    // Verify single-layer villager assets & legacy textures are strictly excluded
    assert.ok(!fs.existsSync(path.join(RP_DIR, "render_controllers")));
    assert.ok(!fs.existsSync(path.join(RP_DIR, "textures/tdt_lightstep")));

    // Verify 55 Default attachables have zero < 32 distance gates
    const walk = (d) =>
      fs.readdirSync(d, { withFileTypes: true }).flatMap((e) =>
        e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)],
      );
    const attachables = walk(path.join(RP_DIR, "attachables")).filter((f) => f.endsWith(".json"));
    assert.equal(attachables.length, 55);
    for (const af of attachables) {
      const txt = fs.readFileSync(af, "utf8");
      assert.ok(!txt.includes("< 32"), `${af} must not contain Balanced < 32 gate`);
      assert.ok(!txt.includes("tdt_"), `${af} must not reference tdt_* identifiers`);
    }
  });

  it("defines 43 non-boss .still animations, 98 non-boss controllers, and lockstep lease animations under ishiga", () => {
    const lease = JSON.parse(fs.readFileSync(path.join(RP_DIR, "animations/lease.animation.json"), "utf8"));
    assert.ok(lease.animations["animation.ishiga.show"]);
    for (let d = 5; d <= 80; d += 5) {
      assert.ok(lease.animations[`animation.ishiga.hide_${d}`], `missing hide_${d}`);
    }

    const motionsAnim = JSON.parse(fs.readFileSync(path.join(RP_DIR, "animations/motions.animation.json"), "utf8"));
    const animKeys = Object.keys(motionsAnim.animations);
    const stillKeys = animKeys.filter((k) => k.endsWith(".still"));
    assert.equal(stillKeys.length, 43);
    for (const k of animKeys) {
      assert.ok(k.startsWith("animation.ishiga."), `unexpected anim key ${k}`);
      assert.ok(!/\.(elder_guardian|warden|wither)(?:\.|$)/.test(k), `boss anim key ${k} must be excluded`);
    }

    const motionsAc = JSON.parse(fs.readFileSync(path.join(RP_DIR, "animation_controllers/motions.json"), "utf8"));
    const acKeys = Object.keys(motionsAc.animation_controllers);
    assert.equal(acKeys.length, 98);
    let farStates = 0;
    for (const [k, def] of Object.entries(motionsAc.animation_controllers)) {
      assert.ok(k.startsWith("controller.animation.ishiga."), `unexpected AC key ${k}`);
      assert.ok(!/\.(elder_guardian|warden|wither)(?:\.|$)/.test(k), `boss AC key ${k} must be excluded`);
      if (def.states?.far) {
        farStates += 1;
        assert.deepEqual(def.states.far.animations, ["ishiga_still"]);
        assert.ok(JSON.stringify(def.states.calm?.transitions).includes("> 42"));
        assert.ok(JSON.stringify(def.states.far.transitions).includes("< 40"));
      }
    }
    assert.equal(farStates, 43);
  });

  it("enforces zero tdt_ identifiers anywhere under packs/gallium/ and strips legacy HEAP clustering", () => {
    assert.ok(!fs.existsSync(path.join(BP_DIR, "scripts/tdt_update.js")));
    const walk = (d) =>
      fs.readdirSync(d, { withFileTypes: true }).flatMap((e) =>
        e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)],
      );
    for (const file of walk(path.join(ROOT, "packs/gallium"))) {
      if (!/\.(json|js|mjs|lang)$/i.test(file)) continue;
      const txt = fs.readFileSync(file, "utf8");
      assert.ok(!txt.includes("tdt_"), `${path.relative(ROOT, file)} must not contain any tdt_ identifier`);
    }
    for (const sf of walk(path.join(BP_DIR, "scripts"))) {
      const txt = fs.readFileSync(sf, "utf8");
      assert.ok(!txt.includes("const HEAP"), `${sf} must not contain legacy HEAP clustering`);
    }
  });
});
