// Entity Culling BP runtime entry (ishiec:).
// Per-player server-side occlusion leases for 93 non-boss vanilla entities.
// Co-authored with TheDemonTuan (occlusion-lease design used with permission).

import { system, world } from "@minecraft/server";
import {
  ANGLE_STEP,
  CONE_COS,
  CULLABLE_ENTITY_IDS,
  FAR,
  FEW,
  GATHER_EXCLUDE_TYPES,
  GATHER_INTERVAL_TICKS,
  GRACE_TICKS,
  GRID,
  INITIAL_RAYS,
  LEAD,
  LEASE_TICKS,
  MAX_AFRESH_CHECKS,
  NEAR,
  RENEW_TICKS,
  WIDER,
  canReuseBackCameraSpot,
  castTransparentRay,
  computeApartStep,
  computeNextRayBudget,
  getLeaseAnimationName,
  isSpectatorGameMode,
  parseHoldTicks,
  runIfPlayersOnline,
  vecAdd,
  vecLen,
  vecSub,
} from "./core/occlusionLogic.js";

const GATHER_EXCLUDE_TYPES_ARG = [...GATHER_EXCLUDE_TYPES];
const watching = new Map();
const budget = { left: 0 };
let rays = INITIAL_RAYS;
let spent = 0;
let since = 0;

function createView() {
  return { at: null, slack: 0, walls: new Map() };
}

function isExpectedAwayError(err) {
  return /unloaded|outofworld|bounds|invalid/i.test(`${err?.name} ${err}`);
}

function castWallRay(dim, view, key, now) {
  const yaw = (key >> 8) * ANGLE_STEP;
  const pitch = ((key & 255) - 128) * ANGLE_STEP;
  const flat = Math.cos(pitch) * (FAR + 2);
  const w = {
    far: castTransparentRay(
      dim,
      view.at,
      {
        x: Math.sin(yaw) * flat,
        y: Math.sin(pitch) * (FAR + 2),
        z: Math.cos(yaw) * flat,
      },
      budget,
    ),
    from: view.at,
    at: now,
    used: now,
  };
  view.walls.delete(key);
  view.walls.set(key, w);
  return w;
}

function queryWall(dim, view, yaw, pitch, now) {
  const key = (((yaw % GRID) + GRID) % GRID) * 256 + pitch + 128;
  const cached = view.walls.get(key);
  if (cached) {
    const off = vecLen(vecSub(cached.from, view.at));
    if (off < 0.15 ? now - cached.at < 40 : off < view.slack && now - cached.at < 8) {
      cached.used = now;
      return cached.far;
    }
  }
  if (budget.left <= 0) {
    return undefined;
  }
  return castWallRay(dim, view, key, now).far;
}

