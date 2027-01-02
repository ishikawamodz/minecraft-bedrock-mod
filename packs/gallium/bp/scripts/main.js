/**
 * Gallium (`ishiga:`) — Unified Single-Scheduler Bedrock 26.70 Optimizer.
 *
 * Combines:
 * - Event-driven clearer fog stack (`ishiga:clearer_overworld/nether/end`)
 * - Dupe-proof lossless item stack-packing & zero-loss XP orb clumping
 * - Occlusion-lease entity culling + farm pile culling (`FACES = 12`)
 * - Vanilla-safe lag-machine circuit breakers & `/ga:*` Op diagnostics
 *
 * Uses ONE shared 1-tick scheduler with an O(1) 0-player idle guard.
 */

import * as mc from "@minecraft/server";
import {
  ITEM_PACK_CONFIG,
  LEGACY_BASE_RTS_PROPERTY,
  LEGACY_PRESET_PROPERTY,
  SWEEP_INTERVAL_TICKS,
  TPS_SAMPLE_TICKS,
  XP_CLUMP_CONFIG,
} from "./core/config.js";
import { attempt } from "./core/stackUtil.js";
import { registerGalliumCommands } from "./runtime/commands.js";
import { OcclusionEngine } from "./runtime/cullingEngine.js";
import { createFogManager } from "./runtime/fogManager.js";
import {
  SWEEP_PHASES,
  runPeriodicSweep,
  subscribeGuardEvents,
} from "./runtime/guardsRuntime.js";
import { createItemManager } from "./runtime/itemManager.js";
import { GalliumStore } from "./runtime/stateStore.js";
import { createXpClumper } from "./runtime/xpClumper.js";

const { system, world } = mc;

export function restoreLegacySettings(targetWorld) {
  const savedBase = attempt(() => targetWorld.getDynamicProperty(LEGACY_BASE_RTS_PROPERTY), undefined);
  if (typeof savedBase === "number" && Number.isFinite(savedBase)) {
    attempt(() => {
      if (targetWorld.gameRules.randomTickSpeed !== savedBase) {
        targetWorld.gameRules.randomTickSpeed = savedBase;
      }
    });
    attempt(() => targetWorld.setDynamicProperty(LEGACY_BASE_RTS_PROPERTY, undefined));
  }
  const savedPreset = attempt(() => targetWorld.getDynamicProperty(LEGACY_PRESET_PROPERTY), undefined);
  if (savedPreset !== undefined) {
    attempt(() => targetWorld.setDynamicProperty(LEGACY_PRESET_PROPERTY, undefined));
  }
}

const store = new GalliumStore();
const cullingEngine = new OcclusionEngine();
const fogManager = createFogManager(mc);
const itemManager = createItemManager(mc, ITEM_PACK_CONFIG);
const xpClumper = createXpClumper(mc, XP_CLUMP_CONFIG);

let schedulerStarted = false;

// Register /ga:tps, /ga:help, /ga:gui, /ga:status, /ga:hotspots, /ga:toggle, /ga:culling, /ga:crowd during startup
system.beforeEvents.startup.subscribe((startupEvent) => {
  registerGalliumCommands(startupEvent, store, cullingEngine, {
    fogManager,
    xpClumper,
  });
});

// Start event-driven subsystems and ONE unified 1-tick scheduler on worldLoad
world.afterEvents.worldLoad.subscribe(() => {
  if (schedulerStarted) {
    return;
  }
  schedulerStarted = true;

  restoreLegacySettings(world);
  store.loadFromWorld();
  store.subscribeLifecycle();
  fogManager.setEnabled(store.isSubsystemEnabled("fog"));
  cullingEngine.setEnabled(store.isSubsystemEnabled("culling"));
  cullingEngine.setCrowdCap(store.getCrowdCap());
  fogManager.start();
  subscribeGuardEvents(store);
  cullingEngine.subscribeEvents();

  const phaseIntervalTicks = Math.max(1, Math.floor(SWEEP_INTERVAL_TICKS / SWEEP_PHASES.length));
  let phaseIndex = 0;

  system.runInterval(() => {
    const now = system.currentTick;

    // 1. Lightweight 20-tick rolling TPS/MSPT sample (always active)
    if (now % TPS_SAMPLE_TICKS === 0) {
      store.tpsTracker.recordSample(Date.now());
    }

    // 2. Shared O(1) 0-player idle guard across all active subsystems
    let players;
    try {
      players = world.getPlayers();
    } catch {
      return;
    }
    if (!players || players.length === 0) {
      cullingEngine.resetIdleWindow();
      xpClumper.resetIdle();
      return;
    }

    // 3. Occlusion-lease + farm pile + opt-in crowd cap culling (adaptive Helio-G99 [12, 48] rays/tick)
    if (store.isSubsystemEnabled("culling")) {
      cullingEngine.tick(players, now);
    }

    // 4. Lossless item stack-packer & zero-loss XP clumper (sliced jobs on adaptive cadence)
    if (store.isSubsystemEnabled("items")) {
      itemManager.tryTick(players, now);
    }
    if (store.isSubsystemEnabled("xp")) {
      xpClumper.tryTick(players, now);
    }

    // 5. Staggered 100-tick lag-machine guard sweeps (projectiles, vehicles, falling_blocks)
    if (now % phaseIntervalTicks === 0) {
      const phase = SWEEP_PHASES[phaseIndex];
      phaseIndex = (phaseIndex + 1) % SWEEP_PHASES.length;
      runPeriodicSweep(store, phase, players);
    }
  }, 1);
});
