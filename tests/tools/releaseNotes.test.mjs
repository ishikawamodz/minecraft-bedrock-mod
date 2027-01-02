import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { packagePacks } from "../../tools/package.mjs";
import {
  buildBdsWorldPackConfigs,
  buildReleaseNotes,
  buildSha256Sums,
  collectPackMetadata,
  computeSha256,
  expectedArtifactNames,
  extractChangelogSection,
  generateReleaseArtifacts,
  parseCliTag,
} from "../../tools/release-notes.mjs";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const LIVE_PACKS_DIR = path.join(REPO_ROOT, "packs");
const RELEASE_WORKFLOW_PATH = path.join(REPO_ROOT, ".github", "workflows", "release.yml");

function makeTempDir(prefix = "mc-release-test-") {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

describe("tools/release-notes.mjs — pure checksum & metadata helpers", () => {
  it("computeSha256 matches known SHA-256 test vectors", () => {
    assert.equal(
      computeSha256(Buffer.alloc(0)),
      "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
    );
    assert.equal(
      computeSha256(Buffer.from("abc", "utf8")),
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
    assert.equal(
      computeSha256("The quick brown fox jumps over the lazy dog"),
      "d7a8fbb307d7809469ca9abcb0082e4f8d5651e46d3cdb762d02d0bf37c9e592",
    );
  });

  it("buildSha256Sums sorts deterministically in ASCII order with two spaces and LF endings", () => {
    const input = [
      { name: "z-pack.mcpack", sha256: "b".repeat(64) },
      { name: "A-pack.mcpack", sha256: "a".repeat(64) },
      { name: "a-pack.mcaddon", sha256: "c".repeat(64) },
    ];
    const snapshot = input.map((e) => ({ ...e }));

    const output = buildSha256Sums(input);
    assert.deepEqual(input, snapshot, "must not mutate input array");
    assert.equal(output.includes("\r"), false, "must use LF line endings");
    assert.equal(
      output,
      [
        `${"a".repeat(64)}  A-pack.mcpack`,
        `${"c".repeat(64)}  a-pack.mcaddon`,
        `${"b".repeat(64)}  z-pack.mcpack`,
        "",
      ].join("\n"),
    );
    assert.equal(buildSha256Sums([]), "");
  });

  it("collectPackMetadata and expectedArtifactNames match all 11 live first-party packs with versioned filenames", () => {
    const records = collectPackMetadata(LIVE_PACKS_DIR);
    assert.equal(records.length, 11);
    assert.deepEqual(
      records.map((r) => r.slug),
      [
        "anti-exploit",
        "durability-viewer",
        "essentials",
        "fast-loading-screen",
        "gallium",
        "heartbar",
        "java-saturation",
        "no-grief-creeper",
        "spawn-protection",
        "torch-offhand",
        "world-border",
      ],
    );

    const bySlug = new Map(records.map((r) => [r.slug, r]));

    assert.deepEqual(bySlug.get("anti-exploit").bp, {
      uuid: "f0efc6d1-e1b9-4005-87d0-f593ead47e32",
      version: [1, 1, 1],
      versionString: "1.1.1",
    });
    assert.equal(bySlug.get("anti-exploit").rp, null);

    assert.deepEqual(bySlug.get("durability-viewer").bp, {
      uuid: "79b58a5a-528b-4d7a-a43a-2fc8e29ef399",
      version: [1, 0, 13],
      versionString: "1.0.13",
    });
    assert.deepEqual(bySlug.get("durability-viewer").rp, {
      uuid: "f2a1f36c-53ff-42ee-88e3-0a212df4888f",
      version: [1, 0, 13],
      versionString: "1.0.13",
    });

    assert.deepEqual(bySlug.get("essentials").bp, {
      uuid: "b0ecfb93-86dd-4d38-8085-6c5b0829a9d1",
      version: [1, 2, 1],
      versionString: "1.2.1",
    });
    assert.equal(bySlug.get("essentials").rp, null);

    assert.equal(bySlug.get("fast-loading-screen").bp, null);
    assert.deepEqual(bySlug.get("fast-loading-screen").rp, {
      uuid: "4b9fe4ee-4cbd-4515-be3c-e28131d26028",
      version: [1, 0, 3],
      versionString: "1.0.3",
    });

    assert.deepEqual(bySlug.get("gallium").bp, {
      uuid: "42d2f0cd-f1eb-40d8-a441-e41aa4a54d38",
      version: [1, 3, 0],
      versionString: "1.3.0",
    });
    assert.deepEqual(bySlug.get("gallium").rp, {
      uuid: "7d697b45-ba43-40a9-b3db-0ee0b87b5b1f",
      version: [1, 3, 0],
      versionString: "1.3.0",
    });

    assert.deepEqual(bySlug.get("heartbar").bp, {
      uuid: "983ebe03-b935-4911-ad9d-ca1b8222ea68",
      version: [0, 6, 10],
      versionString: "0.6.10",
    });
    assert.deepEqual(bySlug.get("heartbar").rp, {
      uuid: "7dbb50a4-abc2-4d44-8c4a-4d6e738895a6",
      version: [0, 6, 10],
      versionString: "0.6.10",
    });

    assert.deepEqual(bySlug.get("java-saturation").bp, {
      uuid: "6d4e8a12-9b7c-4f23-8e5a-c1d94b7f2a08",
      version: [1, 1, 6],
      versionString: "1.1.6",
    });
    assert.deepEqual(bySlug.get("java-saturation").rp, {
      uuid: "b7c2e9f4-3a58-4d6e-9c1b-84f2d5a7e603",
      version: [1, 1, 6],
      versionString: "1.1.6",
    });

    assert.deepEqual(bySlug.get("no-grief-creeper").bp, {
      uuid: "3f9c2a7b-5e81-4d64-b2c8-7a3f1e09d5b4",
      version: [1, 1, 3],
      versionString: "1.1.3",
    });
    assert.equal(bySlug.get("no-grief-creeper").rp, null);

    assert.deepEqual(bySlug.get("spawn-protection").bp, {
      uuid: "81ad2f86-e04e-4c50-8e14-399d48144ab9",
      version: [1, 3, 0],
      versionString: "1.3.0",
    });
    assert.deepEqual(bySlug.get("spawn-protection").rp, {
      uuid: "8c2ac0b2-aaff-4967-be8f-90746662df37",
      version: [1, 3, 0],
      versionString: "1.3.0",
    });

    assert.deepEqual(bySlug.get("torch-offhand").bp, {
      uuid: "3f8a2c7e-5b1d-4e9f-8a6c-2d4f7b9e1c5a",
      version: [1, 3, 0],
      versionString: "1.3.0",
    });
    assert.equal(bySlug.get("torch-offhand").rp, null);

    assert.deepEqual(bySlug.get("world-border").bp, {
      uuid: "b763cce8-20c6-4ae7-a0be-da2a3edd3c1c",
      version: [1, 1, 0],
      versionString: "1.1.0",
    });
    assert.deepEqual(bySlug.get("world-border").rp, {
      uuid: "bc81ce71-74d9-44a0-8d53-f9fd080c35ba",
      version: [1, 1, 0],
      versionString: "1.1.0",
    });

    const expectedNames = expectedArtifactNames(records);
    assert.deepEqual(expectedNames, [
      "anti-exploit-v1.1.1.mcpack",
      "durability-viewer-v1.0.13.mcaddon",
      "essentials-v1.2.1.mcpack",
      "fast-loading-screen-v1.0.3.mcpack",
      "gallium-v1.3.0.mcaddon",
      "gallium-visuals-v1.3.0.mcpack",
      "heartbar-v0.6.10.mcaddon",
      "java-saturation-v1.1.6.mcaddon",
      "no-grief-creeper-v1.1.3.mcpack",
      "spawn-protection-v1.3.0.mcaddon",
      "torch-offhand-v1.3.0.mcpack",
      "world-border-v1.1.0.mcaddon",
    ]);
  });

  it("extractChangelogSection matches vX.Y.Z, X.Y.Z, date-suffixed headings, Unreleased fallback, and missing returns null", () => {
    const sample = [
      "# Changelog",
      "",
      "## [Unreleased]",
      "",
      "- Pending work item",
      "",
      "## [v1.2.0](https://example.com/releases/tag/v1.2.0) - 2026-12-20",
      "",
      "### Changed",
      "- Linked release heading",
      "",
      "## [v1.1.0] - 2026-12-17",
      "",
      "### Added",
      "- Versioned archives",
      "",
      "## [1.0.1]",
      "",
      "### Fixed",
      "- Creeper filter",
      "",
    ].join("\n");

    assert.equal(
      extractChangelogSection(sample, "v1.2.0"),
      "### Changed\n- Linked release heading",
    );
    assert.equal(
      extractChangelogSection(sample, "v1.1.0"),
      "### Added\n- Versioned archives",
    );
    assert.equal(
      extractChangelogSection(sample, "1.1.0"),
      "### Added\n- Versioned archives",
    );
    assert.equal(
      extractChangelogSection(sample, "V1.1.0"),
      "### Added\n- Versioned archives",
    );
    assert.equal(
      extractChangelogSection(sample, "v1.0.1"),
      "### Fixed\n- Creeper filter",
    );
    assert.equal(
      extractChangelogSection(sample, "1.0.1"),
      "### Fixed\n- Creeper filter",
    );
    assert.equal(
      extractChangelogSection(sample, "unreleased"),
      "- Pending work item",
    );
    assert.equal(
      extractChangelogSection(sample, "v9.9.9"),
      "- Pending work item",
    );

    const emptyUnreleased = [
      "# Changelog",
      "",
      "## [Unreleased]",
      "",
      "## [v1.0.0]",
      "",
      "- Initial release",
      "",
    ].join("\n");
    assert.equal(extractChangelogSection(emptyUnreleased, "v9.9.9"), null);
    assert.equal(extractChangelogSection(emptyUnreleased, "unreleased"), null);
    assert.equal(extractChangelogSection("", "v1.0.0"), null);
  });

  it("buildBdsWorldPackConfigs emits exact Bedrock pack_id + numeric version arrays with zero uuid keys", () => {
    const records = collectPackMetadata(LIVE_PACKS_DIR);
    const { worldBehaviorPacks, worldResourcePacks } = buildBdsWorldPackConfigs(records);

    assert.equal(worldBehaviorPacks.length, 10);
    assert.equal(worldResourcePacks.length, 7);

    for (const entry of [...worldBehaviorPacks, ...worldResourcePacks]) {
      assert.deepEqual(Object.keys(entry).sort(), ["pack_id", "version"]);
      assert.equal("uuid" in entry, false);
      assert.equal(typeof entry.pack_id, "string");
      assert.equal(Array.isArray(entry.version), true);
      assert.equal(entry.version.length, 3);
      assert.equal(
        entry.version.every((n) => typeof n === "number" && Number.isInteger(n) && n >= 0),
        true,
      );
    }

    assert.deepEqual(worldBehaviorPacks[0], {
      pack_id: "f0efc6d1-e1b9-4005-87d0-f593ead47e32",
      version: [1, 1, 1],
    });
    assert.deepEqual(worldBehaviorPacks[1], {
      pack_id: "79b58a5a-528b-4d7a-a43a-2fc8e29ef399",
      version: [1, 0, 13],
    });
    assert.deepEqual(worldBehaviorPacks[2], {
      pack_id: "b0ecfb93-86dd-4d38-8085-6c5b0829a9d1",
      version: [1, 2, 1],
    });
    assert.deepEqual(worldBehaviorPacks[3], {
      pack_id: "42d2f0cd-f1eb-40d8-a441-e41aa4a54d38",
      version: [1, 3, 0],
    });
    assert.deepEqual(worldBehaviorPacks[4], {
      pack_id: "983ebe03-b935-4911-ad9d-ca1b8222ea68",
      version: [0, 6, 10],
    });
    assert.deepEqual(worldBehaviorPacks[5], {
      pack_id: "6d4e8a12-9b7c-4f23-8e5a-c1d94b7f2a08",
      version: [1, 1, 6],
    });
    assert.deepEqual(worldBehaviorPacks[6], {
      pack_id: "3f9c2a7b-5e81-4d64-b2c8-7a3f1e09d5b4",
      version: [1, 1, 3],
    });
    assert.deepEqual(worldBehaviorPacks[7], {
      pack_id: "81ad2f86-e04e-4c50-8e14-399d48144ab9",
      version: [1, 3, 0],
    });
    assert.deepEqual(worldBehaviorPacks[9], {
      pack_id: "b763cce8-20c6-4ae7-a0be-da2a3edd3c1c",
      version: [1, 1, 0],
    });
    assert.deepEqual(worldResourcePacks[0], {
      pack_id: "f2a1f36c-53ff-42ee-88e3-0a212df4888f",
      version: [1, 0, 13],
    });
    assert.deepEqual(worldResourcePacks[1], {
      pack_id: "4b9fe4ee-4cbd-4515-be3c-e28131d26028",
      version: [1, 0, 3],
    });
    assert.deepEqual(worldResourcePacks[2], {
      pack_id: "7d697b45-ba43-40a9-b3db-0ee0b87b5b1f",
      version: [1, 3, 0],
    });
    assert.deepEqual(worldResourcePacks[3], {
      pack_id: "7dbb50a4-abc2-4d44-8c4a-4d6e738895a6",
      version: [0, 6, 10],
    });
    assert.deepEqual(worldResourcePacks[4], {
      pack_id: "b7c2e9f4-3a58-4d6e-9c1b-84f2d5a7e603",
      version: [1, 1, 6],
    });
    assert.equal(
      worldResourcePacks.some((e) => e.pack_id === "e6a4b8c2-91d3-4f7a-8b5e-2c1d9a4f6e80"),
      false,
      "gallium-visuals Global Resources RP must NOT be duplicated into BDS world_resource_packs.json",
    );
    assert.deepEqual(worldResourcePacks[5], {
      pack_id: "8c2ac0b2-aaff-4967-be8f-90746662df37",
      version: [1, 3, 0],
    });
    assert.deepEqual(worldResourcePacks[6], {
      pack_id: "bc81ce71-74d9-44a0-8d53-f9fd080c35ba",
      version: [1, 1, 0],
    });
  });

  it("parseCliTag parses --tag forms, falls back to RELEASE_TAG/unreleased, and rejects missing values", () => {
    assert.equal(parseCliTag(["--tag", "v1.0.0"], {}), "v1.0.0");
    assert.equal(parseCliTag(["--tag=v2.1.0-rc.1"], {}), "v2.1.0-rc.1");
    assert.equal(parseCliTag([], { RELEASE_TAG: "v0.9.0" }), "v0.9.0");
    assert.equal(parseCliTag([], {}), "unreleased");

    assert.throws(() => parseCliTag(["--tag"], {}), /requires a non-empty value/i);
    assert.throws(() => parseCliTag(["--tag="], {}), /requires a non-empty value/i);
    assert.throws(() => parseCliTag(["--tag", "--other"], {}), /requires a non-empty value/i);
    assert.throws(() => parseCliTag(["--bogus"], {}), /Unknown CLI argument/i);
  });
});

describe("tools/release-notes.mjs & tools/package.mjs — end-to-end integration", () => {
  it("generates verified SHA256SUMS.txt and RELEASE_NOTES.md with injected changelog for exact 12 versioned archives and rejects missing or stale archives", () => {
    const tmp = makeTempDir();
    try {
      const distDir = path.join(tmp, "dist");
      const pkg = packagePacks(LIVE_PACKS_DIR, distDir);
      assert.equal(pkg.ok, true, pkg.errors.join("\n"));
      assert.equal(pkg.artifacts.length, 12);

      const res = generateReleaseArtifacts({
        packsDir: LIVE_PACKS_DIR,
        distDir,
        tag: "v1.1.0",
      });

      assert.equal(res.tag, "v1.1.0");
      assert.equal(res.artifactCount, 12);
      assert.equal(fs.existsSync(res.sumsPath), true);
      assert.equal(fs.existsSync(res.notesPath), true);
      assert.ok(
        typeof res.changelogSection === "string" && res.changelogSection.length > 0,
        "CHANGELOG.md v1.1.0 section must be extracted",
      );

      const sumsText = fs.readFileSync(res.sumsPath, "utf8");
      const notesText = fs.readFileSync(res.notesPath, "utf8");

      assert.equal(sumsText.includes("\r"), false);
      assert.equal(notesText.includes("\r"), false);
      // Zero ASCII control characters except LF (0x0A)
      assert.equal(/[\x00-\x09\x0b-\x1f\x7f]/.test(notesText), false);
      assert.equal(notesText.includes("\uFFFD"), false);

      // Verify every line in SHA256SUMS.txt matches actual file digest
      const sumLines = sumsText.trim().split("\n");
      assert.equal(sumLines.length, 12);
      for (const line of sumLines) {
        const match = line.match(/^([0-9a-f]{64})  (.+)$/);
        assert.ok(match, `Invalid SHA256SUMS line: ${line}`);
        const [, digest, filename] = match;
        const actual = computeSha256(fs.readFileSync(path.join(distDir, filename)));
        assert.equal(digest, actual, `Digest mismatch for ${filename}`);
        assert.ok(notesText.includes(filename), `RELEASE_NOTES.md missing ${filename}`);
        assert.ok(notesText.includes(digest), `RELEASE_NOTES.md missing hash for ${filename}`);
      }

      assert.ok(notesText.includes("# Bedrock 26.70 / BDS 1.26.70.3 Add-Ons — v1.1.0"));
      assert.ok(notesText.includes("## What's Changed"));
      assert.ok(notesText.includes(res.changelogSection));
      assert.ok(notesText.includes("<pack>_bp-vX.Y.Z/"));
      assert.ok(notesText.includes("Duplicate pack detected"));
      assert.ok(notesText.includes("Settings → Storage"));
      assert.ok(notesText.includes("world_behavior_packs.json"));
      assert.ok(notesText.includes("world_resource_packs.json"));
      assert.ok(notesText.includes('"pack_id": "f0efc6d1-e1b9-4005-87d0-f593ead47e32"'));
      assert.ok(notesText.includes('"pack_id": "79b58a5a-528b-4d7a-a43a-2fc8e29ef399"'));
      assert.ok(notesText.includes('"pack_id": "f2a1f36c-53ff-42ee-88e3-0a212df4888f"'));
      assert.ok(notesText.includes('"pack_id": "b0ecfb93-86dd-4d38-8085-6c5b0829a9d1"'));
      assert.ok(notesText.includes('"pack_id": "42d2f0cd-f1eb-40d8-a441-e41aa4a54d38"'));
      assert.ok(notesText.includes('"pack_id": "7d697b45-ba43-40a9-b3db-0ee0b87b5b1f"'));
      assert.ok(notesText.includes('"pack_id": "983ebe03-b935-4911-ad9d-ca1b8222ea68"'));
      assert.ok(notesText.includes('"pack_id": "4b9fe4ee-4cbd-4515-be3c-e28131d26028"'));
      assert.ok(notesText.includes('"pack_id": "81ad2f86-e04e-4c50-8e14-399d48144ab9"'));
      assert.ok(notesText.includes('"pack_id": "8c2ac0b2-aaff-4967-be8f-90746662df37"'));
      assert.ok(notesText.includes('"pack_id": "b763cce8-20c6-4ae7-a0be-da2a3edd3c1c"'));
      assert.ok(notesText.includes('"pack_id": "bc81ce71-74d9-44a0-8d53-f9fd080c35ba"'));
      assert.equal(
        notesText.includes('"pack_id": "e6a4b8c2-91d3-4f7a-8b5e-2c1d9a4f6e80"'),
        false,
        "gallium-visuals UUID must not appear in BDS world_resource_packs.json JSON snippet",
      );

      // Also verify pure buildReleaseNotes matches generated output
      assert.equal(
        buildReleaseNotes({
          tag: "v1.1.0",
          packRecords: res.packRecords,
          artifacts: res.artifacts,
          changelogSection: res.changelogSection,
        }),
        notesText,
      );

      // Unexpected stale archive error path: drop an extra .mcpack and ensure rejection
      fs.writeFileSync(path.join(distDir, "heartbar-bp.mcpack"), "stale", "utf8");
      assert.throws(
        () =>
          generateReleaseArtifacts({
            packsDir: LIVE_PACKS_DIR,
            distDir,
            tag: "v1.1.0",
          }),
        (err) => {
          assert.match(err.message, /Unexpected stale release archive.*heartbar-bp\.mcpack/);
          return true;
        },
      );
      fs.unlinkSync(path.join(distDir, "heartbar-bp.mcpack"));

      // Missing-artifact error path: delete 1 expected versioned archive and ensure clear error
      fs.unlinkSync(path.join(distDir, "torch-offhand-v1.3.0.mcpack"));
      assert.throws(
        () =>
          generateReleaseArtifacts({
            packsDir: LIVE_PACKS_DIR,
            distDir,
            tag: "v1.1.0",
          }),
        (err) => {
          assert.match(err.message, /torch-offhand-v1\.3\.0\.mcpack/);
          assert.match(err.message, /npm run verify|npm run package/);
          return true;
        },
      );
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("packagePacks removes stale SHA256SUMS.txt and RELEASE_NOTES.md from distDir before rebuilding", () => {
    const tmp = makeTempDir();
    try {
      const distDir = path.join(tmp, "dist");
      fs.mkdirSync(distDir, { recursive: true });
      const staleSums = path.join(distDir, "SHA256SUMS.txt");
      const staleNotes = path.join(distDir, "RELEASE_NOTES.md");
      const staleArchive = path.join(distDir, "stale-old.mcpack");
      fs.writeFileSync(staleSums, "stale sums\n", "utf8");
      fs.writeFileSync(staleNotes, "# stale notes\n", "utf8");
      fs.writeFileSync(staleArchive, "stale", "utf8");

      const pkg = packagePacks(LIVE_PACKS_DIR, distDir);
      assert.equal(pkg.ok, true, pkg.errors.join("\n"));
      assert.equal(fs.existsSync(staleSums), false, "stale SHA256SUMS.txt must be deleted");
      assert.equal(fs.existsSync(staleNotes), false, "stale RELEASE_NOTES.md must be deleted");
      assert.equal(fs.existsSync(staleArchive), false, "stale .mcpack must be deleted");
      assert.equal(pkg.artifacts.length, 12);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});

describe(".github/workflows/release.yml — workflow hygiene & security checks", () => {
  it("declares permissions, concurrency, triggers, safe env interpolation, tag checks, verification, and built-in gh release", () => {
    assert.equal(fs.existsSync(RELEASE_WORKFLOW_PATH), true, "release.yml must exist");
    const yaml = fs.readFileSync(RELEASE_WORKFLOW_PATH, "utf8");

    assert.equal(yaml.includes("\r"), false, "release.yml must use LF line endings");
    assert.match(yaml, /^name:\s*Release Bedrock Add-Ons$/m);
    assert.match(yaml, /^permissions:\s*\n\s+contents:\s*write$/m);
    assert.match(yaml, /^concurrency:\s*\n\s+group:\s*release-/m);
    assert.match(yaml, /cancel-in-progress:\s*false/);
    assert.match(yaml, /tags:\s*\n\s+-\s*"v\*"/);
    assert.match(yaml, /workflow_dispatch:/);
    assert.match(yaml, /git ls-remote --tags origin/);
    assert.match(yaml, /npm run verify/);
    assert.match(yaml, /npm run release:prepare/);
    assert.match(yaml, /sha256sum -c SHA256SUMS\.txt/);
    assert.match(yaml, /wc -l < dist\/SHA256SUMS\.txt/);
    assert.match(yaml, /\$\{#assets\[@\]\} < 13/);
    assert.match(yaml, /gh release view/);
    assert.match(yaml, /gh release edit/);
    assert.match(yaml, /gh release upload/);
    assert.match(yaml, /gh release create/);

    // Verify zero third-party Marketplace release actions (only official checkout & setup-node)
    const usesMatches = [...yaml.matchAll(/^\s+uses:\s*(\S+)/gm)].map((m) => m[1]);
    assert.deepEqual(usesMatches, ["actions/checkout@v4", "actions/setup-node@v4"]);

    // Verify inputs are passed via env: and NEVER interpolated directly inside bash run: blocks
    assert.match(yaml, /INPUT_TAG:\s*\$\{\{\s*inputs\.tag\s*\}\}/);
    assert.match(yaml, /INPUT_PRERELEASE:\s*\$\{\{\s*inputs\.prerelease\s*\}\}/);

    const lines = yaml.split("\n");
    let inRunBlock = false;
    let runIndent = 0;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const runInline = line.match(/^(\s*)run:\s*(.*)$/);
      if (runInline) {
        const rest = runInline[2].trim();
        if (rest === "|" || rest === ">" || rest === "|-" || rest === ">-") {
          inRunBlock = true;
          runIndent = runInline[1].length;
        } else {
          assert.equal(
            rest.includes("${{ inputs."),
            false,
            `Raw inputs interpolation inside run: on line ${i + 1}`,
          );
          inRunBlock = false;
        }
        continue;
      }
      if (inRunBlock) {
        if (line.trim().length === 0) {
          continue;
        }
        const indent = line.match(/^(\s*)/)[1].length;
        if (indent <= runIndent) {
          inRunBlock = false;
        } else {
          assert.equal(
            line.includes("${{ inputs."),
            false,
            `Raw inputs interpolation inside run: block on line ${i + 1}`,
          );
        }
      }
    }
  });
});
