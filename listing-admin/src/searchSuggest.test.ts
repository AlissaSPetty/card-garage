import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  applyTokenCorrections,
  correctableTokens,
  fetchSearchSuggestion,
  MIN_CORRECTABLE_TOKEN_LENGTH,
} from "./searchSuggest";

const mockRpc = vi.fn();
vi.mock("./supabaseClient", () => ({
  supabase: {
    rpc: (...args: unknown[]) => mockRpc(...args),
  },
}));

beforeEach(() => {
  mockRpc.mockReset();
});

describe("applyTokenCorrections", () => {
  it("substitutes a corrected word in place", () => {
    expect(applyTokenCorrections("charizrd", new Map([["charizrd", "charizard"]]))).toBe(
      "charizard",
    );
  });

  it("preserves the ORIGINAL separators", () => {
    // The rewritten string goes back through the same omnibox parse and
    // tokenizer, so losing the period/hyphen/apostrophe would change how the
    // query is READ, not just how it is spelled.
    expect(applyTokenCorrections("mr. mine", new Map([["mine", "mime"]]))).toBe("mr. mime");
    expect(applyTokenCorrections("ho-ah", new Map([["ah", "oh"]]))).toBe("ho-oh");
    expect(applyTokenCorrections("ionos bellibolt", new Map([["ionos", "iono"]]))).toBe(
      "iono bellibolt",
    );
    expect(applyTokenCorrections("  charizrd  ex ", new Map([["charizrd", "charizard"]]))).toBe(
      "  charizard  ex ",
    );
  });

  it("leaves the collector number alone while fixing the name", () => {
    expect(
      applyTokenCorrections("charizrd 199/165", new Map([["charizrd", "charizard"]])),
    ).toBe("charizard 199/165");
  });

  it("is a no-op when nothing was corrected", () => {
    const raw = "Mr. Mime 11/68";
    expect(applyTokenCorrections(raw, new Map())).toBe(raw);
    expect(applyTokenCorrections(raw, new Map([["charizard", "charmander"]]))).toBe(raw);
  });

  it("matches case-insensitively but substitutes the dictionary's spelling", () => {
    expect(applyTokenCorrections("Charizrd", new Map([["charizrd", "charizard"]]))).toBe(
      "charizard",
    );
  });

  it("ignores words past the 8-token cap (they are not searched on either)", () => {
    const raw = "a b c d e f g h charizrd";
    expect(applyTokenCorrections(raw, new Map([["charizrd", "charizard"]]))).toBe(raw);
  });
});

describe("correctableTokens", () => {
  it("mirrors the SQL min-length rule", () => {
    expect(MIN_CORRECTABLE_TOKEN_LENGTH).toBe(4);
    // "mew" and "ex" are real catalog words AND too short to correct; sending
    // them would be a round trip for a guaranteed no-op.
    expect(correctableTokens("mew ex")).toEqual([]);
    expect(correctableTokens("charizrd ex")).toEqual(["charizrd"]);
  });

  it("drops anything carrying a digit", () => {
    // Collector numbers and set codes. "Correcting" a printed number to a word
    // is fabrication, not a typo fix.
    expect(correctableTokens("charizrd 199/165")).toEqual(["charizrd"]);
    expect(correctableTokens("blastoice SWSH284")).toEqual(["blastoice"]);
  });

  it("de-duplicates repeated words", () => {
    expect(correctableTokens("charizrd charizrd")).toEqual(["charizrd"]);
  });

  it("tokenizes on punctuation the same way the search does", () => {
    expect(correctableTokens("mr. mine")).toEqual(["mine"]);
  });
});

describe("fetchSearchSuggestion", () => {
  it("returns the rebuilt query when the dictionary corrects a word", async () => {
    mockRpc.mockResolvedValue({
      data: [{ original: "charizrd", suggestion: "charizard" }],
      error: null,
    });

    await expect(fetchSearchSuggestion("Charizrd 199/165")).resolves.toEqual({
      original: "Charizrd 199/165",
      corrected: "charizard 199/165",
    });
    expect(mockRpc).toHaveBeenCalledWith("suggest_search_tokens", { p_tokens: ["charizrd"] });
  });

  it("returns null when the dictionary corrects nothing", async () => {
    mockRpc.mockResolvedValue({ data: [], error: null });
    await expect(fetchSearchSuggestion("charizard")).resolves.toBeNull();
  });

  it("never calls the RPC when there is nothing correctable", async () => {
    await expect(fetchSearchSuggestion("mew ex")).resolves.toBeNull();
    await expect(fetchSearchSuggestion("   ")).resolves.toBeNull();
    expect(mockRpc).not.toHaveBeenCalled();
  });

  it("ignores a correction that is the same word", async () => {
    mockRpc.mockResolvedValue({
      data: [{ original: "charizard", suggestion: "Charizard" }],
      error: null,
    });
    await expect(fetchSearchSuggestion("charizard")).resolves.toBeNull();
  });

  it("swallows an RPC failure — a suggestion is a courtesy on an already-failed search", async () => {
    mockRpc.mockResolvedValue({ data: null, error: { message: "boom" } });
    await expect(fetchSearchSuggestion("charizrd")).resolves.toBeNull();

    mockRpc.mockRejectedValue(new Error("network"));
    await expect(fetchSearchSuggestion("charizrd")).resolves.toBeNull();
  });
});
