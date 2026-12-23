import { describe, expect, it } from "vitest";
import { msrpComparison, msrpDisplay, TYPICAL_MSRP_TITLE } from "./msrpComparison";

describe("msrpComparison", () => {
  it("returns null when no MSRP is recorded — the common case, most rows are null", () => {
    expect(msrpComparison(null, 12900)).toBeNull();
    expect(msrpComparison(undefined, 12900)).toBeNull();
    expect(msrpComparison(0, 12900)).toBeNull();
    expect(msrpComparison(-100, 12900)).toBeNull();
  });

  it("shows MSRP alone when there is no market price to compare", () => {
    expect(msrpComparison(9999, null)).toEqual({
      msrpCents: 9999,
      multiple: null,
      multipleLabel: null,
      stance: null,
    });
    expect(msrpComparison(9999, 0)?.multipleLabel).toBeNull();
  });

  it("labels product trading above MSRP", () => {
    const r = msrpComparison(10000, 24000);
    expect(r?.multipleLabel).toBe("2.4× MSRP");
    expect(r?.stance).toBe("above");
  });

  it("labels product trading below MSRP", () => {
    const r = msrpComparison(10000, 7500);
    expect(r?.multipleLabel).toBe("0.8× MSRP");
    expect(r?.stance).toBe("below");
  });

  it("collapses near-MSRP prices to 'at MSRP' instead of 1.0x noise", () => {
    expect(msrpComparison(10000, 10000)?.multipleLabel).toBe("at MSRP");
    expect(msrpComparison(10000, 10250)?.multipleLabel).toBe("at MSRP");
    expect(msrpComparison(10000, 9750)?.multipleLabel).toBe("at MSRP");
    expect(msrpComparison(10000, 10000)?.stance).toBe("at");
  });

  it("leaves the tolerance band as soon as drift is real", () => {
    expect(msrpComparison(10000, 10500)?.multipleLabel).toBe("1.1× MSRP");
    expect(msrpComparison(10000, 9000)?.multipleLabel).toBe("0.9× MSRP");
  });

  it("drops false precision on big multiples", () => {
    expect(msrpComparison(10000, 243000)?.multipleLabel).toBe("24× MSRP");
    expect(msrpComparison(10000, 95000)?.multipleLabel).toBe("9.5× MSRP");
  });

  it("keeps the exact multiple available for callers that want it", () => {
    expect(msrpComparison(10000, 24000)?.multiple).toBeCloseTo(2.4, 5);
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
