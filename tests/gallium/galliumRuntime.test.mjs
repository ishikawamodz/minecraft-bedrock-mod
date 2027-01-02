import assert from "node:assert/strict";
import module from "node:module";
import { describe, it } from "node:test";

// In-memory @minecraft/server 2.12.0 + @minecraft/server-ui 2.0.0 mock injected via Node 22 module.registerHooks
const mockState = {
  currentTick: 100,
  players: [],
  entitiesById: new Map(),
  dimensionsById: new Map(),
  events: {
    playerBreakBlock: [],
    playerPlaceBlock: [],
    explosion: [],
    pistonActivate: [],
    entityHurt: [],
    playerLeave: [],
    playerDimensionChange: [],
    playerSpawn: [],
    playerGameModeChange: [],
    scriptEventReceive: [],
  },
  scheduledRuns: [],
  formResponses: [],
  shownForms: [],
};

const makeEventSignal = (key) => ({
  subscribe(fn) {
    mockState.events[key].push(fn);
    return fn;
  },
});

const mockServerModule = {
  CommandPermissionLevel: { Any: 0, GameDirectors: 1, Admin: 2, Host: 3, Owner: 4 },
  CustomCommandParamType: { String: "String", Boolean: "Boolean", Integer: "Integer", Enum: "Enum" },
  CustomCommandStatus: { Success: 0, Failure: 1 },
  PlayerPermissionLevel: { Visitor: 0, Member: 1, Operator: 2 },
  dynamicProperties: new Map(),
  system: {
    get currentTick() {
      return mockState.currentTick;
    },
    run(fn) {
      mockState.scheduledRuns.push(fn);
      fn();
      return mockState.scheduledRuns.length;
    },
    runTimeout(fn) {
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
    getDimension: (id) => mockState.dimensionsById.get(id) ?? { id },
    getDynamicProperty: (k) => mockServerModule.dynamicProperties.get(k),
    setDynamicProperty: (k, v) => {
      if (v === undefined) mockServerModule.dynamicProperties.delete(k);
      else mockServerModule.dynamicProperties.set(k, v);
    },
    afterEvents: {
      playerBreakBlock: makeEventSignal("playerBreakBlock"),
      playerPlaceBlock: makeEventSignal("playerPlaceBlock"),
      explosion: makeEventSignal("explosion"),
      pistonActivate: makeEventSignal("pistonActivate"),
      entityHurt: makeEventSignal("entityHurt"),
      playerLeave: makeEventSignal("playerLeave"),
      playerDimensionChange: makeEventSignal("playerDimensionChange"),
      playerSpawn: makeEventSignal("playerSpawn"),
      playerGameModeChange: makeEventSignal("playerGameModeChange"),
    },
  },
};

class MockActionFormData {
  constructor() {
    this.kind = "action";
    this._title = "";
    this._body = "";
    this._buttons = [];
  }
  title(t) { this._title = t; return this; }
  body(b) { this._body = b; return this; }
  button(text, iconPath) { this._buttons.push({ text, iconPath }); return this; }
  async show(player) {
    mockState.shownForms.push({ kind: this.kind, title: this._title, body: this._body, buttons: this._buttons, playerId: player?.id });
    return mockState.formResponses.shift() ?? { canceled: true, cancelationReason: "UserClosed" };
  }
}

class MockModalFormData {
  constructor() {
    this.kind = "modal";
    this._title = "";
    this._fields = [];
  }
  title(t) { this._title = t; return this; }
  toggle(label, opts) { this._fields.push({ type: "toggle", label, opts }); return this; }
  textField(label, placeholder, opts) { this._fields.push({ type: "textField", label, placeholder, opts }); return this; }
  async show(player) {
    mockState.shownForms.push({ kind: this.kind, title: this._title, fields: this._fields, playerId: player?.id });
    return mockState.formResponses.shift() ?? { canceled: true, cancelationReason: "UserClosed" };
  }
}

class MockMessageFormData {
  constructor() {
    this.kind = "message";
    this._title = "";
    this._body = "";
    this._button1 = "";
    this._button2 = "";
  }
  title(t) { this._title = t; return this; }
  body(b) { this._body = b; return this; }
  button1(b) { this._button1 = b; return this; }
  button2(b) { this._button2 = b; return this; }
  async show(player) {
    mockState.shownForms.push({
      kind: this.kind,
      title: this._title,
      body: this._body,
      button1: this._button1,
      button2: this._button2,
      playerId: player?.id,
    });
    return mockState.formResponses.shift() ?? { canceled: true, cancelationReason: "UserClosed" };
  }
}

const mockUiModule = {
  ActionFormData: MockActionFormData,
  MessageFormData: MockMessageFormData,
  ModalFormData: MockModalFormData,
  FormCancelationReason: { UserBusy: "UserBusy", UserClosed: "UserClosed" },
};

globalThis.__GALLIUM_MOCK_MC__ = mockServerModule;
globalThis.__GALLIUM_MOCK_UI__ = mockUiModule;

module.registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "@minecraft/server") {
      return { url: "mock:@minecraft/server-gallium", shortCircuit: true };
    }
    if (specifier === "@minecraft/server-ui") {
      return { url: "mock:@minecraft/server-ui-gallium", shortCircuit: true };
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
    if (url === "mock:@minecraft/server-ui-gallium") {
      return {
        format: "module",
        shortCircuit: true,
        source: `
          const u = globalThis.__GALLIUM_MOCK_UI__;
          export const ActionFormData = u.ActionFormData;
          export const MessageFormData = u.MessageFormData;
          export const ModalFormData = u.ModalFormData;
          export const FormCancelationReason = u.FormCancelationReason;
        `,
      };
    }
    return nextLoad(url, context);
  },
});

