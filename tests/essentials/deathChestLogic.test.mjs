import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  chooseChestLayout,
  clampDeathY,
  findChestPlacement,
  isReplaceableBlockType,
} from "../../packs/essentials/bp/scripts/logic/deathChestLogic.js";
import {
  NETHER_ID,
  OVERWORLD_ID,
  THE_END_ID,
} from "../../packs/essentials/bp/scripts/logic/homeLogic.js";

describe("essentials/deathChestLogic", () => {
  it("computes single, double, and >54 overflow layouts accurately", () => {
    assert.deepEqual(chooseChestLayout(0), { kind: "none", chests: 0, capacity: 0, overflow: 0 });
    assert.deepEqual(chooseChestLayout(1), { kind: "single", chests: 1, capacity: 27, overflow: 0 });
    assert.deepEqual(chooseChestLayout(27), { kind: "single", chests: 1, capacity: 27, overflow: 0 });
    assert.deepEqual(chooseChestLayout(28), { kind: "double", chests: 2, capacity: 54, overflow: 0 });
    assert.deepEqual(chooseChestLayout(54), { kind: "double", chests: 2, capacity: 54, overflow: 0 });
    assert.deepEqual(chooseChestLayout(60), { kind: "double", chests: 2, capacity: 54, overflow: 6 });
  });

  it("clamps Y coordinates inside dimension height bounds including void deaths", () => {
    assert.equal(clampDeathY(-80, OVERWORLD_ID), -63);
    assert.equal(clampDeathY(400, OVERWORLD_ID), 319);
    assert.equal(clampDeathY(64.9, OVERWORLD_ID), 64);

    assert.equal(clampDeathY(-10, NETHER_ID), 1);
    assert.equal(clampDeathY(140, NETHER_ID), 127);

    assert.equal(clampDeathY(-50, THE_END_ID), 1);
    assert.equal(clampDeathY(300, THE_END_ID), 255);
  });

  it("whitelists strictly safe replaceable blocks and protects solid/container blocks", () => {
    assert.equal(isReplaceableBlockType("minecraft:air"), true);
    assert.equal(isReplaceableBlockType("minecraft:water"), true);
    assert.equal(isReplaceableBlockType("minecraft:snow_layer"), true);
    assert.equal(isReplaceableBlockType("minecraft:short_grass"), true);
    assert.equal(isReplaceableBlockType("minecraft:light_block_14"), true);

    assert.equal(isReplaceableBlockType("minecraft:bedrock"), false);
    assert.equal(isReplaceableBlockType("minecraft:obsidian"), false);
    assert.equal(isReplaceableBlockType("minecraft:chest"), false);
    assert.equal(isReplaceableBlockType("minecraft:mob_spawner"), false);
    assert.equal(isReplaceableBlockType("minecraft:stone"), false);
    assert.equal(isReplaceableBlockType("minecraft:lava"), false);
  });

  it("finds center-first single and adjacent double chest spots and rejects fully blocked areas", () => {
    const allOpen = () => true;
    const single = findChestPlacement({ x: 10.7, y: 64.2, z: -5.1 }, OVERWORLD_ID, 1, allOpen);
    assert.equal(single.ok, true);
    assert.deepEqual(single.positions, [{ x: 10, y: 64, z: -6 }]);

    const dbl = findChestPlacement({ x: 10, y: 64, z: -6 }, OVERWORLD_ID, 2, allOpen);
    assert.equal(dbl.ok, true);
    assert.equal(dbl.downgradedToSingle, false);
    assert.equal(dbl.positions.length, 2);
    // Adjacent horizontally at same Y
    assert.equal(dbl.positions[0].y, dbl.positions[1].y);
    const manhattan =
      Math.abs(dbl.positions[0].x - dbl.positions[1].x) +
      Math.abs(dbl.positions[0].z - dbl.positions[1].z);
    assert.equal(manhattan, 1);

    // Only 1 isolated open block -> downgrades double request to single without overwriting walls
    const onlyOneSpot = (x, y, z) => x === 10 && y === 65 && z === -6;
    const downgraded = findChestPlacement({ x: 10, y: 64, z: -6 }, OVERWORLD_ID, 2, onlyOneSpot);
    assert.equal(downgraded.ok, true);
    assert.equal(downgraded.downgradedToSingle, true);
    assert.deepEqual(downgraded.positions, [{ x: 10, y: 65, z: -6 }]);

    // Completely blocked -> non-destructive refusal
    const blocked = findChestPlacement({ x: 10, y: 64, z: -6 }, OVERWORLD_ID, 1, () => false);
    assert.equal(blocked.ok, false);
    assert.deepEqual(blocked.positions, []);
  });

  it("skips candidate spots blocked by an adjacent-chest predicate", () => {
    const existingChests = new Set(["11,64,-6"]);
    const isSafeSpot = (x, y, z) => {
      if (existingChests.has(`${x},${y},${z}`)) {
        return false;
      }
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        if (existingChests.has(`${x + dx},${y},${z + dz}`)) {
          return false;
        }
      }
      return true;
    };

    // Origin (10,64,-6) is horizontally adjacent to existing chest at (11,64,-6), so it must be skipped
    const single = findChestPlacement({ x: 10, y: 64, z: -6 }, OVERWORLD_ID, 1, isSafeSpot);
    assert.equal(single.ok, true);
    assert.equal(single.positions.length, 1);
    assert.notDeepEqual(single.positions[0], { x: 10, y: 64, z: -6 });
    assert.equal(isSafeSpot(single.positions[0].x, single.positions[0].y, single.positions[0].z), true);

    const dbl = findChestPlacement({ x: 10, y: 64, z: -6 }, OVERWORLD_ID, 2, isSafeSpot);
    assert.equal(dbl.ok, true);
    assert.equal(dbl.positions.length, 2);
    for (const pos of dbl.positions) {
      assert.equal(isSafeSpot(pos.x, pos.y, pos.z), true);
    }
  });
});
