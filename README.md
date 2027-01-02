# minecraft-bedrock-mod

11-pack (17-manifest) first-party Minecraft: Bedrock Edition `26.70` / BDS `1.26.70.3` add-on monorepo by `ishikawamodz` — built for Android mobile clients, Vibrant Visuals compatibility (`"capabilities": ["pbr"]`), achievement-safe `"metadata": { "product_type": "addon" }`, mutual `BP <-> RP` auto-enable on all 6 paired `.mcaddon` packs, and stable `@minecraft/server` `2.0.0`/`2.1.0`/`2.6.0`/`2.12.0` + `@minecraft/server-ui` `2.0.0` Script APIs with zero beta flags, zero `script_eval`, and zero npm dependencies.

## First-Party Packs

| Pack | Archive | Versions | Description |
| --- | --- | --- | --- |
| `packs/anti-exploit/` | `anti-exploit-v1.1.0.mcpack` | BP `1.1.0` | Standalone pure-BP public Realm & BDS `26.70` exploit protection (`ishiae:`, `@minecraft/server` `2.12.0` + `@minecraft/server-ui` `2.0.0`; 9 toggleable modules covering CBEs + O(1)-expiring 2-tick beehive guard, illegal items + bounded `256`-entry `EnchantCompatCache` + `ItemBookComponent` `<= 256`-char / `<= 768`B / `<= 50`-page & lectern crasher guard, `26.70` bundle dupes across chests/barrels/all 8 Copper Chests with bundle-only fast path, `20`-tick cached `isChestHopperFed` + hopper/minecart invalidation & per-admin allowlist, hacked effects, world bounds + 160-tick portal-trap escape, unbreakables + Nuker + 3-way tall-plant/pitcher-plant + world-height dispenser + dripleaf-portal cloners, gamemode guard, optional `hopper_loop` OFF by default, watchdog/namespoof, O(1) `> 12`/tick JNI packet cap, re-entrancy lock, rich forensic incident logging with item/coords/dimension & non-framing nearby suspect attribution, per-Operator unread tracking, interactive icon-backed `/ae:gui`, and Enum-powered `/ae:status`, `/ae:toggle`, `/ae:alerts`, `/ae:bundlebypass`, `/ae:help`) |
| `packs/durability-viewer/` | `durability-viewer-v1.0.12.mcaddon` | BP `1.0.12` / RP `1.0.12` | Paired Vibrant Visuals PBR bottom-right vertical 2-and-4 auto-collapsing 6-slot durability card HUD (`hands_column` `[Offhand Shield, Mainhand]` beside `armor_column` `[Helmet, Chestplate, Leggings, Boots]`, translucent `[56, 14]` cards at `[-2, -2]` / `alpha: 0.42` with aligned `[12, 12]` dynamic `textures/items/*` & centered `icon_shield.png` icons via sibling `icon_control`, single inline `durability_label` with `%.6s` tail-slice & vanilla `\u00a7` color codes, and authentic 13-step vanilla HSV `39x2`/`3..39x1` `keep_ratio: false` durability bar `A..M`; `@minecraft/server` `2.12.0` dual-channel `!dv` 4-tick title transport with `visibility_changed` global `#preserved_text` latches, `96`-tick lifecycle/container-close resync burst, and slow `160`-tick equipped safety heartbeat, stacking conflict-free with `java-saturation`) |
| `packs/essentials/` | `essentials-v1.2.0.mcpack` | BP `1.2.0` | Standalone pure-BP no-cheats BDS `26.70` & Realm essentials (`es:` commands, `ishies:` DynamicProperties, `@minecraft/server` `2.6.0` + `@minecraft/server-ui` `2.0.0`): icon-backed `/es:gui` with audio feedback, world-scoped per-owner homes (`ishies:homes_<playerId>`) with automatic first-join Paradox AntiCheat migration & live offline-safe home sharing (`/es:home [list\|set\|tp\|del\|share\|accept\|deny\|unshare\|on\|off\|help]`), consolidated `/es:tpr`, waxed-sign public death chests & `/es:deathcoords`/`/es:deathchest`, 9 native-autocomplete Op admin commands (`/es:give`, `/es:gamemode`, `/es:tp`, `/es:tppos`, `/es:time`, `/es:weather`, `/es:heal`, `/es:feed`, `/es:clear`), Paradox-style `/es:help`, live 1 Hz `/es:tps` HUD, `/es:status`, `/es:config`, and `/es:importhome` + `ishies:import_home` |
| `packs/fast-loading-screen/` | `fast-loading-screen-v1.0.2.mcpack` | RP `1.0.2` | Instant synced standalone Vibrant Visuals PBR loading screen pack (surgical `ui/progress_screen.json` setting `load_screen_immediately: true` on strictly the 4 terrain/dimension loading screens so the real vanilla progress bar stays visible and synced with no blank overlay, while preserving `world_saving_progress_screen`, modal dialogs, HUD input, and End Credits) |
| `packs/gallium/` | `gallium-v1.3.0.mcaddon` + `gallium-visuals-v1.3.0.mcpack` | BP `1.3.0` / RP `1.3.0` | Unified Vibrant Visuals PBR optimizer (`ishiga:`, `@minecraft/server` `2.12.0` + `@minecraft/server-ui` `2.0.0`, `min_engine_version: [1, 26, 70]`, co-authored with `TheDemonTuan`): single-scheduler engine with shared O(1) 0-player idle guard combining 3 clearer `ishiga:*` Overworld/Nether/End fogs (0 MSPT, live-toggleable), 14 100% opaque fast leaf textures, 83 slowed `1.26.70.3` flipbooks, 181 3-tier vanilla particle reductions, occlusion-lease + `FACES = 12` (`CLOSE = 6.0`, expanded partial/farm block raycast pass-through, `getBlockFromRay` `[1, 128]` clamp, `24m` portal/spawn lease invalidation) farm pile culling + opt-in O(N) 16-bucket crowd cap (`/ga:crowd <0\|70\|40>`, `ishiga:crowd_cap`, default `0`, `+-2` hysteresis; `93` non-boss entities with 1-to-1 BP/RP parity, `scripts.initialize`, zero `scale`-zeroing, `> 8.0` close-range visibility floor, `v.ishiga_reach >= 0.85`, `>= 64.0` min draw distance, `villager_v3_level` badge gate `<= 24.0`, `copper_golem` `idle_controller` + 13 non-`.still` `look_at_target*` gates `< 40.0`, `55` attachables guarded `<= 1` `->` per statement with 29 humanoid armor attachables gated `q.distance_from_camera <= 32.0`, `43` non-boss distant leg-freeze `.still` animations), zero-miss clustered dupe-proof lossless item stack-packing (`R=48, D_merge=24`), zero-miss clustered zero-loss XP orb clumping (`R=32, D_merge=16`, plus `[1, 12000]` `dimension.spawnXp` clamp), lag-machine circuit breakers (preserving equipped/nametagged armor stands), icon-backed Operator-only `/ga:gui` (live TPS/MSPT, culled summary, subsystem toggles, `0/70/40` crowd cap, guards, `/ga:hotspots` inspector with one-tap Op teleport, built-in help), native `ga:*` Enums, role-aware `/ga:help`, `/ga:tps`, and `Admin` `/ga:status`, `/ga:hotspots`, `/ga:toggle`, `/ga:culling`, `/ga:crowd`. Also emits standalone `gallium-visuals-v1.3.0.mcpack` (pure-RP Global Resources pack with distinct UUIDs and zero dependencies for external servers) |
| `packs/heartbar/` | `heartbar-v0.6.9.mcaddon` | BP `0.6.9` / RP `0.6.9` | Floating Health Bar with server-side LOS-culled 32-block wall-occluded mob billboards (zero-miss `clusterPlayersZeroMiss` `R=32, D_merge=16` scans, demand-driven 1-tick `tickSync()` sleep loop, 2-scan pillar grace, fail-closed unloaded-chunk culling, Villager News 1.1 ghost villager & `inanimate` exclusion, 20-mob cap, 5 Hz stationary backoff, cached player `headLocation` snapshot, consolidated 2-tick player poll) and floating `-health`/`+health` particle popups |
| `packs/java-saturation/` | `java-saturation-v1.1.5.mcaddon` | BP `1.1.5` / RP `1.1.5` | Java-style Saturation HUD and 2-tick regeneration state machine with Vibrant Visuals PBR support, empty-server early exit, 40-tick difficulty caching, and event-cached gameMode checks |
| `packs/no-grief-creeper/` | `no-grief-creeper-v1.1.2.mcpack` | BP `1.1.2` | Event-driven No Grief Creeper behavior pack (preserves damage and knockback with zero block grief, safely handles exploding invalid creepers) |
| `packs/spawn-protection/` | `spawn-protection-v1.2.0.mcaddon` | BP `1.2.0` / RP `1.2.0` | Paired Vibrant Visuals PBR no-cheats Spawn Protection add-on (`@minecraft/server` `2.6.0`, persisted live config in `ishisp:config_v1` & builder allowlist in `ishisp:allowed_builders`, strict Op/allowed-builder edit exemption, idempotent 0-player sleep loops, toggleable Adventure Mode & PvP protection, default-deny cross-border block interaction guard, zero-miss clustered hostile mob removal, demand-driven 20s global spawn-buff loop covering Survival/Adventure players including Survival Operators & allowed builders, 3-phase `\u00a7`-colored hotbar HUD, 4s/6s staggered join guide, calm static 12-block `ishisp:border_marker` RP wall, `/sp:unstuck`, `/sp:spawn`, `/sp:rtp`, and live Op/console `/sp:status`, `/sp:toggle`, `/sp:set`, `/sp:center`, `/sp:allow`) |
| `packs/torch-offhand/` | `torch-offhand-v1.3.0.mcpack` | BP `1.3.0` | Torch Offhand & Dynamic Light behavior pack (`@minecraft/server` `2.12.0`, `min_engine_version: [1, 26, 70]`, double-locked sneak + hit/break block offhand auto-equip with protected-metadata & same-tick dedup guards, 40 Bedrock `26.70` Deep Freeze light items including `minecraft:ice_crystal`, multiplayer-safe `LightRegistry`, persistent unloaded-chunk `PendingCleanupQueue`, half-open `heightRange` `[min, max)` clamping, and demand-driven 0-player sleep loops) |
| `packs/world-border/` | `world-border-v1.1.0.mcaddon` | BP `1.1.0` / RP `1.1.0` | Paired Vibrant Visuals PBR Java-style World Border add-on (`@minecraft/server` `2.12.0` + `@minecraft/server-ui` `2.0.0`, `min_engine_version: [1, 26, 70]`, adjustable square Chebyshev border persisted live in `ishiwb:config_v1` — Overworld `24000` / `±12,000`, Nether `3000` / `±1,500` exact 8:1 portal ratio, End disabled by default; idempotent 0-player sleep loops; enforces Survival Operators with Creative/Spectator bypass only; hardened Nether `8:1` arrival clamping, `26.70` Ender Pearl / Chorus Fruit / dismount / End Gateway / `EntityRidingComponent` edge-clip guards, block break/interact, and composable explosions; calm static full-bright `ishiwb:border_wall` diagonal barrier wall; Operator `/wb:gui` with presets & `textField` editor, role-aware `/wb:help`, `/wb:status`, and `wb:*` Enum `/wb:set`, `/wb:center`, `/wb:toggle`) |

