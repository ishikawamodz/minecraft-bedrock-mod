/**
 * Stable `world.beforeEvents.*` protection handlers.
 *
 * Restricted-execution discipline:
 * Inside every beforeEvent callback, ONLY set `event.cancel = true` or
 * `event.setImpactedBlocks(...)` synchronously. All player feedback is deferred
 * via `system.run(...)` with rate limiting.
 */

import { EntityDamageCause, Player, system, world } from "@minecraft/server";
import {
  PREFIX_SHORT,
  decideExplosionAction,
  isBlockedEntityInteraction,
  isNegativeEffect,
  isOuterBufferBlockedItem,
  isProtectedEntityFromDamage,
  isProtectedZoneBlockedItemUse,
  shouldCancelBlockInteraction,
} from "../core/protectionRules.js";
import { offsetLocationByBlockFace } from "../core/zoneMath.js";
import {
  deferDenyFeedback,
  evaluateWorldPosition,
  isPlayerExempt,
} from "./stateStore.js";

/**
 * Safely checks whether an entity is tamed via `minecraft:tameable`.
 *
 * @param {import("@minecraft/server").Entity} entity
 * @returns {boolean}
 */
function isEntityTamed(entity) {
  try {
    return entity.getComponent("minecraft:tameable")?.isTamed === true;
  } catch {
    return false;
  }
}

/**
 * Safely checks entity type families via `minecraft:type_family`.
 *
 * @param {import("@minecraft/server").Entity} entity
 * @returns {{ isMonster: boolean, isPassiveFamily: boolean }}
 */
function inspectEntityFamilies(entity) {
  try {
    const tf = entity.getComponent("minecraft:type_family");
    if (!tf || typeof tf.hasTypeFamily !== "function") {
      return { isMonster: false, isPassiveFamily: false };
    }
    const isMonster = tf.hasTypeFamily("monster") === true;
    const isPassiveFamily =
      !isMonster &&
      (tf.hasTypeFamily("villager") === true ||
        tf.hasTypeFamily("wandering_trader") === true ||
        tf.hasTypeFamily("animal") === true ||
        tf.hasTypeFamily("passive") === true ||
        tf.hasTypeFamily("fish") === true ||
        tf.hasTypeFamily("golem") === true);
    return { isMonster, isPassiveFamily };
  } catch {
    return { isMonster: false, isPassiveFamily: false };
  }
}

/**
 * Checks whether a non-player entity is protected from damage inside a spawn zone.
 *
 * @param {import("@minecraft/server").Entity} entity
 * @returns {boolean}
 */
function isProtectedTargetEntity(entity) {
  if (!entity || !entity.isValid) {
    return false;
  }
  const isTamed = isEntityTamed(entity);
  const { isMonster, isPassiveFamily } = inspectEntityFamilies(entity);
  return isProtectedEntityFromDamage({
    targetTypeId: entity.typeId,
    isTamed,
    isPassiveFamily,
    isMonster,
  });
}

/**
 * Registers all stable `world.beforeEvents.*` protection handlers.
 *
 * @param {import("./stateStore.js").SpawnProtectionStateStore} stateStore
 * @param {any} config
 */
