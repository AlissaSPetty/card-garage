import { describe, expect, it } from "vitest";
import {
  soldCompFlagged,
  soldCompFlaggedForFinish,
  SOLD_COMP_RATIO_MAX,
  SOLD_COMP_RATIO_MIN,
} from "./soldCompSource";

// Mirrors SQL public.sold_comp_ratio_ok() (migration 20260702130000).
// If these bounds change, the SQL function must change in the same PR.
describe("soldCompFlagged", () => {
  it("is not flagged inside the plausible band", () => {
    expect(soldCompFlagged(1000, 1000)).toBe(false); // ratio 1.0
    expect(soldCompFlagged(250, 1000)).toBe(false); // ratio 0.25 (inclusive)
    expect(soldCompFlagged(4000, 1000)).toBe(false); // ratio 4.0 (inclusive)
  });

  it("flags implausibly low and high comps", () => {
    expect(soldCompFlagged(249, 1000)).toBe(true); // below 0.25
    expect(soldCompFlagged(4001, 1000)).toBe(true); // above 4.0
    expect(soldCompFlagged(99900, 500)).toBe(true); // $999 comp on a $5 card
  });

  it("never flags without a comp or a baseline", () => {
    expect(soldCompFlagged(null, 1000)).toBe(false);
    expect(soldCompFlagged(undefined, 1000)).toBe(false);
    expect(soldCompFlagged(1000, null)).toBe(false);
    expect(soldCompFlagged(1000, undefined)).toBe(false);
    expect(soldCompFlagged(1000, 0)).toBe(false);
  });

  it("keeps bounds in sync with the SQL definition", () => {
    expect(SOLD_COMP_RATIO_MIN).toBe(0.25);
    expect(SOLD_COMP_RATIO_MAX).toBe(4.0);
  });
});

// Mirrors admin_sold_comp_outliers' per-finish baseline (migration
// 20260718000000): a comp is judged against its own finish's market price.
describe("soldCompFlaggedForFinish", () => {
  // The 2026-07-08 audit's false positive: $369.99 RH comp on a card whose
  // RH market is $534 but whose Normal (card-level) price is $25.
  const card = {
    tcgplayer_prices_by_finish: {
      Normal: { market_cents: 2500 },
      "Reverse Holofoil": { market_cents: 53400 },
    },
    tcgplayer_price_cents: 2500,
  };

  it("judges a comp against its own finish's market price", () => {
    expect(soldCompFlaggedForFinish(36999, "Reverse Holo", card)).toBe(false); // 0.69x of RH
    expect(soldCompFlaggedForFinish(36999, "Normal", card)).toBe(true); // 14.8x of Normal
  });

  it("catches comps cheap against their finish but plausible vs card-level", () => {
    // The audit's hidden real outlier: $2.85 RH comp passing because the
    // Normal price was cheap.
    expect(soldCompFlaggedForFinish(285, "Reverse Holo", card)).toBe(true); // 0.005x of RH
    expect(soldCompFlaggedForFinish(285, "Normal", { tcgplayer_price_cents: 285 })).toBe(false);
  });

  it("falls back to card-level when the finish has no market price", () => {
    expect(soldCompFlaggedForFinish(10001, "Holo", card)).toBe(true); // 4.0x+ vs 2500 card-level
    expect(soldCompFlaggedForFinish(2500, "Holo", card)).toBe(false);
  });

  it("never flags without a comp, card, or usable baseline", () => {
    expect(soldCompFlaggedForFinish(null, "Normal", card)).toBe(false);
    expect(soldCompFlaggedForFinish(1000, "Normal", null)).toBe(false);
    expect(soldCompFlaggedForFinish(1000, "Normal", {})).toBe(false);
    expect(soldCompFlaggedForFinish(1000, null, card)).toBe(false); // no finish → card-level 2500, 0.4x ok
  });
});
