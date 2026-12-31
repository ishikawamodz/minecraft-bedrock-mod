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

// ============================================================================
// World-scoped per-owner home records (`ishies:homes_<playerId>`) & live sharing
// ============================================================================

export const SHARE_INVITE_TIMEOUT_TICKS = 60 * 20;
export const MAX_SHARES_PER_HOME = 20;
export const MAX_RECEIVED_SHARES = 50;

/**
 * Creates a fresh mutable v2 world-scoped home record for a player.
 *
 * @param {string} [ownerName=""]
 * @returns {{
 *   ownerName: string,
 *   paradoxMigrated: boolean,
 *   homes: Record<string, { x: number, y: number, z: number, dimensionId: string }>,
 *   shares: Record<string, Array<{ id: string, name: string }>>,
 *   receivedShares: Array<{ ownerId: string, ownerName: string, homeName: string }>
 * }}
 */
export function createEmptyHomeRecord(ownerName = "") {
  return {
    ownerName: typeof ownerName === "string" ? ownerName.trim().slice(0, 64) : "",
    paradoxMigrated: false,
    homes: Object.create(null),
    shares: Object.create(null),
    receivedShares: [],
  };
}

/**
 * Computes a deterministic unused local alias (`homeName`, `homeName1`, `homeName2`, ...)
 * clipped to the 24-character home name limit against `usedNames`.
 *
 * @param {string} baseHomeName
 * @param {Set<string>} usedNames
 * @returns {string}
 */
export function assignSharedHomeAlias(baseHomeName, usedNames) {
  const cleanBase = normalizeHomeName(baseHomeName) ?? DEFAULT_HOME_NAME;
  if (!usedNames.has(cleanBase)) {
    return cleanBase;
  }
  for (let idx = 1; idx < 1000; idx++) {
    const suffix = String(idx);
    const prefixMax = Math.max(1, 24 - suffix.length);
    const candidate = normalizeHomeName(`${cleanBase.slice(0, prefixMax)}${suffix}`);
    if (candidate && !usedNames.has(candidate)) {
      return candidate;
    }
  }
  return cleanBase;
}

/**
 * Clones a v2 home record into null-prototype maps for safe immutable-style updates.
 *
 * @param {ReturnType<typeof createEmptyHomeRecord> | null | undefined} record
 */
