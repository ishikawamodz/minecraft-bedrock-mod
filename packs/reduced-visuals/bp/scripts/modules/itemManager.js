// @ts-check
import { ITEM_PACK_CONFIG } from "../config.js";
import {
  attempt,
  createSliceTimer,
  distSq,
  isNearAnyLivePlayer,
  planStackPacking,
  splitAmountIntoStacks,
} from "../lib/util.js";

/**
 * @typedef {import("@minecraft/server").Entity} Entity
 * @typedef {import("@minecraft/server").ItemStack} ItemStack
 * @typedef {import("@minecraft/server").Dimension} Dimension
 * @typedef {{ entity: Entity, dim: Dimension, stack: ItemStack, x: number, y: number, z: number }} Drop
 */

const ITEM_ENTITY = "minecraft:item";

/**
 * 100% lossless, dupe-proof, anti-churn item stack packer.
 * Packs nearby stackable partial drops into full `maxAmount` stacks ONLY when
 * total entity count strictly decreases, clears velocity on newly spawned stacks
 * so they remain seated in hoppers/chutes, and NEVER deletes any item.
 *
 * @param {typeof import("@minecraft/server")} mc
 * @param {import("../config.js").ItemPackConfig} [config]
 * @param {{ clock?: () => number }} [deps]
 */
