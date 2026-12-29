import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CollectionLot } from "../useCollectionLots";
import {
  listingCompare,
  lotChangePct,
  ordinal,
  paidSummary,
  price,
  saleTag,
  settlingNote,
  sinceRelease,
  soldView,
  trustReasons,
  unsavedCount,
  type SoldCompRow,
} from "./model";

const NOW = new Date("2026-12-29T12:00:00Z");
beforeEach(() => void vi.useFakeTimers({ now: NOW }));
afterEach(() => void vi.useRealTimers());

const CARD = {
  tcgplayer_price_cents: 5000,
  tcgplayer_prices_by_finish: { Normal: { market_cents: 5000 } },
  set_release_date: null,
} as Parameters<typeof soldView>[2];

const row = (over: Partial<SoldCompRow> = {}): SoldCompRow => ({
  card_type: "Normal",
  average_price_cents: 4900,
  sample_size: 6,
  updated_at: "2026-12-28T12:00:00Z",
  source: "observed",
  source_confidence: 0.8,
  last_checked_at: "2026-12-29T00:00:00Z",
  min_price_cents: 4500,
  max_price_cents: 5200,
  most_recent_sold_price_cents: null,
  most_recent_sold_end_at: null,
  launch_week_included: null,
  ...over,
});

const lot = (over: Partial<CollectionLot>): CollectionLot =>
  ({ id: "l", card_type: "Normal", grading_company: null, grade: null, quantity: 1, price_cents: null, ...over }) as CollectionLot;

describe("words", () => {
  it("prices drop empty cents", () => {
    expect([price(330000), price(8803), price(0)]).toEqual(["$3,300", "$88.03", "$0"]);
  });
  it("ordinals handle the teens", () => {
    expect([1, 2, 3, 4, 11, 12, 13, 21, 102, 111].map(ordinal)).toEqual([
      "1st", "2nd", "3rd", "4th", "11th", "12th", "13th", "21st", "102nd", "111th",
    ]);
  });
});

describe("soldView", () => {
  it("tells not checked, none and asking apart from sold", () => {
    expect(soldView(undefined, "Normal", CARD, false)).toEqual({ is: "unchecked" });
    expect(soldView(row({ sample_size: 0 }), "Normal", CARD, false).is).toBe("none");
    expect(soldView(row({ average_price_cents: null }), "Normal", CARD, false).is).toBe("none");
    expect(soldView(row({ source: "browse_estimate" }), "Normal", CARD, false).is).toBe("asking");
    expect(soldView(row(), "Normal", CARD, false)).toMatchObject({ is: "sold", cents: 4900, off: false });
  });

  it("a source without a count is still sold", () => {
    expect(soldView(row({ source: "pricecharting", sample_size: null }), "Normal", CARD, false)).toMatchObject({
      is: "sold",
      count: null,
    });
  });

  it("flags a price far from TCGplayer", () => {
    expect(soldView(row({ average_price_cents: 700, sample_size: 1 }), "Normal", CARD, false)).toMatchObject({
      off: true,
      below: true,
    });
  });
});

it("trustReasons says how many sales, and that few is less sure", () => {
  expect(trustReasons(row({ sample_size: 1 }), "Normal", CARD)[0]).toEqual({
    title: "1 real eBay sale",
    sub: "Fewer than 3 counts as less sure",
  });
  expect(trustReasons(row({ launch_week_included: true }), "Normal", CARD).map((r) => r.title)).toContain(
    "Includes release week",
  );
});

describe("listingCompare", () => {
  const sold = soldView(row(), "Normal", CARD, false);
  it("compares with real sales first", () => {
    expect(listingCompare(2400, sold, 5000)).toBe("$25 less than it’s been selling for");
    expect(listingCompare(4910, sold, 5000)).toBe("About what it’s been selling for");
  });
  it("falls back to TCGplayer when the sale price is off or only asked", () => {
    const asking = soldView(row({ source: "browse_estimate" }), "Normal", CARD, false);
    expect(listingCompare(6000, asking, 5000)).toBe("$10 more than TCGplayer’s price");
    expect(listingCompare(6000, undefined, null)).toBe("No recent sales to compare");
  });
});

describe("new releases", () => {
  it("counts days, by kind", () => {
    expect(settlingNote("2026-12-26", false)?.title).toBe("Day 3 of 60");
    expect(settlingNote("2026-12-26", true)?.title).toBe("Day 3 of 45");
    expect(settlingNote("2027-01-20", false)?.title).toBe("Not out yet");
    expect(settlingNote("2026-01-01", false)).toBeNull();
    expect(settlingNote(null, false)).toBeNull();
  });
  it("compares with the first price", () => {
    expect(sinceRelease(40000, 30000, "2026-12-01")).toMatchObject({ percent: -25, words: "$400 then, $300 now" });
    expect(sinceRelease(0, 30000, "2026-12-01")).toBeNull();
  });
  it("tags early sales by the day they sold", () => {
    expect(saleTag("2026-11-30T12:00:00Z", "2026-12-01")).toBe("Presale");
    expect(saleTag("2026-12-04T12:00:00Z", "2026-12-01")).toBe("Release week");
    expect(saleTag("2026-12-20T12:00:00Z", "2026-12-01")).toBeNull();
    expect(saleTag("2026-12-20T12:00:00Z", null)).toBeNull();
  });
});

describe("copies", () => {
  const unit = (k: { finish: string } | { company: string; grade: string }) => ("finish" in k ? 1000 : null);

  it("paid and worth cover the same copies", () => {
    const lots = [
      lot({ quantity: 2, price_cents: 400 }),
      lot({ quantity: 5 }),
      lot({ price_cents: 9000, grading_company: "PSA", grade: "10" }),
    ];
    expect(paidSummary(lots, unit)).toEqual({ copies: 2, paidCents: 800, eachCents: 400, worthCents: 2000 });
    expect(paidSummary([lot({})], unit)).toBeNull();
    expect(paidSummary([lot({ price_cents: 300 })], () => null)).toMatchObject({ paidCents: 300, worthCents: null });
  });
  it("change since bought; nothing to say about a free copy", () => {
    expect(lotChangePct(lot({ price_cents: 500 }), 1000)).toBe(100);
    expect(lotChangePct(lot({ price_cents: 0 }), 1000)).toBeNull();
    expect(lotChangePct(lot({ price_cents: 500 }), null)).toBeNull();
  });
  it("counts copies with no saved row, per kind", () => {
    const lots = [lot({ quantity: 2 }), lot({ grading_company: "PSA", grade: "9", quantity: 1 })];
    expect(unsavedCount(lots, { finish: "Normal" }, 5)).toBe(3);
    expect(unsavedCount(lots, { company: "PSA", grade: "9" }, 1)).toBe(0);
    expect(unsavedCount(lots, { finish: "Normal" }, 1)).toBe(0);
  });
});
