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
  "textures/durability_viewer/icon_generic",
  "textures/durability_viewer/icon_shield",
];

const REMOVED_STATIC_ICONS = [
  "icon_boots.png",
  "icon_chestplate.png",
  "icon_elytra.png",
  "icon_helmet.png",
  "icon_leggings.png",
  "icon_ranged.png",
  "icon_tool.png",
  "icon_weapon.png",
];

function assertNoDollarVarsInJsonArrays(node, pathLabel) {
  if (Array.isArray(node)) {
    for (let i = 0; i < node.length; i++) {
      const item = node[i];
      if (typeof item === "string") {
        assert.equal(
          item.startsWith("$"),
          false,
          `${pathLabel}[${i}]: Bedrock JSON-UI forbids $ variable "${item}" inside a JSON array`,
        );
      } else {
        assertNoDollarVarsInJsonArrays(item, `${pathLabel}[${i}]`);
      }
    }
    return;
  }
  if (!node || typeof node !== "object") return;
  for (const [k, v] of Object.entries(node)) {
    assertNoDollarVarsInJsonArrays(v, `${pathLabel}.${k}`);
  }
}

describe("packs/durability-viewer — paired BP + Vibrant Visuals PBR RP v1.0.8", () => {
  it("enforces lockstep 1.0.8 BP/RP manifests, @minecraft/server 2.6.0, mutual BP <-> RP link, and PBR capability", () => {
    const bpManifestPath = path.join(BP_DIR, "manifest.json");
    const rpManifestPath = path.join(RP_DIR, "manifest.json");
    const bpManifest = parseJsonc(fs.readFileSync(bpManifestPath, "utf8"), bpManifestPath);
    const rpManifest = parseJsonc(fs.readFileSync(rpManifestPath, "utf8"), rpManifestPath);

    assert.equal(bpManifest.format_version, 2);
    assert.deepEqual(bpManifest.header.version, [1, 0, 8]);
    assert.deepEqual(bpManifest.header.min_engine_version, [1, 21, 120]);
    assert.match(bpManifest.header.uuid, UUID_RE);
    assert.equal(bpManifest.modules.length, 1);
    assert.equal(bpManifest.modules[0].type, "script");
    assert.equal(bpManifest.modules[0].entry, "scripts/main.js");
    assert.deepEqual(bpManifest.modules[0].version, [1, 0, 8]);
    assert.match(bpManifest.modules[0].uuid, UUID_RE);
    assert.notEqual(bpManifest.modules[0].uuid, bpManifest.header.uuid);
    assert.equal(bpManifest.metadata?.product_type, "addon");

    const serverDep = bpManifest.dependencies.find((d) => d.module_name === "@minecraft/server");
    assert.deepEqual(serverDep, { module_name: "@minecraft/server", version: "2.6.0" });
    const rpDep = bpManifest.dependencies.find((d) => d.uuid === rpManifest.header.uuid);
    assert.deepEqual(rpDep, { uuid: "f2a1f36c-53ff-42ee-88e3-0a212df4888f", version: [1, 0, 8] });

    assert.equal(rpManifest.format_version, 2);
    assert.deepEqual(rpManifest.capabilities, ["pbr"]);
    assert.equal("pack_scope" in rpManifest, false);
    assert.equal(rpManifest.metadata?.product_type, "addon");
    const bpDep = rpManifest.dependencies.find((d) => d.uuid === bpManifest.header.uuid);
    assert.deepEqual(bpDep, { uuid: bpManifest.header.uuid, version: [1, 0, 8] });
    assert.deepEqual(rpManifest.header.version, [1, 0, 8]);
    assert.deepEqual(rpManifest.header.min_engine_version, [1, 21, 120]);
    assert.equal(rpManifest.header.uuid, "f2a1f36c-53ff-42ee-88e3-0a212df4888f");
    assert.deepEqual(rpManifest.modules[0].version, [1, 0, 8]);
  });

  it("keeps ui/hud_screen.json strictly surgical (< 1 KB) with direct bindings on hud_title_text/title_frame", () => {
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

    const titleFrame = hud["hud_title_text/title_frame"];
    assert.equal("modifications" in titleFrame, false, "title_frame must use direct bindings array");
    assert.equal(Array.isArray(titleFrame.bindings), true);
    assert.equal(titleFrame.bindings[0].binding_name, "#hud_title_text_string");
    assert.equal(
      titleFrame.bindings[1].source_property_name,
      "(not (('%.3s' * #hud_title_text_string) = '!dv'))",
    );
    assert.equal(titleFrame.bindings[1].target_property_name, "#visible");
  });

  it("wires _ui_defs.json, strictly 4 ASCII-sorted bundled textures, removes 8 obsolete static icons, and validates PNGs", () => {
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

    for (const removedFile of REMOVED_STATIC_ICONS) {
      assert.equal(
        fs.existsSync(path.join(texDir, removedFile)),
        false,
        `obsolete static icon ${removedFile} must be deleted`,
      );
    }

    const nineslicePath = path.join(texDir, "card_frame.json");
    const nineslice = parseJsonc(fs.readFileSync(nineslicePath, "utf8"), nineslicePath);
    assert.equal(nineslice.nineslice_size, 3);
    assert.deepEqual(nineslice.base_size, [12, 12]);
  });

  it("uses vertical 2-and-4 hud_columns, compact [56,15]/[54,13]/[36,2] geometry, dynamic #texture slot_icon, and 4 bucket-synced labels", () => {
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
    assert.equal(durHudRaw.includes("$update_string +"), false, "must not use + string concat");

    const durHud = parseJsonc(durHudRaw, durHudPath);
    assert.equal(durHud.namespace, "durability_viewer");
    assertNoDollarVarsInJsonArrays(durHud, "durability_hud");
    assert.deepEqual(durHud.main_panel["$dv_offset|default"], [-2, -2]);
    assert.equal(durHud.main_panel["$dv_opacity|default"], 0.72);

    const cols = durHud.main_panel.controls[0].hud_columns;
    assert.equal(cols.type, "stack_panel");
    assert.equal(cols.orientation, "horizontal");
    assert.equal(cols.anchor_from, "bottom_right");
    assert.equal(cols.anchor_to, "bottom_right");
    assert.equal(cols.use_child_anchors, true);
    assert.equal(cols.layer, 10);
    assert.deepEqual(cols.size, ["100%c", "100%cm"]);
    assert.equal(cols.controls.length, 2);

    const handsCol = cols.controls[0].hands_column;
    const armorCol = cols.controls[1].armor_column;

    for (const col of [handsCol, armorCol]) {
      assert.equal(col.type, "stack_panel");
      assert.equal(col.orientation, "vertical");
      assert.deepEqual(col.size, ["100%cm", "100%c"]);
      assert.equal(col.anchor_from, "bottom_left");
      assert.equal(col.anchor_to, "bottom_left");
    }

    assert.deepEqual(
      handsCol.controls.map((c) => Object.keys(c)[0]),
      [
        "slot_offhand@durability_viewer.slot_chip_template",
        "slot_mainhand@durability_viewer.slot_chip_template",
      ],
    );
    assert.deepEqual(
      handsCol.controls.map((c) => Object.values(c)[0]["$update_string"]),
      ["!dvO:", "!dvM:"],
    );
    assert.deepEqual(
      handsCol.controls.map((c) => Object.values(c)[0]["$empty_string"]),
      ["!dvO:0", "!dvM:0"],
    );

    assert.deepEqual(
      armorCol.controls.map((c) => Object.keys(c)[0]),
      [
        "slot_helmet@durability_viewer.slot_chip_template",
        "slot_chestplate@durability_viewer.slot_chip_template",
        "slot_leggings@durability_viewer.slot_chip_template",
        "slot_boots@durability_viewer.slot_chip_template",
      ],
    );
    assert.deepEqual(
      armorCol.controls.map((c) => Object.values(c)[0]["$update_string"]),
      ["!dvH:", "!dvC:", "!dvL:", "!dvB:"],
    );
    assert.deepEqual(
      armorCol.controls.map((c) => Object.values(c)[0]["$empty_string"]),
      ["!dvH:0", "!dvC:0", "!dvL:0", "!dvB:0"],
    );

    // Flat slot_chip_template: 100%cm max-child sizing, unconditionally alive outer panel
    const tpl = durHud.slot_chip_template;
    assert.equal("bindings" in tpl, false, "outer slot_chip_template must stay unconditionally alive");
    assert.deepEqual(tpl.size, ["100%cm", "100%cm"]);
    assert.equal(tpl["$update_string|default"], "!dvM:");
    assert.equal(tpl["$empty_string|default"], "!dvM:0");

    const directMap = new Map(tpl.controls.map((c) => [Object.keys(c)[0], Object.values(c)[0]]));
    const dataControl = directMap.get("data_control");
    assert.ok(dataControl, "data_control must be direct child of slot_chip_template");
    assert.deepEqual(dataControl.size, [0, 0]);
    assert.equal(dataControl.visible, false, "data_control must start hidden (visible: false)");
    assert.deepEqual(dataControl.property_bag, { "#preserved_text": "" });
    assert.equal(dataControl.bindings.length, 3);
    assert.equal(dataControl.bindings[0].binding_name, "#hud_title_text_string");
    assert.equal(dataControl.bindings[1].binding_name, "#hud_title_text_string");
    assert.equal(dataControl.bindings[1].binding_name_override, "#preserved_text");
    assert.equal(dataControl.bindings[1].binding_condition, "visibility_changed");
    assert.equal("binding_type" in dataControl.bindings[1], false);
    assert.equal(dataControl.bindings[2].binding_type, "view");
    assert.equal(
      dataControl.bindings[2].source_property_name,
      "((not (#hud_title_text_string = #preserved_text)) and (('%.5s' * #hud_title_text_string) = $update_string))",
    );
    assert.equal(dataControl.bindings[2].target_property_name, "#visible");
    assert.equal(
      dataControl.bindings.some(
        (b) => b.binding_type === "view" && b.target_property_name === "#preserved_text",
      ),
      false,
      "data_control must never use binding_type: view targeting #preserved_text",
    );

    const cardSpacer = directMap.get("card_spacer");
    assert.deepEqual(cardSpacer.size, [56, 15]);
    assert.equal(cardSpacer.bindings[0].source_control_name, "data_control");
    assert.equal(cardSpacer.bindings[0].resolve_sibling_scope, true);

    const cardBg = directMap.get("card_bg");
    assert.deepEqual(cardBg.size, [54, 13]);
    assert.deepEqual(cardBg.offset, [1, 1]);
    assert.equal(cardBg.alpha, "$dv_opacity");
    assert.equal(cardBg.bindings[0].source_control_name, "data_control");
    assert.equal(cardBg.bindings[0].resolve_sibling_scope, true);

    // Single dynamic #texture slot_icon
    const slotIcon = directMap.get("slot_icon");
    assert.ok(slotIcon, "slot_icon must be direct child of slot_chip_template");
    assert.equal(slotIcon.type, "image");
    assert.deepEqual(slotIcon.size, [11, 11]);
    assert.deepEqual(slotIcon.offset, [3, 2]);
    assert.equal(slotIcon.layer, 3);
    assert.equal(slotIcon.texture, "textures/durability_viewer/icon_generic");
    assert.equal(slotIcon.force_texture_reload, true);
    assert.equal(slotIcon.bindings.length, 2);
    assert.equal(slotIcon.bindings[0].target_property_name, "#visible");
    assert.equal(slotIcon.bindings[0].resolve_sibling_scope, true);
    assert.equal(
      slotIcon.bindings[1].source_property_name,
      "(#preserved_text - ('%.15s' * #preserved_text))",
    );
    assert.equal(slotIcon.bindings[1].target_property_name, "#texture");
    assert.equal(slotIcon.bindings[1].resolve_sibling_scope, true);

    // 4 bucket-synced durability label layers
    const labelTpl = durHud.slot_durability_label;
    assert.deepEqual(labelTpl.offset, [16, 2]);
    assert.deepEqual(labelTpl.size, [37, 8]);
    assert.equal(labelTpl.font_scale_factor, 0.6);
    assert.equal(labelTpl.text_alignment, "left");
    assert.equal(labelTpl.shadow, true);
    assert.equal(labelTpl.layer, 3);
    assert.equal(labelTpl.text, "#text");
    assert.equal(
      labelTpl.bindings[0].source_property_name,
      "(((('%.6s' * #preserved_text) - ('%.5s' * #preserved_text)) = $dv_bucket_a) or ((('%.6s' * #preserved_text) - ('%.5s' * #preserved_text)) = $dv_bucket_b))",
    );
    assert.equal(
      labelTpl.bindings[1].source_property_name,
      "(('%.15s' * #preserved_text) - ('%.6s' * #preserved_text))",
    );

    const labelEntries = tpl.controls.filter((c) => Object.keys(c)[0].startsWith("label_"));
    assert.equal(labelEntries.length, 4);
    assert.deepEqual(
      labelEntries.map((c) => ({
        key: Object.keys(c)[0],
        a: Object.values(c)[0]["$dv_bucket_a"],
        b: Object.values(c)[0]["$dv_bucket_b"],
        color: Object.values(c)[0]["$dv_label_color"],
      })),
      [
        { key: "label_red@durability_viewer.slot_durability_label", a: "1", b: "2", color: [1.0, 0.32, 0.32] },
        { key: "label_orange@durability_viewer.slot_durability_label", a: "3", b: "4", color: [1.0, 0.65, 0.18] },
        { key: "label_yellow@durability_viewer.slot_durability_label", a: "5", b: "6", color: [1.0, 0.92, 0.28] },
        { key: "label_green@durability_viewer.slot_durability_label", a: "7", b: "8", color: [0.35, 0.95, 0.38] },
      ],
    );

    const barBg = directMap.get("bar_bg");
    assert.deepEqual(barBg.size, [36, 2]);
    assert.deepEqual(barBg.offset, [16, 10]);
    assert.equal(barBg.bindings[0].source_control_name, "data_control");
    assert.equal(barBg.bindings[0].resolve_sibling_scope, true);

    const barEntries = tpl.controls.filter((c) => /^bar_[1-8]@/.test(Object.keys(c)[0]));
    assert.equal(barEntries.length, 8);
    assert.deepEqual(durHud.slot_bar_tier.offset, [16, 10]);
    assert.equal(durHud.slot_bar_tier.bindings[0].source_control_name, "data_control");
    assert.equal(durHud.slot_bar_tier.bindings[0].resolve_sibling_scope, true);
    assert.equal(
      durHud.slot_bar_tier.bindings[0].source_property_name,
      "((('%.6s' * #preserved_text) - ('%.5s' * #preserved_text)) = $dv_bar_bucket)",
    );
    assert.deepEqual(
      barEntries.map((b) => Object.values(b)[0]["$dv_bar_size"]),
      [
        [5, 2],
        [9, 2],
        [14, 2],
        [18, 2],
        [23, 2],
        [27, 2],
        [32, 2],
        [36, 2],
      ],
    );
    assert.deepEqual(
      barEntries.map((b) => Object.values(b)[0]["$dv_bar_color"]),
      [
        [1.0, 0.28, 0.28],
        [1.0, 0.28, 0.28],
        [1.0, 0.62, 0.14],
        [1.0, 0.62, 0.14],
        [1.0, 0.9, 0.22],
        [1.0, 0.9, 0.22],
        [0.32, 0.92, 0.36],
        [0.32, 0.92, 0.36],
      ],
    );

    let siblingBindingsChecked = 0;
    function assertValidJsonUiBindings(node, pathLabel) {
      if (Array.isArray(node)) {
        node.forEach((item, idx) => assertValidJsonUiBindings(item, `${pathLabel}[${idx}]`));
        return;
      }
      if (!node || typeof node !== "object") return;
      if (Array.isArray(node.bindings)) {
        for (const binding of node.bindings) {
          if (binding?.source_control_name === "data_control") {
            siblingBindingsChecked += 1;
            assert.equal(
              binding.resolve_sibling_scope,
              true,
              `${pathLabel}: binding referencing data_control must set resolve_sibling_scope: true`,
            );
          }
          if (typeof binding?.source_property_name === "string") {
            assert.equal(
              />=|<=/.test(binding.source_property_name),
              false,
              `${pathLabel}: invalid Bedrock JSON-UI operator (>= or <=) in ${binding.source_property_name}`,
            );
            assert.equal(
              binding.source_property_name.includes("+"),
              false,
              `${pathLabel}: forbidden + string concatenation in ${binding.source_property_name}`,
            );
          }
        }
      }
      for (const [k, v] of Object.entries(node)) {
        assertValidJsonUiBindings(v, `${pathLabel}.${k}`);
      }
    }
    assertValidJsonUiBindings(durHud, "durability_hud");
    assert.equal(siblingBindingsChecked, 8);
  });
});
