import {
  BROWSE_ESTIMATE_MIN_SAMPLE,
  browseAskingEstimateCents,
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

describe("browseAskingEstimateCents", () => {
  it("returns the lower quartile, not the median", () => {
    // 5 listings: P25 index = 0.25 * 4 = 1 exactly
    expect(browseAskingEstimateCents([100, 200, 300, 400, 500])).toBe(200);
    // Median would be 300 — the hope-premium midpoint we are moving off of.
  });

  it("interpolates between ranks when P25 falls between two listings", () => {
    // 4 listings: idx = 0.25 * 3 = 0.75 → 100 + 0.75 * (200 - 100) = 175
    expect(browseAskingEstimateCents([100, 200, 300, 400])).toBe(175);
  });

  it("sits well below the median on a launch-week-shaped spread", () => {
    // Hype-priced tail: cheap end is where transactions happen.
    const asking = [40000, 45000, 65000, 85000, 90000, 120000, 133000];
    const p25 = browseAskingEstimateCents(asking)!;
    expect(p25).toBe(55000); // idx 1.5 → midpoint of 45000/65000
    expect(p25).toBeLessThan(85000); // the median it replaces
  });

  it("handles unsorted input", () => {
    expect(browseAskingEstimateCents([500, 100, 300, 200, 400])).toBe(200);
  });

  it("returns the sole listing for a single-item sample", () => {
    expect(browseAskingEstimateCents([777])).toBe(777);
  });

  it("filters invalid prices and returns null when nothing valid remains", () => {
    expect(browseAskingEstimateCents([0, -5, Number.NaN])).toBeNull();
    expect(browseAskingEstimateCents([])).toBeNull();
    expect(browseAskingEstimateCents([0, 100, 200, 300, 400, -1])).toBe(175);
  });
});
