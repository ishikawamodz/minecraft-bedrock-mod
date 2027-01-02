// Modular occlusion-lease + farm pile culling engine for Gallium (ishiga:).
// Optimized for Helio G99 / Android & BDS 26.70: event-cached spectator mode,
// FACES = 12 pile culling, CROWD = 0, entityHurt bare-reveal, TURN_COS turn-wake,
// stationary sure-counter raycast skip, zero hot-path vector allocations,
// bounded WallCache, and O(1) reveal queue.

import { system, world } from "@minecraft/server";
import {
  ANGLE_STEP,
  BARE_REVEAL_TICKS,
  CLOSE,
  CONE_COS,
  CROWD_PLAYER_HIT_EXEMPT_TICKS,
  CULLABLE_ENTITY_IDS,
  DEFAULT_CROWD_CAP,
  FACES,
  FAR,
  FEW,
  GATHER_EXCLUDE_TYPES,
  GATHER_INTERVAL_TICKS,
  GRACE_TICKS,
  INITIAL_RAYS,
  LEAD,
  LEASE_TICKS,
  MAX_AFRESH_CHECKS,
  MAX_RAYS,
  MIN_RAYS,
  NEAR,
  PORTAL_SPAWN_INVALIDATION_RADIUS,
  RENEW_TICKS,
  SPECTATOR_RECONCILE_TICKS,
  TURN_COS,
  WIDER,
  assignCrowdCap,
  assignPileCulling,
  canReuseBackCameraSpot,
  castTransparentRay,
  computeApartStep,
  computeLooksKey,
  computeNextRayBudget,
  distSq3,
  getLeaseAnimationName,
  isSpectatorGameMode,
  normalizeCrowdCap,
  parseHoldTicks,
  runIfPlayersOnline,
  vecAdd,
  vecLen,
} from "../core/occlusionLogic.js";
import { WallCache } from "./wallCache.js";

const GATHER_EXCLUDE_TYPES_ARG = [...GATHER_EXCLUDE_TYPES];
const WAKE_RADIUS_SQ = (FAR + 8) * (FAR + 8);
const STILL_EPS_SQ = 0.05 * 0.05;
const NEIGHBOR_REVEAL_SQ = 5 * 5;
const SURE_CONFIRMATIONS = 8;

function isExpectedAwayError(err) {
  return /unloaded|outofworld|bounds|invalid/i.test(`${err?.name} ${err}`);
}

function isMobCrowdExempt(entity) {
  try {
    if (entity.getComponent("minecraft:leashable")?.isLeashed === true) {
      return true;
    }
  } catch {
    // Ignore unavailable component
  }
  try {
    const rideable = entity.getComponent("minecraft:rideable");
    if (rideable && typeof rideable.getRiders === "function") {
      const riders = rideable.getRiders();
      if (Array.isArray(riders) && riders.length > 0) {
        return true;
      }
    }
  } catch {
    // Ignore unavailable component
  }
  try {
    if (entity.getComponent("minecraft:riding")?.entityRidingOn) {
      return true;
    }
  } catch {
    // Ignore unavailable component
  }
  return false;
}

function resolvePlayerById(playerId, playerById) {
  const fromList = playerById?.get(playerId);
  if (fromList) {
    return fromList;
  }
  try {
    return world.getEntity(playerId);
  } catch {
    return undefined;
  }
}

export class OcclusionEngine {
  constructor() {
    this.watching = new Map();
    this.budget = { left: 0 };
    this.rays = INITIAL_RAYS;
    this.spent = 0;
    this.since = 0;
    this.windowTicks = 0;
    this.lastAvgMsPerTick = 0;
    this.eventsSubscribed = false;
    this.crowdCap = DEFAULT_CROWD_CAP;
    this.enabled = true;
  }

  setCrowdCap(cap, players = []) {
    const normalized = normalizeCrowdCap(cap);
    this.crowdCap = normalized !== null ? normalized : DEFAULT_CROWD_CAP;
    if (this.crowdCap !== 0) {
      return;
    }
    const playerById = new Map();
    if (Array.isArray(players)) {
      for (const p of players) {
        if (p?.id) {
          playerById.set(p.id, p);
        }
      }
    }
    const now = system.currentTick;
    for (const [playerId, state] of this.watching) {
      const player = resolvePlayerById(playerId, playerById);
      for (const mob of state.mobs.values()) {
        if (!mob.over) {
          continue;
        }
        mob.over = false;
        mob.due = 0;
        if (mob.hidden && !mob.pile && player?.isValid) {
          this.tellEntity(mob, player, false, now);
        }
      }
    }
  }

