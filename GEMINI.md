# GEMINI.md — Authoritative Architecture & Engineering Rules

This document is the single source of truth for the `ishikawamodz/minecraft-bedrock-mod` monorepo. Every milestone, code change, and review must adhere to the constraints below.

---

## 1. Target Environment & Runtime Baseline

- **Repository Owner / Git Author:** `ishikawamodz`
- **Target Game & Server:** Minecraft: Bedrock Edition `26.70` / Bedrock Dedicated Server (BDS) `1.26.70.3` + Android mobile clients.
- **Graphics Compatibility:** Vibrant Visuals compatible — every Resource Pack under `packs/` MUST declare top-level `"capabilities": ["pbr"]`, omit `"pack_scope"`, and define `header.min_engine_version` numerically `>= [1, 21, 120]` (`"1.21.120"` in `format_version: 3`).
- **Script API Baseline:** Stable releases only — `@minecraft/server` `"2.0.0"`, `"2.1.0"`, or `"2.6.0"` and `@minecraft/server-ui` `"2.0.0"`–`"2.2.0"`.
  - **NO beta APIs** (never `-beta` suffixes on any `module_name` dependency across any pack).
  - **NO legacy `"script_eval"` capability** in any `manifest.json`.
  - **NO experimental toggles** required on BDS or client worlds.
- **First-Party Manifest Standard:**
  - `format_version: 2` (verifier also validates `format_version: 3` SemVer manifests).
  - Array versions (`[major, minor, patch]`) for `header.version`, `modules[].version`, and UUID-based `dependencies[].version`.
  - `"min_engine_version"` `>= [1, 21, 120]` (e.g., `[1, 21, 120]` or `[1, 26, 40]`).
  - SemVer string `"version"` on `module_name`-based script dependencies (`@minecraft/server`, `@minecraft/server-ui`).
  - Paired `bp/` + `rp/` packs (`heartbar`, `java-saturation`, `reduced-visuals`, `spawn-protection`) link `BP -> RP` via UUID dependency; circular UUID dependencies (e.g., `RP -> BP` or any `A <-> B` cycle) are forbidden. Standalone BP-only packs (`no-grief-creeper`, `torch-offhand`) and standalone RP-only packs (`better-chat`, `durability-viewer`, `fast-loading-screen`) require no sibling dependency.

---

## 2. Script API `2.0.0+` Mandatory Gotchas

1. **`entity.isValid` is a boolean property — NEVER a method.**
   - Always check `if (!entity.isValid)` or `if (entity.isValid)`.
   - NEVER call `entity.isValid()` (removed in `2.0.0`; throws `TypeError`, automatically banned by `tools/checks/scripts.mjs`).
2. **Synchronous commands ONLY (`runCommand`).**
   - NEVER call `runCommandAsync()` (removed in `2.0.0`; automatically banned by `tools/checks/scripts.mjs`).
3. **World load lifecycle event is `world.afterEvents.worldLoad`.**
   - NEVER use the deprecated `world.afterEvents.worldInitialize` (automatically banned by `tools/checks/scripts.mjs`).
4. **Startup registration uses `system.beforeEvents.startup`.**
   - Use `system.beforeEvents.startup` for custom commands, component registration, and early initialization hooks.
5. **Effect IDs MUST be namespaced (`"minecraft:invisibility"`).**
   - Always query `entity.getEffect("minecraft:invisibility")` and compare `event.effect?.typeId === "minecraft:invisibility"`.

---

## 3. Monorepo Layout & Per-Pack Override Policy

All 9 first-party add-ons by `ishikawamodz` are equal citizens under `packs/`:

