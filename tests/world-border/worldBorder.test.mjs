import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { validatePngFile } from "../../tools/checks/xref.mjs";
import {
  DEFAULT_WORLD_BORDER_CONFIG,
  PACK_VERSION,
  createDefaultConfig,
} from "../../packs/world-border/bp/scripts/config.js";
import {
  NETHER_ID,
  OVERWORLD_ID,
  THE_END_ID,
  WB_DIMENSION_ENUM,
  WB_HELP_TOPICS,
  computeBorderWallPoints,
  computeClampedPosition,
  computeEffectiveClampInset,
  computeLinkedNetherCenter,
  computeLinkedNetherDiameter,
  deserializeBorderOverrides,
  evaluateBorderPosition,
  evaluateDimensionChangeArrival,
  isBorderExemptMode,
  isFacingOutwardNearBorder,
  isSafeStandingColumn,
  isValidLastSafeLocation,
  normalizeDimensionArg,
  offsetLocationByBlockFace,
  parseWholeNumberInput,
  projectPortalArrivalLocation,
  scanNetherSafeLanding,
  serializeBorderOverrides,
  shouldCancelFallGraceDamage,
  validateCenterCoordInput,
  validateRadiusInput,
} from "../../packs/world-border/bp/scripts/core/borderMath.js";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const BP_DIR = path.join(REPO_ROOT, "packs", "world-border", "bp");
const RP_DIR = path.join(REPO_ROOT, "packs", "world-border", "rp");

