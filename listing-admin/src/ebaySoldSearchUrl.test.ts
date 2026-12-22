import { describe, expect, it } from "vitest";
import { ebaySoldSearchQuery, ebaySoldSearchUrl, stripNameQualifiers } from "./ebaySoldSearchUrl";

describe("ebaySoldSearchQuery", () => {
  it("builds '{name} {number}' for singles", () => {
    expect(
      ebaySoldSearchQuery({ name: "Meowth ex", card_set: "Perfect Order", card_number: "121/190" }),
    ).toBe("Meowth ex 121/190");
  });

  it("strips an embedded card number from the name", () => {
    expect(
      ebaySoldSearchQuery({ name: "Pikachu ex - 276/217", card_set: null, card_number: "276/217" }),
    ).toBe("Pikachu ex 276/217");
  });

  it("uses name only for sealed products (blank card number)", () => {
    expect(
      ebaySoldSearchQuery({ name: "Surging Sparks Booster Box", card_set: null, card_number: "  " }),
    ).toBe("Surging Sparks Booster Box");
  });

  it("strips bracketed qualifiers from sealed product names", () => {
    expect(
      ebaySoldSearchQuery({
        name: "Base Set Booster Box [Revised Unlimited Edition]",
        card_set: null,
        card_number: null,
      }),
    ).toBe("Base Set Booster Box");
  });

  it("unnumbered singles (rarity set) search qualifier words + set, not the sealed name-only form", () => {
    expect(
      ebaySoldSearchQuery({
        name: "Victory Medal - 2010-2011 (Battle Road Spring)",
        card_set: "League & Championship Cards",
        card_number: null,
        rarity: "Promo",
      }),
    ).toBe("Victory Medal 2010-2011 Battle Road Spring");
    expect(
      ebaySoldSearchQuery({
        name: "Psychic Energy (2021 Unnumbered)",
        card_set: "SWSH09: Brilliant Stars",
        card_number: null,
        rarity: "Common",
      }),
    ).toBe("Psychic Energy 2021 Brilliant Stars");
    // Same row without a rarity: the sealed name-only form, as before.
    expect(
      ebaySoldSearchQuery({ name: "Psychic Energy (2021 Unnumbered)", card_set: "X", card_number: null }),
    ).toBe("Psychic Energy (2021 Unnumbered)");
  });

  it("returns null without a name", () => {
    expect(ebaySoldSearchQuery({ name: "  ", card_set: null, card_number: "12/99" })).toBeNull();
    expect(ebaySoldSearchQuery({ name: null, card_set: null, card_number: null })).toBeNull();
  });
});

/**
 * Mirror of __tests__/listingPipeline/marketCompsQualifiers.test.ts — these two
 * copies must produce identical query TEXT for singles. TCGplayer's "(...)" /
 * "[...]" print-run qualifiers never appear in eBay listing titles, so leaving
 * them in returned zero results for high-value vintage/promo/staff cards.
 */
describe("stripNameQualifiers (mirror of _shared/listing/market_comps.ts)", () => {
  it("removes bracketed qualifiers", () => {
    expect(stripNameQualifiers("Charizard - 4/102 [Staff]")).toBe("Charizard - 4/102");
  });

  it("removes parenthetical qualifiers", () => {
    expect(stripNameQualifiers("Gengar (Library Exclusive)")).toBe("Gengar");
  });

  it("removes both, in either order, and collapses whitespace", () => {
    expect(stripNameQualifiers("Dragonite - 2/146 (National Championships) [Staff]")).toBe(
      "Dragonite - 2/146",
    );
    expect(stripNameQualifiers("Snorlax [Staff] (Prerelease)")).toBe("Snorlax");
    expect(stripNameQualifiers("Foo  (a)   [b]  bar")).toBe("Foo bar");
  });

  it("leaves qualifier-free names untouched", () => {
    expect(stripNameQualifiers("Bianca's Devotion - 142/162")).toBe("Bianca's Devotion - 142/162");
  });

  it("falls back to the original when stripping would leave nothing", () => {
    expect(stripNameQualifiers("(Japanese)")).toBe("(Japanese)");
    expect(stripNameQualifiers("[Staff]")).toBe("[Staff]");
    expect(stripNameQualifiers(" (a) [b] ")).toBe(" (a) [b] ");
  });
});

