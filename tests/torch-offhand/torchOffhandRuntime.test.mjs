import assert from "node:assert/strict";
import module from "node:module";
import { describe, it } from "node:test";
import {
  ACTIVE_LIGHTS_PROPERTY,
  PERSIST_INTERVAL_TICKS,
  POLL_INTERVAL_TICKS,
  SELF_HEAL_INTERVAL_TICKS,
} from "../../packs/torch-offhand/bp/scripts/core/torchLightLogic.js";

class MockBlockVolume {
  constructor(from, to) {
    this.from = { ...from };
    this.to = { ...to };
  }
}

const EquipmentSlot = {
  Mainhand: "Mainhand",
  Offhand: "Offhand",
};

globalThis.__TORCH_OFFHAND_MOCK_SERVER__ = {
  BlockVolume: MockBlockVolume,
  EquipmentSlot,
  system: {},
  world: {},
};

module.registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "@minecraft/server") {
      return { url: "mock:@minecraft/server-torch-offhand", shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url === "mock:@minecraft/server-torch-offhand") {
      return {
        format: "module",
        shortCircuit: true,
        source: `
          const mock = globalThis.__TORCH_OFFHAND_MOCK_SERVER__;
          export const BlockVolume = mock.BlockVolume;
          export const EquipmentSlot = mock.EquipmentSlot;
          export const system = mock.system;
          export const world = mock.world;
        `,
      };
    }
    return nextLoad(url, context);
  },
});

const { createTorchOffhandController } = await import(
  "../../packs/torch-offhand/bp/scripts/runtime/torchOffhandController.js"
);

function makeItem(typeId, amount = 16, extra = {}) {
  return {
    typeId,
    amount,
    maxAmount: extra.maxAmount ?? 64,
    nameTag: extra.nameTag,
    keepOnDeath: extra.keepOnDeath ?? false,
    lockMode: extra.lockMode ?? "none",
    getLore: extra.getLore ?? (() => []),
    getDynamicPropertyIds: extra.getDynamicPropertyIds ?? (() => []),
    getCanPlaceOn: extra.getCanPlaceOn ?? (() => []),
    getCanDestroy: extra.getCanDestroy ?? (() => []),
    getComponent: extra.getComponent ?? (() => undefined),
  };
}

