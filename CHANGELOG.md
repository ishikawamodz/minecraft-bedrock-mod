# Changelog

All notable changes to the `ishikawamodz/minecraft-bedrock-mod` monorepo are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), targeting Minecraft: Bedrock Edition `26.70` / Bedrock Dedicated Server (BDS) `1.26.70.3` and Android clients.

## [Unreleased]

### Added
- **`world-border` (BP `1.0.0` / RP `1.0.0`) — Paired Vibrant Visuals PBR Java-Style World Border Add-On (`world-border-v1.0.0.mcaddon`):**
  - Added clean-room paired Behavior + Resource Pack (`packs/world-border/bp/` Header UUID `b763cce8-20c6-4ae7-a0be-da2a3edd3c1c`, `@minecraft/server` `"2.6.0"`, `BP -> RP` dependency; `packs/world-border/rp/` Header UUID `bc81ce71-74d9-44a0-8d53-f9fd080c35ba`, `"capabilities": ["pbr"]`, `min_engine_version: [1, 21, 120]`, zero `-beta`, zero experimental toggles, zero physical blocks, zero `/tickingarea`).
  - Enforces a Java-faithful adjustable square Chebyshev world border persisted live in world dynamic property `ishiwb:config_v1` (defaults: Overworld enabled `diameter: 24000` / `±12,000`, Nether enabled `diameter: 3000` / `±1,500` exact 8:1 portal ratio, The End disabled `diameter: 4000`, center `(0, 0)`), clamping Survival Operators identically to Survival Members while allowing Creative and Spectator bypass only.
  - Hard enforcement across 5-tick movement, Elytra, Ender Pearls, ridden mounts/boats (`minecraft:riding`), `playerSpawn`, `playerDimensionChange` portal arrivals, `playerBreakBlock`, cross-border `playerInteractWithBlock` (`blockFace` offset), `explosion` block filtering (composing cleanly with `no-grief-creeper` and `spawn-protection`), safe Overworld/End ocean-guarded surface + bounded `<= 400`-read Nether `[32, 120]` rescue landings, and `entityHurt` fall/suffocation grace (never canceling `void` or `selfDestruct`).
  - Ships full-bright glowing cyan-blue diagonal-striped barrier wall particle (`ishiwb:border_wall`, `16x16` RGBA + `[0, 200, 255]` PBR emissive texture set, `particles_alpha`, zero custom Molang variables) + low-cost vanilla fallback (`minecraft:rising_border_dust_particle`) with O(1) `nearBorderPlayerIds` early-exit, plus `/wb:status` (Any, `cheatsRequired: false`) and Op/console `/wb:set`, `/wb:center`, `/wb:toggle`.
- **`better-chat` (`1.0.0`) — Standalone Vibrant Visuals PBR Better Chat HUD RP (`better-chat-v1.0.0.mcpack`):**
  - Added modernized standalone Resource Pack (`packs/better-chat/rp/`, Header UUID `5d72a16e-f5e0-4182-9c2b-28abe2d4cfbd`, `"capabilities": ["pbr"]`, `min_engine_version: [1, 21, 120]`, fresh RFC-4122 UUIDs, zero `pack_scope`) adapted from `(BB) BetterChat v1.0.0`.
  - Ships surgical `ui/hud_screen.json` (`< 1 KB`, targeted `modifications` on `root_panel` and `root_panel/chat_stack` plus `root_panel/chat_stack/chat_panel` hide), namespaced `ui/better_chat/chat_hud.json` via `ui/_ui_defs.json` with pack-scoped `$bc_*|default` variables (omitting `ui/_global_variables.json`), and migrated 9-slice `textures/better_chat/white` (`textures/textures_list.json`), stacking conflict-free with `durability-viewer` and `java-saturation` in any load order.
