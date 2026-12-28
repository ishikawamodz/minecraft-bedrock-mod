# minecraft-bedrock-mod

13-pack first-party Minecraft: Bedrock Edition `26.70` / BDS `1.26.70.3` add-on monorepo by `ishikawamodz` — built for Android mobile clients, Vibrant Visuals compatibility (`"capabilities": ["pbr"]`), and stable `@minecraft/server` `2.0.0`/`2.1.0`/`2.6.0`/`2.12.0` Script APIs with zero `@minecraft/server-ui`, zero beta flags, zero `script_eval`, and zero npm dependencies.

## First-Party Packs

| Pack | Archive | Versions | Description |
| --- | --- | --- | --- |
| `packs/anti-exploit/` | `anti-exploit-v1.0.0.mcpack` | BP `1.0.0` | Standalone pure-BP public Realm & BDS `26.70` exploit protection (`ishiae:`, `@minecraft/server` `2.12.0`; 9 toggleable modules covering CBEs + 2-tick beehive guard, illegal items + `ItemBookComponent` `<= 256`-char / `<= 768`B / `<= 50`-page & lectern crasher guard, `26.70` bundle dupes with per-admin allowlist, hacked effects, world bounds + 160-tick portal-trap escape, unbreakables + Nuker + 3-way tall-plant/pitcher-plant + world-height dispenser + dripleaf-portal cloners, gamemode guard, optional `hopper_loop` OFF by default, watchdog/namespoof, O(1) `> 12`/tick JNI packet cap, re-entrancy lock, persistent offline-Op incident queue, and `/ae:status`, `/ae:toggle`, `/ae:alerts`, `/ae:bundlebypass`) |
| `packs/better-chat/` | `better-chat-v1.0.1.mcpack` | RP `1.0.1` | Standalone Vibrant Visuals PBR smooth animated bottom-left HUD chat overlay (surgical `ui/hud_screen.json`, namespaced `ui/better_chat/chat_hud.json`, 9-slice `textures/better_chat/white`, stacks conflict-free with `durability-viewer` and `java-saturation`) |
| `packs/durability-viewer/` | `durability-viewer-v1.0.1.mcpack` | RP `1.0.1` | Standalone Vibrant Visuals PBR live hotbar durability HUD with item icon and color-coded wear indicator (surgical `ui/hud_screen.json`, namespaced `ui/durability_viewer/durability_hud.json`, 9-slice `textures/durability_viewer/rounded`, stacks conflict-free with `better-chat` and `java-saturation`) |
| `packs/entity-culling/` | `entity-culling-v1.0.0.mcaddon` | BP `1.0.0` / RP `1.0.0` | Paired Vibrant Visuals PBR vanilla-safe Helio-G99 occlusion-lease entity culling and attachable LOD add-on (`ishiec:`, co-authored with `TheDemonTuan`; 93 non-boss vanilla client entities, 92 `motions.json` controllers, 55 LOD-gated attachables, zero player/boss overrides, adaptive `[12, 48]` ray/tick budget, 3-step transparent ray cap, O(1) 0-player idle, and `ishiec:hold` cutscene hook) |
| `packs/fast-loading-screen/` | `fast-loading-screen-v1.0.2.mcpack` | RP `1.0.2` | Instant synced standalone Vibrant Visuals PBR loading screen pack (surgical `ui/progress_screen.json` setting `load_screen_immediately: true` on strictly the 4 terrain/dimension loading screens so the real vanilla progress bar stays visible and synced with no blank overlay, while preserving `world_saving_progress_screen`, modal dialogs, HUD input, and End Credits) |
| `packs/heartbar/` | `heartbar-v0.6.6.mcaddon` | BP `0.6.6` / RP `0.6.6` | Floating Health Bar with server-side LOS-culled 32-block wall-occluded mob billboards (2-scan pillar grace, fail-closed unloaded-chunk culling, Villager News 1.1 ghost villager & `inanimate` exclusion, 20-mob cap, 5 Hz stationary backoff, cached player `headLocation` snapshot) and floating `-health`/`+health` particle popups |
| `packs/no-grief-creeper/` | `no-grief-creeper-v1.1.2.mcpack` | BP `1.1.2` | Event-driven No Grief Creeper behavior pack (preserves damage and knockback with zero block grief, safely handles exploding invalid creepers) |
| `packs/java-saturation/` | `java-saturation-v1.1.4.mcaddon` | BP `1.1.4` / RP `1.1.4` | Java-style Saturation HUD and 2-tick regeneration state machine with Vibrant Visuals PBR support, empty-server early exit, 40-tick difficulty caching, and event-cached gameMode checks |
| `packs/reduced-visuals/` | `reduced-visuals-v10.7.3.mcaddon` | BP `10.7.3` / RP `10.7.3` | 100% pure-vanilla plug-and-play FPS & entity optimization pack (zero UI/mob-caps; dupe-proof lossless item stack-packing, zero-loss native XP orb clumping, 0-MSPT event-driven clearer Overworld/Nether/End fog stack via 3 custom `ishirv:*` RP fogs, 14 opaque fast leaf textures, 83 official `1.26.70.3` flipbooks slowed 2.5x with zero-blend heavy tiles, and 181 balanced 3-tier vanilla `1.26.70.3` particle overrides with 75% Tier 1/Tier 2 cut, probabilistic fractional rounding, floorless slow steady rates, and capped heavy manual pools) |
| `packs/server-optimizer/` | `server-optimizer-v1.0.0.mcpack` | BP `1.0.0` | Standalone pure-BP vanilla-safe lag-machine circuit breakers and `/opt:*` diagnostics (`ishiopt:`, `@minecraft/server` `2.6.0`; rolling TPS/MSPT tracker, event-driven runaway piston breaker at `>= 180`/40t with lossless `air destroy`, explosion cascade throttle `> 10`/20t, O(1) 0-player idle 100-tick sweeps for stuck projectiles `> 40`, 1x1 plain empty vehicles `> 24`, and falling-block spikes `> 64`, 30s Op alert cooldown, plus `/opt:tps`, `/opt:status`, `/opt:hotspots`, `/opt:toggle`) |
| `packs/spawn-protection/` | `spawn-protection-v1.1.3.mcaddon` | BP `1.1.3` / RP `1.1.3` | Paired Vibrant Visuals PBR no-cheats Spawn Protection add-on (`@minecraft/server` `2.6.0`, configurable per-dimension safe zones, case-insensitive Adventure Mode enforcement + default-deny cross-border block interaction guard allowing empty-hand terrain taps, anti-grief & bidirectional PvP protection, hostile mob removal with Operator-safe empty-zone early-exit, demand-driven 20s global spawn-buff loop with instant 30s entry buffs / 20s bounce throttle / milk-missing bypass / `<= 420`-tick refresh, 3-phase `\u00a7`-colored hotbar HUD, 4s/6s staggered 2-part join guide, high-visibility 28-block 3-row `ishisp:border_marker` RP wall + vanilla fallback with empty-border early-exit, bounded `<= 400`-read local Nether-safe `/sp:unstuck`, ocean-safe `/sp:spawn`, and chunk-safe `/sp:rtp`) |
| `packs/torch-offhand/` | `torch-offhand-v1.2.3.mcpack` | BP `1.2.3` | Pure Mainhand & Offhand Dynamic Light behavior pack (39 light items, multiplayer-safe `LightRegistry`, persistent unloaded-chunk ghost-light cleanup, reused target block placement, cached height ranges/spectator checks, zero-spread hot-path polling, zero crouch-swap interference) |
| `packs/world-border/` | `world-border-v1.0.1.mcaddon` | BP `1.0.1` / RP `1.0.1` | Paired Vibrant Visuals PBR Java-style World Border add-on (`@minecraft/server` `2.6.0`, adjustable square Chebyshev border persisted live in `ishiwb:config_v1` — Overworld `24000` / `±12,000`, Nether `3000` / `±1,500` exact 8:1 portal ratio, End disabled by default; enforces Survival Operators with Creative/Spectator bypass only; hard clamping across movement, Elytra, Ender Pearls, ridden mounts/boats, portals, block break/interact, and explosions; full-bright `ishiwb:border_wall` diagonal barrier wall + vanilla fallback with O(1) early-exit; `/wb:status`, `/wb:set`, `/wb:center`, `/wb:toggle`) |

