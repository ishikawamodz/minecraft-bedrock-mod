# PROGRESS.md — Milestone Tracker & Registry

## Milestones

- [x] **M0 — Repo Foundation, Memory, Verification Gate, Pure-Node Packager & Minimal HeartBar Skeleton** (`chore/m0-repo-foundation`)
- [x] **M1 — HeartBar Core Logic, Custom RP Heart Glyph, Player NameTag Runtime, and Crosshair-Hover Mob NameTag Engine** (`feat/m1-heartbar-core-nametags`)
- [x] **M2 — Damaged Mob Custom RP Billboard Entity, M1 Audit Fixes & Hardened XRef Verifier** (`feat/m2-damaged-mob-billboard`)
- [x] **M2.1 — Audit Hardening (`min_engine_version: [1, 21, 120]`, `minecraft:invisibility`, safe `excludeTypes` + `shouldEvictBillboard` + `maxY` clamping, zero `minecraft:breathable`, clean UTF-8 docs)**
- [x] **M3 — Damaged-Mob Billboard Polish (Centering, Full-Bright Lighting, `[6.4, 6.4, 0]` Sizing/Kerning, Slashed `0`) & Zero-Entity Crouch/Invis-Safe `-health` / `+health` Particle Popups** (`feat/m3-billboard-polish-and-delta-popups`)
- [x] **M3.1 — Unified Mob Billboards, Authentic 5×7 Mojangles Font, Boss Anchors, Non-Sinking Popup Physics, Self-Hidden Player Popups & BDS/Android Performance Optimizations** (`feat/m3-1-unified-billboard-and-optimizations`)
- [x] **M3.2 — Always-Active 32-Block Wall-Occluded Mob Billboards, Hit-Vanish & Named-Mob Jump Fixes, Dead Hover Code Removal & Hot-Path Runtime Optimizations** (`feat/m3-2-always-on-32b-and-optimizations`)
- [x] **M3.3 — Effective HP Delta Clamping (Overheal & Overkill Fix), Instant Join/Portal Billboard Scans & `tickRangeScan` Micro-Cleanup** (`fix/m3-3-effective-delta-clamp-and-portal-scan`)
- [x] **M4.0 — Upgrade Monorepo Foundation & Verification Toolchain for All 5 First-Party Packs** (`chore/m4-0-five-pack-monorepo-setup`)
- [x] **M4A — First-Party Packs Migration & Hardening: `no-grief-creeper`, `java-saturation`, `torch-offhand`** (`feat/m4a-creeper-saturation-torch`)
- [x] **M4B — First-Party Pack Migration, Hardening & Cleanup: `reduced-visuals` (BP `1.2.0` + RP `10.3.0`) & `addon/` Removal** (`feat/m4b-reduced-visuals-and-cleanup`)
- [x] **M4B.1 — Audit Fixes: `java-saturation` JSON-UI & HUD (`1.1.1`), `reduced-visuals` BP Runtime Hardening (`1.2.1`), and 9 Restored `26.50`/`26.70` Particles (`10.3.1`)** (`fix/m4b-1-audit-fixes-and-26-70-particles`)
- [x] **M4C — Automated GitHub Releases, Checksums & Final 5-Pack Audit** (`feat/m4c-github-releases-and-checksums`)
- [x] **M4D — Rebuild `reduced-visuals/rp` (`10.4.0`) From Official Vanilla `1.26.70.3` Particles (65% Fewer, Full Vanilla Visuals), Fix `no-grief-creeper` (`1.1.1`), Fix `controller.js` UTF-8 Sniffer Hygiene (`1.2.3`), Switch to 1 Unified Archive Per Pack, and Convergent 5-Pack Bug & Perf Audit** (`fix/m4d-vanilla-65pct-particles-creeper-and-single-archive`)
- [x] **M4E — Convert `packs/reduced-visuals/` to 100% Pure-Vanilla Plug-and-Play (RP `10.5.0`: True 70% Particle Reduction + Full 83-Entry Vanilla `1.26.70.3` Flipbooks; BP `1.3.0`: Dupe-Proof Lossless Stack-Packing + Zero-Loss XP Orb Clumping, Zero Commands/UI/Mob-Caps) + Convergent All-5-Pack Audit** (`feat/m4e-pure-vanilla-70pct-reduced-visuals`)
- [x] **M4F — Versioned Archive & Inner `.mcaddon` Folder Names (`-vX.Y.Z`), Permanent `CHANGELOG.md` with Automated Release Notes Injection, `reduced-visuals/bp` (`1.3.1`) Yield/Portal/Empty-Server Edge-Case Fixes, and Convergent All-5-Pack & Toolchain Audit** (`feat/m4f-versioned-archives-changelog-and-audit`)
- [x] **M4G (v1.2.0) — Pure Mainhand & Offhand Dynamic Lighting + Persistent Unloaded-Chunk Ghost-Light Fix (`torch-offhand` `1.2.0`), HeartBar 16-ID C++ Scan Exclusions (`0.6.3`), and Reduced Visuals `10.6.0` / `1.3.2` (Zero-Blend Heavy Flipbooks & Balanced 3-Tier Vanilla Particles)** (`feat/m4g-tiered-particles-flipbooks-and-cleanup`)
- [x] **M4H — HeartBar Villager News 1.1 `inanimate` Fix & Optimizations (`0.6.4`), Reduced Visuals Tier 1 75% Cut + Particle Floor & Pool-Cap Fixes (`10.7.1` / `1.3.4`), All-6-Pack Runtime Audit (`java-saturation` `1.1.3`, `torch-offhand` `1.2.2`), and Standalone PBR Pack #6 `fast-loading-screen` Synced Progress Bar (`1.0.1`)** (`feat/m4h-inanimate-particles-perf-fastload`)
- [x] **M5 — Paired Vibrant Visuals PBR Pack #7 `spawn-protection` (BP `1.1.2` + RP `1.0.1`, `spawn-protection-v1.1.2.mcaddon`): Survival Member Placement & Cross-Border Guard Fix (Allowing Empty-Hand Terrain Taps), Demand-Driven 30s/20s Buffs & Operator-Safe Hostile Sweeps, 3-Phase `\u00a7`-Colored Hotbar HUD, Staggered 2-Part Join Guide, Bounded `<= 400`-Read Nether-Safe `/sp:unstuck` + Ocean-Safe `/sp:spawn`, and Dual-Layer `ishisp:border_marker` RP Wall Grid + Vanilla Fallback** (`fix/spawn-protection-v1-1-2`)
- [x] **M6 — Standalone Vibrant Visuals PBR Packs #8 & #9: `better-chat` (`1.0.0`, `better-chat-v1.0.0.mcpack`) & `durability-viewer` (`1.0.0`, `durability-viewer-v1.0.0.mcpack`) — Surgical HUD Modifications, Namespaced UI Defs, Migrated 9-Slice Textures & Conflict-Free Stacking** (`feat/better-chat-and-durability-viewer`)
- [x] **M6.1 — HeartBar `0.6.5` (`heartbar-v0.6.5.mcaddon`): Villager News 1.1 Ghost Villager Fix (`oreville_vn:ulaaut` / `oreville_vn:xvahmf`), Server-Side LOS Occlusion Culling (`dimension.getBlockFromRay`, 2-Scan Grace, Unloaded-Chunk Fail-Closed), 20-Mob Cap, 5 Hz Stationary Backoff & Cached Player `headLocation` Snapshot** (`feat/heartbar-v0-6-5`)
- [x] **M7 — Paired Vibrant Visuals PBR Pack #10: `world-border` (BP `1.0.0` + RP `1.0.0`, `world-border-v1.0.0.mcaddon`) — Java-Style Adjustable Chebyshev World Border (Overworld `24000` / Nether `3000` 8:1 / End Disabled), Survival Op Enforcement, Mount/Portal/Explosion Hard Clamping, Full-Bright `ishiwb:border_wall` Diagonal Barrier Wall + Vanilla Fallback & `/wb:*` Commands** (`feat/world-border`)

