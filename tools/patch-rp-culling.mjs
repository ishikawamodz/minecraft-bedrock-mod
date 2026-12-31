#!/usr/bin/env node
/**
 * Zero-dependency generic local RP overlay patcher for Gallium culling.
 *
 * Scans an unpacked third-party mob-animation Resource Pack (and optional subpack)
 * and emits a compact personal overlay .mcpack containing ONLY:
 *   - manifest.json (deterministic RFC-4122 v4 UUIDs, Vibrant Visuals PBR, zero deps)
 *   - texts/en_US.lang
 *   - animations/lease.animation.json (copied from packs/gallium/rp/)
 *   - non-destructively patched entity/*.json and attachables/*.json
 *   - in-place scaled particles/ JSONs and textures/flipbook_textures.json (unless disabled)
 *   - optional Gallium fast opaque leaf PNGs under textures/blocks/ (--include-leaves)
 *
 * Preserves 100% of the third-party pack's models, textures, materials, and animations.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { CULLABLE_ENTITY_NAMES } from "../packs/gallium/bp/scripts/core/occlusionLogic.js";
import { parseJsonc } from "./lib/jsonc.mjs";
import { reduceVanillaParticle, scaleFlipbookTextures } from "./lib/particleScaler.mjs";
import { writeZipFile } from "./lib/zip.mjs";
import { GALLIUM_VISUALS_HEADER_UUID, GALLIUM_VISUALS_MODULE_UUID } from "./package.mjs";

const THIS_DIR = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_REPO_ROOT = path.resolve(THIS_DIR, "..");

const BASE_DIST_REGEX = /math\.max\(64\.0,\s*(\d+)\s*\*\s*v\.ishiga_reach\)/;
const INIT_LINE =
  "v.ishiga_reach = 1; v.ishiga_gone = 0; v.ishiga_hide_until = 0; v.ishiga_hide_at = 0;";
const PRE_ANIM_REACH_LINE =
  "t.ishiga_slow = q.average_frame_time(29); v.ishiga_reach = math.clamp(v.ishiga_reach + (t.ishiga_slow > 0.037 ? -0.02 : (t.ishiga_slow < 0.0345 ? 0.002 : 0)), 0.85, 1);";

const MIN_ATTACHABLE_FORMAT_VERSION = [1, 10, 0];
const ARMOR_DISTANCE_GATE_TOKEN = "q.distance_from_camera <= 32.0";
const ARMOR_DISTANCE_GATE_CLAUSE =
  "(q.is_owner_identifier_any('minecraft:player', 'minecraft:armor_stand') || q.distance_from_camera <= 32.0)";

/**
 * Strips a leading UTF-8 BOM if present and parses JSON/JSONC via parseJsonc.
 *
 * @param {string} rawText
 * @param {string} [filePath="<input>"]
 * @returns {any}
 */
export function parseJsoncBomSafe(rawText, filePath = "<input>") {
  const cleaned = typeof rawText === "string" ? rawText.replace(/^\uFEFF/, "") : String(rawText);
  return parseJsonc(cleaned, filePath);
}

/**
 * Parses a numeric SemVer string (e.g. "1.10.0", "1.26.30", "1.8.0") or array triple
 * into a 3-element integer tuple [major, minor, patch], or null if invalid.
 *
 * @param {unknown} raw
 * @returns {[number, number, number] | null}
 */
export function parseSemverTriple(raw) {
  if (Array.isArray(raw) && raw.length === 3) {
    const nums = raw.map((n) => (typeof n === "number" && Number.isInteger(n) && n >= 0 ? n : -1));
    return nums.every((n) => n >= 0) ? [nums[0], nums[1], nums[2]] : null;
  }
  if (typeof raw !== "string") {
    return null;
  }
  const trimmed = raw.trim();
  const match = /^(\d+)\.(\d+)(?:\.(\d+))?$/.exec(trimmed);
  if (!match) {
    return null;
  }
  return [Number(match[1]), Number(match[2]), match[3] !== undefined ? Number(match[3]) : 0];
}

/**
 * Compares two SemVer triples: returns negative if a < b, 0 if equal, positive if a > b.
 *
 * @param {[number, number, number]} a
 * @param {[number, number, number]} b
 * @returns {number}
 */
export function compareSemver(a, b) {
  for (let i = 0; i < 3; i++) {
    if (a[i] !== b[i]) {
      return a[i] - b[i];
    }
  }
  return 0;
}

/**
 * Derives a deterministic RFC-4122 v4 UUID from a UTF-8 seed using SHA-256.
 *
 * @param {string} seed
 * @returns {string}
 */
