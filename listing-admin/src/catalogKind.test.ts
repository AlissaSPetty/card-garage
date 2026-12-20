import { describe, expect, it } from "vitest";
import { isSingleCard } from "./catalogKind";
import { isSealedProduct } from "./CardPricingPanel";

/**
 * Mirrors SQL public.catalog_is_single(card_number, rarity, name)
 * (20261116000000). Cases are the measured prod categories: the 595 unnumbered
 * real cards that were in no grid, the 1,282 'Code Card' rows that stay hidden,
 * and ordinary sealed product.
 */
const row = (card_number: string | null, rarity: string | null, name = "Card") => ({
  card_number,
  rarity,
  name,
});

describe("isSingleCard", () => {
  it("a printed collector number is always a single", () => {
    expect(isSingleCard(row("4/102", "Rare Holo", "Charizard"))).toBe(true);
    expect(isSingleCard(row("SWSH005", null, "Meowth VMAX"))).toBe(true);
    // Even a numbered row with a code-card name: the number wins (as in SQL).
    expect(isSingleCard(row("1", "Code Card", "Code Card - X"))).toBe(true);
  });

  it("an unnumbered card with a rarity is a single (Victory Medals, Jumbo promos, WCD cards)", () => {
    expect(isSingleCard(row(null, "Promo", "Victory Medal - 2010-2011 (Battle Road Spring)"))).toBe(true);
    expect(isSingleCard(row("", "Promo", "Zorua and Celebi (Black and White Tour Promo)"))).toBe(true);
    expect(isSingleCard(row("  ", "Common", "Grass Energy"))).toBe(true);
    // 'None' and 'Unconfirmed' are real catalog rarity values, not blanks.
    expect(isSingleCard(row(null, "None", "Pikachu"))).toBe(true);
    expect(isSingleCard(row(null, "Unconfirmed", "Pikachu"))).toBe(true);
  });

  it("code cards are never singles (rarity or name), so they stay hidden", () => {
    expect(isSingleCard(row(null, "Code Card", "Code Card - Scarlet & Violet Booster"))).toBe(false);
    expect(isSingleCard(row(null, "code card ", "Whatever"))).toBe(false);
    expect(isSingleCard(row(null, "Promo", "Online CODE CARD Pack"))).toBe(false);
  });

  it("blank number + blank rarity is sealed product, not a single", () => {
    expect(isSingleCard(row(null, null, "Prismatic Evolutions Elite Trainer Box"))).toBe(false);
    expect(isSingleCard(row("", "  ", "Booster Bundle"))).toBe(false);
  });

  it("an absent rarity is treated as blank (narrow row types)", () => {
    expect(isSingleCard({ card_number: null })).toBe(false);
    expect(isSingleCard({ card_number: "12" })).toBe(true);
  });
});

describe("isSealedProduct", () => {
  it("is the complement of isSingleCard, so an owned unnumbered card is not sealed", () => {
    expect(isSealedProduct(row(null, "Promo", "Victory Medal"))).toBe(false);
    expect(isSealedProduct(row(null, null, "Booster Box"))).toBe(true);
    expect(isSealedProduct(row("4/102", "Rare", "Charizard"))).toBe(false);
    expect(isSealedProduct(null)).toBe(true);
  });
});
