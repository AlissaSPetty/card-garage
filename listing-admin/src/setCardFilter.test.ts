import { describe, expect, it } from "vitest";
import {
  cardNumberPrimaryValue,
  cardNumberSecondaryValue,
  filterAndSortSetCards,
  filterSetCards,
  matchesSetCardSearch,
  sortSetCards,
} from "./setCardFilter";
import { parseCardSearchQuery } from "./cardSearchQuery";

type Card = {
  id: string;
  name: string;
  card_number: string | null;
  tcgplayer_price_cents: number | null;
};

// Arrives in card-number ascending order, exactly as fetchCardsForSet returns.
const CARDS: Card[] = [
  { id: "a", name: "Bulbasaur", card_number: "1/165", tcgplayer_price_cents: 300 },
  { id: "b", name: "Charizard ex", card_number: "4/165", tcgplayer_price_cents: 9999 },
  { id: "c", name: "Charmander", card_number: "4/102", tcgplayer_price_cents: null },
  { id: "d", name: "Mr. Mime", card_number: "122/165", tcgplayer_price_cents: 150 },
  { id: "e", name: "Pikachu", card_number: "TG12/TG30", tcgplayer_price_cents: 500 },
];

describe("cardNumberPrimaryValue / cardNumberSecondaryValue", () => {
  it("splits the printed number either side of the slash", () => {
    expect(cardNumberPrimaryValue("199/165")).toBe(199);
    expect(cardNumberSecondaryValue("199/165")).toBe(165);
  });
  it("strips a leading zero and letters (mirroring the derived sort columns)", () => {
    expect(cardNumberPrimaryValue("004/102")).toBe(4);
    expect(cardNumberPrimaryValue("TG12")).toBe(12);
    expect(cardNumberPrimaryValue("TG12/TG30")).toBe(12);
    expect(cardNumberSecondaryValue("TG12/TG30")).toBe(30);
  });
  it("returns null with no digits or no denominator", () => {
    expect(cardNumberPrimaryValue(null)).toBeNull();
    expect(cardNumberPrimaryValue("")).toBeNull();
    expect(cardNumberSecondaryValue("4")).toBeNull();
  });
});

describe("matchesSetCardSearch", () => {
  it("matches a residual name tokenwise, order-independent, punctuation-free", () => {
    expect(matchesSetCardSearch(CARDS[3], parseCardSearchQuery("mr mime"))).toBe(true);
    expect(matchesSetCardSearch(CARDS[1], parseCardSearchQuery("ex charizard"))).toBe(true);
    expect(matchesSetCardSearch(CARDS[0], parseCardSearchQuery("mr mime"))).toBe(false);
  });
  it("matches a bare number as an EXACT primary, never a substring", () => {
    // "4" finds card 4, not 122 (which contains no 4) nor 165.
    const four = parseCardSearchQuery("4");
    expect(matchesSetCardSearch(CARDS[1], four)).toBe(true); // 4/165
    expect(matchesSetCardSearch(CARDS[2], four)).toBe(true); // 4/102
    expect(matchesSetCardSearch(CARDS[0], four)).toBe(false); // 1/165
  });
  it("matches a slash number on both primary and denominator", () => {
    const p = parseCardSearchQuery("4/102");
    expect(matchesSetCardSearch(CARDS[2], p)).toBe(true); // 4/102
    expect(matchesSetCardSearch(CARDS[1], p)).toBe(false); // 4/165 (wrong total)
  });
  it("matches a letter-prefixed number as a substring on the printed string", () => {
    const p = parseCardSearchQuery("TG12");
    expect(matchesSetCardSearch(CARDS[4], p)).toBe(true);
    expect(matchesSetCardSearch(CARDS[1], p)).toBe(false);
  });
  it("combines a name and a number (the omnibox case)", () => {
    const p = parseCardSearchQuery("charizard 4");
    expect(matchesSetCardSearch(CARDS[1], p)).toBe(true); // Charizard ex 4/165
    expect(matchesSetCardSearch(CARDS[2], p)).toBe(false); // Charmander 4/102
  });
});

describe("filterSetCards", () => {
  it("returns a copy unchanged for an empty/whitespace term", () => {
    expect(filterSetCards(CARDS, "").map((c) => c.id)).toEqual(CARDS.map((c) => c.id));
    expect(filterSetCards(CARDS, "   ").length).toBe(CARDS.length);
  });
  it("filters by name", () => {
    expect(filterSetCards(CARDS, "char").map((c) => c.id)).toEqual(["b", "c"]);
  });
});

describe("sortSetCards", () => {
  it("keeps card-number ascending order as-is (the input order)", () => {
    expect(sortSetCards(CARDS, "card_number_asc").map((c) => c.id)).toEqual([
      "a", "b", "c", "d", "e",
    ]);
    // The implicit default and relevance leave the card-number order in place.
    expect(sortSetCards(CARDS, "card_number").map((c) => c.id)).toEqual([
      "a", "b", "c", "d", "e",
    ]);
  });
  it("reverses for card-number descending", () => {
    expect(sortSetCards(CARDS, "card_number_desc").map((c) => c.id)).toEqual([
      "e", "d", "c", "b", "a",
    ]);
  });
  it("sorts by name", () => {
    expect(sortSetCards(CARDS, "name_asc").map((c) => c.name)[0]).toBe("Bulbasaur");
    expect(sortSetCards(CARDS, "name_desc").map((c) => c.name)[0]).toBe("Pikachu");
  });
  it("sorts by price with unpriced cards last in BOTH directions", () => {
    const low = sortSetCards(CARDS, "price_low");
    expect(low.map((c) => c.id)).toEqual(["d", "a", "e", "b", "c"]);
    expect(low[low.length - 1].id).toBe("c"); // null price last
    const high = sortSetCards(CARDS, "price_high");
    expect(high.map((c) => c.id)).toEqual(["b", "e", "a", "d", "c"]);
    expect(high[high.length - 1].id).toBe("c"); // null price still last
  });
  it("does not mutate the input array", () => {
    const before = CARDS.map((c) => c.id);
    sortSetCards(CARDS, "card_number_desc");
    expect(CARDS.map((c) => c.id)).toEqual(before);
  });
});

describe("filterAndSortSetCards", () => {
  it("filters then sorts", () => {
    const out = filterAndSortSetCards(CARDS, { search: "char", sort: "price_high" });
    expect(out.map((c) => c.id)).toEqual(["b", "c"]); // Charizard ex (9999) before unpriced Charmander
  });
});
