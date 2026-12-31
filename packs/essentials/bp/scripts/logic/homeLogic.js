/**
 * Pure home management, offline import staging/claiming, dimension normalization,
 * and compact DynamicProperty serialization (well under the 32,767-byte cap).
 *
 * Pure ESM module (zero @minecraft/server imports).
 */

import { MAX_DYNAMIC_PROPERTY_BYTES } from "./config.js";

export const DEFAULT_HOME_NAME = "home";
export const HOME_NAME_REGEX = /^[a-z0-9_-]{1,24}$/;

const RESERVED_OBJECT_KEYS = new Set(["__proto__", "constructor", "prototype"]);

export const OVERWORLD_ID = "minecraft:overworld";
export const NETHER_ID = "minecraft:nether";
export const THE_END_ID = "minecraft:the_end";

const DIM_TO_CODE = Object.freeze({
  [OVERWORLD_ID]: 0,
  [NETHER_ID]: 1,
  [THE_END_ID]: 2,
});

const CODE_TO_DIM = Object.freeze([OVERWORLD_ID, NETHER_ID, THE_END_ID]);

/**
 * Normalizes a Bedrock dimension identifier or shorthand into canonical form.
 *
 * @param {unknown} raw
 * @returns {"minecraft:overworld" | "minecraft:nether" | "minecraft:the_end" | null}
 */
export function normalizeDimensionId(raw) {
  if (raw === undefined || raw === null || String(raw).trim() === "") {
    return OVERWORLD_ID;
  }
  const text = String(raw).trim().toLowerCase();
  if (text === "minecraft:overworld" || text === "overworld" || text === "ow") {
    return OVERWORLD_ID;
  }
  if (text === "minecraft:nether" || text === "nether" || text === "the_nether") {
    return NETHER_ID;
  }
  if (text === "minecraft:the_end" || text === "the_end" || text === "end") {
    return THE_END_ID;
  }
  return null;
}

/**
 * Human-readable dimension display name.
 *
 * @param {string} dimId
 * @returns {string}
 */
export function formatDimensionName(dimId) {
  if (dimId === NETHER_ID) return "Nether";
  if (dimId === THE_END_ID) return "The End";
  return "Overworld";
}

/**
 * Normalizes and validates a home name (`^[a-z0-9_-]{1,24}$`, defaulting to `"home"`).
 *
 * @param {unknown} rawName
 * @returns {string | null}
 */
export function normalizeHomeName(rawName) {
  if (rawName === undefined || rawName === null) {
    return DEFAULT_HOME_NAME;
  }
  const trimmed = String(rawName).trim().toLowerCase();
  if (trimmed.length === 0) {
    return DEFAULT_HOME_NAME;
  }
  if (RESERVED_OBJECT_KEYS.has(trimmed) || !HOME_NAME_REGEX.test(trimmed)) {
    return null;
  }
  return trimmed;
}

/**
 * Normalizes a player name key for offline import staging.
 *
 * @param {unknown} rawPlayerName
 * @returns {string | null}
 */
export function normalizePlayerKey(rawPlayerName) {
  if (typeof rawPlayerName !== "string") {
    return null;
  }
  let text = rawPlayerName.trim();
  if (
    text.length >= 2 &&
    ((text.startsWith('"') && text.endsWith('"')) || (text.startsWith("'") && text.endsWith("'")))
  ) {
    text = text.slice(1, -1).trim();
  }
  if (text.startsWith("@")) {
    text = text.slice(1).trim();
  }
  const lower = text.toLowerCase();
  if (lower.length === 0 || lower.length > 64 || RESERVED_OBJECT_KEYS.has(lower)) {
    return null;
  }
  return lower;
}

/**
 * Rounds a coordinate to 2 decimal places for compact deterministic persistence.
 *
 * @param {number} n
 * @returns {number}
 */
function roundCoord(n) {
  const rounded = Math.round(n * 100) / 100;
  return rounded === 0 ? 0 : rounded;
}

