/**
 * Compact 1 Hz (20-tick interval) ring-buffer TPS and MSPT tracker computing
 * rolling 20-tick (1-step) and 100-tick (5-step) server performance metrics
 * from real `(tick, nowMs)` deltas (TPS clamped to [0.0, 20.0]).
 *
 * Pure ESM module (zero @minecraft/server imports).
 */

export const MAX_TPS = 20.0;
export const NOMINAL_MSPT = 50.0;
export const DEFAULT_SAMPLE_STEPS = 5;

/**
 * Rolling `(tick, nowMs)` ring buffer (default capacity: 6 samples = 5 x 20-tick steps).
 */
export class TpsTracker {
  /**
   * @param {number} [maxSteps=5]
   */
  constructor(maxSteps = DEFAULT_SAMPLE_STEPS) {
    this.capacity = Math.max(2, Math.trunc(maxSteps) + 1);
    /** @type {number[]} */
    this.tickRing = new Array(this.capacity).fill(0);
    /** @type {number[]} */
    this.msRing = new Array(this.capacity).fill(0);
    this.head = 0;
    this.count = 0;
  }

  /**
   * Records a `(tick, nowMs)` sample (typically called every 20 ticks).
   *
   * @param {number} tick
   * @param {number} nowMs
   */
  recordSample(tick, nowMs) {
    if (!Number.isFinite(tick) || !Number.isFinite(nowMs)) {
      return;
    }
    this.tickRing[this.head] = tick;
    this.msRing[this.head] = nowMs;
    this.head = (this.head + 1) % this.capacity;
    if (this.count < this.capacity) {
      this.count += 1;
    }
  }

  /**
   * Compatibility helper: accepts `(tick, nowMs)` or a single `(nowMs)` timestamp
   * (synthesizing +1 tick when called with one argument).
   *
   * @param {number} tickOrMs
   * @param {number} [maybeNowMs]
   */
  recordTick(tickOrMs, maybeNowMs) {
    if (maybeNowMs !== undefined) {
      this.recordSample(tickOrMs, maybeNowMs);
      return;
    }
    const nextTick = this.count === 0 ? 0 : this.getTickSample(0) + 1;
    this.recordSample(nextTick, tickOrMs);
  }

  /**
   * Reads the tick value `ago` samples back (`0` = most recent recorded sample).
   *
   * @param {number} ago
   * @returns {number}
   */
  getTickSample(ago) {
    const idx = (this.head - 1 - ago + this.capacity * 2) % this.capacity;
    return this.tickRing[idx];
  }

  /**
   * Reads the timestamp (ms) `ago` samples back (`0` = most recent recorded sample).
   *
   * @param {number} ago
   * @returns {number}
   */
  getMsSample(ago) {
    const idx = (this.head - 1 - ago + this.capacity * 2) % this.capacity;
    return this.msRing[idx];
  }

  /**
   * Computes rolling TPS and average MSPT over up to `windowSteps` intervals
   * using real `(newestTick - oldestTick)` and `(newestMs - oldestMs)` deltas.
   *
   * @param {number} windowSteps
   * @returns {{ tps: number, mspt: number, steps: number, ticks: number }}
   */
  computeWindow(windowSteps) {
    const available = Math.max(0, this.count - 1);
    const steps = Math.min(available, Math.max(1, Math.trunc(windowSteps)));
    if (steps <= 0) {
      return { tps: MAX_TPS, mspt: NOMINAL_MSPT, steps: 0, ticks: 0 };
    }

    const newestTick = this.getTickSample(0);
    const oldestTick = this.getTickSample(steps);
    const newestMs = this.getMsSample(0);
    const oldestMs = this.getMsSample(steps);

    const deltaTicks = newestTick - oldestTick;
    const elapsedMs = newestMs - oldestMs;

    if (!Number.isFinite(deltaTicks) || deltaTicks <= 0) {
      return { tps: MAX_TPS, mspt: NOMINAL_MSPT, steps, ticks: 0 };
    }

    if (!Number.isFinite(elapsedMs) || elapsedMs <= 0) {
      return { tps: MAX_TPS, mspt: 0.0, steps, ticks: deltaTicks };
    }

    const mspt = elapsedMs / deltaTicks;
    const rawTps = (deltaTicks / elapsedMs) * 1000;
    const tps = Math.max(0.0, Math.min(MAX_TPS, rawTps));

    return { tps, mspt, steps, ticks: deltaTicks };
  }

  /**
   * Returns rolling 20-tick (1-step) and 100-tick (5-step) TPS plus average MSPT.
   *
   * @returns {{ tps20: number, tps100: number, mspt: number, samples: number }}
   */
  getMetrics() {
    const w20 = this.computeWindow(1);
    const w100 = this.computeWindow(5);
    return {
      tps20: Math.round(w20.tps * 100) / 100,
      tps100: Math.round(w100.tps * 100) / 100,
      mspt: Math.round(w20.mspt * 100) / 100,
      samples: Math.max(0, this.count - 1),
    };
  }
}
