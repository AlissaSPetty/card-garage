/**
 * Graded sold summaries (PokemonPriceTracker paid tier, graded-cards Phase 1).
 *
 * Row shape + pure display helpers for `graded_card_sold_summaries` — the
 * current per-grade aggregates written by the sold-comps queue worker's PPT
 * leg. Read-only product data (authenticated SELECT); the frontend never
 * writes or refreshes it (invariant #2 applies to the whole sold path).
 */

export type GradedSummaryRow = {
  grading_company: string;
  grade: string;
  sale_count: number;
  average_price_cents: number | null;
  median_price_cents: number | null;
  min_price_cents: number | null;
  max_price_cents: number | null;
  smart_price_cents: number | null;
  smart_price_confidence: string | null;
  market_trend: string | null;
  updated_at: string;
};

export const GRADED_SUMMARY_SELECT =
  "grading_company, grade, sale_count, average_price_cents, median_price_cents, min_price_cents, max_price_cents, smart_price_cents, smart_price_confidence, market_trend, updated_at";

/** Company display order: PSA first (market convention), then alphabetical. */
const COMPANY_ORDER = ["PSA", "CGC", "BGS", "SGC"];

/**
 * Sort value for a (company, grade) pair: company group first
 * (PSA → CGC → BGS → SGC → unknown alphabetical), numeric grade descending
 * within a company (PSA 10 > PSA 9.5 > PSA 9). Pure, Vitest-tested.
 */
export function gradeSortValue(company: string, grade: string): number {
  const companyIdx = COMPANY_ORDER.indexOf(company.toUpperCase());
  const companyRank = companyIdx === -1 ? COMPANY_ORDER.length : companyIdx;
  const numeric = Number.parseFloat(grade);
  const gradeRank = Number.isFinite(numeric) ? numeric : 0;
  // Higher grade sorts first within a company: invert grade into the value.
  return companyRank * 100 + (10 - gradeRank);
}

/** Sort summary rows for display (company groups, grade descending). */
export function sortGradedSummaries(rows: GradedSummaryRow[]): GradedSummaryRow[] {
  return [...rows].sort((a, b) => {
    const diff = gradeSortValue(a.grading_company, a.grade) -
      gradeSortValue(b.grading_company, b.grade);
    if (diff !== 0) return diff;
    return a.grading_company.localeCompare(b.grading_company);
  });
}

/**
 * The display price for a grade: PPT's smart market estimate when present,
 * else median, else average — the same coalesce order the SQL trigger and the
 * Phase 3 alert evaluator use (keep the three in sync).
 */
export function gradedDisplayPriceCents(row: GradedSummaryRow): number | null {
  return row.smart_price_cents ?? row.median_price_cents ?? row.average_price_cents;
}
