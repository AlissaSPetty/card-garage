import { describe, expect, it } from "vitest";
import {
  applyNameTokenRewrites,
  buildAliasIndex,
  expandAliases,
  nameSearchTokenSpans,
  MAX_NAME_SEARCH_TIER,
  MAX_NAME_SEARCH_TOKENS,
  NAME_SEARCH_TIERS,
  ilikeContainsPattern,
  nameSearchFilterForTier,
  nameSearchPatterns,
  nameSearchTierCanEscalate,
  nameSearchTokens,
  buildRarityIndex,
  matchRarityValues,
  mergeRescueRewrites,
  routeRarityTokens,
  unitsFromSpans,
  EMPTY_RARITY_INDEX,
} from "./cardNameSearch";

/**
 * The catalog's punctuation and word order used to be a precondition for
 * finding anything: one `ilike '%<whole query>%'` meant "mr mime" (catalog:
 * "Mr. Mime") and "elite trainer box surging" both returned zero rows. These
 * cases pin the tokenizer and the per-token pattern shape that replaced it.
 */

describe("nameSearchTokens", () => {
  it("splits on punctuation, so the user need not type it", () => {
    expect(nameSearchTokens("mr. mime")).toEqual(["mr", "mime"]);
    expect(nameSearchTokens("Ho-Oh")).toEqual(["ho", "oh"]);
    expect(nameSearchTokens("Type: Null")).toEqual(["type", "null"]);
    expect(nameSearchTokens("Iono's Bellibolt")).toEqual(["iono", "s", "bellibolt"]);
  });

  it("collapses runs of separators and trims the edges", () => {
    expect(nameSearchTokens("  charizard   ex  ")).toEqual(["charizard", "ex"]);
    expect(nameSearchTokens("--porygon--z--")).toEqual(["porygon", "z"]);
  });

  it("keeps digits, which are part of names like 'Type: Null' sets and 151", () => {
    expect(nameSearchTokens("pikachu 151")).toEqual(["pikachu", "151"]);
  });

  it("returns nothing for empty, whitespace-only or punctuation-only input", () => {
    expect(nameSearchTokens("")).toEqual([]);
    expect(nameSearchTokens("   ")).toEqual([]);
    expect(nameSearchTokens("%%% --- ...")).toEqual([]);
  });

  it("keeps the FIRST MAX_NAME_SEARCH_TOKENS, bounding the query string", () => {
    const many = "a b c d e f g h i j k";
    expect(nameSearchTokens(many)).toHaveLength(MAX_NAME_SEARCH_TOKENS);
    expect(nameSearchTokens(many)[0]).toBe("a");
    expect(nameSearchTokens(many).at(-1)).toBe("h");
  });
});

describe("nameSearchPatterns", () => {
  it("returns null when there is nothing to search on", () => {
    expect(nameSearchPatterns("")).toBeNull();
    expect(nameSearchPatterns("   ")).toBeNull();
    expect(nameSearchPatterns("!!!")).toBeNull();
  });

  it("leaves the LAST token as a prefix — the user may still be typing it", () => {
    // "chari" must keep matching Charizard; a bounded last token would drop
    // every result on the keystroke before the word is finished.
    expect(nameSearchPatterns("chari")).toEqual(["\\ychari"]);
    expect(nameSearchPatterns("charizard ex")).toEqual(["\\ycharizard", "\\yex"]);
  });

  it("bounds an EARLIER token of one or two characters", () => {
    // "ho" as a prefix matches Honchkrow/Hoppip/Hoothoot; the user has moved
    // past that word, so it has to be a whole word. "oh" is last, so it stays
    // a prefix and still matches "Ho-Oh".
    expect(nameSearchPatterns("ho oh")).toEqual(["\\yho\\y", "\\yoh"]);
    expect(nameSearchPatterns("mr mime")).toEqual(["\\ymr\\y", "\\ymime"]);
    expect(nameSearchPatterns("porygon z")).toEqual(["\\yporygon", "\\yz"]);
  });

  it("leaves a longer earlier token as a prefix", () => {
    expect(nameSearchPatterns("elite trainer box surging")).toEqual([
      "\\yelite",
      "\\ytrainer",
      "\\ybox",
      "\\ysurging",
    ]);
    expect(nameSearchPatterns("pika vmax")).toEqual(["\\ypika", "\\yvmax"]);
  });

  it("emits one pattern per token, capped at MAX_NAME_SEARCH_TOKENS", () => {
    expect(nameSearchPatterns("a b c d e f g h i j k")).toHaveLength(MAX_NAME_SEARCH_TOKENS);
  });

  it("emits ONLY \\y and alphanumerics, so no regex escaping is needed", () => {
    // Load-bearing: tokens are [A-Za-z0-9]+ by construction, which is why
    // nameSearchPatterns performs no escaping. If a token could ever carry a
    // metacharacter this would be a regex-injection surface — this assertion
    // is the tripwire for that change.
    const hostile = "charizard%_\\ (ex) [staff] .*+?|^$ {2,} 'quote' \"dq\" ; -- /**/";
    const patterns = nameSearchPatterns(hostile);
    expect(patterns).not.toBeNull();
    for (const pat of patterns as string[]) {
      expect(pat).toMatch(/^\\y[A-Za-z0-9]+(\\y)?$/);
    }
  });
});

