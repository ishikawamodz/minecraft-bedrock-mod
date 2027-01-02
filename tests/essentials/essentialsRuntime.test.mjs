import assert from "node:assert/strict";
import module from "node:module";
import { beforeEach, describe, it } from "node:test";

// -----------------------------------------------------------------------------
// In-memory @minecraft/server & @minecraft/server-ui mock via Node 22 registerHooks
// -----------------------------------------------------------------------------

const CommandPermissionLevel = Object.freeze({
  Any: 0,
  GameDirectors: 1,
  Admin: 2,
  Host: 3,
  Owner: 4,
});

const PlayerPermissionLevel = Object.freeze({
  Visitor: 0,
  Member: 1,
  Operator: 2,
});

const CustomCommandParamType = Object.freeze({
  Boolean: 0,
  Integer: 1,
  Float: 2,
  String: 3,
  EntitySelector: 4,
  PlayerSelector: 5,
  Location: 6,
  BlockType: 7,
  ItemType: 8,
  Enum: 9,
});

const CustomCommandStatus = Object.freeze({
  Success: 0,
  Failure: 1,
});

const EquipmentSlot = Object.freeze({
  Head: "Head",
  Chest: "Chest",
  Legs: "Legs",
  Feet: "Feet",
  Offhand: "Offhand",
});

const GameMode = Object.freeze({
  Survival: "Survival",
  Creative: "Creative",
  Adventure: "Adventure",
  Spectator: "Spectator",
});

const WeatherType = Object.freeze({
  Clear: "Clear",
  Rain: "Rain",
  Thunder: "Thunder",
});

class MockItemStack {
  constructor(typeId, amount = 1) {
    this.typeId = typeId;
    this.amount = amount;
    this.maxAmount = 64;
  }
}

class MockPlayer {
  constructor({
    id,
    name,
    playerPermissionLevel = PlayerPermissionLevel.Member,
    commandPermissionLevel = CommandPermissionLevel.Any,
    location = { x: 0.5, y: 64, z: 0.5 },
    dimensionId = "minecraft:overworld",
    isFalling = false,
    isOnGround = true,
    isGliding = false,
    velocity = { x: 0, y: 0, z: 0 },
  }) {
    this.id = id;
    this.name = name;
    this.isValid = true;
    this.playerPermissionLevel = playerPermissionLevel;
    this.commandPermissionLevel = commandPermissionLevel;
    this.location = { ...location };
    this.dimension = mockState.getDimension(dimensionId);
    this.isFalling = isFalling;
    this.isOnGround = isOnGround;
    this.isGliding = isGliding;
    this._velocity = { ...velocity };
    this._mount = null;
    this._container = null;
    this._props = new Map();
    this.messages = [];
    this.teleports = [];
    this.sounds = [];
  }

  getVelocity() {
    return { ...this._velocity };
  }

  getComponent(id) {
    if (id === "minecraft:riding") {
      return this._mount ? { entityRidingOn: this._mount } : undefined;
    }
    if (id === "minecraft:inventory") {
      return this._container ? { container: this._container } : undefined;
    }
    return undefined;
  }

  sendMessage(msg) {
    this.messages.push(msg);
  }

  playSound(id, opts) {
    this.sounds.push({ id, opts });
  }

  teleport(loc, opts) {
    this.teleports.push({
      loc: { ...loc },
      opts,
      wasMountedAtTeleport: Boolean(this._mount),
    });
    this.location = { ...loc };
    if (opts?.dimension) {
      this.dimension = opts.dimension;
    }
  }

  getDynamicProperty(key) {
    return this._props.get(key);
  }

  setDynamicProperty(key, val) {
    if (val === undefined) this._props.delete(key);
    else this._props.set(key, val);
  }
}

const mockState = {
  currentTick: 100,
  players: [],
  worldProps: new Map(),
  queuedRuns: [],
  dimensions: new Map(),
  reset() {
    this.currentTick = 100;
    this.players = [];
    this.worldProps = new Map();
    this.queuedRuns = [];
    this.dimensions = new Map();
    for (const id of ["minecraft:overworld", "minecraft:nether", "minecraft:the_end"]) {
      this.dimensions.set(id, createMockDimension(id));
    }
  },
  getDimension(id) {
    return this.dimensions.get(id) ?? null;
  },
  flushRuns() {
    while (this.queuedRuns.length > 0) {
      const fn = this.queuedRuns.shift();
      fn();
    }
  },
};

