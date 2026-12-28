import fs from "node:fs";
import path from "node:path";
import { parseJsonc } from "../lib/jsonc.mjs";
import { discoverManifests } from "./manifests.mjs";

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export const VANILLA_MATERIALS = new Set([
  "entity",
  "entity_alphatest",
  "entity_alphatest_one_sided",
  "entity_alphatest_glint",
  "entity_alphatest_change_color",
  "entity_alphablend",
  "entity_alphablend_nocolor",
  "entity_emissive",
  "entity_emissive_alpha",
  "entity_emissive_alpha_one_sided",
  "entity_nocull",
  "entity_static",
  "entity_change_color",
  "entity_change_color_glint",
  "entity_glint",
  "entity_custom",
  "entity_flat_color_line",
  "entity_loyalty_rope",
  "entity_lead_base",
  "entity_beam",
  "entity_beam_additive",
  "entity_dissolve_layer0",
  "entity_dissolve_layer1",
  "entity_multitexture",
  "entity_multitexture_alpha_test",
  "entity_multitexture_color_mask",
  "entity_multitexture_masked",
  "entity_multitexture_multiplicative_blend",
  "entity_shadow",
  "particles_alpha",
  "particles_blend",
  "particles_add",
  "particles_opaque",
  "particles_effects",
  "charged_creeper",
  "guardian_ghost",
  "slime_outer",
  "spider",
  "enderman",
  "blaze_body",
  "blaze_head",
  "player_animated",
  "npc",
  "warden",
  "warden_bioluminescent_layer",
]);

export const VIRTUAL_PARTICLE_TEXTURES = new Set(["atlas.terrain", "atlas.items"]);

const DEFAULT_PACK_POLICY = Object.freeze({
  allowUiOverrides: false,
  allowVanillaParticles: false,
  allowVanillaBlockTextures: false,
  strictAnimations: true,
  allowVanillaClientEntities: false,
});

const PACK_POLICIES = new Map([
  ["anti-exploit", DEFAULT_PACK_POLICY],
  [
    "better-chat",
    Object.freeze({
      allowUiOverrides: true,
      allowVanillaParticles: false,
      allowVanillaBlockTextures: false,
      strictAnimations: true,
      allowVanillaClientEntities: false,
    }),
  ],
  [
    "durability-viewer",
    Object.freeze({
      allowUiOverrides: true,
      allowVanillaParticles: false,
      allowVanillaBlockTextures: false,
      strictAnimations: true,
      allowVanillaClientEntities: false,
    }),
  ],
  [
    "entity-culling",
    Object.freeze({
      allowUiOverrides: false,
      allowVanillaParticles: false,
      allowVanillaBlockTextures: false,
      strictAnimations: false,
      allowVanillaClientEntities: true,
    }),
  ],
  ["heartbar", DEFAULT_PACK_POLICY],
  ["no-grief-creeper", DEFAULT_PACK_POLICY],
  ["server-optimizer", DEFAULT_PACK_POLICY],
  ["spawn-protection", DEFAULT_PACK_POLICY],
  ["torch-offhand", DEFAULT_PACK_POLICY],
  ["world-border", DEFAULT_PACK_POLICY],
  [
    "fast-loading-screen",
    Object.freeze({
      allowUiOverrides: true,
      allowVanillaParticles: false,
      allowVanillaBlockTextures: false,
      strictAnimations: true,
      allowVanillaClientEntities: false,
    }),
  ],
  [
    "java-saturation",
    Object.freeze({
      allowUiOverrides: true,
      allowVanillaParticles: false,
      allowVanillaBlockTextures: false,
      strictAnimations: true,
      allowVanillaClientEntities: false,
    }),
  ],
  [
    "reduced-visuals",
    Object.freeze({
      allowUiOverrides: false,
      allowVanillaParticles: true,
      allowVanillaBlockTextures: true,
      strictAnimations: false,
      allowVanillaClientEntities: false,
    }),
  ],
]);

/**
 * Returns the asset override and validation policy for a first-party pack slug.
 *
 * @param {string} packSlug
 * @returns {{
 *   allowUiOverrides: boolean,
 *   allowVanillaParticles: boolean,
 *   allowVanillaBlockTextures: boolean,
 *   strictAnimations: boolean,
 *   allowVanillaClientEntities: boolean
 * }}
 */
export function getPackPolicy(packSlug) {
  return PACK_POLICIES.get(packSlug) ?? DEFAULT_PACK_POLICY;
}

const MOLANG_PREFIX_REGEX = /\b(?:q|query|v|variable|t|temp|c|context|math)\.[a-z_]/i;

const EXPLICIT_MOLANG_KEYS = new Set([
  "pre_animation",
  "animate",
  "initialize",
  "scale",
  "should_update_bones_and_effects_offscreen",
  "should_update_effects_offscreen",
  "part_visibility",
  "uv_anim",
  "filter_lighting",
  "ignore_lighting",
  "rebuild_animation_matrices",
]);