function cloneHomeRecord(record) {
  const out = createEmptyHomeRecord(record?.ownerName ?? "");
  out.paradoxMigrated = record?.paradoxMigrated === true;

  if (record?.homes && typeof record.homes === "object") {
    for (const [k, v] of Object.entries(record.homes)) {
      const name = normalizeHomeName(k);
      const loc = sanitizeLocation(v);
      if (name && loc) out.homes[name] = loc;
    }
  }

  if (record?.shares && typeof record.shares === "object") {
    for (const [rawHome, list] of Object.entries(record.shares)) {
      const homeName = normalizeHomeName(rawHome);
      if (!homeName || !Object.prototype.hasOwnProperty.call(out.homes, homeName)) continue;
      if (!Array.isArray(list)) continue;
      const seen = new Set();
      const cleaned = [];
      for (const item of list) {
        const id = typeof item?.id === "string" ? item.id.trim() : "";
        const name = typeof item?.name === "string" ? item.name.trim().slice(0, 64) : "";
        if (!id || seen.has(id)) continue;
        seen.add(id);
        cleaned.push({ id, name: name || id });
        if (cleaned.length >= MAX_SHARES_PER_HOME) break;
      }
      if (cleaned.length > 0) {
        out.shares[homeName] = cleaned;
      }
    }
  }

  if (Array.isArray(record?.receivedShares)) {
    const seen = new Set();
    const usedAliases = new Set(Object.keys(out.homes));
    for (const ref of record.receivedShares) {
      const ownerId = typeof ref?.ownerId === "string" ? ref.ownerId.trim() : "";
      const ownerName = typeof ref?.ownerName === "string" ? ref.ownerName.trim().slice(0, 64) : "";
      const homeName = normalizeHomeName(ref?.homeName);
      if (!ownerId || !homeName) continue;
      const key = `${ownerId}:${homeName}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const rawAlias = normalizeHomeName(ref?.alias);
      const alias =
        rawAlias && !usedAliases.has(rawAlias)
          ? rawAlias
          : assignSharedHomeAlias(homeName, usedAliases);
      usedAliases.add(alias);
      out.receivedShares.push({ ownerId, ownerName: ownerName || ownerId, homeName, alias });
      if (out.receivedShares.length >= MAX_RECEIVED_SHARES) break;
    }
  }

  return out;
}

/**
 * Serializes a v2 world-scoped per-owner home record into compact JSON
 * (`{ v: 2, n, m, h, s, r }`), well under the 32,767-byte DynamicProperty cap.
 *
 * @param {ReturnType<typeof createEmptyHomeRecord>} record
 * @returns {string}
 */
export function serializeHomeRecord(record) {
  const clean = cloneHomeRecord(record);
  const packedHomes = Object.create(null);
  for (const name of Object.keys(clean.homes).sort()) {
    const loc = clean.homes[name];
    packedHomes[name] = [loc.x, loc.y, loc.z, DIM_TO_CODE[loc.dimensionId] ?? 0];
  }

  const packedShares = Object.create(null);
  for (const homeName of Object.keys(clean.shares).sort()) {
    const list = clean.shares[homeName];
    if (list.length > 0) {
      packedShares[homeName] = list.map((entry) => [entry.id, entry.name]);
    }
  }

  const packedReceived = clean.receivedShares.map((ref) => [
    ref.ownerId,
    ref.ownerName,
    ref.homeName,
    ref.alias,
  ]);

  const payload = {
    v: 2,
    n: clean.ownerName,
    m: clean.paradoxMigrated ? 1 : 0,
    h: packedHomes,
  };
  if (Object.keys(packedShares).length > 0) {
    payload.s = packedShares;
  }
  if (packedReceived.length > 0) {
    payload.r = packedReceived;
  }

  const encoded = JSON.stringify(payload);
  if (encoded.length > MAX_DYNAMIC_PROPERTY_BYTES) {
    throw new Error("Serialized home record exceeds DynamicProperty size cap.");
  }
  return encoded;
}

/**
 * Deserializes a v2 (or legacy v1) world-scoped home record safely.
 *
 * @param {unknown} rawJson
 * @returns {ReturnType<typeof createEmptyHomeRecord>}
 */
export function deserializeHomeRecord(rawJson) {
  const out = createEmptyHomeRecord();
  if (typeof rawJson !== "string" || rawJson.trim().length === 0) {
    return out;
  }
  try {
    const parsed = JSON.parse(rawJson);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return out;
    }

    if (typeof parsed.n === "string") {
      out.ownerName = parsed.n.trim().slice(0, 64);
    }
    out.paradoxMigrated = parsed.m === 1 || parsed.m === true;

    const homeSource = parsed.h && typeof parsed.h === "object" ? parsed.h : parsed.v ? null : parsed;
    if (homeSource && typeof homeSource === "object" && !Array.isArray(homeSource)) {
      for (const [rawName, entry] of Object.entries(homeSource)) {
        const name = normalizeHomeName(rawName);
        if (!name) continue;
        if (Array.isArray(entry) && entry.length >= 4) {
          const dim = CODE_TO_DIM[entry[3]] ?? normalizeDimensionId(entry[3]);
          const loc = sanitizeLocation({ x: entry[0], y: entry[1], z: entry[2], dimensionId: dim });
          if (loc) out.homes[name] = loc;
        } else if (entry && typeof entry === "object") {
          const loc = sanitizeLocation(entry);
          if (loc) out.homes[name] = loc;
        }
      }
    }

    if (parsed.s && typeof parsed.s === "object" && !Array.isArray(parsed.s)) {
      for (const [rawHome, list] of Object.entries(parsed.s)) {
        const homeName = normalizeHomeName(rawHome);
        if (!homeName || !Object.prototype.hasOwnProperty.call(out.homes, homeName)) continue;
        if (!Array.isArray(list)) continue;
        const seen = new Set();
        const entries = [];
        for (const item of list) {
          let id = "";
          let name = "";
          if (Array.isArray(item) && item.length >= 1) {
            id = typeof item[0] === "string" ? item[0].trim() : "";
            name = typeof item[1] === "string" ? item[1].trim().slice(0, 64) : "";
          } else if (item && typeof item === "object") {
            id = typeof item.id === "string" ? item.id.trim() : "";
            name = typeof item.name === "string" ? item.name.trim().slice(0, 64) : "";
          }
          if (!id || seen.has(id)) continue;
          seen.add(id);
          entries.push({ id, name: name || id });
          if (entries.length >= MAX_SHARES_PER_HOME) break;
        }
        if (entries.length > 0) {
          out.shares[homeName] = entries;
        }
      }
    }

    if (Array.isArray(parsed.r)) {
      const seen = new Set();
      const usedAliases = new Set(Object.keys(out.homes));
      for (const item of parsed.r) {
        let ownerId = "";
        let ownerName = "";
        let homeName = null;
        let rawAlias = null;
        if (Array.isArray(item) && item.length >= 3) {
          ownerId = typeof item[0] === "string" ? item[0].trim() : "";
          ownerName = typeof item[1] === "string" ? item[1].trim().slice(0, 64) : "";
          homeName = normalizeHomeName(item[2]);
          rawAlias = item.length >= 4 ? normalizeHomeName(item[3]) : null;
        } else if (item && typeof item === "object") {
          ownerId = typeof item.ownerId === "string" ? item.ownerId.trim() : "";
          ownerName = typeof item.ownerName === "string" ? item.ownerName.trim().slice(0, 64) : "";
          homeName = normalizeHomeName(item.homeName);
          rawAlias = normalizeHomeName(item.alias);
        }
        if (!ownerId || !homeName) continue;
        const key = `${ownerId}:${homeName}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const alias =
          rawAlias && !usedAliases.has(rawAlias)
            ? rawAlias
            : assignSharedHomeAlias(homeName, usedAliases);
        usedAliases.add(alias);
        out.receivedShares.push({ ownerId, ownerName: ownerName || ownerId, homeName, alias });
        if (out.receivedShares.length >= MAX_RECEIVED_SHARES) break;
      }
    }
  } catch {
    return createEmptyHomeRecord();
  }
  return out;
}