---

## Directory Map

```text
.
├── .github/workflows/
│   ├── release.yml
│   └── validate-and-package.yml
├── .gitattributes
├── .gitignore
├── CHANGELOG.md
├── CLAUDE.md
├── GEMINI.md
├── PROGRESS.md
├── README.md
├── package.json
├── packs/
│   ├── better-chat/
│   │   └── rp/
│   │       ├── manifest.json
│   │       ├── pack_icon.png
│   │       ├── texts/
│   │       │   ├── languages.json
│   │       │   └── en_US.lang
│   │       ├── textures/
│   │       │   ├── textures_list.json
│   │       │   └── better_chat/
│   │       │       ├── white.json
│   │       │       └── white.png
│   │       └── ui/
│   │           ├── _ui_defs.json
│   │           ├── hud_screen.json
│   │           └── better_chat/
│   │               └── chat_hud.json
│   ├── durability-viewer/
│   │   └── rp/
│   │       ├── manifest.json
│   │       ├── pack_icon.png
│   │       ├── texts/
│   │       │   ├── languages.json
│   │       │   └── en_US.lang
│   │       ├── textures/
│   │       │   ├── textures_list.json
│   │       │   └── durability_viewer/
│   │       │       ├── rounded.json
│   │       │       └── rounded.png
│   │       └── ui/
│   │           ├── _ui_defs.json
│   │           ├── hud_screen.json
│   │           └── durability_viewer/
│   │               └── durability_hud.json
│   ├── fast-loading-screen/
│   │   └── rp/
│   │       ├── manifest.json
│   │       ├── pack_icon.png
│   │       ├── texts/
│   │       │   ├── languages.json
│   │       │   └── en_US.lang
│   │       └── ui/
│   │           └── progress_screen.json
│   ├── heartbar/
│   │   ├── bp/
│   │   │   ├── manifest.json
│   │   │   ├── pack_icon.png
│   │   │   ├── entities/
│   │   │   │   └── ishihb/
│   │   │   │       └── health_billboard.json
│   │   │   ├── scripts/
│   │   │   │   ├── main.js
│   │   │   │   ├── core/
│   │   │   │   │   ├── billboardLogic.js
│   │   │   │   │   ├── deltaPopupLogic.js
│   │   │   │   │   ├── entityFilter.js
│   │   │   │   │   ├── healthFormat.js
│   │   │   │   │   └── nameTagCodec.js
│   │   │   │   └── runtime/
│   │   │   │       ├── billboardController.js
│   │   │   │       ├── deltaPopupController.js
│   │   │   │       ├── healthReader.js
│   │   │   │       ├── playerController.js
│   │   │   │       └── playerSnapshot.js
│   │   │   └── texts/
│   │   │       ├── languages.json
│   │   │       └── en_US.lang
│   │   └── rp/
│   │       ├── manifest.json
│   │       ├── pack_icon.png
│   │       ├── animations/
│   │       │   └── ishihb/
│   │       │       └── health_billboard.animation.json
│   │       ├── entity/
│   │       │   └── ishihb/
│   │       │       └── health_billboard.entity.json
│   │       ├── font/
│   │       │   └── glyph_E8.png
│   │       ├── models/
│   │       │   └── entity/
│   │       │       └── ishihb/
│   │       │           └── health_billboard.geo.json
│   │       ├── particles/
│   │       │   └── ishihb/
│   │       │       └── health_delta.particle.json
│   │       ├── render_controllers/
│   │       │   └── ishihb/
│   │       │       └── health_billboard.render_controllers.json
│   │       ├── texts/
│   │       │   ├── languages.json
│   │       │   └── en_US.lang
│   │       └── textures/
│   │           ├── textures_list.json
│   │           └── ishihb/
│   │               ├── delta_popups.png
│   │               ├── delta_popups.texture_set.json
│   │               ├── glyph_0.png .. glyph_9.png (5x7 Mojangles)
│   │               ├── glyph_slash.png (5x7 Mojangles)
│   │               ├── glyph_heart.png
│   │               └── glyph_*.texture_set.json (12 PBR emissive sets)
│   ├── java-saturation/
│   │   ├── bp/
│   │   │   ├── manifest.json
│   │   │   ├── pack_icon.png
│   │   │   ├── scripts/
│   │   │   │   ├── main.js
│   │   │   │   ├── core/
│   │   │   │   │   └── saturationLogic.js
│   │   │   │   └── runtime/
│   │   │   │       └── saturationController.js
│   │   │   └── texts/
│   │   │       ├── languages.json
│   │   │       └── en_US.lang
│   │   └── rp/
│   │       ├── manifest.json
│   │       ├── pack_icon.png
│   │       ├── texts/
│   │       │   ├── languages.json
│   │       │   └── en_US.lang
│   │       ├── textures/
│   │       │   ├── textures_list.json
│   │       │   └── jc/
│   │       │       └── saturation.png
│   │       └── ui/
│   │           ├── _ui_defs.json
│   │           ├── hud_screen.json
│   │           └── javacombat/
│   │               └── saturation.json
│   ├── no-grief-creeper/
│   │   └── bp/
│   │       ├── manifest.json
│   │       ├── pack_icon.png
│   │       ├── scripts/
│   │       │   ├── main.js
│   │       │   └── core/
│   │       │       └── explosionFilter.js
│   │       └── texts/
│   │           ├── languages.json
│   │           └── en_US.lang
│   ├── reduced-visuals/
│   │   ├── bp/
│   │   │   ├── manifest.json
│   │   │   ├── pack_icon.png
│   │   │   ├── scripts/
│   │   │   │   ├── config.js
│   │   │   │   ├── controller.js
│   │   │   │   ├── main.js
│   │   │   │   ├── lib/
│   │   │   │   │   └── util.js
│   │   │   │   └── modules/
│   │   │   │       ├── itemManager.js
│   │   │   │       └── xpClumper.js
│   │   │   └── texts/
│   │   │       ├── languages.json
│   │   │       └── en_US.lang
│   │   └── rp/
│   │       ├── manifest.json
│   │       ├── pack_icon.png
│   │       ├── particles/
│   │       │   └── *.json (181 balanced 3-tier vanilla 1.26.70.3 particles)
│   │       ├── texts/
│   │       │   ├── languages.json
│   │       │   └── en_US.lang
│   │       └── textures/
│   │           ├── flipbook_textures.json (83 official 1.26.70.3 entries slowed 2.5x, zero-blend heavy tiles)
│   │           ├── textures_list.json
│   │           └── blocks/ (14 opaque fast leaf PNGs)
│   ├── spawn-protection/
│   │   ├── bp/
│   │   │   ├── manifest.json
│   │   │   ├── pack_icon.png
│   │   │   ├── scripts/
│   │   │   │   ├── config.js
│   │   │   │   ├── main.js
│   │   │   │   ├── core/
│   │   │   │   │   ├── protectionRules.js
│   │   │   │   │   └── zoneMath.js
│   │   │   │   └── runtime/
│   │   │   │       ├── commands.js
│   │   │   │       ├── protectionHandlers.js
│   │   │   │       ├── safeTeleport.js
│   │   │   │       ├── stateStore.js
│   │   │   │       └── worldLoops.js
│   │   │   └── texts/
│   │   │       ├── languages.json
│   │   │       └── en_US.lang
│   │   └── rp/
│   │       ├── manifest.json
│   │       ├── pack_icon.png
│   │       ├── particles/
│   │       │   └── ishisp/
│   │       │       └── border_marker.particle.json
│   │       ├── texts/
│   │       │   ├── languages.json
│   │       │   └── en_US.lang
│   │       └── textures/
│   │           ├── textures_list.json
│   │           └── ishisp/
│   │               ├── border_marker.png
│   │               └── border_marker.texture_set.json
│   ├── torch-offhand/
│   │   └── bp/
│   │       ├── manifest.json
│   │       ├── pack_icon.png
│   │       ├── scripts/
│   │       │   ├── main.js
│   │       │   ├── core/
│   │       │   │   └── torchLightLogic.js
│   │       │   └── runtime/
│   │       │       └── torchOffhandController.js
│   │       └── texts/
│   │           ├── languages.json
│   │           └── en_US.lang
│   └── world-border/
│       ├── bp/
│       │   ├── manifest.json
│       │   ├── pack_icon.png
│       │   ├── scripts/
│       │   │   ├── config.js
│       │   │   ├── main.js
│       │   │   ├── core/
│       │   │   │   └── borderMath.js
│       │   │   └── runtime/
│       │   │       ├── borderLoops.js
│       │   │       ├── borderStore.js
│       │   │       ├── commands.js
│       │   │       └── enforcementHandlers.js
│       │   └── texts/
│       │       ├── languages.json
│       │       └── en_US.lang
│       └── rp/
│           ├── manifest.json
│           ├── pack_icon.png
│           ├── particles/
│           │   └── ishiwb/
│           │       └── border_wall.particle.json
│           ├── texts/
│           │   ├── languages.json
│           │   └── en_US.lang
│           └── textures/
│               ├── textures_list.json
│               └── ishiwb/
│                   ├── border_wall.png
│                   └── border_wall.texture_set.json
├── tests/
│   ├── better-chat/
│   │   └── betterChatAssets.test.mjs
│   ├── durability-viewer/
│   │   └── durabilityViewerAssets.test.mjs
│   ├── fast-loading-screen/
│   │   └── fastLoadingScreenAssets.test.mjs
│   ├── heartbar/
│   │   ├── billboardAssets.test.mjs
│   │   ├── billboardLogic.test.mjs
│   │   ├── deltaPopup.test.mjs
│   │   ├── entityFilter.test.mjs
│   │   ├── glyphAtlas.test.mjs
│   │   ├── healthFormat.test.mjs
│   │   └── nameTagCodec.test.mjs
│   ├── java-saturation/
│   │   ├── saturationAssets.test.mjs
│   │   └── saturationLogic.test.mjs
│   ├── no-grief-creeper/
│   │   └── explosionFilter.test.mjs
│   ├── reduced-visuals/
│   │   ├── controller.test.mjs
│   │   └── reducedVisualsAssets.test.mjs
│   ├── spawn-protection/
│   │   └── spawnProtection.test.mjs
│   ├── tools/
│   │   ├── particleScaler.test.mjs
│   │   ├── releaseNotes.test.mjs
│   │   └── verifier.test.mjs
│   ├── torch-offhand/
│   │   └── torchLightLogic.test.mjs
│   └── world-border/
│       └── worldBorder.test.mjs
└── tools/
    ├── verify.mjs
    ├── package.mjs
    ├── release-notes.mjs
    ├── checks/
    │   ├── manifests.mjs
    │   ├── scripts.mjs
    │   └── xref.mjs
    └── lib/
        ├── jsonc.mjs
        ├── particleScaler.mjs
        ├── textHygiene.mjs
        └── zip.mjs
```

