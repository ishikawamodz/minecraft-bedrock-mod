import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { parseJsonc } from "../../tools/lib/jsonc.mjs";
import {
  createZipBuffer,
  listZipEntries,
  readZipEntries,
  writeZipFile,
} from "../../tools/lib/zip.mjs";
import {
  checkManifests,
  compareVersionTriples,
  extractVersionTriple,
} from "../../tools/checks/manifests.mjs";
import { checkScripts } from "../../tools/checks/scripts.mjs";
import { checkXref } from "../../tools/checks/xref.mjs";
import { packagePacks, verifyArchive } from "../../tools/package.mjs";
import { checkJsoncFiles } from "../../tools/verify.mjs";

function makeTempDir(prefix = "mc-verify-test-") {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function writeFile(root, relPath, content) {
  const full = path.join(root, relPath);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content);
  return full;
}

function createValidPng(width = 4, height = 4) {
  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    crcTable[n] = c >>> 0;
  }
  const crc32 = (buf) => {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) {
      c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    }
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const typeBuf = Buffer.from(type, "ascii");
    const lenBuf = Buffer.alloc(4);
    lenBuf.writeUInt32BE(data.length, 0);
    const crcBuf = Buffer.alloc(4);
    crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
    return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
  };
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const raw = Buffer.alloc((width * 4 + 1) * height);
  const idat = zlib.deflateSync(raw);
  return Buffer.concat([sig, chunk("IHDR", ihdr), chunk("IDAT", idat), chunk("IEND", Buffer.alloc(0))]);
}

function buildValidV2Heartbar(packsDir) {
  const bpHeaderUuid = crypto.randomUUID();
  const bpDataUuid = crypto.randomUUID();
  const bpScriptUuid = crypto.randomUUID();
  const rpHeaderUuid = crypto.randomUUID();
  const rpResUuid = crypto.randomUUID();

  writeFile(
    packsDir,
    "heartbar/bp/manifest.json",
    JSON.stringify(
      {
        format_version: 2,
        header: {
          name: "pack.name",
          description: "pack.description",
          uuid: bpHeaderUuid,
          version: [0, 1, 0],
          min_engine_version: [1, 21, 120],
        },
        modules: [
          { type: "data", uuid: bpDataUuid, version: [0, 1, 0] },
          {
            type: "script",
            language: "javascript",
            uuid: bpScriptUuid,
            entry: "scripts/main.js",
            version: [0, 1, 0],
          },
        ],
        dependencies: [
          { module_name: "@minecraft/server", version: "2.0.0" },
          { uuid: rpHeaderUuid, version: [0, 1, 0] },
        ],
        metadata: { authors: ["ishikawamodz"], product_type: "addon" },
      },
      null,
      2,
    ),
  );
  writeFile(packsDir, "heartbar/bp/texts/languages.json", '["en_US"]\n');
  writeFile(packsDir, "heartbar/bp/texts/en_US.lang", "pack.name=HeartBar BP v0.1.0\npack.description=Test BP\n");
  writeFile(packsDir, "heartbar/bp/pack_icon.png", createValidPng(16, 16));
  writeFile(
    packsDir,
    "heartbar/bp/scripts/helper.js",
    'export function ping() { return "https://example.com // not a comment"; }\n',
  );
  writeFile(
    packsDir,
    "heartbar/bp/scripts/main.js",
    [
      "// Commented out: import 'bad-module'; require('fs');",
      'import { world } from "@minecraft/server";',
      'import { ping } from "./helper.js";',
      "world.afterEvents.worldLoad.subscribe(() => { void ping(); });",
      "",
    ].join("\n"),
  );

  writeFile(
    packsDir,
    "heartbar/rp/manifest.json",
    JSON.stringify(
      {
        format_version: 2,
        header: {
          name: "pack.name",
          description: "pack.description",
          uuid: rpHeaderUuid,
          version: [0, 1, 0],
          min_engine_version: [1, 21, 120],
        },
        modules: [{ type: "resources", uuid: rpResUuid, version: [0, 1, 0] }],
        dependencies: [{ uuid: bpHeaderUuid, version: [0, 1, 0] }],
        capabilities: ["pbr"],
        metadata: { authors: ["ishikawamodz"], product_type: "addon" },
      },
      null,
      2,
    ),
  );
  writeFile(packsDir, "heartbar/rp/texts/languages.json", '["en_US"]\n');
  writeFile(packsDir, "heartbar/rp/texts/en_US.lang", "pack.name=HeartBar RP v0.1.0\npack.description=Test RP\n");
  writeFile(packsDir, "heartbar/rp/pack_icon.png", createValidPng(16, 16));

  return { bpHeaderUuid, bpDataUuid, bpScriptUuid, rpHeaderUuid, rpResUuid };
}

describe("JSONC parser", () => {
  it("strips line and block comments without corrupting URLs or escaped quotes", () => {
    const input = [
      "{",
      '  // line comment',
      '  "url": "https://example.com/a//b/*c*/",',
      '  "escaped": "hello \\"world\\" // keep",',
      "  /* multi-line",
      "     comment */",
      '  "ok": true',
      "}",
    ].join("\n");
    const parsed = parseJsonc(input, "sample.jsonc");
    assert.deepEqual(parsed, {
      url: "https://example.com/a//b/*c*/",
      escaped: 'hello "world" // keep',
      ok: true,
    });
  });

  it("rejects malformed JSON and preserves exact line number after multi-line comments", () => {
    const input = [
      "{",
      "  /*",
      "   * line 3",
      "   * line 4",
      "   */",
      '  "a": 1,',
      '  "broken": @@@',
      "}",
    ].join("\n");

    assert.throws(
      () => parseJsonc(input, "broken.jsonc"),
      (err) => {
        assert.match(err.message, /broken\.jsonc:7:/);
        return true;
      },
    );
  });

  it("rejects trailing commas with accurate filePath:line:col", () => {
    const input = [
      "{",
      "  /* comment line 2",
      "     comment line 3 */",
      '  "items": [1, 2,],',
      "}",
    ].join("\n");

    assert.throws(
      () => parseJsonc(input, "trailing.json"),
      (err) => {
        assert.match(err.message, /trailing\.json:4:17:.*Trailing comma/i);
        return true;
      },
    );
  });
});