/**
 * Grants live access to `homeName` on `ownerRecord` for a recipient.
 *
 * @param {ReturnType<typeof createEmptyHomeRecord>} ownerRecord
 * @param {string} rawHomeName
 * @param {string} recipientId
 * @param {string} recipientName
 */
export function grantHomeShare(ownerRecord, rawHomeName, recipientId, recipientName) {
  const homeName = normalizeHomeName(rawHomeName);
  if (!homeName) return { ok: false, reason: "invalid_name" };
  const clean = cloneHomeRecord(ownerRecord);
  if (!Object.prototype.hasOwnProperty.call(clean.homes, homeName)) {
    return { ok: false, reason: "not_found", homeName };
  }
  const id = typeof recipientId === "string" ? recipientId.trim() : "";
  const name = typeof recipientName === "string" ? recipientName.trim().slice(0, 64) : "";
  if (!id) return { ok: false, reason: "invalid_recipient" };

  const current = clean.shares[homeName] ?? [];
  const existingIdx = current.findIndex((e) => e.id === id);
  if (existingIdx >= 0) {
    current[existingIdx] = { id, name: name || current[existingIdx].name };
    clean.shares[homeName] = current;
    return { ok: true, alreadyShared: true, homeName, record: clean };
  }
  if (current.length >= MAX_SHARES_PER_HOME) {
    return { ok: false, reason: "share_limit", maxShares: MAX_SHARES_PER_HOME };
  }
  current.push({ id, name: name || id });
  clean.shares[homeName] = current;
  return { ok: true, alreadyShared: false, homeName, record: clean };
}

/**
 * Revokes live access to `homeName` for either a specific recipient (matched by ID,
 * exact name, case-insensitive name, or unique prefix; works offline!) or ALL recipients
 * when `recipientQuery` is empty, `"*"`, or `"all"`.
 *
 * @param {ReturnType<typeof createEmptyHomeRecord>} ownerRecord
 * @param {string} rawHomeName
 * @param {string | null | undefined} [recipientQuery]
 */