/**
 * The relaxation ladder (phase 3). Tier 0 is the ONLY reason the phase-1
 * widening is acceptable: a query that matches as a phrase gets the
 * pre-phase-1 filter back, byte for byte. The acceptance table these tiers
 * were measured against is executable in
 * __tests__/integration/searchTierLadder.integration.test.ts.
 */
describe("nameSearchFilterForTier", () => {
  it("tier 0 is EXACTLY the pre-phase-1 contains pattern", () => {
    expect(nameSearchFilterForTier("mew ex", 0)).toEqual({ kind: "phrase", pattern: "%mew ex%" });
    // Not "equivalent to" — the same function the grid used before the
    // tokenizer landed, and still uses for card_number.
    expect(nameSearchFilterForTier("Mr. Mime", 0)).toEqual({
      kind: "phrase",
      pattern: ilikeContainsPattern("Mr. Mime"),
    });
  });

  it("tier 1 bounds EVERY token, including the last", () => {
    expect(nameSearchFilterForTier("mr mime", 1)).toEqual({
      kind: "patterns",
      patterns: ["\\ymr\\y", "\\ymime\\y"],
    });
    expect(nameSearchFilterForTier("chari", 1)).toEqual({
      kind: "patterns",
      patterns: ["\\ychari\\y"],
    });
  });

  it("tier 2 is phase 1's variant B, unchanged", () => {
    for (const q of ["mr mime", "ho oh", "chari", "pika vmax", "elite trainer box surging"]) {
      expect(nameSearchFilterForTier(q, 2)).toEqual({
        kind: "patterns",
        patterns: nameSearchPatterns(q),
      });
    }
  });

  it("never emits the same filter at tiers 1 and 2, so no probe is wasted", () => {
    // They differ in the LAST token — bounded vs prefix — for every query with
    // tokens. If they could ever coincide the ladder would spend a round trip
    // re-asking a question it just asked.
    for (const q of ["chari", "mr mime", "pikachu vmax", "a bb ccc"]) {
      expect(nameSearchFilterForTier(q, 1)).not.toEqual(nameSearchFilterForTier(q, 2));
    }
  });

  it("returns null at every tier for a query with nothing to search on", () => {
    for (const tier of NAME_SEARCH_TIERS) {
      expect(nameSearchFilterForTier("", tier)).toBeNull();
      expect(nameSearchFilterForTier("   ", tier)).toBeNull();
      // Tier 0 strips LIKE metacharacters rather than escaping them, so a
      // query of nothing but them is "apply no name filter", never "match
      // nothing".
      expect(nameSearchFilterForTier("%%%", tier)).toBeNull();
    }
  });

  it("knows when climbing cannot change the answer", () => {
    // No tokens -> the same (absent) filter at every tier, so the ladder must
    // not spend three round trips proving it.
    expect(nameSearchTierCanEscalate("")).toBe(false);
    expect(nameSearchTierCanEscalate("   ")).toBe(false);
    expect(nameSearchTierCanEscalate("!!!")).toBe(false);
    expect(nameSearchTierCanEscalate("chari")).toBe(true);
  });

  it("exposes the rungs in probe order", () => {
    expect(NAME_SEARCH_TIERS).toEqual([0, 1, 2]);
    expect(MAX_NAME_SEARCH_TIER).toBe(2);
  });
});

