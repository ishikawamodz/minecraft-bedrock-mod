import assert from "node:assert/strict";
import module from "node:module";
import { describe, it } from "node:test";

const mockState = {
  currentTick: 100,
  players: [],
  nextHandle: 1,
  activeIntervals: new Map(),
  activeTimeouts: new Map(),
  worldProps: new Map(),
  commands: new Map(),
  enums: new Map(),
  dimensions: new Map(),
  tickingAreas: new Map(),
  tickingAreaHistory: [],
  tickingAreaHasCapacity: true,
  createTickingAreaOverride: null,
  formShowQueue: [],
  shownForms: [],
  beforeEvents: {
    playerBreakBlock: [],
    playerInteractWithBlock: [],
    playerInteractWithEntity: [],
    itemUse: [],
    explosion: [],
    entityHurt: [],
    effectAdd: [],
    entityItemPickup: [],
  },
  events: {
    entitySpawn: [],
    playerSpawn: [],
    playerDimensionChange: [],
    playerLeave: [],
    pistonActivate: [],
    playerPlaceBlock: [],
  },
};

const makeSignal = (bucket, key) => ({
  subscribe(fn) {
    mockState[bucket][key].push(fn);
    return fn;
  },
});

class MockPlayer {}

class MockActionFormData {
  constructor() {
    this._title = "";
    this._body = "";
    this._buttons = [];
  }
  title(t) {
    this._title = t;
    return this;
  }
  body(b) {
    this._body = b;
    return this;
  }
  button(text, icon) {
    this._buttons.push({ text, icon });
    return this;
  }
  async show(player) {
    mockState.shownForms.push({ kind: "action", playerId: player.id, title: this._title, body: this._body, buttons: [...this._buttons] });
    const next = mockState.formShowQueue.shift();
    return typeof next === "function" ? next(this, player) : (next ?? { canceled: true });
  }
}

class MockModalFormData {
  constructor() {
    this._title = "";
    this._fields = [];
  }
  title(t) {
    this._title = t;
    return this;
  }
  toggle(label, opts) {
    this._fields.push({ type: "toggle", label, opts });
    return this;
  }
  textField(label, placeholder, opts) {
    this._fields.push({ type: "textField", label, placeholder, opts });
    return this;
  }
  dropdown(label, options, opts) {
    this._fields.push({ type: "dropdown", label, options, opts });
    return this;
  }
  async show(player) {
    mockState.shownForms.push({ kind: "modal", playerId: player.id, title: this._title, fields: [...this._fields] });
    const next = mockState.formShowQueue.shift();
    return typeof next === "function" ? next(this, player) : (next ?? { canceled: true });
  }
}

class MockMessageFormData {
  constructor() {
    this._title = "";
    this._body = "";
    this._b1 = "";
    this._b2 = "";
  }
  title(t) {
    this._title = t;
    return this;
  }
  body(b) {
    this._body = b;
    return this;
  }
  button1(b) {
    this._b1 = b;
    return this;
  }
  button2(b) {
    this._b2 = b;
    return this;
  }
  async show(player) {
    mockState.shownForms.push({ kind: "message", playerId: player.id, title: this._title, body: this._body, b1: this._b1, b2: this._b2 });
    const next = mockState.formShowQueue.shift();
    return typeof next === "function" ? next(this, player) : (next ?? { canceled: true });
  }
}

globalThis.__SP_MOCK_UI__ = {
  ActionFormData: MockActionFormData,
  ModalFormData: MockModalFormData,
  MessageFormData: MockMessageFormData,
  FormCancelationReason: { UserBusy: "UserBusy", UserClosed: "UserClosed" },
};

globalThis.__SP_MOCK_MC__ = {
  Player: MockPlayer,
  GameMode: { Survival: "Survival", Adventure: "Adventure", Creative: "Creative", Spectator: "Spectator" },
  PlayerPermissionLevel: { Visitor: 0, Member: 1, Operator: 2 },
  CommandPermissionLevel: { Any: 0, GameDirectors: 1, Admin: 2 },
  CustomCommandParamType: { String: "String", Integer: "Integer", Boolean: "Boolean", Enum: "Enum" },
  CustomCommandStatus: { Success: 0, Failure: 1 },
  EntityDamageCause: {
    void: "void",
    selfDestruct: "selfDestruct",
    entityAttack: "entityAttack",
    blockExplosion: "blockExplosion",
    entityExplosion: "entityExplosion",
    projectile: "projectile",
    fire: "fire",
  },
  system: {
    get currentTick() {
      return mockState.currentTick;
    },
    run(fn) {
      fn();
      return mockState.nextHandle++;
    },
    runTimeout(fn, ticks) {
      const id = mockState.nextHandle++;
      mockState.activeTimeouts.set(id, { fn, ticks });
      return id;
    },
    runInterval(fn, ticks) {
      const id = mockState.nextHandle++;
      mockState.activeIntervals.set(id, { fn, ticks });
      return id;
    },
    clearRun(id) {
      mockState.activeIntervals.delete(id);
      mockState.activeTimeouts.delete(id);
    },
  },
  world: {
    getAllPlayers: () => mockState.players,
    getDimension: (id) => mockState.dimensions.get(id),
    getDefaultSpawnLocation: () => ({ x: 0, y: 32767, z: 0 }),
    getDynamicProperty: (k) => mockState.worldProps.get(k),
    setDynamicProperty(k, v) {
      if (v === undefined) mockState.worldProps.delete(k);
      else mockState.worldProps.set(k, v);
    },
    tickingAreaManager: {
      hasCapacity() {
        return mockState.tickingAreaHasCapacity;
      },
      createTickingArea(identifier, options) {
        if (typeof mockState.createTickingAreaOverride === "function") {
          return mockState.createTickingAreaOverride(identifier, options);
        }
        const entry = { identifier, options };
        mockState.tickingAreas.set(identifier, entry);
        mockState.tickingAreaHistory.push({ op: "create", identifier, options });
        return Promise.resolve(entry);
      },
      removeTickingArea(identifier) {
        const id = typeof identifier === "string" ? identifier : identifier?.identifier;
        mockState.tickingAreas.delete(id);
        mockState.tickingAreaHistory.push({ op: "remove", identifier: id });
      },
      hasTickingArea(identifier) {
        return mockState.tickingAreas.has(identifier);
      },
      getAllTickingAreas() {
        return [...mockState.tickingAreas.values()];
      },
    },
    beforeEvents: {
      playerBreakBlock: makeSignal("beforeEvents", "playerBreakBlock"),
      playerInteractWithBlock: makeSignal("beforeEvents", "playerInteractWithBlock"),
      playerInteractWithEntity: makeSignal("beforeEvents", "playerInteractWithEntity"),
      itemUse: makeSignal("beforeEvents", "itemUse"),
      explosion: makeSignal("beforeEvents", "explosion"),
      entityHurt: makeSignal("beforeEvents", "entityHurt"),
      effectAdd: makeSignal("beforeEvents", "effectAdd"),
      entityItemPickup: makeSignal("beforeEvents", "entityItemPickup"),
    },
    afterEvents: {
      entitySpawn: makeSignal("events", "entitySpawn"),
      playerSpawn: makeSignal("events", "playerSpawn"),
      playerDimensionChange: makeSignal("events", "playerDimensionChange"),
      playerLeave: makeSignal("events", "playerLeave"),
      pistonActivate: makeSignal("events", "pistonActivate"),
      playerPlaceBlock: makeSignal("events", "playerPlaceBlock"),
    },
  },
};