export function revokeHomeShare(ownerRecord, rawHomeName, recipientQuery = null) {
  const homeName = normalizeHomeName(rawHomeName);
  if (!homeName) return { ok: false, reason: "invalid_name", removed: [] };
  const clean = cloneHomeRecord(ownerRecord);
  if (!Object.prototype.hasOwnProperty.call(clean.homes, homeName)) {
    return { ok: false, reason: "not_found", homeName, removed: [] };
  }

  const current = clean.shares[homeName] ?? [];
  if (current.length === 0) {
    return { ok: false, reason: "no_shares", homeName, removed: [] };
  }

  const rawQ = typeof recipientQuery === "string" ? recipientQuery.trim() : "";
  const lowerQ = rawQ.toLowerCase();
  if (rawQ.length === 0 || lowerQ === "*" || lowerQ === "all") {
    const removed = [...current];
    delete clean.shares[homeName];
    return { ok: true, homeName, removed, record: clean };
  }

  const stripped = rawQ.startsWith("@") ? rawQ.slice(1).trim() : rawQ;
  const strippedLower = stripped.toLowerCase();

  let matched = current.filter((e) => e.id === stripped || e.name.toLowerCase() === strippedLower);
  if (matched.length === 0) {
    matched = current.filter((e) => e.name.toLowerCase().startsWith(strippedLower));
  }
  if (matched.length === 0) {
    return { ok: false, reason: "recipient_not_found", homeName, removed: [] };
  }
  if (matched.length > 1) {
    return {
      ok: false,
      reason: "ambiguous",
      homeName,
      matches: matched.map((e) => e.name).sort(),
      removed: [],
    };
  }

  const target = matched[0];
  const remaining = current.filter((e) => e.id !== target.id);
  if (remaining.length > 0) {
    clean.shares[homeName] = remaining;
  } else {
    delete clean.shares[homeName];
  }
  return { ok: true, homeName, removed: [target], record: clean };
}

/**
 * Deletes an owned home and returns any previously shared recipients so their
 * received-share pointers can be cleaned up immediately (even offline).
 *
 * @param {ReturnType<typeof createEmptyHomeRecord>} ownerRecord
 * @param {string} rawHomeName
 */
export function deleteHomeFromRecord(ownerRecord, rawHomeName) {
  const homeName = normalizeHomeName(rawHomeName);
  if (!homeName) return { ok: false, reason: "invalid_name", revokedRecipients: [] };
  const clean = cloneHomeRecord(ownerRecord);
  if (!Object.prototype.hasOwnProperty.call(clean.homes, homeName)) {
    return { ok: false, reason: "not_found", name: homeName, revokedRecipients: [] };
  }
  const revokedRecipients = clean.shares[homeName] ? [...clean.shares[homeName]] : [];
  delete clean.homes[homeName];
  delete clean.shares[homeName];
  return { ok: true, name: homeName, record: clean, revokedRecipients };
}

/**
 * Adds a received shared-home pointer on the recipient's record with a deterministic
 * local alias (`homeName`, `homeName1`, `homeName2`, ...) that does not collide with
 * the recipient's owned homes or existing shared-home aliases.
 *
 * @param {ReturnType<typeof createEmptyHomeRecord>} recipientRecord
 * @param {string} ownerId
 * @param {string} ownerName
 * @param {string} rawHomeName
 */
export function addReceivedShare(recipientRecord, ownerId, ownerName, rawHomeName) {
  const homeName = normalizeHomeName(rawHomeName);
  if (!homeName || !ownerId) return { ok: false, reason: "invalid" };
  const clean = cloneHomeRecord(recipientRecord);
  const existingIdx = clean.receivedShares.findIndex(
    (r) => r.ownerId === ownerId && r.homeName === homeName,
  );
  if (existingIdx >= 0) {
    const existingAlias = clean.receivedShares[existingIdx].alias;
    clean.receivedShares[existingIdx] = {
      ownerId,
      ownerName: ownerName || clean.receivedShares[existingIdx].ownerName,
      homeName,
      alias: existingAlias,
    };
    return { ok: true, alreadyPresent: true, alias: existingAlias, record: clean };
  }
  if (clean.receivedShares.length >= MAX_RECEIVED_SHARES) {
    return { ok: false, reason: "received_limit", maxReceived: MAX_RECEIVED_SHARES };
  }
  const usedNames = new Set(Object.keys(clean.homes));
  for (const r of clean.receivedShares) {
    if (r.alias) usedNames.add(r.alias);
  }
  const alias = assignSharedHomeAlias(homeName, usedNames);
  clean.receivedShares.push({ ownerId, ownerName: ownerName || ownerId, homeName, alias });
  return { ok: true, alreadyPresent: false, alias, record: clean };
}

/**
 * Removes a received shared-home pointer from the recipient's record.
 *
 * @param {ReturnType<typeof createEmptyHomeRecord>} recipientRecord
 * @param {string} ownerId
 * @param {string} rawHomeName
 */
export function removeReceivedShare(recipientRecord, ownerId, rawHomeName) {
  const homeName = normalizeHomeName(rawHomeName);
  const clean = cloneHomeRecord(recipientRecord);
  if (!homeName || !ownerId) return { removed: false, record: clean };
  const before = clean.receivedShares.length;
  clean.receivedShares = clean.receivedShares.filter(
    (r) => !(r.ownerId === ownerId && r.homeName === homeName),
  );
  return { removed: clean.receivedShares.length < before, record: clean };
}