- **`durability-viewer` (`1.0.0`) — Standalone Vibrant Visuals PBR Durability Viewer HUD RP (`durability-viewer-v1.0.0.mcpack`):**
  - Added modernized standalone Resource Pack (`packs/durability-viewer/rp/`, Header UUID `f2a1f36c-53ff-42ee-88e3-0a212df4888f`, `"capabilities": ["pbr"]`, `min_engine_version: [1, 21, 120]`, fresh RFC-4122 UUIDs, zero `pack_scope`) adapted from `(BB) DurabilityViewer v1.0.0`.
  - Ships surgical `ui/hud_screen.json` (`< 1 KB`, single `insert_front` modification on `root_panel`), 7-bit ASCII namespaced `ui/durability_viewer/durability_hud.json` via `ui/_ui_defs.json` with pack-scoped `$dv_*|default` variables (omitting `ui/_global_variables.json`), and migrated 9-slice `textures/durability_viewer/rounded` (`textures/textures_list.json`), stacking conflict-free with `better-chat` and `java-saturation` in any load order.
- **`spawn-protection` (BP `1.1.2` / RP `1.0.1`) — Paired Vibrant Visuals PBR Spawn Protection Add-On (`spawn-protection-v1.1.2.mcaddon`):**
  - Added paired Vibrant Visuals PBR Resource Pack (`packs/spawn-protection/rp/`, Header UUID `8c2ac0b2-aaff-4967-be8f-90746662df37`, `"capabilities": ["pbr"]`, `BP -> RP` dependency) with high-visibility full-bright zero-Molang `ishisp:border_marker` particle (`particles_alpha`, `0.85 x 0.85` quad, `0.7s` lifetime, `16x16` glowing cyan/emerald hollow diamond texture + `[0, 200, 255]` emissive PBR texture set) triggered at `28` blocks on a corner-deduplicated `10`-tick wall grid (`<= 36` particles/player, `±14` blocks @ `3.0` spacing, `3` vertical rows `[0.5, 2.8, 5.1]`) plus a low-cost `14`-tick vanilla fallback (`minecraft:rising_border_dust_particle`, `±12` @ `4.0` spacing, `2` rows `[1.0, 3.5]`, `<= 16` particles/player) with O(1) empty-border early-exit when no player is near any enabled border (tracking both inside and outside approach `472..528`).
  - Added staggered 2-part join onboarding chat guide strictly on `initialSpawn` (`+80` ticks / `4.0s`, then `+120` ticks / `6.0s`) with per-player timer cleanup on `playerLeave`.
  - Replaced enter/exit chat messages with a 3-phase `\u00a7`-colored hotbar (`setActionBar`) state machine (`Spawn Protected` / `Nether Spawn Protected` for `50` ticks -> `Border: <dist>m` on change or `20`-tick keepalive -> one-shot `Wilderness | Building Enabled` on exit), and standardized professional `\u00a7` palette across all Spawn Protection messages.
  - Upgraded rolling spawn buffs to a demand-driven global `400`-tick (`20s`) loop (auto-stopped when `insideSpawnPlayerIds` is empty) with instant `600`-tick (`30s`) on-enter buffs, `20s` border-bounce throttling, milk-missing bypass, and `<= 420`-tick remaining refresh threshold (never stripped on exit), added Operator-safe empty-zone early-exits (`activeZonePlayerIds`) to hostile walk-in sweeps, synced landing membership/buffs on `/sp:spawn`, and split `/sp:unstuck` (`15s` cooldown, local Overworld/End surface spiral `0..16` + bounded `<= 400`-read 3-slot sliding-cache Nether-roof-safe vertical scan `[32, 120]` prioritizing `±16` Y across spiral `0..8`, Overworld spawn fallback only if trapped) from `/sp:spawn` (`30s` cooldown, with underwater ocean-floor fallback guard).
  - Fixed Survival Member block placement inside and across spawn borders via case-insensitive `GameMode` normalization + deferred `system.run` fallback in `reconcilePlayerAdventureMode` and default-deny `playerInteractWithBlock` checking both `event.block.location` and `offsetLocationByBlockFace(block.location, event.blockFace)` with explicit safe non-placing item, non-sneak utility block, and empty-hand non-griefable terrain tap allowlists.
