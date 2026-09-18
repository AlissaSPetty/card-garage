import { describe, expect, it } from "vitest";
import {
  MAX_NAME_SEARCH_TOKENS,
  nameSearchPatterns,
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
