/**
 * Essentials configuration schema, bounds validation, DynamicProperty keys,
 * and serialization codecs.
 *
 * Pure ESM module (zero @minecraft/server imports) for deterministic Node testing.
 */

export const PACK_VERSION = "1.2.1";
export const PREFIX = "\u00a78[\u00a7bEssentials\u00a78]\u00a7r";

export const PROP_CONFIG_V1 = "ishies:config_v1";
export const PROP_HOMES_V1 = "ishies:homes_v1";
export const PROP_HOMES_PREFIX = "ishies:homes_";
export const PROP_LAST_DEATH_V1 = "ishies:last_death_v1";
export const PROP_PREFS_V1 = "ishies:prefs_v1";
export const PROP_IMPORTED_HOMES_V1 = "ishies:imported_homes_v1";

export const MAX_DYNAMIC_PROPERTY_BYTES = 32000;

const RESERVED_OBJECT_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const NULL_AND_BIDI_TEST_RE = /[\x00\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/;
const NULL_AND_BIDI_GLOBAL_RE = /[\x00\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;
const OTHER_CONTROL_CHARS_GLOBAL_RE = /[\x01-\x1f\x7f]/g;

/**
 * Pure UTF-8 byte length counter (no Node Buffer / TextEncoder dependency).
 * Used to enforce Bedrock's 32,767 UTF-8 byte DynamicProperty limit accurately
 * even when player names contain multi-byte Unicode or emoji.
 *
 * @param {unknown} str
 * @returns {number}
 */
export function utf8ByteLength(str) {
  if (typeof str !== "string" || str.length === 0) {
    return 0;
  }
  let bytes = 0;
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);
    if (code <= 0x7f) {
      bytes += 1;
    } else if (code <= 0x7ff) {
      bytes += 2;
    } else if (code >= 0xd800 && code <= 0xdbff) {
      if (i + 1 < str.length) {
        const next = str.charCodeAt(i + 1);
        if (next >= 0xdc00 && next <= 0xdfff) {
          i += 1;
          bytes += 4;
          continue;
        }
      }
      bytes += 3;
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

/**
 * Returns true if `key` is a reserved JS prototype key (`__proto__`, `constructor`, `prototype`).
 *
 * @param {unknown} key
 * @returns {boolean}
 */
export function isReservedObjectKey(key) {
  return typeof key === "string" && RESERVED_OBJECT_KEYS.has(key);
}

/**
 * Returns true if `value` contains NUL (`\0`) or Unicode BiDi override/isolate characters.
 *
 * @param {unknown} value
 * @returns {boolean}
 */
export function hasNullOrBidiChars(value) {
  return typeof value === "string" && NULL_AND_BIDI_TEST_RE.test(value);
}

/**
 * Strips NUL (`\0`) and Unicode BiDi override/isolate characters, replaces other
 * ASCII control characters (`\x01-\x1f`, `\x7f`) with spaces, trims, and clips to `maxLen`.
 *
 * @param {unknown} value
 * @param {number} [maxLen=64]
 * @returns {string}
 */
export function sanitizeDisplayText(value, maxLen = 64) {
  if (typeof value !== "string") {
    return "";
  }
  const cleaned = value
    .replace(NULL_AND_BIDI_GLOBAL_RE, "")
    .replace(OTHER_CONTROL_CHARS_GLOBAL_RE, " ")
    .trim();
  const limit = Number.isFinite(maxLen) && maxLen > 0 ? Math.trunc(maxLen) : 64;
  return cleaned.length <= limit ? cleaned : cleaned.slice(0, limit);
}

/**
 * Builds the world-scoped per-owner DynamicProperty key for a player's homes
 * (`ishies:homes_<playerId>`).
 *
 * @param {string} playerId
 * @returns {string}
 */
export function getPlayerHomesKey(playerId) {
  return `${PROP_HOMES_PREFIX}${sanitizeDisplayText(String(playerId ?? ""), 64)}`;
}

/**
 * Validated configuration schema with types, defaults, and numeric bounds.
 */
export const CONFIG_SCHEMA = Object.freeze({
  homesEnabled: Object.freeze({ type: "bool", defaultValue: true }),
  maxHomes: Object.freeze({ type: "int", defaultValue: 10, min: 1, max: 25 }),
  homeCooldownSec: Object.freeze({ type: "int", defaultValue: 30, min: 0, max: 300 }),
  tprEnabled: Object.freeze({ type: "bool", defaultValue: true }),
  tprCooldownSec: Object.freeze({ type: "int", defaultValue: 30, min: 0, max: 300 }),
  tprTimeoutSec: Object.freeze({ type: "int", defaultValue: 60, min: 10, max: 300 }),
  deathCoordsEnabled: Object.freeze({ type: "bool", defaultValue: true }),
  deathChestEnabled: Object.freeze({ type: "bool", defaultValue: true }),
});

export const CONFIG_KEYS = Object.freeze(Object.keys(CONFIG_SCHEMA));

/**
 * Returns a fresh mutable copy of the default Essentials configuration.
 *
 * @returns {{
 *   homesEnabled: boolean,
 *   maxHomes: number,
 *   homeCooldownSec: number,
 *   tprEnabled: boolean,
 *   tprCooldownSec: number,
 *   tprTimeoutSec: number,
 *   deathCoordsEnabled: boolean,
 *   deathChestEnabled: boolean
 * }}
 */
export function createDefaultConfig() {
  const out = {};
  for (const key of CONFIG_KEYS) {
    out[key] = CONFIG_SCHEMA[key].defaultValue;
  }
  return out;
}

/**
 * Clamps an integer to [min, max], returning fallback if not finite.
 *
 * @param {unknown} value
 * @param {number} min
 * @param {number} max
 * @param {number} fallback
 * @returns {number}
 */
function clampInt(value, min, max, fallback) {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return fallback;
  }
  const rounded = Math.trunc(value);
  if (rounded < min) return min;
  if (rounded > max) return max;
  return rounded;
}

/**
 * Sanitizes an arbitrary object into a valid Essentials config object.
 *
 * @param {unknown} raw
 */
export function sanitizeConfig(raw) {
  const cfg = createDefaultConfig();
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return cfg;
  }
  for (const key of CONFIG_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(raw, key)) {
      continue;
    }
    const spec = CONFIG_SCHEMA[key];
    const val = raw[key];
    if (spec.type === "bool") {
      if (typeof val === "boolean") {
        cfg[key] = val;
      }
    } else if (spec.type === "int") {
      cfg[key] = clampInt(val, spec.min, spec.max, spec.defaultValue);
    }
  }
  return cfg;
}

