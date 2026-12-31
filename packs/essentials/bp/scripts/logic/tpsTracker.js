/**
 * Ring-buffer TPS and MSPT tracker computing rolling 20-tick and 100-tick
 * server performance metrics (TPS clamped to [0.0, 20.0]).
 *
 * Pure ESM module (zero @minecraft/server imports).
 */

export const MAX_TPS = 20.0;
export const NOMINAL_MSPT = 50.0;

/**
 * Rolling tick timestamp ring buffer.
 */
export class TpsTracker {
  /**
   * @param {number} [maxIntervals=100]
   */
  constructor(maxIntervals = 100) {
    this.capacity = Math.max(21, Math.trunc(maxIntervals) + 1);
    /** @type {number[]} */
    this.ring = new Array(this.capacity).fill(0);
    this.head = 0;
    this.count = 0;
  }

  /**
   * Records a tick timestamp in milliseconds.
   *
   * @param {number} nowMs
   */
  recordTick(nowMs) {
    if (!Number.isFinite(nowMs)) {
      return;
    }
    this.ring[this.head] = nowMs;
    this.head = (this.head + 1) % this.capacity;
    if (this.count < this.capacity) {
      this.count += 1;
    }
  }

  /**
   * Reads the timestamp `ago` ticks back (`0` = most recent recorded tick).
   *
   * @param {number} ago
   * @returns {number}
   */
  getSample(ago) {
    const idx = (this.head - 1 - ago + this.capacity * 2) % this.capacity;
    return this.ring[idx];
  }

  /**
   * Computes rolling TPS and average MSPT over up to `windowIntervals` ticks.
   *
   * @param {number} windowIntervals
   * @returns {{ tps: number, mspt: number, intervals: number }}
   */
  computeWindow(windowIntervals) {
    const available = Math.max(0, this.count - 1);
    const intervals = Math.min(available, Math.max(1, Math.trunc(windowIntervals)));
    if (intervals <= 0) {
      return { tps: MAX_TPS, mspt: NOMINAL_MSPT, intervals: 0 };
    }

    const newest = this.getSample(0);
    const oldest = this.getSample(intervals);
    const elapsedMs = newest - oldest;

    if (!Number.isFinite(elapsedMs) || elapsedMs <= 0) {
      return { tps: MAX_TPS, mspt: 0.0, intervals };
    }

    const mspt = elapsedMs / intervals;
    const rawTps = (intervals * 1000) / elapsedMs;
    const tps = Math.max(0.0, Math.min(MAX_TPS, rawTps));

    return { tps, mspt, intervals };
  }

  /**
   * Returns rolling 20-tick and 100-tick TPS plus average MSPT (from 20-tick window).
   *
   * @returns {{ tps20: number, tps100: number, mspt: number, samples: number }}
   */
  getMetrics() {
    const w20 = this.computeWindow(20);
    const w100 = this.computeWindow(100);
    return {
      tps20: Math.round(w20.tps * 100) / 100,
      tps100: Math.round(w100.tps * 100) / 100,
      mspt: Math.round(w20.mspt * 100) / 100,
      samples: Math.max(0, this.count - 1),
    };
  }
}
