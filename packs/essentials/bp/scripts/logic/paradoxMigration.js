/**
 * Pure zero-dependency Paradox AntiCheat home migration parser & decryptor.
 *
 * Supports:
 *   1. Paradox Rewrite OptimizedDatabase("homes") chunked world properties
 *      (`homes/<playerId>/0..N`), both raw JSON and LZW-compressed (`\x02:<chunks>:[...]`),
 *      with CryptoES OpenSSL AES-256-CBC (`Salted__`) encrypted home strings keyed by
 *      `SHA256(player.id)` (as well as unencrypted `home:...` entries).
 *   2. Legacy Paradox player tags:
 *      - `home:<name>:<x>,<y>,<z>:<dimension>`
 *      - `LocationHome:<name> X:<x> Y:<y> Z:<z> Dimension:<dimension>`
 *
 * Pure ESM module (zero @minecraft/server imports, strict 7-bit ASCII).
 */

import { isReservedObjectKey, sanitizeDisplayText } from "./config.js";
import { normalizeHomeName, sanitizeLocation } from "./homeLogic.js";

const PARADOX_COMPRESSED_HEADER = /^\u0002:(\d+):(.*)$/s;
const PARADOX_LEGACY_TAG_REGEX =
  /^LocationHome:(.+?)\s+X:(-?\d+(?:\.\d+)?)\s+Y:(-?\d+(?:\.\d+)?)\s+Z:(-?\d+(?:\.\d+)?)\s+Dimension:(\S+)$/i;

// --- UTF-8 & Base64 helpers ---

/**
 * Encodes a JS string into UTF-8 bytes without relying on Node globals.
 *
 * @param {string} str
 * @returns {Uint8Array}
 */
function utf8ToBytes(str) {
  const out = [];
  for (let i = 0; i < str.length; i++) {
    let code = str.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < str.length) {
      const next = str.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        code = ((code - 0xd800) << 10) + (next - 0xdc00) + 0x10000;
        i += 1;
      }
    }
    if (code < 0x80) {
      out.push(code);
    } else if (code < 0x800) {
      out.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    } else if (code < 0x10000) {
      out.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    } else {
      out.push(
        0xf0 | (code >> 18),
        0x80 | ((code >> 12) & 0x3f),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f),
      );
    }
  }
  return Uint8Array.from(out);
}

/**
 * Decodes UTF-8 bytes into a JS string (returns null on invalid byte sequences).
 *
 * @param {Uint8Array} bytes
 * @returns {string | null}
 */
function bytesToUtf8(bytes) {
  let out = "";
  let i = 0;
  while (i < bytes.length) {
    const b0 = bytes[i++];
    if (b0 < 0x80) {
      out += String.fromCharCode(b0);
    } else if ((b0 & 0xe0) === 0xc0) {
      if (i >= bytes.length) return null;
      const b1 = bytes[i++];
      if ((b1 & 0xc0) !== 0x80) return null;
      const cp = ((b0 & 0x1f) << 6) | (b1 & 0x3f);
      if (cp < 0x80) return null;
      out += String.fromCharCode(cp);
    } else if ((b0 & 0xf0) === 0xe0) {
      if (i + 1 >= bytes.length) return null;
      const b1 = bytes[i++];
      const b2 = bytes[i++];
      if ((b1 & 0xc0) !== 0x80 || (b2 & 0xc0) !== 0x80) return null;
      const cp = ((b0 & 0x0f) << 12) | ((b1 & 0x3f) << 6) | (b2 & 0x3f);
      if (cp < 0x800) return null;
      out += String.fromCharCode(cp);
    } else if ((b0 & 0xf8) === 0xf0) {
      if (i + 2 >= bytes.length) return null;
      const b1 = bytes[i++];
      const b2 = bytes[i++];
      const b3 = bytes[i++];
      if ((b1 & 0xc0) !== 0x80 || (b2 & 0xc0) !== 0x80 || (b3 & 0xc0) !== 0x80) return null;
      const cp = ((b0 & 0x07) << 18) | ((b1 & 0x3f) << 12) | ((b2 & 0x3f) << 6) | (b3 & 0x3f);
      if (cp < 0x10000 || cp > 0x10ffff) return null;
      const adj = cp - 0x10000;
      out += String.fromCharCode(0xd800 + (adj >> 10), 0xdc00 + (adj & 0x3ff));
    } else {
      return null;
    }
  }
  return out;
}

