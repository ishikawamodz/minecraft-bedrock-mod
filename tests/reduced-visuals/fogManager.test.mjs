import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  DIMENSION_FOG_MAP,
  FOG_USER_ID,
  applyClearerFog,
  createFogManager,
  resolveFogForDimension,
} from "../../packs/reduced-visuals/bp/scripts/modules/fogManager.js";

describe("reduced-visuals fogManager pure helpers & event-driven lifecycle", () => {
  it("maps Overworld, Nether, and The End to custom ishirv:* fogs and returns null for unknown/custom dimensions", () => {
    assert.equal(FOG_USER_ID, "ishirv_clear_fog");
    assert.equal(resolveFogForDimension("minecraft:overworld"), "ishirv:clearer_overworld");
    assert.equal(resolveFogForDimension("minecraft:nether"), "ishirv:clearer_nether");
    assert.equal(resolveFogForDimension("minecraft:the_end"), "ishirv:clearer_end");
    assert.equal(resolveFogForDimension("custom:aether"), null);
    assert.equal(resolveFogForDimension(""), null);
    assert.equal(resolveFogForDimension(undefined), null);
    assert.equal(resolveFogForDimension(null), null);
    assert.equal(resolveFogForDimension("toString"), null);
    assert.deepEqual(Object.keys(DIMENSION_FOG_MAP).sort(), [
      "minecraft:nether",
      "minecraft:overworld",
      "minecraft:the_end",
    ]);
  });

  it("runs remove before push for known dimensions and only remove for unknown dimensions", () => {
    const commands = [];
    const player = {
      isValid: true,
      runCommand(cmd) {
        commands.push(cmd);
      },
    };

    applyClearerFog(player, "minecraft:overworld");
    assert.deepEqual(commands, [
      "fog @s remove ishirv_clear_fog",
      'fog @s push "ishirv:clearer_overworld" ishirv_clear_fog',
    ]);

    commands.length = 0;
    applyClearerFog(player, "minecraft:nether");
    assert.deepEqual(commands, [
      "fog @s remove ishirv_clear_fog",
      'fog @s push "ishirv:clearer_nether" ishirv_clear_fog',
    ]);

    commands.length = 0;
    applyClearerFog(player, "minecraft:the_end");
    assert.deepEqual(commands, [
      "fog @s remove ishirv_clear_fog",
      'fog @s push "ishirv:clearer_end" ishirv_clear_fog',
    ]);

    commands.length = 0;
    applyClearerFog(player, "custom:void");
    assert.deepEqual(commands, ["fog @s remove ishirv_clear_fog"]);
  });

  it("still pushes fog cleanly when remove throws (fresh player with empty fog stack)", () => {
    const commands = [];
    const player = {
      isValid: true,
      runCommand(cmd) {
        commands.push(cmd);
        if (cmd.startsWith("fog @s remove")) {
          throw new Error("No fog entry with user-provided id");
        }
      },
    };

    assert.doesNotThrow(() => applyClearerFog(player, "minecraft:overworld"));
    assert.deepEqual(commands, [
      "fog @s remove ishirv_clear_fog",
      'fog @s push "ishirv:clearer_overworld" ishirv_clear_fog',
    ]);
  });

  it("is a strict no-op for invalid, null, or undefined players", () => {
    let called = false;
    const invalidPlayer = {
      isValid: false,
      runCommand() {
        called = true;
      },
    };

    applyClearerFog(invalidPlayer, "minecraft:overworld");
    applyClearerFog(null, "minecraft:overworld");
    applyClearerFog(undefined, "minecraft:nether");
    assert.equal(called, false);
  });

  it("wires worldLoad (/reload), playerSpawn, and playerDimensionChange via system.run with zero polling intervals", () => {
    let spawnCb = null;
    let dimCb = null;
    let intervalCalls = 0;
    const deferred = [];

    const p1Commands = [];
    const p1 = {
      isValid: true,
      dimension: { id: "minecraft:overworld" },
      runCommand(cmd) {
        p1Commands.push(cmd);
      },
    };

    const mc = {
      system: {
        run(fn) {
          deferred.push(fn);
          return deferred.length;
        },
        runInterval() {
          intervalCalls += 1;
          return 1;
        },
      },
      world: {
        getAllPlayers: () => [p1],
        afterEvents: {
          playerSpawn: {
            subscribe(cb) {
              spawnCb = cb;
            },
            unsubscribe(cb) {
              if (spawnCb === cb) spawnCb = null;
            },
          },
          playerDimensionChange: {
            subscribe(cb) {
              dimCb = cb;
            },
            unsubscribe(cb) {
              if (dimCb === cb) dimCb = null;
            },
          },
        },
      },
    };

    const mgr = createFogManager(mc);
    mgr.start();

    assert.equal(intervalCalls, 0, "fogManager must NEVER register a polling interval");
    assert.equal(typeof spawnCb, "function");
    assert.equal(typeof dimCb, "function");
    assert.equal(deferred.length, 1, "start() must defer applying to online players via system.run");

    // Flush worldLoad deferred callback (/reload support)
    deferred.shift()();
    assert.deepEqual(p1Commands, [
      "fog @s remove ishirv_clear_fog",
      'fog @s push "ishirv:clearer_overworld" ishirv_clear_fog',
    ]);

    // Trigger playerSpawn
    p1Commands.length = 0;
    p1.dimension = { id: "minecraft:the_end" };
    spawnCb({ player: p1 });
    assert.equal(p1Commands.length, 0, "playerSpawn must defer via system.run");
    deferred.shift()();
    assert.deepEqual(p1Commands, [
      "fog @s remove ishirv_clear_fog",
      'fog @s push "ishirv:clearer_end" ishirv_clear_fog',
    ]);

    // Trigger playerDimensionChange
    p1Commands.length = 0;
    dimCb({ player: p1, toDimension: { id: "minecraft:nether" } });
    assert.equal(p1Commands.length, 0, "playerDimensionChange must defer via system.run");
    deferred.shift()();
    assert.deepEqual(p1Commands, [
      "fog @s remove ishirv_clear_fog",
      'fog @s push "ishirv:clearer_nether" ishirv_clear_fog',
    ]);

    // Clean stop unsubscribes handlers
    mgr.stop();
    assert.equal(spawnCb, null);
    assert.equal(dimCb, null);
  });
});
