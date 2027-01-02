# Changelog

All notable changes to the `ishikawamodz/minecraft-bedrock-mod` monorepo are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), targeting Minecraft: Bedrock Edition `26.70` / Bedrock Dedicated Server (BDS) `1.26.70.3` and Android clients.

## [Unreleased]

### Added
- **`torch-offhand` (`1.3.0`, `torch-offhand-v1.3.0.mcpack`):**
  - **Restored & Hardened Sneak + Hit/Break Block Offhand Auto-Equip:** Restored the double-locked `entityHitBlock` + `playerBreakBlock` offhand auto-equip handler (`scheduleOffhandEquip`, same-tick `lastEquipAttemptTick` deduplication, synchronous `replaceitem entity @s slot.weapon.offhand 0 keep <id> <amount>`, hotbar-scroll `expectedTypeId` verification, and mainhand-clear-on-success) onto `v1.2.3`'s `LightRegistry` + `PendingCleanupQueue` base, with fail-closed pure exported validators (`isValidEquippableItemId`, `hasProtectedMetadata` guarding `nameTag`, `lore`, `dynamicProperties`, `enchantments`, `keepOnDeath`, `lockMode`, `canPlaceOn`, `canDestroy`, `isValidOffhandSwapAmount`, and `buildOffhandReplaceItemCommand`) plus Spectator and occupied-offhand guards.
  - **Bedrock `26.70` Deep Freeze Fixes, Yield/Stealth/Icicle Guards & `1.26.70` Bump:** Added Bedrock `26.70` Deep Freeze `minecraft:ice_crystal` (light level `4`, bringing `LIGHT_LEVELS` to `40` verified items), localized `minecraft:icicle` melt guard (`ICICLE_PROBE_OFFSETS`, `resolveIcicleSafeLightLevel` capping dynamic light to `4` near hanging icicles with per-cell caching and 0 probes for `<= 4` items), `beforeEvents.playerInteractWithBlock` temp-light yield (`LIGHT_YIELD_TICKS = 4`, deferred `releaseCell` never deleting newly placed blocks), `minecraft:invisibility` dynamic-light suppression (`effectAdd` + poll check), explicit `minecraft:powder_snow` / `isWaterlogged` / `isLiquid` guards (`isReplaceableForLightBlock` plus water-preserving `minecraft:water` restoration on waterlogged light-block cleanup), cross-cell rollback hardening, dimension-aware half-open `Dimension.heightRange` (`[min, max)`) clamping (`resolveInclusiveBlockYBounds` / `getDimensionFallbackYBounds` / `isCoordWithinHeightRange`), demand-driven 0-player sleep loops (`ensureLoopsRunning` / `stopLoopsIfEmpty`), injectable `createTorchOffhandController`, and `min_engine_version: [1, 26, 70]` + `@minecraft/server` `"2.12.0"`.
- **`gallium` (`1.3.0`, `gallium-v1.3.0.mcaddon` + derived `gallium-visuals-v1.3.0.mcpack`):**
  - **`26.70` Server & RenderDragon Safety Hardening:** Clamped `getBlockFromRay` `maxDistance` strictly to `[1, 128]` (`MAX_RAY_MAX_DISTANCE = 128`) with unloaded-chunk fail-open guards in `castTransparentRay`, added `[1, 12000]` `dimension.spawnXp` clamping/splitting helpers (`clampXpSpawnAmount`, `splitXpSpawnAmounts`, `safeSpawnXp`), added `24m` portal/spawn occlusion-lease invalidation (`invalidatePlayer` + `invalidateNear` on `playerDimensionChange` and `playerSpawn`), hardened lag-machine circuit breakers (`isProtectedEntity` + `hasEquippedItems` + `selectExcessArmorStands` 1x1 naked-stand trimmer) to strictly preserve equipped, nametagged, and tagged armor stands, flattened all 14 fast leaf PNGs to 100% opaque RGBA (`alpha === 255`, zero `tRNS`), and audited `scripts.initialize` across all 93 RP entities plus single-arrow Molang across all 55 attachables.
  - **Icon-Backed Operator-Only `/ga:gui`, Native `ga:*` Enums, Role-Aware `/ga:help` & `1.26.70` Lockstep Bump:** Added `@minecraft/server-ui` `2.0.0` Operator-only `/ga:gui` (live TPS/MSPT + culled-entity summary, live Subsystem toggles, one-tap `0/70/40` + custom Crowd Cap, Lag-Machine Guards with intervention counts, `/ga:hotspots` inspector with one-tap Op teleport, and built-in help with `UserBusy` retry, `activeGuiPlayers` lock, and click-time TOCTOU checks), migrated commands to native `ga:toggle_target` & `ga:help_topic` enums, added role-aware `/ga:help [topic]`, made `/ga:toggle <target> [enabled]` flip when omitted, moved Op commands to `CommandPermissionLevel.Admin`, and bumped BP+RP lockstep to `1.3.0` (`min_engine_version: [1, 26, 70]`, `@minecraft/server` `2.12.0`).
- **`world-border` (`1.1.0`, `world-border-v1.1.0.mcaddon`):**
  - **Hardened Nether `8:1` Arrival Clamping (`playerDimensionChange`):** Added `evaluateDimensionChangeArrival` and `projectPortalArrivalLocation` to clamp arrivals using `event.toDimension` / `event.toLocation` (with `8:1` Overworld <-> Nether projection fallback), grant fall grace, and schedule a `4`-tick follow-up verification pass so Bedrock portal settlement cannot leave players outside the border.
  - **`26.70` Edge-Clip & Mounted Rider (`EntityRidingComponent`) Hardening:** Blocked outward Ender Pearl throws near enabled borders (`isFacingOutwardNearBorder`) and outside Chorus Fruit use in `beforeEvents.itemUse`, added reactive `afterEvents.projectileHitBlock`/`projectileHitEntity` & `itemCompleteUse` immediate clamping, blocked mounting entities outside the border in `beforeEvents.playerInteractWithEntity`, hardened `minecraft:riding` clamping (`mountClampInset: 1.5`, `clearVelocity()`, post-teleport check, and `minecraft:rideable` eject fallback + dismount fall grace), and added End Gateway / End Void `lastSafeLocations` + center rescue fallback so clamped End players never drop into the void.
  - **Icon-Backed Operator `/wb:gui`, Native `wb:*` Enums, Role-Aware `/wb:help` & `1.26.70` Bump:** Added `@minecraft/server-ui` `2.0.0` Operator-only `/wb:gui` (preset buttons, 8:1 Nether sync, and `ModalFormData` `textField` radius/center editor — never huge sliders — with `UserBusy` retry and click-time TOCTOU checks), migrated commands to native `wb:dimension` & `wb:help_topic` enums, added role-aware `/wb:help [topic]`, made `/wb:toggle <dimension> [enabled]` flip when omitted, ensured `CommandPermissionLevel.Admin` on admin commands, and bumped BP+RP lockstep to `1.1.0` (`min_engine_version: [1, 26, 70]`, `@minecraft/server` `2.12.0`).