- `packs/better-chat/` (`rp/`) — Standalone Vibrant Visuals PBR smooth animated bottom-left HUD chat overlay resource pack (`1.0.0`).
- `packs/durability-viewer/` (`rp/`) — Standalone Vibrant Visuals PBR live hotbar durability HUD resource pack (`1.0.0`).
- `packs/fast-loading-screen/` (`rp/`) — Standalone Vibrant Visuals PBR instant synced loading screen resource pack (`1.0.1`).
- `packs/heartbar/` (`bp/` + `rp/`) — Multiplayer-safe, zero-ghost Floating Health Bar add-on (BP `0.6.4` + RP `0.6.1`).
- `packs/java-saturation/` (`bp/` + `rp/`) — Java-style Saturation HUD & mechanics pack (BP `1.1.3` + RP `1.1.1`).
- `packs/no-grief-creeper/` (`bp/`) — Standalone No Grief Creeper behavior pack (`1.1.1`).
- `packs/reduced-visuals/` (`bp/` + `rp/`) — Pure-vanilla plug-and-play Reduced Visuals FPS & entity optimization pack (BP `1.3.4` + RP `10.7.1`).
- `packs/spawn-protection/` (`bp/` + `rp/`) — Paired Vibrant Visuals PBR no-cheats Spawn Protection add-on (BP `1.1.2` + RP `1.0.1`).
- `packs/torch-offhand/` (`bp/`) — Standalone Pure Mainhand & Offhand Dynamic Light behavior pack (`1.2.2`).
- `tools/` — Zero-dependency pure Node.js (`>=20`, ESM) verification, strict UTF-8 / control-byte hygiene (`textHygiene.mjs`), balanced 3-tier vanilla particle & zero-blend flipbook scaler (`particleScaler.mjs`), versioned single-archive-per-pack packaging (`package.mjs` with `<slug>_bp-vX.Y.Z/` & `<slug>_rp-vX.Y.Z/` inner `.mcaddon` folders and standalone BP/RP `.mcpack` support), and changelog-injecting release generator toolchain (`verify.mjs`, `release-notes.mjs` / `npm run release:prepare`; no `npm` dependencies, no external CLIs such as `python3`, `zip`, or `unzip`).
- `tests/` — Built-in `node:test` suites organized per pack (`tests/better-chat/`, `tests/durability-viewer/`, `tests/fast-loading-screen/`, `tests/heartbar/`, `tests/java-saturation/`, `tests/no-grief-creeper/`, `tests/reduced-visuals/`, `tests/spawn-protection/`, `tests/torch-offhand/`, `tests/tools/`) discovered recursively via `node tools/verify.mjs --tests-only`.
- `CHANGELOG.md` — Permanent Keep a Changelog history automatically parsed by `tools/release-notes.mjs` into `dist/RELEASE_NOTES.md` (`## What's Changed`).
- `dist/` — Gitignored build output directory for the 9 versioned pack archives (`better-chat-v1.0.0.mcpack`, `durability-viewer-v1.0.0.mcpack`, `fast-loading-screen-v1.0.1.mcpack`, `heartbar-v0.6.4.mcaddon`, `java-saturation-v1.1.3.mcaddon`, `no-grief-creeper-v1.1.1.mcpack`, `reduced-visuals-v1.3.4.mcaddon`, `spawn-protection-v1.1.2.mcaddon`, `torch-offhand-v1.2.2.mcpack`), `SHA256SUMS.txt`, and `RELEASE_NOTES.md` (stale archives and release files are cleaned automatically before packaging).
- Root `package.json` ONLY — NEVER place a `package.json` inside `packs/`.

### Per-Pack Asset Override Policy (`tools/checks/xref.mjs`)
- **Always forbidden across ALL packs:** `entities/player.json`, `entity/player.entity.json`, `entity/player.json`, non-PUA `font/` overrides (only PUA pages `font/glyph_E0.png`–`font/glyph_F8.png` are permitted), vanilla `minecraft:*` entity identifier overrides, dead pre-RenderDragon `shaders/glsl/` files, legacy `materials/particles.material`, and `textures/entity/` outside `textures/entity/<packSlug>/` and `textures/entity/ishihb/`.
- **Policy-gated per pack (`getPackPolicy`):**
  - `heartbar`, `no-grief-creeper`, `spawn-protection`, `torch-offhand`, and default: `allowUiOverrides: false`, `allowVanillaParticles: false`, `allowVanillaBlockTextures: false`, `strictAnimations: true`.
  - `better-chat`, `durability-viewer`, `java-saturation`: `allowUiOverrides: true` (JSON-UI validated via `ui/_ui_defs.json` plus surgical vanilla `ui/hud_screen.json`), `allowVanillaParticles: false`, `allowVanillaBlockTextures: false`, `strictAnimations: true`.
  - `fast-loading-screen`: `allowUiOverrides: true` (direct vanilla `ui/progress_screen.json` validated directly without requiring `ui/_ui_defs.json`), `allowVanillaParticles: false`, `allowVanillaBlockTextures: false`, `strictAnimations: true`.
  - `reduced-visuals`: `allowUiOverrides: false`, `allowVanillaParticles: true`, `allowVanillaBlockTextures: true`, `strictAnimations: false`.
- **Virtual & Vanilla Particle Textures:** `atlas.terrain` and `atlas.items` are valid built-in Bedrock particle textures across all packs; packs with `allowVanillaParticles: true` (`reduced-visuals`) may also reference any valid built-in vanilla `textures/*` path without bundling local copies (while locally bundled particle textures still require `textures/textures_list.json` entries).
- **Strict Text Encoding Hygiene (`tools/lib/textHygiene.mjs`):** All pack `.js`/`.mjs`, `.json`/`.jsonc`/`.material`, and `.lang` files MUST decode cleanly under fatal UTF-8 (`TextDecoder("utf-8", { fatal: true })`) with zero NUL (`0x00`) or disallowed control bytes (`< 0x20` except `\t`, `\n`, `\r`, plus `0x7f` DEL).

