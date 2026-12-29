import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { validatePngFile } from "../../tools/checks/xref.mjs";
import { parseJsonc } from "../../tools/lib/jsonc.mjs";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const RP_DIR = path.join(REPO_ROOT, "packs", "better-chat", "rp");
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe("packs/better-chat/rp — Vibrant Visuals PBR & surgical HUD assets", () => {
  it("declares a valid PBR standalone manifest with fresh RFC-4122 UUIDs and zero pack_scope", () => {
    const manifestPath = path.join(RP_DIR, "manifest.json");
    const manifest = parseJsonc(fs.readFileSync(manifestPath, "utf8"), manifestPath);

    assert.equal(manifest.format_version, 2);
    assert.deepEqual(manifest.capabilities, ["pbr"]);
    assert.equal("pack_scope" in manifest, false);
    assert.deepEqual(manifest.header.version, [1, 0, 2]);
    assert.deepEqual(manifest.header.min_engine_version, [1, 21, 120]);
    assert.match(manifest.header.uuid, UUID_RE);
    assert.notEqual(manifest.header.uuid, "b5cc791a-f74f-429c-9e84-2a7539ebb57e");
    assert.equal(manifest.modules.length, 1);
    assert.equal(manifest.modules[0].type, "resources");
    assert.match(manifest.modules[0].uuid, UUID_RE);
    assert.notEqual(manifest.modules[0].uuid, manifest.header.uuid);
    assert.notEqual(manifest.modules[0].uuid, "ce2e9953-2863-4bfc-a804-071c9fdfa569");
  });

  it("keeps ui/hud_screen.json strictly surgical and conflict-free with java-saturation", () => {
    const hudPath = path.join(RP_DIR, "ui", "hud_screen.json");
    const raw = fs.readFileSync(hudPath, "utf8");
    assert.ok(Buffer.byteLength(raw, "utf8") < 8192, "hud_screen.json must be < 8 KB");
    assert.equal(raw.includes("\r"), false, "hud_screen.json must use LF line endings");

    const hud = parseJsonc(raw, hudPath);
    assert.equal(hud.namespace, "hud");
    assert.deepEqual(Object.keys(hud).sort(), [
      "namespace",
      "root_panel",
      "root_panel/chat_stack",
      "root_panel/chat_stack/chat_panel",
    ]);
    assert.equal("hud_actionbar_text" in hud, false);
    assert.equal("hud_title_text_factory" in hud, false);
    assert.equal(fs.existsSync(path.join(RP_DIR, "ui", "_global_variables.json")), false);

    const bottomCall = hud.root_panel.modifications[0].value[0]["bc_main_panel_bottom@better_chat.main_panel_bottom"];
    const topCall = hud["root_panel/chat_stack"].modifications[0].value[0]["bc_main_panel_top@better_chat.main_panel_top"];
    assert.equal(bottomCall?.["$bc_bottom_chat"], true);
    assert.equal(topCall?.["$bc_bottom_chat"], true);
    assert.equal(topCall?.ignored, true);
  });

  it("wires _ui_defs.json, textures_list.json, 9-slice metadata, and valid PNG assets cleanly", () => {
    const uiDefsPath = path.join(RP_DIR, "ui", "_ui_defs.json");
    const uiDefs = parseJsonc(fs.readFileSync(uiDefsPath, "utf8"), uiDefsPath);
    assert.deepEqual(uiDefs.ui_defs, ["ui/better_chat/chat_hud.json"]);

    const chatHudPath = path.join(RP_DIR, "ui", "better_chat", "chat_hud.json");
    const chatHudRaw = fs.readFileSync(chatHudPath, "utf8");
    assert.equal(chatHudRaw.includes("\r"), false);
    assert.equal(
      [...chatHudRaw].every((ch) => ch.charCodeAt(0) <= 127),
      true,
      "chat_hud.json must be strictly 7-bit ASCII",
    );
    const chatHud = parseJsonc(chatHudRaw, chatHudPath);
    assert.equal(chatHud.namespace, "better_chat");
    assert.equal(chatHudRaw.includes("textures/ui/white"), false);
    assert.equal(chatHudRaw.includes("textures/better_chat/white"), true);

    // main_panel_bottom and main_panel_top must NOT self-ignore on a variable defined on the same control
    assert.equal("ignored" in chatHud.main_panel_bottom, false);
    assert.equal("ignored" in chatHud.main_panel_top, false);
    assert.equal(chatHud.main_panel_bottom["$bc_bottom_chat|default"], true);
    assert.equal(chatHud.main_panel_top["$bc_bottom_chat|default"], true);
    assert.equal(chatHud.main_panel_bottom.controls[0].bottom_wrapper.ignored, "(not $bc_bottom_chat)");
    assert.equal(chatHud.main_panel_top.controls[0].top_wrapper.ignored, "$bc_bottom_chat");

    // Both animated and static chat_text_label controls define $chat_text_color|default
    const animLabel =
      chatHud.chat_grid_item.controls[0].chat_grid_item_container.controls[0].bc_chat_bindings_holder.controls[0].bg
        .controls[1].chat_label_panel.controls[0].chat_text_label;
    const staticLabel =
      chatHud.chat_grid_item_without_anims.controls[0].bc_chat_bindings_holder.controls[0].bg.controls[1]
        .chat_label_panel.controls[0].chat_text_label;
    assert.deepEqual(animLabel["$chat_text_color|default"], [1.0, 1.0, 1.0]);
    assert.deepEqual(staticLabel["$chat_text_color|default"], [1.0, 1.0, 1.0]);

    const texturesListPath = path.join(RP_DIR, "textures", "textures_list.json");
    const texturesList = parseJsonc(fs.readFileSync(texturesListPath, "utf8"), texturesListPath);
    assert.deepEqual(texturesList, ["textures/better_chat/white"]);

    const iconCheck = validatePngFile(path.join(RP_DIR, "pack_icon.png"));
    assert.equal(iconCheck.ok, true, iconCheck.error);
    const whiteCheck = validatePngFile(path.join(RP_DIR, "textures", "better_chat", "white.png"));
    assert.equal(whiteCheck.ok, true, whiteCheck.error);

    const nineslicePath = path.join(RP_DIR, "textures", "better_chat", "white.json");
    const nineslice = parseJsonc(fs.readFileSync(nineslicePath, "utf8"), nineslicePath);
    assert.equal(nineslice.nineslice_size, 1);
    assert.deepEqual(nineslice.base_size, [1, 1]);
  });
});
