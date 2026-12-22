import {
  appendShippingRing,
  appendUniquePriceRing,
  averagePriceCents,
  isSameMarketListingUrl,
  shippingAverageFromHistory,
} from "../../supabase/functions/_shared/listing/rss_market";
import {
  canonicalMarketRssTitle,
  canonicalSealedRssTitle,
  ebayCompSearchQuery,
  ebayFindingSearchQuery,
  ebaySealedSearchQuery,
  isSealedProduct,
} from "../../supabase/functions/_shared/listing/market_comps";

describe("rss_market", () => {
  it("computes averages", () => {
    expect(averagePriceCents([100, 200, 300])).toBe(200);
  });

  it("appendUniquePriceRing keeps last 5 distinct prices", () => {
    expect(appendUniquePriceRing([100, 200, 300], 300)).toEqual([100, 200, 300]);
    expect(appendUniquePriceRing([100, 200, 300], 400)).toEqual([100, 200, 300, 400]);
    expect(appendUniquePriceRing([1, 1, 2, 2, 3], 3)).toEqual([1, 2, 3]);
  });

  it("shipping average prefers numeric samples; unknown when no amounts", () => {
    const h1 = appendShippingRing(
      ["free", "free", "free", "free", 100],
      "free",
    );
    expect(shippingAverageFromHistory(h1)).toEqual({
      free: false,
      cents: 100,
    });
    const h2: Array<"free" | number> = [100, 200, 300, 400, 500];
    expect(shippingAverageFromHistory(h2)).toEqual({
      free: false,
      cents: 300,
    });
    const h3: Array<"free" | "unknown" | number> = [
      "unknown",
      "unknown",
      "unknown",
    ];
    expect(shippingAverageFromHistory(h3)).toEqual({
      free: false,
      cents: null,
    });
  });

  it("isSameMarketListingUrl matches by eBay item id or exact URL", () => {
    expect(
      isSameMarketListingUrl(
        {
          listing_url: "https://www.ebay.com/itm/111?foo=1",
          ebay_item_id: null,
        },
        "https://www.ebay.com/itm/111?bar=2",
        null,
      ),
    ).toBe(true);
    expect(
      isSameMarketListingUrl(
        { listing_url: "https://www.ebay.com/itm/222", ebay_item_id: "222" },
        "https://www.ebay.com/itm/222",
        "222",
      ),
    ).toBe(true);
    expect(
      isSameMarketListingUrl(
        { listing_url: "https://www.ebay.com/itm/333", ebay_item_id: null },
        "https://www.ebay.com/itm/444",
        null,
      ),
    ).toBe(false);
  });

});

describe("market_comps", () => {
  const row = {
    id: "p1",
    name: "Pikachu",
    card_set: "Base",
    card_number: "58/102",
  };

  it("ebayCompSearchQuery (Browse/BIN) builds three variants with graded + variant exclusions", () => {
    expect(ebayCompSearchQuery(row, "Normal")).toBe(
      "Pikachu 58/102 -PSA -CGC -BGS -SGC -BCCG -graded -promo -special -prerelease -stamped",
    );
    expect(ebayCompSearchQuery(row, "Holo")).toBe(
      "Pikachu 58/102 holo -PSA -CGC -BGS -SGC -BCCG -graded -promo -special -prerelease -stamped",
    );
    expect(ebayCompSearchQuery(row, "Reverse Holo")).toBe(
      "Pikachu 58/102 reverse holo -PSA -CGC -BGS -SGC -BCCG -graded -promo -special -prerelease -stamped",
    );
  });

  it("ebayCompSearchQuery keeps variant tokens carried by the card's own identity", () => {
    const promoCard = {
      id: "p3",
      name: "Special Delivery Pikachu",
      card_set: "SVP: Special Promos",
      card_number: "074",
    };
    // "special" and "promo" appear in the card's name/set — excluding them
    // would zero out its legitimate listings. Only the unrelated tokens remain.
    expect(ebayCompSearchQuery(promoCard, "Normal")).toBe(
      "Special Delivery Pikachu 074 -PSA -CGC -BGS -SGC -BCCG -graded -prerelease -stamped",
    );

    const blackStar = {
      id: "p4",
      name: "Pikachu",
      card_set: "SM Black Star Promos",
      card_number: "SM04",
    };
    expect(ebayCompSearchQuery(blackStar, "Normal")).toBe(
      "Pikachu SM04 -PSA -CGC -BGS -SGC -BCCG -graded -special -prerelease -stamped",
    );
  });

  it("ebayFindingSearchQuery (Finding API) builds three variants without graded exclusions", () => {
    expect(ebayFindingSearchQuery(row, "Normal")).toBe("Pikachu 58/102");
    expect(ebayFindingSearchQuery(row, "Holo")).toBe("Pikachu 58/102 holo");
    expect(ebayFindingSearchQuery(row, "Reverse Holo")).toBe("Pikachu 58/102 reverse holo");
  });

  it("ebayCompSearchQuery strips embedded card number from name", () => {
    const embedded = { id: "p2", name: "Pikachu ex - 276/217", card_set: "ME: Ascended Heroes", card_number: "276/217" };
    expect(ebayCompSearchQuery(embedded, "Normal")).toBe(
      "Pikachu ex 276/217 -PSA -CGC -BGS -SGC -BCCG -graded -promo -special -prerelease -stamped",
    );
    expect(ebayCompSearchQuery(embedded, "Holo")).toBe(
      "Pikachu ex 276/217 holo -PSA -CGC -BGS -SGC -BCCG -graded -promo -special -prerelease -stamped",
    );
  });

  it("canonicalMarketRssTitle matches stored rss_title shape", () => {
    expect(canonicalMarketRssTitle(row, "Normal")).toBe(
      "Pokemon TCG Pikachu Base 58/102",
    );
    expect(canonicalMarketRssTitle(row, "Holo")).toBe(
      "Pokemon TCG Pikachu Base 58/102 Holo",
    );
  });

  it("returns null when fields missing", () => {
    expect(
      ebayCompSearchQuery({ id: "x", name: "", card_set: "S", card_number: "1" }, "Normal"),
    ).toBeNull();
  });

  describe("sealed products", () => {
    const sealed = { id: "s1", name: "Base Set Booster Box", card_set: "Base", card_number: null };

    it("isSealedProduct is true when card_number is null or blank and there is no rarity", () => {
      expect(isSealedProduct(sealed)).toBe(true);
      expect(isSealedProduct({ ...sealed, card_number: "  " })).toBe(true);
      expect(isSealedProduct(row)).toBe(false);
      // 20261116000000: an unnumbered row WITH a rarity is a single.
      expect(isSealedProduct({ ...sealed, name: "Victory Medal", rarity: "Promo" })).toBe(false);
    });

    it("ebaySealedSearchQuery searches by product name only", () => {
      expect(ebaySealedSearchQuery(sealed)).toBe("Base Set Booster Box");
    });

    it("ebaySealedSearchQuery returns null when name is missing", () => {
      expect(ebaySealedSearchQuery({ ...sealed, name: "" })).toBeNull();
    });

    it("canonicalSealedRssTitle matches stored rss_title shape", () => {
      expect(canonicalSealedRssTitle(sealed)).toBe("Pokemon TCG Base Set Booster Box");
    });
  });
});