- **`spawn-protection` (`1.3.0`, `spawn-protection-v1.3.0.mcaddon`):**
  - **Outside-Zone Join Alert Fix (`SessionWelcomeTracker`):** Added `SessionWelcomeTracker` and gated `scheduleJoinGuide` strictly on `event.initialSpawn === true && zone.inside` (with inside-zone re-checks inside the `+80t`/`+120t` callbacks and `playerLeave` cleanup) so players logging back in outside spawn never receive false spawn welcome alerts.
  - **Single-Chunk `world.tickingAreaManager` `/sp:rtp` Probing & `Y = 32767` Hardening:** Replaced `/sp:rtp` sky-hold player teleports with single-chunk (16x16 `computeSingleChunkBounds`) `world.tickingAreaManager.createTickingArea` probing while the player stays safely inside spawn, teleporting once directly onto verified safe ground with unconditional ticking-area cleanup in `finally` plus `worldLoad` orphan sweeps (`cleanupOrphanedRtpTickingAreas`); hardened `resolveSafeFallbackSpawnY` to strictly reject Bedrock's `Y = 32767` default-spawn sentinel.
  - **`26.70` Sanctuary Anti-Grief Hardening:** Protected spawn entities (`copper_golem`, `leash_knot`, `zombie_nautilus`, `camel_husk`, `ender_crystal`, `golem` family, villagers, pets, armor stands, paintings) against ALL non-exempt damage causes (dispenser projectiles, fire, lava, lightning, anvils, dripstone, stray mobs, potions, explosions) and negative status effects (`effectAdd`), added `copper_golem_statue` / `_copper_golem_statue`, `dried_ghast`, `creaking_heart`, `heavy_core`, `calibrated_sculk_sensor`, `sculk_shrieker`, `*_spear` `itemUse`, `brush` entity mutation, outer-buffer `wind_charge`/`splash_potion`/`lingering_potion`, cross-border `afterEvents.pistonActivate` flying-machine neutralization, and `afterEvents.playerPlaceBlock` safety net.
  - **Icon-Backed Role-Aware `/sp:gui`, Native `sp:*` Enums, `/sp:help` & `CommandPermissionLevel.Admin`:** Added `@minecraft/server-ui` `2.0.0` `/sp:gui` (player actions + Operator Zone Settings, Subsystem Toggles, Allowed Builders, Server Status, and Help with `UserBusy` chat-close retry and TOCTOU checks), migrated commands to native `sp:toggle_target`, `sp:dimension`, and `sp:help_topic` enums, added role-aware `/sp:help [topic]`, made `/sp:toggle <target> [enabled]` flip when omitted, moved Op commands to `CommandPermissionLevel.Admin` (`cheatsRequired: false`), and bumped BP+RP lockstep to `1.3.0` (`min_engine_version: [1, 26, 70]`, `@minecraft/server` `2.12.0`).
- **`anti-exploit` (`1.1.0`, `anti-exploit-v1.1.0.mcpack`):**
  - **Rich Forensic Incident Logging & Non-Framing Nearby Attribution:** Upgraded `AlertQueue` (`ishiae:alerts` v2 JSON with backward-compatible v1.0.1 array hydration) and `store.reportIncident(...)` to capture monotonic alert IDs (`#1`, `#2`, ...), `item`, integer `(x, y, z)`, normalized short dimension (`Overworld`/`Nether`/`The End`), and non-framing distance-sorted `nearby` suspects (`formatNearbySuspects`, `<= 24` blocks, max `2`) for indirect world/entity/piston incidents (`entitySpawn` CBE entities, dripleaf+portal `falling_block`, piston bundle ejections) without ever blaming or overwriting the actor field.
  - **Per-Operator Unread Tracking (`ishiae:last_seen_alert`):** Persists each Operator's monotonic `lastSeenAlertId` cursor on the player entity (with session cache fallback), automatically advancing it on live chat delivery, `/ae:alerts`, `/ae:alerts read`, `/ae:alerts clear`, and opening Incident Alerts in `/ae:gui` so already-seen alerts never trigger repeated join reminders while offline Operators remain independently notified.
  - **Interactive Icon-Backed `/ae:gui` (`@minecraft/server-ui` `"2.0.0"`):** Added Operator-only `/ae:gui` with safe `UserBusy` chat-close retry, `activeGuiPlayers` concurrency lock, click-time TOCTOU Operator checks, vanilla icon-backed Protection Modules toggles, Forensic Incident Alerts inspector with one-tap Op teleport to incident coordinates/dimension, Bundle Bypass Allowlist manager, and built-in Command Help.
  - **Paradox-Inspired Enum Commands & `/ae:help` + Runtime Hardening:** Registered native Bedrock enums (`ae:module`, `ae:alert_action`, `ae:help_topic`) for `/ae:toggle [module|help] [enabled]` (optional boolean flips state), `/ae:alerts [list|unread|read|clear|tp|help] [id]`, `/ae:bundlebypass [player|list|help] [enabled]`, and `/ae:help [topic]`; added O(1) `latestBeehiveTick` expiry clearing for `recentBeehives`, early-exit cardinal neighbor scans (`hasCardinalNeighborMatching`), synchronous `beforeEvents` location/name snapshots before `system.run`, and `playerLeave` Operator session-cache cleanup.
