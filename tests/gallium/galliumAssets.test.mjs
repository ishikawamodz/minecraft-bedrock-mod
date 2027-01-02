import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { CULLABLE_ENTITY_NAMES } from "../../packs/gallium/bp/scripts/core/occlusionLogic.js";
import { checkXref } from "../../tools/checks/xref.mjs";

const ROOT = path.resolve(import.meta.dirname, "../..");
const BP_DIR = path.join(ROOT, "packs/gallium/bp");
const RP_DIR = path.join(ROOT, "packs/gallium/rp");

const HUMANOID_ARMOR_ATTACHABLES = [
  ...["chainmail", "copper", "diamond", "golden", "iron", "leather", "netherite"].flatMap((tier) =>
    ["boots", "chestplate", "helmet", "leggings"].map((slot) => `${tier}_${slot}.json`),
  ),
  "turtle_shell_helmet.json",
].sort();

const GATED_MOTIONS_LOOK_AT_TARGETS = {
  "controller.animation.ishiga.armadillo": "look_at_target_controller",
  "controller.animation.ishiga.breeze": "look_at_controller",
  "controller.animation.ishiga.cat": "look_at_target.controller",
  "controller.animation.ishiga.copper_golem": "look_at_target",
  "controller.animation.ishiga.creaking": "look_at_target_controller",
  "controller.animation.ishiga.frostbite": "look_at_target_controller",
  "controller.animation.ishiga.ocelot": "look_at_target.controller",
  "controller.animation.ishiga.piglin": "look_at_target_controller",
  "controller.animation.ishiga.piglin_brute": "look_at_target_controller",
  "controller.animation.ishiga.sheep": "look_at_target",
  "controller.animation.ishiga.shulker": "look_at_target",
  "controller.animation.ishiga.vex": "look_at_target",
  "controller.animation.ishiga.vindicator": "controller_look_at_target",
};

