import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath, pathToFileURL } from "node:url";
import { crc32 } from "./lib/zip.mjs";

export const ICON_SIZE = 128;
export const GRID_SIZE = 32;
export const PIXEL_SCALE = ICON_SIZE / GRID_SIZE;
export const GALLIUM_VISUALS_ICON_KEY = "gallium-visuals";

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/**
 * Canonical ordered list of all 17 on-disk `pack_icon.png` targets in the monorepo.
 * Paired BP+RP packs share their pack slug so both manifests display an identical emblem.
 */
export const PACK_ICON_TARGETS = Object.freeze([
  { slug: "anti-exploit", relPath: "packs/anti-exploit/bp/pack_icon.png" },
  { slug: "durability-viewer", relPath: "packs/durability-viewer/bp/pack_icon.png" },
  { slug: "durability-viewer", relPath: "packs/durability-viewer/rp/pack_icon.png" },
  { slug: "essentials", relPath: "packs/essentials/bp/pack_icon.png" },
  { slug: "fast-loading-screen", relPath: "packs/fast-loading-screen/rp/pack_icon.png" },
  { slug: "gallium", relPath: "packs/gallium/bp/pack_icon.png" },
  { slug: "gallium", relPath: "packs/gallium/rp/pack_icon.png" },
  { slug: "heartbar", relPath: "packs/heartbar/bp/pack_icon.png" },
  { slug: "heartbar", relPath: "packs/heartbar/rp/pack_icon.png" },
  { slug: "java-saturation", relPath: "packs/java-saturation/bp/pack_icon.png" },
  { slug: "java-saturation", relPath: "packs/java-saturation/rp/pack_icon.png" },
  { slug: "no-grief-creeper", relPath: "packs/no-grief-creeper/bp/pack_icon.png" },
  { slug: "spawn-protection", relPath: "packs/spawn-protection/bp/pack_icon.png" },
  { slug: "spawn-protection", relPath: "packs/spawn-protection/rp/pack_icon.png" },
  { slug: "torch-offhand", relPath: "packs/torch-offhand/bp/pack_icon.png" },
  { slug: "world-border", relPath: "packs/world-border/bp/pack_icon.png" },
  { slug: "world-border", relPath: "packs/world-border/rp/pack_icon.png" },
]);

/**
 * Builds a single PNG chunk: [length:4 BE][type:4 ASCII][data][crc32:4 BE].
 *
 * @param {string} type
 * @param {Buffer} data
 * @returns {Buffer}
 */
