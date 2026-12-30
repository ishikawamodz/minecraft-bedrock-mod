# PROGRESS.md - Milestone Tracker & Registry

## Milestones

- [x] **M0 - Repo Foundation, Memory, Verification Gate, Pure-Node Packager & Minimal HeartBar Skeleton** (`chore/m0-repo-foundation`)
- [x] **M1 - HeartBar Core Logic, Custom RP Heart Glyph, Player NameTag Runtime, and Crosshair-Hover Mob NameTag Engine** (`feat/m1-heartbar-core-nametags`)
- [x] **M2 - Damaged Mob Custom RP Billboard Entity, M1 Audit Fixes & Hardened XRef Verifier** (`feat/m2-damaged-mob-billboard`)
- [x] **M2.1 - Audit Hardening (`min_engine_version: [1, 21, 120]`, `minecraft:invisibility`, safe `excludeTypes` + `shouldEvictBillboard` + `maxY` clamping, zero `minecraft:breathable`, clean UTF-8 docs)**
- [x] **M3 - Damaged-Mob Billboard Polish (Centering, Full-Bright Lighting, `[6.4, 6.4, 0]` Sizing/Kerning, Slashed `0`) & Zero-Entity Crouch/Invis-Safe `-health` / `+health` Particle Popups** (`feat/m3-billboard-polish-and-delta-popups`)
- [x] **M3.1 - Unified Mob Billboards, Authentic 5x7 Mojangles Font, Boss Anchors, Non-Sinking Popup Physics, Self-Hidden Player Popups & BDS/Android Performance Optimizations** (`feat/m3-1-unified-billboard-and-optimizations`)
- [x] **M3.2 - Always-Active 32-Block Wall-Occluded Mob Billboards, Hit-Vanish & Named-Mob Jump Fixes, Dead Hover Code Removal & Hot-Path Runtime Optimizations** (`feat/m3-2-always-on-32b-and-optimizations`)
- [x] **M3.3 - Effective HP Delta Clamping (Overheal & Overkill Fix), Instant Join/Portal Billboard Scans & `tickRangeScan` Micro-Cleanup** (`fix/m3-3-effective-delta-clamp-and-portal-scan`)
- [x] **M4.0 - Upgrade Monorepo Foundation & Verification Toolchain for All 5 First-Party Packs** (`chore/m4-0-five-pack-monorepo-setup`)
- [x] **M4A - First-Party Packs Migration & Hardening: `no-grief-creeper`, `java-saturation`, `torch-offhand`** (`feat/m4a-creeper-saturation-torch`)
- [x] **M4B - First-Party Pack Migration, Hardening & Cleanup: `reduced-visuals` (BP `1.2.0` + RP `10.3.0`) & `addon/` Removal** (`feat/m4b-reduced-visuals-and-cleanup`)
- [x] **M4B.1 - Audit Fixes: `java-saturation` JSON-UI & HUD (`1.1.1`), `reduced-visuals` BP Runtime Hardening (`1.2.1`), and 9 Restored `26.50`/`26.70` Particles (`10.3.1`)** (`fix/m4b-1-audit-fixes-and-26-70-particles`)
- [x] **M4C - Automated GitHub Releases, Checksums & Final 5-Pack Audit** (`feat/m4c-github-releases-and-checksums`)
- [x] **M4D - Rebuild `reduced-visuals/rp` (`10.4.0`) From Official Vanilla `1.26.70.3` Particles (65% Fewer, Full Vanilla Visuals), Fix `no-grief-creeper` (`1.1.1`), Fix `controller.js` UTF-8 Sniffer Hygiene (`1.2.3`), Switch to 1 Unified Archive Per Pack, and Convergent 5-Pack Bug & Perf Audit** (`fix/m4d-vanilla-65pct-particles-creeper-and-single-archive`)
- [x] **M4E - Convert `packs/reduced-visuals/` to 100% Pure-Vanilla Plug-and-Play (RP `10.5.0`: True 70% Particle Reduction + Full 83-Entry Vanilla `1.26.70.3` Flipbooks; BP `1.3.0`: Dupe-Proof Lossless Stack-Packing + Zero-Loss XP Orb Clumping, Zero Commands/UI/Mob-Caps) + Convergent All-5-Pack Audit** (`feat/m4e-pure-vanilla-70pct-reduced-visuals`)
- [x] **M4F - Versioned Archive & Inner `.mcaddon` Folder Names (`-vX.Y.Z`), Permanent `CHANGELOG.md` with Automated Release Notes Injection, `reduced-visuals/bp` (`1.3.1`) Yield/Portal/Empty-Server Edge-Case Fixes, and Convergent All-5-Pack & Toolchain Audit** (`feat/m4f-versioned-archives-changelog-and-audit`)
- [x] **M4G (v1.2.0) - Pure Mainhand & Offhand Dynamic Lighting + Persistent Unloaded-Chunk Ghost-Light Fix (`torch-offhand` `1.2.0`), HeartBar 16-ID C++ Scan Exclusions (`0.6.3`), and Reduced Visuals `10.6.0` / `1.3.2` (Zero-Blend Heavy Flipbooks & Balanced 3-Tier Vanilla Particles)** (`feat/m4g-tiered-particles-flipbooks-and-cleanup`)
- [x] **M4H - HeartBar Villager News 1.1 `inanimate` Fix & Optimizations (`0.6.4`), Reduced Visuals Tier 1 75% Cut + Particle Floor & Pool-Cap Fixes (`10.7.1` / `1.3.4`), All-6-Pack Runtime Audit (`java-saturation` `1.1.3`, `torch-offhand` `1.2.2`), and Standalone PBR Pack #6 `fast-loading-screen` Synced Progress Bar (`1.0.1`)** (`feat/m4h-inanimate-particles-perf-fastload`)
- [x] **M5 - Paired Vibrant Visuals PBR Pack #7 `spawn-protection` (BP `1.1.2` + RP `1.0.1`): Survival Member Placement & Cross-Border Guard Fix, Demand-Driven 30s/20s Buffs & Operator-Safe Hostile Sweeps, 3-Phase Hotbar HUD, Staggered 2-Part Join Guide, Bounded Nether-Safe `/sp:unstuck` + Ocean-Safe `/sp:spawn`, and Dual-Layer `ishisp:border_marker` RP Wall Grid** (`fix/spawn-protection-v1-1-2`)
- [x] **M6 - Standalone Vibrant Visuals PBR Packs #8 & #9: `better-chat` & `durability-viewer` - Surgical HUD Modifications, Namespaced UI Defs, Migrated 9-Slice Textures & Conflict-Free Stacking** (`feat/better-chat-and-durability-viewer`, PR #23, #24)
- [x] **M6.1 - HeartBar `0.6.5`: Villager News 1.1 Ghost Villager Fix (`oreville_vn:ulaaut` / `oreville_vn:xvahmf`), Server-Side LOS Occlusion Culling (`dimension.getBlockFromRay`, 2-Scan Grace, Unloaded-Chunk Fail-Closed), 20-Mob Cap, 5 Hz Stationary Backoff & Cached Player `headLocation` Snapshot** (PR #26)
- [x] **M7 - Paired Vibrant Visuals PBR Pack #10: `world-border` - Java-Style Adjustable Chebyshev World Border (Overworld `24000` / Nether `3000` 8:1 / End Disabled), Survival Op Enforcement, Mount/Portal/Explosion Hard Clamping, Full-Bright `ishiwb:border_wall` Diagonal Barrier Wall + Vanilla Fallback & `/wb:*` Commands** (PR #25)
- [x] **M8 - Lockstep BP/RP Versioning & `pack.name` Suffix Standardization across all packs + `tools/checks/manifests.mjs` enforcement** (PR #27)
- [x] **M9 - Paired Vibrant Visuals PBR Pack #11: `entity-culling` (`ishiec:`, co-authored with `TheDemonTuan`) - Helio-G99 Occlusion-Lease Entity Culling, Attachable LOD & Scoped XRef Support** (PR #28)
- [x] **M10 - Standalone Pure-BP Pack #12: `server-optimizer` (`ishiopt:`, `1.0.0`) - Vanilla-Safe Lag-Machine Circuit Breakers & `/opt:*` Diagnostics** (PR #29)
- [x] **M11 - `reduced-visuals` `10.7.3` - Event-Driven Clearer Fog Stack (`fogManager.js` + RP Fog Definitions)** (PR #30)
- [x] **M12 - Standalone Pure-BP Pack #13: `anti-exploit` (`ishiae:`, `1.0.0`, `@minecraft/server` `2.12.0`) - Public Realm & BDS `26.70` Exploit Protection + Post-Merge Audit Hardening across `anti-exploit`, `entity-culling`, `server-optimizer` & `.github/workflows/release.yml`** (PR #31, #32)
- [x] **M13 - `durability-viewer` Vertical HUD Card Redesign, Modular Helio-G99 `entity-culling` Engine with `/ec:status`, and Live Bedrock `26.70` HUD Bindings & Idle Ray Window Accounting Fixes** (PR #33, #34)
- [x] **M14 (`v1.3.0` Release Prep) - Bedrock Import-Safe Version Sync (`better-chat` `1.0.2`, `durability-viewer` `1.0.2`, `entity-culling` `1.0.1`), Release Workflow Audit, `CHANGELOG.md` `v1.3.0` Section & 13/13 Verified Release Archives** (`chore/release-prep`)

---

## Directory Map

```text
.
|-- .github/workflows/
|   |-- release.yml
|   `-- validate-and-package.yml
|-- .gitattributes
|-- .gitignore
|-- CHANGELOG.md
|-- CLAUDE.md
|-- GEMINI.md
|-- PROGRESS.md
|-- README.md
|-- package.json
|-- packs/
|   |-- anti-exploit/
|   |   `-- bp/ (standalone @minecraft/server 2.12.0 exploit protection)
|   |-- durability-viewer/
|   |   |-- bp/ (@minecraft/server 2.6.0 6-slot equipment durability tracker)
|   |   `-- rp/ (PBR compact bottom-right 2-row 6-slot durability chip HUD)
|   |-- entity-culling/
|   |   |-- bp/ (Helio-G99 occlusion-lease engine, wallCache & /ec:status)
|   |   `-- rp/ (PBR entity visibility culling & attachable LOD)
|   |-- fast-loading-screen/
|   |   `-- rp/ (standalone PBR synced loading screens)
|   |-- heartbar/
|   |   |-- bp/ (player nametags, LOS-culled billboards & delta popups)
|   |   `-- rp/ (PBR 5x7 Mojangles billboards & delta_popups particle)
|   |-- java-saturation/
|   |   |-- bp/ (Java-style saturation & regeneration state machine)
|   |   `-- rp/ (PBR JSON-UI saturation HUD)
|   |-- no-grief-creeper/
|   |   `-- bp/ (standalone event-driven creeper block-damage filter)
|   |-- reduced-visuals/
|   |   |-- bp/ (lossless item stack-packing, XP clumping & fog manager)
|   |   `-- rp/ (181 3-tier particles, 83 flipbooks, 14 fast leaves & fogs)
|   |-- server-optimizer/
|   |   `-- bp/ (standalone lag-machine circuit breakers & /opt:* commands)
|   |-- spawn-protection/
|   |   |-- bp/ (spawn protection rules, buffs, HUD & /sp:* commands)
|   |   `-- rp/ (PBR ishisp:border_marker wall particle)
|   |-- torch-offhand/
|   |   `-- bp/ (standalone mainhand/offhand dynamic light engine)
|   `-- world-border/
|       |-- bp/ (Java-style Chebyshev world border & /wb:* commands)
|       `-- rp/ (PBR ishiwb:border_wall diagonal barrier particle)
|-- tests/
|   |-- anti-exploit/
|   |-- durability-viewer/
|   |-- entity-culling/
|   |-- fast-loading-screen/
|   |-- heartbar/
|   |-- java-saturation/
|   |-- no-grief-creeper/
|   |-- reduced-visuals/
|   |-- server-optimizer/
|   |-- spawn-protection/
|   |-- tools/
|   |-- torch-offhand/
|   `-- world-border/
`-- tools/
    |-- verify.mjs
    |-- package.mjs
    |-- release-notes.mjs
    |-- checks/
    |   |-- manifests.mjs
    |   |-- scripts.mjs
    |   `-- xref.mjs
    `-- lib/
        |-- jsonc.mjs
        |-- particleScaler.mjs
        |-- textHygiene.mjs
        `-- zip.mjs
```

---

## Pack UUID & Version Registry (12 Packs / 19 Manifests)

| Pack | Role | Version | UUID |
| --- | --- | --- | --- |
| `packs/anti-exploit/bp` | BP Header | `1.0.0` (`[1, 0, 0]`) | `f0efc6d1-e1b9-4005-87d0-f593ead47e32` |
| `packs/anti-exploit/bp` | BP `script` Module | `1.0.0` (`[1, 0, 0]`) | `3f726782-9485-45b7-8fcd-8f9113294807` |
| `packs/durability-viewer/bp` | BP Header | `1.0.4` (`[1, 0, 4]`) | `79b58a5a-528b-4d7a-a43a-2fc8e29ef399` |
| `packs/durability-viewer/bp` | BP `script` Module | `1.0.4` (`[1, 0, 4]`) | `4bb416ed-9566-4e29-b0f2-a27ce592d385` |
| `packs/durability-viewer/rp` | RP Header | `1.0.4` (`[1, 0, 4]`) | `f2a1f36c-53ff-42ee-88e3-0a212df4888f` |
| `packs/durability-viewer/rp` | RP `resources` Module | `1.0.4` (`[1, 0, 4]`) | `1ffc582d-f30b-4d4c-b5b2-26d8f406b941` |
| `packs/entity-culling/bp` | BP Header | `1.0.1` (`[1, 0, 1]`) | `4b94719f-1863-458e-a70d-c5040cf36b21` |
| `packs/entity-culling/bp` | BP `script` Module | `1.0.1` (`[1, 0, 1]`) | `614c7dd8-6059-4b09-8bd2-7206d5af7dfc` |
| `packs/entity-culling/rp` | RP Header | `1.0.1` (`[1, 0, 1]`) | `9b6c2619-7b07-4bfc-bed7-244e016421b3` |
| `packs/entity-culling/rp` | RP `resources` Module | `1.0.1` (`[1, 0, 1]`) | `e120ca78-8666-48ad-99e5-66f43795d083` |
| `packs/fast-loading-screen/rp` | RP Header | `1.0.2` (`[1, 0, 2]`) | `4b9fe4ee-4cbd-4515-be3c-e28131d26028` |
| `packs/fast-loading-screen/rp` | RP `resources` Module | `1.0.2` (`[1, 0, 2]`) | `8fb4ec92-4b57-456f-a34e-6e4b57411267` |
| `packs/heartbar/bp` | BP Header | `0.6.6` (`[0, 6, 6]`) | `983ebe03-b935-4911-ad9d-ca1b8222ea68` |
| `packs/heartbar/bp` | BP `data` Module | `0.6.6` (`[0, 6, 6]`) | `693bba72-1c45-4270-9cb8-15308ddd48c1` |
| `packs/heartbar/bp` | BP `script` Module | `0.6.6` (`[0, 6, 6]`) | `24fd51b6-c411-4042-bbad-616d7b98562c` |
| `packs/heartbar/rp` | RP Header | `0.6.6` (`[0, 6, 6]`) | `7dbb50a4-abc2-4d44-8c4a-4d6e738895a6` |
| `packs/heartbar/rp` | RP `resources` Module | `0.6.6` (`[0, 6, 6]`) | `be48bf5f-187a-4cca-ba0f-5cf9269ebf33` |
| `packs/java-saturation/bp` | BP Header | `1.1.4` (`[1, 1, 4]`) | `6d4e8a12-9b7c-4f23-8e5a-c1d94b7f2a08` |
| `packs/java-saturation/bp` | BP `script` Module | `1.1.4` (`[1, 1, 4]`) | `a19c3f57-6e24-4d18-b7c2-93f8a5d1e642` |
| `packs/java-saturation/bp` | BP `data` Module | `1.1.4` (`[1, 1, 4]`) | `e58b2c94-7f36-41a9-9c2d-6b8e4f17a3c5` |
| `packs/java-saturation/rp` | RP Header | `1.1.4` (`[1, 1, 4]`) | `b7c2e9f4-3a58-4d6e-9c1b-84f2d5a7e603` |
| `packs/java-saturation/rp` | RP `resources` Module | `1.1.4` (`[1, 1, 4]`) | `d4a8c1e6-2f79-4b3a-8e5d-97c3b6f0a214` |
| `packs/no-grief-creeper/bp` | BP Header | `1.1.2` (`[1, 1, 2]`) | `3f9c2a7b-5e81-4d64-b2c8-7a3f1e09d5b4` |
| `packs/no-grief-creeper/bp` | BP `script` Module | `1.1.2` (`[1, 1, 2]`) | `8a4d7f1c-2b96-4e83-9d5a-6c1f8b2e47a0` |
| `packs/reduced-visuals/bp` | BP Header | `10.7.3` (`[10, 7, 3]`) | `20d19cbc-5ae2-4eab-8053-a08cd9a689d3` |
| `packs/reduced-visuals/bp` | BP `script` Module | `10.7.3` (`[10, 7, 3]`) | `2ab2d270-3196-4082-90de-6522e75bb2ed` |
| `packs/reduced-visuals/rp` | RP Header | `10.7.3` (`[10, 7, 3]`) | `d94c08d0-020c-4110-b5f3-73de83ca8047` |
| `packs/reduced-visuals/rp` | RP `resources` Module | `10.7.3` (`[10, 7, 3]`) | `4ebef8a4-c6c1-40d2-bd50-cfed65e8ab7b` |
| `packs/server-optimizer/bp` | BP Header | `1.0.0` (`[1, 0, 0]`) | `e5dfde57-f8ea-48b4-9261-e22fa0fc0a55` |
| `packs/server-optimizer/bp` | BP `script` Module | `1.0.0` (`[1, 0, 0]`) | `68489b17-b734-4dda-bd92-5fb2793c5720` |
| `packs/spawn-protection/bp` | BP Header | `1.1.4` (`[1, 1, 4]`) | `81ad2f86-e04e-4c50-8e14-399d48144ab9` |
| `packs/spawn-protection/bp` | BP `script` Module | `1.1.4` (`[1, 1, 4]`) | `78793453-598a-4835-80a4-5df089828a30` |
| `packs/spawn-protection/rp` | RP Header | `1.1.4` (`[1, 1, 4]`) | `8c2ac0b2-aaff-4967-be8f-90746662df37` |
| `packs/spawn-protection/rp` | RP `resources` Module | `1.1.4` (`[1, 1, 4]`) | `364e0edd-3b5e-443f-99ab-59edc73ca1c4` |
| `packs/torch-offhand/bp` | BP Header | `1.2.3` (`[1, 2, 3]`) | `3f8a2c7e-5b1d-4e9f-8a6c-2d4f7b9e1c5a` |
| `packs/torch-offhand/bp` | BP `script` Module *(RFC-4122 fix: `1a6d` -> `9a6d`)* | `1.2.3` (`[1, 2, 3]`) | `5d1f7b9c-3e2a-4c8f-9a6d-9b4e7c2f5a8d` |
| `packs/world-border/bp` | BP Header | `1.0.2` (`[1, 0, 2]`) | `b763cce8-20c6-4ae7-a0be-da2a3edd3c1c` |
| `packs/world-border/bp` | BP `script` Module | `1.0.2` (`[1, 0, 2]`) | `a0880f29-b152-48f7-9137-8974375c386b` |
| `packs/world-border/rp` | RP Header | `1.0.2` (`[1, 0, 2]`) | `bc81ce71-74d9-44a0-8d53-f9fd080c35ba` |
| `packs/world-border/rp` | RP `resources` Module | `1.0.2` (`[1, 0, 2]`) | `05b2482c-a200-4760-bed6-4d4e404b3030` |

---

## Verification & Test Summary (v1.3.0 Release Prep)

- **Stage 1 - JSON / JSONC Syntax:** PASS (415 files checked, 0 errors)
- **Stage 2 - Manifests & Localization:** PASS (19 manifests checked, 0 errors)
- **Stage 3 - Script ESM & Imports:** PASS (64 scripts checked, 0 errors)
- **Stage 4 - XRef, PNG & Molang:** PASS (53 PNGs, 371 asset files checked, 0 errors)
- **Stage 5 - Unit Test Suite:** PASS (282/282 tests passed, 0 failed, 0 skipped)
- **Stage 6 - Packaging & ZIP Readback:** PASS (13 versioned artifacts verified: `dist/anti-exploit-v1.0.0.mcpack`, `dist/better-chat-v1.0.2.mcpack`, `dist/durability-viewer-v1.0.2.mcpack`, `dist/entity-culling-v1.0.1.mcaddon`, `dist/fast-loading-screen-v1.0.2.mcpack`, `dist/heartbar-v0.6.6.mcaddon`, `dist/java-saturation-v1.1.4.mcaddon`, `dist/no-grief-creeper-v1.1.2.mcpack`, `dist/reduced-visuals-v10.7.3.mcaddon`, `dist/server-optimizer-v1.0.0.mcpack`, `dist/spawn-protection-v1.1.3.mcaddon`, `dist/torch-offhand-v1.2.3.mcpack`, `dist/world-border-v1.0.1.mcaddon`)
- **Release Generator (`npm run release:prepare -- --tag v1.3.0`):** PASS (`dist/SHA256SUMS.txt` and `dist/RELEASE_NOTES.md` generated with `## What's Changed` extracted from `CHANGELOG.md` `## [v1.3.0]`; 13/13 versioned archives verified via `sha256sum -c SHA256SUMS.txt`)
