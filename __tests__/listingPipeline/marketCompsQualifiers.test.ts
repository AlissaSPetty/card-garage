import {
  ebayCompSearchQuery,
  ebayFindingSearchQuery,
  ebaySealedSearchQuery,
  stripNameQualifiers,
} from "../../supabase/functions/_shared/listing/market_comps";

/**
 * TCGplayer names carry print-run qualifiers in parentheses AND brackets
 * ("Dragonite - 2/146 (National Championships) [Staff]"). eBay listings never
 * carry that text, so it ANDed unmatchable words into the query and returned
 * zero sold data for exactly the high-value vintage/promo/staff singles.
 */
describe("stripNameQualifiers", () => {
  it("removes bracketed qualifiers", () => {
    expect(stripNameQualifiers("Charizard - 4/102 [Staff]")).toBe("Charizard - 4/102");
  });

  it("removes parenthetical qualifiers", () => {
    expect(stripNameQualifiers("Gengar (Library Exclusive)")).toBe("Gengar");
  });

  it("removes both, in either order, and collapses whitespace", () => {
    expect(
      stripNameQualifiers("Dragonite - 2/146 (National Championships) [Staff]"),
    ).toBe("Dragonite - 2/146");
    expect(stripNameQualifiers("Snorlax [Staff] (Prerelease)")).toBe("Snorlax");
    expect(stripNameQualifiers("Foo  (a)   [b]  bar")).toBe("Foo bar");
  });

  it("leaves qualifier-free names untouched", () => {
    expect(stripNameQualifiers("Bianca's Devotion - 142/162")).toBe(
      "Bianca's Devotion - 142/162",
    );
  });

  it("falls back to the original when stripping would leave nothing", () => {
    // A blank query is strictly worse than an unmatched one.
    expect(stripNameQualifiers("(Japanese)")).toBe("(Japanese)");
    expect(stripNameQualifiers("[Staff]")).toBe("[Staff]");
    expect(stripNameQualifiers(" (a) [b] ")).toBe(" (a) [b] ");
  });

  it("is NOT applied to sealed products — they keep the bracket-only strip", () => {
    // Deliberate non-unification: sealed parentheses are language/edition
    // markers a buyer searches ON, unlike a single's print-run qualifiers.
    expect(
      ebaySealedSearchQuery({
        id: "s",
        name: "Base Set Booster Box (Japanese) [Revised Unlimited Edition]",
        card_set: "Base Set",
        card_number: null,
      }),
    ).toBe("Base Set Booster Box (Japanese)");
  });
});

describe("baseQuery qualifier stripping (singles)", () => {
  const card = (name: string, card_number: string, card_set = "League & Championship Cards") => ({
    id: "x",
    name,
    card_set,
    card_number,
  });

  it("drops the qualifier and the dangling ' - ' separator", () => {
    const q = ebayFindingSearchQuery(
      card("Dragonite - 2/146 (National Championships) [Staff]", "2/146"),
      "Normal",
    );
    expect(q).toBe("Dragonite 2/146");
    expect(q).not.toMatch(/ {2}/); // no double space
    expect(q).not.toMatch(/[-–]/);
  });

  it("handles a letter-prefixed promo number", () => {
    expect(
      ebayFindingSearchQuery(
        card("Champions Festival - SM78 (World Championships 2017) [Staff]", "SM78", "SM Promos"),
        "Normal",
      ),
    ).toBe("Champions Festival SM78");
  });

  it("drops a parenthetical when the number is not embedded in the name", () => {
    expect(
      ebayFindingSearchQuery(
        card("Gengar (Library Exclusive)", "085/202", "Miscellaneous Cards & Products"),
        "Normal",
      ),
    ).toBe("Gengar 085/202");
    expect(
      ebayFindingSearchQuery(card("Alakazam (H1)", "H01/H32", "Skyridge"), "Normal"),
    ).toBe("Alakazam H01/H32");
  });

  it("keeps the finish suffix on the stripped base", () => {
    const row = card("Eevee - 143/191 (Southeast Asia Exclusive)", "143/191");
    expect(ebayFindingSearchQuery(row, "Normal")).toBe("Eevee 143/191");
    expect(ebayFindingSearchQuery(row, "Holo")).toBe("Eevee 143/191 holo");
    expect(ebayFindingSearchQuery(row, "Reverse Holo")).toBe("Eevee 143/191 reverse holo");
  });

  it("KNOWN GAP: a name whose embedded number is formatted differently from card_number", () => {
    // "9/12" in the name vs "009/012" in card_number — the literal
    // name.replace(num, "") cannot match it, so the name's own number survives
    // and both appear. Documented, not fixed: normalising number FORMATS is a
    // separate problem from stripping qualifiers, and the query is still
    // strictly better than the pre-fix one (which also carried "(Box Topper)").
    expect(
      ebayFindingSearchQuery(card("Charizard - 9/12 (Box Topper)", "009/012", "Jumbo Cards"), "Normal"),
    ).toBe("Charizard - 9/12 009/012");
  });
});

describe("variantExclusions still reads the UNSTRIPPED identity", () => {
  // The whole point: the qualifier strip changes the SEARCH TERMS only. If the
  // stripped name were fed to variantExclusions, a "(Prerelease)" card would
  // start excluding its own listings and go back to returning nothing.
  it("does not exclude -prerelease for a card whose name qualifier is (Prerelease)", () => {
    const gyarados = {
      id: "g",
      name: "Gyarados - XY60 (Prerelease) [Staff]",
      card_set: "XY Promos",
      card_number: "XY60",
    };
    expect(ebayFindingSearchQuery(gyarados, "Normal")).toBe("Gyarados XY60");
    const q = ebayCompSearchQuery(gyarados, "Normal")!;
    expect(q.startsWith("Gyarados XY60 ")).toBe(true);
    expect(q).not.toContain("-prerelease");
    expect(q).not.toContain("-promo"); // "XY Promos" set carries it
    expect(q).toBe("Gyarados XY60 -PSA -CGC -BGS -SGC -BCCG -graded -special -stamped");
  });

  it("same for a (Prerelease) [Staff] card in a Promos set", () => {
    const snorlax = {
      id: "s",
      name: "Snorlax - 33/95 (Prerelease) [Staff]",
      card_set: "Nintendo Promos",
      card_number: "33/95",
    };
    expect(ebayCompSearchQuery(snorlax, "Normal")).toBe(
      "Snorlax 33/95 -PSA -CGC -BGS -SGC -BCCG -graded -special -stamped",
    );
  });

  it("a base card still excludes every variant token (fix is a no-op on clean names)", () => {
    expect(
      ebayCompSearchQuery({ id: "c", name: "Charizard", card_set: "Base Set", card_number: "4/102" }, "Normal"),
    ).toBe("Charizard 4/102 -PSA -CGC -BGS -SGC -BCCG -graded -promo -special -prerelease -stamped");
    // Qualifier in the SET, not the name — name is already clean, nothing changes.
    expect(
      ebayCompSearchQuery(
        { id: "n", name: "Ninetales", card_set: "Base Set (Shadowless)", card_number: "012/102" },
        "Normal",
      ),
    ).toBe("Ninetales 012/102 -PSA -CGC -BGS -SGC -BCCG -graded -promo -special -prerelease -stamped");
  });
});
