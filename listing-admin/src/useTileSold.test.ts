import { describe, expect, it, vi } from "vitest";
import type { MarketSoldCompRow } from "./catalogTile";
import { soldLine } from "./useTileSold";

vi.mock("./supabaseClient", () => ({ supabase: {} }));

const card = {
  id: "c",
  name: "Card",
  image_url: null,
  tcgplayer_price_cents: 10000,
  tcgplayer_prices_by_finish: { Normal: { market_cents: 10000 } },
};
const comp = (over: Partial<MarketSoldCompRow>) =>
  ({ card_type: "Normal", average_price_cents: 9500, sample_size: 6, source: "observed", ...over }) as MarketSoldCompRow;

describe("soldLine", () => {
  it("says sold only for real sales", () => {
    expect(soldLine(card, comp({}))).toBe("Sold for about $95");
    expect(soldLine(card, comp({ source: "pricecharting", sample_size: null }))).toBe("Sold for about $95");
    expect(soldLine(card, comp({ source: "browse_estimate" }))).toBe("$95 asking on eBay");
    expect(soldLine(card, comp({ source: null }))).toBeNull();
  });

  it("leaves out empty results and figures under review", () => {
    expect(soldLine(card, undefined)).toBeNull();
    expect(soldLine(card, comp({ sample_size: 0 }))).toBeNull();
    expect(soldLine(card, comp({ average_price_cents: 100000, sample_size: 1 }))).toBeNull();
  });
});