const { OcclusionEngine } = await import("../../packs/gallium/bp/scripts/runtime/cullingEngine.js");
const { GalliumStore } = await import("../../packs/gallium/bp/scripts/runtime/stateStore.js");
const {
  handleCrowdCommand,
  handleCullingCommand,
  handleGuiCommand,
  handleHelpCommand,
  handleHotspotsCommand,
  handleStatusCommand,
  handleToggleCommand,
  handleTpsCommand,
  registerGalliumCommands,
} = await import("../../packs/gallium/bp/scripts/runtime/commands.js");
const { openGalliumGui } = await import("../../packs/gallium/bp/scripts/runtime/gui.js");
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

    // Very close piled mob behind the player (-Z, distance 4 <= CLOSE = 6.0) must NOT pile-cull
    const veryCloseBehind = makeMockMob("very_close_behind", { x: 0, y: 64, z: -4 });
    const veryCloseEntry = {
      ...farEntry,
      e: veryCloseBehind,
      off: false,
      was: veryCloseBehind.location,
      at: veryCloseBehind.location,
    };
    engine.evaluateMob(player, state, veryCloseEntry, 200);
    assert.equal(veryCloseEntry.hidden, false, "mob within CLOSE (6.0b) must never pile-cull");
    assert.equal(veryCloseBehind.animations.length, 0);

    // Close piled mob behind the player (-Z, distance 7: CLOSE < 7 <= NEAR)
    const closeBehind = makeMockMob("close_behind", { x: 0, y: 64, z: -7 });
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
      handleToggleCommand(nonOpOrigin, store, "culling", false),
      handleCrowdCommand(nonOpOrigin, store, engine, 40),
    ]) {
      assert.equal(res.status, mockServerModule.CustomCommandStatus.Failure);
      assert.match(res.message, /Only Operators/);
    }
  });

  it("/ga:crowd validates caps, persists to GalliumStore, and immediately un-culls mob.over entities when set back to 0", () => {
    mockServerModule.dynamicProperties.clear();
    mockState.currentTick = 1000;
    const store = new GalliumStore();
    const engine = new OcclusionEngine();
    const opOrigin = {
      sourceEntity: {
        isValid: true,
        playerPermissionLevel: mockServerModule.PlayerPermissionLevel.Operator,
        commandPermissionLevel: mockServerModule.CommandPermissionLevel.GameDirectors,
      },
    };

    const dim = { id: "minecraft:overworld" };
    const eye = { x: 0, y: 64, z: 0 };
    const player = makeMockPlayer("p_crowd", dim, eye, { x: 0, y: 0, z: 1 });
    mockState.players = [player];
    mockState.entitiesById.set("p_crowd", player);

    // Invalid caps rejected
    for (const badCap of [15, -5, 250]) {
      const badRes = handleCrowdCommand(opOrigin, store, engine, badCap);
      assert.equal(badRes.status, mockServerModule.CustomCommandStatus.Failure);
    }

    // Valid caps persisted (70, 40)
    const res70 = handleCrowdCommand(opOrigin, store, engine, 70);
    assert.equal(res70.status, mockServerModule.CustomCommandStatus.Success);
    assert.equal(store.getCrowdCap(), 70);
    assert.equal(engine.crowdCap, 70);

    const res40 = handleCrowdCommand(opOrigin, store, engine, 40);
    assert.equal(res40.status, mockServerModule.CustomCommandStatus.Success);
    assert.equal(store.getCrowdCap(), 40);
    assert.equal(engine.crowdCap, 40);

    // Reload into fresh GalliumStore confirms persistence
    const reloaded = new GalliumStore();
    reloaded.loadFromWorld();
    assert.equal(reloaded.getCrowdCap(), 40);

    // Simulate a mob hidden solely by mob.over and a mob hidden by mob.pile
    const overEntity = makeMockMob("cow_over", { x: 0, y: 64, z: 45 });
    const pileEntity = makeMockMob("cow_pile", { x: 0, y: 64, z: 15 });
    const state = makePlayerState(eye, { x: 0, y: 0, z: 1 });
    const overMob = {
      e: overEntity,
      hidden: true,
      due: 1200,
      until: 1200,
      seen: 0,
      soon: false,
      off: false,
      told: 45,
      sure: 0,
      was: overEntity.location,
      at: overEntity.location,
      body: { x: 0.45, y: 0.7, z: 0.45 },
      looks: "cow",
      pile: false,
      over: true,
      bare: 0,
      keep: false,
      exempt: false,
    };
    const pileMob = {
      ...overMob,
      e: pileEntity,
      was: pileEntity.location,
      at: pileEntity.location,
      pile: true,
      over: false,
    };
    state.mobs.set(overEntity.id, overMob);
    state.mobs.set(pileEntity.id, pileMob);
    state.list = [overMob, pileMob];
    engine.watching.set("p_crowd", state);

    // /ga:crowd 0 immediately un-culls mob.over while leaving mob.pile untouched
    const res0 = handleCrowdCommand(opOrigin, store, engine, 0);
    assert.equal(res0.status, mockServerModule.CustomCommandStatus.Success);
    assert.equal(store.getCrowdCap(), 0);
    assert.equal(engine.crowdCap, 0);
    assert.equal(overMob.over, false);
    assert.equal(overMob.hidden, false);
    assert.equal(overEntity.animations.at(-1)?.name, "animation.ishiga.show");
    assert.equal(pileMob.hidden, true, "piled mob must remain hidden when only crowd cap disables");
  });

  it("/ga:toggle persists and live-toggles culling, items, xp, and fog subsystems", () => {
    mockServerModule.dynamicProperties.clear();
    const store = new GalliumStore();
    const engine = new OcclusionEngine();
    const opOrigin = {
      sourceEntity: {
        isValid: true,
        playerPermissionLevel: mockServerModule.PlayerPermissionLevel.Operator,
        commandPermissionLevel: mockServerModule.CommandPermissionLevel.GameDirectors,
      },
    };

    const dim = { id: "minecraft:overworld" };
    const eye = { x: 0, y: 64, z: 0 };
    const player = makeMockPlayer("p_sub", dim, eye, { x: 0, y: 0, z: 1 });
    mockState.players = [player];
    mockState.entitiesById.set("p_sub", player);

    const hiddenEntity = makeMockMob("zombie_hidden", { x: 0, y: 64, z: 25 });
    const state = makePlayerState(eye, { x: 0, y: 0, z: 1 });
    const hiddenMob = {
      e: hiddenEntity,
      hidden: true,
      due: 1200,
      until: 1200,
      seen: 0,
      soon: false,
      off: false,
      told: 25,
      sure: 0,
      was: hiddenEntity.location,
      at: hiddenEntity.location,
      body: { x: 0.45, y: 0.9, z: 0.45 },
      looks: "zombie",
      pile: false,
      over: false,
      bare: 0,
      keep: false,
      exempt: false,
    };
    state.mobs.set(hiddenEntity.id, hiddenMob);
    state.list = [hiddenMob];
    engine.watching.set("p_sub", state);

    const fogEvents = [];
    let xpResetCalls = 0;
    const hooks = {
      engine,
      fogManager: { setEnabled: (v) => fogEvents.push(v) },
      xpClumper: { resetIdle: () => { xpResetCalls += 1; } },
    };

    // Toggle culling OFF -> reveals all hidden mobs immediately via showAll
    const cullOff = handleToggleCommand(opOrigin, store, "culling", false, hooks);
    assert.equal(cullOff.status, mockServerModule.CustomCommandStatus.Success);
    assert.equal(store.isSubsystemEnabled("culling"), false);
    assert.equal(engine.enabled, false);
    assert.equal(hiddenMob.hidden, false);
    assert.equal(hiddenEntity.animations.at(-1)?.name, "animation.ishiga.show");
    assert.equal(state.list.length, 0);

    // Toggle items OFF
    const itemsOff = handleToggleCommand(opOrigin, store, "items", false, hooks);
    assert.equal(itemsOff.status, mockServerModule.CustomCommandStatus.Success);
    assert.equal(store.isSubsystemEnabled("items"), false);

    // Toggle xp OFF -> idles xpClumper
    const xpOff = handleToggleCommand(opOrigin, store, "xp", false, hooks);
    assert.equal(xpOff.status, mockServerModule.CustomCommandStatus.Success);
    assert.equal(store.isSubsystemEnabled("xp"), false);
    assert.equal(xpResetCalls, 1);

    // Toggle fog OFF -> ON
    const fogOff = handleToggleCommand(opOrigin, store, "fog", false, hooks);
    const fogOn = handleToggleCommand(opOrigin, store, "fog", true, hooks);
    assert.equal(fogOff.status, mockServerModule.CustomCommandStatus.Success);
    assert.equal(fogOn.status, mockServerModule.CustomCommandStatus.Success);
    assert.deepEqual(fogEvents, [false, true]);
    assert.equal(store.isSubsystemEnabled("fog"), true);

    // Verify dynamic property persistence on fresh reload
    const reloaded = new GalliumStore();
    reloaded.loadFromWorld();
    assert.equal(reloaded.isSubsystemEnabled("culling"), false);
    assert.equal(reloaded.isSubsystemEnabled("items"), false);
    assert.equal(reloaded.isSubsystemEnabled("xp"), false);
    assert.equal(reloaded.isSubsystemEnabled("fog"), true);
  });

  it("invalidates occlusion leases within 24m on playerDimensionChange and playerSpawn without disturbing distant watchers", () => {
    mockState.events.playerDimensionChange.length = 0;
    mockState.events.playerSpawn.length = 0;
    mockState.entitiesById.clear();

    const engine = new OcclusionEngine();
    engine.subscribeEvents();

    const dim = { id: "minecraft:overworld" };
    const traveler = makeMockPlayer("p_travel", dim, { x: 100, y: 64, z: 100 }, { x: 0, y: 0, z: 1 });
    const nearWatcher = makeMockPlayer("p_near", dim, { x: 112, y: 64, z: 100 }, { x: 0, y: 0, z: 1 }); // 12m <= 24m
    const farWatcher = makeMockPlayer("p_far", dim, { x: 140, y: 64, z: 100 }, { x: 0, y: 0, z: 1 }); // 40m > 24m
    mockState.entitiesById.set(traveler.id, traveler);
    mockState.entitiesById.set(nearWatcher.id, nearWatcher);
    mockState.entitiesById.set(farWatcher.id, farWatcher);

    const makeHiddenState = (eye, mobId) => {
      const mobEntity = makeMockMob(mobId, { x: eye.x, y: 64, z: eye.z + 15 });
      const mob = {
        e: mobEntity,
        hidden: true,
        due: 999,
        until: 999,
        seen: 0,
        soon: false,
        off: false,
        told: 15,
        sure: 5,
        was: mobEntity.location,
        at: mobEntity.location,
        body: { x: 0.45, y: 0.7, z: 0.45 },
        looks: "cow",
        pile: false,
        over: false,
        bare: 0,
        keep: false,
      };
      const st = makePlayerState(eye, { x: 0, y: 0, z: 1 });
      st.mobs.set(mobEntity.id, mob);
      st.list = [mob];
      return { st, mob, mobEntity };
    };

    const nearData = makeHiddenState({ x: 112, y: 64, z: 100 }, "mob_near");
    const farData = makeHiddenState({ x: 140, y: 64, z: 100 }, "mob_far");
    engine.watching.set(nearWatcher.id, nearData.st);
    engine.watching.set(farWatcher.id, farData.st);

    // Portal arrival at (100, 64, 100) invalidates nearWatcher (12m) and leaves farWatcher (40m) intact
    mockState.events.playerDimensionChange[0]({
      player: traveler,
      fromDimension: { id: "minecraft:nether" },
      fromLocation: { x: 12, y: 64, z: 12 },
      toDimension: dim,
      toLocation: { x: 100, y: 64, z: 100 },
    });

    assert.equal(nearData.mob.hidden, false, "watcher within 24m of portal arrival must reveal hidden mobs");
    assert.equal(nearData.mobEntity.animations.at(-1)?.name, "animation.ishiga.show");
    assert.equal(nearData.st.list.length, 0);
    assert.equal(farData.mob.hidden, true, "watcher beyond 24m must remain untouched");

    // Re-hide and test playerSpawn at (145, 64, 100) -> 5m from farWatcher
    const spawner = {
      ...makeMockPlayer("p_spawn", dim, { x: 145, y: 64, z: 100 }, { x: 0, y: 0, z: 1 }),
      location: { x: 145, y: 64, z: 100 },
    };
    mockState.events.playerSpawn[0]({ player: spawner });
    assert.equal(farData.mob.hidden, false, "watcher within 24m of playerSpawn must reveal hidden mobs");
    assert.equal(farData.mobEntity.animations.at(-1)?.name, "animation.ishiga.show");
  });

  it("registers native ga:* Enums, Admin permission, role-aware /ga:help, and optional [enabled] flip on /ga:toggle", () => {
    const store = new GalliumStore();
    const engine = new OcclusionEngine();
    const registeredEnums = new Map();
    const registeredCommands = new Map();

    registerGalliumCommands(
      {
        customCommandRegistry: {
          registerEnum(name, values) {
            registeredEnums.set(name, values);
          },
          registerCommand(def, cb) {
            registeredCommands.set(def.name, { def, cb });
          },
        },
      },
      store,
      engine,
    );

    assert.ok(registeredEnums.has("ga:toggle_target"));
    assert.ok(registeredEnums.has("ga:help_topic"));
    assert.equal(registeredCommands.size, 8);
    assert.equal(registeredCommands.get("ga:tps").def.permissionLevel, mockServerModule.CommandPermissionLevel.Any);
    assert.equal(registeredCommands.get("ga:help").def.permissionLevel, mockServerModule.CommandPermissionLevel.Any);
    for (const opCmd of ["ga:gui", "ga:status", "ga:hotspots", "ga:toggle", "ga:culling", "ga:crowd"]) {
      assert.equal(
        registeredCommands.get(opCmd).def.permissionLevel,
        mockServerModule.CommandPermissionLevel.Admin,
        `${opCmd} must require CommandPermissionLevel.Admin`,
      );
      assert.equal(registeredCommands.get(opCmd).def.cheatsRequired, false);
    }

    // Role-aware /ga:help
    const memberOrigin = {
      sourceEntity: {
        isValid: true,
        typeId: "minecraft:player",
        playerPermissionLevel: mockServerModule.PlayerPermissionLevel.Member,
        commandPermissionLevel: mockServerModule.CommandPermissionLevel.Any,
      },
    };
    const opOrigin = {
      sourceEntity: {
        isValid: true,
        typeId: "minecraft:player",
        playerPermissionLevel: mockServerModule.PlayerPermissionLevel.Operator,
        commandPermissionLevel: mockServerModule.CommandPermissionLevel.Admin,
      },
    };

    const memberHelp = handleHelpCommand(memberOrigin);
    assert.equal(memberHelp.status, mockServerModule.CustomCommandStatus.Success);
    assert.ok(memberHelp.message.includes("/ga:tps"));
    assert.ok(!memberHelp.message.includes("/ga:gui"));

    const memberAdminTopic = handleHelpCommand(memberOrigin, "gui");
    assert.equal(memberAdminTopic.status, mockServerModule.CustomCommandStatus.Failure);

    const opHelp = handleHelpCommand(opOrigin);
    assert.equal(opHelp.status, mockServerModule.CustomCommandStatus.Success);
    assert.ok(opHelp.message.includes("/ga:gui"));
    assert.ok(opHelp.message.includes("/ga:crowd"));

    const opTopic = handleHelpCommand(opOrigin, "crowd");
    assert.equal(opTopic.status, mockServerModule.CustomCommandStatus.Success);
    assert.ok(opTopic.message.includes("/ga:crowd <cap>"));

    // /ga:toggle <target> without [enabled] flips current state
    assert.equal(store.isGuardEnabled("piston"), true);
    const flippedOff = handleToggleCommand(opOrigin, store, "piston", undefined);
    assert.equal(flippedOff.status, mockServerModule.CustomCommandStatus.Success);
    assert.equal(store.isGuardEnabled("piston"), false);
    const flippedOn = handleToggleCommand(opOrigin, store, "piston", undefined);
    assert.equal(flippedOn.status, mockServerModule.CustomCommandStatus.Success);
    assert.equal(store.isGuardEnabled("piston"), true);
  });

  it("enforces Operator-only /ga:gui with UserBusy retry, subsystems, crowd cap, guards, hotspots one-tap teleport, and help", async () => {
    mockServerModule.dynamicProperties.clear();
    mockState.shownForms.length = 0;
    mockState.formResponses.length = 0;

    const store = new GalliumStore();
    store.tpsTracker.recordSample(1000);
    store.tpsTracker.recordSample(2000);
    const engine = new OcclusionEngine();

    // Console & non-Op rejected on /ga:gui
    assert.equal(handleGuiCommand({}, store, engine).status, mockServerModule.CustomCommandStatus.Failure);
    const memberOrigin = {
      sourceEntity: {
        id: "m1",
        isValid: true,
        typeId: "minecraft:player",
        playerPermissionLevel: mockServerModule.PlayerPermissionLevel.Member,
      },
    };
    assert.equal(handleGuiCommand(memberOrigin, store, engine).status, mockServerModule.CustomCommandStatus.Failure);

    const teleports = [];
    const messages = [];
    const hotspotEntities = Array.from({ length: 12 }, (_, i) => ({
      id: `cow_${i}`,
      typeId: "minecraft:cow",
      isValid: true,
      location: { x: 40, y: 70, z: 40 },
    }));
    const overworldDim = {
      id: "minecraft:overworld",
      getEntities: () => hotspotEntities,
    };
    mockState.dimensionsById.set("minecraft:overworld", overworldDim);

    const opPlayer = {
      id: "op_gui",
      typeId: "minecraft:player",
      isValid: true,
      dimension: overworldDim,
      playerPermissionLevel: mockServerModule.PlayerPermissionLevel.Operator,
      commandPermissionLevel: mockServerModule.CommandPermissionLevel.Admin,
      sendMessage: (m) => messages.push(m),
      playSound: () => {},
      teleport: (loc, opts) => teleports.push({ loc, opts }),
    };
    mockState.players = [opPlayer];

    const fogStates = [];
    const hooks = {
      fogManager: { setEnabled: (v) => fogStates.push(v) },
      xpClumper: { resetIdle: () => {} },
    };

    // Scripted GUI sequence:
    // 1. UserBusy retry on main menu -> Main Menu selection 0 (Subsystems)
    // 2. Subsystems Modal -> disable fog ([true, true, true, false])
    // 3. Back to Main Menu -> selection 1 (Crowd Cap)
    // 4. Crowd Cap -> selection 2 (Preset 40) -> MessageFormData Cancel (0) -> returns to Crowd Cap
    // 5. Crowd Cap -> selection 2 (Preset 40) -> MessageFormData Confirm (1) -> applies 40
    // 6. Back to Main Menu -> selection 2 (Lag-Machine Guards)
    // 7. Guards Modal -> disable explosion ([true, false, true, true, true])
    // 8. Back to Main Menu -> selection 3 (Entity Hotspots)
    // 9. Hotspots Menu -> selection 0 (First hotspot) -> Detail selection 0 (Teleport)
    // 10. Hotspot Teleport MessageFormData Cancel (0) -> returns to Hotspots Menu
    // 11. Hotspots Menu -> selection 0 -> Detail selection 0 -> MessageFormData Confirm (1) -> teleports!
    mockState.formResponses.push(
      { canceled: true, cancelationReason: "UserBusy" },
      { canceled: false, selection: 0 },
      { canceled: false, formValues: [true, true, true, false] },
      { canceled: false, selection: 1 },
      { canceled: false, selection: 2 },
      { canceled: false, selection: 0 }, // Cancel aggressive crowd cap 40
      { canceled: false, selection: 2 },
      { canceled: false, selection: 1 }, // Confirm aggressive crowd cap 40
      { canceled: false, selection: 2 },
      { canceled: false, formValues: [true, false, true, true, true] },
      { canceled: false, selection: 3 },
      { canceled: false, selection: 0 },
      { canceled: false, selection: 0 },
      { canceled: false, selection: 0 }, // Cancel hotspot teleport
      { canceled: false, selection: 0 },
      { canceled: false, selection: 0 },
      { canceled: false, selection: 1 }, // Confirm hotspot teleport
    );

    const guiRes = handleGuiCommand({ sourceEntity: opPlayer }, store, engine, hooks);
    assert.equal(guiRes.status, mockServerModule.CustomCommandStatus.Success);

    // Wait for async GUI coroutine to settle
    await new Promise((r) => setTimeout(r, 20));

    assert.equal(store.activeGuiPlayers.has(opPlayer.id), false, "activeGuiPlayers lock must release on exit");
    assert.equal(store.isSubsystemEnabled("fog"), false, "Subsystems modal must persist fog=false");
    assert.deepEqual(fogStates, [false], "fogManager.setEnabled(false) must fire live");
    assert.equal(store.getCrowdCap(), 40, "Crowd Cap preset 40 must persist after confirmation");
    assert.equal(engine.crowdCap, 40, "Crowd Cap preset 40 must apply to engine");
    assert.equal(store.isGuardEnabled("explosion"), false, "Guards modal must persist explosion=false");
    assert.equal(teleports.length, 1, "Hotspot teleport must execute only after Confirm=1 (not on Cancel=0)");
    assert.equal(teleports[0].opts.dimension.id, "minecraft:overworld");
    assert.equal(teleports[0].loc.y, 71);

    const confirmForms = mockState.shownForms.filter((f) => f.kind === "message");
    assert.equal(confirmForms.length, 4, "must show MessageFormData for both crowd cap <= 40 and hotspot teleport");

    // Verify every ActionFormData button carries an icon path
    const actionForms = mockState.shownForms.filter((f) => f.kind === "action");
    assert.ok(actionForms.length >= 4);
    for (const f of actionForms) {
      for (const btn of f.buttons) {
        assert.ok(
          typeof btn.iconPath === "string" && btn.iconPath.startsWith("textures/"),
          `GUI button "${btn.text}" missing verified texture icon`,
        );
      }
    }

    // Verify Cancel=0 on aggressive custom crowd cap (30) aborts cleanly without mutating cap
    mockState.shownForms.length = 0;
    mockState.formResponses.length = 0;
    store.setCrowdCap(0);
    engine.crowdCap = 0;
    mockState.formResponses.push(
      { canceled: false, selection: 1 }, // Crowd Cap menu
      { canceled: false, selection: 3 }, // Custom Cap modal
      { canceled: false, formValues: ["30"] }, // Aggressive custom cap <= 40
      { canceled: false, selection: 0 }, // Cancel (button1)
      { canceled: true, cancelationReason: "UserClosed" },
    );
    openGalliumGui(opPlayer, store, engine, hooks);
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(store.getCrowdCap(), 0, "Cancel=0 on custom crowd cap <= 40 must not mutate crowd cap");
    assert.equal(engine.crowdCap, 0);

    // Verify Cancel=0 on Hotspot Teleport aborts cleanly without calling player.teleport
    mockState.shownForms.length = 0;
    mockState.formResponses.length = 0;
    mockState.formResponses.push(
      { canceled: false, selection: 3 }, // Hotspots menu
      { canceled: false, selection: 0 }, // First hotspot
      { canceled: false, selection: 0 }, // Teleport button
      { canceled: false, selection: 0 }, // Cancel (button1)
      { canceled: true, cancelationReason: "UserClosed" },
    );
    openGalliumGui(opPlayer, store, engine, hooks);
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(teleports.length, 1, "Cancel=0 on Hotspot Teleport must not teleport player");

    // Verify direct openGalliumGui Help screen
    mockState.shownForms.length = 0;
    mockState.formResponses.push(
      { canceled: false, selection: 5 }, // Built-in Help
      { canceled: true, cancelationReason: "UserClosed" },
    );
    openGalliumGui(opPlayer, store, engine, hooks);
    await new Promise((r) => setTimeout(r, 20));
    assert.ok(
      mockState.shownForms.some((f) => f.title.includes("Help") && f.body.includes("/ga:gui")),
      "Built-in Help screen must list /ga:* commands",
    );
  });

  it("clears store.activeGuiPlayers on playerLeave via store.subscribeLifecycle()", () => {
    mockState.events.playerLeave.length = 0;
    const store = new GalliumStore();
    store.subscribeLifecycle();
    store.activeGuiPlayers.add("op_dc");
    assert.equal(store.activeGuiPlayers.has("op_dc"), true);
    assert.equal(mockState.events.playerLeave.length, 1);

    mockState.events.playerLeave[0]({ playerId: "op_dc" });
    assert.equal(store.activeGuiPlayers.has("op_dc"), false, "playerLeave must clear activeGuiPlayers lock");
  });
});


