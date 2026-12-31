import fs from "node:fs";
import path from "node:path";
import { parseJsonc } from "../lib/jsonc.mjs";
import { assertValidUtf8Text } from "../lib/textHygiene.mjs";
import {
  ALLOWED_STABLE_SERVER_UI_VERSIONS,
  ALLOWED_STABLE_SERVER_VERSIONS,
} from "./scripts.mjs";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const SEMVER_REGEX = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
const VALID_MODULE_TYPES = new Set([
  "resources",
  "data",
  "client_data",
  "interface",
  "world_template",
  "script",
  "skin_pack",
]);

const MIN_PBR_RP_ENGINE_VERSION = [1, 21, 120];

function isIntTriple(value) {
  return (
    Array.isArray(value) &&
    value.length === 3 &&
    value.every((n) => typeof n === "number" && Number.isInteger(n) && n >= 0)
  );
}

function isSemver(value) {
  return typeof value === "string" && SEMVER_REGEX.test(value);
}

/**
 * Extracts a numeric [major, minor, patch] triple from either an integer array
 * or a SemVer string ("major.minor.patch...").
 *
 * @param {unknown} value
 * @returns {[number, number, number] | null}
 */
export function extractVersionTriple(value) {
  if (isIntTriple(value)) {
    return [value[0], value[1], value[2]];
  }
  if (typeof value === "string") {
    const match = value.match(/^(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/);
    if (match) {
      return [Number(match[1]), Number(match[2]), Number(match[3])];
    }
  }
  return null;
}

/**
 * Compares two numeric [major, minor, patch] version triples.
 * Returns -1 when a < b, 0 when equal, and 1 when a > b.
 *
 * @param {[number, number, number]} a
 * @param {[number, number, number]} b
 * @returns {-1 | 0 | 1}
 */
export function compareVersionTriples(a, b) {
  for (let i = 0; i < 3; i++) {
    if (a[i] !== b[i]) {
      return a[i] < b[i] ? -1 : 1;
    }
  }
  return 0;
}

/**
 * Validates and normalizes a version field according to manifest format_version.
 *
 * @param {unknown} value
 * @param {number} formatVersion
 * @param {boolean} [allowSemverInV2=false]
 * @returns {{ ok: boolean, canonical: string | null, reason?: string }}
 */
function parseVersion(value, formatVersion, allowSemverInV2 = false) {
  if (formatVersion === 2) {
    if (isIntTriple(value)) {
      return { ok: true, canonical: value.join(".") };
    }
    if (allowSemverInV2 && isSemver(value)) {
      return { ok: true, canonical: value };
    }
    return {
      ok: false,
      canonical: null,
      reason: allowSemverInV2
        ? "expected [major, minor, patch] integer array or SemVer string"
        : "expected [major, minor, patch] integer array for format_version 2",
    };
  }

  if (formatVersion === 3) {
    if (isSemver(value)) {
      return { ok: true, canonical: value };
    }
    return {
      ok: false,
      canonical: null,
      reason: "expected SemVer string for format_version 3",
    };
  }

  return { ok: false, canonical: null, reason: `unsupported format_version ${formatVersion}` };
}

/**
 * Recursively discovers all directories containing a manifest.json under packsDir.
 * Cleanly ignores empty placeholder pack folders (holding only .gitkeep).
 *
 * @param {string} packsDir
 * @returns {string[]} sorted array of absolute paths to manifest.json files
 */
export function discoverManifests(packsDir) {
  const manifests = [];
  if (!fs.existsSync(packsDir)) {
    return manifests;
  }

  function walk(dir) {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

    const hasManifest = entries.some((e) => e.isFile() && e.name === "manifest.json");
    if (hasManifest) {
      manifests.push(path.join(dir, "manifest.json"));
      // Do not descend inside a pack directory looking for nested packs
      return;
    }

    for (const entry of entries) {
      if (entry.isDirectory() && !entry.name.startsWith(".")) {
        walk(path.join(dir, entry.name));
      }
    }
  }

  walk(packsDir);
  return manifests;
}

/**
 * Parses a Bedrock .lang file into a key->value Map.
 *
 * @param {string} content
 * @returns {Map<string, string>}
 */
function parseLangFile(content) {
  const map = new Map();
  const lines = content.split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) {
      continue;
    }
    const eqIndex = line.indexOf("=");
    if (eqIndex <= 0) {
      continue;
    }
    const key = line.slice(0, eqIndex).trim();
    // Bedrock .lang supports inline trailing `## comment`
    let val = line.slice(eqIndex + 1);
    const commentIdx = val.indexOf("\t#");
    if (commentIdx !== -1) {
      val = val.slice(0, commentIdx);
    }
    const doubleHashIdx = val.indexOf("##");
    if (doubleHashIdx !== -1) {
      val = val.slice(0, doubleHashIdx);
    }
    map.set(key, val.trim());
  }
  return map;
}