/**
 * Validates PNG magic signature and IHDR non-zero width/height.
 *
 * @param {string} filePath
 * @returns {{ ok: boolean, width?: number, height?: number, error?: string }}
 */
export function validatePngFile(filePath) {
  let buf;
  try {
    buf = fs.readFileSync(filePath);
  } catch (err) {
    return { ok: false, error: `${filePath}: failed to read PNG (${String(err)})` };
  }

  if (buf.length < 33) {
    return { ok: false, error: `${filePath}: invalid PNG (file too short: ${buf.length} bytes)` };
  }

  if (!buf.subarray(0, 8).equals(PNG_SIGNATURE)) {
    return { ok: false, error: `${filePath}: invalid PNG magic signature` };
  }

  const ihdrLen = buf.readUInt32BE(8);
  const ihdrType = buf.subarray(12, 16).toString("ascii");
  if (ihdrType !== "IHDR" || ihdrLen !== 13) {
    return {
      ok: false,
      error: `${filePath}: invalid PNG IHDR chunk (type="${ihdrType}", length=${ihdrLen})`,
    };
  }

  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  if (width === 0 || height === 0) {
    return {
      ok: false,
      error: `${filePath}: invalid PNG dimensions ${width}x${height} (must be non-zero)`,
    };
  }

  return { ok: true, width, height };
}

/**
 * Validates balanced parentheses, brackets, braces, and single quotes in a Molang expression.
 *
 * @param {string} expr
 * @returns {{ ok: boolean, reason?: string }}
 */
export function validateMolangExpression(expr) {
  const stack = [];
  const pairs = { "(": ")", "[": "]", "{": "}" };
  const closers = new Set([")", "]", "}"]);
  let inSingleQuote = false;

  for (let i = 0; i < expr.length; i++) {
    const ch = expr[i];

    if (inSingleQuote) {
      if (ch === "\\") {
        i += 1;
        continue;
      }
      if (ch === "'") {
        inSingleQuote = false;
      }
      continue;
    }

    if (ch === "'") {
      inSingleQuote = true;
      continue;
    }

    if (ch === "%") {
      return {
        ok: false,
        reason: `illegal modulo operator "%" at index ${i} (Bedrock Molang requires math.mod(a, b))`,
      };
    }

    if (ch in pairs) {
      stack.push(pairs[ch]);
      continue;
    }

    if (closers.has(ch)) {
      if (stack.length === 0) {
        return { ok: false, reason: `unexpected closing "${ch}" at index ${i}` };
      }
      const expected = stack.pop();
      if (expected !== ch) {
        return {
          ok: false,
          reason: `mismatched delimiter: expected "${expected}" but found "${ch}" at index ${i}`,
        };
      }
    }
  }

  if (inSingleQuote) {
    return { ok: false, reason: "unterminated single-quoted string" };
  }
  if (stack.length > 0) {
    return { ok: false, reason: `unclosed delimiter (expected "${stack[stack.length - 1]}")` };
  }
  return { ok: true };
}

/**
 * Recursively walks a directory collecting files matching an optional predicate.
 *
 * @param {string} dir
 * @param {(fullPath: string, name: string) => boolean} [predicate]
 * @returns {string[]}
 */
function walkFiles(dir, predicate = () => true) {
  const results = [];
  if (!fs.existsSync(dir)) {
    return results;
  }
  function visit(current) {
    const entries = fs.readdirSync(current, { withFileTypes: true });
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const entry of entries) {
      if (entry.name.startsWith(".")) {
        continue;
      }
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        visit(full);
      } else if (entry.isFile() && predicate(full, entry.name)) {
        results.push(full);
      }
    }
  }
  visit(dir);
  return results;
}

/**
 * Resolves a Bedrock extensionless texture path inside an RP root by testing
 * `<path>`, `<path>.png`, and `<path>.tga`.
 *
 * @param {string} rpDir
 * @param {string} textureRef
 * @returns {boolean}
 */
function textureExists(rpDir, textureRef) {
  const normalized = textureRef.replace(/^\/+/, "");
  const candidates = [
    path.join(rpDir, normalized),
    path.join(rpDir, `${normalized}.png`),
    path.join(rpDir, `${normalized}.tga`),
  ];
  return candidates.some((c) => fs.existsSync(c) && fs.statSync(c).isFile());
}

/**
 * Extracts referenced `Texture.<key>`, `Geometry.<key>`, and `Material.<key>` tokens
 * from a render controller definition (ignoring single-quoted string literals).
 *
 * @param {unknown} node
 * @returns {{ textures: Set<string>, geometries: Set<string>, materials: Set<string> }}
 */