- **`fast-loading-screen` (`1.0.1`) — Standalone Vibrant Visuals PBR Instant Synced Loading Screen RP:**
  - Added clean, bug-fixed standalone Resource Pack (`packs/fast-loading-screen/rp/`, Header UUID `4b9fe4ee-4cbd-4515-be3c-e28131d26028`) packaged as `fast-loading-screen-v1.0.1.mcpack`.
  - Ships ONLY surgical `ui/progress_screen.json` setting `load_screen_immediately: true` on strictly the 4 terrain/dimension loading screens (`overworld_loading_progress_screen`, `nether_loading_progress_screen`, `theend_loading_progress_screen`, `world_loading_progress_screen`) so the real vanilla loading bar and background remain visible and synced (no blank/empty overlay or early input unlock), while leaving `world_saving_progress_screen` untouched and omitting all buggy legacy UI overrides (`ui_common.json`, `popup_dialog.json`, `hud_screen.json`, `credits_screen.json`).
  - Extended `tools/checks/xref.mjs`, `tools/package.mjs`, `tools/release-notes.mjs`, and `.github/workflows/release.yml` for standalone RP-only packs with direct vanilla `ui/*.json` overrides (without requiring `ui/_ui_defs.json`).

### Changed
- **`heartbar` (BP `0.6.5` / RP `0.6.1`) — Server-Side LOS Occlusion Culling & Hot-Path Optimizations (`heartbar-v0.6.5.mcaddon`):**
  - Tightened `MAX_ACTIVE_BILLBOARDS` from `32` to `20` (37.5% fewer worst-case billboard entities & client draw calls while preserving the 20 nearest visible mobs).
  - Added stationary-mob `tickSync()` backoff (`STATIONARY_IDLE_TICKS = 20`, `STATIONARY_SYNC_INTERVAL_TICKS = 4`) stepping idle mobs down from `20 Hz` to `5 Hz` and waking immediately on movement or damage (`entityHealthChanged`).
  - Cached player `headLocation` (with `loc.y + 1.62` fallback) inside `runtime/playerSnapshot.js` so server-side LOS raycasts make zero redundant `getHeadLocation()` bridge calls.
- **`heartbar` (BP `0.6.4` / RP `0.6.1`) — Hot-Path Runtime Optimizations:**
  - Inlined `anchorY`, `dx`, `dy`, `dz` against `entry.lastPos` in `billboardController.js` (`tickSync()`) so stationary mobs allocate zero `{ x, y, z }` objects per tick.
  - Added 40-tick tracked reconciliation (`RECONCILE_INTERVAL_TICKS`) in `tickRangeScan()` so already-tracked mobs skip redundant `isEntityInvisible` / `readEntityHealth` reads between event updates.
  - Added shared per-tick `playersByDim` location snapshot cache (`runtime/playerSnapshot.js`) across `billboardController.js` and `deltaPopupController.js` so AoE combat calls `world.getAllPlayers()` at most once per tick.
- **`reduced-visuals` (BP `1.3.4` / RP `10.7.1`) — Balanced Tier 1 Tuning (75% Cut), Particle Pool Caps & BP Loop Optimizations:**
  - Tuned `TIER_1_IDS` (`51` heavy spam/overdraw emitters) in `tools/lib/particleScaler.mjs` from `0.15` (85% cut) to `0.25` (75% cut / 25% kept) and regenerated all 51 affected particle JSONs while keeping `PRESERVED_SINGLE_CUE_IDS` (`1.0`), Tier 2 (`0.25`), `TIER_3_IDS` (`0.50`), probabilistic fractional rounding (`temp.rv_s`), `math.min(6, ...)` block burst cap, floorless steady `spawn_rate`, `MANUAL_POOL_CAPS`, and `0.75x` lingering lifetime trim intact.
  - Capped oversized manual particle pools via `MANUAL_POOL_CAPS` (all 6 falling leaf emitters `<= 60`; `bubble_column_up`/`down`, `mob_portal`, `spore_blossom_ambient` `<= 40`) and added zero-1-frame-flash size guards for versioned `{ expression, version }` poplar leaf billboard sizes.
  - Replaced `anchors.some(...)` and `[...].join("|")` bucket keys in `itemManager.js` and `xpClumper.js` with zero-allocation `for` loops and template literals.
