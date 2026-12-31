import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  cleanPlayerQuery,
  resolveOnlinePlayer,
} from "../../packs/essentials/bp/scripts/logic/playerLookup.js";

describe("essentials/playerLookup", () => {
  const players = [
    { id: "1", name: "Steve" },
    { id: "2", name: "Alex" },
    { id: "3", name: "AlexPrime" },
    { id: "4", name: "Cool Builder" },
    { id: "5", name: "ShadowWolf" },
  ];

  it("normalizes whitespace, quotes, and leading @ variants", () => {
    assert.equal(cleanPlayerQuery("  Steve  "), "Steve");
    assert.equal(cleanPlayerQuery("@Steve"), "Steve");
    assert.equal(cleanPlayerQuery('"Cool Builder"'), "Cool Builder");
    assert.equal(cleanPlayerQuery("'Cool Builder'"), "Cool Builder");
    assert.equal(cleanPlayerQuery('"@Cool Builder"'), "Cool Builder");
    assert.equal(cleanPlayerQuery('@"Cool Builder"'), "Cool Builder");
    assert.equal(cleanPlayerQuery("@'Cool Builder'"), "Cool Builder");
    assert.equal(cleanPlayerQuery("   "), "");
    assert.equal(cleanPlayerQuery(null), "");
  });

  it("resolves exact, case-insensitive, @username, and quoted space names", () => {
    assert.equal(resolveOnlinePlayer("Steve", players).player.id, "1");
    assert.equal(resolveOnlinePlayer("steve", players).player.id, "1");
    assert.equal(resolveOnlinePlayer("@steve", players).player.id, "1");
    assert.equal(resolveOnlinePlayer('"Cool Builder"', players).player.id, "4");
    assert.equal(resolveOnlinePlayer('"@Cool Builder"', players).player.id, "4");
    assert.equal(resolveOnlinePlayer('@"Cool Builder"', players).player.id, "4");
  });

  it("prefers exact match over prefix match", () => {
    const res = resolveOnlinePlayer("alex", players);
    assert.equal(res.ok, true);
    assert.equal(res.player.id, "2");
  });

  it("resolves unique prefix and rejects ambiguous prefix", () => {
    const unique = resolveOnlinePlayer("sha", players);
    assert.equal(unique.ok, true);
    assert.equal(unique.player.id, "5");

    const ambig = resolveOnlinePlayer("al", players);
    assert.equal(ambig.ok, false);
    assert.equal(ambig.reason, "ambiguous");
    assert.deepEqual(ambig.matches, ["Alex", "AlexPrime"]);
  });

  it("resolves unique substring (min 2 chars) and ignores 1-char non-prefix", () => {
    const sub = resolveOnlinePlayer("Wolf", players);
    assert.equal(sub.ok, true);
    assert.equal(sub.player.id, "5");

    const oneChar = resolveOnlinePlayer("w", players);
    assert.equal(oneChar.ok, false);
    assert.equal(oneChar.reason, "not_found");
  });

  it("handles self-exclusion cleanly", () => {
    const selfExact = resolveOnlinePlayer("Steve", players, "Steve");
    assert.equal(selfExact.ok, false);
    assert.equal(selfExact.reason, "self");

    const selfCi = resolveOnlinePlayer("@steve", players, "Steve");
    assert.equal(selfCi.ok, false);
    assert.equal(selfCi.reason, "self");

    // When Alex is excluded, "al" uniquely resolves to AlexPrime
    const prefixExcludesSelf = resolveOnlinePlayer("al", players, "Alex");
    assert.equal(prefixExcludesSelf.ok, true);
    assert.equal(prefixExcludesSelf.player.id, "3");
  });

  it("handles empty and not_found inputs", () => {
    assert.deepEqual(resolveOnlinePlayer("", players), {
      ok: false,
      reason: "empty",
      matches: [],
    });
    assert.deepEqual(resolveOnlinePlayer("NobodyHere", players), {
      ok: false,
      reason: "not_found",
      matches: [],
    });
  });
});