  setEnabled(enabled, players = []) {
    this.enabled = Boolean(enabled);
    if (this.enabled) {
      return;
    }
    const playerById = new Map();
    if (Array.isArray(players)) {
      for (const p of players) {
        if (p?.id) {
          playerById.set(p.id, p);
        }
      }
    }
    for (const [playerId, state] of this.watching) {
      const player = resolvePlayerById(playerId, playerById);
      if (player?.isValid) {
        this.showAll(player, state);
      } else {
        state.mobs.clear();
        state.soon.length = 0;
      }
      state.list = [];
    }
    this.resetIdleWindow();
  }

  seesBody(dim, view, center, extent, coarse, turn, now) {
    const dx = center.x - view.at.x;
    const dy = center.y - view.at.y;
    const dz = center.z - view.at.z;
    const full = Math.hypot(dx, dy, dz);
    const flat = Math.max(0.5, Math.hypot(dx, dz));
    const w = (extent.x * Math.abs(dz) + extent.z * Math.abs(dx)) / flat + WIDER;
    const up = dy + extent.y + WIDER;
    const down = dy - extent.y - WIDER;
    const near = Math.max(0.1, flat - w);
    const yaw = Math.atan2(dx, dz) / ANGLE_STEP;
    const wide = Math.atan(w / flat) / ANGLE_STEP;
    const fy = computeApartStep(flat);
    const fp = computeApartStep(full);
    const ky = Math.max(1, fy * coarse);
    const kp = fp * Math.max(1, coarse);
    const low = Math.atan2(down, down > 0 ? flat + w : near) / ANGLE_STEP;
    const top = Math.atan2(up, up > 0 ? near : flat + w) / ANGLE_STEP;
    const oy = Math.floor(ky * ((turn & 1) / 2 + (turn & 2) / 8 + (turn & 4) / 32));
    const op = turn & 2 ? kp >> 1 : 0;
    const y0 = Math.floor((yaw - wide - oy) / ky);
    const ny = Math.ceil((yaw + wide - oy) / ky) - y0;
    const p0 = Math.max((-60 / kp) | 0, Math.floor((low - op) / kp));
    const np = Math.min(((60 - op) / kp) | 0, Math.ceil((top - op) / kp)) - p0;

    for (let i = 0; i <= ny; i++) {
      const y = (y0 + (ny >> 1) + (i & 1 ? (i + 1) >> 1 : -(i >> 1))) * ky + oy;
      if (Math.abs(y - yaw) > wide + Math.min(ky, fy)) {
        continue;
      }
      for (let j = 0; j <= np; j++) {
        const q = (p0 + (np >> 1) + (j & 1 ? (j + 1) >> 1 : -(j >> 1))) * kp + op;
        if (q > top + fp || q < low - fp) {
          continue;
        }
        const far = view.query(dim, y, q, now, this.budget);
        if (far === undefined) {
          return undefined;
        }
        const margin =
          Math.abs(y - yaw) <= wide && q >= low && q <= top ? -Math.max(extent.x, extent.z) : w;
        if (far >= full + margin) {
          return true;
        }
      }
    }
    return false;
  }

  tellEntity(mob, player, hideDistance, now) {
    mob.hidden = Boolean(hideDistance);
    if (!hideDistance) {
      mob.sure = 0;
    }
    mob.until = now + LEASE_TICKS;
    mob.told = hideDistance;
    if (!mob.e.isValid) {
      return;
    }
    try {
      mob.e.playAnimation(getLeaseAnimationName(hideDistance), {
        players: [player],
        controller: "ishiga",
        blendOutTime: 0,
      });
    } catch (err) {
      if (!isExpectedAwayError(err)) {
        console.warn(`ishiga: ${err} ${err?.stack}`);
      }
    }
  }

  showEntity(mob, player, state, now, center) {
    this.tellEntity(mob, player, false, now);
    const cx = center.x;
    const cy = center.y;
    const cz = center.z;
    for (const other of state.list) {
      if (
        other.hidden &&
        !other.soon &&
        distSq3(other.was.x, other.was.y, other.was.z, cx, cy, cz) < NEIGHBOR_REVEAL_SQ
      ) {
        other.soon = true;
        state.soon.push(other);
      }
    }
  }

