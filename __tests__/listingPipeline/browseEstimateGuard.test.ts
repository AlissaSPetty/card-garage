import {
  BROWSE_ESTIMATE_MIN_SAMPLE,
  browseEstimateAcceptable,
  SOLD_COMP_RATIO_MAX,
  SOLD_COMP_RATIO_MIN,
} from "../../supabase/functions/_shared/listing/browse_estimate_guard";

describe("browseEstimateAcceptable", () => {
  it("rejects samples below the minimum regardless of price", () => {
    expect(browseEstimateAcceptable(1000, BROWSE_ESTIMATE_MIN_SAMPLE - 1, 1000))
      .toBe(false);
    // The real-world failure this guard exists for: Entei Star, $850 median
    // from 3 active listings vs a $0.99 TCGplayer price.
    expect(browseEstimateAcceptable(85000, 3, 99)).toBe(false);
  });

  it("rejects medians outside the sold_comp_ratio_ok band", () => {
    expect(browseEstimateAcceptable(401, 10, 100)).toBe(false); // > 4.0x
    expect(browseEstimateAcceptable(24, 10, 100)).toBe(false); // < 0.25x
  });

  it("accepts in-band medians with sufficient sample", () => {
    expect(browseEstimateAcceptable(100, BROWSE_ESTIMATE_MIN_SAMPLE, 100))
      .toBe(true);
    expect(browseEstimateAcceptable(400, 10, 100)).toBe(true); // 4.0x inclusive
    expect(browseEstimateAcceptable(25, 10, 100)).toBe(true); // 0.25x inclusive
  });

  it("degrades to sample-size-only when there is no TCG baseline", () => {
    expect(browseEstimateAcceptable(1_000_000, 10, null)).toBe(true);
    expect(browseEstimateAcceptable(1_000_000, 2, null)).toBe(false);
    expect(browseEstimateAcceptable(1000, 10, 0)).toBe(true);
  });

  it("rejects missing or non-positive medians", () => {
    expect(browseEstimateAcceptable(null, 10, 100)).toBe(false);
    expect(browseEstimateAcceptable(0, 10, 100)).toBe(false);
    expect(browseEstimateAcceptable(Number.NaN, 10, 100)).toBe(false);
  });

  it("bounds mirror sold_comp_ratio_ok (migration 20260702130000)", () => {
    expect(SOLD_COMP_RATIO_MIN).toBe(0.25);
    expect(SOLD_COMP_RATIO_MAX).toBe(4.0);
  });
});