function createMockDimension(id) {
  const blocks = new Map();
  const spawnedItems = [];
  return {
    id,
    blocks,
    spawnedItems,
    setBlock(x, y, z, typeId, { isAir = false, isLiquid = false } = {}) {
      blocks.set(`${x},${y},${z}`, { typeId, isValid: true, isAir, isLiquid });
    },
    getBlock({ x, y, z }) {
      const key = `${Math.floor(x)},${Math.floor(y)},${Math.floor(z)}`;
      return blocks.get(key) ?? { typeId: "minecraft:air", isValid: true, isAir: true, isLiquid: false };
    },
    spawnItem(itemStack, location) {
      spawnedItems.push({ itemStack, location: { ...location } });
    },
  };
}

mockState.reset();

const mockServerExports = {
  CommandPermissionLevel,
  CustomCommandParamType,
  CustomCommandStatus,
  EquipmentSlot,
  GameMode,
  ItemStack: MockItemStack,
  Player: MockPlayer,
  PlayerPermissionLevel,
  WeatherType,
  system: {
    get currentTick() {
      return mockState.currentTick;
    },
    run(fn) {
      mockState.queuedRuns.push(fn);
      return mockState.queuedRuns.length;
    },
    runTimeout(fn) {
      mockState.queuedRuns.push(fn);
      return mockState.queuedRuns.length;
    },
  },
  world: {
    getAllPlayers() {
      return mockState.players;
    },
    getDimension(id) {
      return mockState.getDimension(id);
    },
    getDynamicProperty(key) {
      return mockState.worldProps.get(key);
    },
    setDynamicProperty(key, val) {
      if (val === undefined) mockState.worldProps.delete(key);
      else mockState.worldProps.set(key, val);
    },
    getTimeOfDay() {
      return 1000;
    },
    getDay() {
      return 1;
    },
    setTimeOfDay() {},
  },
};

const mockUiExports = {
  ActionFormData: class {},
  FormCancelationReason: { UserBusy: "UserBusy" },
  MessageFormData: class {},
  ModalFormData: class {},
};

globalThis.__ESSENTIALS_MOCK_SERVER__ = mockServerExports;
globalThis.__ESSENTIALS_MOCK_UI__ = mockUiExports;

module.registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "@minecraft/server") {
      return { url: "mock:minecraft-server", shortCircuit: true };
    }
    if (specifier === "@minecraft/server-ui") {
      return { url: "mock:minecraft-server-ui", shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url === "mock:minecraft-server") {
      return {
        format: "module",
        shortCircuit: true,
        source: `export const {
          CommandPermissionLevel,
          CustomCommandParamType,
          CustomCommandStatus,
          EquipmentSlot,
          GameMode,
          ItemStack,
          Player,
          PlayerPermissionLevel,
          WeatherType,
          system,
          world,
        } = globalThis.__ESSENTIALS_MOCK_SERVER__;`,
      };
    }
    if (url === "mock:minecraft-server-ui") {
      return {
        format: "module",
        shortCircuit: true,
        source: `export const {
          ActionFormData,
          FormCancelationReason,
          MessageFormData,
          ModalFormData,
        } = globalThis.__ESSENTIALS_MOCK_UI__;`,
      };
    }
    return nextLoad(url, context);
  },
});

const { EssentialsStateStore, isOperatorPlayer, safeDismountPlayer } = await import(
  "../../packs/essentials/bp/scripts/runtime/stateStore.js"
);
const { registerEssentialsCommands } = await import(
  "../../packs/essentials/bp/scripts/runtime/commands.js"
);

function createMockRegistry() {
  const enums = new Map();
  const commands = new Map();
  return {
    enums,
    commands,
    registerEnum(name, values) {
      enums.set(name, values);
    },
    registerCommand(def, handler) {
      commands.set(def.name, { def, handler });
    },
  };
}