/**
 * Strictly parses a finite numeric coordinate, rejecting null, undefined,
 * booleans, empty/whitespace strings, and non-numeric objects.
 *
 * @param {unknown} val
 * @returns {number}
 */
function parseStrictCoord(val) {
  if (val === null || val === undefined || typeof val === "boolean") {
    return Number.NaN;
  }
  if (typeof val === "string") {
    if (val.trim().length === 0) {
      return Number.NaN;
    }
    return Number(val);
  }
  if (typeof val === "number") {
    return val;
  }
  return Number.NaN;
}

/**
 * Validates and normalizes a home/location record.
 *
 * @param {{ x?: unknown, y?: unknown, z?: unknown, dimensionId?: unknown, dimension?: unknown }} raw
 * @returns {{ x: number, y: number, z: number, dimensionId: string } | null}
 */
export function sanitizeLocation(raw) {
  if (!raw || typeof raw !== "object") {
    return null;
  }
  const x = parseStrictCoord(raw.x);
  const y = parseStrictCoord(raw.y);
  const z = parseStrictCoord(raw.z);
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
    return null;
  }
  if (Math.abs(x) > 30000000 || Math.abs(z) > 30000000 || y < -1024 || y > 4096) {
    return null;
  }
  const dim = normalizeDimensionId(raw.dimensionId ?? raw.dimension);
  if (!dim) {
    return null;
  }
  return {
    x: roundCoord(x),
    y: roundCoord(y),
    z: roundCoord(z),
    dimensionId: dim,
  };
}

/**
 * Sets or overwrites a home in a homes map, enforcing `maxHomes` on newly added names.
 *
 * @param {Record<string, { x: number, y: number, z: number, dimensionId: string }>} homes
 * @param {unknown} rawName
 * @param {{ x: number, y: number, z: number, dimensionId?: string, dimension?: string }} location
 * @param {number} maxHomes
 */
export function setHome(homes, rawName, location, maxHomes) {
  const name = normalizeHomeName(rawName);
  if (!name) {
    return { ok: false, reason: "invalid_name" };
  }
  const cleanLoc = sanitizeLocation(location);
  if (!cleanLoc) {
    return { ok: false, reason: "invalid_location" };
  }

  const nextHomes = Object.assign(
    Object.create(null),
    homes && typeof homes === "object" ? homes : null,
  );
  const exists = Object.prototype.hasOwnProperty.call(nextHomes, name);
  const limit = Number.isFinite(maxHomes) ? Math.max(1, Math.trunc(maxHomes)) : 5;

  if (!exists && Object.keys(nextHomes).length >= limit) {
    return { ok: false, reason: "limit_reached", maxHomes: limit };
  }

  nextHomes[name] = cleanLoc;
  return {
    ok: true,
    name,
    home: cleanLoc,
    replaced: exists,
    homes: nextHomes,
  };
}

/**
 * Retrieves a home by name.
 *
 * @param {Record<string, { x: number, y: number, z: number, dimensionId: string }>} homes
 * @param {unknown} rawName
 */
export function getHome(homes, rawName) {
  const name = normalizeHomeName(rawName);
  if (!name) {
    return { ok: false, reason: "invalid_name" };
  }
  if (!homes || typeof homes !== "object" || !Object.prototype.hasOwnProperty.call(homes, name)) {
    return { ok: false, reason: "not_found", name };
  }
  return { ok: true, name, home: homes[name] };
}

/**
 * Deletes a home by name.
 *
 * @param {Record<string, { x: number, y: number, z: number, dimensionId: string }>} homes
 * @param {unknown} rawName
 */
export function deleteHome(homes, rawName) {
  const name = normalizeHomeName(rawName);
  if (!name) {
    return { ok: false, reason: "invalid_name" };
  }
  if (!homes || typeof homes !== "object" || !Object.prototype.hasOwnProperty.call(homes, name)) {
    return { ok: false, reason: "not_found", name };
  }
  const nextHomes = Object.assign(Object.create(null), homes);
  delete nextHomes[name];
  return { ok: true, name, homes: nextHomes };
}

