import { resolveMobHeightOffset } from "./billboardLogic.js";
import { isEligibleMobType } from "./entityFilter.js";
import { formatHealthValue } from "./healthFormat.js";

export const DELTA_PARTICLE_ID = "ishihb:health_delta";
export const POPUP_MAX_DISTANCE = 32;
export const MAX_POPUPS_PER_TICK = 12;
export const MIN_HEALTH_DELTA = 0.5;
export const MAX_DELTA_VALUE = 9999;
export const ATLAS_WIDTH = 128;
export const ATLAS_HEIGHT = 384;
export const UV_WINDOW_WIDTH = 64;
export const ROW_HEIGHT = 16;
export const GLYPH_ADVANCE_PX = 8;

const DAMAGE_H_SPEED = 0.45;
const DAMAGE_V_SPEED = 1.45;
const DAMAGE_GRAVITY = -0.8;
const HEAL_H_SPEED = 0.18;
const HEAL_V_SPEED = 1.15;
const HEAL_GRAVITY = 0.0;

/**
 * Classifies a health transition into a discrete damage (`"damage"`) or heal (`"heal"`)
 * delta popup clamped to actual effective HP gained/lost within `[0, maxHealth]`.
 * Prevents overheal/overkill inflation, preserves lethal `-1` hits on `< 0.5` HP mobs,
 * and filters fractional jitter, post-death respawn resets, and Health Boost expiration.
 *
 * @param {number} oldValue
 * @param {number} newValue
 * @param {number} [maxHealth=Number.POSITIVE_INFINITY]
 * @returns {{ kind: "damage" | "heal", amount: number } | null}
 */
export function computeHealthDelta(oldValue, newValue, maxHealth = Number.POSITIVE_INFINITY) {
  if (!Number.isFinite(oldValue) || !Number.isFinite(newValue)) {
    return null;
  }

  const hasMax = Number.isFinite(maxHealth) && maxHealth > 0;
  const clampedOld = hasMax ? Math.min(maxHealth, Math.max(0, oldValue)) : Math.max(0, oldValue);
  const clampedNew = hasMax ? Math.min(maxHealth, Math.max(0, newValue)) : Math.max(0, newValue);
  const diff = clampedNew - clampedOld;
  if (diff === 0) {
    return null;
  }

  // Prevent bogus green "+20" popups when an entity respawns from <= 0 HP
  if (diff > 0 && clampedOld <= 0) {
    return null;
  }

  // Preserve lethal blows on low-HP living mobs (e.g., 0.3 HP displayed as 1/max -> -1)
  if (diff < 0 && clampedNew === 0) {
    const fatalAmount = hasMax
      ? formatHealthValue(clampedOld, maxHealth).current
      : Math.max(1, Math.round(clampedOld));
    if (fatalAmount <= 0) {
      return null;
    }
    return {
      kind: "damage",
      amount: Math.min(MAX_DELTA_VALUE, fatalAmount),
    };
  }

  if (Math.abs(diff) < MIN_HEALTH_DELTA) {
    return null;
  }

  let amount = Math.max(1, Math.round(Math.abs(diff)));

  // Align full-HP healing cap with displayed HP (e.g., 17.4 displayed as 18/20 -> 20/20 shows +2)
  if (diff > 0 && hasMax) {
    const prevDisplay = formatHealthValue(clampedOld, maxHealth);
    const nextDisplay = formatHealthValue(clampedNew, maxHealth);
    if (nextDisplay.isFull) {
      const displayGain = nextDisplay.current - prevDisplay.current;
      if (displayGain <= 0) {
        return null;
      }
      amount = Math.min(amount, displayGain);
    }
  }

  return {
    kind: diff < 0 ? "damage" : "heal",
    amount: Math.min(MAX_DELTA_VALUE, amount),
  };
}

/**
 * Maps a single delta popup character (`'0'..'9'`, `'-'`, `'+'`) to its 0..11 row offset
 * within the damage or heal palette block of `delta_popups.png`.
 *
 * @param {string} ch
 * @returns {number}
 */
function charToGlyphIndex(ch) {
  if (ch >= "0" && ch <= "9") {
    return ch.charCodeAt(0) - 48;
  }
  if (ch === "-") {
    return 10;
  }
  return 11;
}

/**
 * Builds per-character UV window descriptors for a `-X` or `+X` floating particle popup.
 * Each 5x7 Mojangles glyph in `delta_popups.png` occupies `x = 60..66`, and shifting the
 * 64px UV window via `u = 32 - offsetPx` keeps exact integer `u` in `[16, 48]` for all
 * popup lengths `2..5` with zero overlap, zero GPU shimmer, and zero multiplayer mirroring.
 *
 * @param {"damage" | "heal"} kind
 * @param {number} amount
 * @returns {Array<{ char: string, row: number, u: number, v: number }>}
 */