## Directory Layout

- `packs/` — All 13 first-party add-on packages (`anti-exploit`, `better-chat`, `durability-viewer`, `entity-culling`, `fast-loading-screen`, `heartbar`, `java-saturation`, `no-grief-creeper`, `reduced-visuals`, `server-optimizer`, `spawn-protection`, `torch-offhand`, `world-border`).
- `tools/` — Pure Node.js (`>=20`) verification gate (`verify.mjs`), JSONC parser, strict UTF-8 / control-byte validator (`textHygiene.mjs`), balanced 3-tier vanilla particle & zero-blend flipbook scaler (`particleScaler.mjs`), manifest/script/cross-reference checkers, deterministic versioned ZIP packager (`package.mjs`), and changelog-injecting release generator (`release-notes.mjs`).
- `tests/` — Recursive `node:test` suites organized per pack (`tests/anti-exploit/`, `tests/better-chat/`, `tests/durability-viewer/`, `tests/entity-culling/`, `tests/fast-loading-screen/`, `tests/heartbar/`, `tests/java-saturation/`, `tests/no-grief-creeper/`, `tests/reduced-visuals/`, `tests/server-optimizer/`, `tests/spawn-protection/`, `tests/torch-offhand/`, `tests/world-border/`, `tests/tools/`).
- `CHANGELOG.md` — Permanent release changelog (Keep a Changelog format), auto-extracted into `dist/RELEASE_NOTES.md` (`## What's Changed`).
- `dist/` — Generated versioned `.mcpack`, `.mcaddon`, `SHA256SUMS.txt`, and `RELEASE_NOTES.md` artifacts (gitignored; cleaned automatically on rebuild).