---

## 4. Locked HeartBar Behavioral Specification

### 4.1 Display Format
- Custom RP heart icon + numeric HP: `❤ 20/20`, `❤ 17/17`, `❤ 85/100`.
- Shared pure formatting rules (`packs/heartbar/bp/scripts/core/healthFormat.js`):
  - `VANILLA_NAMETAG_MAX_DISTANCE = 64`.
  - `maxDisplay = Math.max(1, Math.ceil(max))` (invalid or `max <= 0` safely returns `{ current: 0, max: 0, isFull: true }` and empty label `""`).
  - `isFull = Number.isFinite(current) && current >= max - 1e-4`.
  - Alive & damaged mobs (`0 < current < max - 1e-4`) clamp `currentDisplay` to `[1, Math.max(1, maxDisplay - 1)]` using `Math.ceil(current)`, so a living mob at `0.2 HP` displays `1/20` (never `0/20`) and a damaged mob at `19.6 HP` displays `19/20` (never `20/20`).

### 4.2 Players — Standing (Full HP OR Damaged)
- Always show `Name\n❤ <hp>/<max>` via native `player.nameTag`.
- Passes through walls automatically and disappears automatically whenever vanilla hides the username (distance fade at 64 blocks, `invisibility` effect, `Spectator` game mode).
- Explicitly strip the health line (`player.nameTag = player.name`) when the player is in `Spectator` game mode or has the `invisibility` status effect.

### 4.3 Players — Crouching (Full HP OR Damaged)
- Strip the health line immediately (`player.nameTag = player.name`) whenever `player.isSneaking === true`, so the health bar hides completely alongside vanilla crouch nameplate hiding (both through walls and in direct line of sight).

### 4.4 Mobs — Always-Active 32-Block Wall-Occluded Billboards (Full HP AND Damaged)
- Every eligible living non-invisible, non-inanimate mob (Full HP AND Damaged) within `32` blocks (`MOB_BILLBOARD_MAX_DISTANCE = 32`) renders via `ishihb:health_billboard` (`entity_alphatest` hardware Z-tested — strictly occluded by walls, **NEVER through walls**) with zero `mob.nameTag` mutations and zero crosshair-hover/aim raycasts.
- BP entity defines ONLY `ishihb:hp` (`default: 0`, `range: [0, 9999]`, `client_sync: true`) and `ishihb:max_hp` (`default: 20`, `range: [1, 9999]`, `client_sync: true`). RP `pre_animation` derives `v.visible = v.hp > 0 && v.max > 0;` (default `hp = 0` keeps frame 0 invisible until synced) and `v.in_range = q.distance_from_camera <= 32.0;`.
- Full-bright visual clarity: `"ignore_lighting": true` on all 10 render controllers + `[0, 180, 255]` PBR emissive texture sets; authentic **5×7 Mojangles** pixel font (slashed `0`, serifed `1`, `2`–`9`, `/`, opaque strictly in `x=4..10, y=3..11`, >=3px margin); uniform `[6.4, 6.4, 0]` quads with tight `2.8` kerning (`4.4 + (i - 1) * 2.8`), `visible_bounds_width: 4.5`, `v.center_x = 3.4 + v.len * 1.4`, and negative `center.position: ["-v.center_x", 0, 0]` centering.
- Anchored dynamically via `resolveMobHeightOffset` with dedicated boss anchors (`minecraft:ender_dragon` `4.5`, `minecraft:ghast` `4.1`, `minecraft:wither` `max(3.1, raw + 0.35)`, `minecraft:warden` `max(2.8, raw + 0.15)`), uniform `BASE_CLEARANCE = 0.50`, `MIN_ANCHOR_HEIGHT = 0.85` (zero extra vertical lift on named mobs so billboards sit cleanly beneath vanilla `Name`), clamped to `maxY - 0.1`.
- Zero-ghost guarantee: built-in alternating 2.5s `minecraft:timer` (`ishihb:ttl_a`/`ishihb:ttl_b`) self-destruct TTL refreshed while alive + immediate cleanup on `entityDie` (guarded `deadEntity?.id` read), `entityRemove`, `effectAdd` (`minecraft:invisibility`), `entityLoad`, and server boot sweep; NEVER include `minecraft:breathable` or `minecraft:persistent`.