function createHarness(opts = {}) {
  let currentTick = opts.startTick ?? 100;
  let nextRunId = 1;
  const intervals = new Map();
  const pendingRuns = [];
  const dynamicProps = new Map();
  if (opts.initialPersisted !== undefined) {
    dynamicProps.set(ACTIVE_LIGHTS_PROPERTY, opts.initialPersisted);
  }

  const events = {
    beforeInteractBlock: [],
    entityHitBlock: [],
    playerBreakBlock: [],
    effectAdd: [],
    playerLeave: [],
    entityDie: [],
    playerDimensionChange: [],
    playerSpawn: [],
    playerGameModeChange: [],
  };

  const makeSignal = (name) => ({
    subscribe(fn) {
      events[name].push(fn);
      return fn;
    },
  });

  const blocks = new Map();
  const waterloggedKeys = new Set();
  const failSetTypeKeys = new Set();
  const blockQueries = [];
  const containsBlockCalls = [];
  const unloadedKeys = new Set();

  function coordKey(dimId, x, y, z) {
    return `${dimId}|${x}|${y}|${z}`;
  }

  function makeDimension(dimId, heightRange) {
    return {
      id: dimId,
      get heightRange() {
        if (typeof heightRange === "function") {
          return heightRange();
        }
        return heightRange;
      },
      containsBlock(volume, filter, allowUnloadedChunks) {
        containsBlockCalls.push({ dimId, volume, filter, allowUnloadedChunks });
        const includeTypes = Array.isArray(filter?.includeTypes) ? filter.includeTypes : [];
        const minX = Math.min(volume.from.x, volume.to.x);
        const maxX = Math.max(volume.from.x, volume.to.x);
        const minY = Math.min(volume.from.y, volume.to.y);
        const maxY = Math.max(volume.from.y, volume.to.y);
        const minZ = Math.min(volume.from.z, volume.to.z);
        const maxZ = Math.max(volume.from.z, volume.to.z);
        for (const [key, typeId] of blocks.entries()) {
          if (!includeTypes.includes(typeId)) {
            continue;
          }
          const [kDim, sx, sy, sz] = key.split("|");
          if (kDim !== dimId) {
            continue;
          }
          const x = Number(sx);
          const y = Number(sy);
          const z = Number(sz);
          if (x >= minX && x <= maxX && y >= minY && y <= maxY && z >= minZ && z <= maxZ) {
            return true;
          }
        }
        return false;
      },
      getBlock({ x, y, z }) {
        blockQueries.push({ dimId, x, y, z });
        const hr = typeof heightRange === "function" ? { min: 0, max: 128 } : heightRange;
        if (y < hr.min || y >= hr.max) {
          const err = new Error(`Out of world boundaries: ${y}`);
          err.name = "LocationOutOfWorldBoundariesError";
          throw err;
        }
        const key = coordKey(dimId, x, y, z);
        if (unloadedKeys.has(key)) {
          const err = new Error("Chunk unloaded");
          err.name = "LocationInUnloadedChunkError";
          throw err;
        }
        let typeId = blocks.get(key) ?? "minecraft:air";
        return {
          isValid: true,
          get typeId() {
            return typeId;
          },
          get isAir() {
            return typeId === "minecraft:air";
          },
          get isLiquid() {
            return typeId === "minecraft:water" || typeId === "minecraft:lava";
          },
          get isWaterlogged() {
            return waterloggedKeys.has(key);
          },
          setType(next) {
            if (unloadedKeys.has(key) || failSetTypeKeys.has(key)) {
              const err = new Error("Chunk unloaded during setType");
              err.name = "LocationInUnloadedChunkError";
              throw err;
            }
            typeId = next;
            blocks.set(key, next);
            if (next === "minecraft:water" || next === "minecraft:air") {
              waterloggedKeys.delete(key);
            }
          },
        };
      },
    };
  }

  const dimensions = new Map([
    ["minecraft:overworld", makeDimension("minecraft:overworld", opts.overworldHeightRange ?? { min: -64, max: 320 })],
    ["minecraft:nether", makeDimension("minecraft:nether", opts.netherHeightRange ?? { min: 0, max: 128 })],
    ["minecraft:the_end", makeDimension("minecraft:the_end", opts.endHeightRange ?? { min: 0, max: 256 })],
  ]);

  const players = [];

  function addPlayer(pOpts = {}) {
    const slots = {
      [EquipmentSlot.Mainhand]: pOpts.mainhand,
      [EquipmentSlot.Offhand]: pOpts.offhand,
    };
    let gameMode = pOpts.gameMode ?? "Survival";
    let healthValue = pOpts.health ?? 20;
    const effects = new Map(pOpts.effects ?? []);
    const commands = [];
    const dimId = pOpts.dimId ?? "minecraft:overworld";

    const player = {
      id: pOpts.id ?? `p${players.length + 1}`,
      typeId: "minecraft:player",
      isValid: true,
      isSneaking: pOpts.isSneaking ?? false,
      dimension: dimensions.get(dimId),
      location: { ...(pOpts.location ?? { x: 0, y: 64, z: 0 }) },
      getHeadLocation() {
        return { x: this.location.x, y: this.location.y + 1.62, z: this.location.z };
      },
      getGameMode() {
        return gameMode;
      },
      setGameMode(next) {
        gameMode = next;
      },
      setHealth(val) {
        healthValue = val;
      },
      getEffect(id) {
        return effects.get(id);
      },
      setEffect(id, effect) {
        if (effect === undefined) {
          effects.delete(id);
        } else {
          effects.set(id, effect);
        }
      },
      commands,
      getComponent(id) {
        if (id === "minecraft:equippable") {
          return {
            getEquipment(slot) {
              return slots[slot];
            },
            setEquipment(slot, item) {
              if (pOpts.onSetEquipment) {
                pOpts.onSetEquipment(slot, item, slots);
              }
              slots[slot] = item;
            },
          };
        }
        if (id === "minecraft:health") {
          return { currentValue: healthValue };
        }
        return undefined;
      },
      runCommand(cmd) {
        commands.push(cmd);
        if (pOpts.onRunCommand) {
          return pOpts.onRunCommand(cmd, slots);
        }
        if (cmd === "replaceitem entity @s slot.weapon.offhand 0 air 1") {
          slots[EquipmentSlot.Offhand] = undefined;
          return { successCount: 1 };
        }
        const match = cmd.match(
          /^replaceitem entity @s slot\.weapon\.offhand 0 keep (minecraft:[a-z0-9_]+) (\d+)$/,
        );
        if (!match || slots[EquipmentSlot.Offhand] !== undefined) {
          return { successCount: 0 };
        }
        slots[EquipmentSlot.Offhand] = makeItem(match[1], Number(match[2]));
        return { successCount: 1 };
      },
    };
    players.push(player);
    return player;
  }

  const world = {
    getAllPlayers: () => players,
    getDimension: (dimId) => {
      const dim = dimensions.get(dimId);
      if (!dim) {
        throw new Error(`Unknown dim: ${dimId}`);
      }
      return dim;
    },
    getDynamicProperty: (k) => dynamicProps.get(k),
    setDynamicProperty: (k, v) => {
      if (v === undefined) {
        dynamicProps.delete(k);
      } else {
        dynamicProps.set(k, v);
      }
    },
    beforeEvents: {
      playerInteractWithBlock: makeSignal("beforeInteractBlock"),
    },
    afterEvents: {
      entityHitBlock: makeSignal("entityHitBlock"),
      playerBreakBlock: makeSignal("playerBreakBlock"),
      effectAdd: makeSignal("effectAdd"),
      playerLeave: makeSignal("playerLeave"),
      entityDie: makeSignal("entityDie"),
      playerDimensionChange: makeSignal("playerDimensionChange"),
      playerSpawn: makeSignal("playerSpawn"),
      playerGameModeChange: makeSignal("playerGameModeChange"),
    },
  };

  const system = {
    get currentTick() {
      return currentTick;
    },
    run(fn) {
      pendingRuns.push(fn);
      return nextRunId++;
    },
    runInterval(fn, ticks) {
      const id = nextRunId++;
      intervals.set(id, { fn, ticks });
      return id;
    },
    clearRun(id) {
      intervals.delete(id);
    },
  };

  const controller = createTorchOffhandController({
    world,
    system,
    EquipmentSlot,
    BlockVolume: MockBlockVolume,
  });

  return {
    controller,
    world,
    system,
    events,
    intervals,
    pendingRuns,
    blocks,
    waterloggedKeys,
    failSetTypeKeys,
    blockQueries,
    containsBlockCalls,
    unloadedKeys,
    dynamicProps,
    dimensions,
    players,
    addPlayer,
    coordKey,
    setTick(t) {
      currentTick = t;
    },
    advanceTick(delta = 1) {
      currentTick += delta;
    },
    flushRuns() {
      while (pendingRuns.length > 0) {
        const fn = pendingRuns.shift();
        fn();
      }
    },
    runPoll() {
      for (const entry of intervals.values()) {
        if (entry.ticks === POLL_INTERVAL_TICKS) {
          entry.fn();
        }
      }
    },
    runPersist() {
      for (const entry of intervals.values()) {
        if (entry.ticks === PERSIST_INTERVAL_TICKS) {
          entry.fn();
        }
      }
    },
    runRetry() {
      for (const entry of intervals.values()) {
        if (entry.ticks === SELF_HEAL_INTERVAL_TICKS) {
          entry.fn();
        }
      }
    },
    emit(name, payload) {
      for (const fn of events[name]) {
        fn(payload);
      }
    },
  };
}