/**
 * Token spans + in-place rewriting (phase 4). Rewriting a query has to put the
 * new text back where the old text was, or the user's punctuation is silently
 * discarded — and the rewritten term goes through the omnibox parse and this
 * tokenizer AGAIN, so losing a "." changes how the query is READ.
 */
describe("nameSearchTokenSpans / applyNameTokenRewrites", () => {
  it("locates each token in the source string", () => {
    expect(nameSearchTokenSpans("mr. mime")).toEqual([
      { token: "mr", start: 0, end: 2 },
      { token: "mime", start: 4, end: 8 },
    ]);
  });

  it("honours the same token cap as nameSearchTokens", () => {
    expect(nameSearchTokenSpans("a b c d e f g h i j k")).toHaveLength(MAX_NAME_SEARCH_TOKENS);
  });

  it("rewrites in place, leaving everything else byte-identical", () => {
    const raw = "  Mr. Mime — ETB! ";
    const spans = nameSearchTokenSpans(raw);
    const etb = spans.find((s) => s.token === "etb")!;
    expect(applyNameTokenRewrites(raw, [{ ...etb, text: "elite trainer box" }])).toBe(
      "  Mr. Mime — elite trainer box! ",
    );
  });

  it("is a no-op with no rewrites, and tolerates unsorted input", () => {
    const raw = "alpha beta";
    expect(applyNameTokenRewrites(raw, [])).toBe(raw);
    expect(
      applyNameTokenRewrites(raw, [
        { start: 6, end: 10, text: "two" },
        { start: 0, end: 5, text: "one" },
      ]),
    ).toBe("one two");
  });
});

/**
 * Sealed nomenclature aliases (phase 4). `etb` is not a misspelling — it is an
 * abbreviation, and it shares no trigrams with "elite trainer box", so no
 * amount of fuzzy matching reaches it.
 */
describe("expandAliases", () => {
  const index = buildAliasIndex([
    { alias: "etb", expansion: "elite trainer box" },
    { alias: "bb", expansion: "booster box" },
    { alias: "build and battle", expansion: "build battle" },
    { alias: "battle", expansion: "WRONG" },
  ]);
  const expand = (raw: string) => {
    const e = expandAliases(nameSearchTokenSpans(raw), index);
    return { text: applyNameTokenRewrites(raw, e.rewrites), ...e };
  };

  it("expands an abbreviation in place", () => {
    const e = expand("surging sparks etb");
    expect(e.text).toBe("surging sparks elite trainer box");
    expect(e.changed).toBe(true);
    expect(e.tokens).toEqual(["surging", "sparks", "elite", "trainer", "box"]);
  });

  it("prefers the LONGEST alias, so a multi-word entry beats a single token", () => {
    // "build and battle" must win over the (deliberately wrong) "battle" row.
    expect(expand("scarlet build and battle").text).toBe("scarlet build battle");
  });

  it("keeps the user's punctuation and untouched capitalisation", () => {
    expect(expand("Mr. Mime ETB").text).toBe("Mr. Mime elite trainer box");
  });

  it("expands every occurrence and never re-expands its own output", () => {
    // "box" is produced by the expansion and is not itself an alias; the scan
    // moves past what it consumed, so an expansion can never feed itself.
    const e = expand("etb bb");
    expect(e.text).toBe("elite trainer box booster box");
    expect(e.tokens).toEqual(["elite", "trainer", "box", "booster", "box"]);
  });

  it("reports the tokens no alias consumed — the only ones correction may touch", () => {
    const e = expandAliases(nameSearchTokenSpans("surgng sparks etb"), index);
    expect(e.survivors.map((s) => s.token)).toEqual(["surgng", "sparks"]);
  });

  it("is a no-op when no alias matches", () => {
    const e = expand("charizard ex");
    expect(e.changed).toBe(false);
    expect(e.rewrites).toEqual([]);
    expect(e.text).toBe("charizard ex");
  });

  it("ignores identity and malformed rows rather than emitting a no-op rewrite", () => {
    const junk = buildAliasIndex([
      { alias: "same", expansion: "same" },
      { alias: "", expansion: "x" },
      { alias: "y", expansion: "" },
    ] as never);
    expect(junk.byAlias.size).toBe(0);
    expect(expandAliases(nameSearchTokenSpans("same y"), junk).changed).toBe(false);
  });
});

