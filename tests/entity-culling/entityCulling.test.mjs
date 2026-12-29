import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
  CULLABLE_ENTITY_IDS,
  INITIAL_RAYS,
  MAX_RAYS,
  MAX_TRANSPARENT_STEPS,
  MAX_WALL_CACHE_ENTRIES,
  MIN_RAYS,
  SPECTATOR_RECONCILE_TICKS,
  canReuseBackCameraSpot,
  castTransparentRay,
  clampHideBucket,
  clampRayMaxDistance,
  computeNextRayBudget,
  dist3,
  distSq3,
  getLeaseAnimationName,
  isSeeThroughBlock,
  isSpectatorGameMode,
  parseHoldTicks,
  runIfPlayersOnline,
} from "../../packs/entity-culling/bp/scripts/core/occlusionLogic.js";
import { WallCache } from "../../packs/entity-culling/bp/scripts/runtime/wallCache.js";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const PACK_ROOT = path.join(REPO_ROOT, "packs", "entity-culling");
const BP_DIR = path.join(PACK_ROOT, "bp");
const RP_DIR = path.join(PACK_ROOT, "rp");

const LIGHTSTEP_FORBIDDEN_UUIDS = new Set([
  "1f534f1e-a198-5f4f-b548-648232abd795",
  "e6729e6f-b733-5aff-bc1e-58b3b685023d",
  "2d72fa03-0a18-5fee-af07-313096dcd9b3",
  "8b77fae6-3d7a-5cc2-b9a0-1ec659645848",
  "779e4b14-a906-5162-9077-24eeaa544c66",
]);

function walkFiles(dir) {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkFiles(full));
    } else if (entry.isFile()) {
      results.push(full);
    }
  }
  return results;
}