### 4.5 Mob Distance, Visibility Parity & BDS/Android Runtime Optimizations
- **`MOB_BILLBOARD_MAX_DISTANCE = 32`:** Enforced **BOTH** per-client (`q.distance_from_camera <= 32.0`) and server-side via spatial C++ range queries (`dimension.getEntities({ location, maxDistance: 32, excludeTypes: EXCLUDE_TYPES_ARG, excludeFamilies: EXCLUDE_FAMILIES_ARG })` using the 16 verified Bedrock `1.26.70.3` entity IDs exported in `RANGE_SCAN_EXCLUDE_TYPES` and `RANGE_SCAN_EXCLUDE_FAMILIES = ["inanimate"]` from `core/billboardLogic.js` — omitting block-only `minecraft:frame`/`minecraft:glow_frame` and excluding Villager News 1.1 `inanimate` companion entities — deduplicated per dimension, with safe fallback and `shouldEvictBillboard` transient-scan protection), capped at `MAX_ACTIVE_BILLBOARDS = 32` nearest mobs.
- Hide/despawn any billboard immediately whenever the mob has `minecraft:invisibility`, carries `minecraft:type_family` `"inanimate"`, dies, or is an excluded non-living entity.
- **Hot-Path Performance Optimizations:**
  1. Spatial C++ `maxDistance: 32` range scan every `10` ticks (`0.5s`) with 16-ID C++ entity exclusion (`EXCLUDE_TYPES_ARG`) + `inanimate` family exclusion (`EXCLUDE_FAMILIES_ARG`), **nearest-32 pre-sorting** (`sortBillboardCandidates`) breaking after selecting `32` living mobs, and **40-tick tracked reconciliation** (`RECONCILE_INTERVAL_TICKS`) skipping redundant `isEntityInvisible` / `readEntityHealth` reads on already-tracked mobs between event updates.
  2. Cached 20-tick mob metadata (`cachedHeightOffset`, `cachedMaxY`, `isClose`) + **zero-allocation stationary `tickSync()`** (computes `computeAnchorY`, `dx`, `dy`, `dz` inline against `entry.lastPos`, allocates `{ x, y, z }` only when moved `>= TELEPORT_EPSILON_SQ`, and skips `mob.dimension.id` when `!moved && !heartbeatDue`).
  3. Distance-throttled tracking (`shouldSyncBillboardOnTick`: 20 Hz within `16` blocks; 10 Hz on even ticks at `16–32` blocks).
  4. **Shared per-tick `playersByDim` location snapshot** (`runtime/playerSnapshot.js` keyed by `system.currentTick`, invalidated on `playerSpawn`/`playerDimensionChange`) shared by `billboardController.js` and `deltaPopupController.js` so AoE combat bursts call `world.getAllPlayers()` at most once per tick.
  5. **O(1) damage fast path** in `entityHealthChanged` (fast-exits on lethal `newValue <= 0`, updates `ishihb:hp`/`ishihb:max_hp` diff-only directly on already-tracked mobs with zero `world.getAllPlayers()` scan, and rejects untracked mobs `> 32` blocks before reading `isEntityInanimate`/health/invisibility) + fast-reject `entitySpawn` + immediate `tickRangeScan(true)` on `start()`, `playerSpawn`, and `playerDimensionChange`.
  6. Zero-allocation early-exit `hasAnyPlayerWithinPopupRange` for mob delta popups + fresh per-slot `MolangVariableMap` allocation.
  7. State-diffed `playerController.js` polling (2-tick `isSneaking`-only check, 10-tick invisibility-expiry check only for `wasInvisible` players, 40-tick idle reconcile) and zero `mob.nameTag` LevelDB writes.

### 4.6 Floating `-health` / `+health` Particle Popups (`ishihb:health_delta`)
- Zero-entity Bedrock particle (`packs/heartbar/rp/particles/ishihb/health_delta.particle.json`) driven by `MolangVariableMap` with strictly lowercase `variable.ishihb_*` variable names, `max_lifetime: 0.78`, `linear_drag_coefficient: 2.1`, and `128x384` RGBA 5×7 Mojangles atlas `delta_popups.png` (opaque strictly in `x=60..66, y=3..11`, `[0, 180, 255]` PBR emissive).
- Uses `particles_alpha` (hardware depth-tested — NEVER renders through walls), `rotate_xyz` camera facing (coplanar, zero multiplayer mirroring), exact integer UV `u ∈ [16, 48]`, and omits `minecraft:particle_appearance_lighting` for full-bright legibility.
- Hover/float non-sinking physics (`damage`: `vy = 1.45, ay = -0.8`; `heal`: `vy = 1.15, ay = 0.0`) spawning cleanly above mob/boss heads (`+0.25`) or player head/shoulder (`+0.10`), clamped to actual effective HP gained/lost within `[0, maxHealth]` (`1..9999`) so overheal (`18/20 + 3 -> +2`, `17.4/20 -> 20/20 -> +2`, `20/20 + 4 -> none`) and overkill (`8 HP - 11 -> -8`) never inflate, lethal blows on `< 0.5` HP living mobs preserve `-1`, and `< 0.5` jitter, respawn resets (`clampedOld <= 0`), and Health Boost expiry (`24 -> 20` at `maxHealth = 20`) emit nothing; capped at `MAX_POPUPS_PER_TICK = 12` within `POPUP_MAX_DISTANCE = 32` blocks.
- **Self-Hidden Player Popups:** Player health popups emit ONLY to *other* nearby players within 32 blocks via `viewer.spawnParticle(...)`, keeping 1st-person combat uncluttered (zero spawns when solo).
- **Strict Stealth Rule:** Popups MUST NEVER spawn for **crouching players**, **invisible players**, **spectator players**, **invisible mobs**, **`inanimate`-family entities**, or excluded non-living entities.

