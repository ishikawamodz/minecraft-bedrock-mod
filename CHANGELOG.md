# Changelog

All notable changes to the `ishikawamodz/minecraft-bedrock-mod` monorepo are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), targeting Minecraft: Bedrock Edition `26.70` / Bedrock Dedicated Server (BDS) `1.26.70.3` and Android clients.

## [Unreleased]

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
