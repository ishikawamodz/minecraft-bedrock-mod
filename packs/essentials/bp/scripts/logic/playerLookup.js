/**
 * Online player lookup helper with quote/@-prefix normalization and
 * deterministic precedence: exact -> case-insensitive exact -> unique prefix -> unique substring.
 *
 * Pure ESM module (zero @minecraft/server imports).
 */

import { sanitizeDisplayText } from "./config.js";

/**
 * Strips surrounding whitespace, NUL/BiDi/control characters, optional matching outer
 * quotes (`"..."` / `'...'`), and optional leading `@` (including `@"user name"` and `"@user name"`).
 *
 * @param {unknown} rawInput
 * @returns {string}
 */
export function cleanPlayerQuery(rawInput) {
  if (typeof rawInput !== "string") {
    return "";
  }
  let text = sanitizeDisplayText(rawInput, 72);
  if (text.length === 0) {
    return "";
  }

  // Handle leading @ before outer quotes (e.g. @"user name" or @'user name')
  if (text.startsWith("@")) {
    text = text.slice(1).trim();
  }

  // Strip matching outer single or double quotes
  if (
    text.length >= 2 &&
    ((text.startsWith('"') && text.endsWith('"')) || (text.startsWith("'") && text.endsWith("'")))
  ) {
    text = text.slice(1, -1).trim();
  }

  // Handle leading @ inside quotes (e.g. "@user name")
  if (text.startsWith("@")) {
    text = text.slice(1).trim();
  }

  return text;
}

/**
 * Resolves a raw player query against a list of online player objects (`{ name: string }`).
 *
 * Resolution precedence:
 *   1. Exact match (case-sensitive)
 *   2. Exact match (case-insensitive)
 *   3. Unique prefix match (case-insensitive)
 *   4. Unique substring match (case-insensitive, min 2 characters)
 *
 * @template {{ name: string }} T
 * @param {unknown} rawInput
 * @param {Iterable<T>} players
 * @param {string | null} [excludeName=null]
 * @returns {
 *   | { ok: true, player: T }
 *   | { ok: false, reason: "empty" | "not_found" | "self" | "ambiguous", matches: string[] }
 * }
 */
export function resolveOnlinePlayer(rawInput, players, excludeName = null) {
  const query = cleanPlayerQuery(rawInput);
  if (query.length === 0) {
    return { ok: false, reason: "empty", matches: [] };
  }

  const validPlayers = [];
  if (players && typeof players[Symbol.iterator] === "function") {
    for (const p of players) {
      if (p && typeof p.name === "string" && p.name.length > 0) {
        validPlayers.push(p);
      }
    }
  }

  if (validPlayers.length === 0) {
    return { ok: false, reason: "not_found", matches: [] };
  }

  const queryLower = query.toLowerCase();
  const excludeLower =
    typeof excludeName === "string" && excludeName.trim().length > 0
      ? excludeName.trim().toLowerCase()
      : null;

  const isExcluded = (p) => excludeLower !== null && p.name.toLowerCase() === excludeLower;

  // 1. Exact match (case-sensitive)
  const exactMatches = validPlayers.filter((p) => p.name === query);
  if (exactMatches.length > 0) {
    const nonSelf = exactMatches.filter((p) => !isExcluded(p));
    if (nonSelf.length === 0) {
      return { ok: false, reason: "self", matches: exactMatches.map((p) => p.name) };
    }
    if (nonSelf.length === 1) {
      return { ok: true, player: nonSelf[0] };
    }
    return { ok: false, reason: "ambiguous", matches: nonSelf.map((p) => p.name) };
  }

  // 2. Exact match (case-insensitive)
  const ciExactMatches = validPlayers.filter((p) => p.name.toLowerCase() === queryLower);
  if (ciExactMatches.length > 0) {
    const nonSelf = ciExactMatches.filter((p) => !isExcluded(p));
    if (nonSelf.length === 0) {
      return { ok: false, reason: "self", matches: ciExactMatches.map((p) => p.name) };
    }
    if (nonSelf.length === 1) {
      return { ok: true, player: nonSelf[0] };
    }
    return { ok: false, reason: "ambiguous", matches: nonSelf.map((p) => p.name) };
  }

  const eligible = validPlayers.filter((p) => !isExcluded(p));
  const selfPlayers = validPlayers.filter((p) => isExcluded(p));

  // 3. Unique prefix match (case-insensitive)
  const prefixMatches = eligible.filter((p) => p.name.toLowerCase().startsWith(queryLower));
  if (prefixMatches.length === 1) {
    return { ok: true, player: prefixMatches[0] };
  }
  if (prefixMatches.length > 1) {
    return {
      ok: false,
      reason: "ambiguous",
      matches: prefixMatches.map((p) => p.name).sort(),
    };
  }

  // 4. Unique substring match (case-insensitive, min 2 chars)
  if (queryLower.length >= 2) {
    const subMatches = eligible.filter((p) => p.name.toLowerCase().includes(queryLower));
    if (subMatches.length === 1) {
      return { ok: true, player: subMatches[0] };
    }
    if (subMatches.length > 1) {
      return {
        ok: false,
        reason: "ambiguous",
        matches: subMatches.map((p) => p.name).sort(),
      };
    }
  }

  // If only the excluded self player matched by prefix or substring, report self
  if (selfPlayers.length > 0) {
    const selfMatched = selfPlayers.some((p) => {
      const lower = p.name.toLowerCase();
      return lower.startsWith(queryLower) || (queryLower.length >= 2 && lower.includes(queryLower));
    });
    if (selfMatched) {
      return { ok: false, reason: "self", matches: selfPlayers.map((p) => p.name) };
    }
  }

  return { ok: false, reason: "not_found", matches: [] };
}
