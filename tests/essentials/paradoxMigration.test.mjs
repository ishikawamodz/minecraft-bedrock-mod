import assert from "node:assert/strict";
import crypto from "node:crypto";
import { describe, it } from "node:test";
import { NETHER_ID, OVERWORLD_ID, THE_END_ID } from "../../packs/essentials/bp/scripts/logic/homeLogic.js";
import {
  MAX_LZW_DECOMPRESSED_CHARS,
  decryptCryptoJsAes,
  decompressParadoxLzw,
  extractParadoxHomes,
  mergeParadoxHomesWithCollision,
  parseParadoxDbChunks,
  parseParadoxHomeEntry,
  sanitizeParadoxHomeName,
  sha256Hex,
} from "../../packs/essentials/bp/scripts/logic/paradoxMigration.js";

/**
 * Reference OpenSSL / CryptoJS / CryptoES AES-256-CBC encryptor using Node's `node:crypto`
 * to verify byte-for-byte interoperability with our zero-dependency decryptor.
 */
function encryptCryptoJsCompatible(plaintext, passphrase, saltHex = "0102030405060708") {
  const salt = Buffer.from(saltHex, "hex");
  const passBuf = Buffer.from(passphrase, "utf8");
  const chunks = [];
  let prev = Buffer.alloc(0);
  let total = 0;
  while (total < 48) {
    prev = crypto.createHash("md5").update(Buffer.concat([prev, passBuf, salt])).digest();
    chunks.push(prev);
    total += prev.length;
  }
  const derived = Buffer.concat(chunks);
  const key = derived.subarray(0, 32);
  const iv = derived.subarray(32, 48);
  const cipher = crypto.createCipheriv("aes-256-cbc", key, iv);
  const enc = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return Buffer.concat([Buffer.from("Salted__", "ascii"), salt, enc]).toString("base64");
}

/**
 * Reference Paradox `LZCompressor.compress` for round-trip decompression testing.
 */
function compressParadoxLzw(uncompressed) {
  let dictSize = 256;
  const dict = Object.create(null);
  for (let i = 0; i < 256; i++) {
    dict[String.fromCharCode(i)] = i;
  }
  let w = "";
  const result = [];
  for (let i = 0; i < uncompressed.length; i++) {
    const c = uncompressed.charAt(i);
    const wc = w + c;
    if (dict[wc] !== undefined) {
      w = wc;
    } else {
      result.push(dict[w]);
      dict[wc] = dictSize++;
      w = c;
    }
  }
  if (w !== "") result.push(dict[w]);
  return JSON.stringify(result);
}

