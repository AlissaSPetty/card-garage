import {
  canonicalSealedRssTitle,
  ebaySealedSearchQuery,
  isSealedProduct,
  sealedSoldBaselineCents,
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

describe("soldSourceUnavailableReason vs isSealedProduct", () => {
  // These two predicates USED to be the same rule (sealed => no source). Since
  // 2026-07-25 they are deliberately independent: sealed drives the search-query
  // shape, coverage drives whether the worker tries at all, and sealed is now
  // servable. This test pins the split so a future edit can't silently
  // re-couple them and re-block sealed.
  const fixtures = [
    { card_number: null },
    { card_number: "" },
    { card_number: "   " },
    { card_number: "25/102" },
    { card_number: " 25/102 " },
    { card_number: "TG05" },
    { card_number: "SWSH284" },
  ];

  it.each(fixtures)("serves %j regardless of sealed-ness, given a name", (card) => {
    expect(soldSourceUnavailableReason({ ...card, name: "Prismatic Evolutions Booster Box" })).toBeNull();
  });

  it("still refuses a row with no searchable name, sealed or not", () => {
    expect(soldSourceUnavailableReason({ card_number: null, name: "  " })).toBe("no_searchable_name");
    expect(soldSourceUnavailableReason({ card_number: "25/102", name: null })).toBe("no_searchable_name");
  });
});

describe("sealedSoldBaselineCents", () => {
  const base = { id: "x", name: "Booster Box", card_set: "s", card_number: null };

  it("prefers the TCGplayer market price", () => {
    expect(sealedSoldBaselineCents({ ...base, tcgplayer_price_cents: 12900, retail_price_cents: 9999 }))
      .toBe(12900);
  });

  it("falls back to hand-entered MSRP when TCG has no price", () => {
    expect(sealedSoldBaselineCents({ ...base, tcgplayer_price_cents: null, retail_price_cents: 9999 }))
      .toBe(9999);
    expect(sealedSoldBaselineCents({ ...base, tcgplayer_price_cents: 0, retail_price_cents: 9999 }))
      .toBe(9999);
  });

  it("returns null when neither price exists — callers degrade to the sample gate", () => {
    expect(sealedSoldBaselineCents(base)).toBeNull();
    expect(sealedSoldBaselineCents({ ...base, tcgplayer_price_cents: 0, retail_price_cents: 0 })).toBeNull();
    expect(sealedSoldBaselineCents({ ...base, tcgplayer_price_cents: null, retail_price_cents: null })).toBeNull();
  });
});