/**
 * ── RARITY ROUTING (phase 5) ────────────────────────────────────────────────
 *
 * `charizard illustration rare` returns zero rows at every rung because rarity
 * is a COLUMN, not a word in any card name. Routing moves those words to that
 * column instead of dropping them.
 *
 * The vocabulary below is the real catalog's, measured 2026-09-18 (28 distinct
 * singles values; the counts are in the migration header).
 */
const REAL_RARITIES = [
  "Common",
  "Uncommon",
  "Promo",
  "Rare",
  "Ultra Rare",
  "Holo Rare",
  "Secret Rare",
  "Double Rare",
  "Illustration Rare",
  "Shiny Holo Rare",
  "Special Illustration Rare",
  "Classic Collection",
  "Shiny Rare",
  "Hyper Rare",
  "ACE SPEC Rare",
  "Rainbow Rare",
  "Radiant Rare",
  "Prism Rare",
  "Pikachu Rare",
  "Rare BREAK",
  "Unconfirmed",
  "Rare Ace",
  "Shiny Ultra Rare",
  "Futuristic Rare",
  "Amazing Rare",
  "Mega Hyper Rare",
  "Mega Attack Rare",
  "Black White Rare",
];

describe("matchRarityValues", () => {
  const index = buildRarityIndex(REAL_RARITIES);

  it("matches by ALL WORDS PRESENT, so a broader phrase reaches its variants", () => {
    // The operator's explicit requirement: "illustration rare" MUST also match
    // "Special Illustration Rare".
    expect(matchRarityValues(["illustration", "rare"], index)).toEqual([
      "Illustration Rare",
      "Special Illustration Rare",
    ]);
  });

  it("narrows as the typed phrase narrows", () => {
    expect(matchRarityValues(["special", "illustration", "rare"], index)).toEqual([
      "Special Illustration Rare",
    ]);
  });

  it("matches the rest of the measured battery", () => {
    expect(matchRarityValues(["secret", "rare"], index)).toEqual(["Secret Rare"]);
    expect(matchRarityValues(["double", "rare"], index)).toEqual(["Double Rare"]);
    expect(matchRarityValues(["ultra", "rare"], index)).toEqual([
      "Ultra Rare",
      "Shiny Ultra Rare",
    ]);
    expect(matchRarityValues(["hyper", "rare"], index)).toEqual([
      "Hyper Rare",
      "Mega Hyper Rare",
    ]);
    // Tokenized the same way a typed query is, so the catalog's SHOUTED
    // "ACE SPEC Rare" is reachable by a lowercase "ace spec".
    expect(matchRarityValues(["ace", "spec"], index)).toEqual(["ACE SPEC Rare"]);
  });

  it("ignores word order, because the tokenized filter does too", () => {
    expect(matchRarityValues(["rare", "illustration"], index)).toEqual([
      "Illustration Rare",
      "Special Illustration Rare",
    ]);
  });

  it("THE SINGLE-TOKEN GUARD: a lone word must be a COMPLETE rarity value", () => {
    // All-words-present on a bare "rare" would match 23 of the 28 values —
    // a filter that filters nothing, dressed up as one.
    expect(matchRarityValues(["rare"], index)).toEqual(["Rare"]);
    expect(matchRarityValues(["promo"], index)).toEqual(["Promo"]);
    expect(matchRarityValues(["illustration"], index)).toEqual([]);
    expect(matchRarityValues(["shiny"], index)).toEqual([]);
  });

  it("never prefix-matches — a half-typed word is not a rarity", () => {
    expect(matchRarityValues(["rar"], index)).toEqual([]);
    expect(matchRarityValues(["illust", "rare"], index)).toEqual([]);
  });

  it("matches nothing when a word is not a rarity word at all", () => {
    expect(matchRarityValues(["rare", "candy"], index)).toEqual([]);
    expect(matchRarityValues(["charizard"], index)).toEqual([]);
    expect(matchRarityValues([], index)).toEqual([]);
  });

  it("matches nothing against an empty vocabulary (a failed read, or sealed)", () => {
    expect(matchRarityValues(["illustration", "rare"], EMPTY_RARITY_INDEX)).toEqual([]);
  });
});

