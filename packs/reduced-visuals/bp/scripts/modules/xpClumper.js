// @ts-check
import { XP_CLUMP_CONFIG } from "../config.js";
import {
  attempt,
  createSliceTimer,
  distSq,
  isNearAnyLivePlayer,
  planXpCellClumps,
} from "../lib/util.js";

/**
 * @typedef {import("@minecraft/server").Entity} Entity
 * @typedef {import("@minecraft/server").Dimension} Dimension
 * @typedef {{
 *   id: string,
 *   entity: Entity,
 *   dim: Dimension,
 *   x: number,
 *   y: number,
 *   z: number,
 *   lastClumpedTick?: number,
 * }} XpOrbEntry
 */

const XP_ORB_ENTITY = "minecraft:xp_orb";

/**
 * Zero-loss native XP orb clumper.
 * Teleports clustered `minecraft:xp_orb` entities outside an 8-block player
 * attraction radius onto a shared centroid-nearest anchor orb so Bedrock's
 * native C++ engine merges them with 0% XP loss. NEVER deletes any XP orb.
 *
 * @param {typeof import("@minecraft/server")} mc
 * @param {import("../config.js").XpClumpConfig} [config]
 * @param {{ clock?: () => number }} [deps]
 */
export function createXpClumper(mc, config = XP_CLUMP_CONFIG, deps = {}) {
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
  /** @type {Map<string, number>} */
  const lastClumpedTick = new Map();
  const stats = { clumped: 0, lastRunMs: 0 };

  /**
   * Schedules the next clumping pass. Strict no-op whenever `!running`.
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
      if (players.length === 0) {
        if (lastClumpedTick.size > 0) lastClumpedTick.clear();
        return;
      }

      /** @type {import("../lib/util.js").PlayerAnchor[]} */
      const anchors = [];
      for (const p of players) {
        if (!p || !attempt(() => p.isValid, false)) continue;
        const dim = attempt(() => p.dimension);
        const loc = attempt(() => p.location);
        if (dim && loc) anchors.push({ player: p, dim, loc });
      }
      if (anchors.length === 0) {
        if (lastClumpedTick.size > 0) lastClumpedTick.clear();
        return;
      }

      const now = system.currentTick;

      // 1) Collect unique XP orbs around valid players, sliced by sliceSize.
      const seen = new Set();
      /** @type {Array<{ id: string, entity: Entity, dim: Dimension }>} */
      const uniqueOrbs = [];
      let ops = 0;
      for (const a of anchors) {
        const found = attempt(
          () => a.dim.getEntities({ type: XP_ORB_ENTITY, location: a.loc, maxDistance: cfg.scanRadius }),
          [],
        );
        for (const entity of found) {
          if (!entity || !attempt(() => entity.isValid, false)) continue;
          const id = attempt(() => entity.id, "");
          if (!id || seen.has(id)) continue;
          seen.add(id);
          uniqueOrbs.push({ id, entity, dim: a.dim });
          if (++ops % cfg.sliceSize === 0) {
            timer.pause();
            yield;
            timer.resume();
            if (myGen !== generation) return;
          }
        }
      }

      // Prune cooldown entries for orbs no longer present.
      for (const id of lastClumpedTick.keys()) {
        if (!seen.has(id)) {
          lastClumpedTick.delete(id);
        }
      }

      if (uniqueOrbs.length >= cfg.busyThreshold) {
        nextInterval = cfg.busyIntervalTicks;
      }

      if (uniqueOrbs.length < cfg.minOrbs) return;

      // 2) Bucket orbs outside the 8-block player attraction radius into spatial cells.
      const cell = cfg.cellSize;
      const offset = (pass++ % 2) * (cell / 2);
      const safeSq = cfg.playerSafeRadius * cfg.playerSafeRadius;
      /** @type {Map<string, XpOrbEntry[]>} */
      const buckets = new Map();

      for (const entry of uniqueOrbs) {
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
            const key = `${entry.dim.id}|${Math.floor((loc.x + offset) / cell)}|${Math.floor((loc.y + offset) / cell)}|${Math.floor((loc.z + offset) / cell)}`;
            /** @type {XpOrbEntry} */
            const sample = {
              id: entry.id,
              entity: entry.entity,
              dim: entry.dim,
              x: loc.x,
              y: loc.y,
              z: loc.z,
              lastClumpedTick: lastClumpedTick.get(entry.id),
            };
            const list = buckets.get(key);
            if (list) list.push(sample);
            else buckets.set(key, [sample]);
          }
        }
        if (++ops % cfg.sliceSize === 0) {
          timer.pause();
          yield;
          timer.resume();
          if (myGen !== generation) return;
        }
      }

      // 3) Plan and execute centroid-anchor teleports up to maxMovedPerPass.
      const minSq = cfg.minClumpDistance * cfg.minClumpDistance;
      const maxSq = cfg.maxClumpDistance * cfg.maxClumpDistance;
      let movedThisPass = 0;
      for (const bucket of buckets.values()) {
        if (movedThisPass >= cfg.maxMovedPerPass) break;
        if (bucket.length < 2) continue;

        const slice = bucket.length > cfg.maxBucket ? bucket.slice(0, cfg.maxBucket) : bucket;
        const plan = planXpCellClumps(slice, {
          nowTick: now,
          cooldownTicks: cfg.cooldownTicks,
          minClumpDistance: cfg.minClumpDistance,
          maxClumpDistance: cfg.maxClumpDistance,
        });
        if (!plan) continue;

        const anchorEntity = plan.anchor.entity;
        const anchorLoc = attempt(() => (anchorEntity.isValid ? anchorEntity.location : undefined));
        if (!anchorLoc) continue;
        if (!attempt(() => anchorEntity.dimension.id === plan.anchor.dim.id, false)) continue;

        if (isNearAnyLivePlayer(anchors, plan.anchor.dim.id, anchorLoc, safeSq)) continue;

        for (const mover of plan.movers) {
          if (movedThisPass >= cfg.maxMovedPerPass) break;
          const moverLoc = attempt(() => (mover.entity.isValid ? mover.entity.location : undefined));
          if (!moverLoc) continue;
          if (!attempt(() => mover.entity.dimension.id === plan.anchor.dim.id, false)) continue;
          if (isNearAnyLivePlayer(anchors, mover.dim.id, moverLoc, safeSq)) continue;

          const liveDistSq = distSq(moverLoc, anchorLoc);
          if (liveDistSq <= minSq || liveDistSq > maxSq) continue;

          const moved = attempt(() => {
            if (!mover.entity.isValid || !anchorEntity.isValid) return false;
            if (anchorEntity.dimension.id !== plan.anchor.dim.id) return false;
            if (mover.entity.dimension.id !== plan.anchor.dim.id) return false;
            mover.entity.teleport(anchorLoc);
            return true;
          }, false);
          if (moved) {
            movedThisPass += 1;
            stats.clumped += 1;
            lastClumpedTick.set(mover.id, now);
            lastClumpedTick.set(plan.anchor.id, now);
          }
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
      if (lastClumpedTick.size > 0) lastClumpedTick.clear();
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
    lastClumpedTick.clear();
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