/**
 * Lists recipients currently granted access to `homeName`.
 *
 * @param {ReturnType<typeof createEmptyHomeRecord>} ownerRecord
 * @param {string} rawHomeName
 * @returns {Array<{ id: string, name: string }>}
 */
export function listSharesForHome(ownerRecord, rawHomeName) {
  const homeName = normalizeHomeName(rawHomeName);
  if (!homeName || !ownerRecord?.shares) return [];
  const list = ownerRecord.shares[homeName];
  return Array.isArray(list) ? list.map((e) => ({ id: e.id, name: e.name })) : [];
}

/**
 * Parses a home target reference: either `"owner:home"` for an explicit shared home
 * or `"home"` for a personal home (with unique shared-home fallback).
 *
 * @param {unknown} rawTarget
 * @returns {{ ownerQuery: string | null, homeName: string } | null}
 */
export function parseHomeTargetRef(rawTarget) {
  if (rawTarget === undefined || rawTarget === null) {
    return { ownerQuery: null, homeName: DEFAULT_HOME_NAME };
  }
  const text = String(rawTarget).trim();
  if (text.length === 0) {
    return { ownerQuery: null, homeName: DEFAULT_HOME_NAME };
  }
  const colonIdx = text.indexOf(":");
  if (colonIdx > 0) {
    const ownerQuery = text.slice(0, colonIdx).trim();
    const homeName = normalizeHomeName(text.slice(colonIdx + 1));
    if (!ownerQuery || !homeName) return null;
    return { ownerQuery, homeName };
  }
  const homeName = normalizeHomeName(text);
  if (!homeName) return null;
  return { ownerQuery: null, homeName };
}

/**
 * Verifies live authorization against an owner's world-scoped record and returns
 * the owner's current live home coordinates (offline-safe).
 *
 * @param {string} recipientId
 * @param {ReturnType<typeof createEmptyHomeRecord> | null | undefined} ownerRecord
 * @param {string} rawHomeName
 */
export function resolveLiveSharedHome(recipientId, ownerRecord, rawHomeName) {
  const homeName = normalizeHomeName(rawHomeName);
  if (!homeName || !ownerRecord || typeof ownerRecord !== "object") {
    return { ok: false, reason: "not_found" };
  }
  const home = ownerRecord.homes && Object.prototype.hasOwnProperty.call(ownerRecord.homes, homeName)
    ? ownerRecord.homes[homeName]
    : null;
  if (!home) {
    return { ok: false, reason: "deleted" };
  }
  const sharedList = ownerRecord.shares?.[homeName];
  const authorized = Array.isArray(sharedList) && sharedList.some((e) => e.id === recipientId);
  if (!authorized) {
    return { ok: false, reason: "revoked" };
  }
  return {
    ok: true,
    homeName,
    home,
    ownerName: ownerRecord.ownerName || "",
  };
}

// ============================================================================
// Pending home share invite state machine (in-memory, timed expiry)
// ============================================================================

/**
 * Creates a mutable container for pending home share invites keyed by recipientId.
 *
 * @returns {{
 *   byRecipient: Map<string, Map<string, {
 *     key: string,
 *     ownerId: string,
 *     ownerName: string,
 *     recipientId: string,
 *     recipientName: string,
 *     homeName: string,
 *     createdTick: number,
 *     expiresTick: number
 *   }>>
 * }}
 */
export function createShareInviteState() {
  return {
    byRecipient: new Map(),
  };
}

/**
 * Prunes expired home share invites at `nowTick`.
 *
 * @param {ReturnType<typeof createShareInviteState>} state
 * @param {number} nowTick
 */
export function pruneExpiredShareInvites(state, nowTick) {
  const expired = [];
  for (const [recipientId, incoming] of state.byRecipient.entries()) {
    for (const [key, inv] of incoming.entries()) {
      if (nowTick >= inv.expiresTick) {
        incoming.delete(key);
        expired.push(inv);
      }
    }
    if (incoming.size === 0) {
      state.byRecipient.delete(recipientId);
    }
  }
  return expired;
}

/**
 * Creates a pending home share invite from `ownerId` to `recipientId` for `homeName`.
 *
 * @param {ReturnType<typeof createShareInviteState>} state
 * @param {{
 *   ownerId: string,
 *   ownerName: string,
 *   recipientId: string,
 *   recipientName: string,
 *   homeName: string,
 *   nowTick: number,
 *   timeoutTicks?: number
 * }} params
 */