- **`java-saturation` (BP `1.1.3` / RP `1.1.1`):**
  - Early-exits on `0` online players before calling `world.getDifficulty()`, caches `peaceful` difficulty on a 40-tick refresh, and caches per-player `isRegenMode` via `world.afterEvents.playerGameModeChange` (+ 40-tick reconcile).
- **`torch-offhand` (`1.2.2`):**
  - Reuses the already-fetched `targetBlock` on light placement (halving block lookups per step), caches dimension `heightRange` and per-player spectator mode (`playerGameModeChange` + 40-tick reconcile), eliminates redundant per-poll `getItemLightLevel` lookups and object-rest spread clones in `tickPlayer`, and adds zero-allocation stationary/empty fast paths in `LightRegistry.setHolderLight` and `PendingCleanupQueue.delete`/`has`.

### Fixed
- **`heartbar` (BP `0.6.5`) — Villager News 1.1 Ghost Villager Fix & Unloaded-Chunk X-Ray Occlusion Culling:**
  - Excluded verified Villager News 1.1 non-inanimate invulnerable ghost villager (`oreville_vn:ulaaut`) and invulnerable interactive prop (`oreville_vn:xvahmf`) in `core/entityFilter.js` across `tickRangeScan()`, `entitySpawn`, `entityHealthChanged`, and `deltaPopupController.js` while keeping vanilla `minecraft:villager` / `minecraft:villager_v2` and living Villager News NPCs eligible.
  - Added server-side line-of-sight occlusion culling (`dimension.getBlockFromRay`, melee `<= 4`-block bypass, transparent block pass-through via `isTransparentLosBlock`, fail-closed unloaded-chunk handling, and 2-scan `LOS_GRACE_SCANS = 2` hysteresis grace on already-tracked billboards) across `tickRangeScan()`, `entitySpawn`, and untracked `entityHealthChanged` to eliminate unloaded-chunk X-ray and behind-wall billboards.
- **`spawn-protection` (BP `1.1.2`):** Eliminated single-tick watchdog risk in Nether `/sp:unstuck` (3-slot sliding cache, `netherSearchRadius: 8`, `±16` Y priority, hard `<= 400` `getBlock` cap), stopped false-positive deny spam on empty-hand non-griefable terrain taps inside spawn, ensured hostile walk-in sweeps still run when only an exempt Operator is inside spawn, synced `insideSpawnPlayerIds`/`buffIntervalId`/entry buffs immediately on `/sp:spawn` landing, and guarded `findLoadedSpawnLanding` against ocean-floor fallback when world spawn is underwater.
- **`fast-loading-screen` (`1.0.1`):** Removed `$screen_content`/`$screen_bg_content` `common.empty_panel` blanking, `force_render_below: true`, `is_showing_menu: false`, `should_steal_mouse: true`, and `absorbs_input: false` from all 4 terrain/dimension loading screens so the real vanilla progress bar stays visible and synced with actual loading instead of showing a half-loaded world behind a blank overlay.
- **`heartbar` (BP `0.6.4`) — Villager News 1.1 Duplicate Bar Fix:**
  - Exported frozen `RANGE_SCAN_EXCLUDE_FAMILIES = ["inanimate"]`, added `isInanimate` guards to `shouldMobHaveBillboard` and `shouldEmitDeltaPopup`, added safe `isEntityInanimate(entity)` (`minecraft:type_family`), passed `excludeFamilies` into C++ `dimension.getEntities(...)`, and guarded `entitySpawn`, untracked `entityHealthChanged`, `tickRangeScan()`, and `deltaPopupController.js`.
- **`reduced-visuals` (`10.7.1`) & `tools/lib/particleScaler.mjs` — Dynamic Particle Floor Fixes:**
  - Replaced `math.max(1, math.round(temp.rv_n * factor))` on all 19 dynamic `emitter_rate_instant` particles (`block_destruct`, `block_slide`, portals, etc.) with probabilistic fractional rounding (`temp.rv_s`) while keeping the `math.min(6, ...)` block burst cap so `n = 1` mining bursts cut cleanly by 75% instead of 0%.
  - Removed the `1.0` floor on slow `emitter_rate_steady` `spawn_rate` emitters (5 dynamic steady emitters + `portal_reverse_particle` `0.75`).

