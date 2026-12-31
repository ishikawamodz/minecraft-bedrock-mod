import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { discoverManifests, extractVersionTriple } from "./checks/manifests.mjs";
import { parseJsonc } from "./lib/jsonc.mjs";
import { assertValidUtf8Text } from "./lib/textHygiene.mjs";
import {
  GALLIUM_VISUALS_HEADER_UUID,
  GALLIUM_VISUALS_SLUG,
  formatMcaddonFilename,
  formatMcpackFilename,
} from "./package.mjs";

function asciiCompare(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Computes the lowercase 64-character hex SHA-256 digest of a Buffer or Uint8Array.
 *
 * @param {Buffer | Uint8Array | string} buffer
 * @returns {string}
 */
export function computeSha256(buffer) {
  return crypto.createHash("sha256").update(buffer).digest("hex");
}

/**
 * Builds a deterministic `sha256sum -c` compatible manifest (two spaces, LF endings).
 *
 * @param {Array<{ name: string, sha256: string }>} entries
 * @returns {string}
 */
export function buildSha256Sums(entries) {
  const sorted = [...entries].sort((a, b) => asciiCompare(a.name, b.name));
  if (sorted.length === 0) {
    return "";
  }
  return `${sorted.map((entry) => `${entry.sha256}  ${entry.name}`).join("\n")}\n`;
}

/**
 * Discovers all pack manifests under packsDir and returns ASCII-sorted metadata records
 * grouped by pack slug.
 *
 * @param {string} packsDir
 * @returns {Array<{
 *   slug: string,
 *   bp: { uuid: string, version: [number, number, number], versionString: string } | null,
 *   rp: { uuid: string, version: [number, number, number], versionString: string } | null
 * }>}
 */
export function collectPackMetadata(packsDir) {
  const manifestPaths = discoverManifests(packsDir);
  /** @type {Map<string, { slug: string, bp: { uuid: string, version: [number, number, number], versionString: string } | null, rp: { uuid: string, version: [number, number, number], versionString: string } | null }>} */
  const bySlug = new Map();

  for (const manifestPath of manifestPaths) {
    const packDir = path.dirname(manifestPath);
    const relDir = path.relative(packsDir, packDir).split(path.sep).join("/");
    const parts = relDir.split("/").filter(Boolean);
    const slug = parts[0];
    if (!slug) {
      throw new Error(`${manifestPath}: cannot determine pack slug under ${packsDir}`);
    }

    const raw = assertValidUtf8Text(manifestPath);
    const manifest = parseJsonc(raw, manifestPath);
    const header = manifest?.header;
    if (!header || typeof header !== "object") {
      throw new Error(`${manifestPath}: missing manifest header`);
    }

    const uuid = header.uuid;
    if (typeof uuid !== "string" || uuid.trim().length === 0) {
      throw new Error(`${manifestPath}: missing header.uuid`);
    }

    const version = extractVersionTriple(header.version);
    if (!version) {
      throw new Error(`${manifestPath}: invalid header.version "${String(header.version)}"`);
    }

    const moduleTypes = new Set(
      Array.isArray(manifest.modules) ? manifest.modules.map((m) => m?.type) : [],
    );
    const roleFolder = parts[1];
    let role = null;
    if (roleFolder === "bp" || roleFolder === "rp") {
      role = roleFolder;
    } else if (moduleTypes.has("resources")) {
      role = "rp";
    } else if (moduleTypes.has("data") || moduleTypes.has("script")) {
      role = "bp";
    }

    if (!role) {
      throw new Error(`${manifestPath}: unable to determine pack role (bp/rp)`);
    }

    let record = bySlug.get(slug);
    if (!record) {
      record = { slug, bp: null, rp: null };
      bySlug.set(slug, record);
    }

    record[role] = {
      uuid,
      version,
      versionString: version.join("."),
    };
  }

  return [...bySlug.values()].sort((a, b) => asciiCompare(a.slug, b.slug));
}

/**
 * Formats the expected versioned archive filename for a single pack metadata record.
 *
 * @param {{ slug: string, bp: { versionString: string } | null, rp: { versionString: string } | null }} record
 * @returns {string | null}
 */
function archiveNameForRecord(record) {
  if (record.bp && record.rp) {
    return formatMcaddonFilename(record.slug, record.bp.versionString);
  }
  if (record.bp) {
    return formatMcpackFilename(record.slug, record.bp.versionString);
  }
  if (record.rp) {
    return formatMcpackFilename(record.slug, record.rp.versionString);
  }
  return null;
}

/**
 * Returns the ASCII-sorted list of expected versioned .mcpack/.mcaddon filenames in dist/
 * for the given pack metadata records (including derived standalone builds such as
 * `gallium-visuals-vX.Y.Z.mcpack`).
 *
 * @param {Array<{ slug: string, bp: { versionString: string } | null, rp: { versionString: string } | null }>} packRecords
 * @returns {string[]}
 */
export function expectedArtifactNames(packRecords) {
  const names = [];
  for (const record of packRecords) {
    const archiveName = archiveNameForRecord(record);
    if (archiveName) {
      names.push(archiveName);
    }
    if (record.slug === "gallium" && record.bp && record.rp) {
      names.push(formatMcpackFilename(GALLIUM_VISUALS_SLUG, record.rp.versionString));
    }
  }
  return names.sort(asciiCompare);
}

/**
 * Extracts the trimmed Markdown body for a matching Keep a Changelog section
 * (`## [vX.Y.Z]` or `## [X.Y.Z]`, optional `(url)` link and ` - YYYY-MM-DD` date suffix,
 * case-insensitive leading `v`). Falls back to `## [Unreleased]` when no exact tag matches
 * (or when `tag === "unreleased"`) if that section has a non-empty body; otherwise returns `null`.
 *
 * @param {string} markdown
 * @param {string} tag
 * @returns {string | null}
 */
export function extractChangelogSection(markdown, tag) {
  if (typeof markdown !== "string" || markdown.trim().length === 0) {
    return null;
  }

  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  /** @type {Array<{ label: string, startLine: number, endLine: number }>} */
  const sections = [];
  const headingRe = /^## \[([^\]]+)\](?:\([^)]*\))?(?:[ \t]+-[ \t]+.*)?[ \t]*$/;

  for (let i = 0; i < lines.length; i++) {
    const match = lines[i].match(headingRe);
    if (match) {
      if (sections.length > 0) {
        sections[sections.length - 1].endLine = i;
      }
      sections.push({
        label: match[1].trim(),
        startLine: i + 1,
        endLine: lines.length,
      });
    }
  }

  if (sections.length === 0) {
    return null;
  }

  const normalizeTag = (value) =>
    String(value ?? "")
      .trim()
      .replace(/^v/i, "")
      .toLowerCase();

  const targetNorm = normalizeTag(tag);

  const readSectionBody = (section) => {
    if (!section) return null;
    const body = lines.slice(section.startLine, section.endLine).join("\n").trim();
    return body.length > 0 ? body : null;
  };

  if (targetNorm.length > 0 && targetNorm !== "unreleased") {
    const exact = sections.find((section) => normalizeTag(section.label) === targetNorm);
    if (exact) {
      return readSectionBody(exact);
    }
  }

  const unreleased = sections.find((section) => section.label.toLowerCase() === "unreleased");
  return readSectionBody(unreleased);
}

/**
 * Builds BDS 1.26.70.3 world_behavior_packs.json and world_resource_packs.json arrays
 * using exact Bedrock keys (`pack_id` + numeric `[major, minor, patch]` `version`).
 *
 * @param {Array<{
 *   slug: string,
 *   bp: { uuid: string, version: number[] } | null,
 *   rp: { uuid: string, version: number[] } | null
 * }>} packRecords
 * @returns {{
 *   worldBehaviorPacks: Array<{ pack_id: string, version: number[] }>,
 *   worldResourcePacks: Array<{ pack_id: string, version: number[] }>
 * }}
 */
export function buildBdsWorldPackConfigs(packRecords) {
  const sorted = [...packRecords].sort((a, b) => asciiCompare(a.slug, b.slug));
  const worldBehaviorPacks = [];
  const worldResourcePacks = [];

  for (const record of sorted) {
    if (record.bp) {
      worldBehaviorPacks.push({
        pack_id: record.bp.uuid,
        version: [...record.bp.version],
      });
    }
    if (record.rp) {
      worldResourcePacks.push({
        pack_id: record.rp.uuid,
        version: [...record.rp.version],
      });
    }
  }

  return { worldBehaviorPacks, worldResourcePacks };
}

function formatByteSize(bytes) {
  const kb = (bytes / 1024).toFixed(1);
  return `${bytes} B (${kb} KB)`;
}

/**
 * Builds clean UTF-8 LF Markdown release notes for GitHub Releases.
 *
 * @param {{
 *   tag: string,
 *   packRecords: Array<{
 *     slug: string,
 *     bp: { uuid: string, version: number[], versionString: string } | null,
 *     rp: { uuid: string, version: number[], versionString: string } | null
 *   }>,
 *   artifacts: Array<{ name: string, bytes: number, sha256: string }>,
 *   changelogSection?: string | null
 * }} params
 * @returns {string}
 */
export function buildReleaseNotes({ tag, packRecords, artifacts, changelogSection = null }) {
  const sortedPacks = [...packRecords].sort((a, b) => asciiCompare(a.slug, b.slug));
  const sortedArtifacts = [...artifacts].sort((a, b) => asciiCompare(a.name, b.name));
  const { worldBehaviorPacks, worldResourcePacks } = buildBdsWorldPackConfigs(sortedPacks);

  const lines = [
    `# Bedrock 26.70 / BDS 1.26.70.3 Add-Ons — ${tag}`,
    "",
    "First-party Minecraft: Bedrock Edition `26.70` / Bedrock Dedicated Server (BDS) `1.26.70.3` add-ons by `ishikawamodz`.",
    "",
    "- **One unified versioned file per pack:** Paired Behavior + Resource packs ship as `<pack>-vX.Y.Z.mcaddon`; standalone Behavior or Resource packs ship as `<pack>-vX.Y.Z.mcpack`.",
    "- **Zero experimental toggles required** on BDS or client worlds.",
    "- **Stable Script APIs only:** `@minecraft/server` `2.0.0`/`2.1.0`/`2.6.0`/`2.12.0` and `@minecraft/server-ui` `2.0.0` (zero `-beta` dependencies, zero legacy `script_eval`).",
    '- **Vibrant Visuals PBR compatible:** Every Resource Pack declares `"capabilities": ["pbr"]` with `min_engine_version >= 1.21.120`.',
    "",
  ];

  if (typeof changelogSection === "string" && changelogSection.trim().length > 0) {
    lines.push("## What's Changed", "", changelogSection.trim(), "");
  }

  lines.push(
    "## Pack Summary",
    "",
    "| Pack | Archive | BP Version & Header UUID | RP Version & Header UUID |",
    "| --- | --- | --- | --- |",
  );

  for (const record of sortedPacks) {
    const archiveName = archiveNameForRecord(record) ?? `${record.slug}.mcpack`;
    const bpCell = record.bp
      ? `\`${record.bp.versionString}\` (\`${record.bp.uuid}\`)`
      : "—";
    const rpCell = record.rp
      ? `\`${record.rp.versionString}\` (\`${record.rp.uuid}\`)`
      : "—";
    lines.push(`| \`${record.slug}\` | \`${archiveName}\` | ${bpCell} | ${rpCell} |`);
    if (record.slug === "gallium" && record.bp && record.rp) {
      const visualsArchive = formatMcpackFilename(GALLIUM_VISUALS_SLUG, record.rp.versionString);
      lines.push(
        `| \`${GALLIUM_VISUALS_SLUG}\` *(Global Resources)* | \`${visualsArchive}\` | — | \`${record.rp.versionString}\` (\`${GALLIUM_VISUALS_HEADER_UUID}\`) |`,
      );
    }
  }

  lines.push(
    "",
    "## Artifacts & SHA-256 Checksums",
    "",
    "Download one file per add-on below (paired packs use `.mcaddon`, standalone packs use `.mcpack`) and verify locally with `sha256sum -c SHA256SUMS.txt`. Use `gallium-visuals-vX.Y.Z.mcpack` in Global Resources for visuals-only FPS optimizations on external servers (do not activate it alongside `gallium-vX.Y.Z.mcaddon` on the same world/BDS).",
    "",
    "> **Android Update Note:** If Android shows `\"Duplicate pack detected\"` when updating an already-installed add-on, remove the older version in **Settings → Storage** before tapping the new `.mcaddon`/`.mcpack`.",
    "",
    "| Filename | Size | SHA-256 |",
    "| --- | --- | --- |",
  );

  for (const artifact of sortedArtifacts) {
    lines.push(
      `| \`${artifact.name}\` | ${formatByteSize(artifact.bytes)} | \`${artifact.sha256}\` |`,
    );
  }

  lines.push(
    "",
    "## BDS `1.26.70.3` World Pack Configs",
    "",
    "> **BDS Versioned Folder Note:** Each paired `.mcaddon` ZIP contains versioned `<pack>_bp-vX.Y.Z/` and `<pack>_rp-vX.Y.Z/` folders so installed versions are immediately obvious on disk. Remove older versioned folders from `behavior_packs/` and `resource_packs/` before extracting updates so BDS does not see duplicate UUIDs.",
    "",
    "Copy the desired entries into your world's `world_behavior_packs.json` and `world_resource_packs.json`:",
    "",
    "### `world_behavior_packs.json`",
    "",
    "```json",
    JSON.stringify(worldBehaviorPacks, null, 2),
    "```",
    "",
    "### `world_resource_packs.json`",
    "",
    "```json",
    JSON.stringify(worldResourcePacks, null, 2),
    "```",
    "",
  );

  return lines.join("\n");
}

/**
 * Generates dist/SHA256SUMS.txt and dist/RELEASE_NOTES.md after verifying that every
 * expected .mcpack and .mcaddon archive exists in distDir.
 *
 * @param {{ packsDir: string, distDir: string, tag: string, changelogPath?: string | null }} params
 * @returns {{
 *   tag: string,
 *   artifactCount: number,
 *   sumsPath: string,
 *   notesPath: string,
 *   changelogSection: string | null,
 *   packRecords: ReturnType<typeof collectPackMetadata>,
 *   artifacts: Array<{ name: string, bytes: number, sha256: string }>
 * }}
 */
export function generateReleaseArtifacts({ packsDir, distDir, tag, changelogPath }) {
  const resolvedTag =
    typeof tag === "string" && tag.trim().length > 0 ? tag.trim() : "unreleased";
  const packRecords = collectPackMetadata(packsDir);
  const expectedNames = expectedArtifactNames(packRecords);

  const foundFiles = fs.existsSync(distDir)
    ? fs
        .readdirSync(distDir, { withFileTypes: true })
        .filter(
          (entry) =>
            entry.isFile() &&
            (entry.name.endsWith(".mcpack") || entry.name.endsWith(".mcaddon")),
        )
        .map((entry) => entry.name)
        .sort(asciiCompare)
    : [];

  const foundSet = new Set(foundFiles);
  const expectedSet = new Set(expectedNames);
  const missing = expectedNames.filter((name) => !foundSet.has(name));
  if (missing.length > 0) {
    throw new Error(
      `Missing expected release archive(s) in ${distDir}: ${missing.join(", ")}. Run "npm run verify" or "npm run package" first.`,
    );
  }
  const unexpected = foundFiles.filter((name) => !expectedSet.has(name));
  if (unexpected.length > 0) {
    throw new Error(
      `Unexpected stale release archive(s) in ${distDir}: ${unexpected.join(", ")}. Run "npm run verify" or "npm run package" to clean dist/ first.`,
    );
  }

  const artifacts = foundFiles.map((name) => {
    const buf = fs.readFileSync(path.join(distDir, name));
    return {
      name,
      bytes: buf.length,
      sha256: computeSha256(buf),
    };
  });

  const resolvedChangelogPath =
    changelogPath === undefined
      ? path.resolve(packsDir, "..", "CHANGELOG.md")
      : changelogPath;
  let changelogSection = null;
  if (typeof resolvedChangelogPath === "string" && fs.existsSync(resolvedChangelogPath)) {
    const changelogMarkdown = assertValidUtf8Text(resolvedChangelogPath);
    changelogSection = extractChangelogSection(changelogMarkdown, resolvedTag);
  }

  fs.mkdirSync(distDir, { recursive: true });
  const sumsPath = path.join(distDir, "SHA256SUMS.txt");
  const notesPath = path.join(distDir, "RELEASE_NOTES.md");

  fs.writeFileSync(sumsPath, buildSha256Sums(artifacts), "utf8");
  fs.writeFileSync(
    notesPath,
    buildReleaseNotes({ tag: resolvedTag, packRecords, artifacts, changelogSection }),
    "utf8",
  );

  return {
    tag: resolvedTag,
    artifactCount: artifacts.length,
    sumsPath,
    notesPath,
    changelogSection,
    packRecords,
    artifacts,
  };
}

/**
 * Parses CLI flags (`--tag <value>` or `--tag=<value>`), falling back to RELEASE_TAG or "unreleased".
 *
 * @param {string[]} argv
 * @param {Record<string, string | undefined>} [env=process.env]
 * @returns {string}
 */
export function parseCliTag(argv, env = process.env) {
  let tag = null;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--tag") {
      const next = argv[i + 1];
      if (next === undefined || next.trim().length === 0 || next.startsWith("--")) {
        throw new Error('Option "--tag" requires a non-empty value (e.g. --tag v1.0.0)');
      }
      tag = next.trim();
      i++;
    } else if (arg.startsWith("--tag=")) {
      const val = arg.slice("--tag=".length).trim();
      if (val.length === 0) {
        throw new Error('Option "--tag=" requires a non-empty value (e.g. --tag=v1.0.0)');
      }
      tag = val;
    } else {
      throw new Error(`Unknown CLI argument: "${arg}"`);
    }
  }

  if (tag !== null) {
    return tag;
  }

  const envTag = typeof env?.RELEASE_TAG === "string" ? env.RELEASE_TAG.trim() : "";
  return envTag.length > 0 ? envTag : "unreleased";
}

const isMain =
  process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isMain) {
  try {
    const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
    const packsDir = path.join(rootDir, "packs");
    const distDir = path.join(rootDir, "dist");
    const tag = parseCliTag(process.argv.slice(2), process.env);

    const result = generateReleaseArtifacts({ packsDir, distDir, tag });
    console.log(
      `[release] Prepared ${result.tag}: ${result.artifactCount} archives verified`,
    );
    console.log(`[release] Wrote ${path.relative(rootDir, result.sumsPath)}`);
    console.log(`[release] Wrote ${path.relative(rootDir, result.notesPath)}`);
  } catch (err) {
    console.error(`[release] ERROR: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
}