## Directory Layout

- `packs/` — All 11 first-party add-on packages (`anti-exploit`, `durability-viewer`, `essentials`, `fast-loading-screen`, `gallium`, `heartbar`, `java-saturation`, `no-grief-creeper`, `spawn-protection`, `torch-offhand`, `world-border`).
- `tools/` — Pure Node.js (`>=20`) verification gate (`verify.mjs`), JSONC parser, strict UTF-8 / control-byte validator (`textHygiene.mjs`), balanced 3-tier vanilla particle & zero-blend flipbook scaler (`particleScaler.mjs`), generic local third-party RP culling overlay patcher (`patch-rp-culling.mjs`), manifest/script/cross-reference checkers, deterministic versioned ZIP packager (`package.mjs`), and changelog-injecting release generator (`release-notes.mjs`).
- `tests/` — Recursive `node:test` suites organized per pack (`tests/anti-exploit/`, `tests/durability-viewer/`, `tests/essentials/`, `tests/fast-loading-screen/`, `tests/gallium/`, `tests/heartbar/`, `tests/java-saturation/`, `tests/no-grief-creeper/`, `tests/spawn-protection/`, `tests/torch-offhand/`, `tests/world-border/`, `tests/tools/`).
- `CHANGELOG.md` — Permanent release changelog (Keep a Changelog format), auto-extracted into `dist/RELEASE_NOTES.md` (`## What's Changed`).
- `dist/` — Generated versioned `.mcpack`, `.mcaddon`, `SHA256SUMS.txt`, and `RELEASE_NOTES.md` artifacts (gitignored; cleaned automatically on rebuild).

