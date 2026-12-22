import { isSpectatorGameMode } from "../core/entityFilter.js";

/**
 * Safely reads an entity's `minecraft:health` component values guarded by `entity.isValid`.
 *
 * @param {any} entity
 * @returns {{ current: number, max: number } | null}
 */
export function readEntityHealth(entity) {
  if (!entity || !entity.isValid) {
    return null;
  }

  let healthComponent;
  try {
    healthComponent = entity.getComponent("minecraft:health");
  } catch {
    return null;
  }

  if (!healthComponent) {
    return null;
  }

  const current = healthComponent.currentValue;
  const max = healthComponent.effectiveMax;
  if (!Number.isFinite(current) || !Number.isFinite(max) || max <= 0) {
    return null;
  }

  return { current, max };
}

/**
 * Safely checks whether an entity currently has an active `invisibility` status effect.
 *
 * @param {any} entity
 * @returns {boolean}
 */
export function isEntityInvisible(entity) {
  if (!entity || !entity.isValid) {
    return false;
  }

  try {
    const effect = entity.getEffect("minecraft:invisibility");
    return Boolean(effect && effect.duration !== 0);
  } catch {
    return false;
  }
}

/**
 * Safely checks whether a player is currently in Spectator game mode.
 *
 * @param {any} player
 * @returns {boolean}
 */
export function isPlayerSpectator(player) {
  if (!player || !player.isValid) {
    return false;
  }

  try {
    return isSpectatorGameMode(player.getGameMode());
  } catch {
    return false;
  }
}

/**
 * Safely checks whether an entity carries the `inanimate` type family
 * (e.g., Villager News 1.1 companion entities attached to villagers).
 *
 * @param {any} entity
 * @returns {boolean}
 */
export function isEntityInanimate(entity) {
  if (!entity || !entity.isValid) {
    return false;
  }

  try {
    return Boolean(entity.getComponent("minecraft:type_family")?.hasTypeFamily("inanimate"));
  } catch {
    return false;
  }
}