- **`essentials` (`1.2.0`, `essentials-v1.2.0.mcpack`) - Pack #11:** Standalone pure-BP no-cheats BDS `26.70` & Realm essentials pack (`es:` command namespace, `ishies:` DynamicProperties, `@minecraft/server` `"2.6.0"` + `@minecraft/server-ui` `"2.0.0"`):
  - **World-Scoped Per-Owner Homes, Automatic Paradox AntiCheat Migration & Live Offline-Safe Home Sharing:** Migrated home storage from player-scoped `ishies:homes_v1` to world-scoped per-owner `ishies:homes_<playerId>` (v2 compact codec `{ v: 2, n, m, h, s, r }`), added zero-dependency first-join automatic Paradox AntiCheat home migration (`paradoxMigration.js`: `OptimizedDatabase("homes")` `homes/<playerId>/0..N` LZW + CryptoES OpenSSL AES-256-CBC `SHA256(playerId)` decryption plus legacy `home:` and `LocationHome:` player tags), and added live offline-safe home sharing (`/es:home share|accept|deny|unshare`, `/es:home tp <owner>:<home>`).
  - **Removed `/es:back`:** Removed `/es:back`, its config keys (`backEnabled`, `backOnDeath`, `backCooldownSec`), and GUI button while keeping legacy `ishies:config_v1` deserialization backward-compatible.
  - **Waxed Oak Signs on Death Chests:** Automatically mounts a side-mounted waxed `minecraft:wall_sign` (`facing_direction` 2/3/4/5) on the first safe adjacent replaceable block of a placed death chest with player name, coordinates (respecting `deathCoordsEnabled`), and stored stack count.
  - **Operator Admin Commands with Native Bedrock Autocomplete & Paradox-Style Help:** Added 9 no-cheats Operator commands using native `PlayerSelector`, `ItemType`, `Location`, and `Enum` autocomplete (`/es:give`, `/es:gamemode`, `/es:tp`, `/es:tppos`, `/es:time`, `/es:weather`, `/es:heal`, `/es:feed`, `/es:clear`), plus Paradox-style `/es:help [topic]` and per-command `help` support.
  - **Icon-Backed `/es:gui` with Audio Feedback:** Upgraded `/es:gui` with verified vanilla Bedrock icons on every button, throw-safe audio cues (`playFeedbackSound`), live shared homes & share-invite management, Operator Quick Admin Tools, and built-in Command Help alongside `/es:tpr`, `/es:deathcoords`, `/es:deathchest`, live 1 Hz `/es:tps`, `/es:status`, `/es:config`, and `/es:importhome` / `ishies:import_home`.

## [v1.5.1] - 2026-12-31

### Fixed
- **`gallium` (BP `1.2.1` / RP `1.2.1`, `gallium-v1.2.1.mcaddon` + standalone `gallium-visuals-v1.2.1.mcpack`):**
  - **Eliminated Close-Range Invisible Mobs Deadlock:** Removed `v.ishiga_gone ? 0 : (...)` scale-zeroing from `scripts.scale` across all 90 scaled RP entities (restoring vanilla `scale` on 47 entities and removing synthetic `scale` on 43 entities), removed the 0-block Simple/Fancy off-screen bypass (`q.graphics_mode_is_any('simple', 'fancy')`) so `!q.is_on_screen` only fires beyond `24.0` blocks, and enforced a hard `q.distance_from_camera > 8.0 && (...)` close-range visibility floor across all 93 RP entities so mobs beside the player can never lock invisible while their shadow, leash, and HeartBar billboard still render.
  - **Eliminated Premature Mob Fade-Out:** Raised the `v.ishiga_reach` dynamic FPS clamp floor from `0.4` to `0.85` and wrapped draw distances in `math.max(64.0, <BASE_DIST> * v.ishiga_reach)` across all 93 RP entities so small mobs (`cod`, `bee`, `rabbit`, `frog`, etc.) never vanish around grass/foliage distance on mobile hardware.
  - **Accurate Server Occlusion Raycasts, Pile Radius & Single-Arrow Attachable Guard:** Expanded `CLEAR_BLOCK_REGEX` in `occlusionLogic.js` with 35+ partial/farm/redstone/foliage blocks (stairs, slabs, farmland, paths, crops, carpets, snow layers, composters, barrels, rails, repeaters, comparators, ladders, soul sand, mud, pressure plates, buttons, torches, grass/vines, etc.) while keeping full solid blocks opaque, raised `CLOSE` farm pile culling radius from `2.5` to `6.0`, and enforced a single-arrow Molang guard (`<= 1` `->` per render-controller statement) across all 55 attachables (`q.distance_from_camera <= 32.0` on the 29 humanoid armor attachables).
- **`spawn-protection` (BP `1.2.0` / RP `1.2.0`, `spawn-protection-v1.2.0.mcaddon`):**
  - **Fixed Missing Spawn Buffs:** Decoupled spawn buff eligibility (`isBuffEligibleGameMode`: `Survival` & `Adventure`, skipping ONLY `Creative` / `Spectator`) from edit exemption across `worldLoops.js` (`applySpawnBuffs`, `trackPlayerEnterSpawn`, `ensureBuffLoopRunning`, and the 5-tick poll), so Survival Operators and allowed builders now receive Speed II, Regeneration I, and Saturation I normally inside enabled zones.
  - **Strict Operator & Builder Allowlist Edit Exemption:** Tightened `isPlayerExempt` (`isEditExemptPlayerState`) so ONLY Operators or explicitly allowed players (`ishisp:allowed_builders`) can break, place, or grief-interact inside protected spawn areas, with immediate online Adventure/Survival reconciliation on grant/revoke.

### Added
- **`spawn-protection` (`1.2.0`):**
  - **Persisted Live Configuration & Op/Console Commands:** Added mutable `createDefaultConfig()` + world dynamic properties `ishisp:config_v1` and `ishisp:allowed_builders` (`<= 64` lowercased names) with live runtime config reads across `protectionHandlers.js`, `worldLoops.js`, `stateStore.js`, and `commands.js`, plus 5 new Operator/console commands (`CommandPermissionLevel.GameDirectors`, `cheatsRequired: false`, deferred via `system.run`): `/sp:status`, `/sp:toggle <overworld|nether|the_end|buffs|pvp|hostiles|border|adventure_mode> <enabled>`, `/sp:set <dimension> <radius>` (`16..10000`), `/sp:center <dimension> <x> <z>`, and `/sp:allow <player> <enabled>`, immediately reconciling online players, Adventure Mode, buffs, PvP, and borders without relogging.

## [v1.5.0] - 2026-12-31

### Added
- **`gallium` (BP `1.2.0` / RP `1.2.0`, `gallium-v1.2.0.mcaddon` + standalone `gallium-visuals-v1.2.0.mcpack`):**
  - **Opt-In O(N) 16-Bucket Crowd Cap (`/ga:crowd <0|70|40>`):** Replaced the hardcoded `CROWD = 0` stub and wired `mob.over` into persisted world setting `ishiga:crowd_cap` (default `0` = 100% pure vanilla; accepts `0` or `20..200` with presets `0`, `70`, `40`) using a zero-sort O(N) 16-bucket distance histogram (`assignCrowdCap`), `+-2`-block hysteresis (`cutoff + 2` hide / `cutoff - 2` reveal), and strict exemptions for named mobs (`keep`), close mobs (`< 8` blocks), bosses, ridden/leashed mobs (`exempt`), piled mobs, and recently player-hit mobs (`CROWD_PLAYER_HIT_EXEMPT_TICKS = 100`), with instant un-cull of `mob.over` entities when toggled back to `0`.
  - **Live Subsystem Toggles (`/ga:toggle <culling|items|xp|fog|...>`):** Extended `GalliumStore` (`ishiga:sub_*`, all default `true`) and `/ga:toggle` beyond the 5 lag-machine guards to live-toggle `culling` (immediately revealing hidden mobs via `showAll` when `OFF`), `items`, `xp` (idling `xpClumper.resetIdle()` when `OFF`), and `fog` (dynamically removing and re-pushing `ishiga_clear_fog` across online players via `fogManager.setEnabled`) for live in-game Helio G99 MSPT/FPS A/B benchmarking; updated `/ga:status` and `/ga:culling` output to report subsystem states, crowd cap, and `overMobs`.
  - **Standalone Global Resources Pack (`gallium-visuals-v1.2.0.mcpack`):** Extended `tools/package.mjs` to derive a pure-RP `dist/gallium-visuals-v1.2.0.mcpack` in memory directly from `packs/gallium/rp/` (zero duplicated source files) with distinct RFC-4122 v4 Header (`e6a4b8c2-91d3-4f7a-8b5e-2c1d9a4f6e80`) and Module (`5c8d2a1f-4e6b-4a9c-9d3e-7f1a2b5c8d90`) UUIDs, zero `dependencies`, `"format_version": 2`, `"capabilities": ["pbr"]`, and `"product_type": "addon"`, so Android players can keep Gallium's visuals active in Global Resources on external servers without UUID collision against `gallium-v1.2.0.mcaddon`.

