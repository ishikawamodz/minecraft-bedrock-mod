import assert from "node:assert/strict";
import module from "node:module";
import { describe, it } from "node:test";

const mockState = {
  currentTick: 100,
  players: [],
  nextHandle: 1,
  activeIntervals: new Map(),
  worldProps: new Map(),
  commands: new Map(),
  beforeEvents: {
    playerBreakBlock: [],
    playerInteractWithBlock: [],
    playerInteractWithEntity: [],
    itemUse: [],
    explosion: [],
    entityHurt: [],
    effectAdd: [],
  },
  events: {
    entitySpawn: [],
    playerSpawn: [],
    playerDimensionChange: [],
    playerLeave: [],
  },
};

const makeSignal = (bucket, key) => ({
  subscribe(fn) {
    mockState[bucket][key].push(fn);
    return fn;
  },
});

class MockPlayer {}

globalThis.__SP_MOCK_MC__ = {
  Player: MockPlayer,
  GameMode: { Survival: "Survival", Adventure: "Adventure", Creative: "Creative", Spectator: "Spectator" },
  PlayerPermissionLevel: { Visitor: 0, Member: 1, Operator: 2 },
  CommandPermissionLevel: { Any: 0, GameDirectors: 1, Admin: 2 },
  CustomCommandParamType: { String: "String", Integer: "Integer", Boolean: "Boolean" },
  CustomCommandStatus: { Success: 0, Failure: 1 },
  EntityDamageCause: { void: "void", selfDestruct: "selfDestruct", entityAttack: "entityAttack", blockExplosion: "blockExplosion", entityExplosion: "entityExplosion" },
  system: {
    get currentTick() {
      return mockState.currentTick;
    },
    run(fn) {
      fn();
      return mockState.nextHandle++;
    },
    runTimeout() {
      return mockState.nextHandle++;
    },
    runInterval(fn, ticks) {
      const id = mockState.nextHandle++;
      mockState.activeIntervals.set(id, { fn, ticks });
      return id;
    },
    clearRun(id) {
      mockState.activeIntervals.delete(id);
    },
  },
  world: {
    getAllPlayers: () => mockState.players,
    getDefaultSpawnLocation: () => ({ x: 0, y: 64, z: 0 }),
    getDynamicProperty: (k) => mockState.worldProps.get(k),
    setDynamicProperty(k, v) {
      if (v === undefined) mockState.worldProps.delete(k);
      else mockState.worldProps.set(k, v);
    },
    beforeEvents: {
      playerBreakBlock: makeSignal("beforeEvents", "playerBreakBlock"),
      playerInteractWithBlock: makeSignal("beforeEvents", "playerInteractWithBlock"),
      playerInteractWithEntity: makeSignal("beforeEvents", "playerInteractWithEntity"),
      itemUse: makeSignal("beforeEvents", "itemUse"),
      explosion: makeSignal("beforeEvents", "explosion"),
      entityHurt: makeSignal("beforeEvents", "entityHurt"),
      effectAdd: makeSignal("beforeEvents", "effectAdd"),
    },
    afterEvents: {
      entitySpawn: makeSignal("events", "entitySpawn"),
      playerSpawn: makeSignal("events", "playerSpawn"),
      playerDimensionChange: makeSignal("events", "playerDimensionChange"),
      playerLeave: makeSignal("events", "playerLeave"),
    },
  },
};

module.registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "@minecraft/server") {
      return { url: "mock:@minecraft/server-sp", shortCircuit: true };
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
const { registerWorldLoops } = await import(
  "../../packs/spawn-protection/bp/scripts/runtime/worldLoops.js"
);
const { registerSpawnProtectionCommands } = await import(
  "../../packs/spawn-protection/bp/scripts/runtime/commands.js"
);

function makePlayer(id, dim, loc, options = {}) {
  let mode = options.mode ?? "Survival";
  const props = new Map();
  const effects = new Map();
  const appliedEffects = [];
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
    _appliedEffects: appliedEffects,
    _effects: effects,
    onScreenDisplay: { setActionBar() {} },
    playSound() {},
    sendMessage() {},
  });
}

function resetMockState() {
  mockState.currentTick = 100;
  mockState.players = [];
  mockState.activeIntervals.clear();
  mockState.worldProps.clear();
  mockState.commands.clear();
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
});
