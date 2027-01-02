import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { parseJsonc } from "../../tools/lib/jsonc.mjs";
import { validatePngFile } from "../../tools/checks/xref.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "../..");
const RP_DIR = path.join(REPO_ROOT, "packs/java-saturation/rp");
const HUD_SCREEN_PATH = path.join(RP_DIR, "ui/hud_screen.json");
const SATURATION_UI_PATH = path.join(RP_DIR, "ui/javacombat/saturation.json");
const UI_DEFS_PATH = path.join(RP_DIR, "ui/_ui_defs.json");
const TEXTURES_LIST_PATH = path.join(RP_DIR, "textures/textures_list.json");
const SATURATION_PNG_PATH = path.join(RP_DIR, "textures/jc/saturation.png");

describe("java-saturation RP JSON-UI & texture assets", () => {
  it("hud_screen.json removes global alpha-0 overrides and hides only !js. actionbar strings", () => {
    const hud = parseJsonc(fs.readFileSync(HUD_SCREEN_PATH, "utf8"), HUD_SCREEN_PATH);
    assert.equal(hud.namespace, "hud");

    // Global actionbar/title alpha-0 overrides must be deleted
    assert.equal("anim_actionbar_text_alpha_out" in hud, false);
    assert.equal("anim_title_background_alpha_in" in hud, false);
    assert.equal("anim_actionbar_text_background_alpha_out" in hud, false);

    // Only !js. strings are hidden on hud_actionbar_text
    assert.ok(hud.hud_actionbar_text && typeof hud.hud_actionbar_text === "object");
    assert.equal(hud.hud_actionbar_text.$key, "!js.");
    assert.equal(hud.hud_actionbar_text.$atext, "$actionbar_text");
    assert.match(
      hud.hud_actionbar_text.visible,
      /not\s*\(\(\s*'%.4s'\s*\*\s*\$atext\s*\)\s*=\s*\$key\)/,
    );

    // All 3 saturation HUD panel injections preserved with exact offset
    const nonCentered = hud.not_centered_gui_elements.modifications[0].value[0].saturation_panel_non_centered;
    assert.deepEqual(nonCentered.offset, [-83, 6.5]);
    assert.ok(hud.centered_gui_elements_at_bottom_middle.modifications[0].value[0].saturation_panel);
    assert.ok(
      hud.centered_gui_elements_at_bottom_middle_touch.modifications[0].value[0].saturation_panel_clasic,
    );
  });

  it("saturation.json fixes non_centerd typo, gates !js.0 via $clear_key, and preserves all 20 controls", () => {
    const raw = fs.readFileSync(SATURATION_UI_PATH, "utf8");
    assert.equal(raw.includes("non_centerd"), false, "non_centerd typo must be fixed");

    const satUi = parseJsonc(raw, SATURATION_UI_PATH);
    assert.equal(satUi.namespace, "javasaturation");
    assert.equal(
      satUi.saturation_factory_non_centered.factory.control_ids.hud_actionbar_text,
      "saturation_panel_non_centered@javasaturation.saturation_panel_non_centered",
    );

    assert.deepEqual(satUi.saturation_panel_clasic.offset, [120, -10]);
    assert.deepEqual(satUi.saturation_panel.offset, [100, -10]);

    for (const panelName of ["saturation_panel_non_centered", "saturation_panel_clasic", "saturation_panel"]) {
      const panel = satUi[panelName];
      assert.equal(panel.$key, "!js.", `${panelName} must define $key`);
      assert.equal(panel.$clear_key, "!js.0", `${panelName} must define $clear_key`);
      assert.equal(
        panel.visible,
        "((('%.4s' * $atext) = $key) and (not ($atext = $clear_key)))",
        `${panelName} must gate out !js.0 via $clear_key with outer parentheses`,
      );
      assert.equal(panel.controls.length, 20, `${panelName} must have 20 half-drumstick controls`);
      const indices = panel.controls.map((c) => Object.values(c)[0].$i).sort((a, b) => a - b);
      assert.deepEqual(
        indices,
        Array.from({ length: 20 }, (_, i) => i),
        `${panelName} must cover $i = 0..19`,
      );
    }
  });

  it("registers saturation.json in _ui_defs.json and lists valid saturation.png in textures_list.json", () => {
    const uiDefs = parseJsonc(fs.readFileSync(UI_DEFS_PATH, "utf8"), UI_DEFS_PATH);
    assert.deepEqual(uiDefs.ui_defs, ["ui/javacombat/saturation.json"]);

    const pngCheck = validatePngFile(SATURATION_PNG_PATH);
    assert.equal(pngCheck.ok, true, pngCheck.error);
    assert.equal(pngCheck.width, 9);
    assert.equal(pngCheck.height, 9);

    const texList = parseJsonc(fs.readFileSync(TEXTURES_LIST_PATH, "utf8"), TEXTURES_LIST_PATH);
    assert.ok(texList.includes("textures/jc/saturation"));
  });

  it("declares lockstep 1.1.6 BP/RP manifests and en_US.lang with min_engine_version [1, 26, 70]", () => {
    const bpManifest = parseJsonc(
      fs.readFileSync(path.join(REPO_ROOT, "packs/java-saturation/bp/manifest.json"), "utf8"),
      "packs/java-saturation/bp/manifest.json",
    );
    const rpManifest = parseJsonc(
      fs.readFileSync(path.join(RP_DIR, "manifest.json"), "utf8"),
      "packs/java-saturation/rp/manifest.json",
    );
    assert.deepEqual(bpManifest.header.version, [1, 1, 6]);
    assert.deepEqual(rpManifest.header.version, [1, 1, 6]);
    assert.deepEqual(bpManifest.header.min_engine_version, [1, 26, 70]);
    assert.deepEqual(rpManifest.header.min_engine_version, [1, 26, 70]);

    const bpLang = fs.readFileSync(
      path.join(REPO_ROOT, "packs/java-saturation/bp/texts/en_US.lang"),
      "utf8",
    );
    const rpLang = fs.readFileSync(path.join(RP_DIR, "texts/en_US.lang"), "utf8");
    assert.match(bpLang, /^pack\.name=Java Saturation BP v1\.1\.6$/m);
    assert.match(rpLang, /^pack\.name=Java Saturation RP v1\.1\.6$/m);
  });
});