module.registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "@minecraft/server") {
      return { url: "mock:@minecraft/server-sp", shortCircuit: true };
    }
    if (specifier === "@minecraft/server-ui") {
      return { url: "mock:@minecraft/server-ui-sp", shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url === "mock:@minecraft/server-sp") {
      return {
        format: "module",
        shortCircuit: true,
        source: `
          const m = globalThis.__SP_MOCK_MC__;
          export const Player = m.Player;
          export const GameMode = m.GameMode;
          export const PlayerPermissionLevel = m.PlayerPermissionLevel;
          export const CommandPermissionLevel = m.CommandPermissionLevel;
          export const CustomCommandParamType = m.CustomCommandParamType;
          export const CustomCommandStatus = m.CustomCommandStatus;
          export const EntityDamageCause = m.EntityDamageCause;
          export const system = m.system;
          export const world = m.world;
        `,
      };
    }
    if (url === "mock:@minecraft/server-ui-sp") {
      return {
        format: "module",
        shortCircuit: true,
        source: `
          const u = globalThis.__SP_MOCK_UI__;
          export const ActionFormData = u.ActionFormData;
          export const ModalFormData = u.ModalFormData;
          export const MessageFormData = u.MessageFormData;
          export const FormCancelationReason = u.FormCancelationReason;
        `,
      };
    }
    return nextLoad(url, context);
  },
});

const { CONFIG, createDefaultConfig } = await import("../../packs/spawn-protection/bp/scripts/config.js");
const {
  MAX_ALLOWED_BUILDERS,
  applySpawnConfigOverrides,
  deserializeAllowedBuilders,
  isBuffEligibleGameMode,
  isEditExemptPlayerState,
  serializeAllowedBuilders,
  serializeSpawnConfigOverrides,
} = await import("../../packs/spawn-protection/bp/scripts/core/protectionRules.js");
const {
  PROP_ALLOWED_BUILDERS,
  PROP_CONFIG_V1,
  SpawnProtectionStateStore,
  isPlayerExempt,
} = await import("../../packs/spawn-protection/bp/scripts/runtime/stateStore.js");
const { registerProtectionHandlers } = await import(
  "../../packs/spawn-protection/bp/scripts/runtime/protectionHandlers.js"
);
const { isRemovableHostileMob, registerWorldLoops } = await import(
  "../../packs/spawn-protection/bp/scripts/runtime/worldLoops.js"
);
const { registerSpawnProtectionCommands } = await import(
  "../../packs/spawn-protection/bp/scripts/runtime/commands.js"
);
const { cleanupOrphanedRtpTickingAreas, resolveSafeSurface, startRtpTransfer } = await import(
  "../../packs/spawn-protection/bp/scripts/runtime/safeTeleport.js"
);
const { openSpawnProtectionGui } = await import(
  "../../packs/spawn-protection/bp/scripts/runtime/gui.js"
);

function makePlayer(id, dim, loc, options = {}) {
  let mode = options.mode ?? "Survival";
  const props = new Map();
  const effects = new Map();
  const appliedEffects = [];
  const messages = [];
  const teleports = [];
  return Object.assign(new MockPlayer(), {
    id,
    name: options.name ?? id,
    isValid: true,
    dimension: dim,
    location: { ...loc },
    playerPermissionLevel: options.perm ?? 1,
    getGameMode: () => mode,
    setGameMode(m) {
      mode = m;
    },
    getDynamicProperty: (k) => props.get(k),
    setDynamicProperty(k, v) {
      if (v === undefined) props.delete(k);
      else props.set(k, v);
    },
    getEffect: (effectId) => effects.get(effectId),
    addEffect(effectId, duration, opts) {
      effects.set(effectId, { duration, amplifier: opts?.amplifier ?? 0 });
      appliedEffects.push({ effectId, duration, amplifier: opts?.amplifier ?? 0 });
    },
    teleport(dest, opts) {
      teleports.push({ dest: { ...dest }, opts });
      this.location = { ...dest };
      if (opts?.dimension) this.dimension = opts.dimension;
    },
    _appliedEffects: appliedEffects,
    _effects: effects,
    _messages: messages,
    _teleports: teleports,
    onScreenDisplay: { setActionBar() {} },
    playSound() {},
    sendMessage(msg) {
      messages.push(msg);
    },
  });
}

function resetMockState() {
  mockState.currentTick = 100;
  mockState.players = [];
  mockState.activeIntervals.clear();
  mockState.activeTimeouts.clear();
  mockState.worldProps.clear();
  mockState.commands.clear();
  mockState.enums.clear();
  mockState.dimensions.clear();
  mockState.tickingAreas.clear();
  mockState.tickingAreaHistory.length = 0;
  mockState.tickingAreaHasCapacity = true;
  mockState.createTickingAreaOverride = null;
  mockState.formShowQueue.length = 0;
  mockState.shownForms.length = 0;
  for (const k of Object.keys(mockState.events)) mockState.events[k].length = 0;
  for (const k of Object.keys(mockState.beforeEvents)) mockState.beforeEvents[k].length = 0;
}

