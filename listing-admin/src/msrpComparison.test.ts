import { describe, expect, it } from "vitest";
import { msrpComparison, msrpDisplay, TYPICAL_MSRP_TITLE } from "./msrpComparison";

describe("msrpComparison", () => {
  it("returns null when no MSRP is recorded — the common case, most rows are null", () => {
    for (const msrp of [null, undefined, 0, -100]) expect(msrpComparison(msrp, 12900)).toBeNull();
  });

  it.each([null, undefined, 0])("shows MSRP alone when the market price is %s", (market) => {
    expect(msrpComparison(9999, market)).toEqual({
      msrpCents: 9999,
      changeCents: null,
      changePercent: null,
      changeLabel: null,
      stance: null,
    });
  });

  it.each([
    // msrp, market, label, stance
    [10000, 24000, "+$140.00 (+140%)", "above"],
    [10000, 7500, "-$25.00 (-25%)", "below"],
    [2694, 16513, "+$138.19 (+513%)", "above"],
    [10000, 10301, "+$3.01 (+3%)", "above"],
    [10000, 10300, "+$3.00 (+3%)", "at"],
    [10000, 9700, "-$3.00 (-3%)", "at"],
    [10000, 9699, "-$3.01 (-3%)", "below"],
    [10000, 10050, "+$0.50 (+0.5%)", "at"],
    [16164, 16163, "-$0.01 (<0.1%)", "at"],
    [10000, 10000, "at MSRP", "at"],
  ])("compares MSRP %i with market %i as %s", (msrp, market, label, stance) => {
    const r = msrpComparison(msrp, market);
    expect(r?.changeLabel).toBe(label);
    expect(r?.stance).toBe(stance);
    expect(r?.changeCents).toBe(market - msrp);
  });

  it("keeps the unrounded percentage for callers that rank by it", () => {
    expect(msrpComparison(10000, 12345)?.changePercent).toBeCloseTo(23.45, 5);
  });
});

describe("msrpDisplay", () => {
  it("marks a product-type default as an estimate", () => {
    expect(msrpDisplay("type_default")).toEqual({
      isEstimate: true,
      label: "Typical MSRP",
      valuePrefix: "≈\u00a0",
      title: TYPICAL_MSRP_TITLE,
    });
  });

  it.each(["manual", "override", "feed:bestbuy", null, undefined])("renders %s as plain MSRP", (s) => {
    expect(msrpDisplay(s)).toEqual({ isEstimate: false, label: "MSRP", valuePrefix: "", title: undefined });
  });
});