/**
 * Returns homes sorted alphabetically by name.
 *
 * @param {Record<string, { x: number, y: number, z: number, dimensionId: string }>} homes
 * @returns {Array<{ name: string, x: number, y: number, z: number, dimensionId: string }>}
 */
export function listHomes(homes) {
  if (!homes || typeof homes !== "object") {
    return [];
  }
  return Object.keys(homes)
    .sort()
    .map((name) => ({
      name,
      x: homes[name].x,
      y: homes[name].y,
      z: homes[name].z,
      dimensionId: homes[name].dimensionId,
    }));
}

/**
 * Merges imported homes into a player's existing homes without deleting existing homes.
 * By default allows imported overflow past `maxHomes` and skips colliding names unless
 * `overwriteExisting: true` is passed.
 *
 * @param {Record<string, { x: number, y: number, z: number, dimensionId: string }>} existingHomes
 * @param {Record<string, { x: number, y: number, z: number, dimensionId?: string, dimension?: string }>} importedEntries
 * @param {{ overwriteExisting?: boolean, enforceMaxHomes?: boolean, maxHomes?: number }} [options]
 */
export function mergeImportedHomes(existingHomes, importedEntries, options = {}) {
  const overwriteExisting = options.overwriteExisting === true;
  const enforceMaxHomes = options.enforceMaxHomes === true;
  const maxHomes = Number.isFinite(options.maxHomes) ? Math.max(1, Math.trunc(options.maxHomes)) : 25;

  const nextHomes = Object.assign(
    Object.create(null),
    existingHomes && typeof existingHomes === "object" ? existingHomes : null,
  );
  const added = [];
  const overwritten = [];
  const skipped = [];

  if (!importedEntries || typeof importedEntries !== "object") {
    return { homes: nextHomes, added, overwritten, skipped };
  }

  for (const rawName of Object.keys(importedEntries).sort()) {
    const name = normalizeHomeName(rawName);
    const cleanLoc = sanitizeLocation(importedEntries[rawName]);
    if (!name || !cleanLoc) {
      skipped.push(String(rawName));
      continue;
    }

    const exists = Object.prototype.hasOwnProperty.call(nextHomes, name);
    if (exists) {
      if (overwriteExisting) {
        nextHomes[name] = cleanLoc;
        overwritten.push(name);
      } else {
        skipped.push(name);
      }
      continue;
    }

    if (enforceMaxHomes && Object.keys(nextHomes).length >= maxHomes) {
      skipped.push(name);
      continue;
    }

    nextHomes[name] = cleanLoc;
    added.push(name);
  }

  return { homes: nextHomes, added, overwritten, skipped };
}

/**
 * Encodes a homes map into a compact JSON string (`{ v: 1, h: { name: [x, y, z, dimCode] } }`).
 *
 * @param {Record<string, { x: number, y: number, z: number, dimensionId: string }>} homes
 * @returns {string}
 */
export function serializeHomes(homes) {
  const packed = Object.create(null);
  if (homes && typeof homes === "object") {
    for (const key of Object.keys(homes).sort()) {
      const name = normalizeHomeName(key);
      const loc = sanitizeLocation(homes[key]);
      if (!name || !loc) continue;
      packed[name] = [loc.x, loc.y, loc.z, DIM_TO_CODE[loc.dimensionId] ?? 0];
    }
  }
  const encoded = JSON.stringify({ v: 1, h: packed });
  if (encoded.length > MAX_DYNAMIC_PROPERTY_BYTES) {
    throw new Error("Serialized homes exceed DynamicProperty size cap.");
  }
  return encoded;
}

/**
 * Decodes a serialized homes string back into a map of home records.
 *
 * @param {unknown} rawJson
 * @returns {Record<string, { x: number, y: number, z: number, dimensionId: string }>}
 */
