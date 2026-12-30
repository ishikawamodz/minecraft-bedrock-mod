/**
 * Rolling TPS and estimated MSPT tracker driven by wall-clock elapsed time per
 * 20-tick interval. Pure JS with injectable timestamps for unit testing.
 */

import { TPS_IDLE_RESET_MS, TPS_MAX, TPS_SAMPLE_TICKS } from "./config.js";

const WINDOW_1M_MS = 60_000;
const WINDOW_5M_MS = 300_000;
const MAX_STORED_SAMPLES = 360;

/**
 * Clamps a numeric TPS value to [0, 20].
 *
 * @param {number} value
 * @returns {number}
 */
export function clampTps(value) {
  if (!Number.isFinite(value) || value <= 0) {
    return 0;
  }
  return value > TPS_MAX ? TPS_MAX : value;
}

export class TpsTracker {
  /**
   * @param {{ sampleTicks?: number, idleResetMs?: number }} [options]
   */
  constructor(options = {}) {
    this.sampleTicks = options.sampleTicks ?? TPS_SAMPLE_TICKS;
    this.idleResetMs = options.idleResetMs ?? TPS_IDLE_RESET_MS;
    /** @type {number | null} */
    this.lastSampleMs = null;
    /** @type {Array<{ tps: number, mspt: number, timestampMs: number }>} */
    this.samples = [];
  }

  /**
   * Resets the wall-clock baseline without wiping historical samples.
   */
  resetBaseline() {
    this.lastSampleMs = null;
  }

  /**
   * Records a wall-clock timestamp at the end of a `sampleTicks` interval.
   * Cleanly resets baseline on first call or after idle/pause gaps so spikes
   * are never fabricated on startup or resume.
   *
   * @param {number} nowMs
   * @returns {{ recorded: boolean, reset: boolean, tps?: number, mspt?: number }}
   */
  recordSample(nowMs) {
    if (!Number.isFinite(nowMs)) {
      return { recorded: false, reset: false };
    }

    if (this.lastSampleMs === null) {
      this.lastSampleMs = nowMs;
      return { recorded: false, reset: true };
    }

    const elapsedMs = nowMs - this.lastSampleMs;
    this.lastSampleMs = nowMs;

    if (elapsedMs <= 0 || elapsedMs > this.idleResetMs) {
      return { recorded: false, reset: true };
    }

    const mspt = elapsedMs / this.sampleTicks;
    const tps = clampTps((this.sampleTicks * 1000) / elapsedMs);

    this.samples.push({ tps, mspt, timestampMs: nowMs });

    // Prune samples older than 5 minutes or beyond cap
    const cutoff = nowMs - WINDOW_5M_MS;
    while (
      this.samples.length > MAX_STORED_SAMPLES ||
      (this.samples.length > 1 && this.samples[0].timestampMs < cutoff)
    ) {
      this.samples.shift();
    }

    return { recorded: true, reset: false, tps, mspt };
  }

  /**
   * Computes current, 1-minute, and 5-minute rolling TPS plus estimated MSPT.
   *
   * @param {number} [nowMs]
   * @returns {{ currentTps: number, tps1m: number, tps5m: number, mspt: number, sampleCount: number }}
   */
  getSnapshot(nowMs) {
    if (this.samples.length === 0) {
      return {
        currentTps: TPS_MAX,
        tps1m: TPS_MAX,
        tps5m: TPS_MAX,
        mspt: 50.0,
        sampleCount: 0,
      };
    }

    const latest = this.samples[this.samples.length - 1];
    const refMs = Number.isFinite(nowMs) ? nowMs : latest.timestampMs;
    const cutoff1m = refMs - WINDOW_1M_MS;
    const cutoff5m = refMs - WINDOW_5M_MS;

    let sum1m = 0;
    let count1m = 0;
    let sum5m = 0;
    let count5m = 0;

    for (let i = this.samples.length - 1; i >= 0; i--) {
      const s = this.samples[i];
      if (s.timestampMs < cutoff5m) {
        break;
      }
      sum5m += s.tps;
      count5m += 1;
      if (s.timestampMs >= cutoff1m) {
        sum1m += s.tps;
        count1m += 1;
      }
    }

    return {
      currentTps: latest.tps,
      tps1m: count1m > 0 ? clampTps(sum1m / count1m) : latest.tps,
      tps5m: count5m > 0 ? clampTps(sum5m / count5m) : latest.tps,
      mspt: latest.mspt,
      sampleCount: this.samples.length,
    };
  }
}

/**
 * Returns a Bedrock color code for a TPS reading.
 *
 * @param {number} tps
 * @returns {string}
 */
export function tpsColor(tps) {
  if (tps >= 18.0) {
    return "\u00a7a";
  }
  if (tps >= 14.0) {
    return "\u00a7e";
  }
  return "\u00a7c";
}

/**
 * Formats a TPS snapshot into a compact one-line summary.
 *
 * @param {{ currentTps: number, tps1m: number, tps5m: number, mspt: number, sampleCount: number }} snap
 * @returns {string}
 */
export function formatTpsSummary(snap) {
  const cur = snap.currentTps.toFixed(1);
  const m1 = snap.tps1m.toFixed(1);
  const m5 = snap.tps5m.toFixed(1);
  const mspt = snap.mspt.toFixed(1);
  const suffix = snap.sampleCount === 0 ? " \u00a77(warming up)" : "";
  return (
    `\u00a77TPS: ${tpsColor(snap.currentTps)}${cur} ` +
    `\u00a77(1m: ${tpsColor(snap.tps1m)}${m1}\u00a77, 5m: ${tpsColor(snap.tps5m)}${m5}\u00a77) ` +
    `\u00a78| \u00a77Est. MSPT: \u00a7f${mspt}ms${suffix}`
  );
}