export function buildDeltaPopupChars(kind, amount) {
  if ((kind !== "damage" && kind !== "heal") || !Number.isFinite(amount) || amount < 1) {
    return [];
  }

  const clampedAmount = Math.min(MAX_DELTA_VALUE, Math.max(1, Math.round(amount)));
  const prefix = kind === "heal" ? "+" : "-";
  const chars = [prefix, ...String(clampedAmount)];
  const rowOffset = kind === "heal" ? 12 : 0;
  const mid = (chars.length - 1) / 2;

  return chars.map((char, index) => {
    const row = rowOffset + charToGlyphIndex(char);
    const v = row * ROW_HEIGHT;
    const offsetPx = (index - mid) * GLYPH_ADVANCE_PX;
    const u = UV_WINDOW_WIDTH / 2 - offsetPx;
    return { char, row, u, v };
  });
}

/**
 * Computes deterministic initial velocity `(vx, vy, vz)`, low-gravity acceleration `ay`,
 * and horizontal spawn offset `(ox, oz)` from a `[0, 1)` seed so `-X` / `+X` popups
 * rise smoothly into a readable hover and never sink into mob feet or the ground.
 *
 * @param {"damage" | "heal"} kind
 * @param {number} seed
 * @param {boolean} [isPlayer=false]
 * @returns {{ vx: number, vy: number, vz: number, ay: number, ox: number, oz: number }}
 */
export function computePopupMotion(kind, seed, isPlayer = false) {
  const normalizedSeed = Number.isFinite(seed) ? ((seed % 1) + 1) % 1 : 0;
  const theta = normalizedSeed * Math.PI * 2;
  const cosT = Math.cos(theta);
  const sinT = Math.sin(theta);

  if (kind === "heal") {
    const radius = isPlayer ? 0.5 : 0.35;
    return {
      vx: cosT * HEAL_H_SPEED,
      vy: HEAL_V_SPEED,
      vz: sinT * HEAL_H_SPEED,
      ay: HEAL_GRAVITY,
      ox: cosT * radius,
      oz: sinT * radius,
    };
  }

  const radius = isPlayer ? 0.5 : 0.4;
  return {
    vx: cosT * DAMAGE_H_SPEED,
    vy: DAMAGE_V_SPEED,
    vz: sinT * DAMAGE_H_SPEED,
    ay: DAMAGE_GRAVITY,
    ox: cosT * radius,
    oz: sinT * radius,
  };
}

/**
 * Computes the world-space spawn origin for a delta popup cleanly above mob/boss heads
 * (`+0.25`) or player head/shoulder (`+0.10`), clamped inside the dimension build height.
 *
 * @param {{
 *   typeId?: string,
 *   location: { x: number, y: number, z: number },
 *   headLocation?: { x: number, y: number, z: number } | null,
 *   ox?: number,
 *   oz?: number,
 *   isPlayer?: boolean,
 *   maxY?: number,
 * }} params
 * @returns {{ x: number, y: number, z: number }}
 */
export function computePopupOrigin({
  typeId = "",
  location,
  headLocation,
  ox = 0,
  oz = 0,
  isPlayer = false,
  maxY = Number.POSITIVE_INFINITY,
}) {
  const heightOffset = resolveMobHeightOffset(typeId, location, headLocation);
  let y = location.y + heightOffset + (isPlayer ? 0.1 : 0.25);
  if (Number.isFinite(maxY)) {
    y = Math.min(y, maxY - 0.1);
  }

  return {
    x: location.x + ox,
    y,
    z: location.z + oz,
  };
}

/**
 * Determines whether a health-change delta popup may be emitted for an entity.
 * Strictly suppresses popups for crouching players, invisible players/mobs,
 * inanimate companion entities, spectator players, excluded non-living entities,
 * and entities beyond `maxDistance`.
 *
 * @param {{
 *   typeId?: unknown,
 *   isSneaking?: boolean,
 *   isInvisible?: boolean,
 *   isInanimate?: boolean,
 *   isSpectator?: boolean,
 *   nearestPlayerDistSq?: number,
 *   maxDistance?: number,
 * }} [state]
 * @returns {boolean}
 */
export function shouldEmitDeltaPopup({
  typeId = "",
  isSneaking = false,
  isInvisible = false,
  isInanimate = false,
  isSpectator = false,
  nearestPlayerDistSq = Number.POSITIVE_INFINITY,
  maxDistance = POPUP_MAX_DISTANCE,
} = {}) {
  if (isInvisible || isInanimate) {
    return false;
  }

  if (typeId === "minecraft:player") {
    if (isSneaking || isSpectator) {
      return false;
    }
  } else if (!isEligibleMobType(typeId)) {
    return false;
  }

  return (
    Number.isFinite(maxDistance) &&
    maxDistance >= 0 &&
    Number.isFinite(nearestPlayerDistSq) &&
    nearestPlayerDistSq >= 0 &&
    nearestPlayerDistSq <= maxDistance * maxDistance
  );
}