describe("Gallium manifests, RP assets, and Default+Still invariants", () => {
  it("declares lockstep 1.3.0 manifests with [1, 26, 70], @minecraft/server 2.12.0 + @minecraft/server-ui 2.0.0, mutual BP <-> RP UUID dependencies, and product_type addon", () => {
    const bp = JSON.parse(fs.readFileSync(path.join(BP_DIR, "manifest.json"), "utf8"));
    const rp = JSON.parse(fs.readFileSync(path.join(RP_DIR, "manifest.json"), "utf8"));

    assert.deepEqual(bp.header.version, [1, 3, 0]);
    assert.deepEqual(rp.header.version, [1, 3, 0]);
    assert.deepEqual(bp.header.min_engine_version, [1, 26, 70]);
    assert.deepEqual(rp.header.min_engine_version, [1, 26, 70]);
    assert.equal(bp.metadata?.product_type, "addon");
    assert.equal(rp.metadata?.product_type, "addon");
    assert.deepEqual(bp.metadata?.authors, ["ishikawamodz", "TheDemonTuan"]);
    assert.deepEqual(rp.metadata?.authors, ["ishikawamodz", "TheDemonTuan"]);
    assert.ok(rp.capabilities?.includes("pbr"));

    const serverDep = bp.dependencies.find((d) => d.module_name === "@minecraft/server");
    assert.equal(serverDep?.version, "2.12.0");

    const uiDep = bp.dependencies.find((d) => d.module_name === "@minecraft/server-ui");
    assert.equal(uiDep?.version, "2.0.0");

    const bpToRp = bp.dependencies.find((d) => d.uuid === rp.header.uuid);
    assert.deepEqual(bpToRp?.version, [1, 3, 0]);

    const rpToBp = rp.dependencies.find((d) => d.uuid === bp.header.uuid);
    assert.deepEqual(rpToBp?.version, [1, 3, 0]);

    const bpLang = fs.readFileSync(path.join(BP_DIR, "texts/en_US.lang"), "utf8");
    const rpLang = fs.readFileSync(path.join(RP_DIR, "texts/en_US.lang"), "utf8");
    assert.match(bpLang, /^pack\.name=Gallium BP v1\.3\.0$/m);
    assert.match(rpLang, /^pack\.name=Gallium RP v1\.3\.0$/m);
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

  it("includes exactly 93 non-boss Default entities, 55 attachables, and 43 non-boss still leg-freeze transitions", () => {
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

    // Verify 55 attachables have zero Balanced < 32 gates and zero tdt_ tokens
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

  it("enforces RenderDragon FPS wave invariants (villager badge <= 24, distant look_at < 40, 29 armor attachables <= 32, zero player overrides, ASCII & XRef)", () => {
    const walk = (d) =>
      fs.readdirSync(d, { withFileTypes: true }).flatMap((e) =>
        e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)],
      );
    const allRpFiles = walk(RP_DIR);

    // 1. Zero player.entity.json, player.json, or *.player.json overrides anywhere under packs/gallium/rp/
    for (const file of allRpFiles) {
      const base = path.basename(file).toLowerCase();
      assert.notEqual(base, "player.entity.json", `${file}: player.entity.json is forbidden`);
      assert.notEqual(base, "player.json", `${file}: player.json is forbidden`);
      assert.ok(!base.endsWith(".player.json"), `${file}: *.player.json attachable override is forbidden`);
    }

    // 2. villager_v2.entity.json gates villager_v3_level <= 24.0 while keeping base/masked un-gated by distance
    const villager = JSON.parse(fs.readFileSync(path.join(RP_DIR, "entity/villager_v2.entity.json"), "utf8"));
    const villagerRcs = villager["minecraft:client_entity"].description.render_controllers;
    const rcMap = Object.assign({}, ...villagerRcs);
    assert.equal(rcMap["controller.render.villager_v3_base"], "!v.ishiga_gone");
    assert.equal(rcMap["controller.render.villager_v3_masked"], "!v.ishiga_gone");
    const levelCond = rcMap["controller.render.villager_v3_level"];
    assert.equal(typeof levelCond, "string");
    assert.ok(levelCond.includes("!v.ishiga_gone"), "villager_v3_level must preserve !v.ishiga_gone");
    assert.ok(
      levelCond.includes("q.distance_from_camera <= 24.0"),
      "villager_v3_level must gate draw pass to q.distance_from_camera <= 24.0",
    );

    // 3. copper_golem.entity.json gates ambient idle_controller to !v.ishiga_gone && q.distance_from_camera < 40.0
    const copperGolem = JSON.parse(fs.readFileSync(path.join(RP_DIR, "entity/copper_golem.entity.json"), "utf8"));
    const cgIdle = copperGolem["minecraft:client_entity"].description.scripts.animate.find(
      (entry) => typeof entry === "object" && "idle_controller" in entry,
    );
    assert.ok(cgIdle, "copper_golem must define idle_controller in scripts.animate");
    assert.ok(cgIdle.idle_controller.includes("!v.ishiga_gone"));
    assert.ok(cgIdle.idle_controller.includes("q.distance_from_camera < 40.0"));

    // 4. All 13 non-.still look_at_target controllers in motions.json are gated to q.distance_from_camera < 40.0
    const motionsAc = JSON.parse(fs.readFileSync(path.join(RP_DIR, "animation_controllers/motions.json"), "utf8"));
    for (const [acName, animKey] of Object.entries(GATED_MOTIONS_LOOK_AT_TARGETS)) {
      const def = motionsAc.animation_controllers[acName];
      assert.ok(def, `missing controller ${acName}`);
      const state = def.states.default ?? def.states.calm;
      const entry = state.animations.find((a) => typeof a === "object" && animKey in a);
      assert.ok(entry, `${acName} must gate ${animKey} as a conditional animation object`);
      assert.equal(entry[animKey], "q.distance_from_camera < 40.0");
    }

    // 5. All 29 humanoid armor attachables gate controller.render.armor.v2 to <= 32.0 and exempt player + armor_stand
    assert.equal(HUMANOID_ARMOR_ATTACHABLES.length, 29);
    const armorSet = new Set(HUMANOID_ARMOR_ATTACHABLES);
    const attachableFiles = walk(path.join(RP_DIR, "attachables")).filter((f) => f.endsWith(".json"));
    let matchedArmor = 0;
    for (const af of attachableFiles) {
      const base = path.basename(af);
      const parsed = JSON.parse(fs.readFileSync(af, "utf8"));
      const rcs = parsed["minecraft:attachable"].description.render_controllers;
      assert.equal(rcs.length, 1);
      const [rcName, cond] = Object.entries(rcs[0])[0];
      if (armorSet.has(base)) {
        matchedArmor += 1;
        assert.equal(rcName, "controller.render.armor.v2", `${base} must keep vanilla controller.render.armor.v2`);
        assert.ok(cond.includes("!(c.owning_entity -> v.ishiga_gone)"), `${base} must preserve ishiga_gone check`);
        assert.ok(
          cond.includes("q.is_owner_identifier_any('minecraft:player', 'minecraft:armor_stand')"),
          `${base} must exempt minecraft:player and minecraft:armor_stand`,
        );
        assert.ok(
          cond.includes("q.distance_from_camera <= 32.0"),
          `${base} must distance-gate mob armor to <= 32.0`,
        );
      } else {
        assert.equal(cond, "!(c.owning_entity -> v.ishiga_gone)", `non-armor attachable ${base} must stay uncapped`);
      }
    }
    assert.equal(matchedArmor, 29);

    // 6. Strict 7-bit ASCII and zero tdt_* across all RP entity, animation_controllers, and attachables JSON files
    for (const sub of ["entity", "animation_controllers", "attachables"]) {
      for (const file of walk(path.join(RP_DIR, sub)).filter((f) => f.endsWith(".json"))) {
        const buf = fs.readFileSync(file);
        for (let i = 0; i < buf.length; i++) {
          assert.ok(buf[i] <= 0x7f, `${path.relative(ROOT, file)} contains non-ASCII byte 0x${buf[i].toString(16)} at ${i}`);
        }
        assert.ok(!buf.toString("utf8").includes("tdt_"), `${path.relative(ROOT, file)} must not contain tdt_`);
      }
    }

    // 7. Stage 4 XRef + Molang parser passes with 0 errors
    const xref = checkXref(path.join(ROOT, "packs"));
    assert.equal(xref.ok, true, xref.errors.join("\n"));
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

  it("enforces v1.2.1 close-range visibility floor, zero scale-zeroing, reach >= 0.85, draw >= 64, and single-arrow attachable Molang", () => {
    const entityFiles = fs.readdirSync(path.join(RP_DIR, "entity")).filter((f) => f.endsWith(".entity.json")).sort();
    assert.equal(entityFiles.length, 93);

    for (const f of entityFiles) {
      const parsed = JSON.parse(fs.readFileSync(path.join(RP_DIR, "entity", f), "utf8"));
      const scripts = parsed["minecraft:client_entity"].description.scripts;

      if (scripts.scale !== undefined) {
        assert.ok(
          !String(scripts.scale).includes("ishiga_gone"),
          `${f}: scripts.scale must not zero-scale on v.ishiga_gone`,
        );
      }

      const preAnim = scripts.pre_animation ?? [];
      const reachLine = preAnim.find((line) => line.includes("v.ishiga_reach = math.clamp("));
      assert.ok(reachLine, `${f}: missing v.ishiga_reach clamp line`);
      assert.ok(reachLine.includes(", 0.85, 1);"), `${f}: v.ishiga_reach floor must be 0.85`);
      assert.ok(!reachLine.includes(", 0.4, 1);"), `${f}: v.ishiga_reach floor must not be 0.4`);

      const goneLine = preAnim.find((line) => line.startsWith("v.ishiga_gone = "));
      assert.ok(goneLine, `${f}: missing v.ishiga_gone line`);
      assert.ok(
        goneLine.startsWith("v.ishiga_gone = q.distance_from_camera > 8.0 && ("),
        `${f}: v.ishiga_gone must enforce > 8.0 close-range floor`,
      );
      assert.ok(
        !goneLine.includes("graphics_mode_is_any"),
        `${f}: must not use 0-block Simple/Fancy off-screen bypass`,
      );
      assert.ok(
        goneLine.includes("(!q.is_on_screen && q.distance_from_camera > 24.0)"),
        `${f}: !q.is_on_screen must only fire beyond 24.0 blocks`,
      );
      assert.match(
        goneLine,
        /q\.distance_from_camera > math\.max\(64\.0, \d+ \* v\.ishiga_reach\)/,
        `${f}: draw distance must enforce >= 64.0 block floor`,
      );
    }

    const armorSet = new Set(HUMANOID_ARMOR_ATTACHABLES);
    const walk = (d) =>
      fs.readdirSync(d, { withFileTypes: true }).flatMap((e) =>
        e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)],
      );
    const attachableFiles = walk(path.join(RP_DIR, "attachables")).filter((f) => f.endsWith(".json"));
    assert.equal(attachableFiles.length, 55);
    for (const af of attachableFiles) {
      const base = path.basename(af);
      const parsed = JSON.parse(fs.readFileSync(af, "utf8"));
      for (const rcObj of parsed["minecraft:attachable"].description.render_controllers) {
        const [, cond] = Object.entries(rcObj)[0];
        assert.ok(
          (cond.match(/->/g) ?? []).length <= 1,
          `${base}: Bedrock Molang forbids multiple '->' arrow operators in one statement: ${cond}`,
        );
        if (armorSet.has(base)) {
          assert.equal(
            cond,
            "!(c.owning_entity -> v.ishiga_gone) && (q.is_owner_identifier_any('minecraft:player', 'minecraft:armor_stand') || q.distance_from_camera <= 32.0)",
            `${base}: armor attachable must keep exact single-arrow render_controller condition`,
          );
        }
      }
    }
  });

  it("enforces v1.3.0 RenderDragon audit: scripts.initialize on all 93 entities, 100% opaque alpha=255 on all 14 leaf PNGs, and <=1 arrow across all attachable Molang", () => {
    const entityFiles = fs.readdirSync(path.join(RP_DIR, "entity")).filter((f) => f.endsWith(".entity.json")).sort();
    assert.equal(entityFiles.length, 93);
    for (const f of entityFiles) {
      const parsed = JSON.parse(fs.readFileSync(path.join(RP_DIR, "entity", f), "utf8"));
      const scripts = parsed["minecraft:client_entity"].description.scripts ?? {};
      const init = scripts.initialize ?? [];
      assert.ok(Array.isArray(init) && init.length > 0, `${f}: missing scripts.initialize`);
      const joinedInit = init.join(" ");
      for (const token of ["v.ishiga_reach", "v.ishiga_gone", "v.ishiga_hide_until", "v.ishiga_hide_at"]) {
        assert.ok(joinedInit.includes(token), `${f}: scripts.initialize must initialize ${token}`);
      }
      assert.equal(
        scripts.variables?.["variable.ishiga_gone"],
        "public",
        `${f}: variable.ishiga_gone must be declared public`,
      );
    }

    // All 14 fast leaf PNGs must be 100% opaque RGBA (alpha === 255 everywhere, zero tRNS chunk)
    const leafDir = path.join(RP_DIR, "textures/blocks");
    const leafFiles = fs.readdirSync(leafDir).filter((f) => f.endsWith(".png")).sort();
    assert.equal(leafFiles.length, 14);
    for (const lf of leafFiles) {
      const buf = fs.readFileSync(path.join(leafDir, lf));
      const w = buf.readUInt32BE(16);
      const h = buf.readUInt32BE(20);
      const bitDepth = buf[24];
      const colorType = buf[25];
      assert.equal(w, 16, `${lf}: expected 16px width`);
      assert.equal(h, 16, `${lf}: expected 16px height`);
      assert.equal(bitDepth, 8, `${lf}: expected 8-bit depth`);
      assert.ok(colorType === 2 || colorType === 6, `${lf}: expected opaque RGB/RGBA colorType, got ${colorType}`);

      let pos = 8;
      const idats = [];
      while (pos < buf.length) {
        const len = buf.readUInt32BE(pos);
        const type = buf.toString("ascii", pos + 4, pos + 8);
        assert.notEqual(type, "tRNS", `${lf}: opaque leaf PNG must not contain tRNS chunk`);
        if (type === "IDAT") idats.push(buf.subarray(pos + 8, pos + 8 + len));
        pos += 12 + len;
      }

      if (colorType === 6) {
        const raw = zlib.inflateSync(Buffer.concat(idats));
        const stride = w * 4;
        const prev = new Uint8Array(stride);
        const cur = new Uint8Array(stride);
        let idx = 0;
        for (let y = 0; y < h; y++) {
          const filter = raw[idx++];
          for (let x = 0; x < stride; x++) {
            const a = x >= 4 ? cur[x - 4] : 0;
            const b = prev[x];
            const c = x >= 4 ? prev[x - 4] : 0;
            let v = raw[idx++];
            if (filter === 1) v = (v + a) & 255;
            else if (filter === 2) v = (v + b) & 255;
            else if (filter === 3) v = (v + ((a + b) >> 1)) & 255;
            else if (filter === 4) {
              const p = a + b - c;
              const pa = Math.abs(p - a);
              const pb = Math.abs(p - b);
              const pc = Math.abs(p - c);
              v = (v + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c)) & 255;
            }
            cur[x] = v;
          }
          for (let px = 0; px < w; px++) {
            assert.equal(cur[px * 4 + 3], 255, `${lf}: pixel (${px},${y}) must be fully opaque (alpha=255)`);
          }
          prev.set(cur);
        }
      }
    }

    // All 55 attachables: every Molang string across scripts and render_controllers has <= 1 '->' operator
    const walk = (d) =>
      fs.readdirSync(d, { withFileTypes: true }).flatMap((e) =>
        e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)],
      );
    const attachables = walk(path.join(RP_DIR, "attachables")).filter((f) => f.endsWith(".json"));
    assert.equal(attachables.length, 55);
    for (const af of attachables) {
      const parsed = JSON.parse(fs.readFileSync(af, "utf8"));
      const desc = parsed["minecraft:attachable"].description;
      const exprs = [];
      for (const listKey of ["initialize", "pre_animation"]) {
        if (Array.isArray(desc.scripts?.[listKey])) {
          exprs.push(...desc.scripts[listKey]);
        }
      }
      for (const rcObj of desc.render_controllers ?? []) {
        if (typeof rcObj === "object" && rcObj !== null) {
          exprs.push(...Object.values(rcObj).filter((v) => typeof v === "string"));
        }
      }
      for (const expr of exprs) {
        assert.ok(
          (expr.match(/->/g) ?? []).length <= 1,
          `${path.basename(af)}: Molang statement must contain <= 1 '->' operator: ${expr}`,
        );
      }
    }
  });
});