  showAll(player, state) {
    for (const mob of state.mobs.values()) {
      if (mob.hidden && mob.e.isValid) {
        this.tellEntity(mob, player, false, 0);
      }
    }
    state.mobs.clear();
    state.soon.length = 0;
  }

  invalidateWalls(state) {
    state.front.clear();
    state.back.clear();
    state.backEye = null;
    state.backDir = null;
    state.backSpot = null;
    for (const mob of state.list) {
      mob.due = 0;
      mob.sure = 0;
    }
  }

  gatherMobs(player, state, eye) {
    const candidates = player.dimension.getEntities({
      location: eye,
      maxDistance: FAR,
      excludeTypes: GATHER_EXCLUDE_TYPES_ARG,
    });
    const matching = [];
    for (let i = 0; i < candidates.length; i++) {
      const entity = candidates[i];
      if (CULLABLE_ENTITY_IDS.has(entity.typeId)) {
        matching.push(entity);
      }
    }
    if (matching.length < FEW) {
      if (state.mobs.size > 0) {
        this.showAll(player, state);
      }
      state.list = [];
      return;
    }

    const seen = new Set();
    for (let i = 0; i < matching.length; i++) {
      const entity = matching[i];
      seen.add(entity.id);
      const existing = state.mobs.get(entity.id);
      if (existing) {
        existing.at = entity.location;
        existing.keep = Boolean(entity.nameTag);
        existing.exempt = isMobCrowdExempt(entity);
      } else {
        let body = { x: 0.4, y: 0.9, z: 0.4 };
        try {
          body = entity.getAABB().extent;
        } catch {
          // Use fallback extent when AABB is temporarily unavailable
        }
        const at = entity.location;
        state.mobs.set(entity.id, {
          e: entity,
          hidden: false,
          due: 0,
          until: 0,
          seen: 0,
          soon: false,
          off: false,
          told: false,
          sure: 0,
          was: at,
          at,
          body,
          looks: computeLooksKey(entity, body),
          pile: false,
          over: false,
          bare: 0,
          keep: Boolean(entity.nameTag),
          exempt: isMobCrowdExempt(entity),
        });
      }
    }
    for (const id of state.mobs.keys()) {
      if (!seen.has(id)) {
        state.mobs.delete(id);
      }
    }
    state.list = [...state.mobs.values()];
    assignPileCulling(state.list, FACES);
    if (this.crowdCap > 0 || state.list.some((m) => m.over)) {
      assignCrowdCap(state.list, eye, this.crowdCap, system.currentTick);
    }
  }

  probeCameraSpot(dim, eye, way, scale) {
    const length = vecLen(way) * scale;
    if (length <= 1e-6) {
      return eye;
    }
    const hitDist = castTransparentRay(
      dim,
      eye,
      { x: way.x * scale, y: way.y * scale, z: way.z * scale },
      this.budget,
    );
    const clamped = Math.max(0, Math.min(length, hitDist - 0.2));
    return vecAdd(eye, way, (scale / length) * clamped);
  }