### 4.7 No Grief Creeper (`packs/no-grief-creeper/`, `1.1.1`)
- Standalone BP (`@minecraft/server` `"2.0.0"`, `min_engine_version: [1, 21, 120]`), 100% event-driven via `world.beforeEvents.explosion` with zero tick overhead.
- Pure `explosionFilter.js` (`NO_BLOCK_GRIEF_TYPES = Set(["minecraft:creeper"])`, `shouldPreventBlockDamage(typeId)`, and `shouldSuppressExplosionBlocks(source)`). Reads `source?.typeId` safely inside `try/catch` WITHOUT requiring `source.isValid` (Bedrock marks exploding creepers invalid before firing `beforeEvents.explosion` while `typeId` remains readable) and calls `event.setImpactedBlocks([])`, covering normal and charged creepers while preserving entity damage and knockback.

### 4.8 Java Saturation (`packs/java-saturation/`, BP `1.1.3` + RP `1.1.1`)
- Paired BP (`@minecraft/server` `"2.1.0"` for stable hunger/saturation components) + Vibrant Visuals PBR RP (`"capabilities": ["pbr"]`, zero circular `RP -> BP` dependency, `min_engine_version: [1, 21, 120]`).
- **JSON-UI Hygiene:** `ui/hud_screen.json` omits global `anim_actionbar_text_alpha_out`/`anim_title_background_alpha_in`/`anim_actionbar_text_background_alpha_out` alpha-0 overrides and hides ONLY `!js.`-prefixed strings on `hud_actionbar_text`; `ui/javacombat/saturation.json` gates `!js.0` out via `$clear_key` with required outer parentheses (`((('%.4s' * $atext) = $key) and (not ($atext = $clear_key)))`) on all 3 panels (`saturation_panel_non_centered`, `saturation_panel_clasic`, `saturation_panel`) with exact offsets and all 20 half-drumstick controls (`$i = 0..19`).
- **2-Tick Pure State Machine (`saturationLogic.js`):** Runs on `POLL_INTERVAL_TICKS = 2` (10 Hz) initialized inside `world.afterEvents.worldLoad` with diff-guarded `naturalRegeneration = false` (100-tick watchdog), empty-server early exit before reading `world.getDifficulty()`, 40-tick cached `peaceful` difficulty, per-player cached `isRegenMode` updated via `world.afterEvents.playerGameModeChange` (+ 40-tick reconcile), and isolated per-player `try/catch` error handling. Runs `stepRegeneration(...)` BEFORE computing the displayed HUD step (`result.nextSat`) so saturation burns reflect on the exact same tick; diff-only HUD updates (`shouldSendSaturationHud`: immediate on change, zero `!js.0` packet when joining at `0` while still clearing on `> 0 -> 0`, `40`-tick keep-alive when `> 0`; single `UI_CLEAR` on leaving Survival/Adventure when previously `> 0`), Adventure + Survival support, `FULL_HP_EPSILON = 1e-4` stale-timer reset, non-wiping Peaceful (`PEACEFUL_MIN_SAT = 5`, `20`-tick heal), fast lane (`10`-tick heal, `1.5` sat or `0.75` food at `>= 19.9`), slow lane (`80`-tick heal, `1.5` food at `18..19.8`), and bounds-clamped diff-only component writes.