function collectRenderControllerResourceRefs(node) {
  const result = {
    textures: new Set(),
    geometries: new Set(),
    materials: new Set(),
  };

  function stripSingleQuotes(text) {
    let out = "";
    let inQuote = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (inQuote) {
        if (ch === "\\") {
          i += 1;
        } else if (ch === "'") {
          inQuote = false;
        }
        continue;
      }
      if (ch === "'") {
        inQuote = true;
        continue;
      }
      out += ch;
    }
    return out;
  }

  const tokenRegex = /\b(Texture|Geometry|Material)\.([A-Za-z0-9_]+)\b/gi;

  function visit(current) {
    if (typeof current === "string") {
      const cleaned = stripSingleQuotes(current);
      tokenRegex.lastIndex = 0;
      let match;
      while ((match = tokenRegex.exec(cleaned)) !== null) {
        const kind = match[1].toLowerCase();
        const key = match[2];
        if (kind === "texture") {
          result.textures.add(key);
        } else if (kind === "geometry") {
          result.geometries.add(key);
        } else if (kind === "material") {
          result.materials.add(key);
        }
      }
      return;
    }
    if (Array.isArray(current)) {
      for (const item of current) {
        visit(item);
      }
      return;
    }
    if (current && typeof current === "object") {
      for (const val of Object.values(current)) {
        visit(val);
      }
    }
  }

  visit(node);
  return result;
}

/**
 * Recursively scans JSON values for Molang syntax errors in explicit Molang fields
 * or strings containing Molang prefixes without false-positiving on prose descriptions.
 *
 * @param {unknown} node
 * @param {string} filePath
 * @param {string} jsonPath
 * @param {boolean} forceMolang
 * @param {string[]} errors
 */
function scanMolangNode(node, filePath, jsonPath, forceMolang, errors) {
  if (typeof node === "string") {
    if (forceMolang || MOLANG_PREFIX_REGEX.test(node)) {
      const check = validateMolangExpression(node);
      if (!check.ok) {
        errors.push(`${filePath} (${jsonPath}): invalid Molang "${node}" (${check.reason})`);
      }
    }
    return;
  }

  if (Array.isArray(node)) {
    for (let i = 0; i < node.length; i++) {
      scanMolangNode(node[i], filePath, `${jsonPath}[${i}]`, forceMolang, errors);
    }
    return;
  }

  if (node && typeof node === "object") {
    for (const [key, val] of Object.entries(node)) {
      const nextPath = jsonPath ? `${jsonPath}.${key}` : key;
      const isExplicit = forceMolang || EXPLICIT_MOLANG_KEYS.has(key);
      // Skip pure prose description strings if not explicitly Molang
      if (key === "description" && typeof val === "string" && !MOLANG_PREFIX_REGEX.test(val)) {
        continue;
      }
      scanMolangNode(val, filePath, nextPath, isExplicit, errors);
    }
  }
}

/**
 * Enforces always-forbidden vanilla overrides and per-pack override policies across packs/.
 *
 * @param {string} packDir
 * @param {string} packSlug
 * @param {ReturnType<typeof getPackPolicy>} policy
 * @param {boolean} isBp
 * @param {boolean} isRp
 * @param {string[]} errors
 */