describe("torch-offhand runtime controller (v1.3.0)", () => {
  it("equips light items (including Deep Freeze ice_crystal) to offhand on sneak + hit/break block and lights dynamically", () => {
    const h = createHarness();
    const p = h.addPlayer({
      isSneaking: true,
      mainhand: makeItem("minecraft:ice_crystal", 12),
    });
    h.emit("playerSpawn", { player: p, initialSpawn: true });

    // Trigger sneak + entityHitBlock
    h.emit("entityHitBlock", { damagingEntity: p });
    assert.equal(h.pendingRuns.length, 1);
    h.flushRuns();

    const equip = p.getComponent("minecraft:equippable");
    assert.equal(p.commands.length, 1);
    assert.equal(
      p.commands[0],
      "replaceitem entity @s slot.weapon.offhand 0 keep minecraft:ice_crystal 12",
    );
    assert.equal(equip.getEquipment(EquipmentSlot.Mainhand), undefined);
    assert.equal(equip.getEquipment(EquipmentSlot.Offhand)?.typeId, "minecraft:ice_crystal");
    assert.equal(equip.getEquipment(EquipmentSlot.Offhand)?.amount, 12);

    // Poll dynamic light -> light_block_4 at head (0, 65, 0)
    h.runPoll();
    assert.equal(h.blocks.get(h.coordKey("minecraft:overworld", 0, 65, 0)), "minecraft:light_block_4");
  });

  it("deduplicates same-tick entityHitBlock + playerBreakBlock and supports playerBreakBlock standalone", () => {
    const h = createHarness();
    const p = h.addPlayer({
      isSneaking: true,
      mainhand: makeItem("minecraft:torch", 32),
    });
    h.emit("playerSpawn", { player: p, initialSpawn: true });

    // Both events fire on the same tick -> only ONE deferred run scheduled
    h.emit("entityHitBlock", { damagingEntity: p });
    h.emit("playerBreakBlock", { player: p });
    assert.equal(h.pendingRuns.length, 1);
    h.flushRuns();
    assert.equal(p.commands.length, 1);
    assert.equal(
      p.getComponent("minecraft:equippable").getEquipment(EquipmentSlot.Offhand)?.typeId,
      "minecraft:torch",
    );

    // On a later tick with cleared offhand, playerBreakBlock alone equips
    h.advanceTick(1);
    const equip = p.getComponent("minecraft:equippable");
    equip.setEquipment(EquipmentSlot.Offhand, undefined);
    equip.setEquipment(EquipmentSlot.Mainhand, makeItem("minecraft:copper_lantern", 4));
    h.emit("playerBreakBlock", { player: p });
    assert.equal(h.pendingRuns.length, 1);
    h.flushRuns();
    assert.equal(equip.getEquipment(EquipmentSlot.Offhand)?.typeId, "minecraft:copper_lantern");
    assert.equal(equip.getEquipment(EquipmentSlot.Mainhand), undefined);
  });

  it("enforces double-locked sneak, empty offhand, protected metadata, non-Spectator, and command-failure guards", () => {
    const h = createHarness();

    // 1. Not sneaking -> ignored
    const p1 = h.addPlayer({ isSneaking: false, mainhand: makeItem("minecraft:torch", 8) });
    h.emit("entityHitBlock", { damagingEntity: p1 });
    assert.equal(h.pendingRuns.length, 0);

    // 2. Releases sneak before deferred system.run -> aborted
    p1.isSneaking = true;
    h.emit("entityHitBlock", { damagingEntity: p1 });
    assert.equal(h.pendingRuns.length, 1);
    p1.isSneaking = false;
    h.flushRuns();
    assert.equal(p1.commands.length, 0);
    assert.equal(p1.getComponent("minecraft:equippable").getEquipment(EquipmentSlot.Mainhand)?.typeId, "minecraft:torch");

    // 3. Occupied offhand -> never overwritten
    h.advanceTick(1);
    p1.isSneaking = true;
    p1.getComponent("minecraft:equippable").setEquipment(EquipmentSlot.Offhand, makeItem("minecraft:shield", 1));
    h.emit("entityHitBlock", { damagingEntity: p1 });
    assert.equal(h.pendingRuns.length, 0);
    assert.equal(p1.getComponent("minecraft:equippable").getEquipment(EquipmentSlot.Offhand)?.typeId, "minecraft:shield");

    // 4. Protected metadata (renamed / keepOnDeath / lockMode) -> aborted, mainhand intact
    h.advanceTick(1);
    p1.getComponent("minecraft:equippable").setEquipment(EquipmentSlot.Offhand, undefined);
    p1.getComponent("minecraft:equippable").setEquipment(
      EquipmentSlot.Mainhand,
      makeItem("minecraft:torch", 8, { nameTag: "Custom Torch" }),
    );
    h.emit("entityHitBlock", { damagingEntity: p1 });
    h.flushRuns();
    assert.equal(p1.commands.length, 0);
    assert.equal(p1.getComponent("minecraft:equippable").getEquipment(EquipmentSlot.Mainhand)?.nameTag, "Custom Torch");

    // 5. Failed replaceitem (successCount: 0) -> mainhand remains intact (zero item loss)
    const pFail = h.addPlayer({
      id: "pFail",
      isSneaking: true,
      mainhand: makeItem("minecraft:lantern", 5),
      onRunCommand: () => ({ successCount: 0 }),
    });
    h.emit("playerBreakBlock", { player: pFail });
    h.flushRuns();
    assert.equal(pFail.commands.length, 1);
    assert.equal(pFail.getComponent("minecraft:equippable").getEquipment(EquipmentSlot.Mainhand)?.amount, 5);
    assert.equal(pFail.getComponent("minecraft:equippable").getEquipment(EquipmentSlot.Offhand), undefined);

    // 6. Spectator player -> blocked from equipping
    const pSpec = h.addPlayer({
      id: "pSpec",
      isSneaking: true,
      gameMode: "Spectator",
      mainhand: makeItem("minecraft:torch", 10),
    });
    h.emit("entityHitBlock", { damagingEntity: pSpec });
    assert.equal(h.pendingRuns.length, 0);
  });

  it("clamps Bedrock half-open heightRange [min, max) to [min, max - 1] above Overworld build limit and Nether roof", () => {
    const h = createHarness();
    const pOverworld = h.addPlayer({
      id: "pSky",
      dimId: "minecraft:overworld",
      location: { x: 4, y: 325, z: -2 },
      offhand: makeItem("minecraft:torch", 1),
    });
    const pNether = h.addPlayer({
      id: "pRoof",
      dimId: "minecraft:nether",
      location: { x: 1, y: 128, z: 1 },
      offhand: makeItem("minecraft:soul_lantern", 1),
    });

    h.emit("playerSpawn", { player: pOverworld, initialSpawn: true });
    h.runPoll();

    // Must never query y === 320 in Overworld or y === 128 in Nether
    assert.equal(
      h.blockQueries.some((q) => q.dimId === "minecraft:overworld" && q.y >= 320),
      false,
      "Overworld queries must stay <= 319",
    );
    assert.equal(
      h.blockQueries.some((q) => q.dimId === "minecraft:nether" && q.y >= 128),
      false,
      "Nether queries must stay <= 127",
    );

    assert.equal(h.blocks.get(h.coordKey("minecraft:overworld", 4, 319, -2)), "minecraft:light_block_14");
    assert.equal(h.blocks.get(h.coordKey("minecraft:nether", 1, 127, 1)), "minecraft:light_block_10");
  });

  it("sleeps intervals at 0 players, wakes on playerSpawn, and persists/retries unloaded-chunk cleanups", () => {
    const orphanCoord = { dimId: "minecraft:overworld", x: 500, y: 70, z: 500 };
    const h = createHarness({
      initialPersisted: JSON.stringify([orphanCoord]),
    });

    // Mark orphan chunk unloaded before startup? Already seeded on construction;
    // since chunk was loaded and air at startup, it was dropped cleanly.
    // Now verify 0-player sleep at startup:
    assert.equal(h.controller.isRunning(), false);
    assert.equal(h.intervals.size, 0);

    // Player joins -> wakes intervals
    const p = h.addPlayer({
      id: "p1",
      location: { x: 10, y: 64, z: 10 },
      mainhand: makeItem("minecraft:lantern", 1),
    });
    h.emit("playerSpawn", { player: p, initialSpawn: true });
    assert.equal(h.controller.isRunning(), true);
    assert.equal(h.intervals.size, 3);

    // Place light at (10, 65, 10)
    h.runPoll();
    const keyA = h.coordKey("minecraft:overworld", 10, 65, 10);
    assert.equal(h.blocks.get(keyA), "minecraft:light_block_15");

    // Unload chunk at (10, 65, 10), then player leaves -> queued in pendingCleanups & persisted
    h.unloadedKeys.add(keyA);
    h.players.length = 0;
    h.emit("playerLeave", { playerId: "p1" });
    h.flushRuns();

    // Intervals sleep cleanly at 0 players, while unloaded coord stays queued & persisted
    assert.equal(h.controller.isRunning(), false);
    assert.equal(h.intervals.size, 0);
    assert.equal(h.controller.pendingCleanups.size, 1);
    assert.deepEqual(JSON.parse(h.dynamicProps.get(ACTIVE_LIGHTS_PROPERTY)), [
      { dimId: "minecraft:overworld", x: 10, y: 65, z: 10 },
    ]);

    // Chunk reloads and a player spawns -> immediate retry clears the ghost light
    h.unloadedKeys.delete(keyA);
    const p2 = h.addPlayer({ id: "p2", location: { x: 12, y: 64, z: 12 } });
    h.emit("playerSpawn", { player: p2, initialSpawn: true });
    assert.equal(h.controller.isRunning(), true);
    assert.equal(h.controller.pendingCleanups.size, 0);
    assert.equal(h.blocks.get(keyA), "minecraft:air");
  });

  it("handles multiplayer overlap, lifecycle clears (entityDie/dimension/gamemode), and ignores non-player entityHitBlock", () => {
    const h = createHarness();
    const p1 = h.addPlayer({
      id: "p1",
      location: { x: 2, y: 64, z: 2 },
      mainhand: makeItem("minecraft:torch", 8),
    });
    const p2 = h.addPlayer({
      id: "p2",
      location: { x: 2, y: 64, z: 2 },
      offhand: makeItem("minecraft:lantern", 1),
    });
    h.emit("playerSpawn", { player: p1, initialSpawn: true });

    // Non-player entityHitBlock is safely ignored
    h.emit("entityHitBlock", { damagingEntity: { isValid: true, typeId: "minecraft:zombie" } });
    assert.equal(h.pendingRuns.length, 0);

    // Shared cell keeps brighter level (15)
    h.runPoll();
    const sharedKey = h.coordKey("minecraft:overworld", 2, 65, 2);
    assert.equal(h.blocks.get(sharedKey), "minecraft:light_block_15");

    // p2 dies -> cell downgrades to p1's torch (14) instead of clearing
    p2.setHealth(0);
    h.emit("entityDie", { deadEntity: p2 });
    assert.equal(h.blocks.get(sharedKey), "minecraft:light_block_14");

    // p1 switches to Spectator -> cell clears back to air
    p1.setGameMode("Spectator");
    h.emit("playerGameModeChange", { player: p1, toGameMode: "Spectator" });
    assert.equal(h.blocks.get(sharedKey), "minecraft:air");

    // Restore Survival, re-light, then change dimension -> clears immediately
    p1.setGameMode("Survival");
    h.emit("playerGameModeChange", { player: p1, toGameMode: "Survival" });
    h.runPoll();
    assert.equal(h.blocks.get(sharedKey), "minecraft:light_block_14");

    h.emit("playerDimensionChange", { player: p1 });
    assert.equal(h.blocks.get(sharedKey), "minecraft:air");
  });

  it("yields temp light on beforeEvents.playerInteractWithBlock without deleting newly placed blocks", () => {
    const h = createHarness();
    const p = h.addPlayer({
      id: "pYield",
      location: { x: 0, y: 64, z: 0 },
      mainhand: makeItem("minecraft:torch", 16),
    });
    h.emit("playerSpawn", { player: p, initialSpawn: true });

    // Light placed at head (0, 65, 0)
    h.runPoll();
    const headKey = h.coordKey("minecraft:overworld", 0, 65, 0);
    const feetKey = h.coordKey("minecraft:overworld", 0, 64, 0);
    assert.equal(h.blocks.get(headKey), "minecraft:light_block_14");

    // Player interacts with block below (0, 64, 0) face Up -> target (0, 65, 0)
    h.emit("beforeInteractBlock", {
      player: p,
      block: { dimension: p.dimension, location: { x: 0, y: 64, z: 0 } },
      blockFace: "Up",
    });

    // Deferred release queued (no sync mutation inside beforeEvent)
    assert.equal(h.pendingRuns.length, 1);
    assert.equal(h.blocks.get(headKey), "minecraft:light_block_14");

    // Flush deferred release -> light cleared from (0, 65, 0)
    h.flushRuns();
    assert.equal(h.blocks.get(headKey), "minecraft:air");

    // During 4-tick yield window, poll falls back to feet (0, 64, 0) instead of fighting (0, 65, 0)
    h.advanceTick(2);
    h.runPoll();
    assert.equal(h.blocks.get(headKey), "minecraft:air");
    assert.equal(h.blocks.get(feetKey), "minecraft:light_block_14");

    // After yield window expires, poll resumes head (0, 65, 0)
    h.advanceTick(4);
    h.runPoll();
    assert.equal(h.blocks.get(headKey), "minecraft:light_block_14");
    assert.equal(h.blocks.get(feetKey), "minecraft:air");

    // If player's placement already replaced light block with stone before deferred run, stone is preserved
    h.emit("beforeInteractBlock", {
      player: p,
      block: { dimension: p.dimension, location: { x: 0, y: 64, z: 0 } },
      blockFace: "Up",
    });
    h.blocks.set(headKey, "minecraft:stone");
    h.flushRuns();
    assert.equal(h.blocks.get(headKey), "minecraft:stone");
  });

  it("uses 1 native BlockVolume containsBlock call across full melt radius and skips calls for <= 4 items", () => {
    const h = createHarness();
    // Place icicle 9 blocks away (within torch radius 9, outside redstone_torch radius 2)
    const farIcicleKey = h.coordKey("minecraft:overworld", 9, 65, 0);
    h.blocks.set(farIcicleKey, "minecraft:icicle");

    const p = h.addPlayer({
      id: "pIce",
      location: { x: 0, y: 64, z: 0 },
      mainhand: makeItem("minecraft:redstone_torch", 16),
    });
    h.emit("playerSpawn", { player: p, initialSpawn: true });

    // Redstone torch (level 7, radius 2) does not reach x=9 -> full level 7 in 1 containsBlock call
    h.containsBlockCalls.length = 0;
    h.runPoll();
    const headKey = h.coordKey("minecraft:overworld", 0, 65, 0);
    assert.equal(h.containsBlockCalls.length, 1);
    assert.equal(h.containsBlockCalls[0].allowUnloadedChunks, true);
    assert.equal(h.blocks.get(headKey), "minecraft:light_block_7");

    // Switching stationary to torch (level 14, radius 9) invalidates radius cache and caps to level 4
    p.getComponent("minecraft:equippable").setEquipment(
      EquipmentSlot.Mainhand,
      makeItem("minecraft:torch", 16),
    );
    h.containsBlockCalls.length = 0;
    h.runPoll();
    assert.equal(h.containsBlockCalls.length, 1);
    assert.equal(h.blocks.get(headKey), "minecraft:light_block_4");

    // Move far away from icicle -> full level 14 restored
    p.location = { x: -20, y: 64, z: -20 };
    h.runPoll();
    assert.equal(h.blocks.get(h.coordKey("minecraft:overworld", -20, 65, -20)), "minecraft:light_block_14");

    // Holding ice_crystal (level 4 < 5) performs zero containsBlock calls
    p.location = { x: 0, y: 64, z: 0 };
    p.getComponent("minecraft:equippable").setEquipment(
      EquipmentSlot.Mainhand,
      makeItem("minecraft:ice_crystal", 4),
    );
    h.containsBlockCalls.length = 0;
    h.runPoll();
    assert.equal(h.blocks.get(headKey), "minecraft:light_block_4");
    assert.equal(h.containsBlockCalls.length, 0, "level <= 4 items must not call containsBlock");
  });

  it("suppresses dynamic light immediately on minecraft:invisibility and restores when expired", () => {
    const h = createHarness();
    const p = h.addPlayer({
      id: "pStealth",
      location: { x: 3, y: 64, z: 3 },
      offhand: makeItem("minecraft:lantern", 1),
    });
    h.emit("playerSpawn", { player: p, initialSpawn: true });

    const headKey = h.coordKey("minecraft:overworld", 3, 65, 3);
    h.runPoll();
    assert.equal(h.blocks.get(headKey), "minecraft:light_block_15");

    // Apply invisibility -> effectAdd clears light immediately
    p.setEffect("minecraft:invisibility", { typeId: "minecraft:invisibility", duration: 600 });
    h.emit("effectAdd", { entity: p, effect: { typeId: "minecraft:invisibility" } });
    assert.equal(h.blocks.get(headKey), "minecraft:air");

    // Subsequent polls keep light suppressed while invisible
    h.runPoll();
    assert.equal(h.blocks.get(headKey), "minecraft:air");

    // Effect expires -> light resumes cleanly
    p.setEffect("minecraft:invisibility", undefined);
    h.runPoll();
    assert.equal(h.blocks.get(headKey), "minecraft:light_block_15");
  });

  it("protects powder_snow/waterlogged blocks, guards hotbar scrolls, fixes cross-cell rollback, and falls back per-dimension on heightRange errors", () => {
    const h = createHarness({
      netherHeightRange: () => {
        throw new Error("transient heightRange unavailable");
      },
    });

    // 1. powder_snow & waterlogged head/feet never overwritten
    const psHead = h.coordKey("minecraft:overworld", 5, 65, 5);
    const wlFeet = h.coordKey("minecraft:overworld", 5, 64, 5);
    h.blocks.set(psHead, "minecraft:powder_snow");
    h.blocks.set(wlFeet, "minecraft:light_block_14");
    h.waterloggedKeys.add(wlFeet);

    const p1 = h.addPlayer({
      id: "p1",
      location: { x: 5, y: 64, z: 5 },
      mainhand: makeItem("minecraft:torch", 8),
    });
    h.emit("playerSpawn", { player: p1, initialSpawn: true });
    h.runPoll();
    assert.equal(h.blocks.get(psHead), "minecraft:powder_snow");
    assert.equal(h.blocks.get(wlFeet), "minecraft:light_block_14");
    assert.equal(h.controller.registry.hasHolder("p1"), false);

    // 2. Hotbar scroll between sneak-hit and deferred system.run aborts swap
    p1.isSneaking = true;
    h.emit("entityHitBlock", { damagingEntity: p1 });
    assert.equal(h.pendingRuns.length, 1);
    p1.getComponent("minecraft:equippable").setEquipment(
      EquipmentSlot.Mainhand,
      makeItem("minecraft:lantern", 2),
    );
    h.flushRuns();
    assert.equal(p1.commands.length, 0);
    assert.equal(p1.getComponent("minecraft:equippable").getEquipment(EquipmentSlot.Mainhand)?.typeId, "minecraft:lantern");

    // 3. Cross-cell placement failure from a shared cell (oldOp === null) must NOT clear/enqueue destination cell
    p1.location = { x: 0, y: 64, z: 0 };
    p1.getComponent("minecraft:equippable").setEquipment(
      EquipmentSlot.Mainhand,
      makeItem("minecraft:soul_torch", 4),
    );
    const p2 = h.addPlayer({
      id: "p2",
      location: { x: 0, y: 64, z: 0 },
      mainhand: makeItem("minecraft:lantern", 1),
    });
    h.runPoll();
    const sharedKey = h.coordKey("minecraft:overworld", 0, 65, 0);
    assert.equal(h.blocks.get(sharedKey), "minecraft:light_block_15");

    // Move p1 to (1, 64, 0) where setType throws (destination write fails)
    const destKey = h.coordKey("minecraft:overworld", 1, 65, 0);
    h.failSetTypeKeys.add(destKey);
    p1.location = { x: 1, y: 64, z: 0 };
    h.runPoll();
    assert.equal(h.controller.registry.hasHolder("p1"), false);
    assert.equal(h.controller.pendingCleanups.size, 0, "failed destination cell must never be enqueued for cleanup");
    assert.equal(h.blocks.get(sharedKey), "minecraft:light_block_15");

    // 4. Nether fallback heightRange [0, 127] when dim.heightRange throws
    const pNether = h.addPlayer({
      id: "pNether",
      dimId: "minecraft:nether",
      location: { x: 2, y: 128, z: 2 },
      mainhand: makeItem("minecraft:torch", 4),
    });
    h.blockQueries.length = 0;
    h.runPoll();
    assert.equal(
      h.blockQueries.some((q) => q.dimId === "minecraft:nether" && q.y >= 128),
      false,
    );
    assert.equal(h.blocks.get(h.coordKey("minecraft:nether", 2, 127, 2)), "minecraft:light_block_14");
  });

  it("rolls back Offhand on Mainhand-clear throw, prunes expired yieldedCoords, and drains orphaned holders at 0 players", () => {
    const h = createHarness();

    // 1. Mainhand-clear throw -> rolls back Offhand via setEquipment(Offhand, undefined) (zero dupe)
    const pThrow1 = h.addPlayer({
      id: "pThrow1",
      isSneaking: true,
      mainhand: makeItem("minecraft:torch", 16),
      onSetEquipment(slot, item) {
        if (slot === EquipmentSlot.Mainhand && item === undefined) {
          throw new Error("mainhand locked");
        }
      },
    });
    h.emit("entityHitBlock", { damagingEntity: pThrow1 });
    h.flushRuns();
    assert.equal(pThrow1.getComponent("minecraft:equippable").getEquipment(EquipmentSlot.Mainhand)?.amount, 16);
    assert.equal(pThrow1.getComponent("minecraft:equippable").getEquipment(EquipmentSlot.Offhand), undefined);

    // 2. Both Mainhand and Offhand setEquipment throw -> falls back to replaceitem air command
    const pThrow2 = h.addPlayer({
      id: "pThrow2",
      isSneaking: true,
      mainhand: makeItem("minecraft:lantern", 4),
      onSetEquipment(_slot, item) {
        if (item === undefined) {
          throw new Error("slot API unavailable");
        }
      },
    });
    h.emit("entityHitBlock", { damagingEntity: pThrow2 });
    h.flushRuns();
    assert.equal(pThrow2.commands.includes("replaceitem entity @s slot.weapon.offhand 0 air 1"), true);
    assert.equal(pThrow2.getComponent("minecraft:equippable").getEquipment(EquipmentSlot.Offhand), undefined);

    // 3. Expired yieldedCoords entries are pruned on 40-tick retry pass without revisiting coord
    h.emit("playerSpawn", { player: pThrow1, initialSpawn: true });
    h.runPoll();
    h.emit("beforeInteractBlock", {
      player: pThrow1,
      block: { dimension: pThrow1.dimension, location: { x: 0, y: 64, z: 0 } },
      blockFace: "Up",
    });
    assert.equal(h.controller.yieldedCoords.size, 1);
    h.advanceTick(10);
    h.runRetry();
    assert.equal(h.controller.yieldedCoords.size, 0);

    // 4. Orphaned holders left when players array empties without playerLeave are drained & loops sleep
    h.runPoll();
    const headKey = h.coordKey("minecraft:overworld", 0, 65, 0);
    assert.equal(h.blocks.get(headKey), "minecraft:light_block_15");
    assert.equal(h.controller.registry.holders.size > 0, true);
    h.players.length = 0; // simulate abrupt empty player list without playerLeave event
    h.runPoll();
    assert.equal(h.controller.registry.holders.size, 0);
    assert.equal(h.blocks.get(headKey), "minecraft:air");
    assert.equal(h.controller.isRunning(), false);
    assert.equal(h.intervals.size, 0);
  });
});
