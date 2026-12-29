import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { validatePngFile } from "../../tools/checks/xref.mjs";
import { parseJsonc } from "../../tools/lib/jsonc.mjs";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const RP_DIR = path.join(REPO_ROOT, "packs", "durability-viewer", "rp");
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe("packs/durability-viewer/rp — Vibrant Visuals PBR & surgical HUD assets", () => {
  it("declares a valid PBR standalone manifest with fresh RFC-4122 UUIDs and zero pack_scope", () => {
    const manifestPath = path.join(RP_DIR, "manifest.json");
    const manifest = parseJsonc(fs.readFileSync(manifestPath, "utf8"), manifestPath);

    assert.equal(manifest.format_version, 2);
    assert.deepEqual(manifest.capabilities, ["pbr"]);
    assert.equal("pack_scope" in manifest, false);
    assert.deepEqual(manifest.header.version, [1, 0, 1]);
    assert.deepEqual(manifest.header.min_engine_version, [1, 21, 120]);
    assert.match(manifest.header.uuid, UUID_RE);
    assert.notEqual(manifest.header.uuid, "8968a237-905f-4975-965e-a8a2cc0bf45c");
    assert.equal(manifest.modules.length, 1);
    assert.equal(manifest.modules[0].type, "resources");
    assert.match(manifest.modules[0].uuid, UUID_RE);
    assert.notEqual(manifest.modules[0].uuid, manifest.header.uuid);
    assert.notEqual(manifest.modules[0].uuid, "04de282b-150c-4416-b475-bc9342415ca1");
  });

  it("keeps ui/hud_screen.json strictly surgical and conflict-free with better-chat and java-saturation", () => {
    const hudPath = path.join(RP_DIR, "ui", "hud_screen.json");
    const raw = fs.readFileSync(hudPath, "utf8");
    assert.ok(Buffer.byteLength(raw, "utf8") < 1024, "hud_screen.json must be < 1 KB");
    assert.equal(raw.includes("\r"), false, "hud_screen.json must use LF line endings");

    const hud = parseJsonc(raw, hudPath);
    assert.equal(hud.namespace, "hud");
    assert.deepEqual(Object.keys(hud).sort(), ["namespace", "root_panel"]);
    assert.equal("hud_actionbar_text" in hud, false);
    assert.equal("hud_title_text_factory" in hud, false);
    assert.equal(fs.existsSync(path.join(RP_DIR, "ui", "_global_variables.json")), false);
  });

  it("wires _ui_defs.json, textures_list.json, 9-slice card_frame + bar_fill, and removes legacy rounded assets", () => {
    const uiDefsPath = path.join(RP_DIR, "ui", "_ui_defs.json");
    const uiDefs = parseJsonc(fs.readFileSync(uiDefsPath, "utf8"), uiDefsPath);
    assert.deepEqual(uiDefs.ui_defs, ["ui/durability_viewer/durability_hud.json"]);

    const texturesListPath = path.join(RP_DIR, "textures", "textures_list.json");
    const texturesList = parseJsonc(fs.readFileSync(texturesListPath, "utf8"), texturesListPath);
    assert.deepEqual(texturesList, [
      "textures/durability_viewer/bar_fill",
      "textures/durability_viewer/card_frame",
    ]);

    const texDir = path.join(RP_DIR, "textures", "durability_viewer");
    assert.equal(fs.existsSync(path.join(texDir, "rounded.png")), false, "legacy rounded.png must be removed");
    assert.equal(fs.existsSync(path.join(texDir, "rounded.json")), false, "legacy rounded.json must be removed");

    const iconCheck = validatePngFile(path.join(RP_DIR, "pack_icon.png"));
    assert.equal(iconCheck.ok, true, iconCheck.error);

    const cardFramePng = path.join(texDir, "card_frame.png");
    const cardFrameCheck = validatePngFile(cardFramePng);
    assert.equal(cardFrameCheck.ok, true, cardFrameCheck.error);
    const cardBuf = fs.readFileSync(cardFramePng);
    assert.equal(cardBuf.readUInt32BE(16), 12, "card_frame.png width must be 12");
    assert.equal(cardBuf.readUInt32BE(20), 12, "card_frame.png height must be 12");

    const barFillPng = path.join(texDir, "bar_fill.png");
    const barFillCheck = validatePngFile(barFillPng);
    assert.equal(barFillCheck.ok, true, barFillCheck.error);
    const barBuf = fs.readFileSync(barFillPng);
    assert.equal(barBuf.readUInt32BE(16), 2, "bar_fill.png width must be 2");
    assert.equal(barBuf.readUInt32BE(20), 2, "bar_fill.png height must be 2");

    const nineslicePath = path.join(texDir, "card_frame.json");
    const nineslice = parseJsonc(fs.readFileSync(nineslicePath, "utf8"), nineslicePath);
    assert.equal(nineslice.nineslice_size, 3);
    assert.deepEqual(nineslice.base_size, [12, 12]);
  });

  it("uses a single-pass bottom-right vertical card with 4-tier mini bar, shadowed labels, and zero offscreen twin", () => {
    const durHudPath = path.join(RP_DIR, "ui", "durability_viewer", "durability_hud.json");
    const durHudRaw = fs.readFileSync(durHudPath, "utf8");
    assert.equal(durHudRaw.includes("\r"), false, "durability_hud.json must use LF");
    assert.equal(
      [...durHudRaw].every((ch) => ch.charCodeAt(0) <= 127),
      true,
      "durability_hud.json must be strictly 7-bit ASCII",
    );
    assert.equal(durHudRaw.includes("1000000000000"), false, "must eliminate offscreen duplicate twin");
    assert.equal(durHudRaw.includes("without_icon"), false, "must eliminate unused without_icon branch");
    assert.equal(durHudRaw.includes("textures/durability_viewer/rounded"), false);
    assert.equal(durHudRaw.includes("textures/durability_viewer/card_frame"), true);
    assert.equal(durHudRaw.includes("textures/durability_viewer/bar_fill"), true);

    const durHud = parseJsonc(durHudRaw, durHudPath);
    assert.equal(durHud.namespace, "durability_viewer");
    assert.deepEqual(durHud.main_panel["$dv_offset|default"], [-6, -6]);
    assert.equal(durHud.main_panel["$dv_opacity|default"], 0.88);

    const host = durHud.main_panel.controls[0].hotbar_host;
    assert.equal(host.type, "collection_panel");
    assert.deepEqual(host.size, ["100%", "100%"]);
    assert.equal("offset" in host, false, "offset must be moved from hotbar_host onto slot_card");
    assert.equal(host.anchor_from, "bottom_right");
    assert.equal(host.anchor_to, "bottom_right");
    assert.equal(host.collection_name, "hotbar_items");
    assert.equal(host.controls.length, 9);
    for (let i = 0; i < 9; i++) {
      const entry = Object.values(host.controls[i])[0];
      assert.equal(entry.collection_index, i);
    }

    const slotCard = durHud.slot_card;
    assert.equal(slotCard.texture, "textures/durability_viewer/card_frame");
    assert.equal(slotCard.anchor_from, "bottom_right");
    assert.equal(slotCard.anchor_to, "bottom_right");
    assert.equal(slotCard.offset, "$dv_offset");
    assert.deepEqual(slotCard.min_size, [48, 0]);
    assert.deepEqual(slotCard.size, ["100%c + 10px", "100%c + 8px"]);
    assert.equal(slotCard.alpha, "$dv_opacity");
    const cardVisBinding = slotCard.bindings.find((b) => b.target_property_name === "#visible");
    assert.equal(
      cardVisBinding?.source_property_name,
      "((#item_durability_total_amount > 0) and #slot_selected)",
    );

    const content = slotCard.controls[0].card_content;
    assert.equal(content.type, "panel");
    assert.deepEqual(content.size, ["100%cm", 35]);
    assert.equal(content.controls.some((c) => "spacer_top" in c || "spacer_bottom" in c), false);

    const iconSlot = content.controls.find((c) => "icon_slot" in c).icon_slot;
    assert.deepEqual(iconSlot.offset, [0, 0]);

    const barTrack = content.controls.find((c) => "bar_track" in c).bar_track;
    assert.deepEqual(barTrack.size, [38, 3]);
    assert.deepEqual(barTrack.offset, [0, 20]);
    assert.equal(barTrack.clips_children, true);

    const scaler = barTrack.controls.find((c) => "bar_fill_scaler" in c).bar_fill_scaler;
    assert.equal(scaler.use_anchored_offset, true);
    assert.deepEqual(scaler.property_bag, {
      "#size_binding_x": 1.0,
      "#size_binding_y": 1.0,
    });
    const sizeBinding = scaler.bindings.find((b) => b.target_property_name === "#size_binding_x");
    assert.equal(
      sizeBinding?.source_property_name,
      "((#item_durability_current_amount * 1.0) / (#item_durability_total_amount + (#item_durability_total_amount = 0)))",
    );

    const tierColors = scaler.controls.map((c) => Object.values(c)[0].color);
    assert.deepEqual(tierColors, [
      [0.18, 0.92, 0.72],
      [0.56, 0.94, 0.3],
      [1.0, 0.72, 0.16],
      [1.0, 0.28, 0.28],
    ]);

    const readoutRow = content.controls.find((c) => "readout_row" in c).readout_row;
    assert.deepEqual(readoutRow.offset, [0, 25]);
    const currentLabel = readoutRow.controls.find((c) => "current_label" in c).current_label;
    const totalLabel = readoutRow.controls.find((c) => "total_label" in c).total_label;
    assert.equal(currentLabel.shadow, true);
    assert.equal(totalLabel.shadow, true);
    assert.deepEqual(totalLabel.color, [0.78, 0.83, 0.9]);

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

  it("evaluates digit-extraction bindings top-to-bottom so #c2/#c3/#c4 and #t2/#t3/#t4 are defined before use", () => {
    const durHudPath = path.join(RP_DIR, "ui", "durability_viewer", "durability_hud.json");
    const durHud = parseJsonc(fs.readFileSync(durHudPath, "utf8"), durHudPath);

    let checkedChains = 0;
    function walk(node, pathLabel) {
      if (Array.isArray(node)) {
        node.forEach((item, idx) => walk(item, `${pathLabel}[${idx}]`));
        return;
      }
      if (!node || typeof node !== "object") return;
      if (Array.isArray(node.bindings)) {
        const targets = node.bindings.map((b) => b.target_property_name);
        for (const [prefix, finalTarget] of [
          ["c", "#current"],
          ["t", "#total"],
        ]) {
          if (!targets.includes(finalTarget)) continue;
          checkedChains += 1;
          for (const prop of [`#${prefix}2`, `#${prefix}3`, `#${prefix}4`]) {
            const defIdx = node.bindings.findIndex((b) => b.target_property_name === prop);
            assert.notEqual(defIdx, -1, `${pathLabel}: missing definition for ${prop}`);
            const readerRegex = new RegExp(`${prop}(?![0-9_])`);
            for (let i = 0; i < node.bindings.length; i++) {
              const src = node.bindings[i].source_property_name;
              if (typeof src === "string" && readerRegex.test(src)) {
                assert.ok(
                  defIdx < i,
                  `${pathLabel}: ${prop} (index ${defIdx}) must appear before reader at index ${i} (${src})`,
                );
              }
            }
          }
        }
      }
      for (const [k, v] of Object.entries(node)) {
        walk(v, `${pathLabel}.${k}`);
      }
    }

    walk(durHud, "durability_hud");
    assert.equal(checkedChains, 3, "expected 3 digit-extraction chains in single-pass vertical card");
  });
});