export function createShareInvite(state, params) {
  const {
    ownerId,
    ownerName,
    recipientId,
    recipientName,
    homeName,
    nowTick,
    timeoutTicks = SHARE_INVITE_TIMEOUT_TICKS,
  } = params;

  if (!ownerId || !recipientId || !homeName) {
    return { ok: false, reason: "invalid" };
  }
  if (ownerId === recipientId) {
    return { ok: false, reason: "self" };
  }

  pruneExpiredShareInvites(state, nowTick);

  const key = `${ownerId}:${homeName}`;
  let incoming = state.byRecipient.get(recipientId);
  if (incoming && incoming.has(key)) {
    return { ok: false, reason: "duplicate" };
  }
  if (!incoming) {
    incoming = new Map();
    state.byRecipient.set(recipientId, incoming);
  }

  const invite = {
    key,
    ownerId,
    ownerName,
    recipientId,
    recipientName,
    homeName,
    createdTick: nowTick,
    expiresTick: nowTick + Math.max(20, Math.trunc(timeoutTicks)),
  };
  incoming.set(key, invite);
  return { ok: true, invite };
}

/**
 * Lists active incoming home share invites for `recipientId` (most recent first).
 *
 * @param {ReturnType<typeof createShareInviteState>} state
 * @param {string} recipientId
 * @param {number} nowTick
 */
export function getIncomingShareInvites(state, recipientId, nowTick) {
  pruneExpiredShareInvites(state, nowTick);
  const incoming = state.byRecipient.get(recipientId);
  if (!incoming || incoming.size === 0) return [];
  return [...incoming.values()].sort((a, b) => b.createdTick - a.createdTick);
}

/**
 * Takes (accepts or denies) a pending home share invite for `recipientId`.
 * Matches optional `query` against `"owner:home"`, `ownerName`, or `homeName`;
 * if omitted, selects the most recent invite.
 *
 * @param {ReturnType<typeof createShareInviteState>} state
 * @param {{ recipientId: string, query?: string | null, nowTick: number }} params
 */
function takeShareInvite(state, { recipientId, query = null, nowTick }) {
  pruneExpiredShareInvites(state, nowTick);
  const incoming = state.byRecipient.get(recipientId);
  if (!incoming || incoming.size === 0) {
    return { ok: false, reason: "none" };
  }

  const all = [...incoming.values()].sort((a, b) => b.createdTick - a.createdTick);
  let selected = null;
  const trimmed = typeof query === "string" ? query.trim().toLowerCase() : "";

  if (trimmed.length === 0) {
    selected = all[0];
  } else {
    const cleanQ = trimmed.startsWith("@") ? trimmed.slice(1).trim() : trimmed;
    const matches = all.filter((inv) => {
      const ownerLower = inv.ownerName.toLowerCase();
      const homeLower = inv.homeName.toLowerCase();
      return (
        `${ownerLower}:${homeLower}` === cleanQ ||
        ownerLower === cleanQ ||
        homeLower === cleanQ ||
        ownerLower.startsWith(cleanQ)
      );
    });
    if (matches.length === 0) {
      return { ok: false, reason: "not_found" };
    }
    selected = matches[0];
  }

  incoming.delete(selected.key);
  if (incoming.size === 0) {
    state.byRecipient.delete(recipientId);
  }
  return { ok: true, invite: selected };
}

/**
 * Accepts a pending home share invite for `recipientId`.
 *
 * @param {ReturnType<typeof createShareInviteState>} state
 * @param {{ recipientId: string, query?: string | null, nowTick: number }} params
 */
export function acceptShareInvite(state, params) {
  return takeShareInvite(state, params);
}

/**
 * Denies a pending home share invite for `recipientId`.
 *
 * @param {ReturnType<typeof createShareInviteState>} state
 * @param {{ recipientId: string, query?: string | null, nowTick: number }} params
 */
export function denyShareInvite(state, params) {
  return takeShareInvite(state, params);
}

/**
 * Cleans up incoming share invites for a disconnecting recipient.
 * (Outgoing invites remain valid so recipients can still accept offline-safe shares.)
 *
 * @param {ReturnType<typeof createShareInviteState>} state
 * @param {string} playerId
 */
export function cleanupPlayerShareInvites(state, playerId) {
  state.byRecipient.delete(playerId);
}

