import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { validatePngFile } from "../../tools/checks/xref.mjs";
import { parseJsonc } from "../../tools/lib/jsonc.mjs";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const BP_DIR = path.join(REPO_ROOT, "packs", "durability-viewer", "bp");
const RP_DIR = path.join(REPO_ROOT, "packs", "durability-viewer", "rp");
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

const EXPECTED_TEXTURES = [
  "textures/durability_viewer/bar_fill",
  "textures/durability_viewer/card_frame",
  "textures/durability_viewer/icon_boots",
  "textures/durability_viewer/icon_chestplate",
  "textures/durability_viewer/icon_elytra",
  "textures/durability_viewer/icon_generic",
  "textures/durability_viewer/icon_helmet",
  "textures/durability_viewer/icon_leggings",
  "textures/durability_viewer/icon_ranged",
  "textures/durability_viewer/icon_shield",
  "textures/durability_viewer/icon_tool",
  "textures/durability_viewer/icon_weapon",
];

describe("packs/durability-viewer — paired BP + Vibrant Visuals PBR RP v1.0.3", () => {
  it("enforces lockstep 1.0.3 BP/RP manifests, @minecraft/server 2.6.0, BP -> RP link, and PBR capability", () => {
    const bpManifestPath = path.join(BP_DIR, "manifest.json");
    const rpManifestPath = path.join(RP_DIR, "manifest.json");
    const bpManifest = parseJsonc(fs.readFileSync(bpManifestPath, "utf8"), bpManifestPath);
    const rpManifest = parseJsonc(fs.readFileSync(rpManifestPath, "utf8"), rpManifestPath);

    assert.equal(bpManifest.format_version, 2);
    assert.deepEqual(bpManifest.header.version, [1, 0, 3]);
    assert.deepEqual(bpManifest.header.min_engine_version, [1, 21, 120]);
    assert.match(bpManifest.header.uuid, UUID_RE);
    assert.equal(bpManifest.modules.length, 1);
    assert.equal(bpManifest.modules[0].type, "script");
    assert.equal(bpManifest.modules[0].entry, "scripts/main.js");
    assert.deepEqual(bpManifest.modules[0].version, [1, 0, 3]);
    assert.match(bpManifest.modules[0].uuid, UUID_RE);
    assert.notEqual(bpManifest.modules[0].uuid, bpManifest.header.uuid);

    const serverDep = bpManifest.dependencies.find((d) => d.module_name === "@minecraft/server");
    assert.deepEqual(serverDep, { module_name: "@minecraft/server", version: "2.6.0" });
    const rpDep = bpManifest.dependencies.find((d) => d.uuid === rpManifest.header.uuid);
    assert.deepEqual(rpDep, { uuid: "f2a1f36c-53ff-42ee-88e3-0a212df4888f", version: [1, 0, 3] });

    assert.equal(rpManifest.format_version, 2);
    assert.deepEqual(rpManifest.capabilities, ["pbr"]);
    assert.equal("pack_scope" in rpManifest, false);
    assert.equal("dependencies" in rpManifest, false);
    assert.deepEqual(rpManifest.header.version, [1, 0, 3]);
    assert.deepEqual(rpManifest.header.min_engine_version, [1, 21, 120]);
    assert.equal(rpManifest.header.uuid, "f2a1f36c-53ff-42ee-88e3-0a212df4888f");
    assert.deepEqual(rpManifest.modules[0].version, [1, 0, 3]);
  });

  it("keeps ui/hud_screen.json strictly surgical (< 1 KB) and hides only !dv titles without touching actionbar", () => {
    const hudPath = path.join(RP_DIR, "ui", "hud_screen.json");
    const raw = fs.readFileSync(hudPath, "utf8");
    assert.ok(Buffer.byteLength(raw, "utf8") < 1024, "hud_screen.json must be < 1 KB");
    assert.equal(raw.includes("\r"), false, "hud_screen.json must use LF line endings");

    const hud = parseJsonc(raw, hudPath);
    assert.equal(hud.namespace, "hud");
    assert.deepEqual(Object.keys(hud).sort(), [
      "hud_title_text/title_frame",
      "namespace",
      "root_panel",
    ]);
    assert.equal("hud_actionbar_text" in hud, false);
    assert.equal(fs.existsSync(path.join(RP_DIR, "ui", "_global_variables.json")), false);

    const titleMod = hud["hud_title_text/title_frame"].modifications[0];
    assert.equal(titleMod.array_name, "bindings");
    assert.equal(titleMod.operation, "insert_back");
    assert.equal(titleMod.value[0].binding_name, "#hud_title_text_string");
    assert.equal(
      titleMod.value[1].source_property_name,
      "(not (('%.3s' * #hud_title_text_string) = '!dv'))",
    );
    assert.equal(titleMod.value[1].target_property_name, "#visible");
  });

  it("wires _ui_defs.json, all 12 ASCII-sorted textures, 16x16 icons, and valid PNG assets", () => {
    const uiDefsPath = path.join(RP_DIR, "ui", "_ui_defs.json");
    const uiDefs = parseJsonc(fs.readFileSync(uiDefsPath, "utf8"), uiDefsPath);
    assert.deepEqual(uiDefs.ui_defs, ["ui/durability_viewer/durability_hud.json"]);

    const texturesListPath = path.join(RP_DIR, "textures", "textures_list.json");
    const texturesList = parseJsonc(fs.readFileSync(texturesListPath, "utf8"), texturesListPath);
    assert.deepEqual(texturesList, EXPECTED_TEXTURES);

    const bpIconCheck = validatePngFile(path.join(BP_DIR, "pack_icon.png"));
    assert.equal(bpIconCheck.ok, true, bpIconCheck.error);
    const rpIconCheck = validatePngFile(path.join(RP_DIR, "pack_icon.png"));
    assert.equal(rpIconCheck.ok, true, rpIconCheck.error);

    const texDir = path.join(RP_DIR, "textures", "durability_viewer");
    const cardFrameCheck = validatePngFile(path.join(texDir, "card_frame.png"));
    assert.equal(cardFrameCheck.ok, true, cardFrameCheck.error);
    assert.equal(cardFrameCheck.width, 12);
    assert.equal(cardFrameCheck.height, 12);

    const barFillCheck = validatePngFile(path.join(texDir, "bar_fill.png"));
    assert.equal(barFillCheck.ok, true, barFillCheck.error);
    assert.equal(barFillCheck.width, 2);
    assert.equal(barFillCheck.height, 2);

    for (const texPath of EXPECTED_TEXTURES) {
      if (!texPath.includes("icon_")) continue;
      const pngPath = path.join(RP_DIR, `${texPath}.png`);
      const check = validatePngFile(pngPath);
      assert.equal(check.ok, true, check.error);
      assert.equal(check.width, 16, `${texPath}.png must be 16px wide`);
      assert.equal(check.height, 16, `${texPath}.png must be 16px tall`);
    }

    const nineslicePath = path.join(texDir, "card_frame.json");
    const nineslice = parseJsonc(fs.readFileSync(nineslicePath, "utf8"), nineslicePath);
    assert.equal(nineslice.nineslice_size, 3);
    assert.deepEqual(nineslice.base_size, [12, 12]);
  });

  it("defines a bottom-right 2-column auto-collapsing HUD with always-alive data_control, 8 static bars, and zero #size_binding_x", () => {
    const durHudPath = path.join(RP_DIR, "ui", "durability_viewer", "durability_hud.json");
    const durHudRaw = fs.readFileSync(durHudPath, "utf8");
    assert.equal(durHudRaw.includes("\r"), false, "durability_hud.json must use LF");
    assert.equal(
      [...durHudRaw].every((ch) => ch.charCodeAt(0) <= 127),
      true,
      "durability_hud.json must be strictly 7-bit ASCII",
    );
    assert.equal(durHudRaw.includes("#size_binding_x"), false, "must not use #size_binding_x");
    assert.equal(durHudRaw.includes("hotbar_items"), false, "must use 6-slot title transport");

    const durHud = parseJsonc(durHudRaw, durHudPath);
    assert.equal(durHud.namespace, "durability_viewer");
    assert.deepEqual(durHud.main_panel["$dv_offset|default"], [-6, -6]);
    assert.equal(durHud.main_panel["$dv_opacity|default"], 0.88);

    const cols = durHud.main_panel.controls[0].hud_columns;
    assert.equal(cols.type, "stack_panel");
    assert.equal(cols.orientation, "horizontal");
    assert.equal(cols.anchor_from, "bottom_right");
    assert.equal(cols.anchor_to, "bottom_right");
    assert.deepEqual(cols.size, ["100%c", 60]);

    const handsStack = cols.controls[0].hands_col_wrap.controls[0].hands_stack;
    const armorStack = cols.controls[1].armor_col_wrap.controls[0].armor_stack;
    assert.deepEqual(
      handsStack.controls.map((c) => Object.keys(c)[0]),
      [
        "slot_offhand@durability_viewer.slot_row_template",
        "slot_mainhand@durability_viewer.slot_row_template",
      ],
    );
    assert.deepEqual(
      handsStack.controls.map((c) => Object.values(c)[0]["$update_string"]),
      ["!dvO:", "!dvM:"],
    );
    assert.deepEqual(
      armorStack.controls.map((c) => Object.keys(c)[0]),
      [
        "slot_helmet@durability_viewer.slot_row_template",
        "slot_chestplate@durability_viewer.slot_row_template",
        "slot_leggings@durability_viewer.slot_row_template",
        "slot_boots@durability_viewer.slot_row_template",
      ],
    );
    assert.deepEqual(
      armorStack.controls.map((c) => Object.values(c)[0]["$update_string"]),
      ["!dvH:", "!dvC:", "!dvL:", "!dvB:"],
    );

    // Always-alive data_control sibling inside slot_row_template
    const tpl = durHud.slot_row_template;
    assert.equal("bindings" in tpl, false, "outer slot_wrapper must stay unconditionally alive");
    const dataControl = tpl.controls[0].data_control;
    assert.deepEqual(dataControl.size, [0, 0]);
    assert.deepEqual(dataControl.property_bag, { "#preserved_text": "" });
    assert.equal(dataControl.bindings[0].binding_name, "#hud_title_text_string");
    assert.equal(dataControl.bindings[2].binding_condition, "visibility_changed");
    assert.equal(dataControl.bindings[2].target_property_name, "#preserved_text");

    const cardOuter = tpl.controls[1].slot_card_outer;
    assert.deepEqual(cardOuter.size, ["100%c", 15]);
    assert.equal(cardOuter.bindings[0].source_control_name, "data_control");
    assert.equal(cardOuter.bindings[0].target_property_name, "#visible");

    const cardFrame = cardOuter.controls[0].card_row.controls[0].card_frame;
    assert.deepEqual(cardFrame.size, ["100%c + 6px", 14]);
    assert.deepEqual(cardFrame.min_size, [50, 14]);

    const infoCol = cardFrame.controls[0].card_inner.controls[2].info_col;
    const barTrack = infoCol.controls[1].bar_track;
    const bars = barTrack.controls.slice(1);
    assert.equal(bars.length, 8);
    assert.deepEqual(
      bars.map((b) => Object.values(b)[0]["$dv_bar_size"]),
      [
        [4, 2],
        [8, 2],
        [12, 2],
        [16, 2],
        [20, 2],
        [24, 2],
        [28, 2],
        [32, 2],
      ],
    );

    function assertValidJsonUiOperators(node, pathLabel) {
      if (Array.isArray(node)) {
        node.forEach((item, idx) => assertValidJsonUiOperators(item, `${pathLabel}[${idx}]`));
        return;
      }
      if (!node || typeof node !== "object") return;
      if (Array.isArray(node.bindings)) {
        for (const binding of node.bindings) {
          if (typeof binding?.source_property_name === "string") {
            assert.equal(
              />=|<=/.test(binding.source_property_name),
              false,
              `${pathLabel}: invalid Bedrock JSON-UI operator (>= or <=) in ${binding.source_property_name}`,
            );
          }
        }
      }
      for (const [k, v] of Object.entries(node)) {
        assertValidJsonUiOperators(v, `${pathLabel}.${k}`);
      }
    }
    assertValidJsonUiOperators(durHud, "durability_hud");
  });
});
