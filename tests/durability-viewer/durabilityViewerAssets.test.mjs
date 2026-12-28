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
    assert.ok(Buffer.byteLength(raw, "utf8") < 8192, "hud_screen.json must be < 8 KB");
    assert.equal(raw.includes("\r"), false, "hud_screen.json must use LF line endings");

    const hud = parseJsonc(raw, hudPath);
    assert.equal(hud.namespace, "hud");
    assert.deepEqual(Object.keys(hud).sort(), ["namespace", "root_panel"]);
    assert.equal("hud_actionbar_text" in hud, false);
    assert.equal("hud_title_text_factory" in hud, false);
    assert.equal(fs.existsSync(path.join(RP_DIR, "ui", "_global_variables.json")), false);
  });

  it("wires _ui_defs.json, textures_list.json, 9-slice metadata, and valid PNG assets cleanly", () => {
    const uiDefsPath = path.join(RP_DIR, "ui", "_ui_defs.json");
    const uiDefs = parseJsonc(fs.readFileSync(uiDefsPath, "utf8"), uiDefsPath);
    assert.deepEqual(uiDefs.ui_defs, ["ui/durability_viewer/durability_hud.json"]);

    const durHudPath = path.join(RP_DIR, "ui", "durability_viewer", "durability_hud.json");
    const durHudRaw = fs.readFileSync(durHudPath, "utf8");
    assert.equal(durHudRaw.includes("\r"), false);
    assert.equal(
      [...durHudRaw].every((ch) => ch.charCodeAt(0) <= 127),
      true,
      "durability_hud.json must be strictly 7-bit ASCII",
    );
    const durHud = parseJsonc(durHudRaw, durHudPath);
    assert.equal(durHud.namespace, "durability_viewer");
    assert.equal(durHudRaw.includes("textures/ui/rounded"), false);
    assert.equal(durHudRaw.includes("textures/durability_viewer/rounded"), true);

    const texturesListPath = path.join(RP_DIR, "textures", "textures_list.json");
    const texturesList = parseJsonc(fs.readFileSync(texturesListPath, "utf8"), texturesListPath);
    assert.deepEqual(texturesList, ["textures/durability_viewer/rounded"]);

    const iconCheck = validatePngFile(path.join(RP_DIR, "pack_icon.png"));
    assert.equal(iconCheck.ok, true, iconCheck.error);
    const roundedCheck = validatePngFile(
      path.join(RP_DIR, "textures", "durability_viewer", "rounded.png"),
    );
    assert.equal(roundedCheck.ok, true, roundedCheck.error);

    const nineslicePath = path.join(RP_DIR, "textures", "durability_viewer", "rounded.json");
    const nineslice = parseJsonc(fs.readFileSync(nineslicePath, "utf8"), nineslicePath);
    assert.equal(nineslice.nineslice_size, 1);
    assert.deepEqual(nineslice.base_size, [3, 3]);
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
    assert.equal(checkedChains, 6, "expected 6 digit-extraction chains across both icon modes");
  });
});
