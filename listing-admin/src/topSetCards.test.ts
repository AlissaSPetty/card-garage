import { describe, expect, it } from "vitest";
import { rankTopSetCards, TOP_SET_CARDS_LIMIT, type TopSetCardRow } from "./topSetCards";

function row(
  id: string,
  priceCents: number | null,
  holo: { market_cents?: number | null; low_cents?: number | null; direct_cents?: number | null } | null,
): TopSetCardRow {
  return {
    id,
    name: `Card ${id}`,
    image_url: null,
    card_number: `${id}/128`,
    tcgplayer_price_cents: priceCents,
    tcgplayer_prices_by_finish: holo
      ? { Holofoil: { market_cents: null, low_cents: null, direct_cents: null, ...holo } }
      : null,
    set_release_date: "2026-09-16",
  };
}

describe("rankTopSetCards", () => {
  it("ranks market-backed cards ahead of asking-only ones (the Mew B/RGB case)", () => {
    // Fetched price-desc, as the feature queries order them.
    const ranked = rankTopSetCards([
      row("rgb-r", 600027, { market_cents: 600027, low_cents: 493599 }),
      row("rgb-b", 380000, { low_cents: 380000 }), // single asking listing, no market
      row("rgb-g", 373875, { market_cents: 373875, low_cents: 349999 }),
      row("mew-ex", 9284, { market_cents: 9284 }),
    ]);
    expect(ranked.map((c) => c.id)).toEqual(["rgb-r", "rgb-g", "mew-ex", "rgb-b"]);
    expect(ranked.map((c) => c.priceBasis)).toEqual(["market", "market", "market", "low"]);
  });

  it("keeps price order within the asking group, and treats direct as asking", () => {
    const ranked = rankTopSetCards([
      row("a1", 900, { low_cents: 900 }),
      row("a2", 800, { direct_cents: 800 }),
      row("m1", 100, { market_cents: 100 }),
    ]);
    expect(ranked.map((c) => c.id)).toEqual(["m1", "a1", "a2"]);
    expect(ranked[2]?.priceBasis).toBe("direct");
  });

  it("ranks an unknown basis with the market-backed group and leaves it unbadged", () => {
    const ranked = rankTopSetCards([
      row("asking", 500, { low_cents: 500 }),
      row("legacy", 400, null), // no usable by-finish JSON
    ]);
    expect(ranked.map((c) => c.id)).toEqual(["legacy", "asking"]);
    expect(ranked[0]?.priceBasis).toBeNull();
  });

  it("caps at the carousel size AFTER re-ranking, so asking cards fall off first", () => {
    const rows = [
      row("asking", 99_999, { low_cents: 99_999 }),
      ...Array.from({ length: TOP_SET_CARDS_LIMIT + 5 }, (_, i) =>
        row(`m${i}`, 5000 - i, { market_cents: 5000 - i }),
      ),
    ];
    const ranked = rankTopSetCards(rows);
    expect(ranked).toHaveLength(TOP_SET_CARDS_LIMIT);
    expect(ranked.some((c) => c.id === "asking")).toBe(false);
    expect(ranked[0]?.id).toBe("m0");
  });

  it("maps the tile fields the carousel renders", () => {
    const [tile] = rankTopSetCards([row("x", 1234, { market_cents: 1234 })]);
    expect(tile).toMatchObject({
      id: "x",
      name: "Card x",
      cardNumber: "x/128",
      priceCents: 1234,
      setReleaseDate: "2026-09-16",
      finishes: ["Holo"],
    });
  });
});
