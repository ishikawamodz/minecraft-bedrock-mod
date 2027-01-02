import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { parseJsonc } from "../../tools/lib/jsonc.mjs";
import { validatePngFile } from "../../tools/checks/xref.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "../..");
const RP_DIR = path.join(REPO_ROOT, "packs/fast-loading-screen/rp");

const REQUIRED_LOADING_SCREENS = [
  "overworld_loading_progress_screen",
  "nether_loading_progress_screen",
  "theend_loading_progress_screen",
  "world_loading_progress_screen",
];

const FORBIDDEN_UI_FILES = [
  "ui/ui_common.json",
  "ui/popup_dialog.json",
  "ui/hud_screen.json",
  "ui/credits_screen.json",
  "ui/_ui_defs.json",
];

describe("fast-loading-screen standalone RP 1.0.3 manifest & JSON-UI hygiene", () => {
  it("declares valid Vibrant Visuals PBR manifest, localization, and crisp pack_icon.png", () => {
    const manifestPath = path.join(RP_DIR, "manifest.json");
    const manifest = parseJsonc(fs.readFileSync(manifestPath, "utf8"), manifestPath);

    assert.equal(manifest.format_version, 2);
    assert.equal(manifest.header.name, "pack.name");
    assert.equal(manifest.header.description, "pack.description");
    assert.equal(manifest.header.uuid, "4b9fe4ee-4cbd-4515-be3c-e28131d26028");
    assert.deepEqual(manifest.header.version, [1, 0, 3]);
    assert.deepEqual(manifest.header.min_engine_version, [1, 26, 70]);
    assert.deepEqual(manifest.modules, [
      {
        type: "resources",
        uuid: "8fb4ec92-4b57-456f-a34e-6e4b57411267",
        version: [1, 0, 3],
      },
    ]);
    assert.deepEqual(manifest.capabilities, ["pbr"]);
    assert.equal("pack_scope" in manifest, false);
    assert.equal("pack_scope" in manifest.header, false);
    assert.equal("dependencies" in manifest, false);
    assert.deepEqual(manifest.metadata?.authors, ["ishikawamodz"]);

    const langs = parseJsonc(
      fs.readFileSync(path.join(RP_DIR, "texts/languages.json"), "utf8"),
      "texts/languages.json",
    );
    assert.deepEqual(langs, ["en_US"]);

    const enUs = fs.readFileSync(path.join(RP_DIR, "texts/en_US.lang"), "utf8");
    assert.match(enUs, /^pack\.name=Fast Loading Screen v1\.0\.3$/m);
    assert.match(enUs, /^pack\.description=.+/m);

    const pngCheck = validatePngFile(path.join(RP_DIR, "pack_icon.png"));
    assert.equal(pngCheck.ok, true, pngCheck.error);
    assert.equal(pngCheck.width, 128);
    assert.equal(pngCheck.height, 128);
  });

  it("includes ONLY surgical ui/progress_screen.json targeting the 4 terrain/dimension loading screens with synced vanilla progress bar while omitting buggy UI files and preserving world_saving_progress_screen", () => {
    for (const rel of FORBIDDEN_UI_FILES) {
      assert.equal(fs.existsSync(path.join(RP_DIR, rel)), false, `must omit buggy/unneeded ${rel}`);
    }

    const uiEntries = fs.readdirSync(path.join(RP_DIR, "ui")).sort();
    assert.deepEqual(uiEntries, ["progress_screen.json"]);

    const progressPath = path.join(RP_DIR, "ui/progress_screen.json");
    const raw = fs.readFileSync(progressPath, "utf8");
    assert.equal(raw.includes("$always_accepts_input"), false, "must omit dead $always_accepts_input variable");
    assert.equal(
      raw.includes("world_saving_progress_screen"),
      false,
      "must leave world_saving_progress_screen completely untouched so LevelDB saves stay visible",
    );

    const doc = parseJsonc(raw, progressPath);
    assert.equal(doc.namespace, "progress");
    assert.deepEqual(
      Object.keys(doc).filter((k) => k !== "namespace"),
      REQUIRED_LOADING_SCREENS,
    );

    for (const screenName of REQUIRED_LOADING_SCREENS) {
      const screen = doc[screenName];
      assert.deepEqual(screen, { load_screen_immediately: true }, `screen ${screenName} mismatch`);
      assert.equal("$screen_content" in screen, false, `${screenName} must not blank $screen_content`);
      assert.equal("$screen_bg_content" in screen, false, `${screenName} must not blank $screen_bg_content`);
      assert.equal("force_render_below" in screen, false, `${screenName} must not set force_render_below`);
      assert.equal("is_showing_menu" in screen, false, `${screenName} must not set is_showing_menu`);
      assert.equal("should_steal_mouse" in screen, false, `${screenName} must not set should_steal_mouse`);
      assert.equal("absorbs_input" in screen, false, `${screenName} must not set absorbs_input`);
    }
  });
});