describe("packs/entity-culling RP invariants", () => {
  it("contains exactly 93 non-boss entities, 0 player/boss files, 92 motion controllers, and 55 attachables", () => {
    const entityFiles = fs
      .readdirSync(path.join(RP_DIR, "entity"))
      .filter((f) => f.endsWith(".json"))
      .sort();
    assert.equal(entityFiles.length, 93);

    const forbiddenFiles = [
      "player.entity.json",
      "player.json",
      "wither.entity.json",
      "elder_guardian.entity.json",
      "warden.entity.json",
      "ender_dragon.entity.json",
    ];
    for (const forbidden of forbiddenFiles) {
      assert.equal(entityFiles.includes(forbidden), false, `must not include ${forbidden}`);
    }

    const motions = JSON.parse(
      fs.readFileSync(path.join(RP_DIR, "animation_controllers", "motions.json"), "utf8"),
    );
    const controllerKeys = Object.keys(motions.animation_controllers);
    assert.equal(controllerKeys.length, 92);
    for (const key of controllerKeys) {
      assert.match(key, /^controller\.animation\.ishiec\.[a-z0-9_]+$/);
    }

    const attachableFiles = fs
      .readdirSync(path.join(RP_DIR, "attachables"))
      .filter((f) => f.endsWith(".json"))
      .sort();
    assert.equal(attachableFiles.length, 55);
  });

  it("gates render_controllers, scale, LOD_D bounds, and strips offscreen-update flags across all 93 entities", () => {
    const entityDir = path.join(RP_DIR, "entity");
    const entityFiles = fs.readdirSync(entityDir).filter((f) => f.endsWith(".json")).sort();
    const rpIdentifiers = new Set();

    for (const file of entityFiles) {
      const parsed = JSON.parse(fs.readFileSync(path.join(entityDir, file), "utf8"));
      const desc = parsed["minecraft:client_entity"].description;
      const scripts = desc.scripts;
      rpIdentifiers.add(desc.identifier);

      assert.equal(desc.identifier.startsWith("minecraft:"), true);
      assert.notEqual(desc.identifier, "minecraft:player");
      assert.notEqual(desc.identifier, "minecraft:wither");
      assert.notEqual(desc.identifier, "minecraft:elder_guardian");
      assert.notEqual(desc.identifier, "minecraft:warden");
      assert.notEqual(desc.identifier, "minecraft:ender_dragon");

      // Zero offscreen-update true flags
      assert.equal(scripts.should_update_bones_and_effects_offscreen, undefined, `${file} offscreen bones flag`);
      assert.equal(scripts.should_update_effects_offscreen, undefined, `${file} offscreen effects flag`);

      // Public variables and initialize
      assert.equal(scripts.variables["variable.ishiec_gone"], "public", file);
      assert.equal(scripts.variables["variable.ishiec_lod"], "public", file);
      assert.equal(
        scripts.initialize[0],
        "v.ishiec_reach = 1; v.ishiec_gone = 0; v.ishiec_lod = 0; v.ishiec_hide_until = 0; v.ishiec_hide_at = 0;",
        file,
      );

      // Extract D and LOD_D and verify exact bounds
      const dMatch = scripts.pre_animation[1].match(/q\.distance_from_camera > (\d+) \* v\.ishiec_reach/);
      assert.ok(dMatch, `${file} missing distance cull D`);
      const D = Number(dMatch[1]);
      const lodMatch = scripts.pre_animation[2].match(
        /^v\.ishiec_lod = v\.ishiec_gone \|\| q\.distance_from_camera > (\d+) \* v\.ishiec_reach;$/,
      );
      assert.ok(lodMatch, `${file} missing v.ishiec_lod expression`);
      const lodD = Number(lodMatch[1]);
      const expectedLodD = Math.min(D, D >= 300 ? 96 : Math.max(24, Math.min(40, Math.round(D * 0.6))));
      assert.equal(lodD, expectedLodD, `${file} LOD_D mismatch`);
      if (D >= 300) {
        assert.ok(lodD <= 96, `${file} large mob LOD_D must be <= 96`);
      } else {
        assert.ok(lodD <= 40, `${file} standard mob LOD_D must be <= 40`);
      }

      // Scale gating on all 93 entities (scale or scaleX/scaleY/scaleZ)
      const hasScale = typeof scripts.scale === "string";
      const hasAxisScales =
        typeof scripts.scaleX === "string" &&
        typeof scripts.scaleY === "string" &&
        typeof scripts.scaleZ === "string";
      assert.ok(hasScale || hasAxisScales, `${file} must gate scale`);
      if (hasScale) {
        assert.match(scripts.scale, /^v\.ishiec_gone \? 0 : /, `${file} scale must gate on v.ishiec_gone`);
      }
      if (hasAxisScales) {
        assert.match(scripts.scaleX, /^v\.ishiec_gone \? 0 : /, `${file} scaleX`);
        assert.match(scripts.scaleY, /^v\.ishiec_gone \? 0 : /, `${file} scaleY`);
        assert.match(scripts.scaleZ, /^v\.ishiec_gone \? 0 : /, `${file} scaleZ`);
      }

      // Render controllers gated on !v.ishiec_gone
      assert.ok(Array.isArray(desc.render_controllers) && desc.render_controllers.length > 0, file);
      for (const rc of desc.render_controllers) {
        assert.equal(typeof rc, "object", `${file} render_controller entry must be object`);
        for (const cond of Object.values(rc)) {
          assert.match(String(cond), /!v\.ishiec_gone/, `${file} render_controller must gate on !v.ishiec_gone`);
        }
      }
    }

    // 1:1 BP/RP 93-entity parity
    assert.deepEqual([...CULLABLE_ENTITY_IDS].sort(), [...rpIdentifiers].sort());
  });

  it("gates all 55 attachables on !(c.owning_entity -> v.ishiec_lod) with zero offscreen-update flags", () => {
    const attDir = path.join(RP_DIR, "attachables");
    const attFiles = fs.readdirSync(attDir).filter((f) => f.endsWith(".json")).sort();
    assert.equal(attFiles.length, 55);

    for (const file of attFiles) {
      const parsed = JSON.parse(fs.readFileSync(path.join(attDir, file), "utf8"));
      const desc = parsed["minecraft:attachable"].description;
      const scripts = desc.scripts || {};
      assert.equal(scripts.should_update_bones_and_effects_offscreen, undefined, file);
      assert.equal(scripts.should_update_effects_offscreen, undefined, file);
      assert.ok(Array.isArray(desc.render_controllers) && desc.render_controllers.length > 0, file);
      for (const rc of desc.render_controllers) {
        assert.equal(typeof rc, "object", `${file} render_controller must be conditional object`);
        for (const cond of Object.values(rc)) {
          assert.match(
            String(cond),
            /!\(c\.owning_entity -> v\.ishiec_lod\)/,
            `${file} attachable RC must gate on !(c.owning_entity -> v.ishiec_lod)`,
          );
        }
      }
    }
  });

  it("uses fresh UUIDs distinct from Lightstep and contains zero residual Lightstep or .bak artifacts", () => {
    const bpManifest = JSON.parse(fs.readFileSync(path.join(BP_DIR, "manifest.json"), "utf8"));
    const rpManifest = JSON.parse(fs.readFileSync(path.join(RP_DIR, "manifest.json"), "utf8"));
    const serverDep = bpManifest.dependencies.find((d) => d.module_name === "@minecraft/server");
    assert.deepEqual(serverDep, { module_name: "@minecraft/server", version: "2.6.0" });
    const ourUuids = [
      bpManifest.header.uuid,
      ...bpManifest.modules.map((m) => m.uuid),
      rpManifest.header.uuid,
      ...rpManifest.modules.map((m) => m.uuid),
    ];
    assert.equal(new Set(ourUuids).size, 4);
    for (const uuid of ourUuids) {
      assert.equal(LIGHTSTEP_FORBIDDEN_UUIDS.has(uuid), false, `UUID ${uuid} collides with Lightstep`);
    }

    for (const file of walkFiles(PACK_ROOT)) {
      assert.equal(file.endsWith(".bak"), false, `forbidden .bak file: ${file}`);
      if (file.endsWith(".png")) {
        continue;
      }
      const text = fs.readFileSync(file, "utf8");
      assert.equal(/tdt_lightstep|tdt_|lightstep/i.test(text), false, `forbidden token in ${file}`);
    }
  });
});

