/**
 * Pure core of listing-pipeline/cli/backfill-observed-identity.ts
 * (sold-listing-identity, plan G2).
 */
import {
  getItemOutcome,
  getItemTitle,
  itemsNeedingGetItem,
  judgeSalesByTitle,
  type BackfillCard,
  type BackfillSale,
} from "../../listing-pipeline/cli/observed-identity-backfill-core";

const GENGAR: BackfillCard = {
  id: "c1", name: "Gengar ex", card_set: "SV07: Stellar Crown", card_number: "090/128", rarity: null,
};
const BOX: BackfillCard = {
  id: "c2", name: "Pitch Black Half Booster Box", card_set: "ME05: Pitch Black", card_number: null, rarity: null,
};
const cards = new Map([[GENGAR.id, GENGAR], [BOX.id, BOX]]);

const sale = (id: string, card: string, item: string | null): BackfillSale => ({
  id, pokemon_card_image_id: card, ebay_item_id: item,
});

describe("judgeSalesByTitle", () => {
  it("flags failing titles against each sale's own card; passing / untitled / unknown card stay unflagged", () => {
    const sales = [
      sale("s1", "c1", "i-wrong"), // Gengar EX 34/119 → number_mismatch
      sale("s2", "c1", "i-wrong"), // same listing, second sale → flagged too
      sale("s3", "c1", "i-good"),
      sale("s4", "c2", "i-lot"),
      sale("s5", "c1", "i-untitled"),
      sale("s6", "c-missing", "i-good"),
      sale("s7", "c1", null),
    ];
    const titles = new Map([
      ["i-wrong", "Gengar EX 34/119 Phantom Forces Holo"],
      ["i-good", "Gengar ex 090/128 Stellar Crown NM"],
      ["i-lot", "Pitch Black Half Booster Box lot of 3"],
    ]);
    const r = judgeSalesByTitle(sales, titles, cards);
    expect(r.flags).toEqual([
      { saleId: "s1", itemId: "i-wrong", reason: "number_mismatch" },
      { saleId: "s2", itemId: "i-wrong", reason: "number_mismatch" },
      { saleId: "s4", itemId: "i-lot", reason: "lot" },
    ]);
    expect([...r.judgedItems].sort()).toEqual(["i-good", "i-lot", "i-wrong"]);
  });
});

describe("itemsNeedingGetItem", () => {
  it("distinct, sorted, minus judged / known-ended / done-in-an-earlier-run", () => {
    const sales = [
      sale("1", "c1", "b"), sale("2", "c1", "a"), sale("3", "c1", "a"),
      sale("4", "c1", "judged"), sale("5", "c1", "ended"), sale("6", "c1", "done"), sale("7", "c1", null),
    ];
    expect(itemsNeedingGetItem(sales, new Set(["judged"]), new Set(["ended"]), new Set(["done"])))
      .toEqual(["a", "b"]);
  });
});

describe("getItemOutcome", () => {
  it("a 200 with no title is final (unjudgeable), never retried", () => {
    expect(getItemOutcome(200, null)).toBe("unjudgeable");
    expect(getItemOutcome(200, "Gengar ex 090/128")).toBe("judge");
    expect(getItemOutcome(404, null)).toBe("gone");
    expect(getItemOutcome(410, null)).toBe("gone");
    expect(getItemOutcome(429, null)).toBe("retry");
    expect(getItemOutcome(500, null)).toBe("retry");
  });
});

describe("getItemTitle", () => {
  it("reads the getItem title", () => {
    expect(getItemTitle({ title: " Gengar ex 090/128 " })).toBe("Gengar ex 090/128");
    expect(getItemTitle({})).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// sealed-unit-identity: own stored title (zero calls), --sealed-only, title write
// ---------------------------------------------------------------------------
import {
  mergeTitleSources,
  salesNeedingTitle,
  sealedOnlySales,
  storedSaleTitles,
} from "../../listing-pipeline/cli/observed-identity-backfill-core";

describe("sealed-unit-identity backfill helpers", () => {
  const CASE: BackfillCard = {
    id: "c3", name: "Pitch Black Booster Box Case", card_set: "ME05: Pitch Black", card_number: "", rarity: null,
  };
  const NUMBERLESS: BackfillCard = {
    id: "c4", name: "Psychic Energy (2017 Unnumbered) (Wave Foil)", card_set: "Deck Exclusives", card_number: "", rarity: "Common",
  };
  const CODE: BackfillCard = {
    id: "c5", name: "Code Card - Pitch Black Booster Pack", card_set: "ME05: Pitch Black", card_number: "", rarity: null,
  };
  const all = new Map([[GENGAR.id, GENGAR], [BOX.id, BOX], [CASE.id, CASE], [NUMBERLESS.id, NUMBERLESS], [CODE.id, CODE]]);

  it("a sale's OWN stored title is used (and wins over market_rss_cards) — zero getItem", () => {
    const sales: BackfillSale[] = [
      { id: "s1", pokemon_card_image_id: "c3", ebay_item_id: "i1", listing_title: "Pitch Black Booster Box sealed" },
      { id: "s2", pokemon_card_image_id: "c3", ebay_item_id: "i2", listing_title: null },
      { id: "s3", pokemon_card_image_id: "c3", ebay_item_id: "i3", listing_title: "   " },
    ];
    const own = storedSaleTitles(sales);
    expect([...own]).toEqual([["i1", "Pitch Black Booster Box sealed"]]);
    const titles = mergeTitleSources(own, new Map([["i1", "Pitch Black Booster Box Case 6 boxes"]]));
    const r = judgeSalesByTitle(sales, titles, all);
    // One box under a 6-box case → unit_mismatch; judged from the sale's own title.
    expect(r.flags).toEqual([{ saleId: "s1", itemId: "i1", reason: "unit_mismatch" }]);
    // Untitled sales still need getItem through the counter, as today.
    expect(itemsNeedingGetItem(sales, r.judgedItems, new Set(), new Set())).toEqual(["i2", "i3"]);
  });

  it("--sealed-only keeps tight-sealed products only", () => {
    const sales: BackfillSale[] = ["c1", "c2", "c3", "c4", "c5", "missing"].map((c, i) => ({
      id: `s${i}`, pokemon_card_image_id: c, ebay_item_id: `i${i}`,
    }));
    expect(sealedOnlySales(sales, all).map((s) => s.pokemon_card_image_id)).toEqual(["c2", "c3"]);
  });

  it("a fetched title is written only to that item's sales still without one", () => {
    const sales: BackfillSale[] = [
      { id: "a", pokemon_card_image_id: "c3", ebay_item_id: "i1", listing_title: null },
      { id: "b", pokemon_card_image_id: "c3", ebay_item_id: "i1", listing_title: "kept" },
      { id: "c", pokemon_card_image_id: "c3", ebay_item_id: "i1" },
      { id: "d", pokemon_card_image_id: "c3", ebay_item_id: "i2", listing_title: null },
    ];
    expect(salesNeedingTitle(sales, "i1")).toEqual(["a", "c"]);
  });
});