  updatePlayerLook(player, state, now) {
    const eye = player.getHeadLocation();
    const dir = player.getViewDirection();
    const prevEye = state.eye;
    const sx = prevEye ? eye.x - prevEye.x : 0;
    const sy = prevEye ? eye.y - prevEye.y : 0;
    const sz = prevEye ? eye.z - prevEye.z : 0;
    const dim = player.dimension;
    const stepLen = Math.hypot(sx, sy, sz);

    if (state.dim !== dim.id || stepLen > 4) {
      this.showAll(player, state);
      state.list = [];
      this.invalidateWalls(state);
      state.dim = dim.id;
    }

    if (
      !state.faced ||
      dir.x * state.faced.x + dir.y * state.faced.y + dir.z * state.faced.z < TURN_COS
    ) {
      state.faced = dir;
      for (const mob of state.list) {
        if (mob.off) {
          mob.due = 0;
        }
      }
    }

    state.eye = eye;
    state.dir = dir;
    state.moving = stepLen > 0.02;

    if (state.moving) {
      for (const mob of state.list) {
        if (mob.sure > 0) {
          mob.sure = 0;
        }
      }
    }

    if (now - state.lastGmReconcileTick >= SPECTATOR_RECONCILE_TICKS) {
      state.isSpectator = isSpectatorGameMode(player.getGameMode());
      state.lastGmReconcileTick = now;
    }

    if (now < state.hold || state.isSpectator) {
      this.showAll(player, state);
      state.list = [];
      return;
    }

    if ((now + state.turn) % GATHER_INTERVAL_TICKS === 0) {
      this.gatherMobs(player, state, eye);
    }

    if (state.list.length < FEW) {
      if (state.mobs.size > 0) {
        this.showAll(player, state);
      }
      state.list = [];
      return;
    }

    state.front.at = state.moving
      ? this.probeCameraSpot(dim, eye, { x: sx, y: sy, z: sz }, LEAD)
      : eye;

    if (state.backSpot && canReuseBackCameraSpot(state.backEye, state.backDir, eye, dir)) {
      state.back.at = state.backSpot;
    } else {
      const backSpot = this.probeCameraSpot(dim, eye, { x: -dir.x, y: -dir.y, z: -dir.z }, 4);
      state.back.at = backSpot;
      state.backSpot = backSpot;
      state.backEye = eye;
      state.backDir = dir;
    }

    state.front.slack = Math.max(0.7, stepLen * 3);
    state.back.slack = state.front.slack * 1.5;
  }

  evaluateMob(player, state, mob, now) {
    if (mob.hidden && now >= mob.until) {
      mob.hidden = false;
      mob.sure = 0;
    }

    // Farm pile & opt-in crowd cap culling fast-path (FACES = 12, runtime crowdCap)
    if ((mob.pile || (this.crowdCap > 0 && mob.over)) && now > mob.bare) {
      const pdx = mob.at.x - state.eye.x;
      const pdy = mob.at.y - state.eye.y;
      const pdz = mob.at.z - state.eye.z;
      const pfar = Math.hypot(pdx, pdy, pdz);
      if (pfar > CLOSE) {
        if (
          pfar > NEAR &&
          (pdx * state.dir.x + pdy * state.dir.y + pdz * state.dir.z) / pfar < CONE_COS
        ) {
          mob.off = true;
          mob.due = now + 10;
          return true;
        }
        mob.off = false;
        if (!mob.hidden || mob.until - now < RENEW_TICKS || Math.abs(pfar - mob.told) > 3) {
          this.tellEntity(mob, player, pfar, now);
        }
        mob.due = now + 12;
        return true;
      }
    }

    const box = mob.e.getAABB();
    const center = box.center;
    mob.body = box.extent;
    const dx = center.x - state.eye.x;
    const dy = center.y - state.eye.y;
    const dz = center.z - state.eye.z;
    const far = Math.hypot(dx, dy, dz);

    if (far < NEAR + Math.max(box.extent.x, box.extent.y)) {
      if (mob.hidden) {
        this.tellEntity(mob, player, false, now);
      } else {
        mob.sure = 0;
      }
      mob.off = false;
      mob.due = now + 4;
      return true;
    }

    if ((dx * state.dir.x + dy * state.dir.y + dz * state.dir.z) / far < CONE_COS) {
      mob.off = true;
      mob.due = now + 10;
      return true;
    }
    mob.off = false;

    const still =
      distSq3(mob.was.x, mob.was.y, mob.was.z, center.x, center.y, center.z) < STILL_EPS_SQ &&
      !state.moving;
    if (!still) {
      mob.sure = 0;
    }
    if (mob.hidden && still && mob.sure >= SURE_CONFIRMATIONS) {
      if (mob.until - now < RENEW_TICKS) {
        this.tellEntity(mob, player, far, now);
      }
      mob.due = now + 12;
      return true;
    }

    const again = !mob.hidden ? 0.25 : state.moving ? 2 : 1;
    const turn = mob.hidden ? ((now >> 2) + (now >> 5)) & 7 : 0;
    let seen = this.seesBody(player.dimension, state.front, center, box.extent, again, turn, now);
    if (seen === false) {
      seen = this.seesBody(
        player.dimension,
        state.back,
        center,
        box.extent,
        mob.hidden ? again * 2 : 1,
        turn,
        now,
      );
    }
    if (seen === undefined) {
      return false;
    }

    if (seen) {
      mob.sure = 0;
      if (mob.hidden) {
        this.showEntity(mob, player, state, now, center);
      }
      mob.seen = now;
      mob.due = now + GRACE_TICKS;
      return true;
    }

    mob.was = center;
    if (now - mob.seen < GRACE_TICKS) {
      mob.sure = 0;
      mob.due = mob.seen + GRACE_TICKS;
      return true;
    }
    if (!mob.hidden || mob.until - now < RENEW_TICKS || Math.abs(far - mob.told) > 3) {
      this.tellEntity(mob, player, far, now);
    }
    mob.sure = still ? Math.min(SURE_CONFIRMATIONS, mob.sure + 1) : 0;
    mob.due = now + (still ? 12 : 2 + (far >> 3));
    return true;
  }