export function registerProtectionHandlers(stateStore, config) {
  const getConfig = () => stateStore?.config ?? config;

  // 1. Block breaking (including Bedrock block-based item frames & glow frames)
  world.beforeEvents.playerBreakBlock.subscribe((event) => {
    try {
      const player = event.player;
      if (!player || isPlayerExempt(player, stateStore)) {
        return;
      }
      const block = event.block;
      if (!block) {
        return;
      }
      const liveConfig = getConfig();
      const blockZone = evaluateWorldPosition(block.dimension.id, block.location, liveConfig);
      if (blockZone.inside) {
        event.cancel = true;
        deferDenyFeedback(
          player,
          stateStore,
          liveConfig,
          `${PREFIX_SHORT} \u00a7cYou cannot break blocks inside spawn protection.`,
        );
      }
    } catch {
      // Never throw out of a beforeEvent handler
    }
  });

  // 2. Block interaction & placement defense-in-depth (default-deny for both the
  //    clicked block and the adjacent placement cell via `offsetLocationByBlockFace`,
  //    blocking cross-border 501 -> 500 placements and sneak-click placements while
  //    allowing explicitly safe non-placing items and non-sneak utility blocks).
  world.beforeEvents.playerInteractWithBlock.subscribe((event) => {
    try {
      const player = event.player;
      if (!player || isPlayerExempt(player, stateStore)) {
        return;
      }
      const block = event.block;
      if (!block) {
        return;
      }

      const liveConfig = getConfig();
      const dimId = block.dimension.id;
      const itemTypeId = event.itemStack?.typeId ?? "";
      const adjacentLoc = offsetLocationByBlockFace(block.location, event.blockFace);
      const blockZone = evaluateWorldPosition(dimId, block.location, liveConfig);
      const adjacentZone = evaluateWorldPosition(dimId, adjacentLoc, liveConfig);

      const decision = shouldCancelBlockInteraction({
        blockTypeId: block.typeId,
        itemTypeId,
        isSneaking: Boolean(player.isSneaking),
        blockInside: blockZone.inside,
        adjacentInside: adjacentZone.inside,
        blockInOuterBuffer: blockZone.inOuterBuffer,
        adjacentInOuterBuffer: adjacentZone.inOuterBuffer,
      });

      if (!decision.cancel) {
        return;
      }

      event.cancel = true;
      if (event.isFirstEvent) {
        if (decision.reason === "outer_buffer") {
          deferDenyFeedback(
            player,
            stateStore,
            liveConfig,
            `${PREFIX_SHORT} \u00a7cFluids, fire, and pistons are blocked along the spawn border.`,
          );
        } else {
          deferDenyFeedback(
            player,
            stateStore,
            liveConfig,
            `${PREFIX_SHORT} \u00a7cBuilding and protected interactions are disabled inside spawn.`,
          );
        }
      }
    } catch {
      // Never throw out of a beforeEvent handler
    }
  });

  // 3. Entity interaction (villagers, passive/tamed mobs, armor stands, minecarts, boats,
  //    and leash/shear/feed mutations).
  world.beforeEvents.playerInteractWithEntity.subscribe((event) => {
    try {
      const player = event.player;
      const target = event.target;
      if (!player || !target || isPlayerExempt(player, stateStore)) {
        return;
      }
      const liveConfig = getConfig();
      const targetZone = evaluateWorldPosition(target.dimension.id, target.location, liveConfig);
      const playerZone = evaluateWorldPosition(player.dimension.id, player.location, liveConfig);
      if (!targetZone.inside && !playerZone.inside) {
        return;
      }
      const isTamed = isEntityTamed(target);
      const { isPassiveFamily } = inspectEntityFamilies(target);
      const itemTypeId = event.itemStack?.typeId ?? "";

      if (
        isBlockedEntityInteraction({
          targetTypeId: target.typeId,
          itemTypeId,
          isTamed,
          isPassiveFamily,
        })
      ) {
        event.cancel = true;
        deferDenyFeedback(
          player,
          stateStore,
          liveConfig,
          `${PREFIX_SHORT} \u00a7cYou cannot interact with protected entities inside spawn.`,
        );
      }
    } catch {
      // Never throw out of a beforeEvent handler
    }
  });

  // 4. Item use (hazardous/entity-spawning/projectile items inside zone; fluids/fire/pistons
  //    in outer buffer). Ender Pearls, food, and drinkable potions remain allowed.
  world.beforeEvents.itemUse.subscribe((event) => {
    try {
      const source = event.source;
      if (!(source instanceof Player) || isPlayerExempt(source, stateStore)) {
        return;
      }
      const itemTypeId = event.itemStack?.typeId ?? "";
      if (!itemTypeId) {
        return;
      }
      const liveConfig = getConfig();
      const zone = evaluateWorldPosition(source.dimension.id, source.location, liveConfig);

      if (zone.inside && isProtectedZoneBlockedItemUse(itemTypeId)) {
        event.cancel = true;
        deferDenyFeedback(
          source,
          stateStore,
          liveConfig,
          `${PREFIX_SHORT} \u00a7cThat item cannot be used inside spawn protection.`,
        );
        return;
      }

      if (zone.inOuterBuffer && isOuterBufferBlockedItem(itemTypeId)) {
        event.cancel = true;
        deferDenyFeedback(
          source,
          stateStore,
          liveConfig,
          `${PREFIX_SHORT} \u00a7cFluids, fire, and pistons are blocked along the spawn border.`,
        );
      }
    } catch {
      // Never throw out of a beforeEvent handler
    }
  });

  // 5. Explosions (composes cleanly with `no-grief-creeper`):
  //    - Cancel if source is inside zone OR sourceless (bed/anchor) with all impacted blocks inside.
  //    - Otherwise filter impacted blocks with `setImpactedBlocks(filtered)` when partial overlap occurs.
  world.beforeEvents.explosion.subscribe((event) => {
    try {
      const dimension = event.dimension;
      if (!dimension) {
        return;
      }
      const liveConfig = getConfig();
      const dimId = dimension.id;
      const impacted = event.getImpactedBlocks();
      const filtered = [];
      for (let i = 0; i < impacted.length; i++) {
        const block = impacted[i];
        if (!evaluateWorldPosition(dimId, block.location, liveConfig).inside) {
          filtered.push(block);
        }
      }

      const hasSource = Boolean(event.source);
      let sourceInZone = false;
      if (hasSource) {
        try {
          sourceInZone = evaluateWorldPosition(dimId, event.source.location, liveConfig).inside;
        } catch {
          sourceInZone = false;
        }
      }

      const action = decideExplosionAction({
        sourceInZone,
        hasSource,
        impactedCount: impacted.length,
        filteredCount: filtered.length,
      });

      if (action === "cancel") {
        event.cancel = true;
      } else if (action === "filter") {
        event.setImpactedBlocks(filtered);
      }
    } catch {
      // Never throw out of a beforeEvent handler
    }
  });

  // 6. Damage & bidirectional PvP protection (stable in @minecraft/server >= 2.6.0).
  world.beforeEvents.entityHurt.subscribe((event) => {
    try {
      const hurtEntity = event.hurtEntity;
      if (!hurtEntity || !hurtEntity.isValid) {
        return;
      }

      const liveConfig = getConfig();
      const pvpProtected = liveConfig?.pvp?.enabled !== false;
      const damageSource = event.damageSource;
      const cause = damageSource?.cause;
      const isUnstoppableCause =
        cause === EntityDamageCause.void || cause === EntityDamageCause.selfDestruct;
      const attacker = damageSource?.damagingEntity;
      const isPvpHit = hurtEntity instanceof Player && attacker instanceof Player;

      // Protect players during transfer / fall grace or inside any enabled protected zone
      if (hurtEntity instanceof Player) {
        if (!isUnstoppableCause) {
          if (
            stateStore.isTransferPending(hurtEntity) ||
            stateStore.hasFallGrace(hurtEntity.id, system.currentTick)
          ) {
            event.cancel = true;
            return;
          }

          if (!isPvpHit || pvpProtected) {
            const victimZone = evaluateWorldPosition(
              hurtEntity.dimension.id,
              hurtEntity.location,
              liveConfig,
            );
            if (victimZone.inside) {
              event.cancel = true;
              return;
            }
          }
        }
      }

      // Bidirectional guard: block non-exempt attackers standing inside spawn from hurting
      // any player (when PvP protection is enabled) or protected entity even if outside (499 -> 501).
      const attackerIsNonExemptPlayer = attacker instanceof Player && !isPlayerExempt(attacker, stateStore);

      if (attackerIsNonExemptPlayer) {
        const attackerZone = evaluateWorldPosition(
          attacker.dimension.id,
          attacker.location,
          liveConfig,
        );
        if (attackerZone.inside) {
          if ((hurtEntity instanceof Player && pvpProtected) || isProtectedTargetEntity(hurtEntity)) {
            event.cancel = true;
            deferDenyFeedback(
              attacker,
              stateStore,
              liveConfig,
              `${PREFIX_SHORT} \u00a7cCombat is disabled inside spawn protection.`,
            );
            return;
          }
        }
      }

      // Protect villagers, passive mobs, tamed pets, copper golems, armor stands, paintings,
      // and leash knots inside spawn against ALL non-exempt damage (including dispenser arrows,
      // fire, lava, lightning, anvils, dripstone, stray mobs, potions, and explosions).
      if (!(hurtEntity instanceof Player) && !isUnstoppableCause) {
        const targetZone = evaluateWorldPosition(
          hurtEntity.dimension.id,
          hurtEntity.location,
          liveConfig,
        );
        if (targetZone.inside && isProtectedTargetEntity(hurtEntity)) {
          if (attackerIsNonExemptPlayer) {
            event.cancel = true;
            deferDenyFeedback(
              attacker,
              stateStore,
              liveConfig,
              `${PREFIX_SHORT} \u00a7cProtected entities cannot be harmed inside spawn.`,
            );
            return;
          }
          const attackerIsExemptPlayer = attacker instanceof Player && isPlayerExempt(attacker, stateStore);
          if (!attackerIsExemptPlayer) {
            event.cancel = true;
          }
        }
      }
    } catch {
      // Never throw out of a beforeEvent handler
    }
  });

  // 7. Debuff protection on players AND protected entities inside enabled protected zones.
  world.beforeEvents.effectAdd.subscribe((event) => {
    try {
      const entity = event.entity;
      if (!entity || !entity.isValid) {
        return;
      }
      if (!isNegativeEffect(event.effectType)) {
        return;
      }
      const isProtected = entity instanceof Player || isProtectedTargetEntity(entity);
      if (!isProtected) {
        return;
      }
      const liveConfig = getConfig();
      const zone = evaluateWorldPosition(entity.dimension.id, entity.location, liveConfig);
      if (zone.inside) {
        event.cancel = true;
      }
    } catch {
      // Never throw out of a beforeEvent handler
    }
  });

  // 8. Prevent untrusted Allay item pickup inside enabled protected zones (26.70).
  world.beforeEvents?.entityItemPickup?.subscribe((event) => {
    try {
      const entity = event.entity;
      if (!entity || !entity.isValid || entity.typeId !== "minecraft:allay") {
        return;
      }
      const liveConfig = getConfig();
      const zone = evaluateWorldPosition(entity.dimension.id, entity.location, liveConfig);
      if (zone.inside) {
        event.cancel = true;
      }
    } catch {
      // Never throw out of a beforeEvent handler
    }
  });

  // 9. Cross-border piston / flying-machine guard (26.70 `world.afterEvents.pistonActivate`):
  //    Neutralizes any piston outside spawn within 1 block of the border or pushing/pulling
  //    attached blocks into or within 1 block of a protected zone.
  world.afterEvents?.pistonActivate?.subscribe((event) => {
    try {
      const block = event.block;
      const piston = event.piston;
      if (!block || !piston) {
        return;
      }
      const liveConfig = getConfig();
      const dimId = block.dimension.id;
      const pistonZone = evaluateWorldPosition(dimId, block.location, liveConfig);
      if (!pistonZone.enabled || pistonZone.inside) {
        return;
      }
      let breachesZone = pistonZone.distanceToEdge <= 1;
      if (!breachesZone) {
        let attached = [];
        try {
          if (typeof piston.getAttachedBlocksLocations === "function") {
            attached = piston.getAttachedBlocksLocations();
          }
        } catch {
          attached = [];
        }
        for (let i = 0; i < attached.length; i++) {
          const attachedZone = evaluateWorldPosition(dimId, attached[i], liveConfig);
          if (attachedZone.inside || attachedZone.distanceToEdge <= 1) {
            breachesZone = true;
            break;
          }
        }
      }
      if (breachesZone) {
        system.run(() => {
          try {
            if (!block.isValid) {
              return;
            }
            block.setType("minecraft:air");
          } catch {
            // Ignore transient chunk/block errors
          }
        });
      }
    } catch {
      // Isolate transient piston event errors
    }
  });

  // 9. Defense-in-depth `world.afterEvents.playerPlaceBlock` safety net for any offhand or
  //    special-item placement that somehow bypasses `beforeEvents.playerInteractWithBlock`.
  world.afterEvents?.playerPlaceBlock?.subscribe((event) => {
    try {
      const player = event.player;
      const block = event.block;
      if (!player || !block || isPlayerExempt(player, stateStore)) {
        return;
      }
      const liveConfig = getConfig();
      const zone = evaluateWorldPosition(block.dimension.id, block.location, liveConfig);
      if (zone.inside) {
        try {
          block.setType("minecraft:air");
        } catch {
          // Ignore transient block revert error
        }
        deferDenyFeedback(
          player,
          stateStore,
          liveConfig,
          `${PREFIX_SHORT} \u00a7cBuilding and protected interactions are disabled inside spawn.`,
        );
      }
    } catch {
      // Isolate transient placement safety-net errors
    }
  });
}