const B64_LOOKUP = new Int8Array(128).fill(-1);
{
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  for (let i = 0; i < chars.length; i++) {
    B64_LOOKUP[chars.charCodeAt(i)] = i;
  }
}

/**
 * Decodes a standard Base64 string into raw bytes.
 *
 * @param {string} b64
 * @returns {Uint8Array | null}
 */
export function base64ToBytes(b64) {
  if (typeof b64 !== "string") return null;
  const clean = b64.replace(/\s+/g, "");
  if (clean.length === 0 || clean.length % 4 !== 0) return null;

  let pad = 0;
  if (clean.endsWith("==")) pad = 2;
  else if (clean.endsWith("=")) pad = 1;

  const outLen = (clean.length / 4) * 3 - pad;
  const out = new Uint8Array(outLen);
  let pos = 0;

  for (let i = 0; i < clean.length; i += 4) {
    const c0 = clean.charCodeAt(i);
    const c1 = clean.charCodeAt(i + 1);
    const c2 = clean.charCodeAt(i + 2);
    const c3 = clean.charCodeAt(i + 3);

    const v0 = c0 < 128 ? B64_LOOKUP[c0] : -1;
    const v1 = c1 < 128 ? B64_LOOKUP[c1] : -1;
    const v2 = c2 === 61 ? 0 : c2 < 128 ? B64_LOOKUP[c2] : -1;
    const v3 = c3 === 61 ? 0 : c3 < 128 ? B64_LOOKUP[c3] : -1;

    if (v0 < 0 || v1 < 0 || v2 < 0 || v3 < 0) return null;

    const triple = (v0 << 18) | (v1 << 12) | (v2 << 6) | v3;
    if (pos < outLen) out[pos++] = (triple >>> 16) & 0xff;
    if (pos < outLen) out[pos++] = (triple >>> 8) & 0xff;
    if (pos < outLen) out[pos++] = triple & 0xff;
  }
  return out;
}

// --- SHA-256 (FIPS 180-4) ---

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

/**
 * Computes lowercase hex SHA-256 digest matching `CryptoES.SHA256(str).toString()`.
 *
 * @param {string} str
 * @returns {string}
 */