### Changed
- **Release & Verification Tooling (`tools/package.mjs`, `tools/release-notes.mjs`, `.github/workflows/release.yml`):** Included `gallium-visuals-v1.2.0.mcpack` across `dist/` packaging, ZIP readback, `SHA256SUMS.txt`, and `RELEASE_NOTES.md` (`11` total archives, excluding `gallium-visuals` from the BDS `world_resource_packs.json` snippet to avoid duplicate Gallium RPs on BDS), and updated `.github/workflows/release.yml` asset count guard from `< 11` to `< 12`.

## [v1.4.9] - 2026-12-31

### Changed
- **`gallium` (BP `1.1.0` / RP `1.1.0`, `gallium-v1.1.0.mcaddon`):**
  - **Villager Level-Badge Draw-Pass Gate (`<= 24.0`):** Distance-gated `controller.render.villager_v3_level` in `packs/gallium/rp/entity/villager_v2.entity.json` to `!v.ishiga_gone && q.distance_from_camera <= 24.0 && (!query.is_baby && variable.profession_index != 0 && variable.profession_index != 14)` while keeping `controller.render.villager_v3_base` and `controller.render.villager_v3_masked` un-gated by distance (`!v.ishiga_gone`), preserving 100% vanilla texture-pack layering and Vibrant Visuals PBR (`zombie_villager_v2.entity.json` has no separate level-badge render controller and remains untouched).
  - **Distant Animation & `look_at_target` Audit (`< 40.0`):** Audited `packs/gallium/rp/animation_controllers/motions.json` and all 93 `packs/gallium/rp/entity/*.entity.json` files; gated `idle_controller` in `copper_golem.entity.json` to `!v.ishiga_gone && q.distance_from_camera < 40.0` and gated all 13 unconditional `look_at_target*` entries across non-`.still` controllers in `motions.json` (`armadillo`, `breeze`, `cat`, `copper_golem`, `creaking`, `frostbite`, `ocelot`, `piglin`, `piglin_brute`, `sheep`, `shulker`, `vex`, `vindicator`) to `q.distance_from_camera < 40.0`, while preserving all 43 existing `> 42` / `< 40` `.still` hysteresis transitions and all combat/attack/interaction controllers (`copper_golem` and `frostbite` use custom geometry/attack controllers and were left without guessed `.still` bone poses).
  - **Non-Player Armor Attachables Distance Gate (`<= 32.0`):** Distance-gated `controller.render.armor.v2` across all 29 non-player humanoid armor attachables (`chainmail`, `copper`, `diamond`, `golden`, `iron`, `leather`, `netherite` x 4 + `turtle_shell_helmet`) to `!(c.owning_entity -> v.ishiga_gone) && (q.is_owner_identifier_any('minecraft:player', 'minecraft:armor_stand') || q.distance_from_camera <= 32.0)`, strictly exempting players and armor stands, leaving all `*.player.json` attachables absent so Bedrock `26.70` `invisibleArmor`, armor trims, and Vibrant Visuals PBR stay 100% vanilla, and keeping the other 26 attachables (`shield`, `spyglass`, `*_spear`, `harness_*`, `wolf_armor`) uncapped. Enchantment glint gating was intentionally skipped because vanilla `controller.render.armor.v2` evaluates `query.is_enchanted` directly rather than `variable.is_enchanted` in `scripts.pre_animation`, avoiding custom armor render controllers that could break trims or PBR.
  - **Asset & Molang Test Coverage:** Expanded `tests/gallium/galliumAssets.test.mjs` to enforce villager badge `<= 24.0`, `copper_golem` `idle_controller` and 13 `motions.json` `look_at_target*` `< 40.0`, all 29 armor attachables `<= 32.0` with `minecraft:player` + `minecraft:armor_stand` exemption, zero `player.entity.json` / `*.player.json` overrides, strict 7-bit ASCII, zero `tdt_*` tokens, and Stage 4 `checkXref` 0-error validation.

## [v1.4.8] - 2026-12-31

### Fixed
- **`gallium` (BP `1.0.2` / RP `1.0.2`, `gallium-v1.0.2.mcaddon`):**
  - Eliminated the `< FEW` (`8`) 20-tick `gatherMobs()` rebuild/wipe thrash in `cullingEngine.js` by pre-filtering `CULLABLE_ENTITY_IDS` before allocating `state.mobs` entries or invoking `getAABB()`, `computeLooksKey()`, or `assignPileCulling()`.
  - Fixed the `entityHurt` kill-chamber un-cull bug (`handleEntityHurt`) so non-player farm damage (trident killers without player owner, magma, suffocation, fire, fall, mob-vs-mob) never un-culls piled mobs, while player-attributed melee/projectile hits and mob-attacks-player hits reveal cleanly with `now` (accurate `now + LEASE_TICKS` lease instead of `0`) and zero temporary array allocations.
  - Added a 1-to-1 unit test guard ensuring BP `CULLABLE_ENTITY_NAMES` stays strictly synchronized with `packs/gallium/rp/entity/*.entity.json`.

