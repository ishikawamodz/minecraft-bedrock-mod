import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  ATLAS_HEIGHT,
  ATLAS_WIDTH,
  DELTA_PARTICLE_ID,
  GLYPH_ADVANCE_PX,
  MAX_DELTA_VALUE,
  MAX_POPUPS_PER_TICK,
  MIN_HEALTH_DELTA,
  POPUP_MAX_DISTANCE,
  ROW_HEIGHT,
  UV_WINDOW_WIDTH,
  buildDeltaPopupChars,
  computeHealthDelta,
  computePopupMotion,
  computePopupOrigin,
  shouldEmitDeltaPopup,
} from "../../packs/heartbar/bp/scripts/core/deltaPopupLogic.js";

describe("deltaPopupLogic", () => {
  it("exports expected delta popup constants", () => {
    assert.equal(DELTA_PARTICLE_ID, "ishihb:health_delta");
    assert.equal(POPUP_MAX_DISTANCE, 32);
    assert.equal(MAX_POPUPS_PER_TICK, 12);
    assert.equal(MIN_HEALTH_DELTA, 0.5);
    assert.equal(MAX_DELTA_VALUE, 9999);
    assert.equal(ATLAS_WIDTH, 128);
    assert.equal(ATLAS_HEIGHT, 384);
    assert.equal(UV_WINDOW_WIDTH, 64);
    assert.equal(ROW_HEIGHT, 16);
    assert.equal(GLYPH_ADVANCE_PX, 8);
  });

  it("classifies damage and heal transitions while filtering noise, respawn resets, and clamping >9999", () => {
    assert.deepEqual(computeHealthDelta(20, 19), { kind: "damage", amount: 1 });
    assert.deepEqual(computeHealthDelta(20, 8), { kind: "damage", amount: 12 });
    assert.deepEqual(computeHealthDelta(4, 0), { kind: "damage", amount: 4 });
    assert.deepEqual(computeHealthDelta(10, 11), { kind: "heal", amount: 1 });
    assert.deepEqual(computeHealthDelta(10, 14), { kind: "heal", amount: 4 });

    assert.deepEqual(computeHealthDelta(10, 9.5), { kind: "damage", amount: 1 });
    assert.deepEqual(computeHealthDelta(10, 10.5), { kind: "heal", amount: 1 });

    assert.equal(computeHealthDelta(10, 10.49), null);
    assert.equal(computeHealthDelta(10, 9.51), null);
    assert.equal(computeHealthDelta(10, 10), null);

    assert.equal(computeHealthDelta(0, 20), null);
    assert.equal(computeHealthDelta(-2, 20), null);

    assert.deepEqual(computeHealthDelta(25000, 100), { kind: "damage", amount: 9999 });
    assert.deepEqual(computeHealthDelta(1, 25000), { kind: "heal", amount: 9999 });

    assert.equal(computeHealthDelta(Number.NaN, 10), null);
    assert.equal(computeHealthDelta(10, Number.POSITIVE_INFINITY), null);
  });

  it("clamps overkill damage, overheal, lethal <0.5 HP blows, and Health Boost expiry to effective HP gained/lost", () => {
    // Overkill damage clamps to actual remaining HP
    assert.deepEqual(computeHealthDelta(8, -3, 8), { kind: "damage", amount: 8 });
    assert.deepEqual(computeHealthDelta(8, -3), { kind: "damage", amount: 8 });
    assert.deepEqual(computeHealthDelta(8, -3, 20), { kind: "damage", amount: 8 });
    // Lethal blow on living <0.5 HP mob (displayed as 1/max) preserves -1
    assert.deepEqual(computeHealthDelta(0.3, -4.7, 10), { kind: "damage", amount: 1 });
    assert.deepEqual(computeHealthDelta(0.2, 0, 20), { kind: "damage", amount: 1 });

    // Overheal & full-HP displayed gain alignment
    assert.deepEqual(computeHealthDelta(18, 21, 20), { kind: "heal", amount: 2 });
    assert.deepEqual(computeHealthDelta(18, 20, 20), { kind: "heal", amount: 2 });
    assert.deepEqual(computeHealthDelta(17.4, 20, 20), { kind: "heal", amount: 2 });
    assert.deepEqual(computeHealthDelta(17.4, 20.4, 20), { kind: "heal", amount: 2 });
    assert.equal(computeHealthDelta(20, 24, 20), null);

    // Already-dead, respawn, and Health Boost expiration emit nothing
    assert.equal(computeHealthDelta(-1, -5, 20), null);
    assert.equal(computeHealthDelta(-3, 20, 20), null);
    assert.equal(computeHealthDelta(24, 20, 20), null);
  });

  it("builds exact integer, non-overlapping UV slots strictly inside [16, 48] for all popup lengths 2..5", () => {
    const cases = [
      { kind: "damage", amount: 1, expectedChars: ["-", "1"], expectedRows: [10, 1] },
      { kind: "damage", amount: 12, expectedChars: ["-", "1", "2"], expectedRows: [10, 1, 2] },
      { kind: "heal", amount: 123, expectedChars: ["+", "1", "2", "3"], expectedRows: [23, 13, 14, 15] },
      {
        kind: "damage",
        amount: 9999,
        expectedChars: ["-", "9", "9", "9", "9"],
        expectedRows: [10, 9, 9, 9, 9],
      },
      {
        kind: "heal",
        amount: 1050,
        expectedChars: ["+", "1", "0", "5", "0"],
        expectedRows: [23, 13, 12, 17, 12],
      },
    ];

    for (const tc of cases) {
      const slots = buildDeltaPopupChars(tc.kind, tc.amount);
      assert.deepEqual(
        slots.map((s) => s.char),
        tc.expectedChars,
      );
      assert.deepEqual(
        slots.map((s) => s.row),
        tc.expectedRows,
      );

      let prevScreenEnd = Number.NEGATIVE_INFINITY;
      for (const slot of slots) {
        assert.equal(Number.isInteger(slot.u), true, `expected integer u for ${tc.amount}, got ${slot.u}`);
        assert.ok(slot.u >= 16 && slot.u <= 48, `u out of [16, 48]: ${slot.u}`);
        assert.ok(slot.u >= 0 && slot.u + UV_WINDOW_WIDTH <= ATLAS_WIDTH, `u out of bounds: ${slot.u}`);
        assert.ok(slot.v >= 0 && slot.v + ROW_HEIGHT <= ATLAS_HEIGHT, `v out of bounds: ${slot.v}`);
        assert.equal(slot.v, slot.row * ROW_HEIGHT);

        // 5x7 Mojangles glyph + outline occupies atlas x = [60, 67), so screen x = [60 - u, 67 - u)
        const screenStart = 60 - slot.u;
        const screenEnd = 67 - slot.u;
        assert.ok(screenStart >= 12 && screenEnd <= 51, `screen span [${screenStart}, ${screenEnd}) out of bounds`);
        assert.ok(
          screenStart > prevScreenEnd,
          `overlapping glyph columns: prev end ${prevScreenEnd} >= next start ${screenStart}`,
        );
        prevScreenEnd = screenEnd;
      }
    }

    assert.deepEqual(buildDeltaPopupChars("damage", 0), []);
    assert.deepEqual(buildDeltaPopupChars("heal", Number.NaN), []);
  });

  it("computes low-gravity hover/float motion vectors and player vs mob horizontal offsets", () => {
    const dmgMob = computePopupMotion("damage", 0, false);
    const dmgPlayer = computePopupMotion("damage", 0, true);
    const healMob = computePopupMotion("heal", 0.25, false);
    const healPlayer = computePopupMotion("heal", 0.25, true);

    assert.equal(dmgMob.vy, 1.45);
    assert.equal(dmgMob.ay, -0.8);
    assert.ok(Math.abs(Math.hypot(dmgMob.vx, dmgMob.vz) - 0.45) < 1e-9);
    assert.ok(Math.abs(Math.hypot(dmgMob.ox, dmgMob.oz) - 0.4) < 1e-9);
    assert.ok(Math.abs(Math.hypot(dmgPlayer.ox, dmgPlayer.oz) - 0.5) < 1e-9);

    assert.equal(healMob.vy, 1.15);
    assert.equal(healMob.ay, 0.0);
    assert.ok(Math.abs(Math.hypot(healMob.vx, healMob.vz) - 0.18) < 1e-9);
    assert.ok(Math.abs(Math.hypot(healMob.ox, healMob.oz) - 0.35) < 1e-9);
    assert.ok(Math.abs(Math.hypot(healPlayer.ox, healPlayer.oz) - 0.5) < 1e-9);

    assert.deepEqual(computePopupMotion("damage", 0.37, false), computePopupMotion("damage", 0.37, false));
  });

  it("computes above-head popup origin for mobs, players, Ghast (4.1), Ender Dragon (4.5), and clamps to maxY", () => {
    // Player head + 0.10
    const playerOrigin = computePopupOrigin({
      typeId: "minecraft:player",
      location: { x: 10, y: 64, z: -5 },
      headLocation: { x: 10, y: 65.62, z: -5 },
      ox: 0.5,
      oz: -0.1,
      isPlayer: true,
    });
    assert.ok(Math.abs(playerOrigin.x - 10.5) < 1e-9);
    assert.ok(Math.abs(playerOrigin.z - -5.1) < 1e-9);
    assert.ok(Math.abs(playerOrigin.y - (64 + 1.62 + 0.1)) < 1e-9);

    // Regular mob head + 0.25
    const mobOrigin = computePopupOrigin({
      typeId: "minecraft:zombie",
      location: { x: 0, y: 70, z: 0 },
      headLocation: { x: 0, y: 71.62, z: 0 },
      isPlayer: false,
    });
    assert.ok(Math.abs(mobOrigin.y - (70 + 1.62 + 0.25)) < 1e-9);

    // Ghast uses 4.1 boss height + 0.25 = 4.35
    const ghastOrigin = computePopupOrigin({
      typeId: "minecraft:ghast",
      location: { x: 0, y: 80, z: 0 },
      headLocation: { x: 0, y: 82, z: 0 },
      isPlayer: false,
    });
    assert.ok(Math.abs(ghastOrigin.y - 84.35) < 1e-9);

    // Ender Dragon uses 4.5 boss height + 0.25 = 4.75
    const dragonOrigin = computePopupOrigin({
      typeId: "minecraft:ender_dragon",
      location: { x: 0, y: 100, z: 0 },
      headLocation: { x: 0, y: 101, z: 0 },
      isPlayer: false,
    });
    assert.ok(Math.abs(dragonOrigin.y - 104.75) < 1e-9);

    // Missing headLocation falls back to 1.0 + 0.25
    const fallbackOrigin = computePopupOrigin({
      typeId: "minecraft:cow",
      location: { x: 0, y: 70, z: 0 },
      headLocation: undefined,
      isPlayer: false,
    });
    assert.ok(Math.abs(fallbackOrigin.y - 71.25) < 1e-9);

    // maxY clamping
    const ceilingOrigin = computePopupOrigin({
      typeId: "minecraft:zombie",
      location: { x: 0, y: 319.5, z: 0 },
      headLocation: { x: 0, y: 321.12, z: 0 },
      isPlayer: false,
      maxY: 320,
    });
    assert.ok(Math.abs(ceilingOrigin.y - 319.9) < 1e-9);
  });

  it("strictly suppresses popups on crouching players, invisible entities, spectators, excluded types, and >32 blocks", () => {
    assert.equal(
      shouldEmitDeltaPopup({
        typeId: "minecraft:player",
        isSneaking: true,
        isInvisible: false,
        isSpectator: false,
        nearestPlayerDistSq: 0,
      }),
      false,
    );

    assert.equal(
      shouldEmitDeltaPopup({
        typeId: "minecraft:player",
        isSneaking: false,
        isInvisible: true,
        isSpectator: false,
        nearestPlayerDistSq: 0,
      }),
      false,
    );

    assert.equal(
      shouldEmitDeltaPopup({
        typeId: "minecraft:player",
        isSneaking: false,
        isInvisible: false,
        isSpectator: true,
        nearestPlayerDistSq: 0,
      }),
      false,
    );

    assert.equal(
      shouldEmitDeltaPopup({
        typeId: "minecraft:player",
        isSneaking: false,
        isInvisible: false,
        isSpectator: false,
        nearestPlayerDistSq: 0,
      }),
      true,
    );
    assert.equal(
      shouldEmitDeltaPopup({
        typeId: "minecraft:player",
        isSneaking: false,
        isInvisible: false,
        isSpectator: false,
        nearestPlayerDistSq: 32.0 * 32.0,
      }),
      true,
    );
    assert.equal(
      shouldEmitDeltaPopup({
        typeId: "minecraft:player",
        isSneaking: false,
        isInvisible: false,
        isSpectator: false,
        nearestPlayerDistSq: 32.01 * 32.01,
      }),
      false,
    );

    assert.equal(
      shouldEmitDeltaPopup({
        typeId: "minecraft:zombie",
        isInvisible: true,
        nearestPlayerDistSq: 16,
      }),
      false,
    );

    assert.equal(
      shouldEmitDeltaPopup({
        typeId: "minecraft:zombie",
        isInvisible: false,
        nearestPlayerDistSq: 32.0 * 32.0,
      }),
      true,
    );
    assert.equal(
      shouldEmitDeltaPopup({
        typeId: "minecraft:zombie",
        isInvisible: false,
        nearestPlayerDistSq: 32.01 * 32.01,
      }),
      false,
    );

    for (const typeId of [
      "minecraft:armor_stand",
      "minecraft:boat",
      "minecraft:minecart",
      "minecraft:item",
      "minecraft:arrow",
      "ishihb:health_billboard",
    ]) {
        assert.equal(
          shouldEmitDeltaPopup({
            typeId,
            isInvisible: false,
            nearestPlayerDistSq: 4,
          }),
          false,
          `expected ${typeId} to never emit delta popups`,
        );
      }

      // Inanimate companion entities & verified Villager News 1.1 ghost entities must never emit delta popups
      assert.equal(
        shouldEmitDeltaPopup({
          typeId: "oreville_vn:villager",
          isInvisible: false,
          isInanimate: true,
          nearestPlayerDistSq: 4,
        }),
        false,
      );
      assert.equal(
        shouldEmitDeltaPopup({
          typeId: "oreville_vn:ulaaut",
          isInvisible: false,
          isInanimate: false,
          nearestPlayerDistSq: 4,
        }),
        false,
      );
      assert.equal(
        shouldEmitDeltaPopup({
          typeId: "oreville_vn:xvahmf",
          isInvisible: false,
          isInanimate: false,
          nearestPlayerDistSq: 4,
        }),
        false,
      );
      assert.equal(
        shouldEmitDeltaPopup({
          typeId: "minecraft:villager",
          isInvisible: false,
          isInanimate: false,
          nearestPlayerDistSq: 4,
        }),
        true,
      );
      assert.equal(
        shouldEmitDeltaPopup({
          typeId: "minecraft:villager_v2",
          isInvisible: false,
          isInanimate: false,
          nearestPlayerDistSq: 4,
        }),
        true,
      );
    });
  });