export function deriveDeterministicUuidV4(seed) {
  const hash = crypto.createHash("sha256").update(seed, "utf8").digest();
  const bytes = Buffer.from(hash.subarray(0, 16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

/**
 * Recursively walks a directory and returns sorted POSIX relative paths for .json files.
 *
 * @param {string} rootDir
 * @param {string} prefix
 * @returns {Array<{ relPath: string, absPath: string }>}
 */
function walkJsonFiles(rootDir, prefix) {
  const results = [];
  if (!fs.existsSync(rootDir) || !fs.statSync(rootDir).isDirectory()) {
    return results;
  }

  function walk(currentDir, parts) {
    const entries = fs.readdirSync(currentDir, { withFileTypes: true });
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const entry of entries) {
      if (entry.name.startsWith(".")) {
        continue;
      }
      const fullPath = path.join(currentDir, entry.name);
      const nextParts = [...parts, entry.name];
      if (entry.isDirectory()) {
        walk(fullPath, nextParts);
      } else if (entry.isFile() && entry.name.toLowerCase().endsWith(".json")) {
        results.push({
          relPath: `${prefix}/${nextParts.join("/")}`,
          absPath: fullPath,
        });
      }
    }
  }

  walk(rootDir, []);
  return results;
}

/**
 * Dynamically loads all Gallium metadata directly from packs/gallium/ (zero hardcoded tables).
 *
 * @param {string} [repoRoot=DEFAULT_REPO_ROOT]
 * @returns {{
 *   galliumVersion: [number, number, number],
 *   galliumVersionString: string,
 *   cullableEntityNames: readonly string[],
 *   baseDistByIdentifier: Map<string, number>,
 *   attachableIdentifiers: Set<string>,
 *   leaseAnimationRaw: Buffer,
 *   reservedUuids: Set<string>,
 * }}
 */
export function loadGalliumMetadata(repoRoot = DEFAULT_REPO_ROOT) {
  const galliumRpDir = path.join(repoRoot, "packs", "gallium", "rp");
  const galliumBpDir = path.join(repoRoot, "packs", "gallium", "bp");

  const rpManifestPath = path.join(galliumRpDir, "manifest.json");
  const rpManifest = parseJsoncBomSafe(fs.readFileSync(rpManifestPath, "utf8"), rpManifestPath);
  const galliumVersion = parseSemverTriple(rpManifest?.header?.version);
  if (!galliumVersion) {
    throw new Error(`Invalid or missing header.version in ${rpManifestPath}`);
  }

  const reservedUuids = new Set([
    GALLIUM_VISUALS_HEADER_UUID.toLowerCase(),
    GALLIUM_VISUALS_MODULE_UUID.toLowerCase(),
  ]);
  if (typeof rpManifest?.header?.uuid === "string") {
    reservedUuids.add(rpManifest.header.uuid.toLowerCase());
  }
  for (const mod of rpManifest?.modules ?? []) {
    if (typeof mod?.uuid === "string") {
      reservedUuids.add(mod.uuid.toLowerCase());
    }
  }

  const bpManifestPath = path.join(galliumBpDir, "manifest.json");
  if (fs.existsSync(bpManifestPath)) {
    const bpManifest = parseJsoncBomSafe(fs.readFileSync(bpManifestPath, "utf8"), bpManifestPath);
    if (typeof bpManifest?.header?.uuid === "string") {
      reservedUuids.add(bpManifest.header.uuid.toLowerCase());
    }
    for (const mod of bpManifest?.modules ?? []) {
      if (typeof mod?.uuid === "string") {
        reservedUuids.add(mod.uuid.toLowerCase());
      }
    }
  }

  // Extract <BASE_DIST> for every Gallium RP entity
  const entityDir = path.join(galliumRpDir, "entity");
  const entityFiles = walkJsonFiles(entityDir, "entity");
  const baseDistByIdentifier = new Map();

  for (const { absPath } of entityFiles) {
    const raw = fs.readFileSync(absPath, "utf8");
    const doc = parseJsoncBomSafe(raw, absPath);
    const id = doc?.["minecraft:client_entity"]?.description?.identifier;
    if (typeof id !== "string" || id.length === 0) {
      continue;
    }
    const preAnim = doc?.["minecraft:client_entity"]?.description?.scripts?.pre_animation;
    const searchPool = Array.isArray(preAnim) ? preAnim.join("\n") : raw;
    const match = BASE_DIST_REGEX.exec(searchPool);
    if (!match) {
      throw new Error(`Missing math.max(64.0, <BASE_DIST> * v.ishiga_reach) in ${absPath}`);
    }
    baseDistByIdentifier.set(id, Number(match[1]));
  }

  // Fail fast if any of CULLABLE_ENTITY_NAMES is missing from Gallium RP
  const missingEntities = [];
  for (const name of CULLABLE_ENTITY_NAMES) {
    const id = `minecraft:${name}`;
    if (!baseDistByIdentifier.has(id)) {
      missingEntities.push(id);
    }
  }
  if (missingEntities.length > 0) {
    throw new Error(
      `Gallium RP is missing BASE_DIST entries for ${missingEntities.length} cullable entity(ies): ${missingEntities.join(", ")}`,
    );
  }

  // Collect exact mob-equipable attachable identifiers and 29 humanoid armor identifiers
  // (those whose render_controllers contain q.distance_from_camera <= 32.0)
  const attachablesDir = path.join(galliumRpDir, "attachables");
  const attachableFiles = walkJsonFiles(attachablesDir, "attachables");
  const attachableIdentifiers = new Set();
  const humanoidArmorIdentifiers = new Set();

  for (const { absPath } of attachableFiles) {
    const doc = parseJsoncBomSafe(fs.readFileSync(absPath, "utf8"), absPath);
    const desc = doc?.["minecraft:attachable"]?.description;
    const id = desc?.identifier;
    if (typeof id !== "string" || id.length === 0) {
      throw new Error(`Missing minecraft:attachable.description.identifier in ${absPath}`);
    }
    attachableIdentifiers.add(id);

    const rcs = Array.isArray(desc?.render_controllers) ? desc.render_controllers : [];
    const hasArmorDistanceGate = rcs.some((entry) => {
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
        return false;
      }
      return Object.values(entry).some(
        (cond) => typeof cond === "string" && cond.includes(ARMOR_DISTANCE_GATE_TOKEN),
      );
    });
    if (hasArmorDistanceGate) {
      humanoidArmorIdentifiers.add(id);
    }
  }
  if (attachableIdentifiers.size === 0) {
    throw new Error(`No attachables discovered under ${attachablesDir}`);
  }

  const leaseAnimationPath = path.join(galliumRpDir, "animations", "lease.animation.json");
  if (!fs.existsSync(leaseAnimationPath)) {
    throw new Error(`Missing required lease animation file: ${leaseAnimationPath}`);
  }
  const leaseAnimationRaw = fs.readFileSync(leaseAnimationPath);

  // Discover Gallium's fast opaque leaf PNGs under packs/gallium/rp/textures/blocks/
  const leafBlocksDir = path.join(galliumRpDir, "textures", "blocks");
  const leafBlockTextures = [];
  if (fs.existsSync(leafBlocksDir) && fs.statSync(leafBlocksDir).isDirectory()) {
    const leafEntries = fs
      .readdirSync(leafBlocksDir, { withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith(".png"))
      .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const entry of leafEntries) {
      leafBlockTextures.push({
        relPath: `textures/blocks/${entry.name}`,
        data: fs.readFileSync(path.join(leafBlocksDir, entry.name)),
      });
    }
  }

  return {
    galliumVersion,
    galliumVersionString: galliumVersion.join("."),
    cullableEntityNames: CULLABLE_ENTITY_NAMES,
    baseDistByIdentifier,
    attachableIdentifiers,
    humanoidArmorIdentifiers,
    leaseAnimationRaw,
    leafBlockTextures,
    reservedUuids,
  };
}

/**
 * Checks whether a Molang expression already references v.ishiga_gone / variable.ishiga_gone.
 *
 * @param {string} expr
 * @returns {boolean}
 */
function mentionsIshigaGone(expr) {
  return /\b(?:v|variable)\.ishiga_gone\b/.test(expr);
}

/**
 * Builds the 2nd pre_animation line for a given entity BASE_DIST.
 *
 * @param {number} baseDist
 * @returns {string}
 */
export function buildPreAnimationGoneLine(baseDist) {
  return `v.ishiga_gone = !q.is_in_ui && q.distance_from_camera > 8.0 && ((!q.is_on_screen && q.distance_from_camera > 24.0) || q.distance_from_camera > math.max(64.0, ${baseDist} * v.ishiga_reach) || (q.life_time < v.ishiga_hide_until && math.abs(q.distance_from_camera - v.ishiga_hide_at) < 10));`;
}

/**
 * Non-destructively patches a third-party client entity JSON object to integrate
 * Gallium v1.2.1 occlusion/pile/crowd culling while preserving 100% of models,
 * textures, materials, animations, scripts.scale, scripts.animate, sound_effects,
 * and particle_effects.
 *
 * @param {Record<string, any>} doc
 * @param {number} baseDist
 * @param {string} [relPath="entity/unknown.json"]
 * @returns {{
 *   patched: boolean,
 *   doc: Record<string, any>,
 *   identifier: string | null,
 *   wrappedCount: number,
 *   warnings: string[],
 * }}
 */
export function patchClientEntity(doc, baseDist, relPath = "entity/unknown.json") {
  const desc = doc?.["minecraft:client_entity"]?.description;
  const identifier = typeof desc?.identifier === "string" ? desc.identifier : null;
  if (!desc || !identifier) {
    return {
      patched: false,
      doc,
      identifier: null,
      wrappedCount: 0,
      warnings: [`${relPath}: missing minecraft:client_entity.description.identifier`],
    };
  }

  const out = structuredClone(doc);
  const outDesc = out["minecraft:client_entity"].description;
  const warnings = [];

  if (!outDesc.scripts || typeof outDesc.scripts !== "object" || Array.isArray(outDesc.scripts)) {
    outDesc.scripts = {};
  }
  const scripts = outDesc.scripts;

  // 1. Inject public variable.ishiga_gone
  if (
    !scripts.variables ||
    typeof scripts.variables !== "object" ||
    Array.isArray(scripts.variables)
  ) {
    scripts.variables = {};
  }
  scripts.variables["variable.ishiga_gone"] = "public";

  // 2. Append initialize line (idempotent)
  if (!Array.isArray(scripts.initialize)) {
    scripts.initialize = [];
  }
  const hasInit = scripts.initialize.some(
    (entry) => typeof entry === "string" && mentionsIshigaGone(entry),
  );
  if (!hasInit) {
    scripts.initialize.push(INIT_LINE);
  }

  // 3. Prepend 2 pre_animation lines using t.ishiga_slow (idempotent)
  if (!Array.isArray(scripts.pre_animation)) {
    scripts.pre_animation = [];
  }
  const hasPreAnim = scripts.pre_animation.some(
    (entry) => typeof entry === "string" && mentionsIshigaGone(entry),
  );
  if (!hasPreAnim) {
    scripts.pre_animation.unshift(PRE_ANIM_REACH_LINE, buildPreAnimationGoneLine(baseDist));
  }

  // 4. Wrap render_controllers entries safely
  let wrappedCount = 0;
  if (Array.isArray(outDesc.render_controllers)) {
    outDesc.render_controllers = outDesc.render_controllers.map((entry, idx) => {
      if (typeof entry === "string") {
        wrappedCount += 1;
        return { [entry]: "!v.ishiga_gone" };
      }
      if (entry && typeof entry === "object" && !Array.isArray(entry)) {
        const nextEntry = {};
        for (const [rcName, cond] of Object.entries(entry)) {
          if (typeof cond !== "string") {
            nextEntry[rcName] = cond;
            warnings.push(
              `${relPath}: render_controllers[${idx}] "${rcName}" has non-string condition; skipped wrapping`,
            );
            continue;
          }
          if (cond.trim().length === 0) {
            nextEntry[rcName] = cond;
            warnings.push(
              `${relPath}: render_controllers[${idx}] "${rcName}" has empty condition; skipped wrapping`,
            );
            continue;
          }
          if (mentionsIshigaGone(cond)) {
            nextEntry[rcName] = cond;
            continue;
          }
          if (cond.includes(";") || cond.includes("->")) {
            nextEntry[rcName] = cond;
            warnings.push(
              `${relPath}: render_controllers[${idx}] "${rcName}" contains ";" or "->"; skipped wrapping to preserve valid Molang`,
            );
            continue;
          }
          nextEntry[rcName] = `!v.ishiga_gone && (${cond})`;
          wrappedCount += 1;
        }
        return nextEntry;
      }
      warnings.push(`${relPath}: render_controllers[${idx}] has unsupported entry type; skipped`);
      return entry;
    });
  } else {
    warnings.push(`${relPath}: entity "${identifier}" has no render_controllers array`);
  }

  return {
    patched: true,
    doc: out,
    identifier,
    wrappedCount,
    warnings,
  };
}

/**
 * Conservatively patches a third-party attachable JSON object when it matches
 * Gallium's 55-identifier mob-equipable set, is not a *.player.json file, and
 * declares format_version >= 1.10.0. Humanoid armor identifiers in
 * `humanoidArmorIdentifiers` also receive the <= 32.0 distance gate (exempting
 * minecraft:player and minecraft:armor_stand) while staying <= 1 arrow per statement.
 *
 * @param {Record<string, any>} doc
 * @param {string} relPath
 * @param {Set<string>} attachableIdentifiers
 * @param {Set<string>} [humanoidArmorIdentifiers]
 * @returns {{
 *   patched: boolean,
 *   doc: Record<string, any>,
 *   identifier: string | null,
 *   wrappedCount: number,
 *   armorDistanceGated: boolean,
 *   skipReason: string | null,
 *   warnings: string[],
 * }}
 */
export function patchAttachable(
  doc,
  relPath,
  attachableIdentifiers,
  humanoidArmorIdentifiers = new Set(),
) {
  const desc = doc?.["minecraft:attachable"]?.description;
  const identifier = typeof desc?.identifier === "string" ? desc.identifier : null;

  if (!desc || !identifier) {
    return {
      patched: false,
      doc,
      identifier: null,
      wrappedCount: 0,
      armorDistanceGated: false,
      skipReason: "missing minecraft:attachable.description.identifier",
      warnings: [],
    };
  }

  if (relPath.toLowerCase().endsWith(".player.json")) {
    return {
      patched: false,
      doc,
      identifier,
      wrappedCount: 0,
      armorDistanceGated: false,
      skipReason: "player-only attachable (*.player.json)",
      warnings: [],
    };
  }

  if (!attachableIdentifiers.has(identifier)) {
    return {
      patched: false,
      doc,
      identifier,
      wrappedCount: 0,
      armorDistanceGated: false,
      skipReason: "identifier not in Gallium mob-equipable attachable set",
      warnings: [],
    };
  }

  const formatTriple = parseSemverTriple(doc?.format_version);
  if (!formatTriple || compareSemver(formatTriple, MIN_ATTACHABLE_FORMAT_VERSION) < 0) {
    return {
      patched: false,
      doc,
      identifier,
      wrappedCount: 0,
      armorDistanceGated: false,
      skipReason: `format_version "${String(doc?.format_version ?? "")}" < 1.10.0`,
      warnings: [],
    };
  }

  if (!Array.isArray(desc.render_controllers) || desc.render_controllers.length === 0) {
    return {
      patched: false,
      doc,
      identifier,
      wrappedCount: 0,
      armorDistanceGated: false,
      skipReason: "no render_controllers array",
      warnings: [],
    };
  }

  const isHumanoidArmor = Boolean(
    humanoidArmorIdentifiers && humanoidArmorIdentifiers.has(identifier),
  );
  const baseGate = isHumanoidArmor
    ? `!(c.owning_entity -> v.ishiga_gone) && ${ARMOR_DISTANCE_GATE_CLAUSE}`
    : "!(c.owning_entity -> v.ishiga_gone)";

  const out = structuredClone(doc);
  const outDesc = out["minecraft:attachable"].description;
  const warnings = [];
  let wrappedCount = 0;

  outDesc.render_controllers = outDesc.render_controllers.map((entry, idx) => {
    if (typeof entry === "string") {
      wrappedCount += 1;
      return { [entry]: baseGate };
    }
    if (entry && typeof entry === "object" && !Array.isArray(entry)) {
      const nextEntry = {};
      for (const [rcName, cond] of Object.entries(entry)) {
        if (typeof cond !== "string") {
          nextEntry[rcName] = cond;
          warnings.push(
            `${relPath}: render_controllers[${idx}] "${rcName}" has non-string condition; skipped`,
          );
          continue;
        }
        if (cond.trim().length === 0) {
          nextEntry[rcName] = cond;
          warnings.push(
            `${relPath}: render_controllers[${idx}] "${rcName}" has empty condition; skipped wrapping`,
          );
          continue;
        }
        if (mentionsIshigaGone(cond)) {
          nextEntry[rcName] = cond;
          continue;
        }
        if (cond.includes("->") || cond.includes(";")) {
          nextEntry[rcName] = cond;
          warnings.push(
            `${relPath}: render_controllers[${idx}] "${rcName}" contains "->" or ";"; skipped to respect Bedrock <= 1 arrow-per-statement limit`,
          );
          continue;
        }
        nextEntry[rcName] = `${baseGate} && (${cond})`;
        wrappedCount += 1;
      }
      return nextEntry;
    }
    warnings.push(`${relPath}: render_controllers[${idx}] has unsupported entry type; skipped`);
    return entry;
  });

  if (wrappedCount === 0) {
    return {
      patched: false,
      doc,
      identifier,
      wrappedCount: 0,
      armorDistanceGated: false,
      skipReason: "0 render_controllers entries were patchable",
      warnings,
    };
  }

  return {
    patched: true,
    doc: out,
    identifier,
    wrappedCount,
    armorDistanceGated: isHumanoidArmor,
    skipReason: null,
    warnings,
  };
}

/**
 * Resolves the effective entity, attachable, particle, and flipbook files for an input
 * RP directory, overlaying an optional subpack on top by both relative path and
 * description.identifier (or subpack-over-root precedence for flipbook_textures.json).
 *
 * @param {string} inputDir
 * @param {string | null} subpack
 * @returns {{
 *   entities: Array<{ relPath: string, absPath: string, doc: any, sourceLayer: string }>,
 *   attachables: Array<{ relPath: string, absPath: string, doc: any, sourceLayer: string }>,
 *   particles: Array<{ relPath: string, absPath: string, doc: any, sourceLayer: string }>,
 *   flipbooks: { relPath: string, absPath: string, doc: Array<Record<string, any>>, sourceLayer: string } | null,
 *   warnings: string[],
 * }}
 */
export function resolveEffectivePackFiles(inputDir, subpack = null) {
  const warnings = [];

  function loadLayer(baseDir, category, sourceLayer) {
    const dir = path.join(baseDir, category);
    const files = walkJsonFiles(dir, category);
    const loaded = [];
    for (const file of files) {
      try {
        const raw = fs.readFileSync(file.absPath, "utf8");
        const doc = parseJsoncBomSafe(raw, file.absPath);
        loaded.push({
          relPath: file.relPath,
          absPath: file.absPath,
          doc,
          sourceLayer,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        warnings.push(`${file.relPath} (${sourceLayer}): failed to parse JSONC (${msg}); skipped`);
      }
    }
    return loaded;
  }

  function mergeCategory(rootItems, subpackItems, getDedupKey, allowMultiRootShadow) {
    const byRelPath = new Map();
    const rootRelPathsByDedupKey = new Map();

    for (const item of rootItems) {
      byRelPath.set(item.relPath, item);
      const key = getDedupKey(item);
      if (key) {
        let paths = rootRelPathsByDedupKey.get(key);
        if (!paths) {
          paths = new Set();
          rootRelPathsByDedupKey.set(key, paths);
        }
        paths.add(item.relPath);
      }
    }

    for (const item of subpackItems) {
      const key = getDedupKey(item);
      if (!byRelPath.has(item.relPath) && key && rootRelPathsByDedupKey.has(key)) {
        const rootPaths = rootRelPathsByDedupKey.get(key);
        if (allowMultiRootShadow || rootPaths.size === 1) {
          for (const prevRelPath of rootPaths) {
            byRelPath.delete(prevRelPath);
          }
        }
      }
      byRelPath.set(item.relPath, item);
    }

    return [...byRelPath.values()].sort((a, b) =>
      a.relPath < b.relPath ? -1 : a.relPath > b.relPath ? 1 : 0,
    );
  }

  const rootEntities = loadLayer(inputDir, "entity", "root");
  const rootAttachables = loadLayer(inputDir, "attachables", "root");
  const rootParticles = loadLayer(inputDir, "particles", "root");

  const subpackDir = subpack ? path.join(inputDir, "subpacks", subpack) : null;
  const subpackEntities = subpackDir ? loadLayer(subpackDir, "entity", `subpacks/${subpack}`) : [];
  const subpackAttachables = subpackDir
    ? loadLayer(subpackDir, "attachables", `subpacks/${subpack}`)
    : [];
  const subpackParticles = subpackDir
    ? loadLayer(subpackDir, "particles", `subpacks/${subpack}`)
    : [];

  const entities = mergeCategory(
    rootEntities,
    subpackEntities,
    (item) => {
      const id = item.doc?.["minecraft:client_entity"]?.description?.identifier;
      return typeof id === "string" && id.length > 0 ? id : null;
    },
    true,
  );

  const attachables = mergeCategory(
    rootAttachables,
    subpackAttachables,
    (item) => {
      const id = item.doc?.["minecraft:attachable"]?.description?.identifier;
      if (typeof id !== "string" || id.length === 0) {
        return null;
      }
      const isPlayer = item.relPath.toLowerCase().endsWith(".player.json") ? "player" : "mob";
      return `${id}::${isPlayer}`;
    },
    false,
  );

  const particles = mergeCategory(
    rootParticles,
    subpackParticles,
    (item) => {
      const id = item.doc?.particle_effect?.description?.identifier;
      return typeof id === "string" && id.length > 0 ? id : null;
    },
    true,
  );

  // Resolve textures/flipbook_textures.json: subpack takes precedence over root
  let flipbooks = null;
  const flipbookCandidates = [];
  if (subpackDir) {
    flipbookCandidates.push({
      absPath: path.join(subpackDir, "textures", "flipbook_textures.json"),
      sourceLayer: `subpacks/${subpack}`,
    });
  }
  flipbookCandidates.push({
    absPath: path.join(inputDir, "textures", "flipbook_textures.json"),
    sourceLayer: "root",
  });

  for (const candidate of flipbookCandidates) {
    if (!fs.existsSync(candidate.absPath) || !fs.statSync(candidate.absPath).isFile()) {
      continue;
    }
    try {
      const raw = fs.readFileSync(candidate.absPath, "utf8");
      const doc = parseJsoncBomSafe(raw, candidate.absPath);
      if (!Array.isArray(doc)) {
        warnings.push(
          `textures/flipbook_textures.json (${candidate.sourceLayer}): expected a JSON array; skipped`,
        );
      } else {
        flipbooks = {
          relPath: "textures/flipbook_textures.json",
          absPath: candidate.absPath,
          doc,
          sourceLayer: candidate.sourceLayer,
        };
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      warnings.push(
        `textures/flipbook_textures.json (${candidate.sourceLayer}): failed to parse JSONC (${msg}); skipped`,
      );
    }
    break;
  }

  return { entities, attachables, particles, flipbooks, warnings };
}

/**
 * Reads a human-friendly source pack name from manifest.json and texts/en_US.lang.
 *
 * @param {string} inputDir
 * @param {Record<string, any>} sourceManifest
 * @returns {string}
 */
function resolveSourcePackName(inputDir, sourceManifest) {
  let rawName =
    typeof sourceManifest?.header?.name === "string" ? sourceManifest.header.name.trim() : "";

  if (!rawName || rawName === "pack.name") {
    const langPath = path.join(inputDir, "texts", "en_US.lang");
    if (fs.existsSync(langPath)) {
      const langText = fs.readFileSync(langPath, "utf8").replace(/^\uFEFF/, "");
      for (const line of langText.replace(/\r\n/g, "\n").split("\n")) {
        if (line.startsWith("pack.name=")) {
          rawName = line.slice("pack.name=".length).split("#")[0].trim();
          break;
        }
      }
    }
  }

  // Strip Minecraft formatting codes (\u00a7X) and normalize whitespace
  const cleaned = rawName
    .replace(/\u00a7./g, "")
    .replace(/[\r\n\t]+/g, " ")
    .trim();
  return cleaned || "Third-Party RP";
}

/**
 * Builds the overlay manifest.json object with deterministic RFC-4122 v4 UUIDs.
 *
 * @param {{
 *   sourceUuid: string,
 *   subpack: string | null,
 *   galliumVersion: [number, number, number],
 *   reservedUuids: Set<string>,
 * }} params
 * @returns {Record<string, any>}
 */
export function buildOverlayManifest({ sourceUuid, subpack, galliumVersion, reservedUuids }) {
  const scopeTag = subpack || "root";
  const headerUuid = deriveDeterministicUuidV4(`gallium-rp-overlay:header:${sourceUuid}:${scopeTag}`);
  const moduleUuid = deriveDeterministicUuidV4(`gallium-rp-overlay:module:${sourceUuid}:${scopeTag}`);

  const lowerSource = sourceUuid.toLowerCase();
  if (headerUuid === moduleUuid) {
    throw new Error("Derived overlay header and module UUIDs unexpectedly collided");
  }
  if (headerUuid === lowerSource || moduleUuid === lowerSource) {
    throw new Error("Derived overlay UUID unexpectedly collided with source pack UUID");
  }
  if (reservedUuids.has(headerUuid) || reservedUuids.has(moduleUuid)) {
    throw new Error("Derived overlay UUID unexpectedly collided with a Gallium pack UUID");
  }

  return {
    format_version: 2,
    header: {
      name: "pack.name",
      description: "pack.description",
      uuid: headerUuid,
      version: [...galliumVersion],
      min_engine_version: [1, 21, 120],
    },
    modules: [
      {
        description: "Gallium Culling Overlay Resource Pack",
        type: "resources",
        uuid: moduleUuid,
        version: [...galliumVersion],
      },
    ],
    capabilities: ["pbr"],
    metadata: {
      authors: ["ishikawamodz"],
      product_type: "addon",
    },
  };
}

/**
 * Builds the overlay texts/en_US.lang content.
 *
 * @param {{ sourceName: string, subpack: string | null, galliumVersionString: string }} params
 * @returns {string}
 */
export function buildOverlayLang({ sourceName, subpack, galliumVersionString }) {
  const subpackSuffix = subpack ? ` (${subpack})` : "";
  const packName = `Gallium Overlay - ${sourceName}${subpackSuffix} v${galliumVersionString}`;
  const packDesc =
    `Local Gallium v${galliumVersionString} culling overlay for ${sourceName}${subpackSuffix}. ` +
    "Place ABOVE the third-party resource pack (and above Gallium RP) to enable occlusion/pile/crowd culling while keeping third-party models, textures, and animations.";
  return `pack.name=${packName}\npack.description=${packDesc}\n`;
}

/**
 * Generates the plain-text UTF-8 LF audit report.
 *
 * @param {Record<string, any>} summary
 * @returns {string}
 */
export function formatAuditReport(summary) {
  const lines = [];
  lines.push("Gallium RP Culling Overlay Patcher Report");
  lines.push("=========================================");
  lines.push(`Input RP:          ${summary.inputDir}`);
  lines.push(`Source Pack Name:  ${summary.sourceName}`);
  lines.push(`Source Pack UUID:  ${summary.sourceUuid}`);
  lines.push(`Subpack:           ${summary.subpack ?? "(root)"}`);
  lines.push(`Output Archive:    ${summary.outPath}`);
  lines.push(`Gallium Version:   v${summary.galliumVersionString}`);
  lines.push(`Overlay Header ID: ${summary.overlayHeaderUuid}`);
  lines.push(`Overlay Module ID: ${summary.overlayModuleUuid}`);
  lines.push(`Patch Attachables: ${summary.patchAttachables ? "yes" : "no (--no-attachables)"}`);
  lines.push(`Scale Particles:   ${summary.patchParticles ? "yes" : "no (--no-particles)"}`);
  lines.push(`Scale Flipbooks:   ${summary.patchFlipbooks ? "yes" : "no (--no-flipbooks)"}`);
  lines.push(`Include Leaves:    ${summary.includeLeaves ? "yes (--include-leaves)" : "no"}`);
  lines.push("");
  lines.push("Summary Counts");
  lines.push("--------------");
  lines.push(`Entities scanned:     ${summary.entitiesScanned}`);
  lines.push(`Entities patched:     ${summary.patchedEntities.length}`);
  lines.push(`Entities skipped:     ${summary.skippedEntities.length}`);
  lines.push(`Attachables scanned:  ${summary.attachablesScanned}`);
  lines.push(`Attachables patched:  ${summary.patchedAttachables.length}`);
  lines.push(`Attachables skipped:  ${summary.skippedAttachables.length}`);
  lines.push(`Particles scanned:    ${summary.particlesScanned}`);
  lines.push(`Particles scaled:     ${summary.patchedParticles.length}`);
  lines.push(`Particles skipped:    ${summary.skippedParticles.length}`);
  lines.push(
    `Flipbooks scaled:     ${summary.flipbookEntriesScaled}${
      summary.flipbooksEmitted && summary.flipbooksSourceLayer
        ? ` (layer=${summary.flipbooksSourceLayer})`
        : !summary.patchFlipbooks
          ? " (--no-flipbooks)"
          : " (not found)"
    }`,
  );
  lines.push(`Fast leaf textures:   ${summary.includedLeaves.length}`);
  lines.push(`Warnings:             ${summary.warnings.length}`);
  lines.push(`Total archive entries:${summary.archiveEntryCount}`);
  lines.push(`Archive size (bytes): ${summary.archiveBytes}`);

  lines.push("");
  lines.push(`Patched Entities (${summary.patchedEntities.length})`);
  lines.push("----------------");
  if (summary.patchedEntities.length === 0) {
    lines.push("  (none)");
  } else {
    for (const item of summary.patchedEntities) {
      lines.push(
        `  - ${item.relPath} [${item.identifier}] (layer=${item.sourceLayer}, base_dist=${item.baseDist}, wrapped_rc=${item.wrappedCount})`,
      );
    }
  }

  lines.push("");
  lines.push(`Patched Attachables (${summary.patchedAttachables.length})`);
  lines.push("-------------------");
  if (summary.patchedAttachables.length === 0) {
    lines.push("  (none)");
  } else {
    for (const item of summary.patchedAttachables) {
      lines.push(
        `  - ${item.relPath} [${item.identifier}] (layer=${item.sourceLayer}, wrapped_rc=${item.wrappedCount}, armor_gate=${item.armorDistanceGated ? "yes" : "no"})`,
      );
    }
  }

  if (summary.skippedAttachables.length > 0) {
    lines.push("");
    lines.push(`Skipped Attachables (${summary.skippedAttachables.length})`);
    lines.push("-------------------");
    for (const item of summary.skippedAttachables) {
      lines.push(`  - ${item.relPath} [${item.identifier ?? "unknown"}]: ${item.reason}`);
    }
  }

  if (summary.patchedParticles.length > 0) {
    lines.push("");
    lines.push(`Scaled Particles (${summary.patchedParticles.length})`);
    lines.push("----------------");
    for (const item of summary.patchedParticles) {
      lines.push(
        `  - ${item.relPath} [${item.identifier ?? "unknown"}] (layer=${item.sourceLayer}, tier=${item.tier}, ratio=${item.ratio}, fields=${item.scaledFieldsCount})`,
      );
    }
  }

  if (summary.includedLeaves.length > 0) {
    lines.push("");
    lines.push(`Fast Leaf Textures (${summary.includedLeaves.length})`);
    lines.push("------------------");
    for (const leafRelPath of summary.includedLeaves) {
      lines.push(`  - ${leafRelPath}`);
    }
  }

  if (summary.warnings.length > 0) {
    lines.push("");
    lines.push(`Warnings (${summary.warnings.length})`);
    lines.push("--------");
    for (const warn of summary.warnings) {
      lines.push(`  - ${warn}`);
    }
  }

  lines.push("");
  return `${lines.join("\n")}`;
}

/**
 * Runs the full RP overlay patcher pipeline and writes the output .mcpack and .report.txt.
 *
 * @param {{
 *   inputDir: string,
 *   outPath: string,
 *   subpack?: string | null,
 *   reportPath?: string | null,
 *   noAttachables?: boolean,
 *   noParticles?: boolean,
 *   noFlipbooks?: boolean,
 *   includeLeaves?: boolean,
 *   repoRoot?: string,
 * }} options
 */
export function runPatchRpCulling(options) {
  const inputDir = path.resolve(options.inputDir);
  const outPath = path.resolve(options.outPath);
  const subpack = options.subpack ? String(options.subpack).trim() : null;
  const reportPath = options.reportPath
    ? path.resolve(options.reportPath)
    : `${outPath}.report.txt`;
  const patchAttachablesFlag = !options.noAttachables;
  const patchParticlesFlag = !options.noParticles;
  const patchFlipbooksFlag = !options.noFlipbooks;
  const includeLeavesFlag = Boolean(options.includeLeaves);
  const repoRoot = options.repoRoot ? path.resolve(options.repoRoot) : DEFAULT_REPO_ROOT;

  if (!fs.existsSync(inputDir) || !fs.statSync(inputDir).isDirectory()) {
    throw new Error(`Input directory does not exist: ${inputDir}`);
  }

  const sourceManifestPath = path.join(inputDir, "manifest.json");
  if (!fs.existsSync(sourceManifestPath)) {
    throw new Error(`Missing manifest.json in input resource pack: ${sourceManifestPath}`);
  }

  const sourceManifest = parseJsoncBomSafe(
    fs.readFileSync(sourceManifestPath, "utf8"),
    sourceManifestPath,
  );
  const sourceUuid =
    typeof sourceManifest?.header?.uuid === "string" ? sourceManifest.header.uuid.trim() : "";
  if (!sourceUuid) {
    throw new Error(`Missing header.uuid in ${sourceManifestPath}`);
  }

  // Validate --subpack if provided
  if (subpack) {
    const validSubpacks = Array.isArray(sourceManifest?.subpacks)
      ? sourceManifest.subpacks
          .map((sp) => (typeof sp?.folder_name === "string" ? sp.folder_name : null))
          .filter(Boolean)
      : [];
    const safeSubpackPath = path.resolve(inputDir, "subpacks", subpack);
    const subpacksRoot = path.resolve(inputDir, "subpacks");
    const isInsideSubpacks =
      safeSubpackPath.startsWith(`${subpacksRoot}${path.sep}`) &&
      fs.existsSync(safeSubpackPath) &&
      fs.statSync(safeSubpackPath).isDirectory();
    if (!isInsideSubpacks) {
      const validList = validSubpacks.length > 0 ? validSubpacks.join(", ") : "(none declared)";
      throw new Error(
        `Subpack "subpacks/${subpack}" not found in ${inputDir}. Valid manifest subpacks: ${validList}`,
      );
    }
  }

  const gallium = loadGalliumMetadata(repoRoot);
  const resolved = resolveEffectivePackFiles(inputDir, subpack);
  const warnings = [...resolved.warnings];

  const patchedEntities = [];
  const skippedEntities = [];
  const archiveEntries = [];

  for (const item of resolved.entities) {
    const id = item.doc?.["minecraft:client_entity"]?.description?.identifier;
    if (typeof id !== "string" || !gallium.baseDistByIdentifier.has(id)) {
      skippedEntities.push({
        relPath: item.relPath,
        identifier: typeof id === "string" ? id : null,
        reason: "identifier not in Gallium CULLABLE_ENTITY_NAMES",
      });
      continue;
    }

    const baseDist = gallium.baseDistByIdentifier.get(id);
    const result = patchClientEntity(item.doc, baseDist, item.relPath);
    warnings.push(...result.warnings);
    if (result.patched) {
      patchedEntities.push({
        relPath: item.relPath,
        identifier: id,
        sourceLayer: item.sourceLayer,
        baseDist,
        wrappedCount: result.wrappedCount,
      });
      archiveEntries.push({
        name: item.relPath,
        data: Buffer.from(`${JSON.stringify(result.doc, null, 2)}\n`, "utf8"),
      });
    }
  }

  const patchedAttachables = [];
  const skippedAttachables = [];

  if (patchAttachablesFlag) {
    for (const item of resolved.attachables) {
      const result = patchAttachable(
        item.doc,
        item.relPath,
        gallium.attachableIdentifiers,
        gallium.humanoidArmorIdentifiers,
      );
      warnings.push(...result.warnings);
      if (result.patched) {
        patchedAttachables.push({
          relPath: item.relPath,
          identifier: result.identifier,
          sourceLayer: item.sourceLayer,
          wrappedCount: result.wrappedCount,
          armorDistanceGated: result.armorDistanceGated,
        });
        archiveEntries.push({
          name: item.relPath,
          data: Buffer.from(`${JSON.stringify(result.doc, null, 2)}\n`, "utf8"),
        });
      } else {
        skippedAttachables.push({
          relPath: item.relPath,
          identifier: result.identifier,
          reason: result.skipReason ?? "skipped",
        });
      }
    }
  }

  const patchedParticles = [];
  const skippedParticles = [];

  if (patchParticlesFlag) {
    for (const item of resolved.particles) {
      const rawId = item.doc?.particle_effect?.description?.identifier;
      const identifier = typeof rawId === "string" && rawId.length > 0 ? rawId : null;
      const result = reduceVanillaParticle(item.doc);
      if (result.changed) {
        patchedParticles.push({
          relPath: item.relPath,
          identifier,
          sourceLayer: item.sourceLayer,
          tier: result.tier,
          ratio: result.ratio,
          collisionStripped: result.collisionStripped,
          scaledFieldsCount: result.scaledFields.length,
        });
        archiveEntries.push({
          name: item.relPath,
          data: Buffer.from(`${JSON.stringify(result.doc, null, 2)}\n`, "utf8"),
        });
      } else {
        skippedParticles.push({
          relPath: item.relPath,
          identifier,
          reason:
            result.tier === "preserved"
              ? "preserved single-cue particle"
              : "no scalable particle fields",
        });
      }
    }
  }

  let flipbooksEmitted = false;
  let flipbookEntriesScaled = 0;
  let flipbooksSourceLayer = null;

  if (patchFlipbooksFlag && resolved.flipbooks) {
    const scaledFlipbooks = scaleFlipbookTextures(resolved.flipbooks.doc);
    if (scaledFlipbooks.length > 0) {
      flipbooksEmitted = true;
      flipbookEntriesScaled = scaledFlipbooks.length;
      flipbooksSourceLayer = resolved.flipbooks.sourceLayer;
      archiveEntries.push({
        name: "textures/flipbook_textures.json",
        data: Buffer.from(`${JSON.stringify(scaledFlipbooks, null, 2)}\n`, "utf8"),
      });
    }
  }

  const includedLeaves = [];
  if (includeLeavesFlag) {
    for (const leaf of gallium.leafBlockTextures) {
      includedLeaves.push(leaf.relPath);
      archiveEntries.push({
        name: leaf.relPath,
        data: leaf.data,
      });
    }
  }

  const sourceName = resolveSourcePackName(inputDir, sourceManifest);
  const overlayManifest = buildOverlayManifest({
    sourceUuid,
    subpack,
    galliumVersion: gallium.galliumVersion,
    reservedUuids: gallium.reservedUuids,
  });
  const overlayLang = buildOverlayLang({
    sourceName,
    subpack,
    galliumVersionString: gallium.galliumVersionString,
  });

  archiveEntries.push(
    {
      name: "manifest.json",
      data: Buffer.from(`${JSON.stringify(overlayManifest, null, 2)}\n`, "utf8"),
    },
    {
      name: "texts/en_US.lang",
      data: Buffer.from(overlayLang, "utf8"),
    },
    {
      name: "animations/lease.animation.json",
      data: gallium.leaseAnimationRaw,
    },
  );

  const zipBuffer = writeZipFile(outPath, archiveEntries);

  const summary = {
    inputDir,
    sourceName,
    sourceUuid,
    subpack,
    outPath,
    reportPath,
    galliumVersionString: gallium.galliumVersionString,
    overlayHeaderUuid: overlayManifest.header.uuid,
    overlayModuleUuid: overlayManifest.modules[0].uuid,
    patchAttachables: patchAttachablesFlag,
    patchParticles: patchParticlesFlag,
    patchFlipbooks: patchFlipbooksFlag,
    includeLeaves: includeLeavesFlag,
    entitiesScanned: resolved.entities.length,
    patchedEntities,
    skippedEntities,
    attachablesScanned: resolved.attachables.length,
    patchedAttachables,
    skippedAttachables,
    particlesScanned: resolved.particles.length,
    patchedParticles,
    skippedParticles,
    flipbooksEmitted,
    flipbookEntriesScaled,
    flipbooksSourceLayer,
    includedLeaves,
    warnings,
    archiveEntryCount: archiveEntries.length,
    archiveBytes: zipBuffer.length,
  };

  const reportText = formatAuditReport(summary);
  fs.mkdirSync(path.dirname(reportPath), { recursive: true });
  fs.writeFileSync(reportPath, reportText, "utf8");

  return { summary, reportText };
}

/**
 * Parses CLI arguments for tools/patch-rp-culling.mjs.
 *
 * @param {string[]} argv
 */
export function parseCliArgs(argv) {
  const args = {
    inputDir: null,
    outPath: null,
    subpack: null,
    reportPath: null,
    noAttachables: false,
    noParticles: false,
    noFlipbooks: false,
    includeLeaves: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === "--help" || token === "-h") {
      args.help = true;
    } else if (token === "--no-attachables") {
      args.noAttachables = true;
    } else if (token === "--no-particles") {
      args.noParticles = true;
    } else if (token === "--no-flipbooks") {
      args.noFlipbooks = true;
    } else if (token === "--include-leaves") {
      args.includeLeaves = true;
    } else if (token === "--input" && i + 1 < argv.length) {
      args.inputDir = argv[++i];
    } else if (token.startsWith("--input=")) {
      args.inputDir = token.slice("--input=".length);
    } else if (token === "--out" && i + 1 < argv.length) {
      args.outPath = argv[++i];
    } else if (token.startsWith("--out=")) {
      args.outPath = token.slice("--out=".length);
    } else if (token === "--subpack" && i + 1 < argv.length) {
      args.subpack = argv[++i];
    } else if (token.startsWith("--subpack=")) {
      args.subpack = token.slice("--subpack=".length);
    } else if (token === "--report" && i + 1 < argv.length) {
      args.reportPath = argv[++i];
    } else if (token.startsWith("--report=")) {
      args.reportPath = token.slice("--report=".length);
    } else {
      throw new Error(`Unknown or incomplete CLI argument: ${token}`);
    }
  }

  return args;
}

function printUsage() {
  console.log(
    [
      "Usage:",
      "  node tools/patch-rp-culling.mjs \\",
      "    --input <path-to-unpacked-rp> \\",
      "    --out <path-to-output.mcpack> \\",
      "    [--subpack <folder_name>] \\",
      "    [--report <path-to-report.txt>] \\",
      "    [--no-attachables] \\",
      "    [--no-particles] \\",
      "    [--no-flipbooks] \\",
      "    [--include-leaves]",
    ].join("\n"),
  );
}

const isMain =
  process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isMain) {
  try {
    const cli = parseCliArgs(process.argv.slice(2));
    if (cli.help) {
      printUsage();
      process.exit(0);
    }
    if (!cli.inputDir || !cli.outPath) {
      printUsage();
      throw new Error("Both --input and --out are required.");
    }

    const { summary } = runPatchRpCulling(cli);
    console.log(
      `[patch-rp-culling] Wrote ${summary.outPath} (${summary.archiveEntryCount} entries, ${summary.archiveBytes} bytes)`,
    );
    console.log(
      `[patch-rp-culling] Patched ${summary.patchedEntities.length}/${summary.entitiesScanned} entities, ${summary.patchedAttachables.length}/${summary.attachablesScanned} attachables, ${summary.patchedParticles.length}/${summary.particlesScanned} particles, ${summary.flipbookEntriesScaled} flipbook(s), ${summary.includedLeaves.length} leaf texture(s), ${summary.warnings.length} warning(s)`,
    );
    console.log(`[patch-rp-culling] Audit report: ${summary.reportPath}`);
  } catch (err) {
    console.error(`[patch-rp-culling] ERROR: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
}