### Changed
- **Zero-Miss Multiplayer Spatial Clustering (`clusterPlayersZeroMiss`):** Collapsed overlapping per-player `dimension.getEntities(...)` C++ broadphase scans using the triangle-inequality exact bound (`maxDistance = R + Math.ceil(maxOffset)` + exact JS `distSq <= R * R` per-member filter) across `gallium` (`1.0.2`: `itemManager.js` `R=48, D_merge=24`, `xpClumper.js` `R=32, D_merge=16`), `heartbar` (`0.6.9`: `billboardController.js` `R=32, D_merge=16`), and `spawn-protection` (`1.1.6`: `worldLoops.js` hostile sweep `R=64, D_merge=24`), verified via 500-trial randomized property tests per pack.
- **Idempotent Demand-Driven Sleep Loops:**
  - **`heartbar` (`0.6.9`, `heartbar-v0.6.9.mcaddon`):** Put the 1-tick `tickSync()` billboard follow loop to sleep (`system.clearRun`) whenever `activeByMobId.size === 0`, waking idempotently whenever a billboard spawns.
  - **`spawn-protection` (`1.1.6`, `spawn-protection-v1.1.6.mcaddon`) & `world-border` (`1.0.5`, `world-border-v1.0.5.mcaddon`):** Put periodic polling, visual border pulse, and hostile sweep intervals cleanly to sleep when `0` players are online, waking idempotently on `playerSpawn` and on `worldLoad` when players are already online after `/reload`, with runtime multi-player disconnect soak tests proving zero `Map`/`Set` or `runInterval` leaks.

## [v1.4.7] - 2026-12-31

### Fixed
- **`durability-viewer` (BP `1.0.12` / RP `1.0.12`, `durability-viewer-v1.0.12.mcaddon`):**
  - Eliminated the infinite `8`-tick `!dv` title resync loop that wiped real server `/title` commands within `<= 400 ms` and spammed `SetTitlePacket` on every armored player. Replaced it with a bounded `96`-tick (`4.8s`) lifecycle burst (`RESYNC_BURST_TICKS = 96`) triggered strictly on `playerSpawn`, `playerDimensionChange`, `SPAWN_REHYDRATE_DELAY_TICKS`, and `blockContainerClosed` / `entityContainerClosed` (never on normal mining/combat durability ticks), followed by a slow `160`-tick (`8.0s`) equipped safety heartbeat (`RESYNC_HEARTBEAT_INTERVAL_TICKS = 160`) while keeping strictly `0` `setTitle` calls once all 6 slots are empty.
- **`anti-exploit` (`1.0.1`, `anti-exploit-v1.0.1.mcpack`):**
  - Eliminated unnecessary Helio G99 JNI storms during normal chest/barrel sorting and combat equipment sweeps by gating `checkTrackedOpenContainerForBundles()` on `*_bundle` involvement in `playerInventoryItemChange` and `playerCursorItemRelease` (`0` `dimension.getBlock()` / `dimension.getEntities()` calls on non-bundle moves), caching `isChestHopperFed` per open-container session (`20`-tick TTL) with immediate invalidation on `minecraft:hopper` placement and `minecraft:hopper_minecart` spawn, and caching verified enchantment-compatibility verdicts in a bounded `256`-entry `EnchantCompatCache` inside `extractItemInfo()` (preserving 100% of incompatible and conflicting enchantment detection with zero repeated `new ItemStack()` probes on identical gear).

### Changed
- **`durability-viewer` (`1.0.12`):** Bumped `@minecraft/server` dependency from `"2.6.0"` to `"2.12.0"` for stable `blockContainerClosed` / `entityContainerClosed` HUD resync triggers.
- **`anti-exploit` (`1.0.1`):** Added all 8 Bedrock `26.70` Copper Chest block IDs (`minecraft:copper_chest`, `exposed_copper_chest`, `weathered_copper_chest`, `oxidized_copper_chest`, and all 4 `waxed_*` variants) to `CHEST_BARREL_BLOCK_IDS` so hopper-fed Copper Chests receive full `bundle_dupe` protection.

## [v1.4.6] - 2026-12-31

### Fixed
- **`durability-viewer` (BP `1.0.11` / RP `1.0.11`, `durability-viewer-v1.0.11.mcaddon`):**
  - Fixed missing durability text in Bedrock `26.70` JSON-UI by splitting durability and icon payloads onto two sibling `!dv`-prefixed latches (`data_control` on `!dv[OMHCLB]:` and `icon_control` on `!dv[U-Z]:`), replacing the 4-layer `slot_durability_label` mid-string slice with a single inline `durability_label` (`offset: [16, 3]`, `font_scale_factor: 0.62`) using the live-proven tail-slice `(#preserved_text - ('%.6s' * #preserved_text))` and vanilla `\u00a7` durability color codes (`resolveDurabilityColorCode`: `\u00a7a` `>= 75%`, `\u00a7e` `>= 50%`, `\u00a76` `>= 25%`, `\u00a7c` `< 25%`, strictly 6 pure 7-bit ASCII bytes `[0..5]` before the first `\u00a7`).
  - Bound `slot_icon` `#visible` to `data_control` and `#texture` to `icon_control` (`(#preserved_text - ('%.5s' * #preserved_text))`), enqueuing icon payloads via `encodeSlotIconPayload` before durability payloads only when active (sending 0 extra icon titles on durability loss when the texture does not change), and updated bounded round-robin resync (`RESYNC_INTERVAL_TICKS = 8`) to cycle active durability + equipped icon channels (`<= 4.8s` full 12-channel cycle; 0 `setTitle` calls once all 6 slots are empty for `> 120` ticks).

## [v1.4.5] - 2026-12-31

### Fixed
- **`durability-viewer` (BP `1.0.10` / RP `1.0.10`, `durability-viewer-v1.0.10.mcaddon`):**
  - Fixed the 1x1 centered durability bar dot by adding `"keep_ratio": false` and `"bilinear": false` to both `bar_bg` (`[39, 2]`) and `slot_bar_tier` (`[3..39, 1]`) in `ui/durability_viewer/durability_hud.json` so square `bar_fill.png` stretches across the full bar width.
  - Fixed invisible durability text by removing the height-8 `"size": [39, 8]` clip and `"text_alignment": "left"` on `slot_durability_label` (allowing Bedrock default auto-sizing `["default", "default"]` inside `card_spacer [58, 16]`) and adding `"localize": false`, `"$dv_color_code|default": "G"`, and `"$dv_label_color|default": [0.33, 1.0, 0.33]`.
  - Re-centered `textures/durability_viewer/icon_shield.png` (`16x16` RGBA) symmetrically inside `x = 2..13, y = 2..13` (exact 2px transparent margin on all 4 sides) to align identically with vanilla `16x16` item icons.

## [v1.4.4] - 2026-12-31