## Local Commands

Requires Node.js `>=20` (no `npm install` needed).

```bash
npm run verify                           # Run all 6 verification stages (JSONC, manifests, scripts, xref, tests, packaging)
npm test                                 # Run recursive node:test unit & verifier fixture suite (verify.mjs --tests-only)
npm run package                          # Build 12 versioned dist/*-v*.mcaddon & dist/*-v*.mcpack archives and verify ZIP integrity
npm run release:prepare -- --tag v1.5.1  # Generate dist/SHA256SUMS.txt and dist/RELEASE_NOTES.md (with CHANGELOG.md injection)
```

### Local Third-Party RP Culling Overlay (Gallium)

To enable Gallium `1.3.0` occlusion/pile/crowd culling, humanoid armor `<= 32.0` distance gating, and in-place particle/flipbook scaling alongside an unpacked third-party mob-animation Resource Pack (such as Actions & Stuff or Fresh Animations) without overwriting its models, PBR textures, materials, or animations, generate a personal overlay `.mcpack` locally:

```bash
node tools/patch-rp-culling.mjs \
  --input /path/to/unpacked-third-party-rp \
  --out /path/to/gallium-overlay.mcpack \
  [--subpack <folder_name>] \
  [--report /path/to/report.txt] \
  [--no-attachables] \
  [--no-particles] \
  [--no-flipbooks] \
  [--include-leaves]
```

