import { describe, expect, it } from "vitest";
import {
  MAX_NAME_SEARCH_TIER,
  MAX_NAME_SEARCH_TOKENS,
  NAME_SEARCH_TIERS,
  ilikeContainsPattern,
  nameSearchFilterForTier,
  nameSearchPatterns,
  nameSearchTierCanEscalate,
  nameSearchTokens,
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
