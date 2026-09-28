import { describe, expect, it } from "vitest";
import {
  DEFAULT_GRADING_ASSUMPTIONS,
  breakEvenGradedPriceCents,
  computeGradingRoi,
  isHeadlineGrade,
  rawValueCents,
  totalOutlayCents,
  type GradingRoiAssumptions,
} from "./gradingRoi";
import type { GradedSummaryRow } from "./gradedSummaries";

function summary(over: Partial<GradedSummaryRow> = {}): GradedSummaryRow {
  return {
    grading_company: "PSA",
    grade: "10",
    sale_count: 12,
    average_price_cents: 50000,
    median_price_cents: 48000,
    min_price_cents: 40000,
    max_price_cents: 60000,
    smart_price_cents: 49000,
    smart_price_confidence: "high",
    market_trend: "up",
    updated_at: "2026-07-20T00:00:00Z",
    ...over,
  };
}

const A: GradingRoiAssumptions = { ...DEFAULT_GRADING_ASSUMPTIONS, rawCostCents: 10000 };

describe("totalOutlayCents", () => {
  it("sums the raw card and every per-card cost", () => {
    // 10000 raw + 1999 grading + 300 + 300 + 500 ship
    expect(totalOutlayCents(A)).toBe(13099);
  });
});

describe("breakEvenGradedPriceCents", () => {
  it("grosses the outlay up by the sale fee, not down", () => {
    const be = breakEvenGradedPriceCents(A)!;
    expect(be).toBe(Math.round(13099 / (1 - 0.1325)));
    // Sanity: selling exactly at break-even nets ~zero profit.
    const [row] = computeGradingRoi([summary({ smart_price_cents: be })], A);
    expect(Math.abs(row.profitCents)).toBeLessThanOrEqual(1);
  });

  it("returns null when fees swallow the whole sale", () => {
    expect(breakEvenGradedPriceCents({ ...A, sellFeeRate: 1 })).toBeNull();
  });
});

describe("computeGradingRoi", () => {
  it("nets out the marketplace cut before subtracting costs", () => {
    const [row] = computeGradingRoi([summary()], A);
    expect(row.gradedPriceCents).toBe(49000); // smart price wins the coalesce
    expect(row.netProceedsCents).toBe(Math.round(49000 * 0.8675));
    expect(row.profitCents).toBe(row.netProceedsCents - 13099);
    expect(row.roi).toBeCloseTo(row.profitCents / 13099, 10);
  });

  it("reports a loss when the grade does not clear the fees", () => {
    const [row] = computeGradingRoi(
      [summary({ grade: "6", smart_price_cents: 8000, median_price_cents: null })],
      A,
    );
    expect(row.profitCents).toBeLessThan(0);
    expect(row.roi).toBeLessThan(0);
  });

  it("falls back median → average when there is no smart price", () => {
    const [byMedian] = computeGradingRoi([summary({ smart_price_cents: null })], A);
    expect(byMedian.gradedPriceCents).toBe(48000);
    const [byAverage] = computeGradingRoi(
      [summary({ smart_price_cents: null, median_price_cents: null })],
      A,
    );
    expect(byAverage.gradedPriceCents).toBe(50000);
  });

  it("drops grades with no usable price instead of charting them at zero", () => {
    const rows = computeGradingRoi(
      [
        summary(),
        summary({ grade: "9", smart_price_cents: null, median_price_cents: null, average_price_cents: null }),
      ],
      A,
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].grade).toBe("10");
  });

  it("keeps the grade ordering from sortGradedSummaries (PSA first, grade descending)", () => {
    const rows = computeGradingRoi(
      [
        summary({ grading_company: "CGC", grade: "10" }),
        summary({ grading_company: "PSA", grade: "9" }),
        summary({ grading_company: "PSA", grade: "10" }),
      ],
      A,
    );
    expect(rows.map((r) => `${r.gradingCompany} ${r.grade}`)).toEqual([
      "PSA 10",
      "PSA 9",
      "CGC 10",
    ]);
  });

  it("propagates the low-confidence flag only when it applies to a smart price", () => {
    const [low] = computeGradingRoi([summary({ smart_price_confidence: "low" })], A);
    expect(low.lowConfidence).toBe(true);
    const [noSmart] = computeGradingRoi(
      [summary({ smart_price_cents: null, smart_price_confidence: "low" })],
      A,
    );
    expect(noSmart.lowConfidence).toBe(false);
  });

  it("treats a zero-cost raw copy as unlimited ROI rather than dividing by zero", () => {
    const free = { ...A, rawCostCents: 0, gradingFeeCents: 0, shipToGraderCents: 0, returnShipCents: 0, shipToBuyerCents: 0 };
    const [row] = computeGradingRoi([summary()], free);
    expect(row.roi).toBeNull();
    expect(Number.isFinite(row.profitCents)).toBe(true);
  });
});

describe("rawValueCents", () => {
  it("takes the higher of TCGplayer and sold, matching the portfolio blend", () => {
    expect(rawValueCents(10000, 12000)).toBe(12000);
    expect(rawValueCents(15000, 12000)).toBe(15000);
  });

  it("ignores missing and non-positive prices", () => {
    expect(rawValueCents(null, 12000)).toBe(12000);
    expect(rawValueCents(10000, null)).toBe(10000);
    expect(rawValueCents(0, null)).toBeNull();
    expect(rawValueCents(null, null)).toBeNull();
  });

  it("caps an asking-sourced comp above TCGplayer at the TCGplayer price", () => {
    // browse_estimate is a median of ACTIVE asking listings, not sold data —
    // must not inflate the raw cost above TCGplayer, mirroring
    // blendUnitValueCents() in usePortfolioValuation.ts.
    expect(rawValueCents(10000, 40000, "browse_estimate")).toBe(10000);
  });

  it("does not cap a real sold comp above TCGplayer", () => {
    expect(rawValueCents(10000, 40000, "pokemonpricetracker")).toBe(40000);
    expect(rawValueCents(10000, 40000, "observed")).toBe(40000);
    expect(rawValueCents(10000, 40000, "pricecharting")).toBe(40000);
  });

  it("caps a cheap-inflated PPT comp at TCG, like the portfolio blend", () => {
    // TCG $10, PPT $25 (2.5x a sub-$50 card) → the portfolio caps it; so must ROI.
    expect(rawValueCents(1000, 2500, "pokemonpricetracker")).toBe(1000);
    expect(rawValueCents(1000, 2000, "pokemonpricetracker")).toBe(2000); // exactly 2x
  });

  it("leaves an asking comp uncapped when there is no TCG baseline to cap against", () => {
    expect(rawValueCents(null, 40000, "browse_estimate")).toBe(40000);
  });
});

describe("isHeadlineGrade", () => {
  it("keeps 8 and up in the default view", () => {
    expect(isHeadlineGrade("10")).toBe(true);
    expect(isHeadlineGrade("8.5")).toBe(true);
    expect(isHeadlineGrade("8")).toBe(true);
    expect(isHeadlineGrade("7.5")).toBe(false);
    expect(isHeadlineGrade("Authentic")).toBe(false);
  });
});
