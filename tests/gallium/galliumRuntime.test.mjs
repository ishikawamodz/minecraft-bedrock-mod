import assert from "node:assert/strict";
import module from "node:module";
import { describe, it } from "node:test";

// In-memory @minecraft/server 2.6.0 mock injected via Node 22 module.registerHooks
const mockState = {
  currentTick: 100,
  players: [],
  entitiesById: new Map(),
  events: {
    playerBreakBlock: [],
    playerPlaceBlock: [],
    explosion: [],
    pistonActivate: [],
    entityHurt: [],
    playerLeave: [],
    playerGameModeChange: [],
    scriptEventReceive: [],
  },
  scheduledRuns: [],
};

const makeEventSignal = (key) => ({
  subscribe(fn) {
    mockState.events[key].push(fn);
    return fn;
  },
});

const mockServerModule = {
  CommandPermissionLevel: { Any: 0, GameDirectors: 1, Admin: 2, Host: 3, Owner: 4 },
  CustomCommandParamType: { String: "String", Boolean: "Boolean" },
  CustomCommandStatus: { Success: 0, Failure: 1 },
  PlayerPermissionLevel: { Visitor: 0, Member: 1, Operator: 2 },
  system: {
    get currentTick() {
      return mockState.currentTick;
    },
    run(fn) {
      mockState.scheduledRuns.push(fn);
      fn();
      return mockState.scheduledRuns.length;
    },
    afterEvents: {
      scriptEventReceive: makeEventSignal("scriptEventReceive"),
    },
  },
  world: {
    getPlayers: () => mockState.players,
    getAllPlayers: () => mockState.players,
    getEntity: (id) => mockState.entitiesById.get(id),
    afterEvents: {
      playerBreakBlock: makeEventSignal("playerBreakBlock"),
      playerPlaceBlock: makeEventSignal("playerPlaceBlock"),
      explosion: makeEventSignal("explosion"),
      pistonActivate: makeEventSignal("pistonActivate"),
      entityHurt: makeEventSignal("entityHurt"),
      playerLeave: makeEventSignal("playerLeave"),
      playerGameModeChange: makeEventSignal("playerGameModeChange"),
    },
  },
};

globalThis.__GALLIUM_MOCK_MC__ = mockServerModule;

module.registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "@minecraft/server") {
      return { url: "mock:@minecraft/server-gallium", shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url === "mock:@minecraft/server-gallium") {
      return {
        format: "module",
        shortCircuit: true,
        source: `
          const m = globalThis.__GALLIUM_MOCK_MC__;
          export const CommandPermissionLevel = m.CommandPermissionLevel;
          export const CustomCommandParamType = m.CustomCommandParamType;
          export const CustomCommandStatus = m.CustomCommandStatus;
          export const PlayerPermissionLevel = m.PlayerPermissionLevel;
          export const system = m.system;
          export const world = m.world;
        `,
      };
    }
    return nextLoad(url, context);
  },
});

const { OcclusionEngine } = await import("../../packs/gallium/bp/scripts/runtime/cullingEngine.js");
const {
  handleCullingCommand,
  handleHotspotsCommand,
  handleStatusCommand,
  handleToggleCommand,
  handleTpsCommand,
} = await import("../../packs/gallium/bp/scripts/runtime/commands.js");
const { WallCache } = await import("../../packs/gallium/bp/scripts/runtime/wallCache.js");
const { BARE_REVEAL_TICKS, LEASE_TICKS, RENEW_TICKS } = await import(
  "../../packs/gallium/bp/scripts/core/occlusionLogic.js"
);

function makeMockMob(id, loc, { nameTag = "", typeId = "minecraft:cow" } = {}) {
  const animations = [];
  return {
    id,
    typeId,
    isValid: true,
    nameTag,
    location: { ...loc },
    animations,
    getAABB() {
      return { center: { ...this.location }, extent: { x: 0.45, y: 0.7, z: 0.45 } };
    },
    getRotation() {
      return { y: 0 };
    },
    getComponent() {
      return { value: 0 };
    },
    playAnimation(name, opts) {
      animations.push({ name, opts });
    },
  };
}