  visitMob(player, state, mob, now) {
    this.budget.left -= 0.5;
    try {
      return this.evaluateMob(player, state, mob, now);
    } catch (err) {
      mob.due = now + 20;
      if (!isExpectedAwayError(err)) {
        console.warn(`ishiga: ${err} ${err?.stack}`);
      }
      return true;
    }
  }

  recheckStaleWalls(player, state, now) {
    const dim = player.dimension;
    const frontResult = state.front.recheckStale(
      dim,
      state.moving,
      now,
      this.budget,
      MAX_AFRESH_CHECKS,
    );
    if (frontResult.invalidated) {
      this.invalidateWalls(state);
      return;
    }
    if (frontResult.remaining > 0 && this.budget.left > 0) {
      const backResult = state.back.recheckStale(
        dim,
        state.moving,
        now,
        this.budget,
        frontResult.remaining,
      );
      if (backResult.invalidated) {
        this.invalidateWalls(state);
      }
    }
  }

  wakeNear(dimId, location) {
    if (!this.enabled) {
      return;
    }
    const lx = location.x;
    const ly = location.y;
    const lz = location.z;
    for (const state of this.watching.values()) {
      if (
        state.eye &&
        (!dimId || state.dim === dimId) &&
        distSq3(lx, ly, lz, state.eye.x, state.eye.y, state.eye.z) < WAKE_RADIUS_SQ
      ) {
        this.invalidateWalls(state);
      }
    }
  }

  /**
   * Immediately reveals all hidden mobs and invalidates wall caches for a single
   * player (used on dimension change and spawn/respawn so stale leases never persist).
   *
   * @param {import("@minecraft/server").Player | undefined | null} player
   * @param {string | null} [nextDimId=null]
   */
  invalidatePlayer(player, nextDimId = null) {
    if (!player?.id) {
      return;
    }
    const state = this.watching.get(player.id);
    if (!state) {
      return;
    }
    if (player.isValid) {
      this.showAll(player, state);
    } else {
      state.mobs.clear();
      state.soon.length = 0;
    }
    state.list = [];
    this.invalidateWalls(state);
    if (nextDimId) {
      state.dim = nextDimId;
    }
  }

  /**
   * Portal & spawn 24m occlusion-lease invalidation: immediately reveals hidden mobs
   * and clears wall caches for every watching player in `dimId` within `radius` (24m)
   * of `location`.
   *
   * @param {string | null | undefined} dimId
   * @param {{ x: number, y: number, z: number } | null | undefined} location
   * @param {number} [radius=PORTAL_SPAWN_INVALIDATION_RADIUS]
   */
  invalidateNear(dimId, location, radius = PORTAL_SPAWN_INVALIDATION_RADIUS) {
    if (!this.enabled || !location) {
      return;
    }
    const lx = location.x;
    const ly = location.y;
    const lz = location.z;
    if (!Number.isFinite(lx) || !Number.isFinite(ly) || !Number.isFinite(lz)) {
      return;
    }
    const radiusSq = radius * radius;
    for (const [playerId, state] of this.watching) {
      if (
        state.eye &&
        (!dimId || state.dim === dimId) &&
        distSq3(lx, ly, lz, state.eye.x, state.eye.y, state.eye.z) <= radiusSq
      ) {
        const watcher = resolvePlayerById(playerId, null);
        if (watcher?.isValid) {
          this.showAll(watcher, state);
        } else {
          state.mobs.clear();
          state.soon.length = 0;
        }
        state.list = [];
        this.invalidateWalls(state);
      }
    }
  }

