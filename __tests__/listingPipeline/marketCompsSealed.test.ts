import {
  canonicalSealedRssTitle,
  ebaySealedSearchQuery,
  isSealedProduct,
  stripBracketQualifiers,
} from "../../supabase/functions/_shared/listing/market_comps";

describe("stripBracketQualifiers", () => {
  it("removes bracketed qualifiers and collapses whitespace", () => {
    expect(
      stripBracketQualifiers("Base Set Booster Box [Revised Unlimited Edition]"),
    ).toBe("Base Set Booster Box");
    expect(
      stripBracketQualifiers("Booster Pack [Set of 4] Art Bundle [Promo]"),
    ).toBe("Booster Pack Art Bundle");
  });

  it("leaves bracket-free names untouched", () => {
    expect(stripBracketQualifiers("Hidden Legends Booster Box")).toBe(
      "Hidden Legends Booster Box",
    );
  });

  it("falls back to the original when stripping would leave nothing", () => {
    expect(stripBracketQualifiers("[Japanese]")).toBe("[Japanese]");
  });
});

describe("ebaySealedSearchQuery", () => {
  const sealed = {
    id: "x",
    name: "Base Set Booster Box [Revised Unlimited Edition]",
    card_set: "Base Set",
    card_number: null,
  };

  it("searches by bracket-stripped name only", () => {
    expect(isSealedProduct(sealed)).toBe(true);
    expect(ebaySealedSearchQuery(sealed)).toBe("Base Set Booster Box");
  });

  it("keeps the full name in the stored rss title", () => {
    expect(canonicalSealedRssTitle(sealed)).toBe(
      "Pokemon TCG Base Set Booster Box [Revised Unlimited Edition]",
    );
  });

  it("returns null for a blank name", () => {
    expect(ebaySealedSearchQuery({ ...sealed, name: "  " })).toBeNull();
  });
});