describe("Spawn Protection worldLoops runtime — 0-player sleep, clustered hostile sweep & soak", () => {
  it("stays asleep at 0 players, wakes idempotently on playerSpawn, clusters 8 stacked players into 1 sweep query, and leaks zero intervals/state on disconnect soak", () => {
    resetMockState();
    let sweepQueries = 0;
    const overworld = {
      id: "minecraft:overworld",
      heightRange: { min: -64, max: 320 },
      getEntities() {
        sweepQueries += 1;
        return [];
      },
      spawnParticle() {},
    };

    const store = new SpawnProtectionStateStore();
    mockState.players = [];
    registerWorldLoops(store, CONFIG);

    // Cold boot with 0 players -> 0 active intervals
    assert.equal(mockState.activeIntervals.size, 0, "0 players at worldLoad must leave all periodic intervals asleep");

    const onSpawn = mockState.events.playerSpawn[0];
    const onLeave = mockState.events.playerLeave[0];

    // 8 stacked players spawn inside Overworld spawn
    const players = Array.from({ length: 8 }, (_, i) =>
      makePlayer(`sp_${i}`, overworld, { x: i * 2, y: 64, z: 0 }),
    );
    mockState.players = players;
    for (const p of players) {
      onSpawn({ player: p, initialSpawn: false });
    }

    // Active intervals: playerPoll (5t), primaryBorder (20t), hostileSweep (40t), buffLoop (400t) = 4
    assert.equal(mockState.activeIntervals.size, 4, "idempotent wake must create exactly 4 active intervals");

    // Run hostile sweep (40t interval) -> 8 stacked players collapse into 1 getEntities query
    const sweepEntry = [...mockState.activeIntervals.values()].find((e) => e.ticks === 40);
    assert.ok(sweepEntry, "hostile sweep interval must be active");
    sweepQueries = 0;
    sweepEntry.fn();
    assert.equal(sweepQueries, 1, "8 stacked players within 24b must collapse to 1 hostile-sweep getEntities call");

    // Disconnect all players -> all intervals sleep & all Sets/Maps clean
    for (let cycle = 0; cycle < 10; cycle++) {
      const p = makePlayer(`soak_${cycle}`, overworld, { x: 0, y: 64, z: 0 });
      mockState.players = [p];
      onSpawn({ player: p, initialSpawn: false });
      assert.equal(mockState.activeIntervals.size, 4);

      mockState.players = [];
      for (const existing of players) {
        onLeave({ playerId: existing.id });
      }
      onLeave({ playerId: p.id });

      assert.equal(mockState.activeIntervals.size, 0, "all intervals must sleep cleanly at 0 players");
      assert.equal(store.activeZonePlayerIds.size, 0);
      assert.equal(store.insideSpawnPlayerIds.size, 0);
      assert.equal(store.nearBorderPlayerIds.size, 0);
      assert.equal(store.zoneState.size, 0);
      assert.equal(store.hudState.size, 0);
    }
  });

  it("delivers spawn buffs to Survival Operators & allowed builders while skipping Creative/Spectator, and enforces strict Op/allowed_builders edit exemption", () => {
    resetMockState();
    const overworld = {
      id: "minecraft:overworld",
      heightRange: { min: -64, max: 320 },
      getEntities: () => [],
      spawnParticle() {},
    };

    // Pure rule checks
    assert.equal(isBuffEligibleGameMode("Survival"), true);
    assert.equal(isBuffEligibleGameMode("Adventure"), true);
    assert.equal(isBuffEligibleGameMode("Creative"), false);
    assert.equal(isBuffEligibleGameMode("Spectator"), false);

    const builders = new Set(["alice"]);
    assert.equal(isEditExemptPlayerState(2, "Admin", builders), true);
    assert.equal(isEditExemptPlayerState(1, "Alice", builders), true);
    assert.equal(isEditExemptPlayerState(1, "Bob", builders), false);

    const store = new SpawnProtectionStateStore();
    registerProtectionHandlers(store, store.config);
    registerWorldLoops(store, store.config);
    const startupEvent = {
      customCommandRegistry: {
        registerCommand(meta, handler) {
          mockState.commands.set(meta.name, { meta, handler });
        },
      },
    };
    registerSpawnProtectionCommands(startupEvent, store);

    const survivalOp = makePlayer("op1", overworld, { x: 0, y: 64, z: 0 }, { name: "HostOp", perm: 2, mode: "Survival" });
    const member = makePlayer("m1", overworld, { x: 5, y: 64, z: 0 }, { name: "BuilderBob", perm: 1, mode: "Survival" });
    const creativeOp = makePlayer("c1", overworld, { x: 10, y: 64, z: 0 }, { name: "CreativeAdmin", perm: 2, mode: "Creative" });
    const spectator = makePlayer("s1", overworld, { x: 12, y: 64, z: 0 }, { name: "SpecUser", perm: 1, mode: "Spectator" });

    mockState.players = [survivalOp, member, creativeOp, spectator];
    const onSpawn = mockState.events.playerSpawn[0];
    for (const p of mockState.players) {
      onSpawn({ player: p, initialSpawn: false });
    }

    // Survival Operator & regular Member BOTH get all 3 spawn buffs; Creative & Spectator skip
    assert.equal(survivalOp._appliedEffects.length, 3, "Survival Operator must receive all 3 spawn buffs");
    assert.equal(member._appliedEffects.length, 3, "Member must receive all 3 spawn buffs");
    assert.equal(creativeOp._appliedEffects.length, 0, "Creative player must skip spawn buffs");
    assert.equal(spectator._appliedEffects.length, 0, "Spectator player must skip spawn buffs");

    // Non-Op member was placed in Adventure Mode and is blocked from breaking blocks
    assert.equal(member.getGameMode(), "Adventure");
    const onBreak = mockState.beforeEvents.playerBreakBlock[0];
    const breakEvent1 = { player: member, block: { dimension: overworld, location: { x: 5, y: 63, z: 0 } }, cancel: false };
    onBreak(breakEvent1);
    assert.equal(breakEvent1.cancel, true, "non-Op non-allowed player must be blocked from breaking blocks in spawn");

    // Operator can break blocks
    const breakEventOp = { player: survivalOp, block: { dimension: overworld, location: { x: 0, y: 63, z: 0 } }, cancel: false };
    onBreak(breakEventOp);
    assert.equal(breakEventOp.cancel, false, "Operator must be allowed to break blocks in spawn");

    // /sp:allow BuilderBob true immediately restores Survival & unblocks edits while keeping buffs active
    const allowCmd = mockState.commands.get("sp:allow").handler;
    const allowRes = allowCmd({ sourceEntity: survivalOp }, "BuilderBob", true);
    assert.equal(allowRes.status, 0);
    assert.equal(isPlayerExempt(member, store), true);
    assert.equal(member.getGameMode(), "Survival", "/sp:allow true must immediately restore online player to Survival");
    const breakEventAllowed = { player: member, block: { dimension: overworld, location: { x: 5, y: 63, z: 0 } }, cancel: false };
    onBreak(breakEventAllowed);
    assert.equal(breakEventAllowed.cancel, false, "allowed builder must be able to break blocks in spawn");

    // /sp:allow BuilderBob false immediately re-enforces Adventure & blocks edits again
    const revokeRes = allowCmd({ sourceEntity: survivalOp }, "BuilderBob", false);
    assert.equal(revokeRes.status, 0);
    assert.equal(isPlayerExempt(member, store), false);
    assert.equal(member.getGameMode(), "Adventure", "/sp:allow false must immediately re-enforce Adventure Mode");
    const breakEventRevoked = { player: member, block: { dimension: overworld, location: { x: 5, y: 63, z: 0 } }, cancel: false };
    onBreak(breakEventRevoked);
    assert.equal(breakEventRevoked.cancel, true, "revoked builder must be blocked again");
  });

  it("persists ishisp:config_v1 & ishisp:allowed_builders and supports all 5 live Op/console /sp:* commands", () => {
    resetMockState();
    const overworld = {
      id: "minecraft:overworld",
      heightRange: { min: -64, max: 320 },
      getEntities: () => [],
      spawnParticle() {},
    };

    const store = new SpawnProtectionStateStore();
    registerProtectionHandlers(store, store.config);
    registerWorldLoops(store, store.config);
    const startupEvent = {
      customCommandRegistry: {
        registerCommand(meta, handler) {
          mockState.commands.set(meta.name, { meta, handler });
        },
      },
    };
    registerSpawnProtectionCommands(startupEvent, store);

    // All 8 commands registered with cheatsRequired: false
    for (const cmdName of [
      "sp:unstuck",
      "sp:spawn",
      "sp:rtp",
      "sp:status",
      "sp:toggle",
      "sp:set",
      "sp:center",
      "sp:allow",
    ]) {
      assert.ok(mockState.commands.has(cmdName), `missing command ${cmdName}`);
      assert.equal(mockState.commands.get(cmdName).meta.cheatsRequired, false);
    }

    const op = makePlayer("op1", overworld, { x: 0, y: 64, z: 0 }, { name: "OpUser", perm: 2, mode: "Survival" });
    const member = makePlayer("m1", overworld, { x: 0, y: 64, z: 0 }, { name: "RegUser", perm: 1, mode: "Survival" });
    mockState.players = [op, member];
    mockState.events.playerSpawn[0]({ player: member, initialSpawn: false });
    assert.equal(member.getGameMode(), "Adventure");

    // Non-Op rejected on all 5 admin commands
    for (const cmdName of ["sp:status", "sp:toggle", "sp:set", "sp:center", "sp:allow"]) {
      const res = mockState.commands.get(cmdName).handler({ sourceEntity: member }, "buffs", false, 0);
      assert.equal(res.status, 1, `non-Op must be rejected on ${cmdName}`);
    }

    // Console (no sourceEntity) succeeds on /sp:status, /sp:set, /sp:center, /sp:toggle, /sp:allow
    const statusRes = mockState.commands.get("sp:status").handler({});
    assert.equal(statusRes.status, 0);
    assert.ok(statusRes.message.includes("OW:"));

    assert.equal(mockState.commands.get("sp:set").handler({}, "overworld", 128).status, 0);
    assert.equal(mockState.commands.get("sp:set").handler({}, "overworld", 5).status, 1, "radius < 16 must fail");
    assert.equal(mockState.commands.get("sp:center").handler({}, "overworld", 250, -300).status, 0);
    assert.equal(mockState.commands.get("sp:toggle").handler({}, "adventure_mode", false).status, 0);
    assert.equal(member.getGameMode(), "Survival", "/sp:toggle adventure_mode false must restore Survival immediately");

    // Toggle PvP off -> PvP hit inside spawn is no longer cancelled
    assert.equal(mockState.commands.get("sp:toggle").handler({}, "pvp", false).status, 0);
    const hurtEvent = {
      hurtEntity: member,
      damageSource: { cause: "entityAttack", damagingEntity: op },
      cancel: false,
    };
    mockState.beforeEvents.entityHurt[0](hurtEvent);
    assert.equal(hurtEvent.cancel, false, "/sp:toggle pvp false must allow PvP inside spawn");

    // Toggle buffs off then back on -> immediately grants buffs to online player inside zone
    assert.equal(mockState.commands.get("sp:center").handler({}, "overworld", 0, 0).status, 0);
    assert.equal(mockState.commands.get("sp:toggle").handler({}, "buffs", false).status, 0);
    member._effects.clear();
    member._appliedEffects.length = 0;
    assert.equal(mockState.commands.get("sp:toggle").handler({}, "buffs", true).status, 0);
    assert.equal(member._appliedEffects.length, 3, "/sp:toggle buffs true must immediately grant buffs to online players inside spawn");

    // /sp:allow persists to ishisp:allowed_builders
    assert.equal(mockState.commands.get("sp:allow").handler({}, "Steve", true).status, 0);
    assert.ok(mockState.worldProps.has(PROP_CONFIG_V1));
    assert.ok(mockState.worldProps.has(PROP_ALLOWED_BUILDERS));

    // Reload into a brand-new SpawnProtectionStateStore -> preserves all persisted overrides
    const reloaded = new SpawnProtectionStateStore();
    reloaded.loadFromWorld();
    assert.equal(reloaded.config.dimensions["minecraft:overworld"].radius, 128);
    assert.deepEqual(reloaded.config.dimensions["minecraft:overworld"].centerOverride, { x: 0, z: 0 });
    assert.equal(reloaded.config.adventureMode.enabled, false);
    assert.equal(reloaded.config.pvp.enabled, false);
    assert.equal(reloaded.config.buffs.enabled, true);
    assert.equal(reloaded.isBuilderAllowed("steve"), true);

    // Pure serialization safety: corrupt JSON & 64-builder cap
    const cfg = createDefaultConfig();
    applySpawnConfigOverrides("{not-json", cfg);
    assert.equal(cfg.dimensions["minecraft:overworld"].radius, 500);
    const serialized = serializeSpawnConfigOverrides(cfg);
    assert.equal(typeof serialized, "string");
    const manyNames = Array.from({ length: 80 }, (_, i) => `Player_${i}`);
    const capped = deserializeAllowedBuilders(serializeAllowedBuilders(manyNames));
    assert.equal(capped.size, MAX_ALLOWED_BUILDERS);
  });

  it("eliminates the outside-zone join alert bug via SessionWelcomeTracker and cleans up on playerLeave", () => {
    resetMockState();
    const overworld = {
      id: "minecraft:overworld",
      heightRange: { min: -64, max: 320 },
      getEntities: () => [],
      spawnParticle() {},
    };
    const store = new SpawnProtectionStateStore();
    registerWorldLoops(store, store.config);
    const onSpawn = mockState.events.playerSpawn[0];
    const onLeave = mockState.events.playerLeave[0];

    // 1. Player joins OUTSIDE spawn (x = 1200) with initialSpawn: true -> ZERO join guide timers/messages
    const wildPlayer = makePlayer("wild1", overworld, { x: 1200, y: 70, z: 0 }, { name: "WildUser" });
    mockState.players = [wildPlayer];
    onSpawn({ player: wildPlayer, initialSpawn: true });
    assert.equal(mockState.activeTimeouts.size, 0, "outside-zone initialSpawn must NOT schedule join guide");
    assert.equal(store.sessionWelcome.hasWelcomed("wild1"), false);
    assert.equal(wildPlayer._messages.length, 0);

    // 2. Player joins INSIDE spawn (x = 10) with initialSpawn: true -> schedules 2-part guide once
    const spawnPlayer = makePlayer("spawn1", overworld, { x: 10, y: 70, z: 0 }, { name: "SpawnUser" });
    mockState.players = [wildPlayer, spawnPlayer];
    onSpawn({ player: spawnPlayer, initialSpawn: true });
    assert.equal(mockState.activeTimeouts.size, 2, "inside-zone initialSpawn must schedule 2-part join guide");
    assert.equal(store.sessionWelcome.hasWelcomed("spawn1"), true);

    // Fire both timeouts while still inside spawn -> receives Part 1 & Part 2
    for (const [id, entry] of [...mockState.activeTimeouts.entries()]) {
      mockState.activeTimeouts.delete(id);
      entry.fn();
    }
    assert.equal(spawnPlayer._messages.length, 2);
    assert.ok(spawnPlayer._messages[0].includes("Welcome!"));
    assert.ok(spawnPlayer._messages[1].includes("/sp:gui"));

    // 3. Duplicate initialSpawn in same session does NOT re-send
    onSpawn({ player: spawnPlayer, initialSpawn: true });
    assert.equal(mockState.activeTimeouts.size, 0, "SessionWelcomeTracker must suppress duplicate welcome");

    // 4. Leaving spawn before timeout fires suppresses delivery
    onLeave({ playerId: "spawn1" });
    assert.equal(store.sessionWelcome.hasWelcomed("spawn1"), false, "playerLeave must clear SessionWelcomeTracker");
    onSpawn({ player: spawnPlayer, initialSpawn: true });
    assert.equal(mockState.activeTimeouts.size, 2);
    spawnPlayer.location = { x: 900, y: 70, z: 0 };
    const beforeCount = spawnPlayer._messages.length;
    for (const [id, entry] of [...mockState.activeTimeouts.entries()]) {
      mockState.activeTimeouts.delete(id);
      entry.fn();
    }
    assert.equal(spawnPlayer._messages.length, beforeCount, "leaving spawn before timeout must suppress welcome chat");
  });

  it("probes single 16x16 chunks via world.tickingAreaManager during /sp:rtp without sky-hold and cleans up orphaned areas", async () => {
    resetMockState();
    const overworld = {
      id: "minecraft:overworld",
      heightRange: { min: -64, max: 320 },
      isChunkLoaded: () => true,
      getTopmostBlock: ({ x, z }) => ({
        x,
        y: 72,
        z,
        typeId: "minecraft:grass_block",
        isLiquid: false,
        above: (offset) => ({ typeId: "minecraft:air", isAir: true, isLiquid: false, y: 72 + offset }),
      }),
      getEntities: () => [],
      spawnParticle() {},
    };
    mockState.dimensions.set("minecraft:overworld", overworld);

    const store = new SpawnProtectionStateStore();
    registerWorldLoops(store, store.config);

    // Pre-seed an orphaned RTP ticking area and an unrelated user ticking area
    mockState.tickingAreas.set("ishisp_rtp_crashed_player", { identifier: "ishisp_rtp_crashed_player" });
    mockState.tickingAreas.set("server_hub_area", { identifier: "server_hub_area" });
    const removed = cleanupOrphanedRtpTickingAreas();
    assert.equal(removed, 1);
    assert.equal(mockState.tickingAreas.has("ishisp_rtp_crashed_player"), false);
    assert.equal(mockState.tickingAreas.has("server_hub_area"), true, "must never remove unrelated ticking areas");

    // Start RTP for a player inside Overworld spawn
    const player = makePlayer("rtp_user", overworld, { x: 0, y: 70, z: 0 }, { name: "RtpUser" });
    mockState.players = [player];
    startRtpTransfer(player, store, store.config);

    // Flush microtasks so createTickingArea promise resolves
    await new Promise((r) => setImmediate(r));

    // Verify single-chunk bounds (16x16), single direct teleport (zero sky-hold at Y=318), and unconditional cleanup
    const creates = mockState.tickingAreaHistory.filter((e) => e.op === "create");
    assert.equal(creates.length, 1, "must create exactly 1 single-chunk ticking area");
    const { from, to } = creates[0].options;
    assert.equal(to.x - from.x, 15, "ticking area X span must be strictly 1 chunk (16 blocks)");
    assert.equal(to.z - from.z, 15, "ticking area Z span must be strictly 1 chunk (16 blocks)");

    assert.equal(player._teleports.length, 1, "player must teleport ONCE directly to ground without sky-hold");
    assert.equal(player._teleports[0].dest.y, 73, "landing Y must be topBlock.y + 1");
    assert.equal(mockState.tickingAreas.has("ishisp_rtp_rtp_user"), false, "ticking area must be removed in finally");
    assert.equal(store.activeRtpTickingAreas.size, 0);
  });

  it("hardens 26.70 sanctuary grief vectors: non-player entityHurt, entity effectAdd, cross-border pistonActivate & playerPlaceBlock", () => {
    resetMockState();
    const overworld = {
      id: "minecraft:overworld",
      heightRange: { min: -64, max: 320 },
      getEntities: () => [],
      spawnParticle() {},
    };
    const store = new SpawnProtectionStateStore();
    registerProtectionHandlers(store, store.config);

    // 1. Dispenser projectile / fire damage against copper_golem inside spawn is cancelled
    const copperGolem = {
      id: "cg1",
      typeId: "minecraft:copper_golem",
      isValid: true,
      dimension: overworld,
      location: { x: 10, y: 64, z: 10 },
      getComponent: () => null,
    };
    const hurtEv = {
      hurtEntity: copperGolem,
      damageSource: { cause: "projectile", damagingEntity: undefined },
      cancel: false,
    };
    mockState.beforeEvents.entityHurt[0](hurtEv);
    assert.equal(hurtEv.cancel, true, "dispenser/environmental damage to protected spawn entity must be cancelled");

    // 2. Negative splash potion effectAdd on villager inside spawn is cancelled
    const villager = {
      id: "v1",
      typeId: "minecraft:villager_v2",
      isValid: true,
      dimension: overworld,
      location: { x: 12, y: 64, z: 10 },
      getComponent: () => null,
    };
    const effectEv = { entity: villager, effectType: "minecraft:poison", cancel: false };
    mockState.beforeEvents.effectAdd[0](effectEv);
    assert.equal(effectEv.cancel, true, "negative debuff on protected spawn entity must be cancelled");

    // 3. Cross-border piston pushing attached blocks into spawn is neutralized
    let pistonSetType = null;
    mockState.events.pistonActivate[0]({
      block: {
        isValid: true,
        dimension: overworld,
        location: { x: 505, y: 64, z: 0 },
        setType(t) {
          pistonSetType = t;
        },
      },
      piston: {
        getAttachedBlocksLocations: () => [
          { x: 502, y: 64, z: 0 },
          { x: 500, y: 64, z: 0 },
        ],
      },
    });
    assert.equal(pistonSetType, "minecraft:air", "cross-border piston breaching spawn must be neutralized");

    // 4. afterEvents.playerPlaceBlock safety net reverts unauthorized placement inside spawn
    const member = makePlayer("m1", overworld, { x: 10, y: 64, z: 10 }, { perm: 1 });
    let placedSetType = null;
    mockState.events.playerPlaceBlock[0]({
      player: member,
      block: {
        dimension: overworld,
        location: { x: 11, y: 64, z: 10 },
        setType(t) {
          placedSetType = t;
        },
      },
    });
    assert.equal(placedSetType, "minecraft:air", "unauthorized playerPlaceBlock inside spawn must be reverted");
  });

  it("registers native sp:* Enums, Admin Op permissions, /sp:help, /sp:toggle flip, and role-aware icon-backed /sp:gui", async () => {
    resetMockState();
    const overworld = {
      id: "minecraft:overworld",
      heightRange: { min: -64, max: 320 },
      getEntities: () => [],
      spawnParticle() {},
    };
    const store = new SpawnProtectionStateStore();
    const startupEvent = {
      customCommandRegistry: {
        registerEnum(name, values) {
          mockState.enums.set(name, values);
        },
        registerCommand(meta, handler) {
          mockState.commands.set(meta.name, { meta, handler });
        },
      },
    };
    registerSpawnProtectionCommands(startupEvent, store);

    // All 3 native sp:* enums registered
    assert.ok(mockState.enums.has("sp:toggle_target"));
    assert.ok(mockState.enums.has("sp:dimension"));
    assert.ok(mockState.enums.has("sp:help_topic"));

    // All 10 commands registered with cheatsRequired: false; 5 Op commands use CommandPermissionLevel.Admin (2)
    assert.equal(mockState.commands.size, 10);
    for (const [name, entry] of mockState.commands.entries()) {
      assert.equal(entry.meta.cheatsRequired, false, `${name} must set cheatsRequired: false`);
    }
    for (const adminCmd of ["sp:status", "sp:toggle", "sp:set", "sp:center", "sp:allow"]) {
      assert.equal(
        mockState.commands.get(adminCmd).meta.permissionLevel,
        2,
        `${adminCmd} must require CommandPermissionLevel.Admin`,
      );
    }

    // /sp:toggle <target> without boolean flips current value
    assert.equal(store.getToggle("pvp"), true);
    const flipRes = mockState.commands.get("sp:toggle").handler({}, "pvp", undefined);
    assert.equal(flipRes.status, 0);
    assert.equal(store.getToggle("pvp"), false);

    // Role-aware /sp:help
    const member = makePlayer("m1", overworld, { x: 0, y: 64, z: 0 }, { perm: 1 });
    const op = makePlayer("op1", overworld, { x: 0, y: 64, z: 0 }, { perm: 2 });
    const memberHelp = mockState.commands.get("sp:help").handler({ sourceEntity: member });
    assert.equal(memberHelp.status, 0);
    assert.ok(memberHelp.message.includes("/sp:gui"));
    assert.equal(memberHelp.message.includes("/sp:allow"), false, "member help must hide Op commands");
    const opHelp = mockState.commands.get("sp:help").handler({ sourceEntity: op });
    assert.equal(opHelp.status, 0);
    assert.ok(opHelp.message.includes("/sp:allow"), "Op help must include Op commands");
    const topicHelp = mockState.commands.get("sp:help").handler({ sourceEntity: op }, "rtp");
    assert.equal(topicHelp.status, 0);
    assert.ok(topicHelp.message.includes("/sp:rtp"));

    // Role-aware icon-backed /sp:gui: Member gets 4 icon buttons; Operator gets 8 icon buttons
    mockState.formShowQueue.push({ canceled: true });
    openSpawnProtectionGui(member, store);
    await new Promise((r) => setImmediate(r));
    assert.equal(mockState.shownForms.length, 1);
    assert.equal(mockState.shownForms[0].buttons.length, 4, "member GUI must have 4 buttons (RTP, Spawn, Unstuck, Help)");
    for (const btn of mockState.shownForms[0].buttons) {
      assert.ok(typeof btn.icon === "string" && btn.icon.startsWith("textures/"), "every GUI button must have a vanilla icon");
    }
    assert.equal(store.activeGuiPlayers.size, 0, "GUI concurrency lock must release in finally");

    mockState.shownForms.length = 0;
    mockState.formShowQueue.push({ canceled: true });
    openSpawnProtectionGui(op, store);
    await new Promise((r) => setImmediate(r));
    assert.equal(mockState.shownForms.length, 1);
    assert.equal(mockState.shownForms[0].buttons.length, 8, "Operator GUI must include 4 admin buttons (total 8)");
    for (const btn of mockState.shownForms[0].buttons) {
      assert.ok(typeof btn.icon === "string" && btn.icon.startsWith("textures/"), "every Op GUI button must have a vanilla icon");
    }
    assert.equal(store.activeGuiPlayers.size, 0);
  });

  it("closes late-resolving createTickingArea timeout leak, enforces global RTP mutex & hasCapacity, and rejects 26.70 unsafe floors", async () => {
    resetMockState();
    const overworld = {
      id: "minecraft:overworld",
      heightRange: { min: -64, max: 320 },
      isChunkLoaded: () => true,
      getTopmostBlock: ({ x, z }) => ({
        x,
        y: 70,
        z,
        typeId: "minecraft:brittle_ice",
        isLiquid: false,
        above: (offset) => ({ typeId: "minecraft:air", isAir: true, isLiquid: false, y: 70 + offset }),
      }),
      getEntities: () => [],
      spawnParticle() {},
    };
    mockState.dimensions.set("minecraft:overworld", overworld);

    // 1. 26.70 unsafe landing surfaces rejected by resolveSafeSurface
    for (const hazard of [
      "minecraft:brittle_ice",
      "minecraft:icicle",
      "minecraft:pointed_dripstone",
      "minecraft:powder_snow",
      "minecraft:wither_rose",
    ]) {
      const dim = {
        ...overworld,
        getTopmostBlock: ({ x, z }) => ({
          x,
          y: 70,
          z,
          typeId: hazard,
          isLiquid: false,
          above: (offset) => ({ typeId: "minecraft:air", isAir: true, isLiquid: false, y: 70 + offset }),
        }),
      };
      assert.equal(resolveSafeSurface(dim, 600, 0).status, "unsafe", `${hazard} must be rejected by resolveSafeSurface`);
    }

    const store = new SpawnProtectionStateStore();
    registerWorldLoops(store, store.config);

    // 2. Late-resolving createTickingArea after timeout removes leaked area immediately + global mutex blocks concurrent player
    let resolveLateArea = null;
    let lateAreaId = null;
    mockState.createTickingAreaOverride = (identifier, options) => {
      lateAreaId = identifier;
      return new Promise((resolve) => {
        resolveLateArea = () => {
          const entry = { identifier, options };
          mockState.tickingAreas.set(identifier, entry);
          mockState.tickingAreaHistory.push({ op: "create", identifier, options });
          resolve(entry);
        };
      });
    };

    const playerA = makePlayer("rtp_a", overworld, { x: 0, y: 70, z: 0 }, { name: "PlayerA" });
    const playerB = makePlayer("rtp_b", overworld, { x: 0, y: 70, z: 0 }, { name: "PlayerB" });
    mockState.players = [playerA, playerB];

    startRtpTransfer(playerA, store, store.config);
    assert.equal(store.activeRtpTickingAreas.size, 1, "playerA probe must hold global mutex");

    // Player B attempts RTP concurrently -> rejected cleanly without consuming cooldown or pending flag
    startRtpTransfer(playerB, store, store.config);
    assert.equal(store.isTransferPending(playerB), false, "mutex-blocked player must not have pending flag");
    assert.equal(store.rtpCooldownUntilTick.has("rtp_b"), false, "mutex-blocked player must not lose cooldown");
    assert.ok(playerB._messages.some((m) => m.includes("busy")), "mutex-blocked player must receive busy notice");

    // Fire the timeout for playerA BEFORE createTickingArea resolves
    const timeouts = [...mockState.activeTimeouts.entries()];
    assert.equal(timeouts.length, 1);
    mockState.activeTimeouts.delete(timeouts[0][0]);
    timeouts[0][1].fn();
    await new Promise((r) => setImmediate(r));

    // Now the engine promise resolves LATE -> must remove the ticking area immediately with zero leak
    assert.ok(typeof resolveLateArea === "function");
    resolveLateArea();
    await new Promise((r) => setImmediate(r));
    assert.equal(mockState.tickingAreas.has(lateAreaId), false, "late-resolving ticking area must be removed immediately");
    assert.equal(mockState.tickingAreas.size, 0);

    // Cancel any retry timeout from playerA before testing hasCapacity() === false
    mockState.activeTimeouts.clear();
    store.activeRtpTickingAreas.clear();
    mockState.createTickingAreaOverride = null;

    // 3. hasCapacity() === false -> aborts cleanly without consuming cooldown or creating ticking areas
    mockState.tickingAreaHasCapacity = false;
    mockState.tickingAreaHistory.length = 0;
    const playerC = makePlayer("rtp_c", overworld, { x: 0, y: 70, z: 0 }, { name: "PlayerC" });
    startRtpTransfer(playerC, store, store.config);
    assert.equal(mockState.tickingAreaHistory.length, 0, "must not create ticking area when hasCapacity() is false");
    assert.equal(store.isTransferPending(playerC), false, "must clear pending flag when out of capacity");
    assert.equal(store.rtpCooldownUntilTick.has("rtp_c"), false, "must not consume cooldown when out of capacity");
    assert.ok(playerC._messages.some((m) => m.includes("capacity")), "must notify player of ticking-area capacity");
  });

  it("enforces GUI revocation polarity (selection 0 Cancel vs 1 Revoke), blank X/Z rejection, cross-dim usePos rejection & null centerOverride preservation", async () => {
    resetMockState();
    const overworld = {
      id: "minecraft:overworld",
      heightRange: { min: -64, max: 320 },
      getEntities: () => [],
      spawnParticle() {},
    };
    const store = new SpawnProtectionStateStore();
    store.setAllowedBuilder("bob", true);
    const op = makePlayer("op1", overworld, { x: 42, y: 70, z: -18 }, { name: "OpUser", perm: 2 });

    // 1. Builders menu: selection 0 (Cancel) must NOT revoke; selection 1 (Revoke) MUST revoke
    // Main menu -> button 5 (Allowed Builders) -> button 1 (bob) -> confirm selection 0 (Cancel) -> Back (canceled)
    mockState.formShowQueue.push(
      { canceled: false, selection: 5 },
      { canceled: false, selection: 1 },
      { canceled: false, selection: 0 },
      { canceled: true },
    );
    openSpawnProtectionGui(op, store);
    await new Promise((r) => setImmediate(r));
    assert.equal(store.isBuilderAllowed("bob"), true, "MessageFormData selection 0 (Cancel) must NOT revoke builder");
    const confirmForm = mockState.shownForms.find((f) => f.kind === "message");
    assert.ok(confirmForm, "confirmation MessageFormData must be shown");
    assert.ok(confirmForm.b1.includes("Cancel"), "button1 must be Cancel");
    assert.ok(confirmForm.b2.includes("Revoke"), "button2 must be Revoke");

    // Now confirm with selection 1 (Revoke) -> MUST revoke
    mockState.formShowQueue.push(
      { canceled: false, selection: 5 },
      { canceled: false, selection: 1 },
      { canceled: false, selection: 1 },
      { canceled: true },
    );
    openSpawnProtectionGui(op, store);
    await new Promise((r) => setImmediate(r));
    assert.equal(store.isBuilderAllowed("bob"), false, "MessageFormData selection 1 (Revoke) must revoke builder");

    // 2. Dimension Edit: blank/whitespace X/Z must be rejected without mutating config
    // Main -> Zone Settings (3) -> Overworld (0) -> ModalFormData with blank X/Z -> Zone Settings canceled
    mockState.formShowQueue.push(
      { canceled: false, selection: 3 },
      { canceled: false, selection: 0 },
      { canceled: false, formValues: [true, "250", "   ", "", false] },
      { canceled: true },
    );
    openSpawnProtectionGui(op, store);
    await new Promise((r) => setImmediate(r));
    assert.equal(store.config.dimensions["minecraft:overworld"].radius, 500, "blank X/Z must reject edit without mutating radius");
    assert.equal(store.config.dimensions["minecraft:overworld"].centerOverride, null, "blank X/Z must not coerce to {0, 0}");

    // 3. Dimension Edit: cross-dimension usePos (Op in Overworld editing Nether with usePos=true) must reject
    mockState.formShowQueue.push(
      { canceled: false, selection: 3 },
      { canceled: false, selection: 1 },
      { canceled: false, formValues: [true, "80", "0", "0", true] },
      { canceled: true },
    );
    openSpawnProtectionGui(op, store);
    await new Promise((r) => setImmediate(r));
    assert.equal(store.config.dimensions["minecraft:nether"].radius, 64, "cross-dim usePos must not mutate Nether config");
    assert.ok(
      op._messages.some((m) => m.includes("You must be in Nether to use your current position as its center.")),
      "cross-dim usePos must send clear dimension mismatch message",
    );

    // 4. Dimension Edit: radius-only edit on Overworld preserves centerOverride: null
    mockState.formShowQueue.push(
      { canceled: false, selection: 3 },
      { canceled: false, selection: 0 },
      { canceled: false, formValues: [true, "300", "0", "0", false] },
      { canceled: true },
    );
    openSpawnProtectionGui(op, store);
    await new Promise((r) => setImmediate(r));
    assert.equal(store.config.dimensions["minecraft:overworld"].radius, 300);
    assert.equal(
      store.config.dimensions["minecraft:overworld"].centerOverride,
      null,
      "radius-only edit must preserve centerOverride: null",
    );
  });

  it("enforces Allay entityItemPickup cancellation, sourceless explosion filtering, border-edge pistons & sulfur_cube hostiles", () => {
    resetMockState();
    const overworld = {
      id: "minecraft:overworld",
      heightRange: { min: -64, max: 320 },
      getEntities: () => [],
      spawnParticle() {},
    };
    const store = new SpawnProtectionStateStore();
    registerProtectionHandlers(store, store.config);

    // 1. Allay entityItemPickup inside spawn cancelled; outside spawn allowed; non-Allay allowed
    const allayIn = { id: "a1", typeId: "minecraft:allay", isValid: true, dimension: overworld, location: { x: 10, y: 64, z: 10 } };
    const allayOut = { id: "a2", typeId: "minecraft:allay", isValid: true, dimension: overworld, location: { x: 700, y: 64, z: 0 } };
    const foxIn = { id: "f1", typeId: "minecraft:fox", isValid: true, dimension: overworld, location: { x: 10, y: 64, z: 10 } };

    const evIn = { entity: allayIn, cancel: false };
    mockState.beforeEvents.entityItemPickup[0](evIn);
    assert.equal(evIn.cancel, true, "Allay item pickup inside spawn must be cancelled");

    const evOut = { entity: allayOut, cancel: false };
    mockState.beforeEvents.entityItemPickup[0](evOut);
    assert.equal(evOut.cancel, false, "Allay item pickup outside spawn must be allowed");

    const evFox = { entity: foxIn, cancel: false };
    mockState.beforeEvents.entityItemPickup[0](evFox);
    assert.equal(evFox.cancel, false, "non-Allay entityItemPickup must not be cancelled");

    // 2. Sourceless explosion (ev.source === undefined, e.g. bed / respawn anchor) filters inside-spawn blocks
    const blockIn = { location: { x: 500, y: 64, z: 0 } };
    const blockOut = { location: { x: 502, y: 64, z: 0 } };
    let filteredBlocks = null;
    const expEv = {
      dimension: overworld,
      source: undefined,
      cancel: false,
      getImpactedBlocks: () => [blockIn, blockOut],
      setImpactedBlocks(blocks) {
        filteredBlocks = blocks;
      },
    };
    mockState.beforeEvents.explosion[0](expEv);
    assert.equal(expEv.cancel, false);
    assert.deepEqual(filteredBlocks, [blockOut], "sourceless explosion must filter out inside-spawn impacted blocks");

    // 3. Border-edge piston at x = 501 (distanceToEdge === 1) neutralized even with no attached blocks; invalid block skipped
    let edgePistonType = null;
    mockState.events.pistonActivate[0]({
      block: {
        isValid: true,
        dimension: overworld,
        location: { x: 501, y: 64, z: 0 },
        setType(t) {
          edgePistonType = t;
        },
      },
      piston: { getAttachedBlocksLocations: () => [] },
    });
    assert.equal(edgePistonType, "minecraft:air", "border-edge piston within 1 block of spawn must be neutralized");

    let invalidPistonTouched = false;
    mockState.events.pistonActivate[0]({
      block: {
        isValid: false,
        dimension: overworld,
        location: { x: 501, y: 64, z: 0 },
        setType() {
          invalidPistonTouched = true;
        },
      },
      piston: { getAttachedBlocksLocations: () => [] },
    });
    assert.equal(invalidPistonTouched, false, "invalid piston block must not be mutated inside system.run");

    // 4. sulfur_cube & sulfur_cube_archetype_cold matched by isRemovableHostileMob even without monster family
    for (const typeId of ["minecraft:sulfur_cube", "minecraft:sulfur_cube_archetype_cold"]) {
      const mob = {
        id: `sc_${typeId}`,
        typeId,
        isValid: true,
        nameTag: "",
        getComponent: () => null,
      };
      assert.equal(isRemovableHostileMob(mob, true), true, `${typeId} must be removable by hostile sweep`);
    }
  });
});