export function deserializeHomes(rawJson) {
  const out = Object.create(null);
  if (typeof rawJson !== "string" || rawJson.trim().length === 0) {
    return out;
  }
  try {
    const parsed = JSON.parse(rawJson);
    const source = parsed && typeof parsed === "object" && parsed.h && typeof parsed.h === "object"
      ? parsed.h
      : parsed;
    if (!source || typeof source !== "object" || Array.isArray(source)) {
      return out;
    }
    for (const [rawName, entry] of Object.entries(source)) {
      const name = normalizeHomeName(rawName);
      if (!name) continue;
      if (Array.isArray(entry) && entry.length >= 4) {
        const dim = CODE_TO_DIM[entry[3]] ?? normalizeDimensionId(entry[3]);
        const loc = sanitizeLocation({ x: entry[0], y: entry[1], z: entry[2], dimensionId: dim });
        if (loc) out[name] = loc;
      } else if (entry && typeof entry === "object") {
        const loc = sanitizeLocation(entry);
        if (loc) out[name] = loc;
      }
    }
  } catch {
    return Object.create(null);
  }
  return out;
}

/**
 * Serializes a single location (`ishies:last_death_v1`).
 *
 * @param {{ x: number, y: number, z: number, dimensionId: string } | null} location
 * @returns {string | undefined}
 */
export function serializeLocation(location) {
  const clean = sanitizeLocation(location);
  if (!clean) {
    return undefined;
  }
  return JSON.stringify([clean.x, clean.y, clean.z, DIM_TO_CODE[clean.dimensionId] ?? 0]);
}

/**
 * Deserializes a single location (`ishies:last_death_v1`).
 *
 * @param {unknown} rawJson
 * @returns {{ x: number, y: number, z: number, dimensionId: string } | null}
 */
export function deserializeLocation(rawJson) {
  if (typeof rawJson !== "string" || rawJson.trim().length === 0) {
    return null;
  }
  try {
    const parsed = JSON.parse(rawJson);
    if (Array.isArray(parsed) && parsed.length >= 4) {
      const dim = CODE_TO_DIM[parsed[3]] ?? normalizeDimensionId(parsed[3]);
      return sanitizeLocation({ x: parsed[0], y: parsed[1], z: parsed[2], dimensionId: dim });
    }
    return sanitizeLocation(parsed);
  } catch {
    return null;
  }
}

/**
 * Serializes the offline pending-import buffer (`ishies:imported_homes_v1`).
 *
 * @param {Record<string, Record<string, { x: number, y: number, z: number, dimensionId: string }>>} pendingMap
 * @returns {string}
 */
export function serializePendingImports(pendingMap) {
  const packed = Object.create(null);
  if (pendingMap && typeof pendingMap === "object") {
    for (const rawPlayer of Object.keys(pendingMap).sort()) {
      const pKey = normalizePlayerKey(rawPlayer);
      if (!pKey) continue;
      const homes = pendingMap[rawPlayer];
      if (!homes || typeof homes !== "object") continue;
      const pHomes = Object.create(null);
      for (const rawHome of Object.keys(homes).sort()) {
        const hName = normalizeHomeName(rawHome);
        const loc = sanitizeLocation(homes[rawHome]);
        if (!hName || !loc) continue;
        pHomes[hName] = [loc.x, loc.y, loc.z, DIM_TO_CODE[loc.dimensionId] ?? 0];
      }
      if (Object.keys(pHomes).length > 0) {
        packed[pKey] = pHomes;
      }
    }
  }
  const encoded = JSON.stringify({ v: 1, p: packed });
  if (encoded.length > MAX_DYNAMIC_PROPERTY_BYTES) {
    throw new Error("Pending imported homes exceed DynamicProperty size cap.");
  }
  return encoded;
}

/**
 * Deserializes the offline pending-import buffer (`ishies:imported_homes_v1`).
 *
 * @param {unknown} rawJson
 * @returns {Record<string, Record<string, { x: number, y: number, z: number, dimensionId: string }>>}
 */