### 4.9 Pure Dynamic Light (`packs/torch-offhand/`, `1.2.2`)
- Standalone BP (`@minecraft/server` `"2.0.0"`, `min_engine_version: [1, 21, 120]`, zero `script_eval`, fixed RFC-4122 script module UUID `9a6d`).
- **Zero Crouch-Swap Interference:** Scans BOTH `Mainhand` and `Offhand` with zero sneak-hit/break auto-equip handlers and zero `replaceitem` commands, ready for Bedrock Off-hand Parity.
- **39 Verified Bedrock `26.70` Light Items (`torchLightLogic.js`):** Includes `minecraft:pearlescent_froglight`, `minecraft:lit_pumpkin`, and all 8 Copper Lantern variants (zero dead IDs).
- **Native Zero-Flicker Multiplayer Lighting & Persistent Ghost-Light Cleanup:** Pure reference-counted `LightRegistry` (zero-allocation stationary fast path in `setHolderLight`) + bounded recency-ordered `PendingCleanupQueue` (O(1) empty guards in `delete`/`has`) (`core/torchLightLogic.js`), reusing fetched `targetBlock` on placement, caching dimension `heightRange` and per-player spectator mode (`playerGameModeChange` + 40-tick reconcile), and avoiding redundant per-poll `getItemLightLevel` lookups and object-rest spread clones in `tickPlayer`. Classifies `@minecraft/server` `2.0.0` `getBlock`/`setType` outcomes strictly (`undefined` / `LocationInUnloadedChunkError` retained in `pendingCleanups`; `LocationOutOfWorldBoundariesError` / invalid dimension / out-of-bounds evicted immediately; loaded light blocks removed only on successful `setType("minecraft:air")`; non-light blocks dropped immediately). Enforces active-light re-acquisition safety, same-cell rollback cleanup, active-first `256`-coord `ishito:active_lights` persistence (keeping most recent `pendingCleanups`), `worldLoad` startup seeding + immediate sweep retaining unloaded coords, `playerSpawn`/`playerDimensionChange`/40-tick retries (strictly no-op when empty), and immediate dirty flushes on `playerLeave`, `playerDimensionChange`, and `entityDie` alongside the 20-tick persistence interval and 40-tick stationary self-heal.

### 4.10 Reduced Visuals (`packs/reduced-visuals/`, BP `1.3.4` + RP `10.7.1`)
- **100% Pure-Vanilla Plug-and-Play:** Zero subpacks, zero `/scriptevent` commands, zero Control Panel clock, zero `@minecraft/server-ui`, zero mob deletion, zero early item/arrow deletion, and zero `randomTickSpeed` throttling.
- Paired BP (`@minecraft/server` `"2.0.0"`, sibling RP dependency `[10, 7, 1]`, `min_engine_version: [1, 21, 120]`, initialized inside `world.afterEvents.worldLoad`) + Vibrant Visuals PBR RP (`"capabilities": ["pbr"]`, zero `pack_scope`, zero `subpacks`, zero circular `RP -> BP` dependency, `min_engine_version: [1, 21, 120]`). All BP scripts are strictly 7-bit ASCII UTF-8 LF.
- **Dupe-Proof Lossless Item Stack-Packing (`itemManager.js` + `planStackPacking` / `splitAmountIntoStacks` / `isNearAnyLivePlayer`):** Zero-allocation proximity loop & template-literal bucket keys; packs partial drops into full `maxAmount` stacks ONLY when entity count strictly decreases (`targetStacks < amounts.length`, preventing `[40, 40] -> [64, 16]` churn), re-reads fresh stacks & live post-yield player proximity right before mutation, calls `clearVelocity()` on spawned stacks so they remain seated in hoppers/chutes, rolls back strictly `removedTotal - spawnedAmount` if `spawnItem` throws mid-loop, and NEVER deletes any item.
- **Zero-Loss Native XP Orb Clumping (`xpClumper.js` + `planXpCellClumps` / `isNearAnyLivePlayer`):** Zero-allocation proximity loop & template-literal bucket keys; teleports clustered `minecraft:xp_orb` entities outside an `8`-block live post-yield `playerSafeRadius` onto a shared centroid-nearest anchor orb (`0.5` deadzone, `4`-block max distance re-checked live after yields, cross-dimension portal guard verifying both anchor and mover `dimension.id` with `teleport(anchorLoc)` omitting `{ dimension }`, `24` max teleports/pass, `40`-tick cooldown) so Bedrock's C++ engine merges them with 0% XP loss; NEVER calls `.remove()`.
- **Adaptive Scheduling, Clean Shutdown & Legacy Migration (`controller.js`):** Both modules use adaptive calm/busy `system.runTimeout` scheduling, empty-server zero-job skip in `runNow()` (skips `system.runJob` allocation completely when 0 players are online), and monotonic `generation`/`running` guards with `system.clearJob(jobId)` on `stop()` (zero zombie reschedules). On `worldLoad`, `restoreLegacySettings` performs a one-time restore of any saved `rvperf:base_rts` from 1.2.x installs and clears `rvperf:base_rts` and `rvperf:preset`.
- **Zero-Blend Flipbooks & Balanced 3-Tier Pure-FPS RP (`10.7.1`):** Zero dead `shaders/`, `materials/`, `entity/`, `attachables/`, `animations/`, `models/`, `fogs/`, `water/`, `subpacks/`, `biomes_client.json`, `sounds.json`, `contents.json`, `blocks.json`, `terrain_texture.json`, `grass_side_snowed.png`, `textures/entity/`, or low-detail particle/weather PNG overrides; bundles 14 opaque fast leaf PNGs, exact 14-entry sorted `textures/textures_list.json`, Mojang's complete **83-entry** official `1.26.70.3` `textures/flipbook_textures.json` throttled `2.5x` (`scaleFlipbookTextures`: 42 heavy entries across 28 water/lava/portal/kelp/seagrass/fire/magma/bubble_column tiles clamped `[3, 40]` with `"blend_frames": false`; remaining tiles clamped `[2, 40]` preserving vanilla `blend_frames`), and **181** balanced 3-tier vanilla `1.26.70.3` particle overrides (out of 194 vanilla definitions; 13 preserved single-cue telegraphs omitted untouched) via `tools/lib/particleScaler.mjs` (`PRESERVED_SINGLE_CUE_IDS` = `1.0` [16 IDs], `TIER_1_IDS` = `0.25` [51 IDs] with probabilistic fractional rounding + `math.min(6, ...)` hard cap on `block_destruct`/`block_slide`, default Tier 2 = `0.25` [114 IDs, including campfire smoke], `TIER_3_IDS` = `0.50` [13 IDs], floorless steady `spawn_rate` scaling (`temp.rv_r > 0 ? temp.rv_r * <factor> : 0`), `MANUAL_POOL_CAPS` bounding oversized manual pools [6 falling leaves `<= 60`; bubble columns, `mob_portal`, `spore_blossom_ambient` `<= 40`], `0.75x` lingering `max_lifetime` trim before manual gating on campfire smoke and all 6 falling leaf emitters, `0.0001` non-zero early-expire floor, `variable.particle_lifetime <= 0.0002 ? 0 : (...)` zero-1-frame-flash size guard across both string and versioned `{ expression, version }` sizes, zero added `expiration_expression`, 100% preserved vanilla visuals on surviving particles, and 57 non-event bounce/slide collisions stripped).

