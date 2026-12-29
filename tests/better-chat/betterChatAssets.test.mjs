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
    assert.deepEqual(manifest.header.version, [1, 0, 3]);
    assert.deepEqual(manifest.header.min_engine_version, [1, 21, 120]);
    assert.match(manifest.header.uuid, UUID_RE);
    assert.notEqual(manifest.header.uuid, "b5cc791a-f74f-429c-9e84-2a7539ebb57e");
    assert.equal(manifest.modules.length, 1);
    assert.equal(manifest.modules[0].type, "resources");
    assert.deepEqual(manifest.modules[0].version, [1, 0, 3]);
    assert.match(manifest.modules[0].uuid, UUID_RE);
    assert.notEqual(manifest.modules[0].uuid, manifest.header.uuid);
    assert.notEqual(manifest.modules[0].uuid, "ce2e9953-2863-4bfc-a804-071c9fdfa569");
  });

  it("keeps ui/hud_screen.json strictly surgical with zero dead bc_main_panel_top", () => {
    const hudPath = path.join(RP_DIR, "ui", "hud_screen.json");
    const raw = fs.readFileSync(hudPath, "utf8");
    assert.ok(Buffer.byteLength(raw, "utf8") < 1024, "hud_screen.json must be < 1 KB");
    assert.equal(raw.includes("\r"), false, "hud_screen.json must use LF line endings");
    assert.equal(raw.includes("bc_main_panel_top"), false, "dead bc_main_panel_top must be removed");

    const hud = parseJsonc(raw, hudPath);
    assert.equal(hud.namespace, "hud");
    assert.deepEqual(Object.keys(hud).sort(), [
      "namespace",
      "root_panel",
      "root_panel/chat_stack/chat_panel",
    ]);
    assert.equal(hud["root_panel/chat_stack/chat_panel"].ignored, true);
    assert.equal("hud_actionbar_text" in hud, false);
    assert.equal("hud_title_text_factory" in hud, false);
    assert.equal(fs.existsSync(path.join(RP_DIR, "ui", "_global_variables.json")), false);

    assert.equal(hud.root_panel.modifications.length, 1);
    assert.equal(hud.root_panel.modifications[0].operation, "insert_front");
    assert.ok(
      "bc_main_panel_bottom@better_chat.main_panel_bottom" in
        hud.root_panel.modifications[0].value[0],
    );
  });

  it("uses explicit bottom-left sizing, chat_text_grid collection, zero #size_binding_x, and zero height-0 anim trap", () => {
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
    assert.equal(chatHudRaw.includes("#size_binding_x"), false, "must remove broken #size_binding_x");
    assert.equal(chatHudRaw.includes("#bcs"), false, "must remove #bcs property bag");
    assert.equal(chatHudRaw.includes("chat_size_anim_1"), false, "must remove height-0 chat_size_anim_1 trap");
    assert.equal(chatHudRaw.includes("chat_height_default_scale"), false, "must remove lookup panels");
    assert.equal(chatHudRaw.includes("textures/ui/white"), false);
    assert.equal(chatHudRaw.includes("textures/better_chat/white"), true);

    const chatHud = parseJsonc(chatHudRaw, chatHudPath);
    assert.equal(chatHud.namespace, "better_chat");

    const mainBottom = chatHud.main_panel_bottom;
    assert.deepEqual(mainBottom.size, ["100%", "100%"]);
    assert.deepEqual(mainBottom["$bc_offset|default"], [4, -44]);
    assert.equal(mainBottom["$bc_width|default"], "42%");
    assert.equal(mainBottom["$bc_height|default"], 132);

    const bottomChat = mainBottom.controls[0]["bottom_chat@better_chat.chat_panel"];
    assert.equal(bottomChat.anchor_from, "bottom_left");
    assert.equal(bottomChat.anchor_to, "bottom_left");
    assert.equal(bottomChat.offset, "$bc_offset");
    assert.deepEqual(bottomChat.size, ["$bc_width", "$bc_height"]);
    assert.equal(bottomChat.clips_children, true);
    assert.equal(bottomChat.layer, 120);

    const factory = chatHud.chat_panel.controls[0].content.controls[0].chat_sp_factory;
    assert.equal(factory.type, "stack_panel");
    assert.equal(factory.collection_name, "chat_text_grid");
    assert.equal(factory.factory.name, "chat_item_factory");
    assert.equal(factory.factory.max_children_size, 50);
    assert.equal(factory.factory.control_ids.chat_item, "chat_item@better_chat.chat_grid_item");

    const bg =
      chatHud.chat_grid_item.controls[0].chat_grid_item_container.controls[0]
        .bc_chat_bindings_holder.controls[0].bg;
    assert.equal(bg.anims.includes("@better_chat.chat_size_anim_1"), false);
    assert.equal(bg.anims.includes("@better_chat.smooth_chat_offset_1"), true);
    assert.equal(bg.anims.includes("@better_chat.chat_without_anims"), true);

    const label = bg.controls[1].chat_label_panel.controls[0].chat_text_label;
    assert.deepEqual(label["$chat_text_color|default"], [1.0, 1.0, 1.0]);
    assert.equal(label.shadow, true);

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
