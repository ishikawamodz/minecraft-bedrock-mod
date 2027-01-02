import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";
import { validatePngFile } from "../../tools/checks/xref.mjs";
import {
  GALLIUM_VISUALS_ICON_KEY,
  GRID_SIZE,
  ICON_SIZE,
  ICON_SPECS,
  PACK_ICON_TARGETS,
  PIXEL_SCALE,
  encodePngRgba,
  generateAllIcons,
  renderIconPng,
} from "../../tools/generate-icons.mjs";
import { crc32, readZipEntries } from "../../tools/lib/zip.mjs";
import { buildGalliumVisualsIcon, packagePacks } from "../../tools/package.mjs";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/**
 * Parses and validates every PNG chunk (including CRC-32) and decompresses IDAT
 * into raw 8-bit RGBA pixels for filter-0 PNGs.
 *
 * @param {Buffer} buf
 * @returns {{ width: number, height: number, bitDepth: number, colorType: number, chunks: string[], rgba: Uint8Array }}
 */
function decodeAndVerifyPng(buf) {
  assert.ok(Buffer.isBuffer(buf) && buf.length >= 33, "PNG buffer too small");
  assert.ok(buf.subarray(0, 8).equals(PNG_SIGNATURE), "PNG signature mismatch");

  let offset = 8;
  const chunks = [];
  const idatParts = [];
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;

  while (offset < buf.length) {
    assert.ok(offset + 12 <= buf.length, "Truncated PNG chunk header");
    const length = buf.readUInt32BE(offset);
    const type = buf.subarray(offset + 4, offset + 8).toString("ascii");
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    assert.ok(dataEnd + 4 <= buf.length, `Truncated PNG chunk payload for ${type}`);

    const data = buf.subarray(dataStart, dataEnd);
    const storedCrc = buf.readUInt32BE(dataEnd);
    const computedCrc = crc32(buf.subarray(offset + 4, dataEnd));
    assert.equal(storedCrc, computedCrc, `CRC-32 mismatch in ${type} chunk`);

    chunks.push(type);
    if (type === "IHDR") {
      assert.equal(length, 13, "IHDR must be 13 bytes");
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
      assert.equal(data[10], 0, "compression must be 0");
      assert.equal(data[11], 0, "filter method must be 0");
      assert.equal(data[12], 0, "interlace must be 0");
    } else if (type === "IDAT") {
      idatParts.push(data);
    }

    offset = dataEnd + 4;
  }

  assert.equal(offset, buf.length, "Trailing bytes after IEND");
  assert.deepEqual(chunks, ["IHDR", "IDAT", "IEND"]);

  const raw = zlib.inflateSync(Buffer.concat(idatParts));
  const rowStride = width * 4;
  assert.equal(raw.length, height * (1 + rowStride), "Decompressed scanline byte length mismatch");

  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    const rowStart = y * (1 + rowStride);
    assert.equal(raw[rowStart], 0, `Expected filter type 0 on scanline ${y}`);
    rgba.set(raw.subarray(rowStart + 1, rowStart + 1 + rowStride), y * rowStride);
  }

  return { width, height, bitDepth, colorType, chunks, rgba };
}

/**
 * Reads `[r, g, b, a]` at logical pixel `(gx, gy)` (sampled at center of its 4x4 block).
 */
function sampleGridPixel(rgba, gx, gy) {
  const x = gx * PIXEL_SCALE + 1;
  const y = gy * PIXEL_SCALE + 1;
  const idx = (y * ICON_SIZE + x) * 4;
  return [rgba[idx], rgba[idx + 1], rgba[idx + 2], rgba[idx + 3]];
}