## [v1.2.0]

### Changed
- **`torch-offhand` (`1.2.0`) — Pure Mainhand & Offhand Dynamic Lighting:**
  - Removed the sneak + hit/break block offhand auto-equip handler, per-tick equip deduplication state, metadata/enchantment equip guard, and synchronous `replaceitem` swap helper so crouch-mining and Bedrock Off-hand Parity never collide.
  - Preserved 100% of the multiplayer-safe `LightRegistry` dynamic light engine across all 39 verified Bedrock `26.70` light items (scanning both `Mainhand` and `Offhand`, 2-tick polling, native `block.setType`, place-before-clear ordering, and 40-tick stationary self-heal).
- **`heartbar` (BP `0.6.3` / RP `0.6.1`) — Expanded 16-ID C++ Spatial Scan Exclusions:**
  - Exported frozen 16-ID `RANGE_SCAN_EXCLUDE_TYPES` from pure `core/billboardLogic.js` (excluding players, billboards, items, XP orbs, arrows, thrown tridents, armor stands, all 5 minecart types, boats, chest boats, paintings, and leash knots while keeping villagers eligible and strictly omitting block-only `minecraft:frame` / `minecraft:glow_frame`) and passed a single module-level non-frozen copy into `dimension.getEntities`.
- **`reduced-visuals` (BP `1.3.2` / RP `10.6.0`) — Zero-Blend Heavy Flipbooks & Balanced 3-Tier Particles:**
  - Regenerated all **83** official vanilla `1.26.70.3` flipbook animations cleanly (`2.5x` throttled): **42** heavy entries across **28** verified water, lava, portal, kelp, seagrass, fire, soul fire, campfire fire, magma, and bubble column tiles clamped to `[3, 40]` ticks with `"blend_frames": false` to disable per-tick two-frame RenderDragon blit uploads, and all remaining tiles clamped to `[2, 40]` with vanilla `blend_frames` preserved.
  - Replaced flat `0.3` particle scaling with a deterministic **3-tier** system (`tools/lib/particleScaler.mjs`) across **194** vanilla `1.26.70.3` definitions (**181** overrides written, **13** preserved cues omitted untouched, **57** bounce/slide collisions stripped): Preserved single-cue telegraphs (`1.0` / 100%), Tier 1 heavy spam (`0.15` / 85% cut, with `minecraft:block_destruct` & `minecraft:block_slide` hard-capped to max 6 crumbs), Tier 2 standard gameplay (`0.25` / 75% cut, including campfire smoke), and Tier 3 multi-particle feedback cues (`0.50` / 50% cut), plus `0.75x` lingering `max_lifetime` trim applied before manual-emitter gating on campfire smoke (`3.75` / `6.75`) and all 6 falling leaf emitters (`11.25`).

### Fixed
- **`torch-offhand` (`1.2.0`) — Persistent Unloaded-Chunk Ghost-Light Fix:**
  - Added pure `PendingCleanupQueue` (`core/torchLightLogic.js`) with strict `@minecraft/server` `2.0.0` error classification (`LocationInUnloadedChunkError` / `undefined` retained for retry; `LocationOutOfWorldBoundariesError` / invalid dimension / out-of-bounds evicted immediately; loaded light blocks removed only when `setType("minecraft:air")` succeeds; non-light blocks dropped immediately).
  - Enforced active-light re-acquisition safety (removing re-acquired coords from `pendingCleanups` and skipping active `LightRegistry` coords during retries), same-cell upgrade rollback cleanup, `256`-coord active-first persistence priority in `ishito:active_lights` retaining the most recent `pendingCleanups`, `worldLoad` startup seeding + immediate sweep without discarding unloaded coords, `playerSpawn`/`playerDimensionChange`/40-tick retries, and immediate dirty flushes on `playerLeave`, `playerDimensionChange`, and `entityDie`.
- Completed convergent all-5-pack and toolchain audit (`clean_streak = 2`).

## [v1.1.0]