describe("Manifest verifier", () => {
  it("compares version triples numerically across integer arrays and SemVer strings", () => {
    assert.deepEqual(extractVersionTriple([1, 21, 120]), [1, 21, 120]);
    assert.deepEqual(extractVersionTriple("1.26.40"), [1, 26, 40]);
    assert.deepEqual(extractVersionTriple("26.0.0-beta.1"), [26, 0, 0]);
    assert.equal(compareVersionTriples([1, 21, 120], [1, 21, 90]), 1);
    assert.equal(compareVersionTriples([1, 26, 40], [1, 21, 120]), 1);
    assert.equal(compareVersionTriples([26, 0, 0], [1, 21, 120]), 1);
    assert.equal(compareVersionTriples([1, 21, 120], [1, 21, 120]), 0);
  });

  it("passes valid format_version 2 with @minecraft/server SemVer string AND format_version 3 RP with PBR", () => {
    const tmp = makeTempDir();
    try {
      const packsDir = path.join(tmp, "packs");
      buildValidV2Heartbar(packsDir);

      // Add a format_version 3 RP under packs/gallium/rp
      writeFile(
        packsDir,
        "gallium/rp/manifest.json",
        JSON.stringify(
          {
            format_version: 3,
            header: {
              name: "pack.name",
              description: "pack.description",
              uuid: crypto.randomUUID(),
              version: "1.2.3",
              min_engine_version: "1.21.120",
            },
            modules: [
              {
                type: "resources",
                uuid: crypto.randomUUID(),
                version: "1.2.3",
              },
            ],
            capabilities: ["pbr"],
            metadata: { product_type: "addon" },
          },
          null,
          2,
        ),
      );
      writeFile(packsDir, "gallium/rp/texts/languages.json", '["en_US"]\n');
      writeFile(
        packsDir,
        "gallium/rp/texts/en_US.lang",
        "pack.name=Gallium V3 RP v1.2.3\npack.description=Format version 3 SemVer RP\n",
      );

      // Add an empty placeholder pack folder to ensure it is cleanly ignored
      writeFile(packsDir, "torch-offhand/.gitkeep", "");

      const res = checkManifests(packsDir);
      assert.equal(res.ok, true, res.errors.join("\n"));
      assert.equal(res.filesChecked, 3);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("passes standalone BP-only packs (no-grief-creeper, torch-offhand) with @minecraft/server 2.1.0 and min_engine_version [1, 26, 40]", () => {
    const tmp = makeTempDir();
    try {
      const packsDir = path.join(tmp, "packs");
      for (const slug of ["no-grief-creeper", "torch-offhand"]) {
        writeFile(
          packsDir,
          `${slug}/bp/manifest.json`,
          JSON.stringify(
            {
              format_version: 2,
              header: {
                name: "pack.name",
                description: "pack.description",
                uuid: crypto.randomUUID(),
                version: [1, 0, 0],
                min_engine_version: [1, 26, 40],
              },
              modules: [
                {
                  type: "script",
                  language: "javascript",
                  uuid: crypto.randomUUID(),
                  entry: "scripts/main.js",
                  version: [1, 0, 0],
                },
              ],
              dependencies: [{ module_name: "@minecraft/server", version: "2.1.0" }],
              metadata: { product_type: "addon" },
            },
            null,
            2,
          ),
        );
        writeFile(packsDir, `${slug}/bp/texts/languages.json`, '["en_US"]\n');
        writeFile(
          packsDir,
          `${slug}/bp/texts/en_US.lang`,
          `pack.name=${slug} BP v1.0.0\npack.description=Standalone ${slug} behavior pack\n`,
        );
        writeFile(packsDir, `${slug}/bp/scripts/main.js`, 'import { world } from "@minecraft/server";\nvoid world;\n');
      }

      const res = checkManifests(packsDir);
      assert.equal(res.ok, true, res.errors.join("\n"));
      assert.equal(res.filesChecked, 2);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("rejects legacy capabilities: ['script_eval'] and -beta script dependencies across all packs", () => {
    const tmp = makeTempDir();
    try {
      const packsDir = path.join(tmp, "packs");
      writeFile(
        packsDir,
        "torch-offhand/bp/manifest.json",
        JSON.stringify(
          {
            format_version: 2,
            header: {
              name: "Torch Offhand BP",
              description: "Legacy capability test",
              uuid: crypto.randomUUID(),
              version: [1, 0, 0],
              min_engine_version: [1, 21, 120],
            },
            modules: [
              {
                type: "script",
                language: "javascript",
                uuid: crypto.randomUUID(),
                entry: "scripts/main.js",
                version: [1, 0, 0],
              },
            ],
            capabilities: ["script_eval"],
            dependencies: [{ module_name: "@minecraft/server", version: "2.0.0-beta" }],
          },
          null,
          2,
        ),
      );
      writeFile(packsDir, "torch-offhand/bp/scripts/main.js", "export const ok = true;\n");

      const res = checkManifests(packsDir);
      assert.equal(res.ok, false);
      assert.ok(res.errors.some((e) => /script_eval/i.test(e)));
      assert.ok(res.errors.some((e) => /beta/i.test(e)));
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("passes @minecraft/server 2.12.0 and @minecraft/server-ui 2.0.0 while rejecting -beta and unapproved versions", () => {
    const tmp = makeTempDir();
    try {
      const okPacksDir = path.join(tmp, "ok-packs");
      writeFile(
        okPacksDir,
        "anti-exploit/bp/manifest.json",
        JSON.stringify(
          {
            format_version: 2,
            header: {
              name: "pack.name",
              description: "pack.description",
              uuid: crypto.randomUUID(),
              version: [1, 0, 0],
              min_engine_version: [1, 21, 120],
            },
            modules: [
              {
                type: "script",
                language: "javascript",
                uuid: crypto.randomUUID(),
                entry: "scripts/main.js",
                version: [1, 0, 0],
              },
            ],
            dependencies: [{ module_name: "@minecraft/server", version: "2.12.0" }],
            metadata: { product_type: "addon" },
          },
          null,
          2,
        ),
      );
      writeFile(okPacksDir, "anti-exploit/bp/texts/languages.json", '["en_US"]\n');
      writeFile(
        okPacksDir,
        "anti-exploit/bp/texts/en_US.lang",
        "pack.name=Anti-Exploit v1.0.0\npack.description=Test pack\n",
      );
      writeFile(
        okPacksDir,
        "anti-exploit/bp/scripts/main.js",
        'import { world } from "@minecraft/server";\nvoid world;\n',
      );
      const okRes = checkManifests(okPacksDir);
      assert.equal(okRes.ok, true, okRes.errors.join("\n"));
      const okScripts = checkScripts(okPacksDir);
      assert.equal(okScripts.ok, true, okScripts.errors.join("\n"));

      for (const badVer of ["2.13.0-beta", "2.14.0-beta"]) {
        const badPacksDir = path.join(tmp, `bad-${badVer}`);
        writeFile(
          badPacksDir,
          "anti-exploit/bp/manifest.json",
          JSON.stringify(
            {
              format_version: 2,
              header: {
                name: "pack.name",
                description: "pack.description",
                uuid: crypto.randomUUID(),
                version: [1, 0, 0],
                min_engine_version: [1, 21, 120],
              },
              modules: [
                {
                  type: "script",
                  language: "javascript",
                  uuid: crypto.randomUUID(),
                  entry: "scripts/main.js",
                  version: [1, 0, 0],
                },
              ],
              dependencies: [{ module_name: "@minecraft/server", version: badVer }],
              metadata: { product_type: "addon" },
            },
            null,
            2,
          ),
        );
        writeFile(badPacksDir, "anti-exploit/bp/texts/languages.json", '["en_US"]\n');
        writeFile(
          badPacksDir,
          "anti-exploit/bp/texts/en_US.lang",
          "pack.name=Anti-Exploit v1.0.0\npack.description=Test pack\n",
        );
        writeFile(badPacksDir, "anti-exploit/bp/scripts/main.js", "export const ok = true;\n");
        const badRes = checkManifests(badPacksDir);
        assert.equal(badRes.ok, false, `Expected ${badVer} to fail`);
        assert.ok(badRes.errors.some((e) => /beta/i.test(e)));
      }

      const okUiPacksDir = path.join(tmp, "ok-ui");
      writeFile(
        okUiPacksDir,
        "essentials/bp/manifest.json",
        JSON.stringify(
          {
            format_version: 2,
            header: {
              name: "pack.name",
              description: "pack.description",
              uuid: crypto.randomUUID(),
              version: [1, 0, 0],
              min_engine_version: [1, 21, 120],
            },
            modules: [
              {
                type: "script",
                language: "javascript",
                uuid: crypto.randomUUID(),
                entry: "scripts/main.js",
                version: [1, 0, 0],
              },
            ],
            dependencies: [
              { module_name: "@minecraft/server", version: "2.6.0" },
              { module_name: "@minecraft/server-ui", version: "2.0.0" },
            ],
            metadata: { product_type: "addon" },
          },
          null,
          2,
        ),
      );
      writeFile(okUiPacksDir, "essentials/bp/texts/languages.json", '["en_US"]\n');
      writeFile(
        okUiPacksDir,
        "essentials/bp/texts/en_US.lang",
        "pack.name=Essentials v1.0.0\npack.description=Test pack\n",
      );
      writeFile(
        okUiPacksDir,
        "essentials/bp/scripts/main.js",
        'import { ActionFormData } from "@minecraft/server-ui";\nvoid ActionFormData;\n',
      );
      const okUiManifestRes = checkManifests(okUiPacksDir);
      assert.equal(okUiManifestRes.ok, true, okUiManifestRes.errors.join("\n"));
      const okUiScriptsRes = checkScripts(okUiPacksDir);
      assert.equal(okUiScriptsRes.ok, true, okUiScriptsRes.errors.join("\n"));

      for (const badUiVer of ["2.1.0-beta", "1.3.0"]) {
        const badUiPacksDir = path.join(tmp, `bad-ui-${badUiVer}`);
        writeFile(
          badUiPacksDir,
          "essentials/bp/manifest.json",
          JSON.stringify(
            {
              format_version: 2,
              header: {
                name: "pack.name",
                description: "pack.description",
                uuid: crypto.randomUUID(),
                version: [1, 0, 0],
                min_engine_version: [1, 21, 120],
              },
              modules: [
                {
                  type: "script",
                  language: "javascript",
                  uuid: crypto.randomUUID(),
                  entry: "scripts/main.js",
                  version: [1, 0, 0],
                },
              ],
              dependencies: [
                { module_name: "@minecraft/server", version: "2.6.0" },
                { module_name: "@minecraft/server-ui", version: badUiVer },
              ],
              metadata: { product_type: "addon" },
            },
            null,
            2,
          ),
        );
        writeFile(badUiPacksDir, "essentials/bp/texts/languages.json", '["en_US"]\n');
        writeFile(
          badUiPacksDir,
          "essentials/bp/texts/en_US.lang",
          "pack.name=Essentials v1.0.0\npack.description=Test pack\n",
        );
        writeFile(badUiPacksDir, "essentials/bp/scripts/main.js", "export const ok = true;\n");
        const badUiRes = checkManifests(badUiPacksDir);
        assert.equal(badUiRes.ok, false, `Expected @minecraft/server-ui ${badUiVer} to fail`);
        assert.ok(badUiRes.errors.some((e) => /@minecraft\/server-ui/i.test(e)));
      }
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("rejects PBR RP with min_engine_version below [1, 21, 120]", () => {
    const tmp = makeTempDir();
    try {
      const packsDir = path.join(tmp, "packs");
      buildValidV2Heartbar(packsDir);
      const rpManifestPath = path.join(packsDir, "heartbar/rp/manifest.json");
      const rpManifest = JSON.parse(fs.readFileSync(rpManifestPath, "utf8"));
      rpManifest.header.min_engine_version = [1, 21, 90];
      fs.writeFileSync(rpManifestPath, JSON.stringify(rpManifest, null, 2));

      const res = checkManifests(packsDir);
      assert.equal(res.ok, false);
      assert.ok(res.errors.some((e) => /min_engine_version.*1\.21\.90.*1\.21\.120/i.test(e)));
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("requires mutual RP -> BP dependency on paired packs and rejects missing product_type, self-deps, cross-pack cycles, and stray standalone UUID deps", () => {
    const tmp = makeTempDir();
    try {
      const packsDir = path.join(tmp, "packs");
      const ids = buildValidV2Heartbar(packsDir);

      // 1. Missing mutual RP -> BP dependency fails
      const rpManifestPath = path.join(packsDir, "heartbar/rp/manifest.json");
      const rpManifest = JSON.parse(fs.readFileSync(rpManifestPath, "utf8"));
      delete rpManifest.dependencies;
      fs.writeFileSync(rpManifestPath, JSON.stringify(rpManifest, null, 2));
      let res = checkManifests(packsDir);
      assert.equal(res.ok, false);
      assert.ok(res.errors.some((e) => /sibling RP must declare mutual dependency/i.test(e)));

      // 2. Missing metadata.product_type === "addon" fails
      rpManifest.dependencies = [{ uuid: ids.bpHeaderUuid, version: [0, 1, 0] }];
      delete rpManifest.metadata;
      fs.writeFileSync(rpManifestPath, JSON.stringify(rpManifest, null, 2));
      res = checkManifests(packsDir);
      assert.equal(res.ok, false);
      assert.ok(res.errors.some((e) => /product_type.*addon/i.test(e)));

      // Restore valid RP
      rpManifest.metadata = { authors: ["ishikawamodz"], product_type: "addon" };
      fs.writeFileSync(rpManifestPath, JSON.stringify(rpManifest, null, 2));

      // 3. Self UUID dependency fails
      const standaloneUuid = crypto.randomUUID();
      writeFile(
        packsDir,
        "torch-offhand/bp/manifest.json",
        JSON.stringify({
          format_version: 2,
          header: {
            name: "pack.name",
            description: "pack.description",
            uuid: standaloneUuid,
            version: [1, 0, 0],
            min_engine_version: [1, 21, 120],
          },
          modules: [
            { type: "script", language: "javascript", uuid: crypto.randomUUID(), entry: "scripts/main.js", version: [1, 0, 0] },
          ],
          dependencies: [
            { module_name: "@minecraft/server", version: "2.0.0" },
            { uuid: standaloneUuid, version: [1, 0, 0] },
          ],
          metadata: { product_type: "addon" },
        }),
      );
      writeFile(packsDir, "torch-offhand/bp/texts/languages.json", '["en_US"]\n');
      writeFile(packsDir, "torch-offhand/bp/texts/en_US.lang", "pack.name=Torch v1.0.0\npack.description=Test\n");
      writeFile(packsDir, "torch-offhand/bp/scripts/main.js", "export const ok = true;\n");
      res = checkManifests(packsDir);
      assert.equal(res.ok, false);
      assert.ok(res.errors.some((e) => /self UUID dependency/i.test(e)));
      assert.ok(res.errors.some((e) => /standalone pack must not declare UUID dependencies/i.test(e)));
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("catches duplicate UUIDs across packs", () => {
    const tmp = makeTempDir();
    try {
      const packsDir = path.join(tmp, "packs");
      const ids = buildValidV2Heartbar(packsDir);
      const rpManifestPath = path.join(packsDir, "heartbar/rp/manifest.json");
      const rpManifest = JSON.parse(fs.readFileSync(rpManifestPath, "utf8"));
      rpManifest.modules[0].uuid = ids.bpDataUuid;
      fs.writeFileSync(rpManifestPath, JSON.stringify(rpManifest, null, 2));

      const res = checkManifests(packsDir);
      assert.equal(res.ok, false);
      assert.ok(res.errors.some((e) => /duplicate UUID/i.test(e)));
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("catches BP <-> RP dependency version mismatch", () => {
    const tmp = makeTempDir();
    try {
      const packsDir = path.join(tmp, "packs");
      buildValidV2Heartbar(packsDir);
      const bpManifestPath = path.join(packsDir, "heartbar/bp/manifest.json");
      const bpManifest = JSON.parse(fs.readFileSync(bpManifestPath, "utf8"));
      bpManifest.dependencies[1].version = [0, 2, 0];
      fs.writeFileSync(bpManifestPath, JSON.stringify(bpManifest, null, 2));

      const res = checkManifests(packsDir);
      assert.equal(res.ok, false);
      assert.ok(res.errors.some((e) => /version mismatch/i.test(e)));
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("catches missing localization keys in en_US.lang", () => {
    const tmp = makeTempDir();
    try {
      const packsDir = path.join(tmp, "packs");
      buildValidV2Heartbar(packsDir);
      writeFile(packsDir, "heartbar/rp/texts/en_US.lang", "pack.name=HeartBar RP v0.1.0\n");

      const res = checkManifests(packsDir);
      assert.equal(res.ok, false);
      assert.ok(res.errors.some((e) => /pack\.description/i.test(e)));
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("rejects mismatched paired BP/RP header.version even when BP dependency matches RP version", () => {
    const tmp = makeTempDir();
    try {
      const packsDir = path.join(tmp, "packs");
      buildValidV2Heartbar(packsDir);
      const bpManifestPath = path.join(packsDir, "heartbar/bp/manifest.json");
      const bpManifest = JSON.parse(fs.readFileSync(bpManifestPath, "utf8"));
      bpManifest.header.version = [0, 2, 0];
      bpManifest.modules[0].version = [0, 2, 0];
      bpManifest.modules[1].version = [0, 2, 0];
      fs.writeFileSync(bpManifestPath, JSON.stringify(bpManifest, null, 2));
      writeFile(packsDir, "heartbar/bp/texts/en_US.lang", "pack.name=HeartBar BP v0.2.0\npack.description=Test BP\n");

      const res = checkManifests(packsDir);
      assert.equal(res.ok, false);
      assert.ok(res.errors.some((e) => /paired BP\/RP header\.version must match in lockstep/i.test(e)));
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("rejects pack.name missing or mismatched vX.Y.Z suffix in en_US.lang", () => {
    const tmp = makeTempDir();
    try {
      const packsDir = path.join(tmp, "packs");
      buildValidV2Heartbar(packsDir);
      writeFile(packsDir, "heartbar/bp/texts/en_US.lang", "pack.name=HeartBar BP\npack.description=Test BP\n");
      writeFile(packsDir, "heartbar/rp/texts/en_US.lang", "pack.name=HeartBar RP v0.9.9\npack.description=Test RP\n");

      const res = checkManifests(packsDir);
      assert.equal(res.ok, false);
      assert.ok(res.errors.some((e) => /pack\.name "HeartBar BP" must end with " v0\.1\.0"/i.test(e)));
      assert.ok(res.errors.some((e) => /pack\.name "HeartBar RP v0\.9\.9" must end with " v0\.1\.0"/i.test(e)));
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("rejects literal non-pack.name header.name", () => {
    const tmp = makeTempDir();
    try {
      const packsDir = path.join(tmp, "packs");
      buildValidV2Heartbar(packsDir);
      const rpManifestPath = path.join(packsDir, "heartbar/rp/manifest.json");
      const rpManifest = JSON.parse(fs.readFileSync(rpManifestPath, "utf8"));
      rpManifest.header.name = "HeartBar RP v0.1.0";
      fs.writeFileSync(rpManifestPath, JSON.stringify(rpManifest, null, 2));

      const res = checkManifests(packsDir);
      assert.equal(res.ok, false);
      assert.ok(res.errors.some((e) => /header\.name must be "pack\.name"/i.test(e)));
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("passes valid lockstep BP/RP pair with matching vX.Y.Z pack.name suffixes", () => {
    const tmp = makeTempDir();
    try {
      const packsDir = path.join(tmp, "packs");
      buildValidV2Heartbar(packsDir);
      const bpManifestPath = path.join(packsDir, "heartbar/bp/manifest.json");
      const bpManifest = JSON.parse(fs.readFileSync(bpManifestPath, "utf8"));
      bpManifest.header.version = [2, 3, 4];
      bpManifest.modules[0].version = [2, 3, 4];
      bpManifest.modules[1].version = [2, 3, 4];
      bpManifest.dependencies[1].version = [2, 3, 4];
      fs.writeFileSync(bpManifestPath, JSON.stringify(bpManifest, null, 2));
      writeFile(packsDir, "heartbar/bp/texts/en_US.lang", "pack.name=HeartBar BP v2.3.4\npack.description=Test BP\n");

      const rpManifestPath = path.join(packsDir, "heartbar/rp/manifest.json");
      const rpManifest = JSON.parse(fs.readFileSync(rpManifestPath, "utf8"));
      rpManifest.header.version = [2, 3, 4];
      rpManifest.modules[0].version = [2, 3, 4];
      rpManifest.dependencies[0].version = [2, 3, 4];
      fs.writeFileSync(rpManifestPath, JSON.stringify(rpManifest, null, 2));
      writeFile(packsDir, "heartbar/rp/texts/en_US.lang", "pack.name=HeartBar RP v2.3.4\npack.description=Test RP\n");

      const res = checkManifests(packsDir);
      assert.equal(res.ok, true, res.errors.join("\n"));
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});

describe("Script ESM & import verifier", () => {
  it("passes valid ESM scripts even in external /tmp fixture without package.json", () => {
    const tmp = makeTempDir();
    try {
      const packsDir = path.join(tmp, "packs");
      buildValidV2Heartbar(packsDir);
      const res = checkScripts(packsDir);
      assert.equal(res.ok, true, res.errors.join("\n"));
      assert.equal(res.filesChecked, 2);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("catches broken relative JS imports", () => {
    const tmp = makeTempDir();
    try {
      const packsDir = path.join(tmp, "packs");
      buildValidV2Heartbar(packsDir);
      writeFile(
        packsDir,
        "heartbar/bp/scripts/main.js",
        'import { missing } from "./does_not_exist.js";\nvoid missing;\n',
      );
      const res = checkScripts(packsDir);
      assert.equal(res.ok, false);
      assert.ok(res.errors.some((e) => /broken relative import/i.test(e)));
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("catches disallowed bare imports and protocol imports", () => {
    const tmp = makeTempDir();
    try {
      const packsDir = path.join(tmp, "packs");
      buildValidV2Heartbar(packsDir);
      writeFile(
        packsDir,
        "heartbar/bp/scripts/main.js",
        'import _ from "lodash";\nimport fs from "node:fs";\nvoid _;\nvoid fs;\n',
      );
      const res = checkScripts(packsDir);
      assert.equal(res.ok, false);
      assert.ok(res.errors.some((e) => /disallowed bare import "lodash"/i.test(e)));
      assert.ok(res.errors.some((e) => /protocol import "node:fs"/i.test(e)));
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("catches CommonJS require() usage", () => {
    const tmp = makeTempDir();
    try {
      const packsDir = path.join(tmp, "packs");
      buildValidV2Heartbar(packsDir);
      writeFile(
        packsDir,
        "heartbar/bp/scripts/main.js",
        'const x = require("./helper.js");\nvoid x;\n',
      );
      const res = checkScripts(packsDir);
      assert.equal(res.ok, false);
      assert.ok(res.errors.some((e) => /require\(\)/i.test(e)));
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("catches removed/deprecated 1.x APIs (.isValid(), .runCommandAsync(), .worldInitialize) in code", () => {
    const tmp = makeTempDir();
    try {
      const packsDir = path.join(tmp, "packs");
      buildValidV2Heartbar(packsDir);
      writeFile(
        packsDir,
        "heartbar/bp/scripts/main.js",
        [
          'import { world } from "@minecraft/server";',
          "world.afterEvents.worldInitialize.subscribe(() => {});",
          "export function bad(entity, dim) {",
          "  if (entity.isValid()) {",
          '    dim.runCommandAsync("say hi");',
          "  }",
          "}",
          "",
        ].join("\n"),
      );

      const res = checkScripts(packsDir);
      assert.equal(res.ok, false);
      assert.ok(res.errors.some((e) => /\.isValid\(\)/i.test(e)));
      assert.ok(res.errors.some((e) => /\.runCommandAsync\(\)/i.test(e)));
      assert.ok(res.errors.some((e) => /\.worldInitialize/i.test(e)));
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("ignores .isValid(), .runCommandAsync(), and .worldInitialize inside comments and string literals", () => {
    const tmp = makeTempDir();
    try {
      const packsDir = path.join(tmp, "packs");
      buildValidV2Heartbar(packsDir);
      writeFile(
        packsDir,
        "heartbar/bp/scripts/main.js",
        [
          "// Never call entity.isValid() or dim.runCommandAsync() or world.afterEvents.worldInitialize",
          "/* block comment: e.isValid() d.runCommandAsync('x') world.afterEvents.worldInitialize */",
          'import { world } from "@minecraft/server";',
          'const doc = "entity.isValid() dim.runCommandAsync() world.afterEvents.worldInitialize";',
          "const tpl = `avoid .isValid() and .runCommandAsync() and .worldInitialize`;",
          "world.afterEvents.worldLoad.subscribe(() => { void doc; void tpl; });",
          "export function checkEntity(entity, dim) {",
          "  if (entity.isValid) {",
          '    dim.runCommand("say ok");',
          "  }",
          "}",
          "",
        ].join("\n"),
      );

      const res = checkScripts(packsDir);
      assert.equal(res.ok, true, res.errors.join("\n"));
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});

describe("Cross-reference, PNG, Molang & vanilla-override verifier", () => {
  it("resolves extensionless RP textures (.png and .tga), custom material inheritance, and valid Molang", () => {
    const tmp = makeTempDir();
    try {
      const packsDir = path.join(tmp, "packs");
      buildValidV2Heartbar(packsDir);

      writeFile(packsDir, "heartbar/rp/textures/heartbar/bar.png", createValidPng(8, 8));
      writeFile(packsDir, "heartbar/rp/textures/heartbar/alt.tga", Buffer.alloc(32));
      writeFile(
        packsDir,
        "heartbar/rp/textures/textures_list.json",
        JSON.stringify(["textures/heartbar/bar", "textures/heartbar/alt"]),
      );
      writeFile(
        packsDir,
        "heartbar/rp/materials/entity.material",
        JSON.stringify({
          materials: {
            version: "1.0.0",
            "heartbar_billboard:entity_alphatest": {
              "+states": ["DisableCulling"],
            },
          },
        }),
      );
      writeFile(
        packsDir,
        "heartbar/rp/models/entity/billboard.geo.json",
        JSON.stringify({
          format_version: "1.12.0",
          "minecraft:geometry": [
            {
              description: { identifier: "geometry.heartbar.billboard" },
              bones: [],
            },
          ],
        }),
      );
      writeFile(
        packsDir,
        "heartbar/rp/render_controllers/billboard.render_controllers.json",
        JSON.stringify({
          format_version: "1.8.0",
          render_controllers: {
            "controller.render.heartbar_billboard": {
              geometry: "Geometry.default",
              materials: [{ "*": "Material.default" }],
              textures: ["Texture.default"],
              part_visibility: [{ "*": "query.distance_from_camera <= 64.0" }],
            },
          },
        }),
      );
      writeFile(
        packsDir,
        "heartbar/rp/entity/billboard.entity.json",
        JSON.stringify({
          format_version: "1.10.0",
          "minecraft:client_entity": {
            description: {
              identifier: "ishihb:billboard",
              materials: { default: "heartbar_billboard" },
              textures: { default: "textures/heartbar/bar", alt: "textures/heartbar/alt" },
              geometry: { default: "geometry.heartbar.billboard" },
              render_controllers: [
                { "controller.render.heartbar_billboard": "query.distance_from_camera <= 64.0" },
              ],
            },
          },
        }),
      );

      const res = checkXref(packsDir);
      assert.equal(res.ok, true, res.errors.join("\n"));
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("catches missing RP texture reference", () => {
    const tmp = makeTempDir();
    try {
      const packsDir = path.join(tmp, "packs");
      buildValidV2Heartbar(packsDir);
      writeFile(
        packsDir,
        "heartbar/rp/entity/billboard.entity.json",
        JSON.stringify({
          format_version: "1.10.0",
          "minecraft:client_entity": {
            description: {
              identifier: "ishihb:billboard",
              textures: { default: "textures/heartbar/missing_tex" },
            },
          },
        }),
      );
      const res = checkXref(packsDir);
      assert.equal(res.ok, false);
      assert.ok(res.errors.some((e) => /missing asset "textures\/heartbar\/missing_tex"/i.test(e)));
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("catches broken Molang parentheses", () => {
    const tmp = makeTempDir();
    try {
      const packsDir = path.join(tmp, "packs");
      buildValidV2Heartbar(packsDir);
      writeFile(
        packsDir,
        "heartbar/rp/render_controllers/bad.render_controllers.json",
        JSON.stringify({
          format_version: "1.8.0",
          render_controllers: {
            "controller.render.bad": {
              part_visibility: [{ "*": "(query.distance_from_camera <= 64.0" }],
            },
          },
        }),
      );
      const res = checkXref(packsDir);
      assert.equal(res.ok, false);
      assert.ok(res.errors.some((e) => /invalid Molang/i.test(e)));
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("catches vanilla player.json override inside packs/heartbar/", () => {
    const tmp = makeTempDir();
    try {
      const packsDir = path.join(tmp, "packs");
      buildValidV2Heartbar(packsDir);
      writeFile(
        packsDir,
        "heartbar/bp/entities/player.json",
        JSON.stringify({
          format_version: "1.21.0",
          "minecraft:entity": { description: { identifier: "minecraft:player" } },
        }),
      );
      const res = checkXref(packsDir);
      assert.equal(res.ok, false);
      assert.ok(res.errors.some((e) => /vanilla player override/i.test(e)));
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("catches invalid PNG headers and truncated PNG stubs", () => {
    const tmp = makeTempDir();
    try {
      const packsDir = path.join(tmp, "packs");
      buildValidV2Heartbar(packsDir);
      writeFile(packsDir, "heartbar/rp/pack_icon.png", Buffer.alloc(64, 0x41));
      writeFile(packsDir, "heartbar/bp/pack_icon.png", Buffer.from("short"));

      const res = checkXref(packsDir);
      assert.equal(res.ok, false);
      assert.ok(res.errors.some((e) => /invalid PNG magic signature/i.test(e)));
      assert.ok(res.errors.some((e) => /file too short/i.test(e)));
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("accepts PUA font pages (glyph_E0..glyph_F8) and rejects vanilla font overrides in packs/heartbar/rp/", () => {
    const tmp = makeTempDir();
    try {
      const packsDir = path.join(tmp, "packs");
      buildValidV2Heartbar(packsDir);
      writeFile(packsDir, "heartbar/rp/font/glyph_E8.png", createValidPng(256, 256));
      writeFile(packsDir, "heartbar/rp/font/glyph_E0.png", createValidPng(256, 256));
      writeFile(packsDir, "heartbar/rp/font/glyph_F8.png", createValidPng(256, 256));

      const okRes = checkXref(packsDir);
      assert.equal(okRes.ok, true, okRes.errors.join("\n"));

      writeFile(packsDir, "heartbar/rp/font/glyph_00.png", createValidPng(256, 256));
      writeFile(packsDir, "heartbar/rp/font/default8.png", createValidPng(128, 128));

      const badRes = checkXref(packsDir);
      assert.equal(badRes.ok, false);
      assert.ok(badRes.errors.some((e) => /vanilla font override "font\/glyph_00\.png"/i.test(e)));
      assert.ok(badRes.errors.some((e) => /vanilla font override "font\/default8\.png"/i.test(e)));
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("catches missing RP animation reference in packs/heartbar/", () => {
    const tmp = makeTempDir();
    try {
      const packsDir = path.join(tmp, "packs");
      buildValidV2Heartbar(packsDir);
      writeFile(
        packsDir,
        "heartbar/rp/entity/billboard.entity.json",
        JSON.stringify({
          format_version: "1.10.0",
          "minecraft:client_entity": {
            description: {
              identifier: "ishihb:billboard",
              animations: { face: "animation.ishihb.does_not_exist" },
            },
          },
        }),
      );
      const res = checkXref(packsDir);
      assert.equal(res.ok, false);
      assert.ok(res.errors.some((e) => /undefined animation "animation\.ishihb\.does_not_exist"/i.test(e)));
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("catches broken texture_set.json color reference", () => {
    const tmp = makeTempDir();
    try {
      const packsDir = path.join(tmp, "packs");
      buildValidV2Heartbar(packsDir);
      writeFile(
        packsDir,
        "heartbar/rp/textures/ishihb/glyph_0.texture_set.json",
        JSON.stringify({
          format_version: "1.16.100",
          "minecraft:texture_set": {
            color: "glyph_missing",
            metalness_emissive_roughness: [0, 120, 255],
          },
        }),
      );
      const res = checkXref(packsDir);
      assert.equal(res.ok, false);
      assert.ok(res.errors.some((e) => /texture_set color "glyph_missing" references missing texture/i.test(e)));
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("catches entity texture missing from textures/textures_list.json", () => {
    const tmp = makeTempDir();
    try {
      const packsDir = path.join(tmp, "packs");
      buildValidV2Heartbar(packsDir);
      writeFile(packsDir, "heartbar/rp/textures/ishihb/a.png", createValidPng(8, 8));
      writeFile(packsDir, "heartbar/rp/textures/ishihb/b.png", createValidPng(8, 8));
      writeFile(
        packsDir,
        "heartbar/rp/textures/textures_list.json",
        JSON.stringify(["textures/ishihb/a"]),
      );
      writeFile(
        packsDir,
        "heartbar/rp/entity/billboard.entity.json",
        JSON.stringify({
          format_version: "1.10.0",
          "minecraft:client_entity": {
            description: {
              identifier: "ishihb:billboard",
              textures: { a: "textures/ishihb/a", b: "textures/ishihb/b" },
            },
          },
        }),
      );
      const res = checkXref(packsDir);
      assert.equal(res.ok, false);
      assert.ok(res.errors.some((e) => /entity texture "b".*not listed in textures\/textures_list\.json/i.test(e)));
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("catches undefined Texture.<key> token inside a render controller referenced by an entity", () => {
    const tmp = makeTempDir();
    try {
      const packsDir = path.join(tmp, "packs");
      buildValidV2Heartbar(packsDir);
      writeFile(packsDir, "heartbar/rp/textures/ishihb/ok.png", createValidPng(8, 8));
      writeFile(
        packsDir,
        "heartbar/rp/models/entity/b.geo.json",
        JSON.stringify({
          format_version: "1.12.0",
          "minecraft:geometry": [{ description: { identifier: "geometry.ishihb.b" }, bones: [] }],
        }),
      );
      writeFile(
        packsDir,
        "heartbar/rp/render_controllers/b.render_controllers.json",
        JSON.stringify({
          format_version: "1.10.0",
          render_controllers: {
            "controller.render.ishihb.b": {
              geometry: "Geometry.default",
              materials: [{ "*": "Material.default" }],
              textures: ["Texture.missing"],
            },
          },
        }),
      );
      writeFile(
        packsDir,
        "heartbar/rp/entity/b.entity.json",
        JSON.stringify({
          format_version: "1.10.0",
          "minecraft:client_entity": {
            description: {
              identifier: "ishihb:b",
              materials: { default: "entity_alphatest" },
              textures: { ok: "textures/ishihb/ok" },
              geometry: { default: "geometry.ishihb.b" },
              render_controllers: ["controller.render.ishihb.b"],
            },
          },
        }),
      );
      const res = checkXref(packsDir);
      assert.equal(res.ok, false);
      assert.ok(res.errors.some((e) => /undefined entity texture "Texture\.missing"/i.test(e)));
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("rejects illegal % modulo operator in Molang while allowing '%' inside single-quoted literals", () => {
    const tmp = makeTempDir();
    try {
      const packsDir = path.join(tmp, "packs");
      buildValidV2Heartbar(packsDir);
      writeFile(
        packsDir,
        "heartbar/rp/entity/quoted.entity.json",
        JSON.stringify({
          format_version: "1.10.0",
          "minecraft:client_entity": {
            description: {
              identifier: "ishihb:quoted",
              scripts: {
                pre_animation: ["v.tag = q.property('ishihb:hp') == 100 ? '100%' : '0%';"],
              },
            },
          },
        }),
      );
      const okRes = checkXref(packsDir);
      assert.equal(okRes.ok, true, okRes.errors.join("\n"));

      writeFile(
        packsDir,
        "heartbar/rp/entity/badmod.entity.json",
        JSON.stringify({
          format_version: "1.10.0",
          "minecraft:client_entity": {
            description: {
              identifier: "ishihb:badmod",
              scripts: {
                pre_animation: ["v.ones = v.hp % 10;"],
              },
            },
          },
        }),
      );
      const badRes = checkXref(packsDir);
      assert.equal(badRes.ok, false);
      assert.ok(badRes.errors.some((e) => /illegal modulo operator "%"/i.test(e)));
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("accepts virtual particle atlases (atlas.terrain, atlas.items) without disk or textures_list entries", () => {
    const tmp = makeTempDir();
    try {
      const packsDir = path.join(tmp, "packs");
      buildValidV2Heartbar(packsDir);
      writeFile(packsDir, "heartbar/rp/textures/textures_list.json", JSON.stringify([]));
      writeFile(
        packsDir,
        "heartbar/rp/particles/ishihb/terrain_chip.particle.json",
        JSON.stringify({
          format_version: "1.10.0",
          particle_effect: {
            description: {
              identifier: "ishihb:terrain_chip",
              basic_render_parameters: {
                material: "particles_alpha",
                texture: "atlas.terrain",
              },
            },
            components: {},
          },
        }),
      );
      writeFile(
        packsDir,
        "heartbar/rp/particles/ishihb/item_chip.particle.json",
        JSON.stringify({
          format_version: "1.10.0",
          particle_effect: {
            description: {
              identifier: "ishihb:item_chip",
              basic_render_parameters: {
                material: "particles_alpha",
                texture: "atlas.items",
              },
            },
            components: {},
          },
        }),
      );

      const res = checkXref(packsDir);
      assert.equal(res.ok, true, res.errors.join("\n"));
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("validates ui/_ui_defs.json in java-saturation (passing valid UI, catching missing/invalid UI paths)", () => {
    const tmp = makeTempDir();
    try {
      const packsDir = path.join(tmp, "packs");
      writeFile(
        packsDir,
        "java-saturation/rp/manifest.json",
        JSON.stringify(
          {
            format_version: 2,
            header: {
              name: "Java Saturation RP",
              description: "JSON-UI test",
              uuid: crypto.randomUUID(),
              version: [1, 0, 0],
              min_engine_version: [1, 21, 120],
            },
            modules: [{ type: "resources", uuid: crypto.randomUUID(), version: [1, 0, 0] }],
            capabilities: ["pbr"],
          },
          null,
          2,
        ),
      );
      writeFile(
        packsDir,
        "java-saturation/rp/ui/_ui_defs.json",
        JSON.stringify({ ui_defs: ["ui/hud_saturation.json"] }),
      );
      writeFile(
        packsDir,
        "java-saturation/rp/ui/hud_saturation.json",
        JSON.stringify({ namespace: "java_saturation" }),
      );

      const okRes = checkXref(packsDir);
      assert.equal(okRes.ok, true, okRes.errors.join("\n"));

      writeFile(
        packsDir,
        "java-saturation/rp/ui/_ui_defs.json",
        JSON.stringify({ ui_defs: ["ui/missing_panel.json", "../escape.json"] }),
      );

      const badRes = checkXref(packsDir);
      assert.equal(badRes.ok, false);
      assert.ok(badRes.errors.some((e) => /referenced UI file "ui\/missing_panel\.json" does not exist/i.test(e)));
      assert.ok(badRes.errors.some((e) => /invalid relative UI path "\.\.\/escape\.json"/i.test(e)));
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("enforces allowVanillaParticles policy (allows minecraft:* in gallium, rejects in heartbar)", () => {
    const tmp = makeTempDir();
    try {
      const packsDir = path.join(tmp, "packs");
      buildValidV2Heartbar(packsDir);

      // Valid minecraft:* particle override in gallium
      writeFile(
        packsDir,
        "gallium/rp/manifest.json",
        JSON.stringify(
          {
            format_version: 2,
            header: {
              name: "Gallium RP",
              description: "Vanilla particle override test",
              uuid: crypto.randomUUID(),
              version: [1, 0, 0],
              min_engine_version: [1, 21, 120],
            },
            modules: [{ type: "resources", uuid: crypto.randomUUID(), version: [1, 0, 0] }],
            capabilities: ["pbr"],
            metadata: { product_type: "addon" },
          },
          null,
          2,
        ),
      );
      writeFile(
        packsDir,
        "gallium/rp/particles/explosion.particle.json",
        JSON.stringify({
          format_version: "1.10.0",
          particle_effect: {
            description: {
              identifier: "minecraft:huge_explosion_emitter",
              basic_render_parameters: {
                material: "particles_alpha",
                texture: "atlas.terrain",
              },
            },
            components: {},
          },
        }),
      );

      const okRes = checkXref(packsDir);
      assert.equal(okRes.ok, true, okRes.errors.join("\n"));

      // Forbidden minecraft:* particle override in heartbar
      writeFile(
        packsDir,
        "heartbar/rp/particles/ishihb/bad_vanilla.particle.json",
        JSON.stringify({
          format_version: "1.10.0",
          particle_effect: {
            description: {
              identifier: "minecraft:basic_smoke_particle",
              basic_render_parameters: {
                material: "particles_alpha",
                texture: "atlas.terrain",
              },
            },
            components: {},
          },
        }),
      );

      const badRes = checkXref(packsDir);
      assert.equal(badRes.ok, false);
      assert.ok(
        badRes.errors.some((e) => /overriding vanilla particle identifier "minecraft:basic_smoke_particle" is forbidden in packs\/heartbar\//i.test(e)),
      );
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("allows built-in vanilla textures/* in gallium while rejecting missing local particle textures in heartbar", () => {
    const tmp = makeTempDir();
    try {
      const packsDir = path.join(tmp, "packs");
      buildValidV2Heartbar(packsDir);

      writeFile(
        packsDir,
        "gallium/rp/manifest.json",
        JSON.stringify(
          {
            format_version: 2,
            header: {
              name: "Gallium RP",
              description: "Vanilla particle texture test",
              uuid: crypto.randomUUID(),
              version: [1, 0, 0],
              min_engine_version: [1, 21, 120],
            },
            modules: [{ type: "resources", uuid: crypto.randomUUID(), version: [1, 0, 0] }],
            capabilities: ["pbr"],
            metadata: { product_type: "addon" },
          },
          null,
          2,
        ),
      );
      writeFile(packsDir, "gallium/rp/textures/textures_list.json", JSON.stringify([]));
      writeFile(
        packsDir,
        "gallium/rp/particles/poplar_leaf.json",
        JSON.stringify({
          format_version: "1.10.0",
          particle_effect: {
            description: {
              identifier: "minecraft:red_poplar_leaves_particle",
              basic_render_parameters: {
                material: "particles_alpha",
                texture: "textures/particle/poplar_leaf",
              },
            },
            components: {},
          },
        }),
      );
      writeFile(
        packsDir,
        "gallium/rp/particles/web_particle.json",
        JSON.stringify({
          format_version: "1.26.10",
          particle_effect: {
            description: {
              identifier: "minecraft:weaving_cobweb_particle",
              basic_render_parameters: {
                material: "particles_alpha",
                texture: "textures/blocks/web",
              },
            },
            components: {},
          },
        }),
      );
      writeFile(
        packsDir,
        "gallium/rp/particles/flame_atlas.json",
        JSON.stringify({
          format_version: "1.26.10",
          particle_effect: {
            description: {
              identifier: "minecraft:mobflame_single",
              basic_render_parameters: {
                material: "particles_alpha",
                texture: "textures/flame_atlas",
              },
            },
            components: {},
          },
        }),
      );

      const okRes = checkXref(packsDir);
      assert.equal(okRes.ok, true, okRes.errors.join("\n"));

      // heartbar must still reject missing local particle textures (even under textures/particle/)
      writeFile(
        packsDir,
        "heartbar/rp/particles/ishihb/missing_tex.particle.json",
        JSON.stringify({
          format_version: "1.10.0",
          particle_effect: {
            description: {
              identifier: "ishihb:missing_tex",
              basic_render_parameters: {
                material: "particles_alpha",
                texture: "textures/particle/poplar_leaf",
              },
            },
            components: {},
          },
        }),
      );

      const badRes = checkXref(packsDir);
      assert.equal(badRes.ok, false);
      assert.ok(
        badRes.errors.some((e) => /missing referenced particle texture "textures\/particle\/poplar_leaf"/i.test(e)),
      );
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("rejects dead shaders/glsl/* files and legacy materials/particles.material across all packs", () => {
    const tmp = makeTempDir();
    try {
      const packsDir = path.join(tmp, "packs");
      writeFile(
        packsDir,
        "gallium/rp/manifest.json",
        JSON.stringify(
          {
            format_version: 2,
            header: {
              name: "Gallium RP",
              description: "Dead shader/material test",
              uuid: crypto.randomUUID(),
              version: [1, 0, 0],
              min_engine_version: [1, 21, 120],
            },
            modules: [{ type: "resources", uuid: crypto.randomUUID(), version: [1, 0, 0] }],
            capabilities: ["pbr"],
            metadata: { product_type: "addon" },
          },
          null,
          2,
        ),
      );
      writeFile(packsDir, "gallium/rp/shaders/glsl/renderchunk.fragment", "// legacy glsl\n");
      writeFile(
        packsDir,
        "gallium/rp/materials/particles.material",
        JSON.stringify({ materials: { version: "1.0.0" } }),
      );

      const res = checkXref(packsDir);
      assert.equal(res.ok, false);
      assert.ok(res.errors.some((e) => /dead pre-RenderDragon shader "shaders\/glsl\/renderchunk\.fragment"/i.test(e)));
      assert.ok(res.errors.some((e) => /legacy material override "materials\/particles\.material"/i.test(e)));
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});

describe("Pure-Node ZIP & packager verification", () => {
  it("performs byte-for-byte round-trip ZIP decompression for DEFLATE and STORE entries", () => {
    const compressible = Buffer.from("hello bedrock ".repeat(200), "utf8");
    const tiny = Buffer.from([1, 2, 3, 4]);
    const binary = createValidPng(8, 8);

    const zipBuf = createZipBuffer([
      { name: "manifest.json", data: compressible },
      { name: "tiny.bin", data: tiny },
      { name: "pack_icon.png", data: binary },
    ]);

    const listed = listZipEntries(zipBuf);
    assert.equal(listed.length, 3);
    const manifestMeta = listed.find((e) => e.name === "manifest.json");
    const tinyMeta = listed.find((e) => e.name === "tiny.bin");
    assert.equal(manifestMeta?.method, 8, "compressible payload should use DEFLATE (8)");
    assert.equal(tinyMeta?.method, 0, "tiny payload should fall back to STORE (0)");

    const extracted = readZipEntries(zipBuf);
    assert.deepEqual(extracted.get("manifest.json"), compressible);
    assert.deepEqual(extracted.get("tiny.bin"), tiny);
    assert.deepEqual(extracted.get("pack_icon.png"), binary);
  });

  it("catches bad ZIP root geometry on .mcpack and .mcaddon", () => {
    const tmp = makeTempDir();
    try {
      const badMcpack = path.join(tmp, "bad.mcpack");
      writeZipFile(badMcpack, [{ name: "nested/manifest.json", data: "{}" }]);
      const res1 = verifyArchive(badMcpack, "mcpack", ["manifest.json"]);
      assert.equal(res1.ok, false);
      assert.ok(res1.errors.some((e) => /manifest\.json.*strictly at ZIP root/i.test(e)));

      const badMcaddon = path.join(tmp, "bad.mcaddon");
      writeZipFile(badMcaddon, [{ name: "manifest.json", data: "{}" }]);
      const res2 = verifyArchive(badMcaddon, "mcaddon", ["hb_bp/manifest.json", "hb_rp/manifest.json"]);
      assert.equal(res2.ok, false);
      assert.ok(res2.errors.some((e) => /must not have a root-level "manifest\.json"/i.test(e)));
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("packages 1 versioned archive per pack (versioned inner folders for paired .mcaddon, root manifest for standalone .mcpack)", () => {
    const tmp = makeTempDir();
    try {
      const packsDir = path.join(tmp, "packs");
      const distDir = path.join(tmp, "dist");
      buildValidV2Heartbar(packsDir);
      // Give BP 0.6.2 and RP 0.6.1 so we prove .mcaddon uses BP version while each inner folder uses its own version
      const bpManifestPath = path.join(packsDir, "heartbar/bp/manifest.json");
      const bpManifest = JSON.parse(fs.readFileSync(bpManifestPath, "utf8"));
      bpManifest.header.version = [0, 6, 2];
      bpManifest.modules[0].version = [0, 6, 2];
      bpManifest.modules[1].version = [0, 6, 2];
      bpManifest.dependencies[1].version = [0, 6, 1];
      fs.writeFileSync(bpManifestPath, JSON.stringify(bpManifest, null, 2));

      const rpManifestPath = path.join(packsDir, "heartbar/rp/manifest.json");
      const rpManifest = JSON.parse(fs.readFileSync(rpManifestPath, "utf8"));
      rpManifest.header.version = [0, 6, 1];
      rpManifest.modules[0].version = [0, 6, 1];
      fs.writeFileSync(rpManifestPath, JSON.stringify(rpManifest, null, 2));

      // Drop OS junk file inside pack to ensure packager excludes it
      writeFile(packsDir, "heartbar/bp/.DS_Store", "junk");

      // Add a standalone BP-only pack
      writeFile(
        packsDir,
        "no-grief-creeper/bp/manifest.json",
        JSON.stringify(
          {
            format_version: 2,
            header: {
              name: "No Grief Creeper",
              description: "Standalone BP",
              uuid: crypto.randomUUID(),
              version: [1, 1, 0],
              min_engine_version: [1, 21, 120],
            },
            modules: [
              {
                type: "script",
                language: "javascript",
                uuid: crypto.randomUUID(),
                entry: "scripts/main.js",
                version: [1, 1, 0],
              },
            ],
            dependencies: [{ module_name: "@minecraft/server", version: "2.0.0" }],
          },
          null,
          2,
        ),
      );
      writeFile(packsDir, "no-grief-creeper/bp/scripts/main.js", "export const ok = true;\n");

      const res = packagePacks(packsDir, distDir);
      assert.equal(res.ok, true, res.errors.join("\n"));
      assert.deepEqual(
        res.artifacts.map((a) => path.basename(a.file)).sort(),
        ["heartbar-v0.6.2.mcaddon", "no-grief-creeper-v1.1.0.mcpack"],
      );
      assert.equal(fs.existsSync(path.join(distDir, "heartbar.mcaddon")), false);
      assert.equal(fs.existsSync(path.join(distDir, "heartbar-bp.mcpack")), false);
      assert.equal(fs.existsSync(path.join(distDir, "heartbar-rp.mcpack")), false);
      assert.equal(fs.existsSync(path.join(distDir, "no-grief-creeper.mcpack")), false);

      const addonEntries = readZipEntries(path.join(distDir, "heartbar-v0.6.2.mcaddon"));
      assert.ok(addonEntries.has("heartbar_bp-v0.6.2/manifest.json"));
      assert.ok(addonEntries.has("heartbar_rp-v0.6.1/manifest.json"));
      assert.ok(!addonEntries.has("manifest.json"));
      assert.ok(!addonEntries.has("heartbar_bp/manifest.json"));
      assert.ok(!addonEntries.has("heartbar_rp/manifest.json"));
      assert.ok(!addonEntries.has("heartbar_bp-v0.6.2/.DS_Store"));
      assert.deepEqual(
        addonEntries.get("heartbar_bp-v0.6.2/pack_icon.png"),
        fs.readFileSync(path.join(packsDir, "heartbar/bp/pack_icon.png")),
      );

      const mcpackEntries = readZipEntries(path.join(distDir, "no-grief-creeper-v1.1.0.mcpack"));
      assert.ok(mcpackEntries.has("manifest.json"));
      assert.ok(mcpackEntries.has("scripts/main.js"));
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("excludes .bak, .gitkeep, and README.md files and removes stale dist/*.mcpack on rebuild", () => {
    const tmp = makeTempDir();
    try {
      const packsDir = path.join(tmp, "packs");
      const distDir = path.join(tmp, "dist");
      buildValidV2Heartbar(packsDir);
      writeFile(packsDir, "heartbar/bp/scripts/old.js.bak", "backup");
      writeFile(packsDir, "heartbar/bp/scripts/UPPER.BAK", "backup");
      writeFile(packsDir, "heartbar/bp/.gitkeep", "");
      writeFile(packsDir, "heartbar/rp/README.md", "# Notes\n");
      writeFile(packsDir, "heartbar/rp/textures/readme.md", "# Subdir notes\n");

      // Pre-populate stale build artifacts in dist/
      writeFile(distDir, "stale-pack.mcpack", "stale");
      writeFile(distDir, "obsolete.mcaddon", "stale");
      writeFile(distDir, "keep-notes.txt", "unrelated file");

      const res = packagePacks(packsDir, distDir);
      assert.equal(res.ok, true, res.errors.join("\n"));
      assert.equal(res.artifacts.length, 1);

      assert.equal(fs.existsSync(path.join(distDir, "stale-pack.mcpack")), false);
      assert.equal(fs.existsSync(path.join(distDir, "obsolete.mcaddon")), false);
      assert.equal(fs.existsSync(path.join(distDir, "keep-notes.txt")), true);

      const addonEntries = readZipEntries(path.join(distDir, "heartbar-v0.1.0.mcaddon"));
      assert.ok(!addonEntries.has("heartbar_bp-v0.1.0/scripts/old.js.bak"));
      assert.ok(!addonEntries.has("heartbar_bp-v0.1.0/scripts/UPPER.BAK"));
      assert.ok(!addonEntries.has("heartbar_bp-v0.1.0/.gitkeep"));
      assert.ok(!addonEntries.has("heartbar_rp-v0.1.0/README.md"));
      assert.ok(!addonEntries.has("heartbar_rp-v0.1.0/textures/readme.md"));
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});

describe("Particle texture_list XRef & Strict UTF-8 / Control-Byte Hygiene", () => {
  it("catches a particle texture missing from textures/textures_list.json", () => {
    const tmp = makeTempDir();
    try {
      const packsDir = path.join(tmp, "packs");
      buildValidV2Heartbar(packsDir);
      writeFile(packsDir, "heartbar/rp/textures/ishihb/listed.png", createValidPng(8, 8));
      writeFile(packsDir, "heartbar/rp/textures/ishihb/unlisted.png", createValidPng(8, 8));
      writeFile(
        packsDir,
        "heartbar/rp/textures/textures_list.json",
        JSON.stringify(["textures/ishihb/listed"]),
      );
      writeFile(
        packsDir,
        "heartbar/rp/particles/ishihb/test.particle.json",
        JSON.stringify({
          format_version: "1.10.0",
          particle_effect: {
            description: {
              identifier: "ishihb:test_delta",
              basic_render_parameters: {
                material: "particles_alpha",
                texture: "textures/ishihb/unlisted",
              },
            },
            components: {},
          },
        }),
      );

      const res = checkXref(packsDir);
      assert.equal(res.ok, false);
      assert.ok(
        res.errors.some((e) => /particle texture "textures\/ishihb\/unlisted".*not listed in textures\/textures_list\.json/i.test(e)),
      );
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("rejects NUL bytes, control bytes, and invalid UTF-8 in .js, .json, and .lang pack files", () => {
    const tmp = makeTempDir();
    try {
      const packsDir = path.join(tmp, "packs");
      buildValidV2Heartbar(packsDir);

      // 1. NUL byte in .js
      writeFile(
        packsDir,
        "heartbar/bp/scripts/helper.js",
        Buffer.concat([Buffer.from("export const ok = 1;\n", "utf8"), Buffer.from([0x00])]),
      );
      const jsNul = checkScripts(packsDir);
      assert.equal(jsNul.ok, false);
      assert.ok(jsNul.errors.some((e) => /NUL byte \(0x00\)/i.test(e)));

      // 2. Invalid UTF-8 in .js
      writeFile(
        packsDir,
        "heartbar/bp/scripts/helper.js",
        Buffer.concat([Buffer.from("// ", "utf8"), Buffer.from([0xff, 0xfe]), Buffer.from("\n", "utf8")]),
      );
      const jsUtf8 = checkScripts(packsDir);
      assert.equal(jsUtf8.ok, false);
      assert.ok(jsUtf8.errors.some((e) => /invalid UTF-8/i.test(e)));

      // Restore valid helper.js
      writeFile(packsDir, "heartbar/bp/scripts/helper.js", "export function ping() { return 'ok'; }\n");

      // 3. NUL/control byte in .json
      writeFile(
        packsDir,
        "heartbar/bp/bad.json",
        Buffer.from('{"a": "hi\x07there"}\n', "utf8"),
      );
      const jsonCtrl = checkJsoncFiles(packsDir);
      assert.equal(jsonCtrl.ok, false);
      assert.ok(jsonCtrl.errors.some((e) => /disallowed control byte \(0x07\)/i.test(e)));
      fs.unlinkSync(path.join(packsDir, "heartbar/bp/bad.json"));

      // 4. Invalid UTF-8 in .json
      writeFile(
        packsDir,
        "heartbar/bp/bad_utf8.json",
        Buffer.concat([Buffer.from('{"a": "', "utf8"), Buffer.from([0xc3, 0x28]), Buffer.from('"}\n', "utf8")]),
      );
      const jsonUtf8 = checkJsoncFiles(packsDir);
      assert.equal(jsonUtf8.ok, false);
      assert.ok(jsonUtf8.errors.some((e) => /invalid UTF-8/i.test(e)));
      fs.unlinkSync(path.join(packsDir, "heartbar/bp/bad_utf8.json"));

      // 5. NUL byte in .lang
      writeFile(
        packsDir,
        "heartbar/bp/texts/en_US.lang",
        Buffer.concat([Buffer.from("pack.name=HeartBar\x00BP\npack.description=Test\n", "utf8")]),
      );
      const langNul = checkManifests(packsDir);
      assert.equal(langNul.ok, false);
      assert.ok(langNul.errors.some((e) => /NUL byte \(0x00\)/i.test(e)));
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("ensures repo Markdown docs are valid UTF-8 with zero NUL or control bytes", () => {
    const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
    const decoder = new TextDecoder("utf-8", { fatal: true });
    for (const rel of ["README.md", "CHANGELOG.md", "CLAUDE.md", "GEMINI.md", "PROGRESS.md"]) {
      const fullPath = path.join(repoRoot, rel);
      const raw = fs.readFileSync(fullPath);
      const text = decoder.decode(raw);
      assert.ok(text.length > 0, `${rel} must not be empty`);
      for (let i = 0; i < raw.length; i++) {
        const byte = raw[i];
        const allowedControl = byte === 0x09 || byte === 0x0a || byte === 0x0d;
        assert.ok(
          byte >= 0x20 || allowedControl,
          `${rel} contains disallowed control/NUL byte 0x${byte.toString(16).padStart(2, "0")} at offset ${i}`,
        );
      }
    }
  });

  it("verifies and packages standalone RP-only fast-loading-screen with direct vanilla ui/progress_screen.json (no _ui_defs.json) into versioned .mcpack with manifest.json at ZIP root", () => {
    const tmp = makeTempDir();
    try {
      const packsDir = path.join(tmp, "packs");
      const distDir = path.join(tmp, "dist");

      writeFile(
        packsDir,
        "fast-loading-screen/rp/manifest.json",
        JSON.stringify(
          {
            format_version: 2,
            header: {
              name: "pack.name",
              description: "pack.description",
              uuid: crypto.randomUUID(),
              version: [1, 0, 0],
              min_engine_version: [1, 21, 120],
            },
            modules: [
              {
                type: "resources",
                uuid: crypto.randomUUID(),
                version: [1, 0, 0],
              },
            ],
            capabilities: ["pbr"],
            metadata: { product_type: "addon" },
          },
          null,
          2,
        ),
      );
      writeFile(packsDir, "fast-loading-screen/rp/texts/languages.json", '["en_US"]\n');
      writeFile(
        packsDir,
        "fast-loading-screen/rp/texts/en_US.lang",
        "pack.name=Fast Loading Screen v1.0.0\npack.description=Test RP\n",
      );
      writeFile(packsDir, "fast-loading-screen/rp/pack_icon.png", createValidPng(64, 64));
      writeFile(
        packsDir,
        "fast-loading-screen/rp/ui/progress_screen.json",
        JSON.stringify({
          namespace: "progress",
          overworld_loading_progress_screen: {
            load_screen_immediately: true,
            $screen_content: "common.empty_panel",
          },
        }),
      );

      const mRes = checkManifests(packsDir);
      assert.equal(mRes.ok, true, mRes.errors.join("\n"));

      const xRes = checkXref(packsDir);
      assert.equal(xRes.ok, true, xRes.errors.join("\n"));
      assert.equal(xRes.filesChecked, 1, "direct ui/progress_screen.json must be checked without _ui_defs.json");

      const pkgRes = packagePacks(packsDir, distDir);
      assert.equal(pkgRes.ok, true, pkgRes.errors.join("\n"));
      assert.equal(pkgRes.artifacts.length, 1);
      assert.equal(path.basename(pkgRes.artifacts[0].file), "fast-loading-screen-v1.0.0.mcpack");
      assert.equal(pkgRes.artifacts[0].kind, "mcpack");

      const entries = listZipEntries(fs.readFileSync(pkgRes.artifacts[0].file)).map((e) => e.name).sort();
      assert.deepEqual(entries, [
        "manifest.json",
        "pack_icon.png",
        "texts/en_US.lang",
        "texts/languages.json",
        "ui/progress_screen.json",
      ]);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("allows valid non-player vanilla RP entities, attachables, and local ishiga animation refs under gallium policy", () => {
    const tmp = makeTempDir();
    try {
      const packsDir = path.join(tmp, "packs");
      writeFile(
        packsDir,
        "gallium/rp/manifest.json",
        JSON.stringify({
          format_version: 2,
          header: {
            name: "pack.name",
            description: "pack.description",
            uuid: crypto.randomUUID(),
            version: [1, 0, 0],
            min_engine_version: [1, 21, 120],
          },
          modules: [{ type: "resources", uuid: crypto.randomUUID(), version: [1, 0, 0] }],
          capabilities: ["pbr"],
          metadata: { product_type: "addon" },
        }),
      );
      writeFile(
        packsDir,
        "gallium/rp/animation_controllers/motions.json",
        JSON.stringify({
          format_version: "1.10.0",
          animation_controllers: {
            "controller.animation.ishiga.zombie": {
              initial_state: "default",
              states: { default: { animations: ["move"] } },
            },
          },
        }),
      );
      writeFile(
        packsDir,
        "gallium/rp/animations/lease.animation.json",
        JSON.stringify({
          format_version: "1.10.0",
          animations: {
            "animation.ishiga.show": {
              animation_length: 0.05,
              timeline: { "0.0": "v.tdt_hide_until = 0; v.tdt_hide_at = 0;" },
            },
          },
        }),
      );
      writeFile(
        packsDir,
        "gallium/rp/entity/zombie.entity.json",
        JSON.stringify({
          format_version: "1.10.0",
          "minecraft:client_entity": {
            description: {
              identifier: "minecraft:zombie",
              materials: { default: "zombie" },
              textures: { default: "textures/entity/zombie/zombie" },
              geometry: { default: "geometry.zombie.v1.8" },
              animations: {
                move: "animation.zombie.move",
                tdt_motions: "controller.animation.ishiga.zombie",
              },
              scripts: {
                pre_animation: ["v.tdt_gone = q.distance_from_camera > 209;"],
                animate: [{ tdt_motions: "!v.tdt_gone" }],
                scale: "v.tdt_gone ? 0 : (1)",
              },
              render_controllers: [{ "controller.render.zombie": "!v.tdt_gone" }],
            },
          },
        }),
      );
      writeFile(
        packsDir,
        "gallium/rp/attachables/shield.entity.json",
        JSON.stringify({
          format_version: "1.10.0",
          "minecraft:attachable": {
            description: {
              identifier: "minecraft:shield",
              render_controllers: [
                { "controller.render.shield": "!(c.owning_entity -> v.tdt_gone)" },
              ],
            },
          },
        }),
      );

      const res = checkXref(packsDir);
      assert.equal(res.ok, true, res.errors.join("\n"));
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("unconditionally rejects minecraft:player by filename or identifier even with allowVanillaClientEntities", () => {
    const tmp = makeTempDir();
    try {
      const packsDir = path.join(tmp, "packs");
      writeFile(
        packsDir,
        "gallium/rp/manifest.json",
        JSON.stringify({
          format_version: 2,
          header: {
            name: "pack.name",
            description: "pack.description",
            uuid: crypto.randomUUID(),
            version: [1, 0, 0],
            min_engine_version: [1, 21, 120],
          },
          modules: [{ type: "resources", uuid: crypto.randomUUID(), version: [1, 0, 0] }],
          capabilities: ["pbr"],
          metadata: { product_type: "addon" },
        }),
      );
      writeFile(
        packsDir,
        "gallium/rp/entity/player.entity.json",
        JSON.stringify({
          format_version: "1.10.0",
          "minecraft:client_entity": {
            description: { identifier: "minecraft:zombie" },
          },
        }),
      );
      writeFile(
        packsDir,
        "gallium/rp/entity/disguised_player.entity.json",
        JSON.stringify({
          format_version: "1.10.0",
          "minecraft:client_entity": {
            description: { identifier: "minecraft:player" },
          },
        }),
      );

      const res = checkXref(packsDir);
      assert.equal(res.ok, false);
      assert.ok(res.errors.some((e) => /entity\/player\.entity\.json.*forbidden/i.test(e)));
      assert.ok(res.errors.some((e) => /disguised_player\.entity\.json.*"minecraft:player".*forbidden/i.test(e)));
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("rejects broken custom pack animation.ishiga.* / controller.animation.ishiga.* refs in gallium", () => {
    const tmp = makeTempDir();
    try {
      const packsDir = path.join(tmp, "packs");
      writeFile(
        packsDir,
        "gallium/rp/manifest.json",
        JSON.stringify({
          format_version: 2,
          header: {
            name: "pack.name",
            description: "pack.description",
            uuid: crypto.randomUUID(),
            version: [1, 0, 0],
            min_engine_version: [1, 21, 120],
          },
          modules: [{ type: "resources", uuid: crypto.randomUUID(), version: [1, 0, 0] }],
          capabilities: ["pbr"],
          metadata: { product_type: "addon" },
        }),
      );
      writeFile(
        packsDir,
        "gallium/rp/entity/zombie.entity.json",
        JSON.stringify({
          format_version: "1.10.0",
          "minecraft:client_entity": {
            description: {
              identifier: "minecraft:zombie",
              animations: {
                tdt_motions: "controller.animation.ishiga.missing_typo",
                lease: "animation.ishiga.missing_show",
              },
            },
          },
        }),
      );

      const res = checkXref(packsDir);
      assert.equal(res.ok, false);
      assert.ok(res.errors.some((e) => /controller\.animation\.ishiga\.missing_typo/i.test(e)));
      assert.ok(res.errors.some((e) => /animation\.ishiga\.missing_show/i.test(e)));
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("still rejects vanilla minecraft:* entities and attachables in spawn-protection and heartbar", () => {
    const tmp = makeTempDir();
    try {
      const packsDir = path.join(tmp, "packs");
      for (const slug of ["spawn-protection", "heartbar"]) {
        writeFile(
          packsDir,
          `${slug}/rp/manifest.json`,
          JSON.stringify({
            format_version: 2,
            header: {
              name: "pack.name",
              description: "pack.description",
              uuid: crypto.randomUUID(),
              version: [1, 0, 0],
              min_engine_version: [1, 21, 120],
            },
            modules: [{ type: "resources", uuid: crypto.randomUUID(), version: [1, 0, 0] }],
            capabilities: ["pbr"],
            metadata: { product_type: "addon" },
          }),
        );
        writeFile(
          packsDir,
          `${slug}/rp/entity/zombie.entity.json`,
          JSON.stringify({
            format_version: "1.10.0",
            "minecraft:client_entity": {
              description: { identifier: "minecraft:zombie" },
            },
          }),
        );
        writeFile(
          packsDir,
          `${slug}/rp/attachables/shield.entity.json`,
          JSON.stringify({
            format_version: "1.10.0",
            "minecraft:attachable": {
              description: { identifier: "minecraft:shield" },
            },
          }),
        );
      }

      const res = checkXref(packsDir);
      assert.equal(res.ok, false);
      assert.ok(res.errors.some((e) => /spawn-protection.*minecraft:zombie.*forbidden/i.test(e)));
      assert.ok(res.errors.some((e) => /spawn-protection.*minecraft:shield.*forbidden/i.test(e)));
      assert.ok(res.errors.some((e) => /heartbar.*minecraft:zombie.*forbidden/i.test(e)));
      assert.ok(res.errors.some((e) => /heartbar.*minecraft:shield.*forbidden/i.test(e)));
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("allows custom-namespaced fogs/*.json while rejecting reserved minecraft:* fog identifiers repo-wide", () => {
    const tmp = makeTempDir();
    try {
      const packsDir = path.join(tmp, "packs");
      writeFile(
        packsDir,
        "gallium/rp/manifest.json",
        JSON.stringify({
          format_version: 2,
          header: {
            name: "pack.name",
            description: "pack.description",
            uuid: crypto.randomUUID(),
            version: [1, 0, 0],
            min_engine_version: [1, 21, 120],
          },
          modules: [{ type: "resources", uuid: crypto.randomUUID(), version: [1, 0, 0] }],
          capabilities: ["pbr"],
          metadata: { product_type: "addon" },
        }),
      );
      writeFile(
        packsDir,
        "gallium/rp/fogs/clearer_overworld.json",
        JSON.stringify({
          format_version: "1.16.100",
          "minecraft:fog_settings": {
            description: { identifier: "ishiga:clearer_overworld" },
            distance: {
              air: { fog_start: 0.95, fog_end: 1.15, fog_color: "#ABD2FF", render_distance_type: "render" },
            },
          },
        }),
      );

      let res = checkXref(packsDir);
      assert.equal(res.ok, true, res.errors.join("\n"));

      writeFile(
        packsDir,
        "gallium/rp/fogs/bad_vanilla.json",
        JSON.stringify({
          format_version: "1.16.100",
          "minecraft:fog_settings": {
            description: { identifier: "minecraft:fog_default" },
            distance: {
              air: { fog_start: 0.95, fog_end: 1.15, fog_color: "#ABD2FF", render_distance_type: "render" },
            },
          },
        }),
      );

      res = checkXref(packsDir);
      assert.equal(res.ok, false);
      assert.ok(res.errors.some((e) => /minecraft:fog_default.*reserved "minecraft:" namespace/i.test(e)));
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("emits standalone gallium-visuals-v1.3.0.mcpack from packs/gallium/rp/ with distinct UUIDs, zero dependencies, PBR, and product_type addon", () => {
    const tmp = makeTempDir();
    try {
      const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
      const livePacksDir = path.join(repoRoot, "packs");
      const distDir = path.join(tmp, "dist");

      const pkg = packagePacks(livePacksDir, distDir);
      assert.equal(pkg.ok, true, pkg.errors.join("\n"));

      const visualsArtifact = pkg.artifacts.find(
        (a) => path.basename(a.file) === "gallium-visuals-v1.3.0.mcpack",
      );
      assert.ok(visualsArtifact, "gallium-visuals-v1.3.0.mcpack must be emitted");
      assert.equal(visualsArtifact.kind, "mcpack");

      const liveRpManifest = JSON.parse(
        fs.readFileSync(path.join(livePacksDir, "gallium/rp/manifest.json"), "utf8"),
      );
      const zipEntries = readZipEntries(fs.readFileSync(visualsArtifact.file));
      assert.ok(zipEntries.has("manifest.json"), "manifest.json must be at ZIP root");
      assert.ok(zipEntries.has("texts/en_US.lang"), "texts/en_US.lang must be present");

      const derivedManifest = JSON.parse(zipEntries.get("manifest.json").toString("utf8"));
      assert.equal(derivedManifest.format_version, 2);
      assert.equal(derivedManifest.header.uuid, "e6a4b8c2-91d3-4f7a-8b5e-2c1d9a4f6e80");
      assert.equal(derivedManifest.modules[0].uuid, "5c8d2a1f-4e6b-4a9c-9d3e-7f1a2b5c8d90");
      assert.notEqual(derivedManifest.header.uuid, liveRpManifest.header.uuid);
      assert.notEqual(derivedManifest.modules[0].uuid, liveRpManifest.modules[0].uuid);
      assert.equal("dependencies" in derivedManifest, false);
      assert.equal("pack_scope" in derivedManifest, false);
      assert.deepEqual(derivedManifest.header.version, [1, 3, 0]);
      assert.deepEqual(derivedManifest.modules[0].version, [1, 3, 0]);
      assert.ok(derivedManifest.capabilities?.includes("pbr"));
      assert.equal(derivedManifest.metadata?.product_type, "addon");

      const derivedLang = zipEntries.get("texts/en_US.lang").toString("utf8");
      assert.match(derivedLang, /^pack\.name=Gallium Visuals RP v1\.3\.0$/m);
      assert.match(derivedLang, /Global Resources/);

      const derivedIcon = zipEntries.get("pack_icon.png");
      const liveRpIcon = fs.readFileSync(path.join(livePacksDir, "gallium/rp/pack_icon.png"));
      assert.ok(Buffer.isBuffer(derivedIcon) && derivedIcon.length > 0, "pack_icon.png must be present");
      assert.equal(derivedIcon.readUInt32BE(16), 128);
      assert.equal(derivedIcon.readUInt32BE(20), 128);
      assert.equal(
        derivedIcon.equals(liveRpIcon),
        false,
        "gallium-visuals-v1.3.0.mcpack must use its distinct Violet-Cyan split-border pack_icon.png",
      );
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