export function createItemManager(mc, config = ITEM_PACK_CONFIG, deps = {}) {
  const { system, world } = mc;
  const cfg = config;
  const clock = deps.clock ?? Date.now;

  let running = false;
  let timeoutHandle = -1;
  /** @type {number | null} */
  let jobId = null;
  let busy = false;
  let generation = 0;
  let pass = 0;
  const stats = { merged: 0, stacksCreated: 0, lastRunMs: 0 };

  /**
   * Fresh copy of an item entity's ItemStack, or undefined if gone.
   *
   * @param {Entity} entity
   * @returns {ItemStack | undefined}
   */
  function readStack(entity) {
    return attempt(() => (entity && entity.isValid ? entity.getComponent(ITEM_ENTITY)?.itemStack : undefined));
  }

  /**
   * Packs a single compatibility class of stackable drops strictly if entity count
   * decreases. Re-reads stacks and live locations immediately before mutation, skips
   * any drop now within `playerSafeRadius`, counts only actually removed entities,
   * clears velocity on spawned stacks, and rolls back strictly
   * `removedTotal - spawnedAmount` if any spawn throws mid-loop.
   *
   * @param {Drop[]} group
   * @param {import("../lib/util.js").PlayerAnchor[]} anchors
   * @param {number} safeSq
   */
  function packCompatibilityClass(group, anchors, safeSq) {
    /** @type {Array<{ drop: Drop, stack: ItemStack, liveLoc: { x: number, y: number, z: number } }>} */
    const fresh = [];
    for (const drop of group) {
      const stack = readStack(drop.entity);
      if (!stack || stack.maxAmount <= 1 || stack.amount <= 0 || stack.amount >= stack.maxAmount) {
        continue;
      }
      const liveDimId = attempt(() => (drop.entity.isValid ? drop.entity.dimension?.id : undefined));
      if (liveDimId !== undefined && liveDimId !== drop.dim.id) continue;
      const liveLoc = attempt(() => (drop.entity.isValid ? drop.entity.location : undefined));
      if (!liveLoc) continue;
      if (isNearAnyLivePlayer(anchors, drop.dim.id, liveLoc, safeSq)) {
        continue;
      }
      fresh.push({ drop, stack, liveLoc });
    }
    if (fresh.length < 2) return;

    const baseStack = fresh[0].stack;
    /** @type {Array<{ drop: Drop, stack: ItemStack, liveLoc: { x: number, y: number, z: number } }>} */
    const compatible = [fresh[0]];
    for (let i = 1; i < fresh.length; i++) {
      const candidate = fresh[i];
      if (attempt(() => baseStack.isStackableWith(candidate.stack), false)) {
        compatible.push(candidate);
      }
    }
    if (compatible.length < 2) return;

    const plan = planStackPacking(
      compatible.map((entry) => entry.stack.amount),
      baseStack.maxAmount,
    );
    if (!plan) return;

    let removedTotal = 0;
    let removedCount = 0;
    /** @type {ItemStack | null} */
    let templateStack = null;
    /** @type {Dimension | null} */
    let targetDim = null;
    /** @type {{ x: number, y: number, z: number } | null} */
    let spawnLoc = null;

    for (const entry of compatible) {
      const liveLoc = attempt(() => (entry.drop.entity.isValid ? entry.drop.entity.location : undefined)) ?? entry.liveLoc;
      const removedOk = attempt(() => {
        if (!entry.drop.entity.isValid) return false;
        entry.drop.entity.remove();
        return true;
      }, false);
      if (removedOk) {
        removedTotal += entry.stack.amount;
        removedCount += 1;
        if (!templateStack) {
          templateStack = entry.stack;
          targetDim = entry.drop.dim;
          spawnLoc = liveLoc;
        }
      }
    }

    if (removedTotal <= 0 || !templateStack || !targetDim || !spawnLoc) return;

    const outAmounts = splitAmountIntoStacks(removedTotal, templateStack.maxAmount);
    let spawnedAmount = 0;
    let spawnedCount = 0;

    try {
      for (const amt of outAmounts) {
        const outStack = templateStack.clone();
        outStack.amount = amt;
        const spawned = targetDim.spawnItem(outStack, spawnLoc);
        attempt(() => {
          if (spawned && spawned.isValid && typeof spawned.clearVelocity === "function") {
            spawned.clearVelocity();
          }
        });
        spawnedAmount += amt;
        spawnedCount += 1;
      }
      if (removedCount >= 2 && spawnedCount < removedCount) {
        stats.merged += removedCount;
        stats.stacksCreated += spawnedCount;
      }
    } catch {
      const remaining = removedTotal - spawnedAmount;
      if (remaining > 0) {
        const rollbackAmounts = splitAmountIntoStacks(remaining, templateStack.maxAmount);
        for (const amt of rollbackAmounts) {
          const rollbackStack = templateStack.clone();
          rollbackStack.amount = amt;
          attempt(() => {
            const restored = targetDim.spawnItem(rollbackStack, spawnLoc);
            if (restored && restored.isValid && typeof restored.clearVelocity === "function") {
              restored.clearVelocity();
            }
          });
        }
      }
    }
  }

  /**
   * Partitions a spatial cell bucket into exact `isStackableWith` compatibility
   * classes (skipping unstackable and already-full stacks) and packs each class.
   *
   * @param {Drop[]} bucket
   * @param {import("../lib/util.js").PlayerAnchor[]} anchors
   * @param {number} safeSq
   */
  function mergeBucket(bucket, anchors, safeSq) {
    const list = bucket.length > cfg.maxBucket ? bucket.slice(0, cfg.maxBucket) : bucket;
    /** @type {Drop[][]} */
    const classes = [];
    for (let i = 0; i < list.length; i++) {
      const drop = list[i];
      if (drop.stack.maxAmount <= 1 || drop.stack.amount >= drop.stack.maxAmount) continue;
      let placed = false;
      for (let c = 0; c < classes.length; c++) {
        if (attempt(() => classes[c][0].stack.isStackableWith(drop.stack), false)) {
          classes[c].push(drop);
          placed = true;
          break;
        }
      }
      if (!placed) {
        classes.push([drop]);
      }
    }

    for (let c = 0; c < classes.length; c++) {
      if (classes[c].length >= 2) {
        packCompatibilityClass(classes[c], anchors, safeSq);
      }
    }
  }

  /**
   * Schedules the next pass. Strict no-op whenever `!running`.
   *
   * @param {number} ticks
   */
  function scheduleNext(ticks) {
    if (!running) return;
    if (timeoutHandle !== -1) {
      attempt(() => system.clearRun(timeoutHandle));
      timeoutHandle = -1;
    }
    timeoutHandle = system.runTimeout(() => {
      timeoutHandle = -1;
      if (!running) return;
      runNow();
    }, ticks);
  }

  /**
   * @param {number} myGen
   * @returns {Generator<void, void, void>}
   */
  function* job(myGen) {
    const timer = createSliceTimer(clock);
    let nextInterval = cfg.calmIntervalTicks;
    try {
      if (myGen !== generation) return;

      const players = attempt(() => world.getAllPlayers(), []);
      if (players.length === 0) return;

      /** @type {import("../lib/util.js").PlayerAnchor[]} */
      const anchors = [];
      for (const p of players) {
        if (!p || !attempt(() => p.isValid, false)) continue;
        const dim = attempt(() => p.dimension);
        const loc = attempt(() => p.location);
        if (dim && loc) anchors.push({ player: p, dim, loc });
      }
      if (anchors.length === 0) return;

      // 1) Collect unique nearby item entities without reading stacks/locations yet.
      const seen = new Set();
      /** @type {Array<{ id: string, entity: Entity, dim: Dimension }>} */
      const uniqueEntities = [];
      let ops = 0;
      for (const a of anchors) {
        const found = attempt(
          () => a.dim.getEntities({ type: ITEM_ENTITY, location: a.loc, maxDistance: cfg.scanRadius }),
          [],
        );
        for (const entity of found) {
          if (!entity || !attempt(() => entity.isValid, false)) continue;
          const id = attempt(() => entity.id, "");
          if (!id || seen.has(id)) continue;
          seen.add(id);
          uniqueEntities.push({ id, entity, dim: a.dim });
          if (++ops % cfg.sliceSize === 0) {
            timer.pause();
            yield;
            timer.resume();
            if (myGen !== generation) return;
          }
        }
      }

      if (uniqueEntities.length >= cfg.busyThreshold) {
        nextInterval = cfg.busyIntervalTicks;
      }

      if (uniqueEntities.length < cfg.minItems) return;

      // 2) Bucket partial stacks outside playerSafeRadius into alternating spatial cells.
      const cell = cfg.cellSize;
      const offset = (pass++ % 2) * (cell / 2);
      const safeSq = cfg.playerSafeRadius * cfg.playerSafeRadius;
      /** @type {Map<string, Drop[]>} */
      const buckets = new Map();

      for (const entry of uniqueEntities) {
        const stack = readStack(entry.entity);
        if (stack && stack.maxAmount > 1 && stack.amount > 0 && stack.amount < stack.maxAmount) {
          const loc = attempt(() => (entry.entity.isValid ? entry.entity.location : undefined));
          if (loc) {
            let nearPlayer = false;
            for (let i = 0; i < anchors.length; i++) {
              const a = anchors[i];
              if (a.dim.id === entry.dim.id && distSq(a.loc, loc) <= safeSq) {
                nearPlayer = true;
                break;
              }
            }
            if (!nearPlayer) {
              const key = `${entry.dim.id}|${stack.typeId}|${Math.floor((loc.x + offset) / cell)}|${Math.floor((loc.y + offset) / cell)}|${Math.floor((loc.z + offset) / cell)}`;
              const drop = {
                entity: entry.entity,
                dim: entry.dim,
                stack,
                x: loc.x,
                y: loc.y,
                z: loc.z,
              };
              const list = buckets.get(key);
              if (list) list.push(drop);
              else buckets.set(key, [drop]);
            }
          }
        }
        if (++ops % cfg.sliceSize === 0) {
          timer.pause();
          yield;
          timer.resume();
          if (myGen !== generation) return;
        }
      }

      // 3) Pack each cell bucket with >= 2 partial drops.
      for (const bucket of buckets.values()) {
        if (bucket.length >= 2) {
          mergeBucket(bucket, anchors, safeSq);
        }
        if (++ops % cfg.sliceSize === 0) {
          timer.pause();
          yield;
          timer.resume();
          if (myGen !== generation) return;
        }
      }
    } finally {
      busy = false;
      jobId = null;
      stats.lastRunMs = Math.round(timer.stop());
      if (running && myGen === generation) {
        scheduleNext(nextInterval);
      }
    }
  }

  function runNow() {
    if (busy) return;
    const players = attempt(() => world.getAllPlayers(), []);
    if (players.length === 0) {
      scheduleNext(cfg.calmIntervalTicks);
      return;
    }
    busy = true;
    const myGen = generation;
    const id = system.runJob(job(myGen));
    if (busy && myGen === generation) {
      jobId = id;
    }
  }

  function stop() {
    running = false;
    generation += 1;
    if (timeoutHandle !== -1) {
      attempt(() => system.clearRun(timeoutHandle));
      timeoutHandle = -1;
    }
    if (jobId !== null) {
      attempt(() => system.clearJob(jobId));
      jobId = null;
    }
    busy = false;
  }

  function start() {
    stop();
    running = true;
    scheduleNext(cfg.calmIntervalTicks);
  }

  return {
    stats,
    start,
    stop,
    runNow,
  };
}