### Added
- **Versioned archive filenames (`-vX.Y.Z`)**: Every release archive now embeds its SemVer version (`heartbar-v0.6.2.mcaddon`, `java-saturation-v1.1.2.mcaddon`, `no-grief-creeper-v1.1.1.mcpack`, `reduced-visuals-v1.3.1.mcaddon`, `torch-offhand-v1.1.1.mcpack`), while standalone `.mcpack` files keep `manifest.json` strictly at ZIP root.
- **Versioned inner `.mcaddon` folders**: Paired `.mcaddon` archives store `<pack>_bp-vX.Y.Z/` and `<pack>_rp-vX.Y.Z/` folders so installed versions are immediately visible when extracted on BDS.
- **Permanent `CHANGELOG.md` & automated release notes injection**: `tools/release-notes.mjs` automatically extracts the matching release section into `dist/RELEASE_NOTES.md` (`## What's Changed`).

### Changed
- **`reduced-visuals` (BP `1.3.1` + RP `10.5.0`) — 100% Pure-Vanilla Plug-and-Play:**
  - Removed all subpacks, `/scriptevent` commands, Control Panel clock, `@minecraft/server-ui` dependency, mob capping/deletion, early item/arrow deletion, and `randomTickSpeed` throttling.
  - Rebuilt RP (`10.5.0`) with **190** official vanilla `1.26.70.3` particle overrides scaled to **30% count (70% fewer particles)** while preserving 100% authentic vanilla visuals on surviving particles, **83** official `1.26.70.3` flipbook animations slowed `2.5x`, and **14** opaque fast leaf textures.
  - Rebuilt BP (`1.3.1`) around **dupe-proof lossless item stack-packing** (`clearVelocity()`, strict entity-count reduction, partial-spawn rollback) and **zero-loss native XP orb clumping** (centroid-nearest anchor teleports, zero `.remove()`), plus automatic one-time legacy `1.2.x` `randomTickSpeed` restore on `worldLoad`.

### Fixed
- **`reduced-visuals/bp` (`1.3.1`)**: Re-checks live player positions after generator yields before packing items or clumping XP orbs, guards against cross-dimension portal teleports in `xpClumper.js`, and skips `system.runJob` allocation completely when no players are online.
- Completed convergent all-5-pack and toolchain bug & optimization audit.

## [v1.0.1]

### Changed
- **`reduced-visuals/rp` (`10.4.0`)**: Rebuilt vanilla particle overrides directly from official `1.26.70.3` Bedrock definitions (65% fewer particles with full vanilla visuals preserved).
- **Single unified archive per pack**: Switched packaging from separate BP/RP `.mcpack` files to 1 unified `.mcaddon` for paired packs and 1 `.mcpack` for standalone packs.

### Fixed
- **`no-grief-creeper` (`1.1.1`)**: Safely reads `source?.typeId` inside `world.beforeEvents.explosion` without requiring `source.isValid`, preventing block grief from both normal and charged creepers on Bedrock `26.70`.
- **`reduced-visuals/bp` (`1.2.3`)**: Enforced pure 7-bit ASCII UTF-8 LF hygiene across `controller.js` and added strict fatal UTF-8 & control-byte checks (`tools/lib/textHygiene.mjs`) across all pack text assets.
- Completed 5-pack bug and performance audit across runtime controllers, assets, and verifier rules.

## [v1.0.0]

### Added
- Initial 5-pack Bedrock `26.70` / BDS `1.26.70.3` monorepo release (`heartbar`, `java-saturation`, `no-grief-creeper`, `reduced-visuals`, `torch-offhand`) with Vibrant Visuals PBR support and stable `@minecraft/server` `2.0.0`/`2.1.0` Script APIs.
- Zero-dependency pure-Node (`>=20`, ESM) 6-stage verification gate and ZIP packager (`tools/verify.mjs`, `tools/package.mjs`).
- Automated GitHub Releases workflow (`.github/workflows/release.yml`) with deterministic `SHA256SUMS.txt` checksums and BDS `world_behavior_packs.json` / `world_resource_packs.json` snippets (`tools/release-notes.mjs`).
