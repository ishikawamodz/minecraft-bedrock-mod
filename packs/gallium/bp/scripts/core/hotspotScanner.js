/**
 * Pure read-only chunk entity hotspot scanner and formatter for `/ga:hotspots`.
 * Never mutates or deletes entities.
 */

import {
  HOTSPOT_FLAG_THRESHOLD,
  HOTSPOT_TOP_COUNT,
  HOTSPOT_TOP_TYPES,
  PREFIX,
  formatDimensionName,
} from "./config.js";
import { toChunkCoords } from "./guards.js";

/**
 * Shortens a vanilla `minecraft:` typeId for compact mobile chat display while
 * preserving custom add-on namespaces.
 *
 * @param {string} typeId
 * @returns {string}
 */
export function formatShortTypeId(typeId) {
  if (typeof typeId !== "string") {
    return "unknown";
  }
  return typeId.startsWith("minecraft:") ? typeId.slice("minecraft:".length) : typeId;
}

/**
 * Aggregates entity samples by chunk and returns the top densest chunks.
 *
 * @param {Array<{ dimId: string, typeId: string, x: number, z: number }>} samples
 * @param {{ topChunks?: number, topTypes?: number, flagThreshold?: number }} [options]
 * @returns {Array<{
 *   chunkKey: string,
 *   dimId: string,
 *   cx: number,
 *   cz: number,
 *   approxX: number,
 *   approxZ: number,
 *   total: number,
 *   flagged: boolean,
 *   topTypes: Array<{ typeId: string, count: number }>
 * }>}
 */
export function rankEntityHotspots(samples, options = {}) {
  const topChunks = options.topChunks ?? HOTSPOT_TOP_COUNT;
  const topTypes = options.topTypes ?? HOTSPOT_TOP_TYPES;
  const flagThreshold = options.flagThreshold ?? HOTSPOT_FLAG_THRESHOLD;

  /** @type {Map<string, { chunkKey: string, dimId: string, cx: number, cz: number, total: number, sumY: number, countY: number, byType: Map<string, number> }>} */
  const chunks = new Map();

  for (const s of samples) {
    if (!s || !Number.isFinite(s.x) || !Number.isFinite(s.z)) {
      continue;
    }
    const { cx, cz } = toChunkCoords(s.x, s.z);
    const key = `${s.dimId}:${cx}:${cz}`;
    let entry = chunks.get(key);
    if (!entry) {
      entry = {
        chunkKey: key,
        dimId: s.dimId,
        cx,
        cz,
        total: 0,
        sumY: 0,
        countY: 0,
        byType: new Map(),
      };
      chunks.set(key, entry);
    }
    entry.total += 1;
    if (Number.isFinite(s.y)) {
      entry.sumY += s.y;
      entry.countY += 1;
    }
    const typeKey = typeof s.typeId === "string" ? s.typeId : "unknown";
    entry.byType.set(typeKey, (entry.byType.get(typeKey) ?? 0) + 1);
  }

  const ranked = [...chunks.values()].sort((a, b) => {
    if (b.total !== a.total) {
      return b.total - a.total;
    }
    return a.chunkKey < b.chunkKey ? -1 : a.chunkKey > b.chunkKey ? 1 : 0;
  });

  return ranked.slice(0, topChunks).map((entry) => {
    const sortedTypes = [...entry.byType.entries()]
      .sort((a, b) => {
        if (b[1] !== a[1]) {
          return b[1] - a[1];
        }
        return a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0;
      })
      .slice(0, topTypes)
      .map(([typeId, count]) => ({ typeId, count }));

    return {
      chunkKey: entry.chunkKey,
      dimId: entry.dimId,
      cx: entry.cx,
      cz: entry.cz,
      approxX: entry.cx * 16 + 8,
      approxZ: entry.cz * 16 + 8,
      sampleY: entry.countY > 0 ? Math.round(entry.sumY / entry.countY) : 64,
      total: entry.total,
      flagged: entry.total >= flagThreshold,
      topTypes: sortedTypes,
    };
  });
}

/**
 * Formats ranked hotspots into a concise multi-line report for `/ga:hotspots`.
 *
 * @param {ReturnType<typeof rankEntityHotspots>} hotspots
 * @param {number} totalScanned
 * @returns {string}
 */
export function formatHotspotReport(hotspots, totalScanned) {
  if (hotspots.length === 0) {
    return `${PREFIX} \u00a77No loaded entities found around online players.`;
  }

  const lines = [
    `${PREFIX} \u00a7fTop ${hotspots.length} Entity Hotspots \u00a77(${totalScanned} loaded entities scanned):`,
  ];

  for (let i = 0; i < hotspots.length; i++) {
    const h = hotspots[i];
    const dimLabel = formatDimensionName(h.dimId);
    const badge = h.flagged ? "\u00a7c[HOT] " : "\u00a77";
    const countColor = h.flagged ? "\u00a7c" : "\u00a7a";
    const typesText = h.topTypes
      .map((t) => `${formatShortTypeId(t.typeId)}:${t.count}`)
      .join(", ");
    lines.push(
      `\u00a78${i + 1}. ${badge}\u00a7f${dimLabel} \u00a77chunk(${h.cx},${h.cz}) ~(${h.approxX},${h.approxZ}) ` +
        `\u00a78- ${countColor}${h.total} \u00a77[${typesText}]`,
    );
  }

  return lines.join("\n");
}