### Fixed
- **`durability-viewer` (BP `1.0.9` / RP `1.0.9`, `durability-viewer-v1.0.9.mcaddon`):**
  - Fixed missing durability text and progress bar in Bedrock `26.70` JSON-UI by replacing pure-digit `$variables` (`"1".."8"`) with strictly uppercase ASCII letter codes (`computeBarCode` `"A".."M"` and `computeColorCode` `"G"`/`"Y"`/`"O"`/`"R"`) across a 16-char fixed-prefix pure 7-bit ASCII payload (`PAYLOAD_TEXTURE_OFFSET = 16`, `!dv<Tag>:<BAR_A..M><COLOR_G|Y|O|R><durability9><texturePath>`).
  - Replaced the 8-tier progress bar with an authentic 13-step vanilla Minecraft HSV durability bar (`bar_a`..`bar_m`, `[3, 1]`..`[39, 1]` 1px top fill over a `[39, 2]` black `bar_bg` at `offset: [16, 11]`, `alpha: 0.95`) and 4 single-equality letter-coded durability label layers (`label_red` `"R"`, `label_orange` `"O"`, `label_yellow` `"Y"`, `label_green` `"G"` at `offset: [16, 2]`, `size: [39, 8]`, `font_scale_factor: 0.62`).
  - Aligned and tightened card geometry (`card_spacer: [58, 16]`, `card_bg: [56, 14]` at `[1, 1]`, `slot_icon: [12, 12]` at `[3, 2]`), lowered `main_panel` `$dv_opacity|default` to `0.42`, and softened `card_frame.png` (`12x12` RGBA 9-slice) to a dark translucent charcoal fill (`rgba(10, 12, 16, 175)`) with a subtle muted neutral-gray 1px outer border (`rgba(150, 160, 175, 165)`).

## [v1.4.3] - 2026-12-30

### Changed
- **`durability-viewer` (BP `1.0.8` / RP `1.0.8`, `durability-viewer-v1.0.8.mcaddon`):**
  - Rebuilt `ui/durability_viewer/durability_hud.json` into a bottom-right vertical `2 and 4` auto-collapsing column layout (`hud_columns` at `offset: [-2, -2]`, `alpha: 0.72`) placing `hands_column` (`Offhand Shield`, `Mainhand`) bottom-aligned beside `armor_column` (`Helmet`, `Chestplate`, `Leggings`, `Boots`).
  - Removed item names and shrank cards by `55%` (`[56, 15]` spacer, `[54, 13]` card at `[1, 1]`, `[11, 11]` icon at `[3, 2]`, `[37, 8]` `current/max` label at `[16, 2]` with `font_scale_factor: 0.60`, and `[36, 2]` 8-tier progress bar `[5, 2]..[36, 2]` at `[16, 10]`), using 4 bucket-synced durability label layers (`label_red`, `label_orange`, `label_yellow`, `label_green`) and a tightened `('%.5s' * #hud_title_text_string) = $update_string` `data_control` latch.
  - Added texture-pack-flexible dynamic vanilla icons across all 6 slots via `resolveItemTexturePath(typeId, current)` mapping `minecraft:*` armor, tools, weapons, spears, bows, crossbows, fishing rods, and intact/broken elytra to exact `textures/items/*` paths bound dynamically to `slot_icon` `#texture`, backed by a strict 7-bit ASCII 15-char fixed-prefix payload (`!dv<Tag>:<BUCKET><durability9><texturePath>`) with zero `\u00a7` multibyte slicing risk.
- **Removed obsolete static icons (`packs/durability-viewer/rp/`):** Deleted the 8 static icon PNGs (`icon_boots.png`, `icon_chestplate.png`, `icon_elytra.png`, `icon_helmet.png`, `icon_leggings.png`, `icon_ranged.png`, `icon_tool.png`, `icon_weapon.png`), keeping only `icon_shield.png` and `icon_generic.png` alongside `bar_fill.png` and `card_frame.png` in `textures/textures_list.json`.

## [v1.4.2] - 2026-12-30

### Fixed
- **`durability-viewer` (BP `1.0.7` / RP `1.0.7`, `durability-viewer-v1.0.7.mcaddon`):**
  - Fixed missed armor/shield updates after closing Inventory/Chest/Pause screens and eliminated frame-latch races by raising `FLUSH_INTERVAL_TICKS` from `2` to `4` (`200 ms`) and `TITLE_DISPLAY_OPTIONS.stayDuration` from `4` to `8` (`400 ms`), and adding a lightweight 10-tick round-robin periodic resync (`RESYNC_INTERVAL_TICKS = 10`, cycling all 6 slots every `3.0s` while any slot is equipped or within `120` ticks of the last change, emitting zero `setTitle` calls when all 6 slots are empty and idle `> 120` ticks).
  - Enforced Offhand shield-only filtering in `readEquipmentSlotDurability` and `encodeSlotPayload` so only shields display in the Offhand slot while Mainhand and all 4 Armor slots remain active for any durable item.

### Changed
- **`durability-viewer` (`1.0.7`):**
  - Added `formatItemDisplayName(typeId, nameTag)` (sanitizing custom `nameTag` and formatting `typeId` into `<= 14`-char ASCII labels such as `Neth. Helmet`, `Dia. Chest`, `Gold Legs`, `Iron Boots`, `Shield`, `Stone Sword`, `Dia. Pickaxe`, `Elytra`) and updated `encodeSlotPayload` to render 2-line `\u00a7f<name>\n<color><current>\u00a77/<max>` labels using vanilla durability colors (`>= 75%` `\u00a7a` green, `50-74%` `\u00a7e` yellow, `25-49%` `\u00a76` orange/gold, `< 25%` `\u00a7c` red).
  - Rebuilt `ui/durability_viewer/durability_hud.json` into a clean right-aligned 2-column x 3-row auto-collapsing card grid (`armor_top_row`, `armor_bottom_row`, `hands_row`) with `[80, 24]` spacers, `[78, 22]` cards at `[1, 1]`, `[14, 14]` icons at `[4, 5]`, `[55, 14]` left-aligned 2-line labels (`font_scale_factor: 0.58`), and `[56, 2]` 8-tier progress bars (`[7, 2]..[56, 2]`) synced to the vanilla durability color palette.

## [v1.4.1] - 2026-12-30

### Fixed
- **`durability-viewer` (BP `1.0.6` / RP `1.0.6`, `durability-viewer-v1.0.6.mcaddon`):** Fixed the live Bedrock `26.70` JSON-UI bug where all 6 durability chips overwrote each other with the latest title payload by setting `"visible": false` on `data_control` and replacing the broken `binding_type: "view"` + `always_when_visible` binding with Bedrock's verified `Preserve Title Texts` global data binding (`binding_name_override: "#preserved_text"`, `binding_condition: "visibility_changed"`).
- **`gallium` (BP `1.0.1` / RP `1.0.1`, `gallium-v1.0.1.mcaddon`):** Refreshed `existing.keep = Boolean(entity.nameTag)` during `gatherMobs()` so mobs name-tagged inside dense pens are immediately protected from farm pile culling, and invoked `xpClumper.resetIdle()` on 0 online players so `lastClumpedTick` clears on empty servers.
- **`world-border` (BP `1.0.4` / RP `1.0.4`, `world-border-v1.0.4.mcaddon`):** Wrapped both `world.getAllPlayers()` calls in `borderLoops.js` with `try/catch` and hoisted primary/fallback visual border layer config objects outside `system.runInterval`.