describe("routeRarityTokens", () => {
  const index = buildRarityIndex(REAL_RARITIES);
  const aliases = buildAliasIndex([
    { alias: "sir", expansion: "special illustration rare" },
  ]);
  const route = (raw: string, withAliases = false) => {
    const spans = nameSearchTokenSpans(raw);
    const expansion = withAliases
      ? expandAliases(spans, aliases)
      : { rewrites: [], units: unitsFromSpans(spans) };
    const r = routeRarityTokens(expansion.units, index);
    return {
      ...r,
      text: applyNameTokenRewrites(raw, mergeRescueRewrites(expansion.rewrites, r.rewrites))
        .replace(/\s+/g, " ")
        .trim(),
    };
  };

  it("THE ACCEPTANCE CASE: routes the rarity and keeps the name", () => {
    const r = route("charizard illustration rare");
    expect(r.rarityValues).toEqual(["Illustration Rare", "Special Illustration Rare"]);
    expect(r.text).toBe("charizard");
    expect(r.remainingTokens).toEqual(["charizard"]);
  });

  it("routes a rarity-only query to an EMPTY name term, which is a real answer", () => {
    const r = route("illustration rare");
    expect(r.rarityValues).toEqual(["Illustration Rare", "Special Illustration Rare"]);
    expect(r.text).toBe("");
  });

  it("takes the LONGEST run, so a narrower phrase is not truncated", () => {
    expect(route("charizard special illustration rare").rarityValues).toEqual([
      "Special Illustration Rare",
    ]);
  });

  it("routes regardless of where in the query the words sit", () => {
    expect(route("secret rare charizard").text).toBe("charizard");
    expect(route("charizard secret rare ex").text).toBe("charizard ex");
  });

  it("⚠️ WOULD route a bare `rare` — which is why the LADDER, not this, is the guard", () => {
    // Rarity words are real card names: there are 58 "Rare Candy" cards, and
    // their rarity is Uncommon/None, so filtering them by `Rare` returns zero.
    // This pure function has no idea — a lone `rare` IS a complete rarity
    // value, so it routes, and the name term becomes "candy".
    const r = route("rare candy");
    expect(r.rarityValues).toEqual(["Rare"]);
    expect(r.text).toBe("candy");
    // THE SAFETY IS THE LADDER, and it costs nothing: `rare candy` matches 58
    // rows at TIER 0, so tier 3 is never reached and this code never runs for
    // it. That is why routing lives at tier 3 and must never be moved earlier
    // or applied as a pre-pass. Proven end-to-end in PokemonDashboard.test.tsx
    // ("never routes a query that already works") and against the real catalog
    // in __tests__/integration/cardSearchRarity.integration.test.ts.
  });

  it("composes with an alias: `sir` expands, then routes as one unit", () => {
    const r = route("charizard sir", true);
    expect(r.rarityValues).toEqual(["Special Illustration Rare"]);
    expect(r.text).toBe("charizard");
  });

  it("offers only un-aliased, un-routed spans to typo correction", () => {
    const r = route("charizrd illustration rare");
    expect(r.survivors.map((s) => s.token)).toEqual(["charizrd"]);
  });

  it("is a no-op against an empty vocabulary, leaving every token in the name", () => {
    const spans = nameSearchTokenSpans("charizard illustration rare");
    const r = routeRarityTokens(unitsFromSpans(spans), EMPTY_RARITY_INDEX);
    expect(r.changed).toBe(false);
    expect(r.rarityValues).toEqual([]);
    expect(r.remainingTokens).toEqual(["charizard", "illustration", "rare"]);
    expect(r.survivors).toHaveLength(3);
  });
});