function collectTextFiles(dir) {
  const out = [];
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...collectTextFiles(full));
    } else if (/\.(js|mjs|json|lang)$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

describe("world-border — default config & pure border math", () => {
  it("exposes exact Java-faithful 8:1 default dimensions and (0, 0) center", () => {
    const cfg = DEFAULT_WORLD_BORDER_CONFIG;
    assert.deepEqual(cfg.dimensions[OVERWORLD_ID], {
      enabled: true,
      diameter: 24000,
      center: { x: 0, z: 0 },
    });
    assert.deepEqual(cfg.dimensions[NETHER_ID], {
      enabled: true,
      diameter: 3000,
      center: { x: 0, z: 0 },
    });
    assert.deepEqual(cfg.dimensions[THE_END_ID], {
      enabled: false,
      diameter: 4000,
      center: { x: 0, z: 0 },
    });
    assert.equal(cfg.dimensions[OVERWORLD_ID].diameter / cfg.dimensions[NETHER_ID].diameter, 8);
    assert.equal(cfg.limits.minDiameter, 64);
    assert.equal(cfg.limits.maxDiameter, 60000000);
    assert.equal(cfg.visualBorder.particleId, "ishiwb:border_wall");
    assert.equal(cfg.visualBorder.intervalTicks, 20);
    assert.equal(cfg.visualBorder.dualFallbackEnabled, false);
  });

  it("normalizes dimension arguments cleanly", () => {
    assert.equal(normalizeDimensionArg("overworld"), OVERWORLD_ID);
    assert.equal(normalizeDimensionArg("OVERWORLD"), OVERWORLD_ID);
    assert.equal(normalizeDimensionArg("minecraft:overworld"), OVERWORLD_ID);
    assert.equal(normalizeDimensionArg("nether"), NETHER_ID);
    assert.equal(normalizeDimensionArg("minecraft:nether"), NETHER_ID);
    assert.equal(normalizeDimensionArg("end"), THE_END_ID);
    assert.equal(normalizeDimensionArg("the_end"), THE_END_ID);
    assert.equal(normalizeDimensionArg("minecraft:the_end"), THE_END_ID);
    assert.equal(normalizeDimensionArg("aether"), null);
    assert.equal(normalizeDimensionArg(null), null);
  });

  it("evaluates Chebyshev square border inside/outside, overshoot, and disabled End", () => {
    const cfg = createDefaultConfig();

    const owInside = evaluateBorderPosition({
      dimensionId: OVERWORLD_ID,
      location: { x: 12000, y: 64, z: -12000 },
      config: cfg,
    });
    assert.equal(owInside.enabled, true);
    assert.equal(owInside.inside, true);
    assert.equal(owInside.outside, false);
    assert.equal(owInside.halfWidth, 12000);
    assert.equal(owInside.distanceToEdge, 0);

    const owOutside = evaluateBorderPosition({
      dimensionId: OVERWORLD_ID,
      location: { x: 12005.5, y: 70, z: 100 },
      config: cfg,
    });
    assert.equal(owOutside.enabled, true);
    assert.equal(owOutside.inside, false);
    assert.equal(owOutside.outside, true);
    assert.equal(owOutside.overshoot, 5.5);

    const netherOutside = evaluateBorderPosition({
      dimensionId: NETHER_ID,
      location: { x: 0, y: 64, z: -1502 },
      config: cfg,
    });
    assert.equal(netherOutside.enabled, true);
    assert.equal(netherOutside.outside, true);
    assert.equal(netherOutside.halfWidth, 1500);
    assert.equal(netherOutside.overshoot, 2);

    const endDisabled = evaluateBorderPosition({
      dimensionId: THE_END_ID,
      location: { x: 99999, y: 64, z: -99999 },
      config: cfg,
    });
    assert.equal(endDisabled.enabled, false);
    assert.equal(endDisabled.inside, true);
    assert.equal(endDisabled.outside, false);
    assert.equal(endDisabled.distanceToEdge, Infinity);
  });

  it("clamps coordinates strictly inside center +/- (halfWidth - clampInset)", () => {
    const clamped = computeClampedPosition({
      location: { x: 12020, y: 82.5, z: -12010 },
      center: { x: 0, z: 0 },
      halfWidth: 12000,
      clampInset: 0.75,
    });
    assert.deepEqual(clamped, { x: 11999.25, y: 82.5, z: -11999.25 });

    const shifted = computeClampedPosition({
      location: { x: 500, y: 64, z: 100 },
      center: { x: 100, z: -50 },
      halfWidth: 200,
      clampInset: 0.75,
    });
    assert.deepEqual(shifted, { x: 299.25, y: 64, z: 100 });
  });

  it("offsets block locations along all 6 faces case-insensitively", () => {
    const base = { x: 10, y: 64, z: -5 };
    assert.deepEqual(offsetLocationByBlockFace(base, "Up"), { x: 10, y: 65, z: -5 });
    assert.deepEqual(offsetLocationByBlockFace(base, "down"), { x: 10, y: 63, z: -5 });
    assert.deepEqual(offsetLocationByBlockFace(base, "North"), { x: 10, y: 64, z: -6 });
    assert.deepEqual(offsetLocationByBlockFace(base, "SOUTH"), { x: 10, y: 64, z: -4 });
    assert.deepEqual(offsetLocationByBlockFace(base, "East"), { x: 11, y: 64, z: -5 });
    assert.deepEqual(offsetLocationByBlockFace(base, "west"), { x: 9, y: 64, z: -5 });
    assert.deepEqual(offsetLocationByBlockFace(base, undefined), base);
  });

  it("exempts ONLY Creative and Spectator modes (Survival Operators are enforced)", () => {
    assert.equal(isBorderExemptMode("creative"), true);
    assert.equal(isBorderExemptMode("Creative"), true);
    assert.equal(isBorderExemptMode("spectator"), true);
    assert.equal(isBorderExemptMode("Spectator"), true);
    assert.equal(isBorderExemptMode("survival"), false);
    assert.equal(isBorderExemptMode("Survival"), false);
    assert.equal(isBorderExemptMode("adventure"), false);
    assert.equal(isBorderExemptMode("Adventure"), false);
    assert.equal(isBorderExemptMode(undefined), false);
  });

  it("cancels fall/suffocation during fall grace but NEVER void or selfDestruct", () => {
    assert.equal(shouldCancelFallGraceDamage("fall"), true);
    assert.equal(shouldCancelFallGraceDamage("suffocation"), true);
    assert.equal(shouldCancelFallGraceDamage("inWall"), true);
    assert.equal(shouldCancelFallGraceDamage("flyIntoWall"), true);
    assert.equal(shouldCancelFallGraceDamage("void"), false);
    assert.equal(shouldCancelFallGraceDamage("selfDestruct"), false);
    assert.equal(shouldCancelFallGraceDamage("entityAttack"), false);
  });

  it("round-trips serialized overrides and gracefully falls back on corruption or out-of-bounds values", () => {
    const base = createDefaultConfig();
    const customDims = {
      [OVERWORLD_ID]: { enabled: true, diameter: 10000, center: { x: 250, z: -400 } },
      [NETHER_ID]: { enabled: false, diameter: 1250, center: { x: 31, z: -50 } },
      [THE_END_ID]: { enabled: true, diameter: 6000, center: { x: 0, z: 0 } },
    };
    const encoded = serializeBorderOverrides(customDims);
    const decoded = deserializeBorderOverrides(encoded, base);
    assert.deepEqual(decoded, customDims);

    // Corrupted JSON falls back cleanly to defaults
    const fromGarbage = deserializeBorderOverrides("{not-valid-json", base);
    assert.deepEqual(fromGarbage, base.dimensions);

    // Wrong schema version falls back cleanly
    const fromWrongVersion = deserializeBorderOverrides(
      JSON.stringify({ v: 99, dimensions: { [OVERWORLD_ID]: { enabled: false } } }),
      base,
    );
    assert.deepEqual(fromWrongVersion, base.dimensions);

    // Out-of-bounds diameter & center are strictly clamped
    const clamped = deserializeBorderOverrides(
      JSON.stringify({
        v: 1,
        dimensions: {
          [OVERWORLD_ID]: { enabled: true, diameter: 10, center: { x: 99999999, z: -99999999 } },
          [NETHER_ID]: { enabled: true, diameter: 999999999, center: { x: 5.9, z: -5.9 } },
        },
      }),
      base,
    );
    assert.equal(clamped[OVERWORLD_ID].diameter, 64);
    assert.deepEqual(clamped[OVERWORLD_ID].center, { x: 30000000, z: -30000000 });
    assert.equal(clamped[NETHER_ID].diameter, 60000000);
    assert.deepEqual(clamped[NETHER_ID].center, { x: 5, z: -5 });
    assert.deepEqual(clamped[THE_END_ID], base.dimensions[THE_END_ID]);
  });

  it("enforces <= 400 read cap and never samples y >= 127 in scanNetherSafeLanding", () => {
    const sampledYs = [];
    const resExhausted = scanNetherSafeLanding({
      origin: { x: 1498, y: 125, z: 0 },
      center: { x: 0, z: 0 },
      halfWidth: 1500,
      searchRadius: 8,
      minY: 32,
      maxY: 135, // intentionally > 120 to verify hard cap
      priorityYRadius: 16,
      maxBlockReads: 400,
      isChunkLoaded: () => true,
      readBlock: (_x, y, _z) => {
        sampledYs.push(y);
        return { typeId: "minecraft:netherrack", isAir: false, isLiquid: false };
      },
      isSafeFloor: isSafeStandingColumn,
    });
    assert.equal(resExhausted.spot, null);
    assert.equal(resExhausted.exhausted, true);
    assert.equal(resExhausted.blockReads, 400);
    assert.equal(
      sampledYs.every((y) => y <= 122),
      true,
      "Must never sample Nether bedrock roof (y >= 127)",
    );

    const resFound = scanNetherSafeLanding({
      origin: { x: 1498, y: 70, z: 0 },
      center: { x: 0, z: 0 },
      halfWidth: 1500,
      searchRadius: 4,
      minY: 32,
      maxY: 120,
      priorityYRadius: 16,
      maxBlockReads: 400,
      isChunkLoaded: () => true,
      readBlock: (x, y, z) => {
        if (x === 1498 && z === 0 && y === 68) {
          return { typeId: "minecraft:netherrack", isAir: false, isLiquid: false };
        }
        if (x === 1498 && z === 0 && (y === 69 || y === 70)) {
          return { typeId: "minecraft:air", isAir: true, isLiquid: false };
        }
        return { typeId: "minecraft:lava", isAir: false, isLiquid: true };
      },
    });
    assert.deepEqual(resFound.spot, { x: 1498.5, y: 69, z: 0.5 });
    assert.equal(resFound.blockReads <= 400, true);
    assert.equal(resFound.exhausted, false);
  });

  it("computes corner-deduplicated, capped border wall points within viewDistance", () => {
    const far = computeBorderWallPoints({
      location: { x: 0, y: 64, z: 0 },
      center: { x: 0, z: 0 },
      halfWidth: 12000,
      viewDistance: 28,
      maxParticles: 36,
    });
    assert.equal(far.length, 0);

    const cornerPts = computeBorderWallPoints({
      location: { x: 11998, y: 64, z: 11998 },
      center: { x: 0, z: 0 },
      halfWidth: 12000,
      viewDistance: 28,
      maxParticles: 36,
      spacing: 3.0,
      halfSpan: 14,
      rowOffsets: [0.5, 2.8, 5.1],
    });
    assert.ok(cornerPts.length > 0 && cornerPts.length <= 36);

    const uniqueKeys = new Set(
      cornerPts.map((p) => `${Math.round(p.x * 2)},${Math.round(p.y * 2)},${Math.round(p.z * 2)}`),
    );
    assert.equal(uniqueKeys.size, cornerPts.length, "Wall points must be deduplicated at corners");
  });

  it("computes 8:1 linked Nether diameter/center and evaluates portal arrivals accurately", () => {
    assert.equal(PACK_VERSION, "1.1.0");
    assert.deepEqual(WB_DIMENSION_ENUM, ["overworld", "nether", "the_end"]);
    assert.deepEqual(WB_HELP_TOPICS, ["status", "gui", "set", "center", "toggle"]);

    assert.equal(computeLinkedNetherDiameter(24000), 3000);
    assert.equal(computeLinkedNetherDiameter(200), 64); // clamped to minDiameter
    assert.deepEqual(computeLinkedNetherCenter({ x: 800, z: -400 }), { x: 100, z: -50 });

    const cfg = createDefaultConfig();
    const directArrival = evaluateDimensionChangeArrival({
      fromDimensionId: OVERWORLD_ID,
      fromLocation: { x: 12000, y: 70, z: 0 },
      toDimensionId: NETHER_ID,
      toLocation: { x: 1520, y: 64, z: 0 },
      config: cfg,
    });
    assert.equal(directArrival.isNetherCrossing, true);
    assert.equal(directArrival.needsClamp, true);
    assert.deepEqual(directArrival.arrivalLocation, { x: 1520, y: 64, z: 0 });

    // Missing toLocation falls back to 8:1 projection from fromLocation
    const projected = projectPortalArrivalLocation({
      fromDimensionId: OVERWORLD_ID,
      fromLocation: { x: 16000, y: 150, z: -800 },
      toDimensionId: NETHER_ID,
      toLocation: null,
    });
    assert.deepEqual(projected, { x: 2000, y: 120, z: -100 });

    const projectedBack = projectPortalArrivalLocation({
      fromDimensionId: NETHER_ID,
      fromLocation: { x: 2000, y: 64, z: 0 },
      toDimensionId: OVERWORLD_ID,
      toLocation: undefined,
    });
    assert.deepEqual(projectedBack, { x: 16000, y: 64, z: 0 });
  });

  it("guards outward Ender Pearl throws near border while allowing inward throws", () => {
    // Near +X border (12000), facing +X (outward) -> blocked
    assert.equal(
      isFacingOutwardNearBorder({
        location: { x: 11995, z: 0 },
        viewDirection: { x: 0.9, z: 0 },
        center: { x: 0, z: 0 },
        halfWidth: 12000,
        proximityBlocks: 8,
      }),
      true,
    );
    // Near +X border, facing -X (inward) -> allowed
    assert.equal(
      isFacingOutwardNearBorder({
        location: { x: 11995, z: 0 },
        viewDirection: { x: -0.9, z: 0 },
        center: { x: 0, z: 0 },
        halfWidth: 12000,
        proximityBlocks: 8,
      }),
      false,
    );
    // Far from border -> allowed
    assert.equal(
      isFacingOutwardNearBorder({
        location: { x: 1000, z: 0 },
        viewDirection: { x: 1, z: 0 },
        center: { x: 0, z: 0 },
        halfWidth: 12000,
        proximityBlocks: 8,
      }),
      false,
    );
    // Already outside border -> blocked regardless of viewDirection
    assert.equal(
      isFacingOutwardNearBorder({
        location: { x: 12005, z: 0 },
        viewDirection: { x: -1, z: 0 },
        center: { x: 0, z: 0 },
        halfWidth: 12000,
        proximityBlocks: 8,
      }),
      true,
    );
  });

  it("computes mount clamp inset, validates lastSafe locations, and validates GUI integer textFields", () => {
    assert.equal(computeEffectiveClampInset(0.75, false, 1.5), 0.75);
    assert.equal(computeEffectiveClampInset(0.75, true, 1.5), 1.5);

    const cfg = createDefaultConfig();
    assert.equal(
      isValidLastSafeLocation({ dimensionId: OVERWORLD_ID, x: 100, y: 64, z: 100 }, OVERWORLD_ID, cfg),
      true,
    );
    assert.equal(
      isValidLastSafeLocation({ dimensionId: NETHER_ID, x: 100, y: 64, z: 100 }, OVERWORLD_ID, cfg),
      false,
    );
    assert.equal(
      isValidLastSafeLocation({ dimensionId: OVERWORLD_ID, x: 15000, y: 64, z: 0 }, OVERWORLD_ID, cfg),
      false,
    );

    assert.equal(parseWholeNumberInput("  -250 "), -250);
    assert.equal(parseWholeNumberInput("12.5"), null);
    assert.equal(parseWholeNumberInput("100abc"), null);
    assert.equal(parseWholeNumberInput(""), null);

    assert.deepEqual(validateRadiusInput("5000", 64, 60000000), { radius: 5000, diameter: 10000 });
    assert.equal(validateRadiusInput("10", 64, 60000000), null);
    assert.equal(validateRadiusInput("30000001", 64, 60000000), null);

    assert.equal(validateCenterCoordInput("-1000"), -1000);
    assert.equal(validateCenterCoordInput("30000001"), null);
    assert.equal(validateCenterCoordInput("abc"), null);
  });
});

describe("world-border — static manifest, PBR RP, PNG & ASCII hygiene audit", () => {
  it("enforces @minecraft/server 2.12.0 + @minecraft/server-ui 2.0.0, 1.26.70, mutual BP <-> RP link, product_type addon, and PBR capability", () => {
    const bpManifest = JSON.parse(fs.readFileSync(path.join(BP_DIR, "manifest.json"), "utf8"));
    const rpManifest = JSON.parse(fs.readFileSync(path.join(RP_DIR, "manifest.json"), "utf8"));

    assert.equal(bpManifest.format_version, 2);
    assert.equal(rpManifest.format_version, 2);
    assert.deepEqual(bpManifest.header.version, [1, 1, 0]);
    assert.deepEqual(rpManifest.header.version, [1, 1, 0]);
    assert.deepEqual(bpManifest.header.min_engine_version, [1, 26, 70]);
    assert.deepEqual(rpManifest.header.min_engine_version, [1, 26, 70]);
    assert.equal(bpManifest.metadata?.product_type, "addon");
    assert.equal(rpManifest.metadata?.product_type, "addon");

    const scriptDep = bpManifest.dependencies.find((d) => d.module_name === "@minecraft/server");
    assert.deepEqual(scriptDep, { module_name: "@minecraft/server", version: "2.12.0" });
    const uiDep = bpManifest.dependencies.find((d) => d.module_name === "@minecraft/server-ui");
    assert.deepEqual(uiDep, { module_name: "@minecraft/server-ui", version: "2.0.0" });
    assert.equal(
      bpManifest.dependencies.some((d) => typeof d.version === "string" && d.version.includes("-beta")),
      false,
    );

    const rpLink = bpManifest.dependencies.find((d) => d.uuid === rpManifest.header.uuid);
    assert.deepEqual(rpLink, { uuid: rpManifest.header.uuid, version: [1, 1, 0] });

    const bpLink = rpManifest.dependencies.find((d) => d.uuid === bpManifest.header.uuid);
    assert.deepEqual(bpLink, { uuid: bpManifest.header.uuid, version: [1, 1, 0] });

    assert.deepEqual(rpManifest.capabilities, ["pbr"]);
    assert.equal("pack_scope" in rpManifest, false);

    const loopsSrc = fs.readFileSync(path.join(BP_DIR, "scripts", "runtime", "borderLoops.js"), "utf8");
    assert.ok(loopsSrc.includes("function ensureLoopsRunning()"), "must define idempotent ensureLoopsRunning");
    assert.ok(loopsSrc.includes("function stopLoopsIfEmpty()"), "must define idempotent stopLoopsIfEmpty");
    assert.ok(loopsSrc.includes("world.afterEvents.playerLeave.subscribe"), "must subscribe playerLeave for cleanup and sleep");
    assert.ok(loopsSrc.includes("store.nearBorderPlayerIds.delete(event.playerId)"), "must clean up nearBorderPlayerIds on playerLeave");

    const guiSrc = fs.readFileSync(path.join(BP_DIR, "scripts", "runtime", "gui.js"), "utf8");
    assert.equal(guiSrc.includes(".slider("), false, "GUI must use textField inputs, never huge sliders");
    assert.ok(guiSrc.includes(".textField("), "GUI must use textField for radius/center editor");
  });

  it("validates PNG assets, [0, 200, 255] PBR texture set, and calm static border_wall particle", () => {
    const bpIcon = validatePngFile(path.join(BP_DIR, "pack_icon.png"));
    assert.equal(bpIcon.ok, true, bpIcon.errors?.join("; "));
    const rpIcon = validatePngFile(path.join(RP_DIR, "pack_icon.png"));
    assert.equal(rpIcon.ok, true, rpIcon.errors?.join("; "));
    const wallPng = validatePngFile(path.join(RP_DIR, "textures", "ishiwb", "border_wall.png"));
    assert.equal(wallPng.ok, true, wallPng.errors?.join("; "));
    assert.equal(wallPng.width, 16);
    assert.equal(wallPng.height, 16);

    const texSet = JSON.parse(
      fs.readFileSync(path.join(RP_DIR, "textures", "ishiwb", "border_wall.texture_set.json"), "utf8"),
    );
    assert.equal(texSet.format_version, "1.16.100");
    assert.equal(texSet["minecraft:texture_set"].color, "border_wall");
    assert.deepEqual(texSet["minecraft:texture_set"].metalness_emissive_roughness, [0, 200, 255]);

    const particleText = fs.readFileSync(
      path.join(RP_DIR, "particles", "ishiwb", "border_wall.particle.json"),
      "utf8",
    );
    const particle = JSON.parse(particleText);
    const comps = particle.particle_effect.components;
    assert.equal(particle.particle_effect.description.identifier, "ishiwb:border_wall");
    assert.equal(
      particle.particle_effect.description.basic_render_parameters.material,
      "particles_alpha",
    );
    assert.equal("minecraft:particle_appearance_lighting" in comps, false);
    assert.equal(comps["minecraft:particle_lifetime_expression"].max_lifetime, 1.0);
    assert.deepEqual(comps["minecraft:particle_appearance_billboard"].size, [0.48, 0.48]);
    assert.equal(/variable\./i.test(particleText), false, "Must have zero grow/shrink or custom Molang vars");
  });

  it("enforces strict 7-bit ASCII UTF-8 LF across all text files in packs/world-border/", () => {
    const files = [...collectTextFiles(BP_DIR), ...collectTextFiles(RP_DIR)];
    assert.ok(files.length >= 10);
    for (const file of files) {
      const buf = fs.readFileSync(file);
      assert.equal(buf.includes(0x0d), false, `CRLF found in ${file}`);
      for (let i = 0; i < buf.length; i++) {
        assert.equal(buf[i] <= 0x7f, true, `Non-ASCII byte 0x${buf[i].toString(16)} in ${file}`);
      }
    }
  });
});
