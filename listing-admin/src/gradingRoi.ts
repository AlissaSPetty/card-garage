/**
 * Grading ROI — "is it worth grading this card?"
 *
 * Pure math over data the platform already has: the card's raw value (the same
 * sold/TCG blend the portfolio uses) and the per-grade graded sold aggregates in
 * `graded_card_sold_summaries`. No new table, no new fetch — the card detail
 * page already loads both.
 *
 * Deliberately NOT a prediction. We cannot tell you what grade a card will come
 * back as, so this computes a conditional per grade ("if it grades PSA 10, you
 * net $X") and leaves the probability judgment to the user. Anything else would
 * be dressing up a guess as a number.
 *
 * Every cost is an input with an editable default rather than a hardcoded fee
 * schedule: grading tiers, bulk rates, and marketplace fees change often enough
 * that a baked-in table would quietly go stale and produce confidently wrong
 * numbers.
 */

import { gradedDisplayPriceCents, sortGradedSummaries, type GradedSummaryRow } from "./gradedSummaries";
import { soldCompCappedAtTcg } from "./soldCompSource";

export type GradingRoiAssumptions = {
  /** Per-card grading service fee. */
  gradingFeeCents: number;
  /** Shipping + insurance to the grader, per card (a bulk submission divided down). */
  shipToGraderCents: number;
  /** Return shipping from the grader, per card. */
  returnShipCents: number;
  /** Shipping to the buyer when you sell the slab. */
  shipToBuyerCents: number;
  /** Marketplace + payment cut as a fraction of sale price (eBay FVP ≈ 0.1325). */
  sellFeeRate: number;
  /**
   * What the raw copy costs you. Defaults to the card's raw market value; a
   * user who already owns it can substitute their actual cost basis, and one
   * who owns it "for free" can zero it out to see the marginal case.
   */
  rawCostCents: number;
};

export const DEFAULT_GRADING_ASSUMPTIONS: Omit<GradingRoiAssumptions, "rawCostCents"> = {
  gradingFeeCents: 1999,
  shipToGraderCents: 300,
  returnShipCents: 300,
  shipToBuyerCents: 500,
  sellFeeRate: 0.1325,
};

/** Everything you spend to get one graded copy listed, excluding the sale-side cut. */
export function totalOutlayCents(a: GradingRoiAssumptions): number {
  return (
    a.rawCostCents + a.gradingFeeCents + a.shipToGraderCents + a.returnShipCents + a.shipToBuyerCents
  );
}

/**
 * The graded sale price at which this submission exactly breaks even.
 * Returns null for a nonsensical fee rate (>= 100%), where no price recovers cost.
 */
export function breakEvenGradedPriceCents(a: GradingRoiAssumptions): number | null {
  if (a.sellFeeRate >= 1) return null;
  return Math.round(totalOutlayCents(a) / (1 - a.sellFeeRate));
}

export type GradingRoiRow = {
  gradingCompany: string;
  grade: string;
  /** The grade's display price from graded_card_sold_summaries. */
  gradedPriceCents: number;
  /** Sale price minus the marketplace cut. */
  netProceedsCents: number;
  /** netProceeds - total outlay. Negative means grading loses money at this grade. */
  profitCents: number;
  /** profit / outlay, as a fraction (0.5 = +50%). Null when outlay is 0. */
  roi: number | null;
  /** How many sales back the graded price — thin samples deserve a hedge in the UI. */
  saleCount: number;
  /** PPT flagged its smart-price estimate as low confidence. */
  lowConfidence: boolean;
};

export function computeGradingRoi(
  summaries: readonly GradedSummaryRow[],
  assumptions: GradingRoiAssumptions,
): GradingRoiRow[] {
  const outlay = totalOutlayCents(assumptions);
  const feeRate = Math.min(Math.max(assumptions.sellFeeRate, 0), 1);

  return sortGradedSummaries([...summaries]).flatMap((row) => {
    const gradedPriceCents = gradedDisplayPriceCents(row);
    if (gradedPriceCents == null || gradedPriceCents <= 0) return [];

    const netProceedsCents = Math.round(gradedPriceCents * (1 - feeRate));
    const profitCents = netProceedsCents - outlay;

    return [
      {
        gradingCompany: row.grading_company,
        grade: row.grade,
        gradedPriceCents,
        netProceedsCents,
        profitCents,
        roi: outlay > 0 ? profitCents / outlay : null,
        saleCount: row.sale_count,
        lowConfidence: row.smart_price_cents != null && row.smart_price_confidence === "low",
      },
    ];
  });
}

/**
 * The raw value to price a submission against: the same "higher of sold vs
 * TCGplayer" blend the portfolio uses, so the ROI page and the collection page
 * never disagree about what a raw copy is worth.
 *
 * Mirrors `blendUnitValueCents()` in usePortfolioValuation.ts: an
 * asking-sourced comp (`browse_estimate`) or a cheap-inflated PPT comp is
 * capped at the TCGplayer market price (the shared `soldCompCappedAtTcg`) so
 * neither can inflate the raw cost the ROI table nets against. Any other real
 * sold comp is left free to exceed TCG. Reimplemented
 * here rather than imported — usePortfolioValuation.ts pulls in Supabase/React
 * Query, and this file stays a plain data transform.
 */
export function rawValueCents(
  tcgCents: number | null | undefined,
  soldCents: number | null | undefined,
  soldSource?: string | null,
): number | null {
  const candidates = [tcgCents, soldCents].filter(
    (c): c is number => typeof c === "number" && c > 0,
  );
  if (candidates.length === 0) return null;
  const combined = Math.max(...candidates);
  if (
    typeof soldCents === "number" &&
    soldCents > 0 &&
    typeof tcgCents === "number" &&
    tcgCents > 0 &&
    soldCompCappedAtTcg(soldSource, soldCents, tcgCents)
  ) {
    return Math.min(combined, tcgCents);
  }
  return combined;
}

/** Grades below this rarely clear the fee; hidden behind "show all grades". */
export const ROI_HEADLINE_MIN_GRADE = 8;

export function isHeadlineGrade(grade: string): boolean {
  const n = Number.parseFloat(grade);
  return Number.isFinite(n) && n >= ROI_HEADLINE_MIN_GRADE;
}