/**
 * Validates all pack manifests and localization files under packsDir.
 *
 * @param {string} packsDir
 * @returns {{ ok: boolean, errors: string[], packs: Array<object>, filesChecked: number }}
 */
export function checkManifests(packsDir) {
  const errors = [];
  const manifestPaths = discoverManifests(packsDir);
  const packs = [];
  const uuidRegistry = new Map(); // uuid -> description of first occurrence
  const headerByUuid = new Map(); // header uuid -> pack info

  function registerUuid(uuid, label, manifestPath) {
    if (typeof uuid !== "string" || !UUID_REGEX.test(uuid)) {
      errors.push(
        `${manifestPath}: ${label} "${String(uuid)}" is not a valid lowercase RFC-4122 UUID`,
      );
      return false;
    }
    if (uuidRegistry.has(uuid)) {
      errors.push(
        `${manifestPath}: duplicate UUID "${uuid}" in ${label} (already used by ${uuidRegistry.get(uuid)})`,
      );
      return false;
    }
    uuidRegistry.set(uuid, `${manifestPath} (${label})`);
    return true;
  }

  for (const manifestPath of manifestPaths) {
    const packDir = path.dirname(manifestPath);
    const relPackPath = path.relative(packsDir, packDir).split(path.sep).join("/");

    let manifest;
    try {
      const raw = assertValidUtf8Text(manifestPath);
      manifest = parseJsonc(raw, manifestPath);
    } catch (err) {
      errors.push(err instanceof Error ? err.message : String(err));
      continue;
    }

    if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) {
      errors.push(`${manifestPath}: manifest root must be a JSON object`);
      continue;
    }

    const fmt = manifest.format_version;
    if (fmt !== 2 && fmt !== 3) {
      errors.push(`${manifestPath}: unsupported format_version "${String(fmt)}" (expected 2 or 3)`);
      continue;
    }

    const header = manifest.header;
    if (!header || typeof header !== "object" || Array.isArray(header)) {
      errors.push(`${manifestPath}: missing or invalid "header" object`);
      continue;
    }

    if (typeof header.name !== "string" || header.name.trim().length === 0) {
      errors.push(`${manifestPath}: header.name must be a non-empty string`);
    } else if (header.name !== "pack.name") {
      errors.push(`${manifestPath}: header.name must be "pack.name" (got "${header.name}")`);
    }
    if (typeof header.description !== "string" || header.description.trim().length === 0) {
      errors.push(`${manifestPath}: header.description must be a non-empty string`);
    }

    const headerUuidValid = registerUuid(header.uuid, "header.uuid", manifestPath);

    const headerVer = parseVersion(header.version, fmt, false);
    const headerVersionTriple = headerVer.ok ? extractVersionTriple(header.version) : null;
    if (!headerVer.ok) {
      errors.push(`${manifestPath}: invalid header.version (${headerVer.reason})`);
    }

    let minEngineTriple = null;
    if (header.min_engine_version !== undefined) {
      const minVer = parseVersion(header.min_engine_version, fmt, false);
      if (!minVer.ok) {
        errors.push(`${manifestPath}: invalid header.min_engine_version (${minVer.reason})`);
      } else {
        minEngineTriple = extractVersionTriple(header.min_engine_version);
      }
    } else if (fmt === 2) {
      errors.push(`${manifestPath}: header.min_engine_version is required for format_version 2`);
    }

    const modules = manifest.modules;
    const moduleTypes = new Set();
    if (!Array.isArray(modules) || modules.length === 0) {
      errors.push(`${manifestPath}: "modules" must be a non-empty array`);
    } else {
      for (let i = 0; i < modules.length; i++) {
        const mod = modules[i];
        if (!mod || typeof mod !== "object" || Array.isArray(mod)) {
          errors.push(`${manifestPath}: modules[${i}] must be an object`);
          continue;
        }
        if (typeof mod.type !== "string" || !VALID_MODULE_TYPES.has(mod.type)) {
          errors.push(`${manifestPath}: modules[${i}].type "${String(mod.type)}" is invalid`);
        } else {
          moduleTypes.add(mod.type);
        }

        registerUuid(mod.uuid, `modules[${i}].uuid`, manifestPath);

        const modVer = parseVersion(mod.version, fmt, false);
        if (!modVer.ok) {
          errors.push(`${manifestPath}: invalid modules[${i}].version (${modVer.reason})`);
        }

        if (mod.type === "script") {
          if (mod.language !== undefined && mod.language !== "javascript") {
            errors.push(
              `${manifestPath}: modules[${i}].language must be "javascript" (got "${String(mod.language)}")`,
            );
          }
          if (typeof mod.entry !== "string" || mod.entry.trim().length === 0) {
            errors.push(`${manifestPath}: script module modules[${i}] must define a non-empty "entry"`);
          } else {
            const entryPath = path.resolve(packDir, mod.entry);
            if (!fs.existsSync(entryPath) || !fs.statSync(entryPath).isFile()) {
              errors.push(
                `${manifestPath}: script module entry "${mod.entry}" does not exist (${entryPath})`,
              );
            }
          }
        }
      }
    }

    // Validate capabilities uniformly across all first-party packs
    if (manifest.capabilities !== undefined) {
      if (!Array.isArray(manifest.capabilities)) {
        errors.push(`${manifestPath}: "capabilities" must be an array`);
      } else if (manifest.capabilities.includes("script_eval")) {
        errors.push(
          `${manifestPath}: legacy/deprecated capability "script_eval" is forbidden`,
        );
      }
    }

    // Require achievement-safe metadata.product_type === "addon" on every manifest
    if (
      !manifest.metadata ||
      typeof manifest.metadata !== "object" ||
      Array.isArray(manifest.metadata) ||
      manifest.metadata.product_type !== "addon"
    ) {
      errors.push(
        `${manifestPath}: manifest must include "metadata": { "product_type": "addon" }`,
      );
    }

    const isRp = moduleTypes.has("resources");
    const isBp = moduleTypes.has("data") || moduleTypes.has("script");

    // Uniform first-party RP rules (Vibrant Visuals PBR capability, no pack_scope, min_engine_version >= 1.21.120)
    if (isRp) {
      if (!Array.isArray(manifest.capabilities) || !manifest.capabilities.includes("pbr")) {
        errors.push(
          `${manifestPath}: RP manifest must include top-level "capabilities": ["pbr"]`,
        );
      }
      if ("pack_scope" in header || "pack_scope" in manifest) {
        errors.push(`${manifestPath}: RP manifest must not include "pack_scope"`);
      }
      if (header.min_engine_version === undefined) {
        if (fmt !== 2) {
          errors.push(
            `${manifestPath}: RP manifest must define header.min_engine_version >= ${MIN_PBR_RP_ENGINE_VERSION.join(".")}`,
          );
        }
      } else if (
        minEngineTriple !== null &&
        compareVersionTriples(minEngineTriple, MIN_PBR_RP_ENGINE_VERSION) < 0
      ) {
        errors.push(
          `${manifestPath}: RP manifest header.min_engine_version (${minEngineTriple.join(".")}) must be >= ${MIN_PBR_RP_ENGINE_VERSION.join(".")}`,
        );
      }
    }

    // Validate UTF-8 and zero control/NUL bytes across every .lang file in texts/
    const textsDir = path.join(packDir, "texts");
    const validatedLangContent = new Map();
    if (fs.existsSync(textsDir) && fs.statSync(textsDir).isDirectory()) {
      const langEntries = fs
        .readdirSync(textsDir, { withFileTypes: true })
        .filter((e) => e.isFile() && e.name.endsWith(".lang"))
        .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
      for (const entry of langEntries) {
        const langFilePath = path.join(textsDir, entry.name);
        try {
          validatedLangContent.set(langFilePath, assertValidUtf8Text(langFilePath));
        } catch (err) {
          errors.push(err instanceof Error ? err.message : String(err));
        }
      }
    }

    // Localization verification whenever header.name or header.description uses pack.* keys
    const requiredLangKeys = [];
    if (typeof header.name === "string" && header.name.startsWith("pack.")) {
      requiredLangKeys.push(header.name);
    }
    if (typeof header.description === "string" && header.description.startsWith("pack.")) {
      requiredLangKeys.push(header.description);
    }

    if (requiredLangKeys.length > 0) {
      const languagesJsonPath = path.join(packDir, "texts", "languages.json");
      const enUsLangPath = path.join(packDir, "texts", "en_US.lang");

      if (!fs.existsSync(languagesJsonPath)) {
        errors.push(`${manifestPath}: missing localization file ${languagesJsonPath}`);
      } else {
        try {
          const langs = parseJsonc(assertValidUtf8Text(languagesJsonPath), languagesJsonPath);
          if (!Array.isArray(langs) || !langs.includes("en_US")) {
            errors.push(`${languagesJsonPath}: must be a JSON array containing "en_US"`);
          }
        } catch (err) {
          errors.push(err instanceof Error ? err.message : String(err));
        }
      }

      if (!fs.existsSync(enUsLangPath)) {
        errors.push(`${manifestPath}: missing localization file ${enUsLangPath}`);
      } else if (validatedLangContent.has(enUsLangPath)) {
        const langMap = parseLangFile(validatedLangContent.get(enUsLangPath));
        for (const key of requiredLangKeys) {
          const val = langMap.get(key);
          if (!val || val.length === 0) {
            errors.push(`${enUsLangPath}: missing or empty localization key "${key}"`);
          } else if (key === "pack.name" && headerVersionTriple !== null) {
            const expectedVersion = headerVersionTriple.join(".");
            const expectedSuffix = ` v${expectedVersion}`;
            if (!val.endsWith(expectedSuffix)) {
              errors.push(
                `${enUsLangPath}: pack.name "${val}" must end with "${expectedSuffix}" to match manifest header.version ${expectedVersion}`,
              );
            }
          }
        }
      }
    }

    // Parse dependencies (first pass syntax/format; second pass cross-pack resolution)
    const parsedDeps = [];
    if (manifest.dependencies !== undefined) {
      if (!Array.isArray(manifest.dependencies)) {
        errors.push(`${manifestPath}: "dependencies" must be an array`);
      } else {
        for (let i = 0; i < manifest.dependencies.length; i++) {
          const dep = manifest.dependencies[i];
          if (!dep || typeof dep !== "object" || Array.isArray(dep)) {
            errors.push(`${manifestPath}: dependencies[${i}] must be an object`);
            continue;
          }

          const hasModuleName = typeof dep.module_name === "string" && dep.module_name.length > 0;
          const hasUuid = typeof dep.uuid === "string" && dep.uuid.length > 0;

          if (!hasModuleName && !hasUuid) {
            errors.push(
              `${manifestPath}: dependencies[${i}] must specify either "module_name" or "uuid"`,
            );
            continue;
          }

          if (hasModuleName) {
            // Explicitly allow SemVer string version on module_name dependencies in BOTH v2 and v3
            const depVer = parseVersion(dep.version, fmt, true);
            if (!depVer.ok) {
              errors.push(
                `${manifestPath}: invalid dependencies[${i}].version for module "${dep.module_name}" (${depVer.reason})`,
              );
            } else if (depVer.canonical && depVer.canonical.toLowerCase().includes("-beta")) {
              errors.push(
                `${manifestPath}: module dependency "${dep.module_name}" must not use beta version "${depVer.canonical}" (stable releases only)`,
              );
            } else if (
              dep.module_name === "@minecraft/server" &&
              depVer.canonical &&
              !ALLOWED_STABLE_SERVER_VERSIONS.has(depVer.canonical)
            ) {
              errors.push(
                `${manifestPath}: module dependency "@minecraft/server" version "${depVer.canonical}" is not in allowed stable versions (${[...ALLOWED_STABLE_SERVER_VERSIONS].join(", ")})`,
              );
            } else if (
              dep.module_name === "@minecraft/server-ui" &&
              depVer.canonical &&
              !ALLOWED_STABLE_SERVER_UI_VERSIONS.has(depVer.canonical)
            ) {
              errors.push(
                `${manifestPath}: module dependency "@minecraft/server-ui" version "${depVer.canonical}" is not in allowed stable versions (${[...ALLOWED_STABLE_SERVER_UI_VERSIONS].join(", ")})`,
              );
            }
            parsedDeps.push({ kind: "module", moduleName: dep.module_name, version: depVer.canonical });
          } else if (hasUuid) {
            if (!UUID_REGEX.test(dep.uuid)) {
              errors.push(
                `${manifestPath}: dependencies[${i}].uuid "${dep.uuid}" is not a valid lowercase RFC-4122 UUID`,
              );
            }
            const depVer = parseVersion(dep.version, fmt, false);
            if (!depVer.ok) {
              errors.push(
                `${manifestPath}: invalid dependencies[${i}].version for UUID "${dep.uuid}" (${depVer.reason})`,
              );
            }
            parsedDeps.push({ kind: "uuid", uuid: dep.uuid, version: depVer.canonical });
          }
        }
      }
    }

    const packInfo = {
      manifestPath,
      packDir,
      relPackPath,
      parentDir: path.dirname(packDir),
      folderName: path.basename(packDir),
      isBp,
      isRp,
      formatVersion: fmt,
      headerUuid: headerUuidValid ? header.uuid : null,
      versionCanonical: headerVer.canonical,
      versionTriple: headerVersionTriple,
      dependencies: parsedDeps,
      manifest,
    };

    packs.push(packInfo);
    if (packInfo.headerUuid) {
      headerByUuid.set(packInfo.headerUuid, packInfo);
    }
  }

  // Second pass: BP <-> RP mutual dependency UUID & version parity + dependency graph construction
  const packsByParent = new Map();
  const uuidEdges = new Map(); // headerUuid -> Set<depUuid>

  for (const pack of packs) {
    if (!packsByParent.has(pack.parentDir)) {
      packsByParent.set(pack.parentDir, []);
    }
    packsByParent.get(pack.parentDir).push(pack);

    if (pack.headerUuid && !uuidEdges.has(pack.headerUuid)) {
      uuidEdges.set(pack.headerUuid, new Set());
    }

    for (const dep of pack.dependencies) {
      if (dep.kind !== "uuid") {
        continue;
      }
      if (pack.headerUuid && dep.uuid === pack.headerUuid) {
        errors.push(
          `${pack.manifestPath}: self UUID dependency detected ("${dep.uuid}")`,
        );
        continue;
      }
      const target = headerByUuid.get(dep.uuid);
      if (!target) {
        errors.push(
          `${pack.manifestPath}: dependency UUID "${dep.uuid}" does not match any pack header UUID in workspace`,
        );
        continue;
      }
      if (pack.headerUuid) {
        uuidEdges.get(pack.headerUuid).add(dep.uuid);
      }
      if (dep.version && target.versionCanonical && dep.version !== target.versionCanonical) {
        errors.push(
          `${pack.manifestPath}: dependency version mismatch for "${dep.uuid}" (declared ${dep.version}, target ${target.manifestPath} is ${target.versionCanonical})`,
        );
      }
    }
  }

  // Build set of valid mutual sibling BP <-> RP pairs so cycle detection allows ONLY sibling BP <-> RP pairs
  const validSiblingPairs = new Set();
  for (const siblings of packsByParent.values()) {
    const bp = siblings.find((p) => p.folderName === "bp" && p.isBp);
    const rp = siblings.find((p) => p.folderName === "rp" && p.isRp);
    if (bp && rp && bp.headerUuid && rp.headerUuid) {
      validSiblingPairs.add([bp.headerUuid, rp.headerUuid].sort().join("|"));
    }
  }

  // Detect any cross-pack circular UUID dependencies (allowing ONLY sibling BP <-> RP pairs)
  const visitState = new Map(); // uuid -> 0 (unvisited) | 1 (visiting) | 2 (visited)
  const activeStack = [];
  const reportedCycles = new Set();

  function detectCycles(uuid) {
    visitState.set(uuid, 1);
    activeStack.push(uuid);

    const neighbors = uuidEdges.get(uuid);
    if (neighbors) {
      for (const nextUuid of neighbors) {
        const state = visitState.get(nextUuid) ?? 0;
        if (state === 1) {
          const cycleStart = activeStack.indexOf(nextUuid);
          const cycleNodes = activeStack.slice(cycleStart);
          const canonicalKey = [...cycleNodes].sort().join("|");
          if (cycleNodes.length === 2 && validSiblingPairs.has(canonicalKey)) {
            continue;
          }
          if (!reportedCycles.has(canonicalKey)) {
            reportedCycles.add(canonicalKey);
            const sourcePack = headerByUuid.get(uuid);
            const cyclePath = [...cycleNodes, nextUuid].join(" -> ");
            errors.push(
              `${sourcePack.manifestPath}: circular UUID dependency detected (${cyclePath})`,
            );
          }
        } else if (state === 0) {
          detectCycles(nextUuid);
        }
      }
    }

    activeStack.pop();
    visitState.set(uuid, 2);
  }

  for (const uuid of uuidEdges.keys()) {
    if ((visitState.get(uuid) ?? 0) === 0) {
      detectCycles(uuid);
    }
  }

  // Verify sibling bp/ + rp/ pairs link mutually in lockstep (BP <-> RP), and standalone packs have zero UUID dependencies
  for (const siblings of packsByParent.values()) {
    const bp = siblings.find((p) => p.folderName === "bp" && p.isBp);
    const rp = siblings.find((p) => p.folderName === "rp" && p.isRp);
    if (bp && rp) {
      if (bp.versionTriple && rp.versionTriple) {
        if (compareVersionTriples(bp.versionTriple, rp.versionTriple) !== 0) {
          errors.push(
            `${bp.manifestPath}: paired BP/RP header.version must match in lockstep (BP is ${bp.versionTriple.join(".")}, sibling RP ${rp.manifestPath} is ${rp.versionTriple.join(".")})`,
          );
        }
      }
      if (rp.headerUuid) {
        const rpDep = bp.dependencies.find((d) => d.kind === "uuid" && d.uuid === rp.headerUuid);
        if (!rpDep) {
          errors.push(
            `${bp.manifestPath}: sibling BP must declare dependency on sibling RP UUID "${rp.headerUuid}"`,
          );
        }
      }
      if (bp.headerUuid) {
        const bpDep = rp.dependencies.find((d) => d.kind === "uuid" && d.uuid === bp.headerUuid);
        if (!bpDep) {
          errors.push(
            `${rp.manifestPath}: sibling RP must declare mutual dependency on sibling BP UUID "${bp.headerUuid}"`,
          );
        }
      }
    } else {
      for (const standalone of siblings) {
        const strayUuidDeps = standalone.dependencies.filter((d) => d.kind === "uuid");
        if (strayUuidDeps.length > 0) {
          errors.push(
            `${standalone.manifestPath}: standalone pack must not declare UUID dependencies (${strayUuidDeps.map((d) => d.uuid).join(", ")})`,
          );
        }
      }
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    packs,
    filesChecked: manifestPaths.length,
  };
}