function checkPackOverridePolicy(packDir, packSlug, policy, isBp, isRp, errors) {
  const files = walkFiles(packDir);
  for (const fullPath of files) {
    const rel = path.relative(packDir, fullPath).split(path.sep).join("/");

    if (rel.startsWith("shaders/glsl/")) {
      errors.push(`${fullPath}: dead pre-RenderDragon shader "${rel}" is forbidden`);
    }

    if (rel === "materials/particles.material") {
      errors.push(`${fullPath}: legacy material override "${rel}" is forbidden`);
    }

    if (isBp && rel === "entities/player.json") {
      errors.push(`${fullPath}: vanilla player override "entities/player.json" is forbidden in packs/${packSlug}/`);
    }

    if (isRp) {
      if (rel === "entity/player.entity.json" || rel === "entity/player.json") {
        errors.push(`${fullPath}: vanilla player entity override "${rel}" is forbidden in packs/${packSlug}/`);
      }
      if (!policy.allowUiOverrides && rel.startsWith("ui/")) {
        errors.push(`${fullPath}: vanilla UI override "${rel}" is forbidden in packs/${packSlug}/`);
      }
      if (!policy.allowVanillaBlockTextures && rel.startsWith("textures/blocks/")) {
        errors.push(`${fullPath}: vanilla block texture override "${rel}" is forbidden in packs/${packSlug}/`);
      }
      if (rel.startsWith("font/") && !/^font\/glyph_(?:E[0-9A-F]|F[0-8])\.png$/.test(rel)) {
        errors.push(
          `${fullPath}: vanilla font override "${rel}" is forbidden in packs/${packSlug}/ (only PUA pages font/glyph_E0.png-font/glyph_F8.png are permitted)`,
        );
      }
      if (
        rel.startsWith("textures/entity/") &&
        !rel.startsWith(`textures/entity/${packSlug}/`) &&
        !rel.startsWith("textures/entity/ishihb/")
      ) {
        errors.push(`${fullPath}: vanilla texture override "${rel}" is forbidden in packs/${packSlug}/`);
      }
    }

    if (
      (isBp && rel.startsWith("entities/") && rel.endsWith(".json")) ||
      (isRp && rel.startsWith("entity/") && rel.endsWith(".json"))
    ) {
      try {
        const parsed = parseJsonc(fs.readFileSync(fullPath, "utf8"), fullPath);
        const entityId =
          parsed?.["minecraft:entity"]?.description?.identifier ??
          parsed?.["minecraft:client_entity"]?.description?.identifier;
        if (entityId === "minecraft:player") {
          errors.push(
            `${fullPath}: overriding vanilla player entity identifier "minecraft:player" is forbidden in packs/${packSlug}/`,
          );
        } else if (typeof entityId === "string" && entityId.startsWith("minecraft:")) {
          const allowedRpClientEntity =
            isRp && rel.startsWith("entity/") && policy.allowVanillaClientEntities === true;
          if (!allowedRpClientEntity) {
            errors.push(
              `${fullPath}: overriding vanilla entity identifier "${entityId}" is forbidden in packs/${packSlug}/`,
            );
          }
        }
      } catch {
        // JSON syntax errors are reported by the JSONC stage
      }
    }

    if (isRp && rel.startsWith("attachables/") && rel.endsWith(".json")) {
      try {
        const parsed = parseJsonc(fs.readFileSync(fullPath, "utf8"), fullPath);
        const attachableId = parsed?.["minecraft:attachable"]?.description?.identifier;
        if (
          typeof attachableId === "string" &&
          attachableId.startsWith("minecraft:") &&
          policy.allowVanillaClientEntities !== true
        ) {
          errors.push(
            `${fullPath}: overriding vanilla attachable identifier "${attachableId}" is forbidden in packs/${packSlug}/`,
          );
        }
      } catch {
        // JSON syntax errors are reported by the JSONC stage
      }
    }

    if (isRp && rel.startsWith("fogs/") && rel.endsWith(".json")) {
      try {
        const parsed = parseJsonc(fs.readFileSync(fullPath, "utf8"), fullPath);
        const fogId = parsed?.["minecraft:fog_settings"]?.description?.identifier;
        if (typeof fogId === "string" && fogId.startsWith("minecraft:")) {
          errors.push(
            `${fullPath}: custom fog identifier "${fogId}" must not use the reserved "minecraft:" namespace in packs/${packSlug}/`,
          );
        }
      } catch {
        // JSON syntax errors are reported by the JSONC stage
      }
    }
  }
}

/**
 * Cross-references RP assets (textures, geometries, render controllers, materials, particles, JSON-UI),
 * verifies PNG headers, checks Molang syntax, and enforces per-pack override policies.
 *
 * @param {string} packsDir
 * @returns {{ ok: boolean, errors: string[], pngsChecked: number, filesChecked: number }}
 */
