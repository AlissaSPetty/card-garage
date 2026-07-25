import {
  canonicalSealedRssTitle,
  ebaySealedSearchQuery,
  isSealedProduct,
  stripBracketQualifiers,
} from "../../supabase/functions/_shared/listing/market_comps";
import { soldSourceUnavailableReason } from "../../supabase/functions/_shared/listing/sold_source_coverage";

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

describe("soldSourceUnavailableReason parity with isSealedProduct", () => {
  // Two predicates, two languages' worth of downstream behaviour: sealed
  // detection drives the search-query shape, sold-source coverage drives
  // whether the queue worker even tries. They must never disagree, or the
  // worker will fetch for a card no source can serve (the 2026-07-17 stall) —
  // or skip one it could.
  const fixtures = [
    { card_number: null },
    { card_number: "" },
    { card_number: "   " },
    { card_number: "25/102" },
    { card_number: " 25/102 " },
    { card_number: "TG05" },
    { card_number: "SWSH284" },
  ];

  it.each(fixtures)("agrees on %j", (card) => {
    const sealed = isSealedProduct({ id: "x", name: "n", card_set: "s", ...card });
    expect(soldSourceUnavailableReason(card) !== null).toBe(sealed);
  });
});