export function sha256Hex(str) {
  const msg = utf8ToBytes(String(str ?? ""));
  const bitLen = msg.length * 8;
  const totalLen = ((msg.length + 9 + 63) >> 6) << 6;
  const buf = new Uint8Array(totalLen);
  buf.set(msg);
  buf[msg.length] = 0x80;
  const dv = new DataView(buf.buffer);
  dv.setUint32(totalLen - 8, Math.floor(bitLen / 0x100000000), false);
  dv.setUint32(totalLen - 4, bitLen >>> 0, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;
  const w = new Uint32Array(64);

  for (let off = 0; off < totalLen; off += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = dv.getUint32(off + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const s0 = ((w[i - 15] >>> 7) | (w[i - 15] << 25)) ^ ((w[i - 15] >>> 18) | (w[i - 15] << 14)) ^ (w[i - 15] >>> 3);
      const s1 = ((w[i - 2] >>> 17) | (w[i - 2] << 15)) ^ ((w[i - 2] >>> 19) | (w[i - 2] << 13)) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7].map((v) => v.toString(16).padStart(8, "0")).join("");
}

// --- MD5 (for OpenSSL EVP_BytesToKey used by CryptoES.AES.encrypt) ---

const MD5_S = new Uint8Array([
  7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
  5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
  4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
  6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
]);

const MD5_K = new Uint32Array(64);
for (let i = 0; i < 64; i++) {
  MD5_K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 0x100000000) >>> 0;
}

/**
 * Computes raw 16-byte MD5 digest.
 *
 * @param {Uint8Array} msg
 * @returns {Uint8Array}
 */
function md5Bytes(msg) {
  const bitLen = msg.length * 8;
  const totalLen = ((msg.length + 9 + 63) >> 6) << 6;
  const buf = new Uint8Array(totalLen);
  buf.set(msg);
  buf[msg.length] = 0x80;
  const dv = new DataView(buf.buffer);
  dv.setUint32(totalLen - 8, bitLen >>> 0, true);
  dv.setUint32(totalLen - 4, Math.floor(bitLen / 0x100000000), true);

  let a0 = 0x67452301;
  let b0 = 0xefcdab89;
  let c0 = 0x98badcfe;
  let d0 = 0x10325476;
  const m = new Uint32Array(16);

  for (let off = 0; off < totalLen; off += 64) {
    for (let i = 0; i < 16; i++) {
      m[i] = dv.getUint32(off + i * 4, true);
    }
    let A = a0;
    let B = b0;
    let C = c0;
    let D = d0;
    for (let i = 0; i < 64; i++) {
      let F;
      let g;
      if (i < 16) {
        F = (B & C) | (~B & D);
        g = i;
      } else if (i < 32) {
        F = (D & B) | (~D & C);
        g = (5 * i + 1) & 15;
      } else if (i < 48) {
        F = B ^ C ^ D;
        g = (3 * i + 5) & 15;
      } else {
        F = C ^ (B | ~D);
        g = (7 * i) & 15;
      }
      const sum = (A + F + MD5_K[i] + m[g]) >>> 0;
      const rot = (sum << MD5_S[i]) | (sum >>> (32 - MD5_S[i]));
      A = D;
      D = C;
      C = B;
      B = (B + rot) >>> 0;
    }
    a0 = (a0 + A) >>> 0;
    b0 = (b0 + B) >>> 0;
    c0 = (c0 + C) >>> 0;
    d0 = (d0 + D) >>> 0;
  }

  const out = new Uint8Array(16);
  const outDv = new DataView(out.buffer);
  outDv.setUint32(0, a0, true);
  outDv.setUint32(4, b0, true);
  outDv.setUint32(8, c0, true);
  outDv.setUint32(12, d0, true);
  return out;
}

// --- AES-256-CBC Decryption (OpenSSL / CryptoJS / CryptoES compatible) ---

const AES_SBOX = new Uint8Array([
  0x63, 0x7c, 0x77, 0x7b, 0xf2, 0x6b, 0x6f, 0xc5, 0x30, 0x01, 0x67, 0x2b, 0xfe, 0xd7, 0xab, 0x76,
  0xca, 0x82, 0xc9, 0x7d, 0xfa, 0x59, 0x47, 0xf0, 0xad, 0xd4, 0xa2, 0xaf, 0x9c, 0xa4, 0x72, 0xc0,
  0xb7, 0xfd, 0x93, 0x26, 0x36, 0x3f, 0xf7, 0xcc, 0x34, 0xa5, 0xe5, 0xf1, 0x71, 0xd8, 0x31, 0x15,
  0x04, 0xc7, 0x23, 0xc3, 0x18, 0x96, 0x05, 0x9a, 0x07, 0x12, 0x80, 0xe2, 0xeb, 0x27, 0xb2, 0x75,
  0x09, 0x83, 0x2c, 0x1a, 0x1b, 0x6e, 0x5a, 0xa0, 0x52, 0x3b, 0xd6, 0xb3, 0x29, 0xe3, 0x2f, 0x84,
  0x53, 0xd1, 0x00, 0xed, 0x20, 0xfc, 0xb1, 0x5b, 0x6a, 0xcb, 0xbe, 0x39, 0x4a, 0x4c, 0x58, 0xcf,
  0xd0, 0xef, 0xaa, 0xfb, 0x43, 0x4d, 0x33, 0x85, 0x45, 0xf9, 0x02, 0x7f, 0x50, 0x3c, 0x9f, 0xa8,
  0x51, 0xa3, 0x40, 0x8f, 0x92, 0x9d, 0x38, 0xf5, 0xbc, 0xb6, 0xda, 0x21, 0x10, 0xff, 0xf3, 0xd2,
  0xcd, 0x0c, 0x13, 0xec, 0x5f, 0x97, 0x44, 0x17, 0xc4, 0xa7, 0x7e, 0x3d, 0x64, 0x5d, 0x19, 0x73,
  0x60, 0x81, 0x4f, 0xdc, 0x22, 0x2a, 0x90, 0x88, 0x46, 0xee, 0xb8, 0x14, 0xde, 0x5e, 0x0b, 0xdb,
  0xe0, 0x32, 0x3a, 0x0a, 0x49, 0x06, 0x24, 0x5c, 0xc2, 0xd3, 0xac, 0x62, 0x91, 0x95, 0xe4, 0x79,
  0xe7, 0xc8, 0x37, 0x6d, 0x8d, 0xd5, 0x4e, 0xa9, 0x6c, 0x56, 0xf4, 0xea, 0x65, 0x7a, 0xae, 0x08,
  0xba, 0x78, 0x25, 0x2e, 0x1c, 0xa6, 0xb4, 0xc6, 0xe8, 0xdd, 0x74, 0x1f, 0x4b, 0xbd, 0x8b, 0x8a,
  0x70, 0x3e, 0xb5, 0x66, 0x48, 0x03, 0xf6, 0x0e, 0x61, 0x35, 0x57, 0xb9, 0x86, 0xc1, 0x1d, 0x9e,
  0xe1, 0xf8, 0x98, 0x11, 0x69, 0xd9, 0x8e, 0x94, 0x9b, 0x1e, 0x87, 0xe9, 0xce, 0x55, 0x28, 0xdf,
  0x8c, 0xa1, 0x89, 0x0d, 0xbf, 0xe6, 0x42, 0x68, 0x41, 0x99, 0x2d, 0x0f, 0xb0, 0x54, 0xbb, 0x16,
]);

const AES_INV_SBOX = new Uint8Array(256);
for (let i = 0; i < 256; i++) {
  AES_INV_SBOX[AES_SBOX[i]] = i;
}

const AES_RCON = new Uint8Array([0x01, 0x02, 0x04, 0x08, 0x10, 0x20, 0x40, 0x80]);

function gfMul(a, b) {
  let p = 0;
  let aa = a;
  let bb = b;
  for (let i = 0; i < 8; i++) {
    if (bb & 1) p ^= aa;
    const hi = aa & 0x80;
    aa = (aa << 1) & 0xff;
    if (hi) aa ^= 0x1b;
    bb >>>= 1;
  }
  return p;
}

function expandAes256Key(key) {
  const rk = new Uint8Array(240);
  rk.set(key);
  let bytes = 32;
  let rconIdx = 0;
  const temp = new Uint8Array(4);
  while (bytes < 240) {
    for (let i = 0; i < 4; i++) temp[i] = rk[bytes - 4 + i];
    if (bytes % 32 === 0) {
      const t = temp[0];
      temp[0] = AES_SBOX[temp[1]] ^ AES_RCON[rconIdx++];
      temp[1] = AES_SBOX[temp[2]];
      temp[2] = AES_SBOX[temp[3]];
      temp[3] = AES_SBOX[t];
    } else if (bytes % 32 === 16) {
      for (let i = 0; i < 4; i++) temp[i] = AES_SBOX[temp[i]];
    }
    for (let i = 0; i < 4; i++) {
      rk[bytes] = rk[bytes - 32] ^ temp[i];
      bytes += 1;
    }
  }
  return rk;
}

function aes256DecryptBlock(block, rk) {
  const s = new Uint8Array(block);
  const addRoundKey = (round) => {
    const base = round * 16;
    for (let i = 0; i < 16; i++) s[i] ^= rk[base + i];
  };

  addRoundKey(14);
  for (let round = 13; round >= 0; round--) {
    // InvShiftRows
    let t = s[13];
    s[13] = s[9];
    s[9] = s[5];
    s[5] = s[1];
    s[1] = t;

    t = s[2];
    s[2] = s[10];
    s[10] = t;
    t = s[6];
    s[6] = s[14];
    s[14] = t;

    t = s[3];
    s[3] = s[7];
    s[7] = s[11];
    s[11] = s[15];
    s[15] = t;

    // InvSubBytes
    for (let i = 0; i < 16; i++) s[i] = AES_INV_SBOX[s[i]];

    addRoundKey(round);

    if (round > 0) {
      // InvMixColumns
      for (let c = 0; c < 4; c++) {
        const i = c * 4;
        const s0 = s[i];
        const s1 = s[i + 1];
        const s2 = s[i + 2];
        const s3 = s[i + 3];
        s[i] = gfMul(s0, 14) ^ gfMul(s1, 11) ^ gfMul(s2, 13) ^ gfMul(s3, 9);
        s[i + 1] = gfMul(s0, 9) ^ gfMul(s1, 14) ^ gfMul(s2, 11) ^ gfMul(s3, 13);
        s[i + 2] = gfMul(s0, 13) ^ gfMul(s1, 9) ^ gfMul(s2, 14) ^ gfMul(s3, 11);
        s[i + 3] = gfMul(s0, 11) ^ gfMul(s1, 13) ^ gfMul(s2, 9) ^ gfMul(s3, 14);
      }
    }
  }
  return s;
}

/**
 * Decrypts a CryptoJS / CryptoES OpenSSL-formatted AES-256-CBC Base64 ciphertext
 * (`"Salted__" + 8-byte salt + ciphertext`) using the given passphrase.
 *
 * @param {string} base64Ciphertext
 * @param {string} passphrase
 * @returns {string | null}
 */
export function decryptCryptoJsAes(base64Ciphertext, passphrase) {
  const raw = base64ToBytes(base64Ciphertext);
  if (!raw || raw.length < 32) return null;

  // Verify "Salted__" magic header (0x53 0x61 0x6c 0x74 0x65 0x64 0x5f 0x5f)
  if (
    raw[0] !== 0x53 ||
    raw[1] !== 0x61 ||
    raw[2] !== 0x6c ||
    raw[3] !== 0x74 ||
    raw[4] !== 0x65 ||
    raw[5] !== 0x64 ||
    raw[6] !== 0x5f ||
    raw[7] !== 0x5f
  ) {
    return null;
  }

  const salt = raw.subarray(8, 16);
  const ciphertext = raw.subarray(16);
  if (ciphertext.length === 0 || ciphertext.length % 16 !== 0) return null;

  // OpenSSL EVP_BytesToKey (MD5, 1 iteration) -> 32-byte key + 16-byte IV = 48 bytes
  const passBytes = utf8ToBytes(passphrase);
  const derived = new Uint8Array(48);
  let prev = new Uint8Array(0);
  let filled = 0;
  while (filled < 48) {
    const input = new Uint8Array(prev.length + passBytes.length + salt.length);
    input.set(prev, 0);
    input.set(passBytes, prev.length);
    input.set(salt, prev.length + passBytes.length);
    prev = md5Bytes(input);
    const take = Math.min(prev.length, 48 - filled);
    derived.set(prev.subarray(0, take), filled);
    filled += take;
  }

  const key = derived.subarray(0, 32);
  const iv = derived.subarray(32, 48);
  const rk = expandAes256Key(key);

  const plain = new Uint8Array(ciphertext.length);
  let prevBlock = iv;
  for (let off = 0; off < ciphertext.length; off += 16) {
    const block = ciphertext.subarray(off, off + 16);
    const dec = aes256DecryptBlock(block, rk);
    for (let i = 0; i < 16; i++) {
      plain[off + i] = dec[i] ^ prevBlock[i];
    }
    prevBlock = block;
  }

  // Validate PKCS7 padding
  const padLen = plain[plain.length - 1];
  if (padLen < 1 || padLen > 16 || padLen > plain.length) return null;
  for (let i = plain.length - padLen; i < plain.length; i++) {
    if (plain[i] !== padLen) return null;
  }

  return bytesToUtf8(plain.subarray(0, plain.length - padLen));
}

// --- Paradox LZW Decompression & Entry Parsing ---

export const MAX_LZW_DECOMPRESSED_CHARS = 512000;

/**
 * Decompresses Paradox AntiCheat's `LZCompressor` integer-code JSON array,
 * enforcing a hard `512_000`-character output cap to guard against LZW bombs.
 *
 * @param {string} compressedJson
 * @returns {string}
 */
export function decompressParadoxLzw(compressedJson) {
  if (typeof compressedJson !== "string" || compressedJson.length === 0) {
    return "";
  }
  let codes;
  try {
    codes = JSON.parse(compressedJson);
  } catch {
    return "";
  }
  if (!Array.isArray(codes) || codes.length === 0) {
    return "";
  }

  const dictionary = new Array(256);
  for (let i = 0; i < 256; i++) {
    dictionary[i] = String.fromCharCode(i);
  }

  let dictSize = 256;
  const firstCode = codes[0];
  if (typeof firstCode !== "number" || firstCode < 0 || firstCode > 255) {
    return "";
  }
  let w = String.fromCharCode(firstCode);
  let result = w;

  for (let i = 1; i < codes.length; i++) {
    const k = codes[i];
    if (typeof k !== "number" || !Number.isInteger(k) || k < 0) {
      return "";
    }
    let entry;
    if (dictionary[k] !== undefined) {
      entry = dictionary[k];
    } else if (k === dictSize) {
      entry = w + w.charAt(0);
    } else {
      return "";
    }
    if (result.length + entry.length > MAX_LZW_DECOMPRESSED_CHARS) {
      return "";
    }
    result += entry;
    dictionary[dictSize++] = w + entry.charAt(0);
    w = entry;
  }
  return result;
}

/**
 * Reassembles, decompresses (if needed), and parses Paradox `OptimizedDatabase("homes")`
 * chunk strings (`homes/<playerId>/0..N`).
 *
 * @param {string[]} chunks
 * @returns {{ locations?: string[], maxHomes?: number } | null}
 */
export function parseParadoxDbChunks(chunks) {
  if (!Array.isArray(chunks) || chunks.length === 0) {
    return null;
  }
  const joined = chunks.join("").trim();
  if (!joined) {
    return null;
  }

  let jsonText = joined;
  const compressedMatch = PARADOX_COMPRESSED_HEADER.exec(joined);
  if (compressedMatch) {
    jsonText = decompressParadoxLzw(compressedMatch[2]);
    if (!jsonText) {
      return null;
    }
  }

  try {
    const parsed = JSON.parse(jsonText);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const out = Object.create(null);
      if (Object.prototype.hasOwnProperty.call(parsed, "locations") && Array.isArray(parsed.locations)) {
        out.locations = parsed.locations;
      }
      if (Object.prototype.hasOwnProperty.call(parsed, "maxHomes") && typeof parsed.maxHomes === "number") {
        out.maxHomes = parsed.maxHomes;
      }
      return out;
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Sanitizes a Paradox home name into a valid Essentials home name (`^[a-z0-9_-]{1,24}$`).
 *
 * @param {unknown} rawName
 * @returns {string | null}
 */
export function sanitizeParadoxHomeName(rawName) {
  if (typeof rawName !== "string") return null;
  const sanitized = sanitizeDisplayText(rawName, 64);
  if (!sanitized || isReservedObjectKey(sanitized.toLowerCase())) return null;
  const direct = normalizeHomeName(sanitized);
  if (direct) return direct;

  const cleaned = sanitized
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 24);
  if (!cleaned) return null;
  return normalizeHomeName(cleaned);
}

/**
 * Parses a single plaintext Paradox home tag or decrypted database string.
 * Supports:
 *   - `home:<name>:<x>,<y>,<z>:<dimension>`
 *   - `LocationHome:<name> X:<x> Y:<y> Z:<z> Dimension:<dimension>`
 *
 * @param {unknown} rawEntry
 * @returns {{ name: string, location: { x: number, y: number, z: number, dimensionId: string } } | null}
 */
export function parseParadoxHomeEntry(rawEntry) {
  if (typeof rawEntry !== "string") return null;
  const text = sanitizeDisplayText(rawEntry, 256);
  if (!text) return null;

  if (text.startsWith("home:")) {
    const parts = text.split(":");
    if (parts.length < 4) return null;
    const name = sanitizeParadoxHomeName(parts[1]);
    if (!name) return null;
    const coords = parts[2].split(",");
    if (coords.length !== 3) return null;
    const dimRaw = parts.slice(3).join(":");
    const location = sanitizeLocation({
      x: coords[0],
      y: coords[1],
      z: coords[2],
      dimensionId: dimRaw,
    });
    if (!location) return null;
    return { name, location };
  }

  const legacyMatch = PARADOX_LEGACY_TAG_REGEX.exec(text);
  if (legacyMatch) {
    const name = sanitizeParadoxHomeName(legacyMatch[1]);
    if (!name) return null;
    const location = sanitizeLocation({
      x: legacyMatch[2],
      y: legacyMatch[3],
      z: legacyMatch[4],
      dimensionId: legacyMatch[5],
    });
    if (!location) return null;
    return { name, location };
  }

  return null;
}

/**
 * Extracts all valid Paradox AntiCheat homes for a player from both
 * `OptimizedDatabase("homes")` world chunks and legacy player tags.
 *
 * @param {{
 *   playerId: string,
 *   dbChunks?: string[],
 *   playerTags?: string[]
 * }} input
 * @returns {{
 *   homes: Record<string, { x: number, y: number, z: number, dimensionId: string }>,
 *   count: number,
 *   sources: { db: number, tags: number }
 * }}
 */
export function extractParadoxHomes({ playerId, dbChunks = [], playerTags = [] }) {
  const homes = Object.create(null);
  let dbCount = 0;
  let tagCount = 0;

  if (Array.isArray(dbChunks) && dbChunks.length > 0 && typeof playerId === "string" && playerId.length > 0) {
    const dbEntry = parseParadoxDbChunks(dbChunks);
    const locations =
      dbEntry && Object.prototype.hasOwnProperty.call(dbEntry, "locations") && Array.isArray(dbEntry.locations)
        ? dbEntry.locations
        : [];
    if (locations.length > 0) {
      const passphrase = sha256Hex(playerId);
      for (const raw of locations) {
        if (typeof raw !== "string" || raw.trim().length === 0) continue;
        // Support both CryptoES AES encrypted entries and unencrypted fallback strings
        const plain = raw.startsWith("home:") ? raw : decryptCryptoJsAes(raw, passphrase);
        if (!plain) continue;
        const parsed = parseParadoxHomeEntry(plain);
        if (parsed && !Object.prototype.hasOwnProperty.call(homes, parsed.name)) {
          homes[parsed.name] = parsed.location;
          dbCount += 1;
        }
      }
    }
  }

  if (Array.isArray(playerTags) && playerTags.length > 0) {
    for (const tag of playerTags) {
      const parsed = parseParadoxHomeEntry(tag);
      if (parsed && !Object.prototype.hasOwnProperty.call(homes, parsed.name)) {
        homes[parsed.name] = parsed.location;
        tagCount += 1;
      }
    }
  }

  return {
    homes,
    count: dbCount + tagCount,
    sources: { db: dbCount, tags: tagCount },
  };
}

/**
 * Merges extracted Paradox homes into a player's existing homes without dropping
 * colliding names: collisions are preserved deterministically under `<name>_px`,
 * `<name>_px1`, `<name>_px2`, ... (clipped to the 24-char home name limit).
 *
 * @param {Record<string, { x: number, y: number, z: number, dimensionId: string }>} existingHomes
 * @param {Record<string, { x: number, y: number, z: number, dimensionId: string }>} paradoxHomes
 * @returns {{
 *   homes: Record<string, { x: number, y: number, z: number, dimensionId: string }>,
 *   added: string[],
 *   renamed: Array<{ from: string, to: string }>
 * }}
 */
export function mergeParadoxHomesWithCollision(existingHomes, paradoxHomes) {
  const nextHomes = Object.create(null);
  if (existingHomes && typeof existingHomes === "object" && !Array.isArray(existingHomes)) {
    for (const [rawKey, rawLoc] of Object.entries(existingHomes)) {
      const cleanName = normalizeHomeName(rawKey);
      const cleanLoc = sanitizeLocation(rawLoc);
      if (cleanName && cleanLoc) {
        nextHomes[cleanName] = cleanLoc;
      }
    }
  }
  const added = [];
  const renamed = [];

  if (!paradoxHomes || typeof paradoxHomes !== "object") {
    return { homes: nextHomes, added, renamed };
  }

  for (const rawName of Object.keys(paradoxHomes).sort()) {
    const baseName = normalizeHomeName(rawName);
    const cleanLoc = sanitizeLocation(paradoxHomes[rawName]);
    if (!baseName || !cleanLoc) {
      continue;
    }

    if (!Object.prototype.hasOwnProperty.call(nextHomes, baseName)) {
      nextHomes[baseName] = cleanLoc;
      added.push(baseName);
      continue;
    }

    let targetName = null;
    for (let idx = 0; idx < 1000; idx++) {
      const suffix = idx === 0 ? "_px" : `_px${idx}`;
      const prefixMax = Math.max(1, 24 - suffix.length);
      const candidate = normalizeHomeName(`${baseName.slice(0, prefixMax)}${suffix}`);
      if (candidate && !Object.prototype.hasOwnProperty.call(nextHomes, candidate)) {
        targetName = candidate;
        break;
      }
    }

    if (targetName) {
      nextHomes[targetName] = cleanLoc;
      added.push(targetName);
      renamed.push({ from: baseName, to: targetName });
    }
  }

  return { homes: nextHomes, added, renamed };
}