## Local Commands

Requires Node.js `>=20` (no `npm install` needed).

```bash
npm run verify                           # Run all 6 verification stages (JSONC, manifests, scripts, xref, tests, packaging)
npm test                                 # Run recursive node:test unit & verifier fixture suite (verify.mjs --tests-only)
npm run package                          # Build 13 versioned dist/*-v*.mcaddon & dist/*-v*.mcpack archives and verify ZIP integrity
npm run release:prepare -- --tag v1.3.0  # Generate dist/SHA256SUMS.txt and dist/RELEASE_NOTES.md (with CHANGELOG.md injection)
```

## Releases & Downloads

- **Downloading (1 versioned file per pack):** Grab the latest archives and `SHA256SUMS.txt` from the repository's **GitHub Releases** page (13 versioned pack archives: `anti-exploit-v1.0.0.mcpack`, `better-chat-v1.0.1.mcpack`, `durability-viewer-v1.0.1.mcpack`, `entity-culling-v1.0.0.mcaddon`, `fast-loading-screen-v1.0.2.mcpack`, `heartbar-v0.6.6.mcaddon`, `java-saturation-v1.1.4.mcaddon`, `no-grief-creeper-v1.1.2.mcpack`, `reduced-visuals-v10.7.3.mcaddon`, `server-optimizer-v1.0.0.mcpack`, `spawn-protection-v1.1.3.mcaddon`, `torch-offhand-v1.2.3.mcpack`, `world-border-v1.0.1.mcaddon`, plus copy-paste BDS `1.26.70.3` `world_behavior_packs.json` and `world_resource_packs.json` snippets). Verify downloads locally with:
  ```bash
  sha256sum -c SHA256SUMS.txt
  ```
- **Android Update Note:** If Android shows `"Duplicate pack detected"` when updating an already-installed add-on, remove the older version in **Settings → Storage** before tapping the new `.mcaddon`/`.mcpack`.
- **Publishing a release:** Push a SemVer tag (`git tag v1.3.0 && git push origin v1.3.0`) or trigger manually from GitHub (**Actions** → **Release Bedrock Add-Ons** → `Run workflow`). The workflow runs `npm run verify`, generates checksums and release notes (including `CHANGELOG.md` extraction) via `npm run release:prepare`, verifies `sha256sum -c SHA256SUMS.txt`, and publishes all 13 archives + `SHA256SUMS.txt` automatically using the built-in `gh` CLI.

## Installing Packs on BDS `1.26.70.3`

1. Run `npm run verify` (or `npm run package`) to generate all **13** versioned archives in `dist/`:
   - Paired add-ons (`.mcaddon` with versioned `<pack>_bp-vX.Y.Z/` & `<pack>_rp-vX.Y.Z/` inner folders): `entity-culling-v1.0.0.mcaddon`, `heartbar-v0.6.6.mcaddon`, `java-saturation-v1.1.4.mcaddon`, `reduced-visuals-v10.7.3.mcaddon`, `spawn-protection-v1.1.3.mcaddon`, `world-border-v1.0.1.mcaddon`.
   - Standalone behavior/resource packs (`.mcpack` with `manifest.json` at ZIP root): `anti-exploit-v1.0.0.mcpack`, `better-chat-v1.0.1.mcpack`, `durability-viewer-v1.0.1.mcpack`, `fast-loading-screen-v1.0.2.mcpack`, `no-grief-creeper-v1.1.2.mcpack`, `server-optimizer-v1.0.0.mcpack`, `torch-offhand-v1.2.3.mcpack`.