Stack the generated overlay **above** the third-party Resource Pack (and above Gallium RP) so only the patched `entity/*.json`, `attachables/*.json`, `animations/lease.animation.json`, scaled `particles/**/*.json` and `textures/flipbook_textures.json` (disable via `--no-particles` / `--no-flipbooks`), and optional Gallium fast opaque leaf PNGs (`--include-leaves`, off by default) take precedence while all third-party assets underneath remain intact. A plain-text audit report is written to `<out>.report.txt` by default.

## Releases & Downloads

- **Downloading (1 versioned file per pack + standalone `gallium-visuals` Global Resources):** Grab the latest archives and `SHA256SUMS.txt` from the repository's **GitHub Releases** page (12 versioned archives: `anti-exploit-v1.1.0.mcpack`, `durability-viewer-v1.0.12.mcaddon`, `essentials-v1.2.0.mcpack`, `fast-loading-screen-v1.0.2.mcpack`, `gallium-v1.3.0.mcaddon`, `gallium-visuals-v1.3.0.mcpack`, `heartbar-v0.6.9.mcaddon`, `java-saturation-v1.1.5.mcaddon`, `no-grief-creeper-v1.1.2.mcpack`, `spawn-protection-v1.3.0.mcaddon`, `torch-offhand-v1.3.0.mcpack`, `world-border-v1.1.0.mcaddon`, plus copy-paste BDS `1.26.70.3` `world_behavior_packs.json` and `world_resource_packs.json` snippets). Verify downloads locally with:
  ```bash
  sha256sum -c SHA256SUMS.txt
  ```
- **Android Update Note:** If Android shows `"Duplicate pack detected"` when updating an already-installed add-on, remove the older version in **Settings → Storage** before tapping the new `.mcaddon`/`.mcpack`.
- **Publishing a release:** Push a SemVer tag (`git tag v1.5.1 && git push origin v1.5.1`) or trigger manually from GitHub (**Actions** → **Release Bedrock Add-Ons** → `Run workflow`). The workflow runs `npm run verify`, generates checksums and release notes (including `CHANGELOG.md` extraction) via `npm run release:prepare`, verifies `sha256sum -c SHA256SUMS.txt`, and publishes all 12 archives + `SHA256SUMS.txt` automatically using the built-in `gh` CLI.

## Installing Packs on BDS `1.26.70.3`