  getDiagnostics() {
    let trackedMobs = 0;
    let culledMobs = 0;
    let piledMobs = 0;
    let overMobs = 0;
    let cacheHits = 0;
    let cacheMisses = 0;

    for (const state of this.watching.values()) {
      trackedMobs += state.mobs.size;
      for (const mob of state.mobs.values()) {
        if (mob.hidden) {
          culledMobs += 1;
        }
        if (mob.pile) {
          piledMobs += 1;
        }
        if (mob.over) {
          overMobs += 1;
        }
      }
      cacheHits += state.front.hits + state.back.hits;
      cacheMisses += state.front.misses + state.back.misses;
    }

    return {
      enabled: this.enabled,
      crowdCap: this.crowdCap,
      rays: this.rays,
      minRays: MIN_RAYS,
      maxRays: MAX_RAYS,
      lastAvgMsPerTick: this.lastAvgMsPerTick,
      trackedPlayers: this.watching.size,
      trackedMobs,
      culledMobs,
      piledMobs,
      overMobs,
      cacheHits,
      cacheMisses,
    };
  }

  handleEntityHurt(hurtEntity, damageSource, now = system.currentTick) {
    if (!this.enabled) {
      return;
    }
    let attacker;
    let attackerTypeId;
    let hurtTypeId;
    try {
      attacker = damageSource?.damagingEntity;
      attackerTypeId = attacker?.typeId;
      hurtTypeId = hurtEntity?.typeId;
    } catch {
      return;
    }
    let target = null;
    if (attackerTypeId === "minecraft:player") {
      target = hurtEntity;
    } else if (hurtTypeId === "minecraft:player") {
      target = attacker;
    }
    if (!target) {
      return;
    }
    let targetId;
    try {
      targetId = target.id;
    } catch {
      return;
    }
    if (!targetId) {
      return;
    }
    for (const [playerId, state] of this.watching) {
      const mob = state.mobs.get(targetId);
      if (!mob || (!mob.pile && !mob.over) || !mob.hidden) {
        continue;
      }
      let player;
      try {
        player = world.getEntity(playerId);
      } catch {
        player = undefined;
      }
      if (!player?.isValid) {
        continue;
      }
      const wasOver = mob.over === true;
      mob.bare = now + (wasOver ? CROWD_PLAYER_HIT_EXEMPT_TICKS : BARE_REVEAL_TICKS);
      if (wasOver) {
        mob.over = false;
      }
      this.tellEntity(mob, player, false, now);
    }
  }

  subscribeEvents() {
    if (this.eventsSubscribed) {
      return;
    }
    this.eventsSubscribed = true;

    world.afterEvents.playerBreakBlock.subscribe((event) => {
      const block = event.block;
      if (block?.location) {
        this.wakeNear(event.dimension?.id ?? block.dimension?.id ?? null, block.location);
      }
    });

    world.afterEvents.playerPlaceBlock.subscribe((event) => {
      const block = event.block;
      if (block?.location) {
        this.wakeNear(event.dimension?.id ?? block.dimension?.id ?? null, block.location);
      }
    });

    world.afterEvents.explosion.subscribe((event) => {
      const first = event.getImpactedBlocks()[0];
      if (first?.location) {
        this.wakeNear(event.dimension?.id ?? first.dimension?.id ?? null, first.location);
      }
    });

    world.afterEvents.pistonActivate.subscribe((event) => {
      const block = event.block;
      if (block?.location) {
        this.wakeNear(event.dimension?.id ?? block.dimension?.id ?? null, block.location);
      }
    });

    world.afterEvents.entityHurt.subscribe(({ hurtEntity, damageSource }) => {
      this.handleEntityHurt(hurtEntity, damageSource, system.currentTick);
    });

    world.afterEvents.playerLeave.subscribe(({ playerId }) => {
      this.watching.delete(playerId);
    });

    world.afterEvents.playerDimensionChange?.subscribe((event) => {
      const player = event?.player;
      const toDimId = event?.toDimension?.id ?? null;
      this.invalidatePlayer(player, toDimId);
      if (event?.fromDimension?.id && event?.fromLocation) {
        this.invalidateNear(event.fromDimension.id, event.fromLocation, PORTAL_SPAWN_INVALIDATION_RADIUS);
      }
      if (toDimId && event?.toLocation) {
        this.invalidateNear(toDimId, event.toLocation, PORTAL_SPAWN_INVALIDATION_RADIUS);
      }
    });

    world.afterEvents.playerSpawn?.subscribe((event) => {
      const player = event?.player;
      let dimId = null;
      let loc = null;
      try {
        if (player?.isValid) {
          dimId = player.dimension?.id ?? null;
          loc = player.location ?? null;
        }
      } catch {
        dimId = null;
        loc = null;
      }
      this.invalidatePlayer(player, dimId);
      if (dimId && loc) {
        this.invalidateNear(dimId, loc, PORTAL_SPAWN_INVALIDATION_RADIUS);
      }
    });

    world.afterEvents.playerGameModeChange?.subscribe((event) => {
      const player = event.player;
      const state = player ? this.watching.get(player.id) : undefined;
      if (!state) {
        return;
      }
      const isSpec = isSpectatorGameMode(event.toGameMode);
      state.isSpectator = isSpec;
      state.lastGmReconcileTick = system.currentTick;
      if (isSpec && player.isValid) {
        this.showAll(player, state);
        state.list = [];
      }
    });

    system.afterEvents.scriptEventReceive.subscribe(
      ({ id, message, sourceEntity }) => {
        if (id !== "ishiga:hold") {
          return;
        }
        const holdUntil = system.currentTick + parseHoldTicks(message);
        for (const [playerId, state] of this.watching) {
          if (!sourceEntity || sourceEntity.id === playerId) {
            state.hold = holdUntil;
          }
        }
      },
      { namespaces: ["ishiga"] },
    );
  }