2. For Bedrock client / Realms, import any desired `dist/*-v*.mcaddon` or `dist/*-v*.mcpack` directly (1 file per pack).
3. For BDS `1.26.70.3`, extract the versioned `<pack>_bp-vX.Y.Z/` folders into `<BDS_ROOT>/behavior_packs/` and `<pack>_rp-vX.Y.Z/` folders into `<BDS_ROOT>/resource_packs/` (remove older versioned folders before extracting updates so BDS does not see duplicate UUIDs), then register the desired Header UUIDs and versions in your world's `world_behavior_packs.json` and `world_resource_packs.json`:
   - **Anti-Exploit (`1.0.0`):** BP `f0efc6d1-e1b9-4005-87d0-f593ead47e32` `[1, 0, 0]`
   - **Better Chat (`1.0.1`):** RP `5d72a16e-f5e0-4182-9c2b-28abe2d4cfbd` `[1, 0, 1]`
   - **Durability Viewer (`1.0.1`):** RP `f2a1f36c-53ff-42ee-88e3-0a212df4888f` `[1, 0, 1]`
   - **Entity Culling (BP `1.0.0` / RP `1.0.0`):** BP `4b94719f-1863-458e-a70d-c5040cf36b21` `[1, 0, 0]` | RP `9b6c2619-7b07-4bfc-bed7-244e016421b3` `[1, 0, 0]`
   - **Fast Loading Screen (`1.0.2`):** RP `4b9fe4ee-4cbd-4515-be3c-e28131d26028` `[1, 0, 2]`
   - **HeartBar (BP `0.6.6` / RP `0.6.6`):** BP `983ebe03-b935-4911-ad9d-ca1b8222ea68` `[0, 6, 6]` | RP `7dbb50a4-abc2-4d44-8c4a-4d6e738895a6` `[0, 6, 6]`
   - **Java Saturation (BP `1.1.4` / RP `1.1.4`):** BP `6d4e8a12-9b7c-4f23-8e5a-c1d94b7f2a08` `[1, 1, 4]` | RP `b7c2e9f4-3a58-4d6e-9c1b-84f2d5a7e603` `[1, 1, 4]`
   - **No Grief Creeper (`1.1.2`):** BP `3f9c2a7b-5e81-4d64-b2c8-7a3f1e09d5b4` `[1, 1, 2]`
   - **Reduced Visuals (BP `10.7.3` / RP `10.7.3`):** BP `20d19cbc-5ae2-4eab-8053-a08cd9a689d3` `[10, 7, 3]` | RP `d94c08d0-020c-4110-b5f3-73de83ca8047` `[10, 7, 3]`
   - **Server Optimizer (`1.0.0`):** BP `e5dfde57-f8ea-48b4-9261-e22fa0fc0a55` `[1, 0, 0]`
   - **Spawn Protection (BP `1.1.3` / RP `1.1.3`):** BP `81ad2f86-e04e-4c50-8e14-399d48144ab9` `[1, 1, 3]` | RP `8c2ac0b2-aaff-4967-be8f-90746662df37` `[1, 1, 3]`
   - **Torch Offhand (`1.2.3`):** BP `3f8a2c7e-5b1d-4e9f-8a6c-2d4f7b9e1c5a` `[1, 2, 3]`
   - **World Border (BP `1.0.1` / RP `1.0.1`):** BP `b763cce8-20c6-4ae7-a0be-da2a3edd3c1c` `[1, 0, 1]` | RP `bc81ce71-74d9-44a0-8d53-f9fd080c35ba` `[1, 0, 1]`
4. Ensure no experimental toggles are enabled — all 13 first-party packs use stable Script APIs only and work cleanly alongside one another (including Vibrant Visuals PBR).

See `CHANGELOG.md` for release history, `GEMINI.md` for full architecture rules, and `PROGRESS.md` for milestone tracking and full module UUIDs.