1. Run `npm run verify` (or `npm run package`) to generate all **12** versioned archives in `dist/`:
   - Paired add-ons (`.mcaddon` with versioned `<pack>_bp-vX.Y.Z/` & `<pack>_rp-vX.Y.Z/` inner folders and mutual `BP <-> RP` auto-enable): `durability-viewer-v1.0.12.mcaddon`, `gallium-v1.3.0.mcaddon`, `heartbar-v0.6.9.mcaddon`, `java-saturation-v1.1.5.mcaddon`, `spawn-protection-v1.3.0.mcaddon`, `world-border-v1.1.0.mcaddon`.
   - Standalone behavior/resource packs (`.mcpack` with `manifest.json` at ZIP root): `anti-exploit-v1.1.0.mcpack`, `essentials-v1.2.0.mcpack`, `fast-loading-screen-v1.0.2.mcpack`, `gallium-visuals-v1.3.0.mcpack` *(Global Resources only — do not stack with `gallium-v1.3.0.mcaddon` on BDS)*, `no-grief-creeper-v1.1.2.mcpack`, `torch-offhand-v1.3.0.mcpack`.
2. For Bedrock client / Realms, import any desired `dist/*-v*.mcaddon` or `dist/*-v*.mcpack` directly (1 file per pack).
3. For BDS `1.26.70.3`, extract the versioned `<pack>_bp-vX.Y.Z/` folders into `<BDS_ROOT>/behavior_packs/` and `<pack>_rp-vX.Y.Z/` folders into `<BDS_ROOT>/resource_packs/` (remove older versioned folders before extracting updates so BDS does not see duplicate UUIDs), then register the desired Header UUIDs and versions in your world's `world_behavior_packs.json` and `world_resource_packs.json`:
   - **Anti-Exploit (`1.1.0`):** BP `f0efc6d1-e1b9-4005-87d0-f593ead47e32` `[1, 1, 0]`
   - **Durability Viewer (BP `1.0.12` / RP `1.0.12`):** BP `79b58a5a-528b-4d7a-a43a-2fc8e29ef399` `[1, 0, 12]` | RP `f2a1f36c-53ff-42ee-88e3-0a212df4888f` `[1, 0, 12]`
   - **Essentials (`1.2.0`):** BP `b0ecfb93-86dd-4d38-8085-6c5b0829a9d1` `[1, 2, 0]`
   - **Fast Loading Screen (`1.0.2`):** RP `4b9fe4ee-4cbd-4515-be3c-e28131d26028` `[1, 0, 2]`
   - **Gallium (BP `1.3.0` / RP `1.3.0`):** BP `42d2f0cd-f1eb-40d8-a441-e41aa4a54d38` `[1, 3, 0]` | RP `7d697b45-ba43-40a9-b3db-0ee0b87b5b1f` `[1, 3, 0]`
   - **HeartBar (BP `0.6.9` / RP `0.6.9`):** BP `983ebe03-b935-4911-ad9d-ca1b8222ea68` `[0, 6, 9]` | RP `7dbb50a4-abc2-4d44-8c4a-4d6e738895a6` `[0, 6, 9]`
   - **Java Saturation (BP `1.1.5` / RP `1.1.5`):** BP `6d4e8a12-9b7c-4f23-8e5a-c1d94b7f2a08` `[1, 1, 5]` | RP `b7c2e9f4-3a58-4d6e-9c1b-84f2d5a7e603` `[1, 1, 5]`
   - **No Grief Creeper (`1.1.2`):** BP `3f9c2a7b-5e81-4d64-b2c8-7a3f1e09d5b4` `[1, 1, 2]`
   - **Spawn Protection (BP `1.3.0` / RP `1.3.0`):** BP `81ad2f86-e04e-4c50-8e14-399d48144ab9` `[1, 3, 0]` | RP `8c2ac0b2-aaff-4967-be8f-90746662df37` `[1, 3, 0]`
   - **Torch Offhand (`1.3.0`):** BP `3f8a2c7e-5b1d-4e9f-8a6c-2d4f7b9e1c5a` `[1, 3, 0]`
   - **World Border (BP `1.1.0` / RP `1.1.0`):** BP `b763cce8-20c6-4ae7-a0be-da2a3edd3c1c` `[1, 1, 0]` | RP `bc81ce71-74d9-44a0-8d53-f9fd080c35ba` `[1, 1, 0]`
4. Ensure no experimental toggles are enabled — all 11 first-party packs use stable Script APIs only and work cleanly alongside one another (including Vibrant Visuals PBR).

See `CHANGELOG.md` for release history, `GEMINI.md` for full architecture rules, and `PROGRESS.md` for milestone tracking and full module UUIDs.
