import assert from "node:assert/strict";
import module from "node:module";
import { describe, it } from "node:test";

const mockState = {
  currentTick: 100,
  players: [],
  nextHandle: 1,
  activeIntervals: new Map(),
  pendingTimeouts: [],
  deferSystemRun: false,
  pendingRuns: [],
  dynamicProps: new Map(),
  formQueue: [],
  shownForms: [],
  events: {
    playerSpawn: [],
    playerDimensionChange: [],
    playerLeave: [],
    itemCompleteUse: [],
    projectileHitBlock: [],
    projectileHitEntity: [],
    beforeBreakBlock: [],
    beforeInteractBlock: [],
    beforeInteractEntity: [],
    beforeItemUse: [],
    beforeExplosion: [],
    beforeEntityHurt: [],
  },
};

const makeSignal = (key) => ({
  subscribe(fn) {
    mockState.events[key].push(fn);
    return fn;
  },
});

class MockPlayer {
  constructor(opts = {}) {
    this.id = opts.id ?? "p1";
    this.name = opts.name ?? "Steve";
    this.isValid = opts.isValid ?? true;
    this.isOnGround = opts.isOnGround ?? true;
    this.playerPermissionLevel = opts.playerPermissionLevel ?? "Member";
    this.dimension = opts.dimension ?? {
      id: "minecraft:overworld",
      heightRange: { min: -64, max: 320 },
      getBlock: () => ({ typeId: "minecraft:air", isAir: true, isLiquid: false }),
      getTopmostBlock: () => null,
    };
    this.location = opts.location ?? { x: 0, y: 64, z: 0 };
    this._gameMode = opts.gameMode ?? "Survival";
    this._viewDirection = opts.viewDirection ?? { x: 1, y: 0, z: 0 };
    this._components = opts.components ?? new Map();
    this.teleports = [];
    this.clearedVelocity = 0;
    this.messages = [];
    this.sounds = [];
  }

  getGameMode() {
    return this._gameMode;
  }

  getViewDirection() {
    return this._viewDirection;
  }

  getComponent(id) {
    return this._components.get(id);
  }

  clearVelocity() {
    this.clearedVelocity++;
  }

  teleport(loc, opts) {
    this.teleports.push({ loc: { ...loc }, opts });
    this.location = { ...loc };
    if (opts?.dimension) {
      this.dimension = opts.dimension;
    }
  }

  sendMessage(msg) {
    this.messages.push(msg);
  }

  playSound(id, opts) {
    this.sounds.push({ id, opts });
  }

  spawnParticle() {}
}

class MockActionFormData {
  constructor() {
    this.kind = "action";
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
    mockState.shownForms.push({ kind: this.kind, title: this._title, body: this._body, buttons: this._buttons, playerId: player.id });
    return mockState.formQueue.shift() ?? { canceled: true, cancelationReason: "UserClosed" };
  }
}