describe("ebaySoldSearchQuery qualifier stripping (singles)", () => {
  const q = (name: string, card_number: string, card_set: string | null = null) =>
    ebaySoldSearchQuery({ name, card_set, card_number });

  it("drops the qualifier and the dangling ' - ' separator", () => {
    const query = q("Dragonite - 2/146 (National Championships) [Staff]", "2/146");
    expect(query).toBe("Dragonite 2/146");
    expect(query).not.toMatch(/ {2}/);
  });

  it("handles a letter-prefixed promo number", () => {
    expect(q("Champions Festival - SM78 (World Championships 2017) [Staff]", "SM78")).toBe(
      "Champions Festival SM78",
    );
    expect(q("Gyarados - XY60 (Prerelease) [Staff]", "XY60")).toBe("Gyarados XY60");
  });

  it("drops a parenthetical when the number is not embedded in the name", () => {
    expect(q("Gengar (Library Exclusive)", "085/202")).toBe("Gengar 085/202");
    expect(q("Alakazam (H1)", "H01/H32")).toBe("Alakazam H01/H32");
  });

  it("leaves a clean name untouched — the fix is a no-op on base cards", () => {
    expect(q("Charizard", "4/102")).toBe("Charizard 4/102");
    // Qualifier in the SET, not the name.
    expect(q("Ninetales", "012/102", "Base Set (Shadowless)")).toBe("Ninetales 012/102");
    expect(q("Bianca's Devotion - 142/162", "142/162")).toBe("Bianca's Devotion 142/162");
  });

  it("KNOWN GAP: name number formatted differently from card_number survives", () => {
    // "9/12" in the name vs "009/012" in card_number — the literal replace
    // can't match it. Documented, not fixed (see the Jest mirror).
    expect(q("Charizard - 9/12 (Box Topper)", "009/012")).toBe("Charizard - 9/12 009/012");
  });

  it("keeps sealed on the bracket-only strip (parentheses survive)", () => {
    expect(
      ebaySoldSearchQuery({
        name: "Base Set Booster Box (Japanese) [Revised Unlimited Edition]",
        card_set: null,
        card_number: null,
      }),
    ).toBe("Base Set Booster Box (Japanese)");
  });
});

describe("ebaySoldSearchUrl", () => {
  it("targets sold+completed listings in the singles category", () => {
    const url = ebaySoldSearchUrl({ name: "Meowth ex", card_set: null, card_number: "121/190" });
    expect(url).not.toBeNull();
    const parsed = new URL(url!);
    expect(parsed.origin + parsed.pathname).toBe("https://www.ebay.com/sch/i.html");
    expect(parsed.searchParams.get("_nkw")).toBe("Meowth ex 121/190 pokemon");
    expect(parsed.searchParams.get("LH_Sold")).toBe("1");
    expect(parsed.searchParams.get("LH_Complete")).toBe("1");
    expect(parsed.searchParams.get("_sacat")).toBe("183454");
  });

  it("omits the singles category for sealed products", () => {
    const url = ebaySoldSearchUrl({ name: "Surging Sparks Booster Box", card_set: null, card_number: null });
    const parsed = new URL(url!);
    expect(parsed.searchParams.get("_nkw")).toBe("Surging Sparks Booster Box pokemon");
    expect(parsed.searchParams.get("_sacat")).toBeNull();
  });

  it("returns null when no query can be built", () => {
    expect(ebaySoldSearchUrl({ name: null, card_set: null, card_number: null })).toBeNull();
  });
});
