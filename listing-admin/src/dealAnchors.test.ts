import { describe, expect, it } from "vitest";
import { resolveDealAnchors } from "./dealAnchors";

describe("resolveDealAnchors", () => {
  it("uses TCGplayer as the headline when it is the lower anchor, and reports the comp as a footnote", () => {
    const result = resolveDealAnchors({
      bin_price_cents: 10000,
      sold_avg_cents: 18000,
      tcg_market_cents: 15000,
    });
    expect(result.headline).toEqual({ kind: "tcg", cents: 15000 });
    expect(result.footnote).toEqual({ kind: "comp", cents: 18000 });
    // round((1 - 100/150) * 100) = 33
    expect(result.discountPct).toBe(33);
    expect(result.savingsCents).toBe(5000);
  });

  it("uses the comp as the headline when it is the lower anchor, and reports TCGplayer as a footnote", () => {
    const result = resolveDealAnchors({
      bin_price_cents: 10000,
      sold_avg_cents: 15000,
      tcg_market_cents: 18000,
    });
    expect(result.headline).toEqual({ kind: "comp", cents: 15000 });
    expect(result.footnote).toEqual({ kind: "tcg", cents: 18000 });
    expect(result.discountPct).toBe(33);
    expect(result.savingsCents).toBe(5000);
  });

  it("prefers the comp on a tie, with no footnote implied by the tie alone", () => {
    const result = resolveDealAnchors({
      bin_price_cents: 8000,
      sold_avg_cents: 16000,
      tcg_market_cents: 16000,
    });
    expect(result.headline).toEqual({ kind: "comp", cents: 16000 });
    // Equal anchors still surface the other one as a footnote — it's real
    // corroborating data, just not the stronger claim.
    expect(result.footnote).toEqual({ kind: "tcg", cents: 16000 });
    expect(result.discountPct).toBe(50);
    expect(result.savingsCents).toBe(8000);
  });

  it("treats a null TCGplayer price as comp-only, with no footnote — matching discount_pct's own comp-based math", () => {
    const result = resolveDealAnchors({
      bin_price_cents: 10000,
      sold_avg_cents: 18000,
      tcg_market_cents: null,
    });
    expect(result.headline).toEqual({ kind: "comp", cents: 18000 });
    expect(result.footnote).toBeNull();
    // Matches market_deal_finder's discount_pct for this same input exactly.
    expect(result.discountPct).toBe(44);
    expect(result.savingsCents).toBe(8000);
  });

  it("treats a zero TCGplayer price as absent, not as a $0 baseline", () => {
    const result = resolveDealAnchors({
      bin_price_cents: 10000,
      sold_avg_cents: 18000,
      tcg_market_cents: 0,
    });
    expect(result.headline).toEqual({ kind: "comp", cents: 18000 });
    expect(result.footnote).toBeNull();
    expect(result.discountPct).toBe(44);
  });

  it("rounds discount_pct the same way the SQL view does for a non-half fraction", () => {
    // 1 - 667/1000 = 0.333 -> 33.3% -> rounds to 33, matching
    // round((1 - bin/comp) * 100)::int in market_deal_finder for the same
    // inputs. (An exact .5-fraction case is deliberately not asserted here:
    // Postgres numeric round() and JS's Math.round both round half away from
    // zero, but binary floating-point division can land a hair off .5 either
    // way — e.g. 1 - 675/1000 computes as 0.32499999999999996 in JS float
    // arithmetic — so bit-exact agreement on a contrived half-case isn't
    // guaranteed and isn't the property this test needs to prove.)
    const a = resolveDealAnchors({
      bin_price_cents: 667,
      sold_avg_cents: 1000,
      tcg_market_cents: null,
    });
    expect(a.discountPct).toBe(33);
  });
});