class MockModalFormData {
  constructor() {
    this.kind = "modal";
    this._title = "";
    this._controls = [];
  }
  title(t) {
    this._title = t;
    return this;
  }
  toggle(label, opts) {
    this._controls.push({ type: "toggle", label, opts });
    return this;
  }
  textField(label, placeholder, opts) {
    this._controls.push({ type: "textField", label, placeholder, opts });
    return this;
  }
  async show(player) {
    mockState.shownForms.push({ kind: this.kind, title: this._title, controls: this._controls, playerId: player.id });
    return mockState.formQueue.shift() ?? { canceled: true, cancelationReason: "UserClosed" };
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
  title(t) {
    this._title = t;
    return this;
  }
  body(b) {
    this._body = b;
    return this;
  }
  button1(b) {
    this._button1 = b;
    return this;
  }
  button2(b) {
    this._button2 = b;
    return this;
  }
  async show(player) {
    mockState.shownForms.push({
      kind: this.kind,
      title: this._title,
      body: this._body,
      button1: this._button1,
      button2: this._button2,
      playerId: player.id,
    });
    return mockState.formQueue.shift() ?? { canceled: true, cancelationReason: "UserClosed" };
  }
}

globalThis.__WB_MOCK_MC__ = {
  Player: MockPlayer,
  GameMode: { Survival: "Survival", Adventure: "Adventure", Creative: "Creative", Spectator: "Spectator" },
  PlayerPermissionLevel: { Visitor: "Visitor", Member: "Member", Operator: "Operator" },
  CommandPermissionLevel: { Any: "Any", GameDirectors: "GameDirectors", Admin: "Admin", Host: "Host", Owner: "Owner" },
  CustomCommandParamType: { String: "String", Integer: "Integer", Boolean: "Boolean", Enum: "Enum" },
  CustomCommandStatus: { Success: "Success", Failure: "Failure" },
  system: {
    get currentTick() {
      return mockState.currentTick;
    },
    run(fn) {
      const id = mockState.nextHandle++;
      if (mockState.deferSystemRun) {
        mockState.pendingRuns.push({ id, fn });
      } else {
        fn();
      }
      return id;
    },
    runTimeout(fn, ticks) {
      const id = mockState.nextHandle++;
      mockState.pendingTimeouts.push({ id, fn, ticks });
      return id;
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
    getDynamicProperty: (k) => mockState.dynamicProps.get(k),
    setDynamicProperty: (k, v) => mockState.dynamicProps.set(k, v),
    beforeEvents: {
      playerBreakBlock: makeSignal("beforeBreakBlock"),
      playerInteractWithBlock: makeSignal("beforeInteractBlock"),
      playerInteractWithEntity: makeSignal("beforeInteractEntity"),
      itemUse: makeSignal("beforeItemUse"),
      explosion: makeSignal("beforeExplosion"),
      entityHurt: makeSignal("beforeEntityHurt"),
    },
    afterEvents: {
      playerSpawn: makeSignal("playerSpawn"),
      playerDimensionChange: makeSignal("playerDimensionChange"),
      playerLeave: makeSignal("playerLeave"),
      itemCompleteUse: makeSignal("itemCompleteUse"),
      projectileHitBlock: makeSignal("projectileHitBlock"),
      projectileHitEntity: makeSignal("projectileHitEntity"),
    },
  },
};

globalThis.__WB_MOCK_UI__ = {
  ActionFormData: MockActionFormData,
  MessageFormData: MockMessageFormData,
  ModalFormData: MockModalFormData,
  FormCancelationReason: { UserBusy: "UserBusy", UserClosed: "UserClosed" },
};

module.registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "@minecraft/server") {
      return { url: "mock:@minecraft/server-wb", shortCircuit: true };
    }
    if (specifier === "@minecraft/server-ui") {
      return { url: "mock:@minecraft/server-ui-wb", shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url === "mock:@minecraft/server-wb") {
      return {
        format: "module",
        shortCircuit: true,
        source: `
          const m = globalThis.__WB_MOCK_MC__;
          export const Player = m.Player;
          export const GameMode = m.GameMode;
          export const PlayerPermissionLevel = m.PlayerPermissionLevel;
          export const CommandPermissionLevel = m.CommandPermissionLevel;
          export const CustomCommandParamType = m.CustomCommandParamType;
          export const CustomCommandStatus = m.CustomCommandStatus;
          export const system = m.system;
          export const world = m.world;
        `,
      };
    }
    if (url === "mock:@minecraft/server-ui-wb") {
      return {
        format: "module",
        shortCircuit: true,
        source: `
          const u = globalThis.__WB_MOCK_UI__;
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

const { WorldBorderStore } = await import(
  "../../packs/world-border/bp/scripts/runtime/borderStore.js"
);
const { enforcePlayerBorder, startBorderLoops } = await import(
  "../../packs/world-border/bp/scripts/runtime/borderLoops.js"
);
const { registerEnforcementHandlers } = await import(
  "../../packs/world-border/bp/scripts/runtime/enforcementHandlers.js"
);
const { registerWorldBorderCommands } = await import(
  "../../packs/world-border/bp/scripts/runtime/commands.js"
);
const { openWorldBorderGui } = await import(
  "../../packs/world-border/bp/scripts/runtime/gui.js"
);

function resetEvents() {
  for (const key of Object.keys(mockState.events)) {
    mockState.events[key].length = 0;
  }
  mockState.activeIntervals.clear();
  mockState.pendingTimeouts.length = 0;
  mockState.deferSystemRun = false;
  mockState.pendingRuns.length = 0;
  mockState.formQueue.length = 0;
  mockState.shownForms.length = 0;
  mockState.players = [];
}

function makePlayer(id, x, z, extra = {}) {
  return new MockPlayer({
    id,
    location: { x, y: extra.y ?? 64, z },
    ...extra,
  });
}

describe("World Border borderLoops runtime — 0-player sleep, playerSpawn wake & disconnect soak", () => {
  it("sleeps at 0 players, wakes idempotently on playerSpawn and /reload, cleans nearBorderPlayerIds, and leaks zero intervals across soak cycles", () => {
    resetEvents();
    const store = new WorldBorderStore();
    mockState.players = [];
    startBorderLoops(store);

    assert.equal(mockState.activeIntervals.size, 0, "0 players at worldLoad must leave border loops asleep");

    const onSpawn = mockState.events.playerSpawn[0];
    const onLeave = mockState.events.playerLeave[0];

    for (let cycle = 0; cycle < 15; cycle++) {
      const p1 = makePlayer(`wb_a_${cycle}`, 11995, 0);
      const p2 = makePlayer(`wb_b_${cycle}`, 11996, 0);
      mockState.players = [p1, p2];
      onSpawn({ player: p1 });
      onSpawn({ player: p2 });

      assert.equal(mockState.activeIntervals.size, 2);
      assert.equal(store.nearBorderPlayerIds.has(p1.id), true);
      assert.equal(store.nearBorderPlayerIds.has(p2.id), true);

      mockState.players = [p2];
      onLeave({ playerId: p1.id });
      assert.equal(store.nearBorderPlayerIds.has(p1.id), false);
      assert.equal(mockState.activeIntervals.size, 2);

      mockState.players = [];
      onLeave({ playerId: p2.id });
      assert.equal(store.nearBorderPlayerIds.size, 0);
      assert.equal(mockState.activeIntervals.size, 0, "all border loops must sleep cleanly at 0 players");
    }

    resetEvents();
    mockState.players = [makePlayer("wb_reload", 0, 0)];
    startBorderLoops(store);
    assert.equal(mockState.activeIntervals.size, 2, "must wake immediately on worldLoad when players are already online");
  });
});

describe("World Border 1.1.0 runtime — Nether 8:1 arrival, 26.70 edge-clip & mounted riders", () => {
  it("clamps Nether 8:1 arrival on playerDimensionChange and schedules follow-up verification", () => {
    resetEvents();
    const store = new WorldBorderStore();
    startBorderLoops(store);

    const netherDim = {
      id: "minecraft:nether",
      heightRange: { min: 0, max: 128 },
      getBlock: ({ x, y, z }) => {
        if (Math.floor(x) === 1499 && Math.floor(z) === 0 && y === 63) {
          return { typeId: "minecraft:netherrack", isAir: false, isLiquid: false };
        }
        if (Math.floor(x) === 1499 && Math.floor(z) === 0 && (y === 64 || y === 65)) {
          return { typeId: "minecraft:air", isAir: true, isLiquid: false };
        }
        return { typeId: "minecraft:netherrack", isAir: false, isLiquid: false };
      },
    };

    const player = makePlayer("nether_p", 12000, 0);
    mockState.players = [player];

    const onDimChange = mockState.events.playerDimensionChange[0];
    onDimChange({
      player,
      fromDimension: { id: "minecraft:overworld" },
      fromLocation: { x: 12000, y: 70, z: 0 },
      toDimension: netherDim,
      toLocation: { x: 1525, y: 65, z: 0 },
    });

    assert.equal(player.teleports.length, 1, "must clamp Nether arrival immediately");
    assert.equal(player.location.x <= 1500, true, "clamped X must be strictly inside Nether 1500 halfWidth");
    assert.equal(store.hasFallGrace(player.id, mockState.currentTick), true, "must grant fall grace on portal clamp");
    assert.equal(mockState.pendingTimeouts.length, 1, "must schedule follow-up verification pass");
    assert.equal(mockState.pendingTimeouts[0].ticks, 4);
  });

  it("blocks outward Ender Pearl throws near border, allows inward throws, and clamps pearl/chorus impacts immediately", () => {
    resetEvents();
    const store = new WorldBorderStore();
    registerEnforcementHandlers(store);
    startBorderLoops(store);

    const onItemUse = mockState.events.beforeItemUse[0];
    const pNearOut = makePlayer("pearl_p", 11996, 0, { viewDirection: { x: 0.95, y: 0, z: 0 } });
    const evOut = { source: pNearOut, itemStack: { typeId: "minecraft:ender_pearl" }, cancel: false };
    onItemUse(evOut);
    assert.equal(evOut.cancel, true, "outward Ender Pearl near border must be cancelled");

    const pNearIn = makePlayer("pearl_in", 11996, 0, { viewDirection: { x: -0.95, y: 0, z: 0 } });
    const evIn = { source: pNearIn, itemStack: { typeId: "minecraft:ender_pearl" }, cancel: false };
    onItemUse(evIn);
    assert.equal(evIn.cancel, false, "inward Ender Pearl near border must remain allowed");

    // Long-range pearl impact outside border triggers immediate clamp
    const pClipped = makePlayer("pearl_clip", 12015, 0);
    const onPearlHit = mockState.events.projectileHitBlock[0];
    onPearlHit({ projectile: { typeId: "minecraft:ender_pearl" }, source: pClipped });
    assert.equal(pClipped.teleports.length >= 1, true, "pearl impact outside border must clamp immediately");
    assert.equal(pClipped.location.x <= 11999.25, true);

    // Chorus Fruit completion outside border triggers immediate clamp
    const pChorus = makePlayer("chorus_p", 12006, 0);
    const onComplete = mockState.events.itemCompleteUse[0];
    onComplete({ itemStack: { typeId: "minecraft:chorus_fruit" }, source: pChorus });
    assert.equal(pChorus.teleports.length >= 1, true, "Chorus Fruit landing outside border must clamp immediately");
    assert.equal(pChorus.location.x <= 11999.25, true);
  });

  it("hardens mounted EntityRidingComponent clamping, ejects on failed mount teleport, and blocks mounting outside-border entities", () => {
    resetEvents();
    const store = new WorldBorderStore();
    registerEnforcementHandlers(store);

    // 1. Block mounting an entity outside the border
    const onInteractEnt = mockState.events.beforeInteractEntity[0];
    const pInside = makePlayer("mount_try", 11998, 0);
    const boatOutside = {
      dimension: { id: "minecraft:overworld" },
      location: { x: 12002, y: 64, z: 0 },
    };
    const evMount = { player: pInside, target: boatOutside, cancel: false };
    onInteractEnt(evMount);
    assert.equal(evMount.cancel, true, "mounting an entity outside border must be cancelled");

    // 2. Mounted rider uses mountClampInset (1.5) and clears mount velocity
    let mountTeleportedTo = null;
    let mountClearedVel = 0;
    const pMounted = makePlayer("rider_ok", 12002, 0);
    const horse = {
      isValid: true,
      clearVelocity() {
        mountClearedVel++;
      },
      teleport(loc) {
        mountTeleportedTo = { ...loc };
        pMounted.location = { ...loc };
      },
      getComponent: () => undefined,
    };
    pMounted._components.set("minecraft:riding", { entityRidingOn: horse });

    enforcePlayerBorder(pMounted, store);
    assert.equal(mountClearedVel, 1);
    assert.ok(mountTeleportedTo, "mount must be teleported inside");
    assert.equal(mountTeleportedTo.x, 11998.5, "mounted rider must use 1.5 block mountClampInset");

    // 3. Failed mount teleport ejects rider via minecraft:rideable and teleports player directly
    let ejected = false;
    const pFailMount = makePlayer("rider_fail", 12002, 0);
    const stuckBoat = {
      isValid: true,
      clearVelocity() {},
      teleport() {
        throw new Error("cannot teleport");
      },
      getComponent(id) {
        if (id === "minecraft:rideable") {
          return {
            ejectRider(r) {
              if (r === pFailMount) {
                ejected = true;
              }
            },
          };
        }
        return undefined;
      },
    };
    pFailMount._components.set("minecraft:riding", { entityRidingOn: stuckBoat });

    enforcePlayerBorder(pFailMount, store);
    assert.equal(ejected, true, "must eject rider when mount.teleport fails");
    assert.equal(pFailMount.teleports.length, 1, "must teleport player directly after ejecting");
    assert.equal(pFailMount.location.x, 11998.5);
  });

  it("rescues End Gateway edge-clip over End Void to lastSafeLocation or End center, skips air floors, and clamps Y=32767", () => {
    resetEvents();
    const store = new WorldBorderStore();
    store.setEnabled("minecraft:the_end", true);
    store.setDiameter("minecraft:the_end", 1000); // +/-500

    const endVoidDim = {
      id: "minecraft:the_end",
      heightRange: { min: 0, max: 256 },
      getBlock: ({ x, y, z }) => {
        if (Math.floor(x) === 10 && Math.floor(z) === 10 && Math.floor(y) === 64) {
          return { typeId: "minecraft:end_stone", isAir: false, isLiquid: false };
        }
        return { typeId: "minecraft:air", isAir: true, isLiquid: false };
      },
      getTopmostBlock: () => null, // pure void
    };

    // Standing over pure air/void MUST NOT record lastSafeLocation even when isOnGround === true
    const pAir = makePlayer("air_p", 25, 25, { dimension: endVoidDim, y: 65, isOnGround: true });
    enforcePlayerBorder(pAir, store);
    assert.equal(store.getLastSafeLocation("air_p"), null, "must not record lastSafeLocation over air/void");

    // Standing on solid end_stone at (10, 64, 10) records lastSafeLocation
    const pEnd = makePlayer("end_p", 10, 10, { dimension: endVoidDim, y: 65, isOnGround: true });
    enforcePlayerBorder(pEnd, store);
    assert.deepEqual(store.getLastSafeLocation("end_p"), {
      dimensionId: "minecraft:the_end",
      x: 10,
      y: 65,
      z: 10,
    });

    // End Gateway teleports player to (1000, 65, 0) outside +/-500 over void
    pEnd.location = { x: 1000, y: 65, z: 0 };
    enforcePlayerBorder(pEnd, store);
    assert.equal(pEnd.teleports.length, 1);
    assert.deepEqual(pEnd.location, { x: 10, y: 65, z: 10 }, "must rescue to lastSafeLocation instead of End Void");

    // Without lastSafeLocation and with Bedrock Y=32767 sentinel, clamps safely within heightRange (End -> 64)
    store.clearPlayer("end_p");
    pEnd.location = { x: 1000, y: 32767, z: 0 };
    enforcePlayerBorder(pEnd, store);
    assert.deepEqual(pEnd.location, { x: 0.5, y: 64, z: 0.5 });

    // Overworld fallback with Y=32767 sentinel clamps safely within heightRange (Overworld -> 100)
    const pOw = makePlayer("ow_sentinel", 12500, 0, { y: 32767 });
    enforcePlayerBorder(pOw, store);
    assert.equal(pOw.teleports.length, 1);
    assert.equal(pOw.location.y, 100, "Overworld Y=32767 fallback must clamp to 100 within heightRange");
  });

  it("defers mounted passenger verification to next tick and avoids false same-tick ejection", () => {
    resetEvents();
    mockState.deferSystemRun = true;
    const store = new WorldBorderStore();

    // Case A: player.location lags on same tick after mount.teleport, then updates inside before next tick -> NO eject
    let ejectedA = false;
    const pLag = makePlayer("rider_lag", 12002, 0);
    const boatA = {
      isValid: true,
      clearVelocity() {},
      teleport() {
        // Simulate Bedrock same-tick lag: do NOT update pLag.location synchronously
      },
      getComponent(id) {
        if (id === "minecraft:rideable") {
          return {
            ejectRider() {
              ejectedA = true;
            },
          };
        }
        return undefined;
      },
    };
    pLag._components.set("minecraft:riding", { entityRidingOn: boatA });

    enforcePlayerBorder(pLag, store);
    assert.equal(ejectedA, false, "must NOT eject rider synchronously on stale same-tick player.location");
    assert.equal(pLag.teleports.length, 0);

    // Engine syncs rider inside before next tick
    pLag.location = { x: 11998.5, y: 64, z: 0 };
    while (mockState.pendingRuns.length > 0) {
      mockState.pendingRuns.shift().fn();
    }
    assert.equal(ejectedA, false, "must NOT eject when rider location is inside on next tick");
    assert.equal(pLag.teleports.length, 0);

    // Case B: rider STILL stuck outside on next tick -> eject + clearVelocity + player.teleport + fall grace
    let ejectedB = false;
    const pStuck = makePlayer("rider_stuck", 12002, 0);
    const boatB = {
      isValid: true,
      clearVelocity() {},
      teleport() {
        // Leaves pStuck.location outside even on next tick
      },
      getComponent(id) {
        if (id === "minecraft:rideable") {
          return {
            ejectRider(r) {
              if (r === pStuck) {
                ejectedB = true;
              }
            },
          };
        }
        return undefined;
      },
    };
    pStuck._components.set("minecraft:riding", { entityRidingOn: boatB });

    enforcePlayerBorder(pStuck, store);
    assert.equal(ejectedB, false, "must wait for next tick before ejecting");
    while (mockState.pendingRuns.length > 0) {
      mockState.pendingRuns.shift().fn();
    }
    assert.equal(ejectedB, true, "must eject rider on next tick if still outside");
    assert.equal(pStuck.clearedVelocity, 1);
    assert.equal(pStuck.teleports.length, 1);
    assert.equal(pStuck.location.x, 11998.5);
    assert.equal(store.hasFallGrace(pStuck.id, mockState.currentTick), true);
  });

  it("handles throwing projectile.typeId getter on projectileHitBlock without throwing", () => {
    resetEvents();
    const store = new WorldBorderStore();
    startBorderLoops(store);

    const onPearlHit = mockState.events.projectileHitBlock[0];
    const throwingProjectile = {
      get typeId() {
        throw new Error("Entity has been invalidated");
      },
    };
    assert.doesNotThrow(() => {
      onPearlHit({ projectile: throwingProjectile, source: makePlayer("pearl_err", 12010, 0) });
    });
  });
});

async function flushGuiQueue() {
  for (let i = 0; i < 30; i++) {
    await Promise.resolve();
    while (mockState.pendingTimeouts.length > 0) {
      mockState.pendingTimeouts.shift().fn();
    }
    await new Promise((r) => setTimeout(r, 0));
  }
}

describe("World Border 1.1.0 commands & Operator /wb:gui", () => {
  it("registers wb:* native enums, CommandPermissionLevel.Admin, role-aware /wb:help, and /wb:toggle flip", () => {
    resetEvents();
    const store = new WorldBorderStore();
    const registeredEnums = new Map();
    const registeredCommands = new Map();

    const startupEvent = {
      customCommandRegistry: {
        registerEnum(name, values) {
          registeredEnums.set(name, values);
        },
        registerCommand(def, handler) {
          registeredCommands.set(def.name, { def, handler });
        },
      },
    };

    registerWorldBorderCommands(startupEvent, store);

    assert.deepEqual(registeredEnums.get("wb:dimension"), ["overworld", "nether", "the_end"]);
    assert.deepEqual(registeredEnums.get("wb:help_topic"), ["status", "gui", "set", "center", "toggle"]);

    assert.equal(registeredCommands.get("wb:status").def.permissionLevel, "Any");
    assert.equal(registeredCommands.get("wb:help").def.permissionLevel, "Any");
    assert.equal(registeredCommands.get("wb:gui").def.permissionLevel, "Admin");
    assert.equal(registeredCommands.get("wb:set").def.permissionLevel, "Admin");
    assert.equal(registeredCommands.get("wb:center").def.permissionLevel, "Admin");
    assert.equal(registeredCommands.get("wb:toggle").def.permissionLevel, "Admin");

    // Role-aware /wb:help: Member sees only player commands and cannot query admin topics
    const member = makePlayer("m1", 0, 0, { playerPermissionLevel: "Member" });
    const memberHelp = registeredCommands.get("wb:help").handler({ sourceEntity: member });
    assert.equal(memberHelp.status, "Success");
    assert.equal(memberHelp.message.includes("/wb:status"), true);
    assert.equal(memberHelp.message.includes("/wb:gui"), false);

    const memberAdminTopic = registeredCommands.get("wb:help").handler({ sourceEntity: member }, "set");
    assert.equal(memberAdminTopic.status, "Failure");

    // Operator sees all commands & topics
    const op = makePlayer("op1", 0, 0, { playerPermissionLevel: "Operator" });
    const opHelp = registeredCommands.get("wb:help").handler({ sourceEntity: op });
    assert.equal(opHelp.status, "Success");
    assert.equal(opHelp.message.includes("/wb:gui"), true);
    assert.equal(opHelp.message.includes("/wb:set"), true);

    // /wb:gui rejects non-Operator and console
    assert.equal(registeredCommands.get("wb:gui").handler({ sourceEntity: member }).status, "Failure");
    assert.equal(registeredCommands.get("wb:gui").handler({ sourceEntity: undefined }).status, "Failure");

    // /wb:toggle without [enabled] flips current state
    assert.equal(store.getDimension("minecraft:the_end").enabled, false);
    const flipRes = registeredCommands.get("wb:toggle").handler({ sourceEntity: op }, "the_end");
    assert.equal(flipRes.status, "Success");
    assert.equal(store.getDimension("minecraft:the_end").enabled, true);
  });

  it("opens Operator-only /wb:gui with UserBusy retry, presets, 8:1 Nether sync, and textField radius/center editor", async () => {
    resetEvents();
    const store = new WorldBorderStore();
    const op = makePlayer("op_gui", 100, -200, { playerPermissionLevel: "Operator" });

    // Queue:
    // 1. UserBusy retry -> Main menu select 0 (Overworld)
    // 2. Overworld menu select 2 (first preset: 1000, >50% shrink from 24000 -> confirm selection 1)
    // 3. Overworld menu select 1 (Edit Radius & Center ModalFormData)
    // 4. ModalFormData submit: enabled=true, radius="4000" (-> diameter 8000), centerX="160", centerZ="-80", usePos=false
    // 5. Overworld menu select Back (index 8: toggle + editor + 6 presets = 8)
    // 6. Main menu select 3 (Sync Nether 8:1: 3000 -> 1000, >50% shrink -> confirm selection 1)
    // 7. Main menu cancel
    mockState.formQueue.push(
      { canceled: true, cancelationReason: "UserBusy" },
      { canceled: false, selection: 0 },
      { canceled: false, selection: 2 },
      { canceled: false, selection: 1 }, // Confirm >50% preset shrink
      { canceled: false, selection: 1 },
      { canceled: false, formValues: [true, "4000", "160", "-80", false] },
      { canceled: false, selection: 8 },
      { canceled: false, selection: 3 },
      { canceled: false, selection: 1 }, // Confirm >50% Nether 8:1 sync shrink
      { canceled: true, cancelationReason: "UserClosed" },
    );

    openWorldBorderGui(op, store);
    await flushGuiQueue();

    assert.equal(store.getDimension("minecraft:overworld").diameter, 8000);
    assert.deepEqual(store.getDimension("minecraft:overworld").center, { x: 160, z: -80 });
    assert.equal(store.getDimension("minecraft:nether").diameter, 1000);
    assert.deepEqual(store.getDimension("minecraft:nether").center, { x: 20, z: -10 });
    assert.equal(store.activeGuiPlayers.has(op.id), false, "concurrency lock must release on close");

    const modalForm = mockState.shownForms.find((f) => f.kind === "modal");
    assert.ok(modalForm, "must show ModalFormData custom editor");
    assert.equal(
      modalForm.controls.filter((c) => c.type === "textField").length,
      3,
      "custom editor must use 3 textField controls (radius, centerX, centerZ)",
    );
  });

  it("enforces MessageFormData polarity (Cancel=0 aborts, Confirm=1 applies) for disable, >50% shrinks, and preserves odd diameter 625", async () => {
    resetEvents();
    const store = new WorldBorderStore();
    const op = makePlayer("op_confirm", 0, 0, { playerPermissionLevel: "Operator" });

    // 1) Overworld: attempt Disable -> Cancel (0) aborts; attempt Preset 1000 (>50% shrink) -> Cancel (0) aborts;
    //    attempt Custom Editor >50% shrink (radius 2000 -> 4000 from 24000) -> Cancel (0) aborts;
    //    attempt Custom Editor Disable -> Confirm (1) applies; re-enable via Toggle (no confirm needed).
    mockState.formQueue.push(
      { canceled: false, selection: 0 }, // Main -> Overworld
      { canceled: false, selection: 0 }, // Toggle Disable -> prompts MessageFormData
      { canceled: false, selection: 0 }, // button1 Cancel -> aborts disable
      { canceled: false, selection: 2 }, // Preset 1000 (< 12000) -> prompts MessageFormData
      { canceled: false, selection: 0 }, // button1 Cancel -> aborts preset shrink
      { canceled: false, selection: 1 }, // Custom Editor
      { canceled: false, formValues: [true, "2000", "0", "0", false] }, // 4000 < 12000 -> prompts MessageFormData
      { canceled: false, selection: 0 }, // button1 Cancel -> aborts custom shrink
      { canceled: false, selection: 1 }, // Custom Editor
      { canceled: false, formValues: [false, "12000", "0", "0", false] }, // Disable -> prompts MessageFormData
      { canceled: false, selection: 1 }, // button2 Confirm -> disables Overworld
      { canceled: true, cancelationReason: "UserClosed" },
    );

    openWorldBorderGui(op, store);
    await flushGuiQueue();

    assert.equal(store.getDimension("minecraft:overworld").diameter, 24000, "cancelled shrinks must not mutate diameter");
    assert.equal(store.getDimension("minecraft:overworld").enabled, false, "confirmed disable must apply");
    const msgForms = mockState.shownForms.filter((f) => f.kind === "message");
    assert.equal(msgForms.length, 4, "must show 4 MessageFormData confirmations");
    assert.equal(msgForms[0].button1.includes("Cancel"), true);
    assert.equal(msgForms[0].button2.includes("Confirm"), true);

    // 2) Sync Nether 8:1 >50% shrink: Cancel (0) aborts, Confirm (1) applies
    mockState.shownForms.length = 0;
    store.setEnabled("minecraft:overworld", true);
    store.setDiameter("minecraft:overworld", 4000); // linked Nether = 500 (< 3000 * 0.5)
    mockState.formQueue.push(
      { canceled: false, selection: 3 }, // Main -> Sync Nether 8:1
      { canceled: false, selection: 0 }, // Cancel -> Nether remains 3000
      { canceled: false, selection: 3 }, // Main -> Sync Nether 8:1
      { canceled: false, selection: 1 }, // Confirm -> Nether becomes 500
      { canceled: true, cancelationReason: "UserClosed" },
    );
    openWorldBorderGui(op, store);
    await flushGuiQueue();
    assert.equal(store.getDimension("minecraft:nether").diameter, 500);
    assert.equal(mockState.shownForms.filter((f) => f.kind === "message").length, 2);

    // 3) Odd-diameter preservation: Nether diameter = 625 (currentRadius = 312); center-only edit keeps 625
    store.setDiameter("minecraft:nether", 625);
    mockState.formQueue.push(
      { canceled: false, selection: 1 }, // Main -> Nether
      { canceled: false, selection: 1 }, // Nether -> Custom Editor
      { canceled: false, formValues: [true, "312", "15", "-25", false] }, // unchanged radius "312", new center
      { canceled: true, cancelationReason: "UserClosed" },
    );
    openWorldBorderGui(op, store);
    await flushGuiQueue();
    assert.equal(store.getDimension("minecraft:nether").diameter, 625, "center-only edit must preserve odd diameter 625");
    assert.deepEqual(store.getDimension("minecraft:nether").center, { x: 15, z: -25 });
  });
});