function buildPngChunk(type, data) {
  const typeBuf = Buffer.from(type, "ascii");
  if (typeBuf.length !== 4) {
    throw new Error(`Invalid PNG chunk type: ${type}`);
  }
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

/**
 * Encodes an 8-bit RGBA pixel buffer into a deterministic PNG Buffer using
 * `node:zlib` `deflateSync` (level 9) and IEEE 802.3 CRC-32.
 *
 * @param {number} width
 * @param {number} height
 * @param {Uint8Array} rgba
 * @returns {Buffer}
 */
export function encodePngRgba(width, height, rgba) {
  if (!Number.isInteger(width) || width <= 0 || !Number.isInteger(height) || height <= 0) {
    throw new Error(`Invalid PNG dimensions: ${width}x${height}`);
  }
  const expectedLen = width * height * 4;
  if (!(rgba instanceof Uint8Array) || rgba.length !== expectedLen) {
    throw new Error(`Expected RGBA Uint8Array of length ${expectedLen}, got ${rgba?.length}`);
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth: 8
  ihdr[9] = 6; // color type: RGBA
  ihdr[10] = 0; // compression: deflate
  ihdr[11] = 0; // filter: adaptive (method 0)
  ihdr[12] = 0; // interlace: none

  const rowStride = width * 4;
  const raw = Buffer.alloc(height * (1 + rowStride));
  for (let y = 0; y < height; y++) {
    const rowStart = y * (1 + rowStride);
    raw[rowStart] = 0; // filter type 0 (None)
    raw.set(rgba.subarray(y * rowStride, (y + 1) * rowStride), rowStart + 1);
  }

  const compressed = zlib.deflateSync(raw, { level: 9 });

  return Buffer.concat([
    PNG_SIGNATURE,
    buildPngChunk("IHDR", ihdr),
    buildPngChunk("IDAT", compressed),
    buildPngChunk("IEND", Buffer.alloc(0)),
  ]);
}

/**
 * Parses a `#RRGGBB` or `#RRGGBBAA` hex color string into `[r, g, b, a]`.
 *
 * @param {string} hex
 * @returns {[number, number, number, number]}
 */
function parseHex(hex) {
  const clean = hex.startsWith("#") ? hex.slice(1) : hex;
  if (clean.length !== 6 && clean.length !== 8) {
    throw new Error(`Invalid hex color: ${hex}`);
  }
  const r = Number.parseInt(clean.slice(0, 2), 16);
  const g = Number.parseInt(clean.slice(2, 4), 16);
  const b = Number.parseInt(clean.slice(4, 6), 16);
  const a = clean.length === 8 ? Number.parseInt(clean.slice(6, 8), 16) : 255;
  return [r, g, b, a];
}

/**
 * Creates a `GRID_SIZE x GRID_SIZE` RGBA pixel buffer initialized to pure AMOLED obsidian.
 *
 * @returns {Uint8Array}
 */
function createGrid() {
  const grid = new Uint8Array(GRID_SIZE * GRID_SIZE * 4);
  const [r, g, b, a] = parseHex("#06070B");
  for (let i = 0; i < grid.length; i += 4) {
    grid[i] = r;
    grid[i + 1] = g;
    grid[i + 2] = b;
    grid[i + 3] = a;
  }
  return grid;
}

/**
 * Sets or alpha-blends a single pixel on the `32x32` logical grid.
 *
 * @param {Uint8Array} grid
 * @param {number} x
 * @param {number} y
 * @param {[number, number, number, number]} rgba
 */
function blendPixel(grid, x, y, rgba) {
  if (x < 0 || x >= GRID_SIZE || y < 0 || y >= GRID_SIZE) {
    return;
  }
  const idx = (y * GRID_SIZE + x) * 4;
  const [sr, sg, sb, sa] = rgba;
  if (sa <= 0) {
    return;
  }
  if (sa >= 255) {
    grid[idx] = sr;
    grid[idx + 1] = sg;
    grid[idx + 2] = sb;
    grid[idx + 3] = 255;
    return;
  }
  const alpha = sa / 255;
  const inv = 1 - alpha;
  grid[idx] = Math.round(sr * alpha + grid[idx] * inv);
  grid[idx + 1] = Math.round(sg * alpha + grid[idx + 1] * inv);
  grid[idx + 2] = Math.round(sb * alpha + grid[idx + 2] * inv);
  grid[idx + 3] = 255;
}

/**
 * Renders the unified dark AMOLED background, subtle radial accent glow, and chamfered 1px pixel border.
 *
 * @param {Uint8Array} grid
 * @param {object} borderSpec
 */
function drawAmoledFrame(grid, borderSpec) {
  const panelColor = parseHex("#0B0D14");
  const innerShadow = parseHex("#08090F");

  // Inner dark AMOLED slate panel
  for (let y = 3; y <= 28; y++) {
    for (let x = 3; x <= 28; x++) {
      blendPixel(grid, x, y, panelColor);
    }
  }

  // Subtle radial glow behind emblem
  const glowA = parseHex(borderSpec.split ? borderSpec.topLeft.base : borderSpec.base);
  const glowB = parseHex(borderSpec.split ? borderSpec.bottomRight.base : borderSpec.base);
  const cx = 15.5;
  const cy = 15.5;
  for (let y = 3; y <= 28; y++) {
    for (let x = 3; x <= 28; x++) {
      const dx = x - cx;
      const dy = y - cy;
      const dist = Math.hypot(dx, dy);
      if (dist < 12.5) {
        const strength = (1 - dist / 12.5) ** 2;
        const alpha = Math.round(strength * 46);
        if (alpha > 0) {
          const glow = borderSpec.split && x + y > 31 ? glowB : glowA;
          blendPixel(grid, x, y, [glow[0], glow[1], glow[2], alpha]);
        }
      }
    }
  }

  // Subtle inner shadow track at x/y = 2 and 29
  for (let i = 2; i <= 29; i++) {
    blendPixel(grid, i, 2, innerShadow);
    blendPixel(grid, i, 29, innerShadow);
    blendPixel(grid, 2, i, innerShadow);
    blendPixel(grid, 29, i, innerShadow);
  }

  // Chamfered 1px outer accent border at x/y = 1 and 30 (skipping 4 outer corner pixels)
  const resolveBorderColor = (x, y, isHighlightSide) => {
    if (borderSpec.split) {
      const side = x + y <= 31 ? borderSpec.topLeft : borderSpec.bottomRight;
      return parseHex(isHighlightSide ? side.light : side.base);
    }
    return parseHex(isHighlightSide ? borderSpec.light : borderSpec.dark);
  };

  const resolveCornerColor = (x, y) => {
    if (borderSpec.split) {
      const side = x + y <= 31 ? borderSpec.topLeft : borderSpec.bottomRight;
      return parseHex(side.dark);
    }
    return parseHex(borderSpec.base);
  };

  for (let x = 2; x <= 29; x++) {
    blendPixel(grid, x, 1, resolveBorderColor(x, 1, true));
    blendPixel(grid, x, 30, resolveBorderColor(x, 30, false));
  }
  for (let y = 2; y <= 29; y++) {
    blendPixel(grid, 1, y, resolveBorderColor(1, y, true));
    blendPixel(grid, 30, y, resolveBorderColor(30, y, false));
  }

  // Chamfer inner corner dots
  blendPixel(grid, 2, 2, resolveCornerColor(2, 2));
  blendPixel(grid, 29, 2, resolveCornerColor(29, 2));
  blendPixel(grid, 2, 29, resolveCornerColor(2, 29));
  blendPixel(grid, 29, 29, resolveCornerColor(29, 29));
}

/**
 * Draws a centered ASCII pixel-art sprite onto the `32x32` logical grid.
 *
 * @param {Uint8Array} grid
 * @param {string[]} rows
 * @param {Record<string, string>} palette
 * @param {number} [offsetX=0]
 * @param {number} [offsetY=0]
 */
function drawSprite(grid, rows, palette, offsetX = 0, offsetY = 0) {
  const height = rows.length;
  const width = rows.reduce((max, row) => Math.max(max, row.length), 0);
  const ox = Math.floor((GRID_SIZE - width) / 2) + offsetX;
  const oy = Math.floor((GRID_SIZE - height) / 2) + offsetY;

  const parsed = new Map();
  for (const [ch, hex] of Object.entries(palette)) {
    parsed.set(ch, parseHex(hex));
  }

  for (let r = 0; r < height; r++) {
    const row = rows[r];
    for (let c = 0; c < row.length; c++) {
      const ch = row[c];
      if (ch === "." || ch === " ") {
        continue;
      }
      const rgba = parsed.get(ch);
      if (!rgba) {
        throw new Error(`Unknown sprite palette character "${ch}"`);
      }
      blendPixel(grid, ox + c, oy + r, rgba);
    }
  }
}

/**
 * Nearest-neighbor upscales a `GRID_SIZE x GRID_SIZE` RGBA buffer to `ICON_SIZE x ICON_SIZE`.
 *
 * @param {Uint8Array} grid
 * @returns {Uint8Array}
 */
function upscaleGrid(grid) {
  const out = new Uint8Array(ICON_SIZE * ICON_SIZE * 4);
  for (let gy = 0; gy < GRID_SIZE; gy++) {
    for (let gx = 0; gx < GRID_SIZE; gx++) {
      const srcIdx = (gy * GRID_SIZE + gx) * 4;
      const r = grid[srcIdx];
      const g = grid[srcIdx + 1];
      const b = grid[srcIdx + 2];
      const a = grid[srcIdx + 3];
      for (let sy = 0; sy < PIXEL_SCALE; sy++) {
        const y = gy * PIXEL_SCALE + sy;
        for (let sx = 0; sx < PIXEL_SCALE; sx++) {
          const x = gx * PIXEL_SCALE + sx;
          const dstIdx = (y * ICON_SIZE + x) * 4;
          out[dstIdx] = r;
          out[dstIdx + 1] = g;
          out[dstIdx + 2] = b;
          out[dstIdx + 3] = a;
        }
      }
    }
  }
  return out;
}

/**
 * Declarative pixel-art specifications for all 11 first-party packs + derived `gallium-visuals`.
 */
export const ICON_SPECS = Object.freeze({
  "anti-exploit": {
    border: { light: "#FF758F", base: "#FF3B5C", dark: "#9F1239" },
    palette: {
      O: "#180A10",
      L: "#FF758F",
      R: "#FF3B5C",
      D: "#9F1239",
      I: "#1E1624",
      W: "#FFFFFF",
      G: "#FDE047",
    },
    sprite: [
      ".....OOOOOO.....",
      "...OOLLLLLLOO...",
      ".OOLLRRRRRRLLOO.",
      ".OLRRIIIIIIRRLO.",
      ".OLRIIIIIIIIRRO.",
      ".OLRIIIIIIIWRRO.",
      ".OLRIIIIIIWWRRO.",
      ".OLRIIWIIWWIRRO.",
      ".OLRIIWWWWIIRO..",
      "..OLRIIWWIIRO...",
      "..ODLRIIIIRDO...",
      "...ODDRRRRDO....",
      "....ODDDDDO.....",
      ".....ODDDO......",
      "......OOO.......",
    ],
  },

  "durability-viewer": {
    border: { light: "#7BF5EA", base: "#2EE6D6", dark: "#0F766E" },
    palette: {
      O: "#09181C",
      L: "#A5F3FC",
      C: "#2EE6D6",
      D: "#0E7490",
      S: "#94A3B8",
      K: "#111827",
      G: "#22C55E",
      Y: "#FACC15",
      R: "#EF4444",
      B: "#1F2937",
    },
    sprite: [
      "....OOOO..OOOO....",
      "...OLLLO..OLLLO...",
      "..OLCCLOOOOLCCLO..",
      "..OLCCCCCCCCCCLO..",
      "..OLCCCCCCCCCCLO..",
      "..ODCCCCCCCCCCDO..",
      "...ODCCCCCCCCDO...",
      "...ODCCCCCCCCDO...",
      "...ODCCCCCCCCDO...",
      "....ODDDDDDDDO....",
      ".....OOOOOOOO.....",
      "..................",
      ".KKKKKKKKKKKKKKKK.",
      ".KGGGGGGGGGYYBBBK.",
      ".KGGGGGGGGGYYBBBK.",
      ".KKKKKKKKKKKKKKKK.",
    ],
  },

  essentials: {
    border: { light: "#6EE7B7", base: "#22C55E", dark: "#15803D" },
    palette: {
      O: "#08170E",
      L: "#86EFAC",
      G: "#22C55E",
      D: "#15803D",
      W: "#E2E8F0",
      S: "#94A3B8",
      A: "#FBBF24",
      Y: "#FEF08A",
      B: "#78350F",
    },
    sprite: [
      ".......OO.......",
      "......OLLO......",
      ".....OLGGLO.....",
      "....OLGGGGLO....",
      "...OLGGGGGGDO...",
      "..OLGGGGGGGGDO..",
      ".OLGGGGGGGGGGDO.",
      "OLGGDDDDDDDDGGDO",
      ".OOWWWWWWWWWWO..",
      "..OWWSSWWSSWWO..",
      "..OWWYYWWYYWWO..",
      "..OWWWWWWWWWWO..",
      "..OWWWBBBBWWWO..",
      "..OWWWBBBAWWWO..",
      "..OWWWBBBBWWWO..",
      "..OOOOOOOOOOOO..",
    ],
  },

  "fast-loading-screen": {
    border: { light: "#FDE047", base: "#F59E0B", dark: "#B45309" },
    palette: {
      O: "#1C1306",
      W: "#FEF9C3",
      Y: "#FDE047",
      A: "#F59E0B",
      D: "#B45309",
      K: "#111827",
      G: "#22C55E",
      L: "#86EFAC",
      B: "#1F2937",
    },
    sprite: [
      "........OOOO....",
      ".......OWWYO....",
      "......OWYYAO....",
      ".....OWYYAO.....",
      "....OWYYAOOOO...",
      "...OWYYYYYYWYO..",
      "...OAAAAYYYYAO..",
      ".......OYYAO....",
      "......OYYAO.....",
      ".....OYYDO......",
      "....OYYDO.......",
      "....OODO........",
      "................",
      "KKKKKKKKKKKKKKKK",
      "KLLLLLLLLGGGBBBK",
      "KKKKKKKKKKKKKKKK",
    ],
  },

  gallium: {
    border: { light: "#D8B4FE", base: "#A855F7", dark: "#6B21A8" },
    palette: {
      O: "#140A1E",
      W: "#F5F3FF",
      L: "#D8B4FE",
      P: "#A855F7",
      D: "#6B21A8",
      M: "#C084FC",
    },
    sprite: [
      ".......OO.......",
      "......OWLO......",
      ".....OWWLLO.....",
      "....OWWLLPPO....",
      "...OWWLLPPPPO...",
      "..OWWLLPPPPDDO..",
      ".OWWLLPPPPDDDDO.",
      "OWWLLPPPPDDDDDDO",
      "OLLMMPPPPDDDDDDO",
      ".OLMMPPPPDDDDDO.",
      "..OMMPPPPDDDDO..",
      "...OMPPPPDDDO...",
      "....OPPPPDDO....",
      ".....OPPDDO.....",
      "......ODDO......",
      ".......OO.......",
    ],
  },

  [GALLIUM_VISUALS_ICON_KEY]: {
    border: {
      split: true,
      topLeft: { light: "#D8B4FE", base: "#A855F7", dark: "#6B21A8" },
      bottomRight: { light: "#67E8F9", base: "#06B6D4", dark: "#0E7490" },
    },
    palette: {
      O: "#0A101B",
      W: "#FFFFFF",
      V: "#D8B4FE",
      P: "#A855F7",
      C: "#67E8F9",
      T: "#06B6D4",
      D: "#0E7490",
      I: "#111827",
    },
    sprite: [
      ".......OO.......",
      "......OVVO......",
      "....OOVPPVOO....",
      "..OOVPPIIPPCOO..",
      ".OVPPIIWWIIPTCO.",
      "OVPIIWWCCWWIIPTO",
      "OPIWWCCWWCCWWITO",
      "OPIWWCWWWWCWWITO",
      "OPIWWCCWWCCWWITO",
      "OVPIIWWCCWWIIPTO",
      ".OVPPIIWWIIPTCO.",
      "..OOVPPIIPPCOO..",
      "....OOCDDCOO....",
      "......OCCO......",
      ".......OO.......",
    ],
  },

  heartbar: {
    border: { light: "#FCA5A5", base: "#EF4444", dark: "#991B1B" },
    palette: {
      O: "#1C080A",
      W: "#FFFFFF",
      L: "#FCA5A5",
      R: "#EF4444",
      D: "#B91C1C",
      K: "#111827",
      G: "#22C55E",
      B: "#1F2937",
    },
    sprite: [
      "..OOOO....OOOO..",
      ".ORRRRO..ORRRRO.",
      "ORWWLLROORRRRRRO",
      "ORWLRRRRRRRRRRRO",
      "ORRRRRRRRRRRRRDO",
      "ORRRRRRRRRRRRRDO",
      ".ORRRRRRRRRRRDO.",
      "..ORRRRRRRRRDO..",
      "...ORRRRRRRDO...",
      "....ORRRRRDO....",
      ".....ORRRDO.....",
      "......ORDO......",
      ".......OO.......",
      "KKKKKKKKKKKKKKKK",
      "KRRRRRRRRRRBBBBK",
      "KKKKKKKKKKKKKKKK",
    ],
  },

  "java-saturation": {
    border: { light: "#FCD34D", base: "#F59E0B", dark: "#B45309" },
    palette: {
      O: "#1C1105",
      Y: "#FDE047",
      G: "#F59E0B",
      M: "#D97706",
      B: "#92400E",
      L: "#FBBF24",
      W: "#FEF3C7",
      S: "#E2E8F0",
    },
    sprite: [
      "......OOOOOO....",
      "....OOYYYYYYOO..",
      "...OYYLLLLLLYYO.",
      "..OYLLMMMMMMLYO.",
      "..OYLMMBBMMMLYO.",
      "..OYLMMBMMMMGYO.",
      "..OYLLMMMMMGGYO.",
      "...OYGGGGGGGYO..",
      "....OOYGGGYOO...",
      ".....OOSWOO.....",
      "....OOSWOO......",
      "...OOSWOO.......",
      "..OOSWWOO.......",
      "..OSWWOO........",
      "...OOOO.........",
    ],
  },

  "no-grief-creeper": {
    border: { light: "#86EFAC", base: "#4ADE80", dark: "#15803D" },
    palette: {
      O: "#07170C",
      L: "#86EFAC",
      G: "#4ADE80",
      D: "#16A34A",
      K: "#090D0A",
      R: "#EF4444",
      H: "#FCA5A5",
    },
    sprite: [
      "..RRRRRRRRRRRR..",
      ".RHHGGGGGGGGHHR.",
      "RRHRGGGGGGGGGRRR",
      "RRGHRKGGGGKKKGRR",
      "RRGKKHRGGGKKKGRR",
      "RRGKKKHRGGKKKGRR",
      "RRGGGGKHRKGGGGDR",
      "RRGGGKKKHRKKGGDR",
      "RRGGGKKKKHRKGGDR",
      "RRGGGKKKKKHRGGDR",
      "RRGGGKKGGKKHRGDR",
      "RRGGGGGGGGGGHRDR",
      "RRGDDDDDDDDDHRDR",
      "RHRDDDDDDDDDRHHR",
      ".RHHDDDDDDDDHHR.",
      "..RRRRRRRRRRRR..",
    ],
  },

  "spawn-protection": {
    border: { light: "#93C5FD", base: "#3B82F6", dark: "#1D4ED8" },
    palette: {
      O: "#071022",
      W: "#FFFFFF",
      C: "#93C5FD",
      B: "#3B82F6",
      D: "#1D4ED8",
      I: "#0F1E3D",
      S: "#E0F2FE",
    },
    sprite: [
      "......OOOO......",
      "....OOCBBCOO....",
      "..OOCBWWWWBCOO..",
      ".OCBBIIWWIIBBCO.",
      ".OBBIIIWWIIIBBO.",
      ".OBBIIWWWWIIBBO.",
      ".OBBWWWWWWWWBBO.",
      ".OBBIIWWWWIIBBO.",
      ".OBBIIIWWIIIBBO.",
      "..OBBIIWWIIBBO..",
      "..ODDBIWWIBDDO..",
      "...ODDBBBBDD0...".replace("0", "O"),
      "....ODDDDDDO....",
      ".....ODDDDO.....",
      "......OOOO......",
    ],
  },

  "torch-offhand": {
    border: { light: "#FDE047", base: "#FB923C", dark: "#C2410C" },
    palette: {
      O: "#1C0E06",
      W: "#FFFFFF",
      Y: "#FEF08A",
      A: "#FACC15",
      F: "#FB923C",
      R: "#EA580C",
      B: "#92400E",
      D: "#78350F",
      L: "#B45309",
    },
    sprite: [
      ".......OO.......",
      "......OYYO......",
      ".....OYWWYO.....",
      "....OYWWWWYO....",
      "....OAAWWAAO....",
      "....OFFAAFFO....",
      ".....ORFFRO.....",
      "......OOOO......",
      ".....OLLBBO.....",
      ".....OLBBDO.....",
      ".....OLBBDO.....",
      ".....OLBBDO.....",
      ".....OLBBDO.....",
      ".....OLBBDO.....",
      ".....ODDDDO.....",
      "......OOOO......",
    ],
  },

  "world-border": {
    border: { light: "#67E8F9", base: "#06B6D4", dark: "#0E7490" },
    palette: {
      O: "#06161C",
      W: "#ECFEFF",
      L: "#67E8F9",
      C: "#06B6D4",
      D: "#0E7490",
      I: "#0B1D26",
    },
    sprite: [
      "OOOOOOOOOOOOOOOO",
      "OLLLLLLLLLLLLLLO",
      "OLCCIIICCIICCIID",
      "OLCIIICCIICCIICD",
      "OLIIICCIICCIICCD",
      "OLIICCIICCIICCID",
      "OLICCIICCIICCIID",
      "OLCCIICCIICCIICD",
      "OLCIICCIICCIICCD",
      "OLIIICCIICCIICCD",
      "OLIICCIICCIICCID",
      "OLICCIICCIICCIID",
      "OLCCIICCIICCIICD",
      "OLCIICCIICCIICCD",
      "ODDDDDDDDDDDDDDO",
      "OOOOOOOOOOOOOOOO",
    ],
  },
});

/**
 * Renders a deterministic `128x128` 8-bit RGBA PNG Buffer for the given icon key
 * (any of the 11 first-party pack slugs or `GALLIUM_VISUALS_ICON_KEY`).
 *
 * @param {string} iconKey
 * @returns {Buffer}
 */
export function renderIconPng(iconKey) {
  const spec = ICON_SPECS[iconKey];
  if (!spec) {
    throw new Error(`Unknown icon key: "${iconKey}"`);
  }
  const grid = createGrid();
  drawAmoledFrame(grid, spec.border);
  drawSprite(grid, spec.sprite, spec.palette);
  const upscaled = upscaleGrid(grid);
  return encodePngRgba(ICON_SIZE, ICON_SIZE, upscaled);
}

/**
 * Generates (or checks for drift against) all 17 on-disk `packs/*\/*\/pack_icon.png` files.
 *
 * @param {string} rootDir
 * @param {{ check?: boolean }} [options]
 * @returns {{ ok: boolean, total: number, updated: string[], drifted: string[], missing: string[] }}
 */
export function generateAllIcons(rootDir, options = {}) {
  const checkOnly = Boolean(options.check);
  const updated = [];
  const drifted = [];
  const missing = [];

  for (const target of PACK_ICON_TARGETS) {
    const absPath = path.join(rootDir, target.relPath);
    const expected = renderIconPng(target.slug);

    if (!fs.existsSync(absPath)) {
      if (checkOnly) {
        missing.push(target.relPath);
      } else {
        fs.mkdirSync(path.dirname(absPath), { recursive: true });
        fs.writeFileSync(absPath, expected);
        updated.push(target.relPath);
      }
      continue;
    }

    const current = fs.readFileSync(absPath);
    if (!current.equals(expected)) {
      if (checkOnly) {
        drifted.push(target.relPath);
      } else {
        fs.writeFileSync(absPath, expected);
        updated.push(target.relPath);
      }
    }
  }

  return {
    ok: missing.length === 0 && drifted.length === 0,
    total: PACK_ICON_TARGETS.length,
    updated,
    drifted,
    missing,
  };
}

const isMain =
  process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isMain) {
  const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const checkOnly = process.argv.includes("--check");
  const result = generateAllIcons(rootDir, { check: checkOnly });

  if (checkOnly) {
    if (!result.ok) {
      for (const p of result.missing) {
        console.error(`[icons] MISSING: ${p}`);
      }
      for (const p of result.drifted) {
        console.error(`[icons] DRIFT: ${p} (run "npm run icons" to regenerate)`);
      }
      process.exit(1);
    }
    console.log(`[icons] OK: all ${result.total} pack_icon.png files match deterministic generator.`);
  } else {
    console.log(
      `[icons] Generated ${result.total} pack_icon.png files (${result.updated.length} updated).`,
    );
  }
}
