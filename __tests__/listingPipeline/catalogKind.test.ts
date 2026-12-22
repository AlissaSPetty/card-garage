// Catalog membership (catalog-orphans-edge, 2026-12-20): the Edge copy of
// isSingleCard() must agree with the frontend copy (and, by its literal cases,
// with SQL public.catalog_is_single, 20261116000000). Plus the eBay query /
// rss-title builders for UNNUMBERED singles, and pins that numbered + sealed
// output is unchanged.

import { isSingleCard as edgeIsSingle } from "../../supabase/functions/_shared/listing/catalog_kind";
import { isSingleCard as feIsSingle } from "../../listing-admin/src/catalogKind";
import {
  canonicalMarketRssTitle,
  canonicalSealedRssTitle,
  ebayCompSearchQuery,
  ebayFindingSearchQuery,
  ebaySealedSearchQuery,
  isSealedProduct,
  numberlessSingleQueryBase,
} from "../../supabase/functions/_shared/listing/market_comps";
import {
  ebaySoldSearchQuery,
  ebaySoldSearchUrl,
} from "../../listing-admin/src/ebaySoldSearchUrl";
import { qtyPollListingMismatch } from "../../supabase/functions/_shared/listing/browse_item_qty";
import { isTightSealed } from "../../supabase/functions/_shared/listing/sealed_unit_class";

type Row = { card_number: string | null; rarity?: string | null; name?: string | null };

const CASES: Array<[string, Row, boolean]> = [
  ["Victory Medal (no number, Promo)", { card_number: null, rarity: "Promo", name: "Victory Medal - 2010-2011 (Battle Road Spring)" }, true],
  ["Code Card by rarity", { card_number: null, rarity: "Code Card", name: "Code Card - Lost Origin Booster Pack" }, false],
  ["Code Card by rarity, ordinary name", { card_number: "", rarity: " code card ", name: "Something" }, false],
  ["Code Card by name, other rarity", { card_number: null, rarity: "Common", name: "Pokemon TCG Live Code Card" }, false],
  ["booster box (no number, no rarity)", { card_number: null, rarity: null, name: "Lost Origin Booster Box" }, false],
  ["booster box, whitespace fields", { card_number: "  ", rarity: "  ", name: "Booster Box" }, false],
  ["unnumbered energy", { card_number: null, rarity: "Common", name: "Psychic Energy (2017 Unnumbered)" }, true],
  ["numbered card", { card_number: "4/102", rarity: "Holo Rare", name: "Charizard" }, true],
  ["numbered, no rarity", { card_number: "58/102", rarity: null, name: "Pikachu" }, true],
  ["numbered code-card name still single (number wins)", { card_number: "1", rarity: "Code Card", name: "Code Card" }, true],
  ["rarity absent ⇒ old blank-number behaviour", { card_number: null, name: "Victory Medal" }, false],
];