function seesBody(dim, view, center, extent, coarse, turn, now) {
  const to = vecSub(center, view.at);
  const full = vecLen(to);
  const flat = Math.max(0.5, Math.hypot(to.x, to.z));
  const w = (extent.x * Math.abs(to.z) + extent.z * Math.abs(to.x)) / flat + WIDER;
  const up = to.y + extent.y + WIDER;
  const down = to.y - extent.y - WIDER;
  const near = Math.max(0.1, flat - w);
  const yaw = Math.atan2(to.x, to.z) / ANGLE_STEP;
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
      const far = queryWall(dim, view, y, q, now);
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

function tellEntity(mob, player, hideDistance, now) {
  mob.hidden = Boolean(hideDistance);
  mob.until = now + LEASE_TICKS;
  mob.told = hideDistance;
  if (!mob.e.isValid) {
    return;
  }
  try {
    mob.e.playAnimation(getLeaseAnimationName(hideDistance), {
      players: [player],
      controller: "ishiec",
      blendOutTime: 0,
    });
  } catch (err) {
    if (!isExpectedAwayError(err)) {
      console.warn(`ishiec: ${err} ${err?.stack}`);
    }
  }
}

function showEntity(mob, player, state, now, center) {
  tellEntity(mob, player, false, now);
  for (const other of state.list) {
    if (other.hidden && !other.soon && vecLen(vecSub(other.was, center)) < 5) {
      other.soon = true;
      state.soon.push(other);
    }
  }
}

function showAll(player, state) {
  for (const mob of state.mobs.values()) {
    if (mob.hidden && mob.e.isValid) {
      tellEntity(mob, player, false, 0);
    }
  }
  state.mobs.clear();
  state.soon.length = 0;
}

function invalidateWalls(state) {
  state.front.walls.clear();
  state.back.walls.clear();
  state.backEye = null;
  state.backDir = null;
  state.backSpot = null;
  for (const mob of state.list) {
    mob.due = 0;
  }
}

function gatherMobs(player, state, eye) {
  const seen = new Set();
  const candidates = player.dimension.getEntities({
    location: eye,
    maxDistance: FAR,
    excludeTypes: GATHER_EXCLUDE_TYPES_ARG,
  });
  for (const entity of candidates) {
    if (!CULLABLE_ENTITY_IDS.has(entity.typeId)) {
      continue;
    }
    seen.add(entity.id);
    if (!state.mobs.has(entity.id)) {
      state.mobs.set(entity.id, {
        e: entity,
        hidden: false,
        due: 0,
        until: 0,
        seen: 0,
        soon: false,
        told: false,
        was: entity.location,
      });
    }
  }
  for (const id of state.mobs.keys()) {
    if (!seen.has(id)) {
      state.mobs.delete(id);
    }
  }
  state.list = [...state.mobs.values()];
}

function probeCameraSpot(dim, eye, way, scale) {
  const length = vecLen(way) * scale;
  if (length <= 1e-6) {
    return eye;
  }
  const hitDist = castTransparentRay(
    dim,
    eye,
    { x: way.x * scale, y: way.y * scale, z: way.z * scale },
    budget,
  );
  const clamped = Math.max(0, Math.min(length, hitDist - 0.2));
  return vecAdd(eye, way, (scale / length) * clamped);
}

function updatePlayerLook(player, state, now) {
  const eye = player.getHeadLocation();
  const dir = player.getViewDirection();
  const step = state.eye ? vecSub(eye, state.eye) : { x: 0, y: 0, z: 0 };
  const dim = player.dimension;
  const stepLen = vecLen(step);

  if (state.dim !== dim.id || stepLen > 4) {
    showAll(player, state);
    state.list = [];
    invalidateWalls(state);
    state.dim = dim.id;
  }

  state.eye = eye;
  state.dir = dir;
  state.moving = stepLen > 0.02;

  if (now < state.hold || isSpectatorGameMode(player.getGameMode())) {
    showAll(player, state);
    state.list = [];
    return;
  }

  if ((now + state.turn) % GATHER_INTERVAL_TICKS === 0) {
    gatherMobs(player, state, eye);
  }

  if (state.list.length < FEW) {
    if (state.mobs.size > 0) {
      showAll(player, state);
    }
    state.list = [];
    return;
  }

  state.front.at = state.moving ? probeCameraSpot(dim, eye, step, LEAD) : eye;

  if (state.backSpot && canReuseBackCameraSpot(state.backEye, state.backDir, eye, dir)) {
    state.back.at = state.backSpot;
  } else {
    const backSpot = probeCameraSpot(dim, eye, { x: -dir.x, y: -dir.y, z: -dir.z }, 4);
    state.back.at = backSpot;
    state.backSpot = backSpot;
    state.backEye = eye;
    state.backDir = dir;
  }

  state.front.slack = Math.max(0.7, stepLen * 3);
  state.back.slack = state.front.slack * 1.5;
}

function evaluateMob(player, state, mob, now) {
  if (mob.hidden && now >= mob.until) {
    mob.hidden = false;
  }
  const box = mob.e.getAABB();
  const center = box.center;
  const to = vecSub(center, state.eye);
  const far = vecLen(to);

  if (far < NEAR + Math.max(box.extent.x, box.extent.y)) {
    if (mob.hidden) {
      tellEntity(mob, player, false, now);
    }
    mob.due = now + 4;
    return true;
  }

  if ((to.x * state.dir.x + to.y * state.dir.y + to.z * state.dir.z) / far < CONE_COS) {
    mob.due = now + 2;
    return true;
  }

  const again = !mob.hidden ? 0.25 : state.moving ? 2 : 1;
  const turn = mob.hidden ? ((now >> 2) + (now >> 5)) & 7 : 0;
  let seen = seesBody(player.dimension, state.front, center, box.extent, again, turn, now);
  if (seen === false) {
    seen = seesBody(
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
    if (mob.hidden) {
      showEntity(mob, player, state, now, center);
    }
    mob.seen = now;
    mob.due = now + GRACE_TICKS;
    return true;
  }

  const still = vecLen(vecSub(mob.was, center)) < 0.05 && !state.moving;
  mob.was = center;
  if (now - mob.seen < GRACE_TICKS) {
    mob.due = mob.seen + GRACE_TICKS;
    return true;
  }
  if (!mob.hidden || mob.until - now < RENEW_TICKS || Math.abs(far - mob.told) > 3) {
    tellEntity(mob, player, far, now);
  }
  mob.due = now + (still ? 12 : 2 + (far >> 3));
  return true;
}

function visitMob(player, state, mob, now) {
  budget.left -= 0.5;
  try {
    return evaluateMob(player, state, mob, now);
  } catch (err) {
    mob.due = now + 20;
    if (!isExpectedAwayError(err)) {
      console.warn(`ishiec: ${err} ${err?.stack}`);
    }
    return true;
  }
}

function recheckStaleWalls(player, state, now) {
  let remaining = MAX_AFRESH_CHECKS;
  for (const view of [state.front, state.back]) {
    for (const [key, w] of view.walls) {
      if (now - w.at < 15 || budget.left <= 0 || remaining <= 0) {
        break;
      }
      if (now - w.used > 40) {
        view.walls.delete(key);
      } else if (!state.moving && vecLen(vecSub(w.from, view.at)) < 0.15) {
        remaining -= 1;
        if (Math.abs(castWallRay(player.dimension, view, key, now).far - w.far) > 0.3) {
          invalidateWalls(state);
          return;
        }
      }
    }
  }
}

function wakeNear(dimId, location) {
  for (const state of watching.values()) {
    if (
      state.eye &&
      (!dimId || state.dim === dimId) &&
      vecLen(vecSub(location, state.eye)) < FAR + 8
    ) {
      invalidateWalls(state);
    }
  }
}

function startOcclusionEngine() {
  since = Date.now();

  world.afterEvents.playerBreakBlock.subscribe((event) => {
    const block = event.block;
    if (block?.location) {
      wakeNear(event.dimension?.id ?? block.dimension?.id ?? null, block.location);
    }
  });

  world.afterEvents.explosion.subscribe((event) => {
    const first = event.getImpactedBlocks()[0];
    if (first?.location) {
      wakeNear(event.dimension?.id ?? first.dimension?.id ?? null, first.location);
    }
  });

  world.afterEvents.pistonActivate.subscribe((event) => {
    const block = event.block;
    if (block?.location) {
      wakeNear(event.dimension?.id ?? block.dimension?.id ?? null, block.location);
    }
  });

  world.afterEvents.playerLeave.subscribe(({ playerId }) => {
    watching.delete(playerId);
  });

  system.afterEvents.scriptEventReceive.subscribe(
    ({ id, message, sourceEntity }) => {
      if (id !== "ishiec:hold") {
        return;
      }
      const holdUntil = system.currentTick + parseHoldTicks(message);
      for (const [playerId, state] of watching) {
        if (!sourceEntity || sourceEntity.id === playerId) {
          state.hold = holdUntil;
        }
      }
    },
    { namespaces: ["ishiec"] },
  );

  system.runInterval(() => {
    const players = world.getPlayers();
    runIfPlayersOnline(players, () => {
      const now = system.currentTick;
      const begin = Date.now();
      if (now % 40 === 0) {
        const isLagging = since > 0 && begin - since > 40 * 54;
        rays = computeNextRayBudget(rays, spent / 40, isLagging);
        spent = 0;
        since = begin;
      }

      budget.left = rays;
      for (let n = 0; n < players.length; n++) {
        const player = players[(n + now) % players.length];
        if (!player?.isValid) {
          continue;
        }
        let state = watching.get(player.id);
        if (!state) {
          state = {
            mobs: new Map(),
            list: [],
            soon: [],
            front: createView(),
            back: createView(),
            next: 0,
            hold: 0,
            turn: watching.size,
            dim: null,
            eye: null,
            dir: null,
            moving: false,
            backEye: null,
            backDir: null,
            backSpot: null,
          };
          watching.set(player.id, state);
        }

        try {
          updatePlayerLook(player, state, now);
          const share = budget.left - Math.floor(budget.left / (players.length - n));

          while (state.soon.length > 0 && budget.left > share) {
            const mob = state.soon.shift();
            mob.soon = false;
            if (mob.hidden && mob.e.isValid && !visitMob(player, state, mob, now)) {
              break;
            }
          }

          for (let i = state.list.length; i > 0 && budget.left > share; i--) {
            const mob = state.list[(state.next %= state.list.length)];
            if (mob.due <= now && mob.e.isValid && !visitMob(player, state, mob, now)) {
              break;
            }
            state.next += 1;
          }

          if (state.list.length > 0) {
            recheckStaleWalls(player, state, now);
          }
        } catch (err) {
          if (player.isValid && !isExpectedAwayError(err)) {
            console.warn(`ishiec: ${err} ${err?.stack}`);
          }
        }
      }
      spent += Date.now() - begin;
    });
  }, 1);
}

world.afterEvents.worldLoad.subscribe(() => {
  startOcclusionEngine();
});