describe("essentials/runtime (Wave 4B-2)", () => {
  beforeEach(() => {
    mockState.reset();
  });

  it("registers all 15 Operator commands with CommandPermissionLevel.Admin and aligns isOperatorPlayer", () => {
    const store = new EssentialsStateStore();
    const registry = createMockRegistry();
    registerEssentialsCommands({ customCommandRegistry: registry }, store);

    const playerCommands = ["es:gui", "es:help", "es:home", "es:tpr"];
    const adminCommands = [
      "es:give",
      "es:gamemode",
      "es:tp",
      "es:tppos",
      "es:time",
      "es:weather",
      "es:heal",
      "es:feed",
      "es:clear",
      "es:deathcoords",
      "es:deathchest",
      "es:tps",
      "es:status",
      "es:config",
      "es:importhome",
    ];

    for (const name of playerCommands) {
      const entry = registry.commands.get(name);
      assert.ok(entry, `Missing command ${name}`);
      assert.equal(entry.def.permissionLevel, CommandPermissionLevel.Any);
      assert.equal(entry.def.cheatsRequired, false);
    }

    for (const name of adminCommands) {
      const entry = registry.commands.get(name);
      assert.ok(entry, `Missing command ${name}`);
      assert.equal(entry.def.permissionLevel, CommandPermissionLevel.Admin);
      assert.equal(entry.def.cheatsRequired, false);
    }

    const opByPlayerPerm = new MockPlayer({
      id: "p_op",
      name: "OpPlayer",
      playerPermissionLevel: PlayerPermissionLevel.Operator,
      commandPermissionLevel: CommandPermissionLevel.Any,
    });
    const opByCmdPerm = new MockPlayer({
      id: "p_admin",
      name: "AdminPlayer",
      playerPermissionLevel: PlayerPermissionLevel.Member,
      commandPermissionLevel: CommandPermissionLevel.Admin,
    });
    const normalMember = new MockPlayer({
      id: "p_member",
      name: "Member",
      playerPermissionLevel: PlayerPermissionLevel.Member,
      commandPermissionLevel: CommandPermissionLevel.Any,
    });

    assert.equal(isOperatorPlayer(opByPlayerPerm), true);
    assert.equal(isOperatorPlayer(opByCmdPerm), true);
    assert.equal(isOperatorPlayer(normalMember), false);

    // Admin via commandPermissionLevel can run /es:status
    const statusCmd = registry.commands.get("es:status").handler;
    assert.equal(statusCmd({ sourceEntity: opByCmdPerm }).status, CustomCommandStatus.Success);
    assert.equal(statusCmd({ sourceEntity: normalMember }).status, CustomCommandStatus.Failure);
  });

  it("dismounts mounted riders before teleporting in safeTeleport (breaking Bedrock 26.70 rideable locks)", () => {
    const store = new EssentialsStateStore();
    const rider = new MockPlayer({ id: "p1", name: "Steve" });
    let ejectedPlayer = null;
    rider._mount = {
      isValid: true,
      getComponent(id) {
        if (id === "minecraft:rideable") {
          return {
            ejectRider(p) {
              ejectedPlayer = p;
              p._mount = null;
            },
          };
        }
        return undefined;
      },
    };

    const res = store.safeTeleport(rider, {
      x: 100,
      y: 70,
      z: -50,
      dimensionId: "minecraft:overworld",
    });
    assert.equal(res.ok, true);
    assert.equal(ejectedPlayer, rider);
    assert.equal(rider.teleports.length, 1);
    assert.equal(rider.teleports[0].wasMountedAtTeleport, false);
    assert.equal(rider.teleports[0].opts.keepVelocity, false);

    // safeDismountPlayer returns false when not mounted
    assert.equal(safeDismountPlayer(rider), false);
  });

  it("blocks /es:tpr accept when target is falling over void and snaps short drops onto solid floor", () => {
    const store = new EssentialsStateStore();
    const registry = createMockRegistry();
    registerEssentialsCommands({ customCommandRegistry: registry }, store);
    const tprCmd = registry.commands.get("es:tpr").handler;

    const requester = new MockPlayer({ id: "p_req", name: "Steve" });
    const fallingTarget = new MockPlayer({
      id: "p_tgt",
      name: "Alex",
      location: { x: 10.5, y: 120, z: 20.5 },
      isFalling: true,
      isOnGround: false,
      velocity: { x: 0, y: -0.9, z: 0 },
    });
    mockState.players = [requester, fallingTarget];

    // Send TPR
    const sent = tprCmd({ sourceEntity: requester }, "Alex");
    assert.equal(sent.status, CustomCommandStatus.Success);
    mockState.flushRuns();

    // Accept while target is falling over air -> blocked, zero teleports!
    const acc1 = tprCmd({ sourceEntity: fallingTarget }, "accept");
    assert.equal(acc1.status, CustomCommandStatus.Success);
    mockState.flushRuns();
    assert.equal(requester.teleports.length, 0);
    assert.ok(
      requester.messages.some((m) => m.includes("Teleport cancelled")),
      "Requester should be notified of cancelled TPR",
    );

    // Now move target to y=66 falling 2 blocks above solid stone at y=63 -> snaps to y=64
    mockState.currentTick += 1000;
    fallingTarget.location = { x: 10.5, y: 66, z: 20.5 };
    mockState.getDimension("minecraft:overworld").setBlock(10, 63, 20, "minecraft:stone");

    const sent2 = tprCmd({ sourceEntity: requester }, "Alex");
    assert.equal(sent2.status, CustomCommandStatus.Success);
    mockState.flushRuns();

    const acc2 = tprCmd({ sourceEntity: fallingTarget }, "accept");
    assert.equal(acc2.status, CustomCommandStatus.Success);
    mockState.flushRuns();
    assert.equal(requester.teleports.length, 1);
    assert.equal(requester.teleports[0].loc.y, 64);

    // Non-falling target on a bottom slab over air with unreliable isOnGround=false -> succeeds
    mockState.currentTick += 1000;
    fallingTarget.isFalling = false;
    fallingTarget.isOnGround = false;
    fallingTarget._velocity = { x: 0, y: 0, z: 0 };
    fallingTarget.location = { x: 30.5, y: 80.5, z: 40.5 };
    mockState.getDimension("minecraft:overworld").setBlock(30, 80, 40, "minecraft:stone_block_slab");

    const sent3 = tprCmd({ sourceEntity: requester }, "Alex");
    assert.equal(sent3.status, CustomCommandStatus.Success);
    mockState.flushRuns();
    const acc3 = tprCmd({ sourceEntity: fallingTarget }, "accept");
    assert.equal(acc3.status, CustomCommandStatus.Success);
    mockState.flushRuns();
    assert.equal(requester.teleports.length, 2);
    assert.equal(requester.teleports[1].loc.y, 80.5);

    // Target standing on Bedrock 26.70 brittle_ice -> blocked
    mockState.currentTick += 1000;
    fallingTarget.location = { x: 50.5, y: 70, z: 60.5 };
    mockState.getDimension("minecraft:overworld").setBlock(50, 69, 60, "minecraft:brittle_ice");

    const sent4 = tprCmd({ sourceEntity: requester }, "Alex");
    assert.equal(sent4.status, CustomCommandStatus.Success);
    mockState.flushRuns();
    const acc4 = tprCmd({ sourceEntity: fallingTarget }, "accept");
    assert.equal(acc4.status, CustomCommandStatus.Success);
    mockState.flushRuns();
    assert.equal(requester.teleports.length, 2);
  });

  it("drops only positive addItem() remainders in /es:give and isolates per-target errors", () => {
    const store = new EssentialsStateStore();
    const registry = createMockRegistry();
    registerEssentialsCommands({ customCommandRegistry: registry }, store);
    const giveCmd = registry.commands.get("es:give").handler;

    const admin = new MockPlayer({
      id: "p_admin",
      name: "Admin",
      commandPermissionLevel: CommandPermissionLevel.Admin,
    });
    const target = new MockPlayer({
      id: "p_target",
      name: "Target",
      location: { x: 5, y: 64, z: 5 },
    });
    let addCalls = 0;
    target._container = {
      addItem(stack) {
        addCalls += 1;
        if (addCalls === 1) return { typeId: stack.typeId, amount: 0 }; // 0-amount must NOT spawn
        return { typeId: stack.typeId, amount: 14 }; // partial remainder MUST spawn
      },
    };
    mockState.players = [admin, target];

    const res = giveCmd(
      { sourceEntity: admin },
      [target],
      { id: "minecraft:diamond" },
      100,
    );
    assert.equal(res.status, CustomCommandStatus.Success);
    mockState.flushRuns();

    const spawned = mockState.getDimension("minecraft:overworld").spawnedItems;
    assert.equal(spawned.length, 1);
    assert.equal(spawned[0].itemStack.amount, 14);
    assert.ok(
      admin.messages.some((m) => m.includes("14 dropped at feet")),
      "Admin should receive accurate dropped-at-feet summary",
    );
  });
});