function makeMockPlayer(id, dim, eye, dir) {
  return {
    id,
    typeId: "minecraft:player",
    isValid: true,
    dimension: dim,
    getHeadLocation: () => ({ ...eye }),
    getViewDirection: () => ({ ...dir }),
    getGameMode: () => "Survival",
  };
}

function makePlayerState(eye, dir) {
  const front = new WallCache();
  const back = new WallCache();
  front.at = { ...eye };
  back.at = { ...eye };
  return {
    mobs: new Map(),
    list: [],
    soon: [],
    front,
    back,
    next: 0,
    hold: 0,
    turn: 0,
    dim: "minecraft:overworld",
    eye: { ...eye },
    dir: { ...dir },
    faced: { ...dir },
    moving: false,
    backEye: null,
    backDir: null,
    backSpot: null,
    isSpectator: false,
    lastGmReconcileTick: 0,
  };
}

describe("Gallium runtime engine & /ga:* command authorization", () => {
  it("refreshes existing.keep in gatherMobs() so newly name-tagged pile mobs are immediately protected", () => {
    const engine = new OcclusionEngine();
    const entities = [];
    for (let i = 0; i < 20; i++) {
      entities.push(makeMockMob(`cow_${i}`, { x: 10, y: 64, z: 10 }));
    }
    const dim = { id: "minecraft:overworld", getEntities: () => entities };
    const eye = { x: 0, y: 64, z: 0 };
    const player = makeMockPlayer("p1", dim, eye, { x: 1, y: 0, z: 0 });
    const state = makePlayerState(eye, { x: 1, y: 0, z: 0 });

    engine.gatherMobs(player, state, eye);
    const piledMob = state.list.find((m) => m.pile);
    assert.ok(piledMob, "expected at least one mob to be pile-culled in a 20-cow pen");
    assert.equal(piledMob.keep, false);

    // Name-tag the piled mob in-place and re-gather
    piledMob.e.nameTag = "Bessie";
    engine.gatherMobs(player, state, eye);
    assert.equal(piledMob.keep, true, "existing.keep must refresh when entity receives a nameTag");
    assert.equal(piledMob.pile, false, "newly named mob must immediately leave pile-culled state");
  });

  it("skips playAnimation packets for off-screen piled mobs beyond NEAR while culling close piled mobs", () => {
    const engine = new OcclusionEngine();
    const dim = { id: "minecraft:overworld", getBlockFromRay: () => null };
    const eye = { x: 0, y: 64, z: 0 };
    const dir = { x: 0, y: 0, z: 1 }; // looking +Z
    const player = makeMockPlayer("p1", dim, eye, dir);
    const state = makePlayerState(eye, dir);

    // Far piled mob behind the player (-Z, distance 20 > NEAR)
    const farBehind = makeMockMob("far_behind", { x: 0, y: 64, z: -20 });
    const farEntry = {
      e: farBehind,
      hidden: false,
      due: 0,
      until: 0,
      seen: 0,
      soon: false,
      off: false,
      told: false,
      sure: 0,
      was: farBehind.location,
      at: farBehind.location,
      body: { x: 0.45, y: 0.7, z: 0.45 },
      looks: "cow",
      pile: true,
      over: false,
      bare: 0,
      keep: false,
    };

    engine.evaluateMob(player, state, farEntry, 200);
    assert.equal(farEntry.off, true);
    assert.equal(farBehind.animations.length, 0, "off-screen piled mob > NEAR must skip playAnimation");

    // Close piled mob behind the player (-Z, distance 4: CLOSE < 4 <= NEAR)
    const closeBehind = makeMockMob("close_behind", { x: 0, y: 64, z: -4 });
    const closeEntry = {
      ...farEntry,
      e: closeBehind,
      off: false,
      was: closeBehind.location,
      at: closeBehind.location,
    };
    engine.evaluateMob(player, state, closeEntry, 200);
    assert.equal(closeEntry.off, false);
    assert.equal(closeEntry.hidden, true);
    assert.equal(closeBehind.animations.length, 1, "close piled mob (CLOSE < d <= NEAR) must still pile-cull");
  });

  it("skips seesBody raycasts after 8 stationary confirmations and resets sure on invalidateWalls or movement", () => {
    const engine = new OcclusionEngine();
    let seesBodyCalls = 0;
    engine.seesBody = () => {
      seesBodyCalls += 1;
      return false; // occluded behind wall
    };

    const dim = { id: "minecraft:overworld", getBlockFromRay: () => null };
    const eye = { x: 0, y: 64, z: 0 };
    const dir = { x: 0, y: 0, z: 1 };
    const player = makeMockPlayer("p1", dim, eye, dir);
    const state = makePlayerState(eye, dir);

    const mobEntity = makeMockMob("zombie_1", { x: 0, y: 64, z: 20 });
    const mob = {
      e: mobEntity,
      hidden: false,
      due: 0,
      until: 0,
      seen: 0,
      soon: false,
      off: false,
      told: false,
      sure: 0,
      was: { ...mobEntity.location },
      at: { ...mobEntity.location },
      body: { x: 0.45, y: 0.9, z: 0.45 },
      looks: "zombie",
      pile: false,
      over: false,
      bare: 0,
      keep: false,
    };
    state.list = [mob];
    state.mobs.set(mobEntity.id, mob);

    // 8 occluded evaluations (front + back = 2 seesBody calls each) build sure from 0 -> 8
    let now = 100;
    for (let i = 0; i < 8; i++) {
      engine.evaluateMob(player, state, mob, now);
      now += 12;
    }
    assert.equal(mob.hidden, true);
    assert.equal(mob.sure, 8);
    assert.equal(seesBodyCalls, 16);

    // 9th evaluation while stationary and lease fresh: 0 seesBody calls, 0 new animations
    const animsBefore = mobEntity.animations.length;
    const freshTick = mob.until - RENEW_TICKS - 5;
    engine.evaluateMob(player, state, mob, freshTick);
    assert.equal(seesBodyCalls, 16, "stationary hidden mob with sure >= 8 must skip seesBody raycasts");
    assert.equal(mobEntity.animations.length, animsBefore);

    // When lease nears expiry (mob.until - now < RENEW_TICKS), renews lease without raycasting
    const renewTick = mob.until - RENEW_TICKS + 1;
    engine.evaluateMob(player, state, mob, renewTick);
    assert.equal(seesBodyCalls, 16, "lease renewal on sure >= 8 stationary mob must still skip raycasts");
    assert.equal(mobEntity.animations.length, animsBefore + 1);

    // invalidateWalls resets sure to 0 and resumes raycasting
    engine.invalidateWalls(state);
    assert.equal(mob.sure, 0);
    engine.evaluateMob(player, state, mob, renewTick + 1);
    assert.equal(seesBodyCalls, 18, "invalidateWalls must reset sure and resume raycasting");

    // Rebuild sure to 8, then move mob -> resets sure and raycasts
    mob.sure = 8;
    mobEntity.location.x += 1.0;
    engine.evaluateMob(player, state, mob, renewTick + 13);
    assert.equal(seesBodyCalls, 20, "mob movement must reset sure and resume raycasting");
  });

  it("skips getAABB/computeLooksKey/assignPileCulling in gatherMobs() when fewer than FEW (8) cullable mobs are nearby", () => {
    const engine = new OcclusionEngine();
    let getAabbCalls = 0;
    const entities = [];
    for (let i = 0; i < 7; i++) {
      const mob = makeMockMob(`cow_${i}`, { x: 10 + i, y: 64, z: 10 });
      mob.getAABB = () => {
        getAabbCalls += 1;
        return { center: { ...mob.location }, extent: { x: 0.45, y: 0.7, z: 0.45 } };
      };
      entities.push(mob);
    }
    const dim = { id: "minecraft:overworld", getEntities: () => entities };
    const eye = { x: 0, y: 64, z: 0 };
    const player = makeMockPlayer("p1", dim, eye, { x: 1, y: 0, z: 0 });
    const state = makePlayerState(eye, { x: 1, y: 0, z: 0 });

    engine.gatherMobs(player, state, eye);
    assert.equal(getAabbCalls, 0, "gatherMobs() must call getAABB() 0 times when < FEW mobs are nearby");
    assert.equal(state.mobs.size, 0);
    assert.equal(state.list.length, 0);
  });

  it("never un-culls piled mobs on trident-killer/environmental damage while revealing player-attributed and mob-attacks-player hits with now + LEASE_TICKS", () => {
    mockState.events.entityHurt.length = 0;
    mockState.entitiesById.clear();
    mockState.currentTick = 500;

    const engine = new OcclusionEngine();
    engine.subscribeEvents();

    const dim = { id: "minecraft:overworld" };
    const eye = { x: 0, y: 64, z: 0 };
    const player = makeMockPlayer("p1", dim, eye, { x: 0, y: 0, z: 1 });
    mockState.entitiesById.set("p1", player);

    const makeHiddenPiledMob = (id) => {
      const mobEntity = makeMockMob(id, { x: 0, y: 64, z: 10 });
      return {
        mobEntity,
        mob: {
          e: mobEntity,
          hidden: true,
          due: 600,
          until: 700,
          seen: 0,
          soon: false,
          off: false,
          told: 10,
          sure: 4,
          was: mobEntity.location,
          at: mobEntity.location,
          body: { x: 0.45, y: 0.7, z: 0.45 },
          looks: "cow",
          pile: true,
          over: false,
          bare: 0,
          keep: false,
        },
      };
    };

    const { mobEntity, mob } = makeHiddenPiledMob("cow_piled");
    const state = makePlayerState(eye, { x: 0, y: 0, z: 1 });
    state.mobs.set(mobEntity.id, mob);
    state.list = [mob];
    engine.watching.set("p1", state);

    const hurtHandler = mockState.events.entityHurt[0];

    // 1. Non-player damage (trident killer without player owner, magma, suffocation, mob-vs-mob) MUST NOT un-cull
    hurtHandler({ hurtEntity: mobEntity, damageSource: {} });
    hurtHandler({ hurtEntity: mobEntity, damageSource: { damagingEntity: { id: "trident_1", typeId: "minecraft:thrown_trident" } } });
    hurtHandler({ hurtEntity: mobEntity, damageSource: { damagingEntity: { id: "skel_1", typeId: "minecraft:skeleton" } } });
    assert.equal(mob.hidden, true, "non-player kill-chamber damage must not un-cull piled mobs");
    assert.equal(mobEntity.animations.length, 0);

    // 2. Player-attributed damage reveals with until === now + LEASE_TICKS (not 60)
    hurtHandler({ hurtEntity: mobEntity, damageSource: { damagingEntity: player } });
    assert.equal(mob.hidden, false);
    assert.equal(mob.sure, 0);
    assert.equal(mob.bare, 500 + BARE_REVEAL_TICKS);
    assert.equal(mob.until, 500 + LEASE_TICKS);
    assert.equal(mobEntity.animations.at(-1)?.name, "animation.ishiga.show");

    // 3. Mob-attacks-player reveals the attacking piled mob with until === now + LEASE_TICKS
    const { mobEntity: attackerMobEntity, mob: attackerMob } = makeHiddenPiledMob("zombie_piled");
    state.mobs.set(attackerMobEntity.id, attackerMob);
    state.list.push(attackerMob);
    mockState.currentTick = 650;
    hurtHandler({ hurtEntity: player, damageSource: { damagingEntity: attackerMobEntity } });
    assert.equal(attackerMob.hidden, false);
    assert.equal(attackerMob.bare, 650 + BARE_REVEAL_TICKS);
    assert.equal(attackerMob.until, 650 + LEASE_TICKS);
    assert.equal(attackerMobEntity.animations.at(-1)?.name, "animation.ishiga.show");
  });

  it("handles throwing/invalid damagingEntity getters cleanly in handleEntityHurt without un-culling piled mobs", () => {
    const engine = new OcclusionEngine();
    const dim = { id: "minecraft:overworld" };
    const eye = { x: 0, y: 64, z: 0 };
    const player = makeMockPlayer("p1", dim, eye, { x: 0, y: 0, z: 1 });
    mockState.entitiesById.set("p1", player);

    const mobEntity = makeMockMob("cow_invalid_attacker", { x: 0, y: 64, z: 10 });
    const mob = {
      e: mobEntity,
      hidden: true,
      due: 600,
      until: 700,
      seen: 0,
      soon: false,
      off: false,
      told: 10,
      sure: 4,
      was: mobEntity.location,
      at: mobEntity.location,
      body: { x: 0.45, y: 0.7, z: 0.45 },
      looks: "cow",
      pile: true,
      over: false,
      bare: 0,
      keep: false,
    };
    const state = makePlayerState(eye, { x: 0, y: 0, z: 1 });
    state.mobs.set(mobEntity.id, mob);
    state.list = [mob];
    engine.watching.set("p1", state);

    const throwingAttacker = {
      get typeId() {
        throw new Error("Entity is invalid");
      },
      get id() {
        throw new Error("Entity is invalid");
      },
    };

    assert.doesNotThrow(() => {
      engine.handleEntityHurt(mobEntity, { damagingEntity: throwingAttacker }, 700);
    });
    assert.equal(mob.hidden, true, "throwing damagingEntity must not un-cull piled mobs");
    assert.equal(mobEntity.animations.length, 0);
  });

  it("leaks zero watching entries across multi-player disconnect & invalid-entity soak cycles", () => {
    mockState.events.playerLeave.length = 0;
    const engine = new OcclusionEngine();
    engine.subscribeEvents();
    const leaveHandler = mockState.events.playerLeave[0];

    const dim = {
      id: "minecraft:overworld",
      getEntities: () => [],
      getBlockFromRay: () => null,
    };

    for (let cycle = 0; cycle < 20; cycle++) {
      const players = [];
      for (let i = 0; i < 8; i++) {
        const p = makeMockPlayer(`p_${cycle}_${i}`, dim, { x: i * 5, y: 64, z: 0 }, { x: 0, y: 0, z: 1 });
        if (i === 7) {
          p.isValid = false; // invalid player mid-tick
        }
        players.push(p);
      }
      engine.tick(players, 100 + cycle * 20);
      for (const p of players) {
        leaveHandler({ playerId: p.id });
      }
    }

    assert.equal(engine.watching.size, 0, "watching Map must leak zero entries after disconnects");
  });

  it("rejects non-Operator players on /ga:status, /ga:culling, /ga:hotspots, /ga:toggle while allowing /ga:tps", async () => {
    const { TpsTracker } = await import("../../packs/gallium/bp/scripts/core/tpsTracker.js");
    const tpsTracker = new TpsTracker();
    tpsTracker.recordSample(1000);
    tpsTracker.recordSample(2000);

    const engine = new OcclusionEngine();
    const store = {
      tpsTracker,
      counters: { piston: 0, explosion: 0, projectiles: 0, vehicles: 0, falling_blocks: 0 },
      isGuardEnabled: () => true,
      getTotalInterventions: () => 0,
      setGuardEnabled: () => {},
    };
    const nonOpOrigin = {
      sourceEntity: {
        isValid: true,
        playerPermissionLevel: mockServerModule.PlayerPermissionLevel.Member,
        commandPermissionLevel: mockServerModule.CommandPermissionLevel.Any,
      },
    };

    const tpsRes = handleTpsCommand(store);
    assert.equal(tpsRes.status, mockServerModule.CustomCommandStatus.Success);

    for (const res of [
      handleStatusCommand(nonOpOrigin, store, engine),
      handleCullingCommand(nonOpOrigin, engine),
      handleHotspotsCommand(nonOpOrigin),
      handleToggleCommand(nonOpOrigin, store, "piston", false),
    ]) {
      assert.equal(res.status, mockServerModule.CustomCommandStatus.Failure);
      assert.match(res.message, /Only Operators/);
    }
  });
});