describe("tools/generate-icons.mjs — pure-Node PNG encoder, AMOLED pixel art & drift guard", () => {
  it("encodes deterministic valid 8-bit RGBA PNGs with exact CRC-32 and lossless zlib roundtrip", () => {
    const pixels = new Uint8Array(4 * 4 * 4);
    for (let i = 0; i < 16; i++) {
      pixels[i * 4] = i * 16;
      pixels[i * 4 + 1] = 255 - i * 16;
      pixels[i * 4 + 2] = (i * 37) & 0xff;
      pixels[i * 4 + 3] = 255;
    }

    const first = encodePngRgba(4, 4, pixels);
    const second = encodePngRgba(4, 4, pixels);
    assert.equal(first.equals(second), true, "encodePngRgba must be byte-for-byte deterministic");

    const decoded = decodeAndVerifyPng(first);
    assert.equal(decoded.width, 4);
    assert.equal(decoded.height, 4);
    assert.equal(decoded.bitDepth, 8);
    assert.equal(decoded.colorType, 6);
    assert.deepEqual(decoded.rgba, pixels);

    assert.throws(() => encodePngRgba(0, 4, pixels), /Invalid PNG dimensions/);
    assert.throws(() => encodePngRgba(4, 4, new Uint8Array(10)), /Expected RGBA Uint8Array/);
    assert.throws(() => renderIconPng("nonexistent-pack"), /Unknown icon key/);
  });

  it("matches all 17 on-disk packs/*/*/pack_icon.png files with zero drift and 128x128 RGBA validity", () => {
    assert.equal(PACK_ICON_TARGETS.length, 17);
    assert.equal(ICON_SIZE, 128);
    assert.equal(GRID_SIZE, 32);

    const driftCheck = generateAllIcons(REPO_ROOT, { check: true });
    assert.equal(
      driftCheck.ok,
      true,
      `Icon drift detected: missing=[${driftCheck.missing.join(", ")}] drifted=[${driftCheck.drifted.join(", ")}]`,
    );
    assert.equal(driftCheck.total, 17);
    assert.equal(driftCheck.drifted.length, 0);
    assert.equal(driftCheck.missing.length, 0);

    const uniqueBySlug = new Map();
    for (const target of PACK_ICON_TARGETS) {
      const absPath = path.join(REPO_ROOT, target.relPath);
      const xrefCheck = validatePngFile(absPath);
      assert.equal(xrefCheck.ok, true, `${target.relPath}: ${xrefCheck.error}`);
      assert.equal(xrefCheck.width, 128, `${target.relPath} width`);
      assert.equal(xrefCheck.height, 128, `${target.relPath} height`);

      const buf = fs.readFileSync(absPath);
      const decoded = decodeAndVerifyPng(buf);
      assert.equal(decoded.width, 128);
      assert.equal(decoded.height, 128);
      assert.equal(decoded.bitDepth, 8);
      assert.equal(decoded.colorType, 6);

      // Verify AMOLED pure dark corner background
      const [cr, cg, cb, ca] = sampleGridPixel(decoded.rgba, 0, 0);
      assert.ok(cr <= 16 && cg <= 16 && cb <= 16 && ca === 255, `${target.relPath} corner must be dark AMOLED`);

      // Verify high-contrast accent border is visible
      const [br, bg, bb, ba] = sampleGridPixel(decoded.rgba, 15, 1);
      assert.equal(ba, 255);
      assert.ok(Math.max(br, bg, bb) >= 120, `${target.relPath} top border must have bright accent color`);

      if (uniqueBySlug.has(target.slug)) {
        assert.equal(
          buf.equals(uniqueBySlug.get(target.slug)),
          true,
          `Paired BP/RP pack_icon.png for ${target.slug} must match`,
        );
      } else {
        uniqueBySlug.set(target.slug, buf);
      }
    }

    // All 11 first-party packs must produce distinct icons
    assert.equal(uniqueBySlug.size, 11);
    const seenHashes = new Set([...uniqueBySlug.values()].map((b) => b.toString("base64")));
    assert.equal(seenHashes.size, 11, "Every first-party pack must have a unique icon");
  });

  it("detects icon drift and missing files in check mode without mutating disk, and repairs in write mode", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ishikawa-icons-test-"));
    try {
      // Initially all 17 files are missing
      const initialCheck = generateAllIcons(tmp, { check: true });
      assert.equal(initialCheck.ok, false);
      assert.equal(initialCheck.missing.length, 17);
      assert.equal(initialCheck.drifted.length, 0);

      // Generate all 17 files
      const written = generateAllIcons(tmp, { check: false });
      assert.equal(written.ok, true);
      assert.equal(written.updated.length, 17);

      // Immediate re-check passes with zero drift
      const cleanCheck = generateAllIcons(tmp, { check: true });
      assert.equal(cleanCheck.ok, true);

      // Corrupt one file and confirm check mode flags drift without overwriting it
      const targetPath = path.join(tmp, "packs/gallium/rp/pack_icon.png");
      const corrupted = Buffer.from("drifted-bytes");
      fs.writeFileSync(targetPath, corrupted);

      const driftRes = generateAllIcons(tmp, { check: true });
      assert.equal(driftRes.ok, false);
      assert.deepEqual(driftRes.drifted, ["packs/gallium/rp/pack_icon.png"]);
      assert.equal(fs.readFileSync(targetPath).equals(corrupted), true, "check mode must not overwrite");

      // Write mode repairs only the 1 drifted file
      const repaired = generateAllIcons(tmp, { check: false });
      assert.equal(repaired.ok, true);
      assert.deepEqual(repaired.updated, ["packs/gallium/rp/pack_icon.png"]);
      assert.equal(generateAllIcons(tmp, { check: true }).ok, true);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("renders a distinct Violet-Cyan split-border gallium-visuals icon and wires it into gallium-visuals-v1.3.0.mcpack", () => {
    assert.ok(ICON_SPECS[GALLIUM_VISUALS_ICON_KEY], "gallium-visuals icon spec must exist");

    const visualsIconA = buildGalliumVisualsIcon();
    const visualsIconB = renderIconPng(GALLIUM_VISUALS_ICON_KEY);
    const galliumRpIcon = renderIconPng("gallium");

    assert.equal(visualsIconA.equals(visualsIconB), true, "gallium-visuals icon must be deterministic");
    assert.equal(
      visualsIconA.equals(galliumRpIcon),
      false,
      "gallium-visuals icon must differ from packs/gallium/rp/pack_icon.png",
    );

    const decoded = decodeAndVerifyPng(visualsIconA);
    assert.equal(decoded.width, 128);
    assert.equal(decoded.height, 128);
    assert.equal(decoded.bitDepth, 8);
    assert.equal(decoded.colorType, 6);

    // Top-left border (x=8, y=1) must be Violet (high R & B)
    const [tlR, tlG, tlB, tlA] = sampleGridPixel(decoded.rgba, 8, 1);
    assert.equal(tlA, 255);
    assert.ok(tlR > 180 && tlB > 220 && tlR > tlG, `Expected violet top-left border, got rgb(${tlR},${tlG},${tlB})`);

    // Bottom-right border (x=24, y=30) must be Cyan (low R, high G & B)
    const [brR, brG, brB, brA] = sampleGridPixel(decoded.rgba, 24, 30);
    assert.equal(brA, 255);
    assert.ok(brR < 80 && brG > 160 && brB > 190, `Expected cyan bottom-right border, got rgb(${brR},${brG},${brB})`);

    // End-to-end packaging check: gallium-visuals-v1.3.0.mcpack gets Violet-Cyan icon; gallium-v1.3.0.mcaddon keeps standard Gallium icon
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ishikawa-visuals-icon-"));
    try {
      const res = packagePacks(path.join(REPO_ROOT, "packs"), tmp);
      assert.equal(res.ok, true, res.errors.join("\n"));

      const visualsZip = readZipEntries(fs.readFileSync(path.join(tmp, "gallium-visuals-v1.3.0.mcpack")));
      assert.equal(
        visualsZip.get("pack_icon.png").equals(visualsIconA),
        true,
        "gallium-visuals-v1.3.0.mcpack pack_icon.png must match buildGalliumVisualsIcon()",
      );

      const galliumZip = readZipEntries(fs.readFileSync(path.join(tmp, "gallium-v1.3.0.mcaddon")));
      assert.equal(
        galliumZip.get("gallium_rp-v1.3.0/pack_icon.png").equals(galliumRpIcon),
        true,
        "gallium-v1.3.0.mcaddon RP must retain standard gallium pack_icon.png",
      );
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