---

## Pack UUID & Version Registry

| Pack | Role | Version | UUID |
| --- | --- | --- | --- |
| `packs/better-chat/rp` | RP Header | `1.0.0` (`[1, 0, 0]`) | `5d72a16e-f5e0-4182-9c2b-28abe2d4cfbd` |
| `packs/better-chat/rp` | RP `resources` Module | `1.0.0` (`[1, 0, 0]`) | `1d3d1b81-e5be-4a3a-ac58-b7890035c38a` |
| `packs/durability-viewer/rp` | RP Header | `1.0.0` (`[1, 0, 0]`) | `f2a1f36c-53ff-42ee-88e3-0a212df4888f` |
| `packs/durability-viewer/rp` | RP `resources` Module | `1.0.0` (`[1, 0, 0]`) | `1ffc582d-f30b-4d4c-b5b2-26d8f406b941` |
| `packs/fast-loading-screen/rp` | RP Header | `1.0.1` (`[1, 0, 1]`) | `4b9fe4ee-4cbd-4515-be3c-e28131d26028` |
| `packs/fast-loading-screen/rp` | RP `resources` Module | `1.0.1` (`[1, 0, 1]`) | `8fb4ec92-4b57-456f-a34e-6e4b57411267` |
| `packs/heartbar/bp` | BP Header | `0.6.5` (`[0, 6, 5]`) | `983ebe03-b935-4911-ad9d-ca1b8222ea68` |
| `packs/heartbar/bp` | BP `data` Module | `0.6.5` (`[0, 6, 5]`) | `693bba72-1c45-4270-9cb8-15308ddd48c1` |
| `packs/heartbar/bp` | BP `script` Module | `0.6.5` (`[0, 6, 5]`) | `24fd51b6-c411-4042-bbad-616d7b98562c` |
| `packs/heartbar/rp` | RP Header | `0.6.1` (`[0, 6, 1]`) | `7dbb50a4-abc2-4d44-8c4a-4d6e738895a6` |
| `packs/heartbar/rp` | RP `resources` Module | `0.6.1` (`[0, 6, 1]`) | `be48bf5f-187a-4cca-ba0f-5cf9269ebf33` |
| `packs/java-saturation/bp` | BP Header | `1.1.3` (`[1, 1, 3]`) | `6d4e8a12-9b7c-4f23-8e5a-c1d94b7f2a08` |
| `packs/java-saturation/bp` | BP `script` Module | `1.1.3` (`[1, 1, 3]`) | `a19c3f57-6e24-4d18-b7c2-93f8a5d1e642` |
| `packs/java-saturation/bp` | BP `data` Module | `1.1.3` (`[1, 1, 3]`) | `e58b2c94-7f36-41a9-9c2d-6b8e4f17a3c5` |
| `packs/java-saturation/rp` | RP Header | `1.1.1` (`[1, 1, 1]`) | `b7c2e9f4-3a58-4d6e-9c1b-84f2d5a7e603` |
| `packs/java-saturation/rp` | RP `resources` Module | `1.1.1` (`[1, 1, 1]`) | `d4a8c1e6-2f79-4b3a-8e5d-97c3b6f0a214` |
| `packs/no-grief-creeper/bp` | BP Header | `1.1.1` (`[1, 1, 1]`) | `3f9c2a7b-5e81-4d64-b2c8-7a3f1e09d5b4` |
| `packs/no-grief-creeper/bp` | BP `script` Module | `1.1.1` (`[1, 1, 1]`) | `8a4d7f1c-2b96-4e83-9d5a-6c1f8b2e47a0` |
| `packs/reduced-visuals/bp` | BP Header | `1.3.4` (`[1, 3, 4]`) | `20d19cbc-5ae2-4eab-8053-a08cd9a689d3` |
| `packs/reduced-visuals/bp` | BP `script` Module | `1.3.4` (`[1, 3, 4]`) | `2ab2d270-3196-4082-90de-6522e75bb2ed` |
| `packs/reduced-visuals/rp` | RP Header | `10.7.1` (`[10, 7, 1]`) | `d94c08d0-020c-4110-b5f3-73de83ca8047` |
| `packs/reduced-visuals/rp` | RP `resources` Module | `10.7.1` (`[10, 7, 1]`) | `4ebef8a4-c6c1-40d2-bd50-cfed65e8ab7b` |
| `packs/spawn-protection/bp` | BP Header | `1.1.2` (`[1, 1, 2]`) | `81ad2f86-e04e-4c50-8e14-399d48144ab9` |
| `packs/spawn-protection/bp` | BP `script` Module | `1.1.2` (`[1, 1, 2]`) | `78793453-598a-4835-80a4-5df089828a30` |
| `packs/spawn-protection/rp` | RP Header | `1.0.1` (`[1, 0, 1]`) | `8c2ac0b2-aaff-4967-be8f-90746662df37` |
| `packs/spawn-protection/rp` | RP `resources` Module | `1.0.1` (`[1, 0, 1]`) | `364e0edd-3b5e-443f-99ab-59edc73ca1c4` |
| `packs/torch-offhand/bp` | BP Header | `1.2.2` (`[1, 2, 2]`) | `3f8a2c7e-5b1d-4e9f-8a6c-2d4f7b9e1c5a` |
| `packs/torch-offhand/bp` | BP `script` Module *(RFC-4122 fix: `1a6d` -> `9a6d`)* | `1.2.2` (`[1, 2, 2]`) | `5d1f7b9c-3e2a-4c8f-9a6d-9b4e7c2f5a8d` |
| `packs/world-border/bp` | BP Header | `1.0.0` (`[1, 0, 0]`) | `b763cce8-20c6-4ae7-a0be-da2a3edd3c1c` |
| `packs/world-border/bp` | BP `script` Module | `1.0.0` (`[1, 0, 0]`) | `a0880f29-b152-48f7-9137-8974375c386b` |
| `packs/world-border/rp` | RP Header | `1.0.0` (`[1, 0, 0]`) | `bc81ce71-74d9-44a0-8d53-f9fd080c35ba` |
| `packs/world-border/rp` | RP `resources` Module | `1.0.0` (`[1, 0, 0]`) | `05b2482c-a200-4760-bed6-4d4e404b3030` |