describe("isSingleCard — Edge ↔ frontend parity + SQL contract", () => {
  it.each(CASES)("%s", (_label, row, expected) => {
    expect(edgeIsSingle(row)).toBe(expected);
    expect(feIsSingle(row)).toBe(expected);
  });

  it("isSealedProduct is exactly !isSingleCard", () => {
    for (const [, row] of CASES) {
      expect(isSealedProduct({ id: "x", card_set: null, name: row.name ?? null, ...row })).toBe(
        !edgeIsSingle(row),
      );
    }
  });

  it("isTightSealed keeps its own (narrower) semantics: code cards are neither", () => {
    expect(isTightSealed("Code Card - Lost Origin Booster Pack", "", "Code Card")).toBe(false);
    expect(edgeIsSingle({ card_number: "", rarity: "Code Card", name: "Code Card - X" })).toBe(false);
    expect(isTightSealed("Lost Origin Booster Box", null, null)).toBe(true);
    expect(isTightSealed("Victory Medal", null, "Promo")).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Query builders
// ---------------------------------------------------------------------------

const GRADED = "-PSA -CGC -BGS -SGC -BCCG -graded";

const victoryMedal = {
  id: "vm",
  name: "Victory Medal - 2010-2011 (Battle Road Spring)",
  card_set: "League & Championship Cards",
  card_number: null,
  rarity: "Promo",
};
const wcd = {
  id: "w",
  name: "Pikachu (2010 World Championships) [Kenta Shimizu]",
  card_set: "World Championship Decks",
  card_number: "",
  rarity: "Common",
};
const jumbo = {
  id: "j",
  name: "Zorua (Box Topper)",
  card_set: "Jumbo Cards",
  card_number: null,
  rarity: "Promo",
};
const energy = {
  id: "e",
  name: "Psychic Energy (2021 Unnumbered)",
  card_set: "SWSH09: Brilliant Stars",
  card_number: null,
  rarity: "Common",
};
const teamUpEnergy = {
  id: "t",
  name: "Fire Energy",
  card_set: "SM - Team Up",
  card_number: null,
  rarity: "Common",
};

describe("numberless single query (sold path: ebayFindingSearchQuery)", () => {
  it("keeps qualifier WORDS, drops parens/brackets/dashes, omits a bucket set", () => {
    expect(ebayFindingSearchQuery(victoryMedal, "Normal")).toBe(
      "Victory Medal 2010-2011 Battle Road Spring",
    );
    expect(ebayFindingSearchQuery(wcd, "Normal")).toBe("Pikachu 2010 World Championships");
  });

  it("Jumbo Cards bucket contributes the one word sellers use", () => {
    expect(ebayFindingSearchQuery(jumbo, "Normal")).toBe("Zorua Box Topper jumbo");
    // ...but not twice.
    expect(ebayFindingSearchQuery({ ...jumbo, name: "Celebi (Jumbo)" }, "Normal")).toBe("Celebi Jumbo");
  });

  it("real expansion: set appended minus its era code; 'Unnumbered' dropped", () => {
    expect(ebayFindingSearchQuery(energy, "Normal")).toBe("Psychic Energy 2021 Brilliant Stars");
    expect(ebayFindingSearchQuery(teamUpEnergy, "Normal")).toBe("Fire Energy Team Up");
  });

  it("skips set words already in the name; no set ⇒ name only", () => {
    expect(
      numberlessSingleQueryBase({ id: "b", name: "Battle Academy Pikachu", card_set: "Battle Academy", card_number: null, rarity: "Common" }),
    ).toBe("Battle Academy Pikachu");
    expect(
      numberlessSingleQueryBase({ id: "n", name: "Pikachu", card_set: null, card_number: null, rarity: "Common" }),
    ).toBe("Pikachu");
  });

  it("commas inside qualifiers never reach eBay (OR syntax)", () => {
    const q = ebayFindingSearchQuery(
      { id: "c", name: "Psychic Energy (2017 Unnumbered, Wave Foil)", card_set: "Deck Exclusives", card_number: null, rarity: "Common" },
      "Normal",
    );
    expect(q).toBe("Psychic Energy 2017 Wave Foil");
    expect(q).not.toMatch(/[(),]/);
  });

  it("finish suffix matches the numbered form", () => {
    expect(ebayFindingSearchQuery(energy, "Holo")).toBe("Psychic Energy 2021 Brilliant Stars holo");
    expect(ebayFindingSearchQuery(energy, "Reverse Holo")).toBe(
      "Psychic Energy 2021 Brilliant Stars reverse holo",
    );
  });

  it("never emits a token-leading '-' (eBay exclusion operator) from the name", () => {
    const q = ebayFindingSearchQuery(victoryMedal, "Normal")!;
    expect(q.split(" ").some((t) => t.startsWith("-"))).toBe(false);
  });
});

describe("numberless single query (BIN/Browse: ebayCompSearchQuery)", () => {
  it("keeps graded + variant exclusions (variant read from the UNSTRIPPED identity)", () => {
    expect(ebayCompSearchQuery(victoryMedal, "Normal")).toBe(
      `Victory Medal 2010-2011 Battle Road Spring ${GRADED} -promo -special -prerelease -stamped`,
    );
    expect(ebayCompSearchQuery(energy, "Reverse Holo")).toBe(
      `Psychic Energy 2021 Brilliant Stars reverse holo ${GRADED} -promo -special -prerelease -stamped`,
    );
  });
});

describe("canonicalMarketRssTitle for unnumbered singles", () => {
  it("is the numbered shape minus the number, name verbatim", () => {
    expect(canonicalMarketRssTitle(victoryMedal, "Normal")).toBe(
      "Pokemon TCG Victory Medal - 2010-2011 (Battle Road Spring) League & Championship Cards",
    );
    expect(canonicalMarketRssTitle(energy, "Holo")).toBe(
      "Pokemon TCG Psychic Energy (2021 Unnumbered) SWSH09: Brilliant Stars Holo",
    );
  });
});

describe("sealed / code cards / rarity-less rows: builders unchanged", () => {
  const box = { id: "s", name: "Base Set Booster Box [Revised Unlimited Edition]", card_set: "Base Set", card_number: null };
  const codeCard = { id: "cc", name: "Code Card - Lost Origin Booster Pack", card_set: "SWSH11: Lost Origin", card_number: null, rarity: "Code Card" };

  it("sealed: single-card builders null, sealed builders as before", () => {
    for (const r of [box, { ...box, rarity: null }, { ...box, rarity: "  " }]) {
      expect(isSealedProduct(r)).toBe(true);
      expect(ebayFindingSearchQuery(r, "Normal")).toBeNull();
      expect(ebayCompSearchQuery(r, "Normal")).toBeNull();
      expect(canonicalMarketRssTitle(r, "Normal")).toBeNull();
      expect(ebaySealedSearchQuery(r)).toBe("Base Set Booster Box");
      expect(canonicalSealedRssTitle(r)).toBe("Pokemon TCG Base Set Booster Box [Revised Unlimited Edition]");
    }
  });

  it("code cards build no single-card query", () => {
    expect(isSealedProduct(codeCard)).toBe(true);
    expect(ebayFindingSearchQuery(codeCard, "Normal")).toBeNull();
    expect(canonicalMarketRssTitle(codeCard, "Normal")).toBeNull();
  });

  it("an unnumbered row loaded WITHOUT rarity is still treated as sealed (documented hazard)", () => {
    const { rarity: _r, ...noRarity } = victoryMedal;
    expect(isSealedProduct(noRarity)).toBe(true);
    expect(ebayFindingSearchQuery(noRarity, "Normal")).toBeNull();
  });
});

describe("numbered builders: pinned snapshot (unchanged by this change)", () => {
  const numbered = [
    { id: "1", name: "Pikachu", card_set: "Base", card_number: "58/102", rarity: "Common" },
    { id: "2", name: "Dragonite - 2/146 (National Championships) [Staff]", card_set: "League & Championship Cards", card_number: "2/146", rarity: null },
    { id: "3", name: "Gyarados - XY60 (Prerelease) [Staff]", card_set: "XY Promos", card_number: "XY60" },
    { id: "4", name: "Pikachu ex - 276/217", card_set: "SV: Prismatic Evolutions", card_number: "276/217", rarity: "Special Illustration Rare" },
  ];
  it("matches the pre-change output", () => {
    const out = numbered.map((r) => [
      ebayFindingSearchQuery(r, "Normal"),
      ebayFindingSearchQuery(r, "Reverse Holo"),
      ebayCompSearchQuery(r, "Holo"),
      canonicalMarketRssTitle(r, "Normal"),
    ]);
    expect(out).toEqual([
      ["Pikachu 58/102", "Pikachu 58/102 reverse holo", `Pikachu 58/102 holo ${GRADED} -promo -special -prerelease -stamped`, "Pokemon TCG Pikachu Base 58/102"],
      ["Dragonite 2/146", "Dragonite 2/146 reverse holo", `Dragonite 2/146 holo ${GRADED} -promo -special -prerelease -stamped`, "Pokemon TCG Dragonite - 2/146 (National Championships) [Staff] League & Championship Cards 2/146"],
      ["Gyarados XY60", "Gyarados XY60 reverse holo", `Gyarados XY60 holo ${GRADED} -special -stamped`, "Pokemon TCG Gyarados - XY60 (Prerelease) [Staff] XY Promos XY60"],
      ["Pikachu ex 276/217", "Pikachu ex 276/217 reverse holo", `Pikachu ex 276/217 holo ${GRADED} -promo -special -prerelease -stamped`, "Pokemon TCG Pikachu ex - 276/217 SV: Prismatic Evolutions 276/217"],
    ]);
  });
});

describe("listing-admin ebaySoldSearchUrl mirror", () => {
  it("produces the Edge sold query text for unnumbered singles, numbered and sealed", () => {
    for (const r of [victoryMedal, wcd, jumbo, energy, teamUpEnergy]) {
      expect(ebaySoldSearchQuery(r)).toBe(ebayFindingSearchQuery(r, "Normal"));
    }
    const box = { name: "Base Set Booster Box [Revised Unlimited Edition]", card_set: "Base Set", card_number: null, rarity: null };
    expect(ebaySoldSearchQuery(box)).toBe(ebaySealedSearchQuery({ id: "s", ...box }));
    const num = { name: "Dragonite - 2/146 (National Championships) [Staff]", card_set: "X", card_number: "2/146" };
    expect(ebaySoldSearchQuery(num)).toBe(ebayFindingSearchQuery({ id: "n", ...num }, "Normal"));
  });

  it("scopes unnumbered singles to the singles category, not sealed", () => {
    expect(ebaySoldSearchUrl(victoryMedal)).toContain("_sacat=183454");
    expect(ebaySoldSearchUrl({ name: "Booster Box", card_set: null, card_number: null })).not.toContain("_sacat");
  });
});

describe("qty-poll identity uses isSingleCard", () => {
  it("an unnumbered single gets the singles rules (e.g. 'display' is merchandise)", () => {
    const card = { name: "Victory Medal - 2010-2011 (Battle Road Spring)", card_set: "League & Championship Cards", card_number: null };
    const title = "Pokemon Victory Medal 2010-2011 Battle Road Spring League with display stand";
    expect(qtyPollListingMismatch(title, { ...card, rarity: "Promo" })).toBe("fake");
    // Without a rarity it is judged as sealed (display allowed).
    expect(qtyPollListingMismatch(title, { ...card, rarity: null })).toBeNull();
  });
});