### 4.11 Fast Loading Screen (`packs/fast-loading-screen/rp/`, `1.0.1`)
- Standalone Vibrant Visuals PBR Resource Pack (`"capabilities": ["pbr"]`, zero `pack_scope`, `min_engine_version: [1, 21, 120]`, Header UUID `4b9fe4ee-4cbd-4515-be3c-e28131d26028`) packaged as `fast-loading-screen-v1.0.1.mcpack`.
- **Surgical JSON-UI Hygiene:** Ships ONLY `ui/progress_screen.json` (`namespace: "progress"`) setting `"load_screen_immediately": true` on strictly the 4 terrain/dimension loading screens (`overworld_loading_progress_screen`, `nether_loading_progress_screen`, `theend_loading_progress_screen`, `world_loading_progress_screen`) so the real vanilla loading bar and background remain visible and synced with actual loading while removing screen-load transition delay (never blanking `$screen_content`/`$screen_bg_content` with `common.empty_panel` and never setting `force_render_below`, `is_showing_menu`, `should_steal_mouse`, `absorbs_input`, or dead `$always_accepts_input`). Leaves `world_saving_progress_screen` untouched so LevelDB world saves remain visible, and omits buggy legacy overrides (`ui_common.json`, `popup_dialog.json`, `hud_screen.json`, `credits_screen.json`, `_ui_defs.json`).

