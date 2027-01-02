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
- [x] **M15 (`v1.4.0` Gallium Unified Optimizer & Auto-Enable) - Consolidate `reduced-visuals`, `entity-culling`, and `server-optimizer` into `packs/gallium/` (`1.0.0`, Lightstep `1.1.0` Default + Balanced `tdt_still` leg freeze, single-scheduler engine, `/ga:*`), enforce `"metadata": { "product_type": "addon" }` on all 16 manifests and mutual `BP <-> RP` auto-enable on all 6 paired `.mcaddon` packs (`10 packs / 16 manifests`)** (`feat/gallium-unified-optimizer-and-auto-enable`)
- [x] **M16 (`v1.4.1` Durability HUD Latch Fix, Gallium `ishiga_*` Unification & Hot-Path Perf Hardening) - Fix `durability-viewer` (`1.0.6`) `visibility_changed` global `#preserved_text` latch, unify all 12 `tdt_*` RP identifiers in `gallium` (`1.0.1`) to `ishiga_*` with name-tag refresh / stationary `sure` raycast skip / off-screen pile skip / `xpClumper.resetIdle()`, consolidate `heartbar` (`0.6.8`) player poll intervals, harden `world-border` (`1.0.4`) `borderLoops.js`, and sync docs/metadata** (`fix/durability-hud-gallium-and-perf-hardening`)
- [x] **M17 (`v1.4.2` Durability Viewer Resync, Shield-Only Offhand & 2x3 Card Layout) - Upgrade `durability-viewer` (`1.0.7`) with Offhand shield-only filtering, `<= 14`-char ASCII `formatItemDisplayName`, vanilla 4-tier `current/max` color coding, 4-tick flush / 8-tick `stayDuration` + 10-tick bounded round-robin resync, and 2-column x 3-row `[78, 22]` card layout with `[56, 2]` vanilla-colored bars** (`fix/durability-viewer-resync-and-card-layout`)
- [x] **M18 (`v1.4.3` Durability Viewer Compact 2-and-4 Layout & Dynamic Vanilla Icons) - Upgrade `durability-viewer` (`1.0.8`) with bottom-right vertical `2 and 4` `hud_columns` (`hands_column` beside `armor_column` at `[-2, -2]`, `alpha: 0.72`), 55% smaller `[54, 13]` cards (no item names, 4 bucket-synced `current/max` label layers, `36x2` 8-tier bar), texture-pack-aware `resolveItemTexturePath` dynamic `#texture` binding on `slot_icon` via strict 7-bit ASCII 15-char fixed-prefix payload, and deletion of 8 obsolete static icon PNGs** (`feat/durability-viewer-compact-2x4-dynamic-icons`)
- [x] **M19 (`v1.4.4` Durability Viewer Letter-Coded 13-Step Vanilla Bar & Translucent Frame) - Fix missing durability text/bar in `durability-viewer` (`1.0.9`) by replacing pure-digit `$variables` with uppercase ASCII letter codes (`computeBarCode` `A..M`, `computeColorCode` `G/Y/O/R`, 16-char ASCII payload), switching to an authentic 13-step vanilla HSV bar (`[39, 2]` black backing + `[3..39, 1]` 1px top fill), aligning `[12, 12]` icon in `[58, 16]`/`[56, 14]` cards, lowering `$dv_opacity|default` to `0.42`, and softening `card_frame.png` to translucent charcoal with subtle neutral-gray border** (`fix/durability-viewer-letter-codes-vanilla-bar`)
- [x] **M20 (`v1.4.5` Durability Viewer Bar Ratio, Label Auto-Size & Centered Shield Icon) - Fix the 3 remaining live visual bugs in `durability-viewer` (`1.0.10`): add `keep_ratio: false` + `bilinear: false` on `bar_bg` and `slot_bar_tier`, remove the height-8 `size: [39, 8]` clip and `text_alignment: "left"` on `slot_durability_label` with `localize: false` and default color vars, and re-center `icon_shield.png` symmetrically inside `x = 2..13, y = 2..13`** (`fix/durability-viewer-bar-ratio-label-size-shield-align`)
- [x] **M21 (`v1.4.6` Durability Viewer Split Icon Latch & Single Inline Tail-Slice Label) - Fix missing durability text in `durability-viewer` (`1.0.11`) by splitting durability (`!dv[OMHCLB]:`) and icon (`!dv[U-Z]:`) payloads onto sibling `data_control` + `icon_control` latches, replacing the 4-layer mid-string label with one inline `durability_label` (`offset: [16, 3]`, `%.6s` tail-slice, vanilla `\u00a7` color codes), and updating bounded round-robin resync (`RESYNC_INTERVAL_TICKS = 8`)** (`fix/durability-viewer-split-icon-latch-tail-label`)
- [x] **M22 (`v1.4.7` Durability Viewer Bounded Lifecycle Burst & Anti-Exploit Helio-G99 JNI Fix) - Fix `durability-viewer` (`1.0.12`, `@minecraft/server` `2.12.0`) infinite 8-tick `!dv` title spam with a bounded `96`-tick lifecycle/container-close burst (`RESYNC_BURST_TICKS = 96`) + slow `160`-tick equipped safety heartbeat (`RESYNC_HEARTBEAT_INTERVAL_TICKS = 160`, `0` titles when empty); optimize `anti-exploit` (`1.0.1`) with bundle-only container fast path, `20`-tick session-cached `isChestHopperFed` + hopper/minecart invalidation, all 8 Bedrock `26.70` Copper Chest IDs, and bounded `256`-entry `EnchantCompatCache`** (`fix/durability-resync-and-anti-exploit-jni`)
- [x] **M23 (`v1.4.8` Multiplayer Helio G99 MSPT Hardening: Zero-Miss Spatial Clustering, Gallium Engine Fixes & Demand-Driven Sleep Loops) - Add triangle-inequality `clusterPlayersZeroMiss` across `gallium` (`1.0.2`: `itemManager.js` `R=48, D_merge=24`, `xpClumper.js` `R=32, D_merge=16`), `heartbar` (`0.6.9`: `billboardController.js` `R=32, D_merge=16`), and `spawn-protection` (`1.1.6`: `worldLoops.js` hostile sweep `R=64, D_merge=24`); eliminate `gallium` `< FEW` `gatherMobs()` thrash, fix `entityHurt` kill-chamber un-cull bug with `now` lease timestamp, and enforce 1-to-1 BP/RP `CULLABLE_ENTITY_NAMES` parity; put `heartbar`'s 1-tick `tickSync()` and `spawn-protection`/`world-border` (`1.0.5`) periodic intervals cleanly to sleep when idle/0-player with randomized property tests and multi-player disconnect soak tests** (`perf/cluster-scans-gallium-fixes-and-sleep-loops`)
- [x] **M24 (`v1.4.9` Gallium `1.1.0` Client RenderDragon & Vibrant Visuals PBR FPS Wave) - Distance-gate `villager_v2` `controller.render.villager_v3_level` badge pass (`<= 24.0`, preserving base/masked & PBR), gate `copper_golem` `idle_controller` and 13 non-`.still` `motions.json` `look_at_target*` controllers (`< 40.0`, preserving all 43 `> 42` / `< 40` `.still` transitions and combat/interaction controllers), distance-gate all 29 non-player humanoid armor attachables (`controller.render.armor.v2`, `<= 32.0`, strictly exempting `minecraft:player` and `minecraft:armor_stand` with zero `*.player.json` overrides and skipping glint custom RC to preserve trims/PBR), and enforce all RenderDragon/attachable/ASCII/XRef invariants in `tests/gallium/galliumAssets.test.mjs`** (`perf/gallium-renderdragon-fps-wave`)
- [x] **M25 (`v1.5.0` Gallium `1.2.0` Runtime Crowd Cap, Live Subsystem Toggles & Standalone Global Resources Pack) - Implement opt-in O(N) 16-bucket crowd cap (`/ga:crowd <0|70|40>`, `ishiga:crowd_cap`, default `0`, `+-2` hysteresis, exempting named/close/boss/ridden/leashed/player-hit mobs, instant un-cull on `0`), live subsystem toggles (`/ga:toggle <culling|items|xp|fog|...>`, `ishiga:sub_*`), and build-time derived standalone `gallium-visuals-v1.2.0.mcpack` Global Resources pure-RP build (`e6a4b8c2-91d3-4f7a-8b5e-2c1d9a4f6e80` / `5c8d2a1f-4e6b-4a9c-9d3e-7f1a2b5c8d90`, zero dependencies, excluded from BDS `world_resource_packs.json`, `release.yml` `< 12` guard)** (`feat/gallium-crowd-toggles-and-visuals-pack`)
- [x] **M26 (`v1.5.1` Gallium `1.2.1` Close-Range Invisible Mob & Fade Fix + Spawn Protection `1.2.0` Working Buffs, Strict Builder Allowlist & Live `/sp:*` Admin Commands) - Eliminate Gallium `scripts.scale = 0` + Simple/Fancy `!q.is_on_screen` feedback deadlock across all 93 RP entities, enforce `> 8.0` close-range visibility floor, `v.ishiga_reach >= 0.85`, `>= 64.0` min draw distance, single-arrow (`<= 1` `->`) attachable Molang guard across all 55 attachables, `CLOSE = 6.0`, and expanded partial/farm block raycast pass-through; fix Spawn Protection buffs for Survival Operators & allowed builders, enforce strict Operator/`ishisp:allowed_builders` edit exemption, and add persisted `ishisp:config_v1` live config + `/sp:status`, `/sp:toggle`, `/sp:set`, `/sp:center`, `/sp:allow` commands** (`fix/gallium-invisible-mobs-and-spawn-protection-commands`)
- [x] **M27 (`v1.6.0` Local Third-Party RP Culling Overlay Patcher) - Add `tools/patch-rp-culling.mjs` local RP overlay patcher for Gallium with humanoid armor `<= 32.0` distance gating, in-place flipbook/particle scaling, and opt-in fast opaque leaf PNGs** (PR #50, #51)
- [x] **M28 (`v1.6.0` Standalone Pure-BP Pack #11 `essentials` `1.0.0` -> `1.1.0`) - Add Pack #11 Essentials with touch-friendly `/es:gui`, flexible homes & offline import staging, consolidated `/es:tpr`, `/es:back`, Operator-only death coords & public death chests, live 1 Hz `/es:tps` HUD with stale-ID idle-poll pruning, and full audit hardening (tagged `v1.6.0` at `c9f0b2f`)** (PR #52, #53, #54, #55)
- [x] **M29 - `anti-exploit` (`1.1.0`) Forensic Incident Logging, Unread Tracking, `/ae:gui` & Native `ae:*` Enums - Upgrade `AlertQueue` (`ishiae:alerts` v2) with monotonic IDs, coordinates, dimension, and non-framing nearby suspect attribution (`<= 24` blocks, max `2`), add per-Operator `ishiae:last_seen_alert` cursor tracking, interactive icon-backed `/ae:gui`, and native `ae:*` Enum commands with `/ae:help`** (PR #56)
- [x] **M30 - `essentials` (`1.2.0`) World-Scoped Shared Homes, Paradox Migration, Waxed-Sign Death Chests, 9 Op Admin Commands & Icon-Backed `/es:gui` - Migrate homes to world-scoped per-owner `ishies:homes_<playerId>` with live offline-safe sharing and automatic first-join Paradox AntiCheat migration (`paradoxMigration.js`), remove `/es:back`, add waxed oak signs on death chests, add 9 native-autocomplete Op admin commands + Paradox-style `/es:help`, and upgrade `/es:gui` with vanilla icons & audio feedback** (PR #57)
- [x] **M31 - `spawn-protection` (`1.3.0`) Join Alert Fix, Single-Chunk `/sp:rtp` Probing, `26.70` Sanctuary Guards & `/sp:gui` - Add `SessionWelcomeTracker` outside-zone join alert fix, single-chunk `world.tickingAreaManager` `/sp:rtp` probing with `Y = 32767` sentinel rejection and orphan sweeps, `26.70` sanctuary entity/block/piston anti-grief, icon-backed role-aware `/sp:gui`, native `sp:*` Enums, `/sp:help`, and `Admin` permission alignment** (PR #58)
- [x] **M32 - `world-border` (`1.1.0`) Hardened Nether `8:1` Arrival Clamping, `26.70` Edge-Clip Guards & `/wb:gui` - Harden `playerDimensionChange` `8:1` portal arrival clamping + 4-tick follow-up verification, block outward Ender Pearl / Chorus Fruit / out-of-bounds mount bypasses with `EntityRidingComponent` & End Gateway/Void rescue, and add Operator `/wb:gui`, native `wb:*` Enums, `/wb:help`, and `Admin` alignment** (PR #59)
- [x] **M33 - `gallium` (`1.3.0`) `26.70` Server/RenderDragon Hardening, `/ga:gui` & Native `ga:*` Enums - Clamp `getBlockFromRay` to `[1, 128]` and `dimension.spawnXp` to `[1, 12000]`, add `24m` portal/spawn occlusion-lease invalidation, preserve equipped/nametagged armor stands in lag-machine guards, flatten all 14 fast leaf PNGs to 100% opaque RGBA, and add Operator `/ga:gui`, native `ga:*` Enums, `/ga:help`, and `Admin` alignment** (PR #60)
- [x] **M34 - `torch-offhand` (`1.3.0`) Restored Sneak+Hit/Break Offhand Auto-Equip & `26.70` Deep Freeze Hardening - Restore double-locked `entityHitBlock` + `playerBreakBlock` offhand auto-equip with fail-closed protected-metadata & hotbar-scroll guards, add Bedrock `26.70` `minecraft:ice_crystal` (40 items) and native `BlockVolume` `minecraft:icicle` melt guard, `playerInteractWithBlock` temp-light yield, `minecraft:invisibility` suppression, `powder_snow`/`isWaterlogged` guards, half-open `heightRange` clamping, and demand-driven 0-player sleep loops** (PR #61)
- [x] **M35 - Wave 4B/4C `26.70` Hardening & `[1, 26, 70]` Manifest Sync - Align `anti-exploit` (`1.1.1`) and `essentials` (`1.2.1`) to `CommandPermissionLevel.Admin` with NUL/BiDi, UTF-8 byte-cap, prototype-pollution, dismount, container-rollback & Haste/Conduit Nuker hardening; harden & bump `java-saturation` (`1.1.6`), `heartbar` (`0.6.10`), `durability-viewer` (`1.0.13`), `no-grief-creeper` (`1.1.3`), and `fast-loading-screen` (`1.0.3`) to `min_engine_version: [1, 26, 70]`** (PR #62, #63, #64)
- [x] **M36 - Wave 5 Unified Dark AMOLED `128x128` Pack Icons & Pure-Node Generator (`tools/generate-icons.mjs`) - Deterministic zero-dependency `node:zlib` + CRC-32 pixel-art icon generator regenerating all 17 `packs/*/*/pack_icon.png` files, build-time Violet-Cyan split-border `pack_icon.png` injection into `gallium-visuals-v1.3.0.mcpack` in `tools/package.mjs`, and deterministic PNG/generator/drift tests** (`feat/wave5-unified-pack-icons`, PR #65)
- [x] **M37 (`v1.7.0` Release Promotion) - Reconcile `CHANGELOG.md` `## [v1.6.0] - 2026-12-31` against `c9f0b2f` and promote `## [v1.7.0] - 2027-01-02`, finalize `PROGRESS.md` Milestones `M27`-`M37` & Verification Summary, update `README.md` release tag examples to `v1.7.0`, and verify `icons:check`, 6-stage `verify`, and `release:prepare -- --tag v1.7.0` (`12/12` `SHA256SUMS.txt` OK)** (`chore/v1-6-0-release-prep`, PR #66)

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
|   |   |-- bp/ (@minecraft/server 2.12.0 6-slot equipment durability tracker with dynamic vanilla icon paths)
|   |   `-- rp/ (PBR compact bottom-right vertical 2-and-4 6-slot durability card HUD)
|   |-- essentials/
|   |   `-- bp/ (standalone @minecraft/server 2.6.0 + @minecraft/server-ui 2.0.0 essentials: shared homes, Paradox migration, waxed-sign death chests, Op admin commands & icon-backed GUI)
|   |-- fast-loading-screen/
|   |   `-- rp/ (standalone PBR synced loading screens)
|   |-- gallium/
|   |   |-- bp/ (unified single-scheduler optimizer: occlusion+pile culling, items/XP, fogs, lag-machine breakers & /ga:*)
|   |   `-- rp/ (PBR 93 Default entities + 43 .still, 55 attachables, 181 particles, 83 flipbooks, 14 fast leaves & 3 fogs)
|   |-- heartbar/
|   |   |-- bp/ (player nametags, LOS-culled billboards & delta popups)
|   |   `-- rp/ (PBR 5x7 Mojangles billboards & delta_popups particle)
|   |-- java-saturation/
|   |   |-- bp/ (Java-style saturation & regeneration state machine)
|   |   `-- rp/ (PBR JSON-UI saturation HUD)
|   |-- no-grief-creeper/
|   |   `-- bp/ (standalone event-driven creeper block-damage filter)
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
|   |-- essentials/
|   |-- fast-loading-screen/
|   |-- gallium/
|   |-- heartbar/
|   |-- java-saturation/
|   |-- no-grief-creeper/
|   |-- spawn-protection/
|   |-- tools/
|   |-- torch-offhand/
|   `-- world-border/
`-- tools/
    |-- generate-icons.mjs
    |-- verify.mjs
    |-- package.mjs
    |-- patch-rp-culling.mjs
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

## Pack UUID & Version Registry (11 Packs / 17 Manifests)

| Pack | Role | Version | UUID |
| --- | --- | --- | --- |
| `packs/anti-exploit/bp` | BP Header | `1.1.1` (`[1, 1, 1]`) | `f0efc6d1-e1b9-4005-87d0-f593ead47e32` |
| `packs/anti-exploit/bp` | BP `script` Module | `1.1.1` (`[1, 1, 1]`) | `3f726782-9485-45b7-8fcd-8f9113294807` |
| `packs/durability-viewer/bp` | BP Header | `1.0.13` (`[1, 0, 13]`) | `79b58a5a-528b-4d7a-a43a-2fc8e29ef399` |
| `packs/durability-viewer/bp` | BP `script` Module | `1.0.13` (`[1, 0, 13]`) | `4bb416ed-9566-4e29-b0f2-a27ce592d385` |
| `packs/durability-viewer/rp` | RP Header | `1.0.13` (`[1, 0, 13]`) | `f2a1f36c-53ff-42ee-88e3-0a212df4888f` |
| `packs/durability-viewer/rp` | RP `resources` Module | `1.0.13` (`[1, 0, 13]`) | `1ffc582d-f30b-4d4c-b5b2-26d8f406b941` |
| `packs/essentials/bp` | BP Header | `1.2.1` (`[1, 2, 1]`) | `b0ecfb93-86dd-4d38-8085-6c5b0829a9d1` |
| `packs/essentials/bp` | BP `script` Module | `1.2.1` (`[1, 2, 1]`) | `ff6e616f-c1e3-46c5-841c-2d3e437bf87b` |
| `packs/fast-loading-screen/rp` | RP Header | `1.0.3` (`[1, 0, 3]`) | `4b9fe4ee-4cbd-4515-be3c-e28131d26028` |
| `packs/fast-loading-screen/rp` | RP `resources` Module | `1.0.3` (`[1, 0, 3]`) | `8fb4ec92-4b57-456f-a34e-6e4b57411267` |
| `packs/gallium/bp` | BP Header | `1.3.0` (`[1, 3, 0]`) | `42d2f0cd-f1eb-40d8-a441-e41aa4a54d38` |
| `packs/gallium/bp` | BP `script` Module | `1.3.0` (`[1, 3, 0]`) | `0ad10fbe-b716-44a1-a8bb-1562e03a70cb` |
| `packs/gallium/rp` | RP Header | `1.3.0` (`[1, 3, 0]`) | `7d697b45-ba43-40a9-b3db-0ee0b87b5b1f` |
| `packs/gallium/rp` | RP `resources` Module | `1.3.0` (`[1, 3, 0]`) | `dd99a5a3-6940-45dc-8882-a0fd0eb7e189` |
| `gallium-visuals` *(derived Global Resources RP)* | RP Header *(build-time derived)* | `1.3.0` (`[1, 3, 0]`) | `e6a4b8c2-91d3-4f7a-8b5e-2c1d9a4f6e80` |
| `gallium-visuals` *(derived Global Resources RP)* | RP `resources` Module *(build-time derived)* | `1.3.0` (`[1, 3, 0]`) | `5c8d2a1f-4e6b-4a9c-9d3e-7f1a2b5c8d90` |
| `packs/heartbar/bp` | BP Header | `0.6.10` (`[0, 6, 10]`) | `983ebe03-b935-4911-ad9d-ca1b8222ea68` |
| `packs/heartbar/bp` | BP `data` Module | `0.6.10` (`[0, 6, 10]`) | `693bba72-1c45-4270-9cb8-15308ddd48c1` |
| `packs/heartbar/bp` | BP `script` Module | `0.6.10` (`[0, 6, 10]`) | `24fd51b6-c411-4042-bbad-616d7b98562c` |
| `packs/heartbar/rp` | RP Header | `0.6.10` (`[0, 6, 10]`) | `7dbb50a4-abc2-4d44-8c4a-4d6e738895a6` |
| `packs/heartbar/rp` | RP `resources` Module | `0.6.10` (`[0, 6, 10]`) | `be48bf5f-187a-4cca-ba0f-5cf9269ebf33` |
| `packs/java-saturation/bp` | BP Header | `1.1.6` (`[1, 1, 6]`) | `6d4e8a12-9b7c-4f23-8e5a-c1d94b7f2a08` |
| `packs/java-saturation/bp` | BP `script` Module | `1.1.6` (`[1, 1, 6]`) | `a19c3f57-6e24-4d18-b7c2-93f8a5d1e642` |
| `packs/java-saturation/bp` | BP `data` Module | `1.1.6` (`[1, 1, 6]`) | `e58b2c94-7f36-41a9-9c2d-6b8e4f17a3c5` |
| `packs/java-saturation/rp` | RP Header | `1.1.6` (`[1, 1, 6]`) | `b7c2e9f4-3a58-4d6e-9c1b-84f2d5a7e603` |
| `packs/java-saturation/rp` | RP `resources` Module | `1.1.6` (`[1, 1, 6]`) | `d4a8c1e6-2f79-4b3a-8e5d-97c3b6f0a214` |
| `packs/no-grief-creeper/bp` | BP Header | `1.1.3` (`[1, 1, 3]`) | `3f9c2a7b-5e81-4d64-b2c8-7a3f1e09d5b4` |
| `packs/no-grief-creeper/bp` | BP `script` Module | `1.1.3` (`[1, 1, 3]`) | `8a4d7f1c-2b96-4e83-9d5a-6c1f8b2e47a0` |
| `packs/spawn-protection/bp` | BP Header | `1.3.0` (`[1, 3, 0]`) | `81ad2f86-e04e-4c50-8e14-399d48144ab9` |
| `packs/spawn-protection/bp` | BP `script` Module | `1.3.0` (`[1, 3, 0]`) | `78793453-598a-4835-80a4-5df089828a30` |
| `packs/spawn-protection/rp` | RP Header | `1.3.0` (`[1, 3, 0]`) | `8c2ac0b2-aaff-4967-be8f-90746662df37` |
| `packs/spawn-protection/rp` | RP `resources` Module | `1.3.0` (`[1, 3, 0]`) | `364e0edd-3b5e-443f-99ab-59edc73ca1c4` |
| `packs/torch-offhand/bp` | BP Header | `1.3.0` (`[1, 3, 0]`) | `3f8a2c7e-5b1d-4e9f-8a6c-2d4f7b9e1c5a` |
| `packs/torch-offhand/bp` | BP `script` Module *(RFC-4122 fix: `1a6d` -> `9a6d`)* | `1.3.0` (`[1, 3, 0]`) | `5d1f7b9c-3e2a-4c8f-9a6d-9b4e7c2f5a8d` |
| `packs/world-border/bp` | BP Header | `1.1.0` (`[1, 1, 0]`) | `b763cce8-20c6-4ae7-a0be-da2a3edd3c1c` |
| `packs/world-border/bp` | BP `script` Module | `1.1.0` (`[1, 1, 0]`) | `a0880f29-b152-48f7-9137-8974375c386b` |
| `packs/world-border/rp` | RP Header | `1.1.0` (`[1, 1, 0]`) | `bc81ce71-74d9-44a0-8d53-f9fd080c35ba` |
| `packs/world-border/rp` | RP `resources` Module | `1.1.0` (`[1, 1, 0]`) | `05b2482c-a200-4760-bed6-4d4e404b3030` |

---

## Verification & Test Summary (v1.7.0 Release Promotion)

- **Icons Check (`npm run icons:check`):** PASS (all 17 `pack_icon.png` files match deterministic generator, 0 drift)
- **Stage 1 - JSON / JSONC Syntax:** PASS (407 files checked, 0 errors)
- **Stage 2 - Manifests & Localization:** PASS (17 manifests checked, 0 errors)
- **Stage 3 - Script ESM & Imports:** PASS (79 scripts checked, 0 errors)
- **Stage 4 - XRef, PNG & Molang:** PASS (52 PNGs, 368 asset files checked, 0 errors)
- **Stage 5 - Unit Test Suite:** PASS (426/426 tests passed, 0 failed, 0 skipped)
- **Stage 6 - Packaging & ZIP Readback:** PASS (12 versioned artifacts verified: `dist/anti-exploit-v1.1.1.mcpack`, `dist/durability-viewer-v1.0.13.mcaddon`, `dist/essentials-v1.2.1.mcpack`, `dist/fast-loading-screen-v1.0.3.mcpack`, `dist/gallium-v1.3.0.mcaddon`, `dist/gallium-visuals-v1.3.0.mcpack`, `dist/heartbar-v0.6.10.mcaddon`, `dist/java-saturation-v1.1.6.mcaddon`, `dist/no-grief-creeper-v1.1.3.mcpack`, `dist/spawn-protection-v1.3.0.mcaddon`, `dist/torch-offhand-v1.3.0.mcpack`, `dist/world-border-v1.1.0.mcaddon`)
- **Release Generator (`npm run release:prepare -- --tag v1.7.0`):** PASS (`dist/SHA256SUMS.txt` and `dist/RELEASE_NOTES.md` generated with `## What's Changed` extracted from `CHANGELOG.md` `## [v1.7.0] - 2027-01-02`; 12/12 versioned archives verified via `sha256sum -c SHA256SUMS.txt`)