describe("packs/entity-culling BP pure helpers & WallCache", () => {
  it("clamps hide buckets to [5, 80] in steps of 5 and formats lease animation names", () => {
    assert.equal(clampHideBucket(0), 5);
    assert.equal(clampHideBucket(2), 5);
    assert.equal(clampHideBucket(-10), 5);
    assert.equal(clampHideBucket(Number.NaN), 5);
    assert.equal(clampHideBucket(12.6), 15);
    assert.equal(clampHideBucket(82.5), 80);
    assert.equal(clampHideBucket(150), 80);

    assert.equal(getLeaseAnimationName(false), "animation.ishiec.show");
    assert.equal(getLeaseAnimationName(0), "animation.ishiec.show");
    assert.equal(getLeaseAnimationName(2), "animation.ishiec.hide_5");
    assert.equal(getLeaseAnimationName(82.5), "animation.ishiec.hide_80");
    assert.equal(getLeaseAnimationName(150), "animation.ishiec.hide_80");
  });

  it("clamps getBlockFromRay maxDistance to integer >= 1 and computes scalar distances accurately", () => {
    assert.equal(clampRayMaxDistance(0), 1);
    assert.equal(clampRayMaxDistance(0.1), 1);
    assert.equal(clampRayMaxDistance(-5), 1);
    assert.equal(clampRayMaxDistance(Number.NaN), 1);
    assert.equal(clampRayMaxDistance(1.2), 2);
    assert.equal(clampRayMaxDistance(10), 10);

    assert.equal(MAX_WALL_CACHE_ENTRIES, 192);
    assert.equal(SPECTATOR_RECONCILE_TICKS, 40);
    assert.equal(distSq3(1, 2, 3, 4, 6, 3), 25);
    assert.equal(dist3(1, 2, 3, 4, 6, 3), 5);
  });

  it("caps transparent ray penetration at 3 steps and always passes maxDistance >= 1", () => {
    const calls = [];
    const dimTransparent = {
      getBlockFromRay(_origin, _dir, opts) {
        calls.push(opts.maxDistance);
        const step = calls.length;
        return {
          block: {
            typeId: "minecraft:glass",
            location: { x: step * 2, y: 0, z: 0 },
          },
        };
      },
    };
    const budget = { left: 20 };
    const dist = castTransparentRay(dimTransparent, { x: 0, y: 0, z: 0 }, { x: 20, y: 0, z: 0 }, budget);
    assert.equal(dist, Infinity);
    assert.equal(calls.length, MAX_TRANSPARENT_STEPS);
    assert.equal(MAX_TRANSPARENT_STEPS, 3);
    assert.equal(budget.left, 17);
    assert.ok(calls.every((d) => Number.isInteger(d) && d >= 1));

    // Opaque wall stops immediately on first hit
    let opaqueCalls = 0;
    const dimOpaque = {
      getBlockFromRay() {
        opaqueCalls += 1;
        return {
          block: {
            typeId: "minecraft:stone",
            location: { x: 5, y: 0, z: 0 },
          },
        };
      },
    };
    const opaqueDist = castTransparentRay(dimOpaque, { x: 0, y: 0, z: 0 }, { x: 20, y: 0, z: 0 }, { left: 10 });
    assert.equal(opaqueCalls, 1);
    assert.equal(opaqueDist, 5);
    assert.equal(isSeeThroughBlock("minecraft:stone"), false);
    assert.equal(isSeeThroughBlock("minecraft:glass"), true);
  });

  it("keeps adaptive ray budget strictly within [12, 48] and drops under lag", () => {
    assert.equal(MIN_RAYS, 12);
    assert.equal(MAX_RAYS, 48);
    assert.equal(computeNextRayBudget(12, 5.0, true), 12);
    assert.equal(computeNextRayBudget(48, 0.2, false), 48);
    assert.ok(computeNextRayBudget(40, 0.5, true) < 40);
    assert.ok(computeNextRayBudget(40, 2.5, false) < 40);
    assert.ok(computeNextRayBudget(20, 0.5, false) > 20);
  });

  it("reuses back camera spot within thresholds and clamps hold ticks safely", () => {
    assert.equal(
      canReuseBackCameraSpot(
        { x: 0, y: 64, z: 0 },
        { x: 0, y: 0, z: 1 },
        { x: 0.02, y: 64, z: 0.01 },
        { x: 0.01, y: 0, z: 0.9999 },
      ),
      true,
    );
    assert.equal(
      canReuseBackCameraSpot(
        { x: 0, y: 64, z: 0 },
        { x: 0, y: 0, z: 1 },
        { x: 0.2, y: 64, z: 0 },
        { x: 0, y: 0, z: 1 },
      ),
      false,
    );
    assert.equal(
      canReuseBackCameraSpot(
        { x: 0, y: 64, z: 0 },
        { x: 0, y: 0, z: 1 },
        { x: 0, y: 64, z: 0 },
        { x: 1, y: 0, z: 0 },
      ),
      false,
    );

    assert.equal(parseHoldTicks("120"), 120);
    assert.equal(parseHoldTicks(""), 200);
    assert.equal(parseHoldTicks("-50"), 200);
    assert.equal(parseHoldTicks("9999999"), 72000);
  });

  it("short-circuits O(1) with zero work when 0 players are online", () => {
    let called = false;
    const ranEmpty = runIfPlayersOnline([], () => {
      called = true;
    });
    assert.equal(ranEmpty, false);
    assert.equal(called, false);

    const ranActive = runIfPlayersOnline([{ id: "p1" }], () => {
      called = true;
    });
    assert.equal(ranActive, true);
    assert.equal(called, true);
  });

  it("matches Spectator game mode case-insensitively", () => {
    assert.equal(isSpectatorGameMode("Spectator"), true);
    assert.equal(isSpectatorGameMode("spectator"), true);
    assert.equal(isSpectatorGameMode("Survival"), false);
    assert.equal(isSpectatorGameMode("Creative"), false);
    assert.equal(isSpectatorGameMode(undefined), false);
  });

  it("enforces WallCache 192-entry bounded oldest-first eviction and tracks hits/misses", () => {
    const cache = new WallCache();
    cache.at = { x: 0, y: 64, z: 0 };
    cache.slack = 0.7;

    const dim = {
      getBlockFromRay() {
        return {
          block: {
            typeId: "minecraft:stone",
            location: { x: 10, y: 64, z: 0 },
          },
        };
      },
    };
    const budget = { left: 500 };

    // Insert 220 distinct yaw angles -> must cap strictly at 192 entries
    for (let yaw = 0; yaw < 220; yaw++) {
      cache.query(dim, yaw, 0, 100, budget);
    }
    assert.equal(cache.walls.size, MAX_WALL_CACHE_ENTRIES);
    assert.equal(cache.misses, 220);
    assert.equal(cache.hits, 0);

    // Oldest entries (yaw 0..27) were evicted; newest (yaw 28..219) remain
    const firstKey = 0 * 256 + 128;
    const newestKey = 219 * 256 + 128;
    assert.equal(cache.walls.has(firstKey), false, "oldest entry must be evicted");
    assert.equal(cache.walls.has(newestKey), true, "newest entry must remain");

    // Re-querying a retained angle at tick 105 hits cache without consuming ray budget
    const budgetBeforeHit = budget.left;
    cache.query(dim, 219, 0, 105, budget);
    assert.equal(cache.hits, 1);
    assert.equal(budget.left, budgetBeforeHit);
  });
});