### 4.12 Spawn Protection (`packs/spawn-protection/`, BP `1.1.2` + RP `1.0.1`)
- Paired BP (`@minecraft/server` `"2.6.0"`, sibling RP dependency `8c2ac0b2-aaff-4967-be8f-90746662df37` `[1, 0, 1]`, `min_engine_version: [1, 21, 120]`, zero `-beta`, zero `script_eval`, `cheatsRequired: false` on all 3 commands) + Vibrant Visuals PBR RP (`"capabilities": ["pbr"]`, zero `pack_scope`, zero circular `RP -> BP` dependency, `min_engine_version: [1, 21, 120]`), packaged as `spawn-protection-v1.1.2.mcaddon`. All pack `.js`, `.json`, and `.lang` files are strict 7-bit ASCII UTF-8 LF (using `\u00a7`, never literal `§`).
- **Adventure Mode Enforcement & Default-Deny Block Interaction Defense-in-Depth:** Case-insensitive `GameMode` normalization + deferred `system.run` fallback in `reconcilePlayerAdventureMode` (exempting Operators, Creative, and Spectator), paired with default-deny `world.beforeEvents.playerInteractWithBlock` evaluating both `event.block.location` and `offsetLocationByBlockFace(block.location, event.blockFace)` (blocking cross-border `501 -> 500` placement and sneak-clicking utility blocks, while allowing explicit `SAFE_NON_PLACING_ITEMS`, non-sneak `SAFE_UTILITY_BLOCKS`, and empty-hand taps on non-griefable blocks, and preserving outer-buffer fluid/fire/piston protection).
- **Buffs, Hotbar HUD, Onboarding & Empty-Zone Early-Exits:** Demand-driven global `400`-tick (`20s`) spawn-buff loop (`buffIntervalId` started on demand and cleared when `insideSpawnPlayerIds` is empty) with instant `600`-tick (`30s`) on-enter buffs (`shouldGrantEntryBuffs`: `20s` border-bounce throttle + milk-missing bypass) and `<= 420`-tick remaining refresh threshold (`shouldRefreshSpawnBuff`, preserving stronger amplifiers and fading naturally on exit without stripping); hostile mob walk-in sweeps early-exit immediately when `activeZonePlayerIds.size === 0` (covering exempt Operators inside spawn), and teleport landings sync membership/buffs/border visibility immediately via `stateStore.syncPlayerZone`. Zero crossing chat spam; 3-phase `\u00a7`-colored hotbar (`setActionBar`) state machine (`Spawn Protected` / `Nether Spawn Protected` for `50` ticks -> `Border: <dist>m` on change or `20`-tick keepalive -> one-shot `Wilderness | Building Enabled` on exit), plus a staggered 2-part join onboarding guide strictly on `initialSpawn` (`+80` ticks / `4.0s`, then `+120` ticks / `6.0s`, cleared on `playerLeave`).
- **Commands (`/sp:unstuck`, `/sp:spawn`, `/sp:rtp`):** `/sp:unstuck` (`15s` independent cooldown) performs local safe-spot rescue around current `(x, z)` (Overworld/End spiral `0..16`, Nether spiral `0..8` + bounded `<= 400`-read 3-slot sliding-cache vertical scan `[32, 120]` prioritizing `±16` Y and never calling `getTopmostBlock`, falling back to Overworld spawn only if no local spot exists or read budget exhausts); `/sp:spawn` (`30s` cooldown) returns to Overworld spawn (guarding underwater ocean-floor fallbacks to safe water surface Y with fall grace); `/sp:rtp` performs chunk-safe two-stage random wilderness teleportation.
- **High-Visibility Dual-Layer Border Wall:** Full-bright zero-Molang `ishisp:border_marker` RP particle (`particles_alpha`, `0.85 x 0.85` quad, `0.7s` lifetime, `16x16` RGBA hollow diamond + `[0, 200, 255]` emissive PBR texture set) pulsed every `10` ticks (`±14` blocks @ `3.0` spacing, `3` vertical rows `[0.5, 2.8, 5.1]`, corner-deduplicated, `<= 36`/player) within `28` blocks (`viewDistance: 28`, symmetric on both inside and outside approach `472..528`), plus a `14`-tick vanilla fallback (`minecraft:rising_border_dust_particle`, `±12` blocks @ `4.0` spacing, `2` rows `[1.0, 3.5]`, `<= 16`/player, `dualFallbackEnabled: true`), with O(1) empty-border early-exit when no online player is within `viewDistance`.

---

## 5. Engineering & Verification Gate Rules

- **Sync Off `origin/main`:** Always run `git fetch origin main:refs/remotes/origin/main`, reset/create local `main` via `git checkout -B main origin/main`, and branch off `main` so GitHub Squash-and-Merge never causes branch conflicts.
- **Verified Git Identity (No `web-flow`):** Always confirm `git config user.name` is `ishikawamodz` AND `git config user.email` is NOT `noreply@github.com` (copy verified email dynamically from `git log --format="%ae" origin/main` before committing).
- **Branching & Commits:** Branch per milestone off `main` (e.g., `chore/m0-repo-foundation`), commit locally as `ishikawamodz`.
- **Zero Technical Debt:** Zero placeholders, zero `TODO` stubs in executed code, zero skipped tests, zero third-party `npm` dependencies, zero external CLI dependencies (`python3`, `zip`, `unzip`) inside `tools/`.
- **Zero Vanilla Overrides in `packs/heartbar/`:** Never override vanilla entity definitions (`entities/player.json`, `entity/player.entity.json`), vanilla `ui/` files, or vanilla `textures/entity/` assets inside `packs/heartbar/`.
- **Mandatory Gate:** `npm run verify` MUST pass 100% across all 6 stages before finalizing any milestone or emitting `<!-- GOAL_COMPLETE -->`.