/**
 * Serializes config into compact JSON for `ishies:config_v1`.
 *
 * @param {Record<string, unknown>} config
 * @returns {string}
 */
export function serializeConfig(config) {
  return JSON.stringify(sanitizeConfig(config));
}

/**
 * Deserializes `ishies:config_v1` JSON string safely, falling back to defaults.
 *
 * @param {unknown} rawJson
 */
export function deserializeConfig(rawJson) {
  if (typeof rawJson !== "string" || rawJson.trim().length === 0) {
    return createDefaultConfig();
  }
  try {
    return sanitizeConfig(JSON.parse(rawJson));
  } catch {
    return createDefaultConfig();
  }
}

/**
 * Parses and validates a string value for a given config key (used by `/es:config`).
 *
 * @param {string} key
 * @param {unknown} rawValue
 * @returns {{ ok: true, key: string, value: boolean | number } | { ok: false, reason: string }}
 */
export function parseConfigValue(key, rawValue) {
  if (typeof key !== "string" || !Object.prototype.hasOwnProperty.call(CONFIG_SCHEMA, key)) {
    const safeKey = sanitizeDisplayText(String(key ?? ""), 32);
    return { ok: false, reason: `Unknown config key "${safeKey}".` };
  }

  const spec = CONFIG_SCHEMA[key];
  const text = String(rawValue ?? "").trim().toLowerCase();

  if (spec.type === "bool") {
    if (text === "true" || text === "1" || text === "on" || text === "yes") {
      return { ok: true, key, value: true };
    }
    if (text === "false" || text === "0" || text === "off" || text === "no") {
      return { ok: true, key, value: false };
    }
    return {
      ok: false,
      reason: `Key "${key}" expects a boolean (true/false).`,
    };
  }

  if (!/^-?\d+$/.test(text)) {
    return {
      ok: false,
      reason: `Key "${key}" expects an integer between ${spec.min} and ${spec.max}.`,
    };
  }

  const parsed = Number.parseInt(text, 10);
  if (!Number.isFinite(parsed) || parsed < spec.min || parsed > spec.max) {
    return {
      ok: false,
      reason: `Key "${key}" must be between ${spec.min} and ${spec.max}.`,
    };
  }

  return { ok: true, key, value: parsed };
}

/**
 * Snaps a numeric value to a valid slider step aligned to `min` within `[min, max]`.
 *
 * @param {unknown} value
 * @param {number} min
 * @param {number} max
 * @param {number} [step=1]
 * @returns {number}
 */
export function snapSliderValue(value, min, max, step = 1) {
  const safeStep = typeof step === "number" && Number.isFinite(step) && step > 0 ? step : 1;
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return min;
  }
  const clamped = Math.min(max, Math.max(min, value));
  const steps = Math.round((clamped - min) / safeStep);
  let snapped = min + steps * safeStep;
  if (snapped > max) {
    snapped = min + Math.floor((max - min) / safeStep) * safeStep;
  }
  if (snapped < min) {
    return min;
  }
  return snapped;
}

/**
 * Returns default per-player preferences (`ishies:prefs_v1`).
 *
 * @returns {{ tpToggle: boolean }}
 */
export function createDefaultPrefs() {
  return {
    tpToggle: true,
  };
}

/**
 * Serializes per-player preferences into compact JSON.
 *
 * @param {{ tpToggle?: boolean }} prefs
 * @returns {string}
 */
export function serializePrefs(prefs) {
  const safe = createDefaultPrefs();
  if (prefs && typeof prefs === "object") {
    if (typeof prefs.tpToggle === "boolean") safe.tpToggle = prefs.tpToggle;
  }
  return JSON.stringify(safe);
}

/**
 * Deserializes per-player preferences safely, ignoring legacy fields such as `deathChest`.
 *
 * @param {unknown} rawJson
 * @returns {{ tpToggle: boolean }}
 */
export function deserializePrefs(rawJson) {
  const safe = createDefaultPrefs();
  if (typeof rawJson !== "string" || rawJson.trim().length === 0) {
    return safe;
  }
  try {
    const parsed = JSON.parse(rawJson);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      if (typeof parsed.tpToggle === "boolean") safe.tpToggle = parsed.tpToggle;
    }
  } catch {
    // Fallback to defaults
  }
  return safe;
}