describe("essentials/paradoxMigration", () => {
  it("computes SHA-256 hex identical to Node crypto", () => {
    for (const input of ["", "-4294967295", "player-id-12345", "a".repeat(120)]) {
      const expected = crypto.createHash("sha256").update(input, "utf8").digest("hex");
      assert.equal(sha256Hex(input), expected);
    }
  });

  it("decrypts real OpenSSL / CryptoES AES-256-CBC ciphertexts and rejects wrong keys", () => {
    const playerId = "-4294967295";
    const key = sha256Hex(playerId);
    const plain = "home:main_base:123.45,64.00,-89.75:overworld";
    const cipher = encryptCryptoJsCompatible(plain, key);

    assert.equal(decryptCryptoJsAes(cipher, key), plain);
    assert.equal(decryptCryptoJsAes(cipher, sha256Hex("wrong-player")), null);
    assert.equal(decryptCryptoJsAes("not-base64!!!", key), null);
  });

  it("decompresses Paradox LZW payloads and parses raw & compressed OptimizedDatabase chunks", () => {
    const sampleObj = {
      locations: ["home:base:10,64,-20:overworld", "home:nether:5,120,8:nether"],
      maxHomes: 5,
    };
    const json = JSON.stringify(sampleObj);
    const compressed = compressParadoxLzw(json);
    assert.equal(decompressParadoxLzw(compressed), json);

    // Compressed with Paradox `\x02:<chunks>:` header split across 2 chunks
    const framed = `\u0002:2:${compressed}`;
    const mid = Math.floor(framed.length / 2);
    const parsedCompressed = parseParadoxDbChunks([framed.slice(0, mid), framed.slice(mid)]);
    assert.equal(Object.getPrototypeOf(parsedCompressed), null);
    assert.deepEqual({ ...parsedCompressed }, sampleObj);

    // Raw JSON chunk
    const parsedRaw = parseParadoxDbChunks([json]);
    assert.equal(Object.getPrototypeOf(parsedRaw), null);
    assert.deepEqual({ ...parsedRaw }, sampleObj);
    assert.equal(parseParadoxDbChunks([]), null);
  });

  it("strips NUL/BiDi characters and blocks prototype-pollution keys during Paradox migration", () => {
    assert.equal(sanitizeParadoxHomeName("base\u0000\u202e"), "base");
    assert.equal(sanitizeParadoxHomeName("__proto__"), null);
    assert.equal(sanitizeParadoxHomeName("constructor"), null);

    const parsedEntry = parseParadoxHomeEntry("home:sky\u202ebase\u0000:10,80,-5:overworld");
    assert.deepEqual(parsedEntry, {
      name: "skybase",
      location: { x: 10, y: 80, z: -5, dimensionId: OVERWORLD_ID },
    });

    const poisonedExisting = JSON.parse(
      '{"__proto__":{"x":1,"y":2,"z":3,"dimensionId":"minecraft:overworld"},"base":{"x":5,"y":64,"z":5,"dimensionId":"minecraft:overworld"}}',
    );
    const merged = mergeParadoxHomesWithCollision(poisonedExisting, {
      base: { x: 9, y: 70, z: 9, dimensionId: OVERWORLD_ID },
    });
    assert.equal(Object.getPrototypeOf(merged.homes), null);
    assert.equal(Object.prototype.hasOwnProperty.call(merged.homes, "__proto__"), false);
    assert.ok(merged.homes.base);
    assert.ok(merged.homes.base_px);
  });

  it("parses Paradox rewrite strings, legacy LocationHome tags, and sanitizes spaced names", () => {
    assert.equal(sanitizeParadoxHomeName("My Main Base!"), "my_main_base");
    assert.equal(sanitizeParadoxHomeName("!!!"), null);

    const p1 = parseParadoxHomeEntry("home:My Base:10.5,64,-20.25:the_end");
    assert.deepEqual(p1, {
      name: "my_base",
      location: { x: 10.5, y: 64, z: -20.25, dimensionId: THE_END_ID },
    });

    const p2 = parseParadoxHomeEntry("LocationHome:Nether Hub X:-12.5 Y:120 Z:44.25 Dimension:nether");
    assert.deepEqual(p2, {
      name: "nether_hub",
      location: { x: -12.5, y: 120, z: 44.25, dimensionId: NETHER_ID },
    });

    assert.equal(parseParadoxHomeEntry("random_unrelated_tag"), null);
  });

  it("extracts encrypted Paradox DB homes and legacy player tags together cleanly", () => {
    const playerId = "-100020003";
    const passphrase = sha256Hex(playerId);
    const enc1 = encryptCryptoJsCompatible("home:Castle:100.25,70,-50.5:overworld", passphrase, "aabbccddeeff0011");
    const enc2 = encryptCryptoJsCompatible("home:Blaze Farm:-12,65,30:nether", passphrase, "1122334455667788");
    const dbJson = JSON.stringify({ locations: [enc1, enc2], maxHomes: 10 });
    const compressedPayload = `\u0002:1:${compressParadoxLzw(dbJson)}`;

    const res = extractParadoxHomes({
      playerId,
      dbChunks: [compressedPayload],
      playerTags: [
        "LocationHome:End XP X:250 Y:48 Z:-100 Dimension:the_end",
        "home:castle:999,99,999:overworld", // duplicate of DB "castle" -> DB takes precedence
        "unrelated_tag",
      ],
    });

    assert.equal(res.count, 3);
    assert.deepEqual(res.sources, { db: 2, tags: 1 });
    assert.deepEqual(res.homes.castle, { x: 100.25, y: 70, z: -50.5, dimensionId: OVERWORLD_ID });
    assert.deepEqual(res.homes.blaze_farm, { x: -12, y: 65, z: 30, dimensionId: NETHER_ID });
    assert.deepEqual(res.homes.end_xp, { x: 250, y: 48, z: -100, dimensionId: THE_END_ID });
  });

  it("rejects LZW payloads that expand past the 512,000-character safety cap", () => {
    assert.equal(MAX_LZW_DECOMPRESSED_CHARS, 512000);
    // Repeated single-char LZW bomb: each code doubles/grows output quadratically
    const bomb = compressParadoxLzw("A".repeat(MAX_LZW_DECOMPRESSED_CHARS + 100));
    assert.equal(decompressParadoxLzw(bomb), "");
  });

  it("preserves colliding Paradox homes under _px / _px1 suffixes within 24-char limit", () => {
    const existing = {
      base: { x: 1, y: 64, z: 1, dimensionId: OVERWORLD_ID },
      base_px: { x: 2, y: 64, z: 2, dimensionId: OVERWORLD_ID },
      ["x".repeat(24)]: { x: 3, y: 64, z: 3, dimensionId: OVERWORLD_ID },
    };
    const paradox = {
      base: { x: 99, y: 70, z: 99, dimensionId: NETHER_ID },
      fresh: { x: 50, y: 64, z: 50, dimensionId: OVERWORLD_ID },
      ["x".repeat(24)]: { x: 88, y: 64, z: 88, dimensionId: THE_END_ID },
    };

    const merged = mergeParadoxHomesWithCollision(existing, paradox);
    // Existing homes untouched
    assert.equal(merged.homes.base.x, 1);
    assert.equal(merged.homes.base_px.x, 2);
    // Colliding "base" -> "base_px1" (since "base_px" already existed)
    assert.equal(merged.homes.base_px1.x, 99);
    // Non-colliding "fresh" kept as "fresh"
    assert.equal(merged.homes.fresh.x, 50);
    // 24-char collision clipped cleanly to 24 chars ending in "_px"
    const clippedKey = `${"x".repeat(21)}_px`;
    assert.equal(clippedKey.length, 24);
    assert.equal(merged.homes[clippedKey].x, 88);
    assert.equal(merged.renamed.length, 2);
  });
});