export function deserializePendingImports(rawJson) {
  const out = Object.create(null);
  if (typeof rawJson !== "string" || rawJson.trim().length === 0) {
    return out;
  }
  try {
    const parsed = JSON.parse(rawJson);
    const source = parsed && typeof parsed === "object" && parsed.p && typeof parsed.p === "object"
      ? parsed.p
      : parsed;
    if (!source || typeof source !== "object" || Array.isArray(source)) {
      return out;
    }
    for (const [rawPlayer, homes] of Object.entries(source)) {
      const pKey = normalizePlayerKey(rawPlayer);
      if (!pKey || !homes || typeof homes !== "object" || Array.isArray(homes)) continue;
      const pHomes = Object.create(null);
      for (const [rawHome, entry] of Object.entries(homes)) {
        const hName = normalizeHomeName(rawHome);
        if (!hName) continue;
        if (Array.isArray(entry) && entry.length >= 4) {
          const dim = CODE_TO_DIM[entry[3]] ?? normalizeDimensionId(entry[3]);
          const loc = sanitizeLocation({ x: entry[0], y: entry[1], z: entry[2], dimensionId: dim });
          if (loc) pHomes[hName] = loc;
        } else {
          const loc = sanitizeLocation(entry);
          if (loc) pHomes[hName] = loc;
        }
      }
      if (Object.keys(pHomes).length > 0) {
        out[pKey] = pHomes;
      }
    }
  } catch {
    return Object.create(null);
  }
  return out;
}

/**
 * Stages an imported home for an offline player.
 *
 * @param {Record<string, Record<string, { x: number, y: number, z: number, dimensionId: string }>>} pendingMap
 * @param {string} rawPlayerName
 * @param {string} rawHomeName
 * @param {{ x: number, y: number, z: number, dimensionId?: string, dimension?: string }} location
 */
export function stageImportedHome(pendingMap, rawPlayerName, rawHomeName, location) {
  const playerKey = normalizePlayerKey(rawPlayerName);
  if (!playerKey) {
    return { ok: false, reason: "invalid_player" };
  }
  const homeName = normalizeHomeName(rawHomeName);
  if (!homeName) {
    return { ok: false, reason: "invalid_name" };
  }
  const cleanLoc = sanitizeLocation(location);
  if (!cleanLoc) {
    return { ok: false, reason: "invalid_location" };
  }

  const next = Object.create(null);
  if (pendingMap && typeof pendingMap === "object") {
    for (const [k, v] of Object.entries(pendingMap)) {
      next[k] = Object.assign(Object.create(null), v);
    }
  }
  if (!next[playerKey]) {
    next[playerKey] = Object.create(null);
  }
  next[playerKey][homeName] = cleanLoc;

  // Verify serialized size fits in DynamicProperty budget
  try {
    serializePendingImports(next);
  } catch {
    return { ok: false, reason: "storage_full" };
  }

  return { ok: true, playerKey, homeName, home: cleanLoc, pendingMap: next };
}

/**
 * Extracts and removes any pending imported homes for a player upon spawn.
 *
 * @param {Record<string, Record<string, { x: number, y: number, z: number, dimensionId: string }>>} pendingMap
 * @param {string} rawPlayerName
 */
export function claimPendingImports(pendingMap, rawPlayerName) {
  const playerKey = normalizePlayerKey(rawPlayerName);
  if (!playerKey || !pendingMap || !Object.prototype.hasOwnProperty.call(pendingMap, playerKey)) {
    return {
      claimed: null,
      pendingMap: pendingMap ? Object.assign(Object.create(null), pendingMap) : Object.create(null),
    };
  }
  const next = Object.assign(Object.create(null), pendingMap);
  const claimed = Object.assign(Object.create(null), next[playerKey]);
  delete next[playerKey];
  return { claimed, pendingMap: next };
}

/**
 * Counts total staged homes across all offline players.
 *
 * @param {Record<string, Record<string, unknown>>} pendingMap
 * @returns {number}
 */
export function countPendingImports(pendingMap) {
  if (!pendingMap || typeof pendingMap !== "object") {
    return 0;
  }
  let total = 0;
  for (const homes of Object.values(pendingMap)) {
    if (homes && typeof homes === "object") {
      total += Object.keys(homes).length;
    }
  }
  return total;
}