### Changed
- **`gallium` (`1.0.1`):** Unified all 12 leftover `tdt_*` RP identifiers across 150 files (`animations/lease.animation.json`, `animation_controllers/motions.json`, 55 `attachables/`, 93 `entity/*.entity.json`) to `ishiga_*` while preserving `"authors": ["ishikawamodz", "TheDemonTuan"]` in both manifests; added Helio-G99 optimizations in `cullingEngine.js` (off-screen `CONE_COS` packet skip for piled mobs `> NEAR`, stationary `sure >= 8` raycast skip with wall/movement/reveal resets) and player-array reuse across `itemManager.tryTick` and `xpClumper.tryTick`; expanded `tests/gallium/` with runtime engine and `/ga:*` authorization tests.
- **`heartbar` (BP `0.6.8` / RP `0.6.8`, `heartbar-v0.6.8.mcaddon`):** Consolidated the 3 separate `playerController.js` intervals (`2t` crouch, `10t` invisibility expiry, `40t` reconcile) into a single 2-tick interval with one guarded `world.getAllPlayers()` call and an O(1) 0-player early-exit.
- **Metadata & Docs:** Updated `package.json` description (`13-pack` -> `10-pack`) and synced `GEMINI.md`, `README.md`, and `PROGRESS.md` to the 10-pack layout and `v1.4.1` versions.

## [v1.4.0] - 2026-12-30

### Added
- **`gallium` (BP `1.0.0` / RP `1.0.0`, `gallium-v1.0.0.mcaddon`):** Consolidated `reduced-visuals`, `entity-culling`, and `server-optimizer` into a single unified Vibrant Visuals PBR optimizer (`ishiga:`, `@minecraft/server` `"2.6.0"`, co-authored with `TheDemonTuan`):
  - **RP (`packs/gallium/rp/`):** Preserves 3 clearer `ishiga:*` Overworld/Nether/End fogs (0 MSPT), all 14 opaque fast leaf textures, 83 slowed `1.26.70.3` flipbooks, and 181 3-tier vanilla particle reductions, combined with Lightstep `1.1.0` Default's 93 non-boss `entity/*.entity.json` (full draw distances, adaptive low-FPS scaling, conditional pig saddle) and 55 uncapped `attachables/`, plus Balanced's distant leg freeze (`tdt_still` / `far > 42, < 40`, 43 non-boss `.still` animations) strictly excluding bosses (`elder_guardian`, `warden`, `wither`), Balanced's shrunk draw-distance/attachable cutoffs, single-layer villager render controllers/textures, and Lightstep particles.
  - **BP (`packs/gallium/bp/`):** Single-scheduler unified engine sharing an `O(1)` 0-player idle guard across event-driven fogs, dupe-proof lossless item stack-packing, zero-loss XP orb clumping, Lightstep `1.1.0` Default occlusion-lease + `FACES = 12` farm pile culling (`CROWD = 0`, `[12, 48]` Helio-G99 rays/tick, 3-step transparent cap, `animation.ishiga.*`, `ishiga:hold`), lag-machine circuit breakers (piston `>= 180`/40t, explosion `> 10`/20t, 100-tick sweeps for projectiles `> 40`, plain empty vehicles `> 24`, falling blocks `> 64`, 30s Op alerts), and `/ga:tps`, `/ga:status`, `/ga:hotspots`, `/ga:toggle`, `/ga:culling`.

### Changed
- **Achievement-Safe Metadata & Mutual `BP <-> RP` Auto-Enable:** Enforced `"metadata": { "product_type": "addon" }` across all 16 manifests and lockstep mutual `BP <-> RP` UUID dependencies on all 6 paired `.mcaddon` packs (`durability-viewer` `1.0.5`, `gallium` `1.0.0`, `heartbar` `0.6.7`, `java-saturation` `1.1.5`, `spawn-protection` `1.1.5`, `world-border` `1.0.3`), keeping the 4 standalone `.mcpack` packs independent (`anti-exploit` `1.0.0`, `fast-loading-screen` `1.0.2`, `no-grief-creeper` `1.1.2`, `torch-offhand` `1.2.3`).
- **Verification & Release Tooling:** Updated `tools/checks/manifests.mjs`, `tools/checks/xref.mjs`, `.github/workflows/release.yml` (`< 11` asset guard), and test suites for the streamlined **10 packs / 16 manifests** layout.

### Removed
- Consolidated and removed `packs/reduced-visuals/`, `packs/entity-culling/`, `packs/server-optimizer/`, and their old test directories in favor of `packs/gallium/` and `tests/gallium/`.

## [v1.3.2] - 2026-12-29

### Removed
- **`better-chat`:** Removed `packs/better-chat/`, `tests/better-chat/`, and all `better-chat` policy, release-test, workflow, and documentation references (monorepo streamlined from 13 packs to 12 packs / 19 manifests).

### Changed
- **`durability-viewer` (BP `1.0.4` / RP `1.0.4`, `durability-viewer-v1.0.4.mcaddon`):** Rebuilt into a compact bottom-right 2-row auto-collapsing chip HUD (`armor_row` `[Helmet, Chestplate, Leggings, Boots]` above `hands_row` `[Offhand, Mainhand]`) with `[40, 14]` chips (`[42, 16]` spacer), `10x10` icons, remaining-only durability payloads (`!dv<Tag>:<ICON><BUCKET>\u00a7<color><remaining>`, dropping `/<max>`), and `24x2` 8-tier progress bars (`[3, 2]..[24, 2]`).

### Fixed
- **`durability-viewer` (`1.0.4`):** Fixed all 3 Bedrock `26.70` JSON-UI regressions in `ui/durability_viewer/durability_hud.json` by switching `slot_chip_template` to `["100%cm", "100%cm"]` max-child sizing, adding `"resolve_sibling_scope": true` on every sibling `data_control` binding, and replacing `+` string concatenation with literal `$empty_string` variables.

## [v1.3.1] - 2026-12-29

