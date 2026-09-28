import { describe, expect, it } from "vitest";
import { resolveDealAnchors } from "./dealAnchors";

// The discount/savings numbers now come from the view (headline_discount_pct /
// headline_savings_cents); this module only picks the anchors, and its choice
// must match the view's h.anchor_cents rule (lower anchor; comp on a tie or
// when TCGplayer is null/<= 0).
describe("resolveDealAnchors", () => {
  it("uses TCGplayer as the headline when it is the lower anchor, and reports the comp as a footnote", () => {
    const result = resolveDealAnchors({ sold_avg_cents: 18000, tcg_market_cents: 15000 });
    expect(result.headline).toEqual({ kind: "tcg", cents: 15000 });
    expect(result.footnote).toEqual({ kind: "comp", cents: 18000 });
  });

  it("uses the comp as the headline when it is the lower anchor, and reports TCGplayer as a footnote", () => {
    const result = resolveDealAnchors({ sold_avg_cents: 15000, tcg_market_cents: 18000 });
    expect(result.headline).toEqual({ kind: "comp", cents: 15000 });
    expect(result.footnote).toEqual({ kind: "tcg", cents: 18000 });
  });

  it("prefers the comp on a tie, still surfacing TCGplayer as a footnote", () => {
    const result = resolveDealAnchors({ sold_avg_cents: 16000, tcg_market_cents: 16000 });
    expect(result.headline).toEqual({ kind: "comp", cents: 16000 });
    // Equal anchors still surface the other one as a footnote — it's real
    // corroborating data, just not the stronger claim.
    expect(result.footnote).toEqual({ kind: "tcg", cents: 16000 });
  });

  it("treats a null TCGplayer price as comp-only, with no footnote", () => {
    const result = resolveDealAnchors({ sold_avg_cents: 18000, tcg_market_cents: null });
    expect(result.headline).toEqual({ kind: "comp", cents: 18000 });
    expect(result.footnote).toBeNull();
  });

  it("treats a zero TCGplayer price as absent, not as a $0 baseline", () => {
    const result = resolveDealAnchors({ sold_avg_cents: 18000, tcg_market_cents: 0 });
    expect(result.headline).toEqual({ kind: "comp", cents: 18000 });
    expect(result.footnote).toBeNull();
  });

  it("treats a negative TCGplayer price as absent", () => {
    const result = resolveDealAnchors({ sold_avg_cents: 18000, tcg_market_cents: -5 });
    expect(result.headline).toEqual({ kind: "comp", cents: 18000 });
    expect(result.footnote).toBeNull();
  });
});