describe("packs/entity-culling BP runtime hardening, spectator caching, and /ec:status", () => {
  it("verifies non-frozen excludeTypes, cross-dimension wakeNear, event-cached spectator mode, and /ec:status permissions", async () => {
    const nodeModule = await import("node:module");
    const signals = {
      startup: [],
      worldLoad: [],
      playerBreakBlock: [],
      explosion: [],
      pistonActivate: [],
      playerLeave: [],
      playerGameModeChange: [],
      scriptEventReceive: [],
    };
    const registeredCommands = new Map();
    let intervalFn = null;
    const stateMock = {
      currentTick: 20,
      players: [],
    };

    const recordedExcludeArgs = [];
    const owRayCalls = [];
    const playedAnimations = [];
    const makeDim = (id) => ({
      id,
      getEntities(opts) {
        recordedExcludeArgs.push(opts.excludeTypes);
        return Array.from({ length: 10 }, (_, idx) => ({
          id: `${id}-cow-${idx}`,
          typeId: "minecraft:cow",
          isValid: true,
          location: { x: 15, y: 64, z: 0 },
          getAABB: () => ({ center: { x: 15, y: 64.5, z: 0 }, extent: { x: 0.45, y: 0.7, z: 0.45 } }),
          playAnimation(animName) {
            playedAnimations.push({ id: `${id}-cow-${idx}`, animName });
          },
        }));
      },
      getBlockFromRay(_origin, _dir, _opts) {
        if (id === "minecraft:overworld") {
          owRayCalls.push(stateMock.currentTick);
        }
        return {
          block: {
            typeId: "minecraft:stone",
            location: { x: 5, y: 64, z: 0 },
          },
        };
      },
    });

    const overworld = makeDim("minecraft:overworld");
    const nether = makeDim("minecraft:nether");

    const CommandPermissionLevel = { Any: 0, GameDirectors: 1, Admin: 2, Host: 3, Owner: 4 };
    const CustomCommandStatus = { Success: 0, Failure: 1 };
    const PlayerPermissionLevel = { Visitor: 0, Member: 1, Operator: 2 };

    globalThis.__MOCK_EC_MC_SERVER__ = {
      CommandPermissionLevel,
      CustomCommandStatus,
      PlayerPermissionLevel,
      system: {
        get currentTick() { return stateMock.currentTick; },
        beforeEvents: {
          startup: { subscribe: (fn) => signals.startup.push(fn) },
        },
        afterEvents: {
          scriptEventReceive: { subscribe: (fn) => signals.scriptEventReceive.push(fn) },
        },
        runInterval(fn) {
          intervalFn = fn;
          return 1;
        },
      },
      world: {
        afterEvents: {
          worldLoad: { subscribe: (fn) => signals.worldLoad.push(fn) },
          playerBreakBlock: { subscribe: (fn) => signals.playerBreakBlock.push(fn) },
          explosion: { subscribe: (fn) => signals.explosion.push(fn) },
          pistonActivate: { subscribe: (fn) => signals.pistonActivate.push(fn) },
          playerLeave: { subscribe: (fn) => signals.playerLeave.push(fn) },
          playerGameModeChange: { subscribe: (fn) => signals.playerGameModeChange.push(fn) },
        },
        getPlayers: () => stateMock.players,
      },
    };

    nodeModule.default.registerHooks({
      resolve(specifier, context, nextResolve) {
        if (specifier === "@minecraft/server") {
          return { url: "mock:ec:@minecraft/server", shortCircuit: true };
        }
        return nextResolve(specifier, context);
      },
      load(url, context, nextLoad) {
        if (url === "mock:ec:@minecraft/server") {
          return {
            format: "module",
            shortCircuit: true,
            source: [
              "const m = globalThis.__MOCK_EC_MC_SERVER__;",
              "export const CommandPermissionLevel = m.CommandPermissionLevel;",
              "export const CustomCommandStatus = m.CustomCommandStatus;",
              "export const PlayerPermissionLevel = m.PlayerPermissionLevel;",
              "export const system = m.system;",
              "export const world = m.world;",
            ].join("\n"),
          };
        }
        return nextLoad(url, context);
      },
    });

    await import("../../packs/entity-culling/bp/scripts/main.js");
    for (const fn of signals.startup) {
      fn({
        customCommandRegistry: {
          registerCommand(def, handler) {
            registeredCommands.set(def.name, { def, handler });
          },
        },
      });
    }
    for (const fn of signals.worldLoad) fn();
    assert.ok(intervalFn, "occlusion interval must be registered");

    // Verify /ec:status command registration & permission gating
    const statusCmd = registeredCommands.get("ec:status");
    assert.ok(statusCmd, "/ec:status must be registered during startup");
    assert.equal(statusCmd.def.permissionLevel, CommandPermissionLevel.GameDirectors);
    assert.equal(statusCmd.def.cheatsRequired, false);

    const nonOpResult = statusCmd.handler({
      sourceEntity: {
        isValid: true,
        playerPermissionLevel: PlayerPermissionLevel.Member,
        commandPermissionLevel: CommandPermissionLevel.Any,
      },
    });
    assert.equal(nonOpResult.status, CustomCommandStatus.Failure);

    const invalidPlayerResult = statusCmd.handler({
      sourceEntity: {
        isValid: false,
        playerPermissionLevel: PlayerPermissionLevel.Operator,
      },
    });
    assert.equal(invalidPlayerResult.status, CustomCommandStatus.Failure);

    let getGameModeCalls = 0;
    const player = {
      id: "ec-p1",
      isValid: true,
      dimension: overworld,
      getHeadLocation: () => ({ x: 0, y: 65, z: 0 }),
      getViewDirection: () => ({ x: 1, y: 0, z: 0 }),
      getGameMode: () => {
        getGameModeCalls += 1;
        return "Survival";
      },
    };
    stateMock.players = [player];

    // Tick 20 triggers gatherMobs (now + turn % 20 === 0); tick 21 finishes evaluating remaining mobs
    intervalFn();
    assert.ok(recordedExcludeArgs.length >= 1, "gatherMobs must call getEntities");
    assert.equal(Object.isFrozen(recordedExcludeArgs[0]), false, "excludeTypes must NOT be frozen");

    stateMock.currentTick = 21;
    intervalFn();

    // Advance 1 tick so all mobs are on grace/cooldown and cached walls are fresh (now - cached.at < 40)
    stateMock.currentTick = 22;
    const raysBeforeNetherBreak = owRayCalls.length;

    // Block break at same coordinates in NETHER must NOT invalidate Overworld player's wall cache
    for (const fn of signals.playerBreakBlock) {
      fn({ dimension: nether, block: { dimension: nether, location: { x: 5, y: 64, z: 0 } } });
    }
    intervalFn();
    assert.equal(
      owRayCalls.length,
      raysBeforeNetherBreak,
      "cross-dimension block break must NOT invalidate Overworld wall cache",
    );

    // Block break at same coordinates in OVERWORLD MUST invalidate wall cache and trigger fresh rays
    stateMock.currentTick = 23;
    for (const fn of signals.playerBreakBlock) {
      fn({ dimension: overworld, block: { dimension: overworld, location: { x: 5, y: 64, z: 0 } } });
    }
    intervalFn();
    assert.ok(
      owRayCalls.length > raysBeforeNetherBreak,
      "same-dimension block break must invalidate Overworld wall cache",
    );

    // Advance several ticks (24..35) so occluded mobs get culled; getGameMode() must remain cached (called only once on init)
    for (let t = 24; t <= 35; t++) {
      stateMock.currentTick = t;
      intervalFn();
    }
    assert.equal(
      getGameModeCalls,
      1,
      "event-cached spectator check must not call player.getGameMode() at 20 Hz",
    );
    assert.ok(
      playedAnimations.some((a) => a.animName.startsWith("animation.ishiec.hide_")),
      "occluded mobs should have been culled before spectator switch",
    );

    // Verify /ec:status succeeds for Op player and server console with live telemetry
    const opResult = statusCmd.handler({
      sourceEntity: {
        isValid: true,
        playerPermissionLevel: PlayerPermissionLevel.Operator,
      },
    });
    assert.equal(opResult.status, CustomCommandStatus.Success);
    assert.match(opResult.message, /Rays:.*\d+\u00a77\/\[12\.\.48\]/);
    assert.match(opResult.message, /Culled:/);
    assert.match(opResult.message, /Cache:.*\d+%/);

    const consoleResult = statusCmd.handler({ sourceEntity: undefined });
    assert.equal(consoleResult.status, CustomCommandStatus.Success);
    assert.match(consoleResult.message, /Rays:/);

    // Switching to Spectator via playerGameModeChange must immediately un-cull without polling getGameMode()
    playedAnimations.length = 0;
    for (const fn of signals.playerGameModeChange) {
      fn({ player, fromGameMode: "Survival", toGameMode: "Spectator" });
    }
    assert.equal(getGameModeCalls, 1, "playerGameModeChange must update cache without extra getGameMode() call");
    assert.ok(
      playedAnimations.some((a) => a.animName === "animation.ishiec.show"),
      "switching to Spectator must immediately un-cull hidden mobs",
    );
  });

  it("resets idle window accounting on 0-player ticks so rays stays at INITIAL_RAYS on join and updates after 40 active ticks", async () => {
    const { OcclusionEngine } = await import(
      "../../packs/entity-culling/bp/scripts/runtime/cullingEngine.js"
    );
    const mock = globalThis.__MOCK_EC_MC_SERVER__;
    let idleIntervalFn = null;
    let tick = 1;
    let players = [];

    mock.system.runInterval = (fn) => {
      idleIntervalFn = fn;
      return 2;
    };
    Object.defineProperty(mock.system, "currentTick", {
      get: () => tick,
      configurable: true,
    });
    mock.world.getPlayers = () => players;

    const origDateNow = Date.now;
    let fakeNow = 100000;
    Date.now = () => fakeNow;

    try {
      const engine = new OcclusionEngine();
      engine.start();
      assert.ok(idleIntervalFn, "engine.start() must register tick interval");
      assert.equal(engine.rays, INITIAL_RAYS);
      assert.equal(engine.windowTicks, 0);

      // Simulate 0-player idle ticks across a multi-second gap
      players = [];
      for (let t = 1; t < 40; t++) {
        tick = t;
        fakeNow += 500;
        idleIntervalFn();
      }
      assert.equal(engine.rays, INITIAL_RAYS);
      assert.equal(engine.since, 0);
      assert.equal(engine.spent, 0);
      assert.equal(engine.windowTicks, 0);

      // Player joins after a 15-second idle gap on tick 40 (multiple of 40)
      fakeNow += 15000;
      const idleDim = {
        id: "minecraft:overworld",
        getEntities: () => [],
        getBlockFromRay: () => undefined,
      };
      players = [
        {
          id: "ec-idle-p1",
          isValid: true,
          dimension: idleDim,
          getHeadLocation: () => ({ x: 0, y: 65, z: 0 }),
          getViewDirection: () => ({ x: 1, y: 0, z: 0 }),
          getGameMode: () => "Survival",
        },
      ];

      // Active tick 1 (tick 40): rays must stay at INITIAL_RAYS (neither falsely drop nor spike)
      tick = 40;
      idleIntervalFn();
      assert.equal(engine.rays, INITIAL_RAYS, "rays must stay at INITIAL_RAYS on tick 1 after idle gap");
      assert.equal(engine.windowTicks, 1);

      // Active ticks 2..39 (normal 50ms/tick): rays must remain unchanged until 40 active ticks complete
      for (let i = 2; i < 40; i++) {
        tick += 1;
        fakeNow += 50;
        idleIntervalFn();
      }
      assert.equal(engine.rays, INITIAL_RAYS, "rays must remain at INITIAL_RAYS before 40 active ticks");
      assert.equal(engine.windowTicks, 39);

      // Active tick 40: full 40-tick window completes -> computeNextRayBudget updates rays and resets windowTicks
      tick += 1;
      fakeNow += 50;
      idleIntervalFn();
      assert.ok(engine.rays > INITIAL_RAYS, "rays must update normally once 40 healthy active ticks complete");
      assert.equal(engine.windowTicks, 0);
    } finally {
      Date.now = origDateNow;
    }
  });
});