### Changed
- **`durability-viewer` (BP `1.0.3` / RP `1.0.3`, `durability-viewer-v1.0.3.mcaddon`):** Converted into a paired Vibrant Visuals PBR Behavior + Resource Pack `.mcaddon` (`@minecraft/server` `"2.6.0"`) displaying all 6 durable slots (`Offhand`, `Mainhand`, `Helmet`, `Chestplate`, `Leggings`, `Boots`) in a bottom-right 2-column auto-collapsing HUD with 10 crisp `16x16` RGBA pixel icons, 8 static-width tier bars (zero `#size_binding_x`), flat direct-sibling `data_control` bindings (`always_when_visible`), 2-tick demand-driven title flushing (`stayDuration: 4`, zero actionbar conflicts), and 40-tick post-spawn/dimension re-hydration (#36).

### Fixed
- **`better-chat` (`1.0.3`, `better-chat-v1.0.3.mcpack`):** Fixed Bedrock `26.70` chat rendering by removing broken `#size_binding_x` / lookup panels / `chat_size_anim_1` height-0 trap / non-vanilla `collection_name` on `chat_sp_factory` / dead `bc_main_panel_top`, and anchoring `bottom_chat` with whole-property `"size": "$bc_size"` (`["42%", 132]`) (#36).
- **`spawn-protection` (`1.1.4`, `spawn-protection-v1.1.4.mcaddon`) & `world-border` (`1.0.2`, `world-border-v1.0.2.mcaddon`):** Removed grow/shrink particle animations and double-layer strobe flicker by switching `ishisp:border_marker` (`[0.42, 0.42]`) and `ishiwb:border_wall` (`[0.48, 0.48]`) to calm static billboards with `max_lifetime: 1.0`, aligning pulse intervals to `20` ticks, disabling `dualFallbackEnabled` by default, and tightening `spawn-protection` `viewDistance` to `12` blocks (#36).

## [v1.3.0] - 2026-12-29

### Added
- **`anti-exploit` (`1.0.0`, `anti-exploit-v1.0.0.mcpack`) - Pack #13:** Standalone pure-BP public Realm & BDS `26.70` troll/exploit protection pack (`ishiae:`, `@minecraft/server` `"2.12.0"`) with guards against portal/bed/container exploits and operator diagnostics (#31, #32).
- **`server-optimizer` (`1.0.0`, `server-optimizer-v1.0.0.mcpack`) - Pack #12:** Standalone pure-BP vanilla-safe lag-machine circuit breakers & `/opt:*` diagnostics behavior pack (`ishiopt:`, `@minecraft/server` `"2.6.0"`) (#29, #32).
- **`entity-culling` (BP `1.0.1` / RP `1.0.1`, `entity-culling-v1.0.1.mcaddon`) - Pack #11:** Paired Vibrant Visuals PBR vanilla-safe Helio-G99 occlusion-lease entity culling & attachable LOD add-on (`ishiec:`, co-authored with `TheDemonTuan`) with modular occlusion engine, wall cache, and `/ec:status` diagnostics (#28, #32, #33, #34).
- **`world-border` (BP `1.0.1` / RP `1.0.1`, `world-border-v1.0.1.mcaddon`) - Pack #10:** Paired Vibrant Visuals PBR Java-style adjustable Chebyshev world border (Overworld `24000`, Nether `3000` 8:1, End disabled), Survival Op enforcement, mount/portal/explosion clamping, `ishiwb:border_wall` diagonal barrier wall + vanilla fallback, and `/wb:*` commands (#25, #27).
- **`better-chat` (`1.0.2`, `better-chat-v1.0.2.mcpack`) & `durability-viewer` (`1.0.2`, `durability-viewer-v1.0.2.mcpack`) - Packs #8 & #9:** Standalone Vibrant Visuals PBR HUD resource packs with surgical `ui/hud_screen.json` modifications, namespaced UI defs, vertical durability HUD card redesign, and conflict-free stacking alongside `java-saturation` (#23, #24, #27, #33, #34).
- **`spawn-protection` (BP `1.1.3` / RP `1.1.3`, `spawn-protection-v1.1.3.mcaddon`) - Pack #7:** Paired Vibrant Visuals PBR spawn protection add-on with `ishisp:border_marker` wall grid + vanilla fallback, 3-phase hotbar actionbar HUD, staggered 2-part join guide, demand-driven buffs, Operator-safe hostile sweeps, bounded Nether-safe `/sp:unstuck`, and ocean-safe `/sp:spawn` (#20, #21, #22, #27).
- **`fast-loading-screen` (`1.0.2`, `fast-loading-screen-v1.0.2.mcpack`) - Pack #6:** Standalone Vibrant Visuals PBR instant synced loading screen RP setting `load_screen_immediately: true` strictly on the 4 terrain/dimension loading screens (#27).

### Changed
- **Lockstep BP/RP Versioning & `pack.name` Suffixes (#27):** Standardized all 13 packs so paired BP/RP `header.version` values stay in lockstep (`heartbar` `0.6.6`, `java-saturation` `1.1.4`, `reduced-visuals` `10.7.3`, `spawn-protection` `1.1.3`, `world-border` `1.0.1`, `entity-culling` `1.0.1`), standalone packs carry matching `vX.Y.Z` `pack.name` suffixes (`no-grief-creeper` `1.1.2`, `torch-offhand` `1.2.3`, `fast-loading-screen` `1.0.2`, `better-chat` `1.0.2`, `durability-viewer` `1.0.2`, `server-optimizer` `1.0.0`, `anti-exploit` `1.0.0`), and `tools/checks/manifests.mjs` enforces lockstep parity.
- **`reduced-visuals` (BP `10.7.3` / RP `10.7.3`, `reduced-visuals-v10.7.3.mcaddon`):** Added event-driven clearer fog stack (`fogManager.js` + RP fog definitions), balanced Tier 1 particle tuning (75% cut), manual particle pool caps, and zero-allocation item/XP loops (#27, #30).
- **`heartbar` (BP `0.6.6` / RP `0.6.6`, `heartbar-v0.6.6.mcaddon`):** Added server-side LOS occlusion culling (`dimension.getBlockFromRay`, 2-scan grace, unloaded-chunk fail-closed), 20-mob cap, 5 Hz stationary backoff, cached player `headLocation` snapshot, and Villager News 1.1 `inanimate` / ghost villager exclusions (#26, #27).
- **`java-saturation` (`1.1.4`) & `torch-offhand` (`1.2.3`):** Added empty-server early exit, cached difficulty/gamemode/heightRange state, targetBlock reuse, and zero-allocation stationary fast paths (#27).

### Fixed
- **Live Bedrock `26.70` HUD Bindings & Idle Ray Window Accounting (#34):**
  - `better-chat` (`1.0.2`): Fixed live Bedrock `26.70` HUD chat panel bindings and surgical `hud_screen.json` wiring.
  - `durability-viewer` (`1.0.2`): Fixed live Bedrock `26.70` vertical HUD card bindings in `durability_hud.json`.
  - `entity-culling` (`1.0.1`): Fixed idle ray window accounting in `cullingEngine.js` and synced paired BP/RP manifests to `1.0.1`.
- **Post-Merge Audit & Release Workflow Hardening (#32):** Hardened `anti-exploit`, `entity-culling`, `server-optimizer`, and `.github/workflows/release.yml` (enforcing `>= 14` assets = 13 archives + `SHA256SUMS.txt`).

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