---

## Verification & Test Summary (M7)

- **Stage 1 — JSON / JSONC Syntax:** PASS (254 files checked, 0 errors)
- **Stage 2 — Manifests & Localization:** PASS (15 manifests checked, 0 errors)
- **Stage 3 — Script ESM & Imports:** PASS (41 scripts checked, 0 errors)
- **Stage 4 — XRef, PNG & Molang:** PASS (48 PNGs, 221 asset files checked, 0 errors)
- **Stage 5 — Unit Test Suite:** PASS (204/204 tests passed, 0 failed, 0 skipped)
- **Stage 6 — Packaging & ZIP Readback:** PASS (10 versioned artifacts verified: `dist/better-chat-v1.0.0.mcpack`, `dist/durability-viewer-v1.0.0.mcpack`, `dist/fast-loading-screen-v1.0.1.mcpack`, `dist/heartbar-v0.6.4.mcaddon`, `dist/java-saturation-v1.1.3.mcaddon`, `dist/no-grief-creeper-v1.1.1.mcpack`, `dist/reduced-visuals-v1.3.4.mcaddon`, `dist/spawn-protection-v1.1.2.mcaddon`, `dist/torch-offhand-v1.2.2.mcpack`, `dist/world-border-v1.0.0.mcaddon`)
- **Release Generator (`npm run release:prepare -- --tag v1.3.0`):** PASS (`dist/SHA256SUMS.txt` and `dist/RELEASE_NOTES.md` generated with `## What's Changed` extracted from `CHANGELOG.md` `## [Unreleased]`; 10/10 versioned archives verified via `sha256sum -c SHA256SUMS.txt`)

---

## M3.3 Live Android / BDS `1.26.70.3` QA Checklist

1. **Effective HP Delta Clamping (`0.6.1`):**
   - Heal an `18/20` (or `17.4/20` displayed as `18/20`) mob/player with Instant Health or Regeneration — confirm popup shows **`+2`**, and healing at full `20/20` emits nothing.
   - Overkill an `8` HP mob with a `11`+ damage hit — confirm popup shows **`-8`**, never `-11`.
   - Finish off a living `< 0.5` HP mob (displayed as `1/max`) — confirm popup shows **`-1`**.
   - Let Health Boost expire (`24 -> 20` as `maxHealth` returns to `20`) — confirm zero bogus `-4` popup.
2. **Instant Mob Bars on Join / Respawn / Portal Travel:** Join BDS, respawn, or step through a Nether/End portal — confirm nearby mob health bars appear on tick 0 with no 0.5s scan delay.
3. **Always-Active 32-Block Wall-Occluded Billboards & Stealth Parity:** Confirm bars stay wall-occluded within 32 blocks, named mobs align cleanly below vanilla `Name`, and crouch/invisibility/spectator stealth rules remain 100% enforced.