  /**
   * Executes one occlusion tick using the shared online `players` array from
   * Gallium's unified single scheduler.
   *
   * @param {readonly import("@minecraft/server").Player[]} players
   * @param {number} now
   */
  tick(players, now) {
    if (!this.enabled) {
      this.resetIdleWindow();
      return;
    }
    const ran = runIfPlayersOnline(players, () => {
      const begin = Date.now();
      if (this.since === 0) {
        this.since = begin;
      }

      this.budget.left = this.rays;
      for (let n = 0; n < players.length; n++) {
        const player = players[(n + now) % players.length];
        if (!player?.isValid) {
          continue;
        }
        try {
          let state = this.watching.get(player.id);
          if (!state) {
            state = {
              mobs: new Map(),
              list: [],
              soon: [],
              front: new WallCache(),
              back: new WallCache(),
              next: 0,
              hold: 0,
              turn: this.watching.size,
              dim: null,
              eye: null,
              dir: null,
              faced: null,
              moving: false,
              backEye: null,
              backDir: null,
              backSpot: null,
              isSpectator: isSpectatorGameMode(player.getGameMode()),
              lastGmReconcileTick: now,
            };
            this.watching.set(player.id, state);
          }

          this.updatePlayerLook(player, state, now);
          const share = this.budget.left - Math.floor(this.budget.left / (players.length - n));

          while (state.soon.length > 0 && this.budget.left > share) {
            const mob = state.soon.pop();
            mob.soon = false;
            if (mob.hidden && mob.e.isValid && !this.visitMob(player, state, mob, now)) {
              break;
            }
          }

          for (let i = state.list.length; i > 0 && this.budget.left > share; i--) {
            const mob = state.list[(state.next %= state.list.length)];
            if (mob.due <= now && mob.e.isValid && !this.visitMob(player, state, mob, now)) {
              break;
            }
            state.next += 1;
          }

          if (state.list.length > 0) {
            this.recheckStaleWalls(player, state, now);
          }
        } catch (err) {
          if (player.isValid && !isExpectedAwayError(err)) {
            console.warn(`ishiga: ${err} ${err?.stack}`);
          }
        }
      }
      this.spent += Date.now() - begin;
      this.windowTicks += 1;
      if (this.windowTicks >= 40) {
        const avgMs = this.spent / this.windowTicks;
        const isLagging = begin - this.since > this.windowTicks * 54;
        this.lastAvgMsPerTick = avgMs;
        this.rays = computeNextRayBudget(this.rays, avgMs, isLagging);
        this.spent = 0;
        this.windowTicks = 0;
        this.since = begin;
      }
    });

    if (!ran) {
      this.resetIdleWindow();
    }
  }

  resetIdleWindow() {
    this.since = 0;
    this.spent = 0;
    this.windowTicks = 0;
  }
}