export function checkXref(packsDir) {
  const errors = [];
  let filesChecked = 0;

  // 1. Validate all PNG files under packsDir (including pack_icon.png)
  const pngFiles = walkFiles(packsDir, (_full, name) => name.toLowerCase().endsWith(".png"));
  for (const pngPath of pngFiles) {
    const res = validatePngFile(pngPath);
    if (!res.ok && res.error) {
      errors.push(res.error);
    }
  }

  const manifestPaths = discoverManifests(packsDir);

  for (const manifestPath of manifestPaths) {
    const packDir = path.dirname(manifestPath);
    const relPackPath = path.relative(packsDir, packDir).split(path.sep).join("/");
    const packSlug = relPackPath.split("/")[0];
    const policy = getPackPolicy(packSlug);

    let manifest;
    try {
      manifest = parseJsonc(fs.readFileSync(manifestPath, "utf8"), manifestPath);
    } catch {
      continue;
    }

    const moduleTypes = new Set(
      Array.isArray(manifest?.modules) ? manifest.modules.map((m) => m?.type) : [],
    );
    const isRp = moduleTypes.has("resources");
    const isBp = moduleTypes.has("data") || moduleTypes.has("script");

    checkPackOverridePolicy(packDir, packSlug, policy, isBp, isRp, errors);

    // Scan BP entities & animation_controllers for Molang expressions
    if (isBp) {
      for (const sub of ["entities", "animation_controllers"]) {
        const jsonFiles = walkFiles(path.join(packDir, sub), (_f, n) => n.endsWith(".json"));
        for (const jf of jsonFiles) {
          filesChecked += 1;
          try {
            const parsed = parseJsonc(fs.readFileSync(jf, "utf8"), jf);
            scanMolangNode(parsed, jf, "", false, errors);
          } catch (err) {
            errors.push(err instanceof Error ? err.message : String(err));
          }
        }
      }
    }

    if (!isRp) {
      continue;
    }

    // Collect custom materials from materials/*.material
    const customMaterials = new Set();
    const materialInheritances = [];
    const materialFiles = walkFiles(path.join(packDir, "materials"), (_f, n) =>
      n.endsWith(".material"),
    );
    for (const matFile of materialFiles) {
      filesChecked += 1;
      try {
        const parsed = parseJsonc(fs.readFileSync(matFile, "utf8"), matFile);
        const mats = parsed?.materials;
        if (mats && typeof mats === "object" && !Array.isArray(mats)) {
          for (const rawKey of Object.keys(mats)) {
            if (rawKey === "version") {
              continue;
            }
            const [customName, baseName] = rawKey.split(":");
            if (customName) {
              customMaterials.add(customName);
            }
            if (baseName) {
              materialInheritances.push({ matFile, rawKey, baseName });
            }
          }
        }
      } catch (err) {
        errors.push(err instanceof Error ? err.message : String(err));
      }
    }

    for (const { matFile, rawKey, baseName } of materialInheritances) {
      if (!VANILLA_MATERIALS.has(baseName) && !customMaterials.has(baseName)) {
        errors.push(
          `${matFile}: material "${rawKey}" inherits from unknown base material "${baseName}"`,
        );
      }
    }

    // Collect geometries from models/**/*.json
    const geometries = new Set();
    const modelFiles = walkFiles(path.join(packDir, "models"), (_f, n) => n.endsWith(".json"));
    for (const modelFile of modelFiles) {
      filesChecked += 1;
      try {
        const parsed = parseJsonc(fs.readFileSync(modelFile, "utf8"), modelFile);
        if (Array.isArray(parsed?.["minecraft:geometry"])) {
          for (const geo of parsed["minecraft:geometry"]) {
            const id = geo?.description?.identifier;
            if (typeof id === "string" && id.length > 0) {
              geometries.add(id);
            }
          }
        } else if (parsed && typeof parsed === "object") {
          for (const key of Object.keys(parsed)) {
            if (key.startsWith("geometry.")) {
              geometries.add(key);
            }
          }
        }
      } catch (err) {
        errors.push(err instanceof Error ? err.message : String(err));
      }
    }

    // Collect render controllers from render_controllers/**/*.json
    const renderControllers = new Map();
    const rcFiles = walkFiles(path.join(packDir, "render_controllers"), (_f, n) =>
      n.endsWith(".json"),
    );
    for (const rcFile of rcFiles) {
      filesChecked += 1;
      try {
        const parsed = parseJsonc(fs.readFileSync(rcFile, "utf8"), rcFile);
        const rcs = parsed?.render_controllers;
        if (rcs && typeof rcs === "object" && !Array.isArray(rcs)) {
          for (const [rcId, rcDef] of Object.entries(rcs)) {
            renderControllers.set(rcId, { file: rcFile, def: rcDef });
            if (rcDef && typeof rcDef === "object") {
              for (const field of ["geometry", "textures", "materials", "part_visibility", "uv_anim", "arrays"]) {
                if (field in rcDef) {
                  scanMolangNode(rcDef[field], rcFile, `render_controllers.${rcId}.${field}`, true, errors);
                }
              }
              scanMolangNode(rcDef, rcFile, `render_controllers.${rcId}`, false, errors);
            }
          }
        }
      } catch (err) {
        errors.push(err instanceof Error ? err.message : String(err));
      }
    }

    // Collect defined RP animations & animation_controllers and scan for Molang syntax
    const definedAnimations = new Set();
    for (const sub of ["animations", "animation_controllers"]) {
      const animFiles = walkFiles(path.join(packDir, sub), (_f, n) => n.endsWith(".json"));
      for (const af of animFiles) {
        filesChecked += 1;
        try {
          const parsed = parseJsonc(fs.readFileSync(af, "utf8"), af);
          if (sub === "animations" && parsed?.animations && typeof parsed.animations === "object") {
            for (const animId of Object.keys(parsed.animations)) {
              definedAnimations.add(animId);
            }
          }
          if (
            sub === "animation_controllers" &&
            parsed?.animation_controllers &&
            typeof parsed.animation_controllers === "object"
          ) {
            for (const acId of Object.keys(parsed.animation_controllers)) {
              definedAnimations.add(acId);
            }
          }
          scanMolangNode(parsed, af, "", false, errors);
        } catch (err) {
          errors.push(err instanceof Error ? err.message : String(err));
        }
      }
    }

    // Validate textures/**/*.texture_set.json color texture references
    const textureSetFiles = walkFiles(path.join(packDir, "textures"), (_f, n) =>
      n.endsWith(".texture_set.json"),
    );
    for (const tsFile of textureSetFiles) {
      filesChecked += 1;
      try {
        const parsed = parseJsonc(fs.readFileSync(tsFile, "utf8"), tsFile);
        const texSet = parsed?.["minecraft:texture_set"];
        if (texSet && typeof texSet === "object" && !Array.isArray(texSet)) {
          if (typeof texSet.color === "string") {
            const tsDir = path.dirname(tsFile);
            if (!textureExists(tsDir, texSet.color)) {
              errors.push(
                `${tsFile}: texture_set color "${texSet.color}" references missing texture file`,
              );
            }
          }
        }
      } catch (err) {
        errors.push(err instanceof Error ? err.message : String(err));
      }
    }

    // Validate textures/textures_list.json if present
    let texturesListSet = null;
    const texturesListPath = path.join(packDir, "textures", "textures_list.json");
    if (fs.existsSync(texturesListPath)) {
      filesChecked += 1;
      try {
        const list = parseJsonc(fs.readFileSync(texturesListPath, "utf8"), texturesListPath);
        if (!Array.isArray(list)) {
          errors.push(`${texturesListPath}: expected a JSON array of texture paths`);
        } else {
          texturesListSet = new Set();
          for (const texRef of list) {
            if (typeof texRef !== "string" || !textureExists(packDir, texRef)) {
              errors.push(`${texturesListPath}: missing referenced texture "${String(texRef)}"`);
            } else {
              texturesListSet.add(texRef.replace(/^\/+/, "").replace(/\.(?:png|tga)$/i, ""));
            }
          }
        }
      } catch (err) {
        errors.push(err instanceof Error ? err.message : String(err));
      }
    }

    // Validate ui/_ui_defs.json if present, plus direct vanilla ui/*.json overrides when allowed
    const validatedUiFiles = new Set();
    const uiDefsPath = path.join(packDir, "ui", "_ui_defs.json");
    if (fs.existsSync(uiDefsPath)) {
      filesChecked += 1;
      validatedUiFiles.add(path.resolve(uiDefsPath));
      try {
        const parsedUiDefs = parseJsonc(fs.readFileSync(uiDefsPath, "utf8"), uiDefsPath);
        if (!Array.isArray(parsedUiDefs?.ui_defs)) {
          errors.push(`${uiDefsPath}: expected "ui_defs" to be a JSON array of relative UI paths`);
        } else {
          const resolvedPackDir = path.resolve(packDir);
          for (const uiRel of parsedUiDefs.ui_defs) {
            if (
              typeof uiRel !== "string" ||
              uiRel.trim().length === 0 ||
              uiRel.includes("\\") ||
              uiRel.startsWith("/") ||
              uiRel.split("/").some((seg) => seg === "" || seg === "." || seg === "..")
            ) {
              errors.push(
                `${uiDefsPath}: invalid relative UI path "${String(uiRel)}" (must be a relative POSIX path with no ".." or "\\")`,
              );
              continue;
            }
            const uiFullPath = path.resolve(packDir, uiRel);
            if (
              !uiFullPath.startsWith(`${resolvedPackDir}${path.sep}`) ||
              !fs.existsSync(uiFullPath) ||
              !fs.statSync(uiFullPath).isFile()
            ) {
              errors.push(`${uiDefsPath}: referenced UI file "${uiRel}" does not exist`);
              continue;
            }
            filesChecked += 1;
            validatedUiFiles.add(uiFullPath);
            try {
              parseJsonc(fs.readFileSync(uiFullPath, "utf8"), uiFullPath);
            } catch (err) {
              errors.push(err instanceof Error ? err.message : String(err));
            }
          }
        }
      } catch (err) {
        errors.push(err instanceof Error ? err.message : String(err));
      }
    }

    if (policy.allowUiOverrides) {
      const uiFiles = walkFiles(path.join(packDir, "ui"), (_f, n) => n.endsWith(".json"));
      for (const uiFile of uiFiles) {
        const resolvedUi = path.resolve(uiFile);
        if (validatedUiFiles.has(resolvedUi)) {
          continue;
        }
        filesChecked += 1;
        try {
          parseJsonc(fs.readFileSync(uiFile, "utf8"), uiFile);
        } catch (err) {
          errors.push(err instanceof Error ? err.message : String(err));
        }
      }
    }

    // Validate particles/**/*.json
    const particleFiles = walkFiles(path.join(packDir, "particles"), (_f, n) => n.endsWith(".json"));
    for (const pFile of particleFiles) {
      filesChecked += 1;
      try {
        const parsed = parseJsonc(fs.readFileSync(pFile, "utf8"), pFile);
        const particleId = parsed?.particle_effect?.description?.identifier;
        if (
          !policy.allowVanillaParticles &&
          typeof particleId === "string" &&
          particleId.startsWith("minecraft:")
        ) {
          errors.push(
            `${pFile}: overriding vanilla particle identifier "${particleId}" is forbidden in packs/${packSlug}/`,
          );
        }

        const renderParams = parsed?.particle_effect?.description?.basic_render_parameters;
        if (renderParams && typeof renderParams === "object") {
          if (
            typeof renderParams.texture === "string" &&
            !VIRTUAL_PARTICLE_TEXTURES.has(renderParams.texture)
          ) {
            if (textureExists(packDir, renderParams.texture)) {
              if (texturesListSet !== null) {
                const normalizedRef = renderParams.texture
                  .replace(/^\/+/, "")
                  .replace(/\.(?:png|tga)$/i, "");
                if (!texturesListSet.has(normalizedRef)) {
                  errors.push(
                    `${pFile}: particle texture "${renderParams.texture}" is not listed in textures/textures_list.json`,
                  );
                }
              }
            } else if (
              policy.allowVanillaParticles &&
              /^\/?textures\/[a-z0-9_/-]+(?:\.(?:png|tga))?$/i.test(renderParams.texture)
            ) {
              // Built-in vanilla Bedrock texture allowed under allowVanillaParticles policy
            } else {
              errors.push(`${pFile}: missing referenced particle texture "${renderParams.texture}"`);
            }
          }
          if (
            typeof renderParams.material === "string" &&
            !VANILLA_MATERIALS.has(renderParams.material) &&
            !customMaterials.has(renderParams.material)
          ) {
            errors.push(`${pFile}: unknown particle material "${renderParams.material}"`);
          }
        }
        scanMolangNode(parsed, pFile, "", false, errors);
      } catch (err) {
        errors.push(err instanceof Error ? err.message : String(err));
      }
    }

    const definedAnimationNamespaces = new Set();
    for (const animId of definedAnimations) {
      const match = animId.match(/^(?:controller\.)?animation\.([a-z0-9_]+)\./i);
      if (match) {
        definedAnimationNamespaces.add(match[1].toLowerCase());
      }
    }
    const isCustomPackAnimRef = (animRef) => {
      if (typeof animRef !== "string") {
        return false;
      }
      const match = animRef.match(/^(?:controller\.)?animation\.([a-z0-9_]+)\./i);
      if (!match) {
        return false;
      }
      const ns = match[1].toLowerCase();
      return ns.startsWith("ishi") || definedAnimationNamespaces.has(ns);
    };

    // Validate entity/**/*.json client entities
    const entityFiles = walkFiles(path.join(packDir, "entity"), (_f, n) => n.endsWith(".json"));
    for (const eFile of entityFiles) {
      filesChecked += 1;
      try {
        const parsed = parseJsonc(fs.readFileSync(eFile, "utf8"), eFile);
        const desc = parsed?.["minecraft:client_entity"]?.description;
        if (desc && typeof desc === "object") {
          const isVanillaEntityId =
            typeof desc.identifier === "string" && desc.identifier.startsWith("minecraft:");
          const allowVanillaRefs = policy.allowVanillaClientEntities === true && isVanillaEntityId;
          const entityTextureKeys = new Set();
          const entityGeometryKeys = new Set();
          const entityMaterialKeys = new Set();

          if (desc.textures && typeof desc.textures === "object") {
            for (const [texKey, texRef] of Object.entries(desc.textures)) {
              entityTextureKeys.add(texKey);
              if (typeof texRef !== "string") {
                errors.push(
                  `${eFile}: entity texture "${texKey}" references missing asset "${String(texRef)}"`,
                );
              } else if (textureExists(packDir, texRef)) {
                if (texturesListSet !== null) {
                  const normalizedRef = texRef.replace(/^\/+/, "").replace(/\.(?:png|tga)$/i, "");
                  if (!texturesListSet.has(normalizedRef)) {
                    errors.push(
                      `${eFile}: entity texture "${texKey}" ("${texRef}") is not listed in textures/textures_list.json`,
                    );
                  }
                }
              } else if (
                allowVanillaRefs &&
                /^\/?textures\/[a-z0-9_/-]+(?:\.(?:png|tga))?$/i.test(texRef)
              ) {
                // Built-in vanilla Bedrock entity texture allowed under allowVanillaClientEntities policy
              } else {
                errors.push(
                  `${eFile}: entity texture "${texKey}" references missing asset "${String(texRef)}"`,
                );
              }
            }
          }

          if (desc.geometry && typeof desc.geometry === "object") {
            for (const [geoKey, geoRef] of Object.entries(desc.geometry)) {
              entityGeometryKeys.add(geoKey);
              if (typeof geoRef !== "string") {
                errors.push(
                  `${eFile}: entity geometry "${geoKey}" references undefined geometry "${String(geoRef)}"`,
                );
              } else if (geometries.has(geoRef)) {
                // Local geometry found
              } else if (allowVanillaRefs && geoRef.startsWith("geometry.")) {
                // Built-in vanilla Bedrock geometry allowed under allowVanillaClientEntities policy
              } else {
                errors.push(
                  `${eFile}: entity geometry "${geoKey}" references undefined geometry "${String(geoRef)}"`,
                );
              }
            }
          }

          if (desc.materials && typeof desc.materials === "object") {
            for (const [matKey, matRef] of Object.entries(desc.materials)) {
              entityMaterialKeys.add(matKey);
              if (typeof matRef !== "string" || matRef.trim().length === 0) {
                errors.push(
                  `${eFile}: entity material "${matKey}" references unknown material "${String(matRef)}"`,
                );
              } else if (
                !VANILLA_MATERIALS.has(matRef) &&
                !customMaterials.has(matRef) &&
                !allowVanillaRefs
              ) {
                errors.push(
                  `${eFile}: entity material "${matKey}" references unknown material "${String(matRef)}"`,
                );
              }
            }
          }

          if (desc.animations && typeof desc.animations === "object") {
            for (const [animKey, animRef] of Object.entries(desc.animations)) {
              if (policy.strictAnimations) {
                if (typeof animRef !== "string" || !definedAnimations.has(animRef)) {
                  errors.push(
                    `${eFile}: entity animation "${animKey}" references undefined animation "${String(animRef)}"`,
                  );
                }
              } else if (allowVanillaRefs && isCustomPackAnimRef(animRef) && !definedAnimations.has(animRef)) {
                errors.push(
                  `${eFile}: entity animation "${animKey}" references undefined custom pack animation "${String(animRef)}"`,
                );
              }
            }
          }

          const referencedRcs = [];
          if (Array.isArray(desc.render_controllers)) {
            for (let i = 0; i < desc.render_controllers.length; i++) {
              const entry = desc.render_controllers[i];
              if (typeof entry === "string") {
                if (renderControllers.has(entry)) {
                  referencedRcs.push(entry);
                } else if (allowVanillaRefs && entry.startsWith("controller.render.")) {
                  // Built-in vanilla Bedrock render controller allowed under allowVanillaClientEntities policy
                } else {
                  errors.push(
                    `${eFile}: render_controllers[${i}] references undefined controller "${entry}"`,
                  );
                }
              } else if (entry && typeof entry === "object" && !Array.isArray(entry)) {
                for (const [rcName, condition] of Object.entries(entry)) {
                  if (renderControllers.has(rcName)) {
                    referencedRcs.push(rcName);
                  } else if (allowVanillaRefs && rcName.startsWith("controller.render.")) {
                    // Built-in vanilla Bedrock render controller allowed under allowVanillaClientEntities policy
                  } else {
                    errors.push(
                      `${eFile}: render_controllers[${i}] references undefined controller "${rcName}"`,
                    );
                  }
                  if (typeof condition === "string") {
                    const check = validateMolangExpression(condition);
                    if (!check.ok) {
                      errors.push(
                        `${eFile} (render_controllers[${i}].${rcName}): invalid Molang "${condition}" (${check.reason})`,
                      );
                    }
                  }
                }
              }
            }
          }

          for (const rcName of referencedRcs) {
            const rcEntry = renderControllers.get(rcName);
            if (!rcEntry?.def) {
              continue;
            }
            const tokens = collectRenderControllerResourceRefs(rcEntry.def);
            for (const key of tokens.textures) {
              if (!entityTextureKeys.has(key)) {
                errors.push(
                  `${eFile}: render controller "${rcName}" references undefined entity texture "Texture.${key}"`,
                );
              }
            }
            for (const key of tokens.geometries) {
              if (!entityGeometryKeys.has(key)) {
                errors.push(
                  `${eFile}: render controller "${rcName}" references undefined entity geometry "Geometry.${key}"`,
                );
              }
            }
            for (const key of tokens.materials) {
              if (!entityMaterialKeys.has(key)) {
                errors.push(
                  `${eFile}: render controller "${rcName}" references undefined entity material "Material.${key}"`,
                );
              }
            }
          }

          if (desc.scripts && typeof desc.scripts === "object") {
            scanMolangNode(desc.scripts, eFile, "minecraft:client_entity.description.scripts", false, errors);
          }
        }
      } catch (err) {
        errors.push(err instanceof Error ? err.message : String(err));
      }
    }

    // Validate attachables/**/*.json Molang expressions and custom pack animation refs
    const attachableFiles = walkFiles(path.join(packDir, "attachables"), (_f, n) =>
      n.endsWith(".json"),
    );
    for (const aFile of attachableFiles) {
      filesChecked += 1;
      try {
        const parsed = parseJsonc(fs.readFileSync(aFile, "utf8"), aFile);
        const desc = parsed?.["minecraft:attachable"]?.description;
        if (desc && typeof desc === "object") {
          if (desc.animations && typeof desc.animations === "object") {
            for (const [animKey, animRef] of Object.entries(desc.animations)) {
              if (isCustomPackAnimRef(animRef) && !definedAnimations.has(animRef)) {
                errors.push(
                  `${aFile}: attachable animation "${animKey}" references undefined custom pack animation "${String(animRef)}"`,
                );
              }
            }
          }
          if (Array.isArray(desc.render_controllers)) {
            for (let i = 0; i < desc.render_controllers.length; i++) {
              const entry = desc.render_controllers[i];
              if (entry && typeof entry === "object" && !Array.isArray(entry)) {
                for (const [rcName, condition] of Object.entries(entry)) {
                  if (typeof condition === "string") {
                    const check = validateMolangExpression(condition);
                    if (!check.ok) {
                      errors.push(
                        `${aFile} (render_controllers[${i}].${rcName}): invalid Molang "${condition}" (${check.reason})`,
                      );
                    }
                  }
                }
              }
            }
          }
        }
        scanMolangNode(parsed, aFile, "", false, errors);
      } catch (err) {
        errors.push(err instanceof Error ? err.message : String(err));
      }
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    pngsChecked: pngFiles.length,
    filesChecked,
  };
}
