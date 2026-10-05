/**
 * Cheap-inflated PokemonPriceTracker comps — Edge copy (DATA_AUDIT_FIX_PLAN.md
 * PR 2, 2026-09-28).
 *
 * PPT's ungraded `averagePrice` reads high on cheap cards: graded and pricier
 * same-name printings leak into the mean, and on a sub-$50 card a handful of
 * those moves it a long way. A PPT comp is "cheap-inflated" when its TCG
 * baseline is > 0 and under PPT_CHEAP_LINE_CENTS AND the comp is more than
 * PPT_CHEAP_MAX_RATIO× that baseline (strict both ways; no baseline → false).
 *
 * SYNC CONTRACT — identical copies of the constants + predicate live in:
 *   Frontend listing-admin/src/soldCompSource.ts (pptCheapInflated, soldCompCappedAtTcg)
 *   SQL      public.ppt_cheap_inflated() (20261074000000)
 * Parity with the frontend copy is pinned by
 * __tests__/listingPipeline/pptCheapInflatedParity.test.ts.
 *
 * Read-side only. The write guard (ppt_sold_guard.ts) is unrelated and
 * unchanged: these comps are still stored, then capped/flagged/not alerted on.
 */

export const PPT_CHEAP_LINE_CENTS = 5000;
export const PPT_CHEAP_MAX_RATIO = 2;

const PPT_SOURCES = new Set(["pokemonpricetracker", "pokemonpricetracker_history"]);

export function pptCheapInflated(
  source: string | null | undefined,
  compCents: number | null | undefined,
  baselineCents: number | null | undefined,
): boolean {
  if (source == null || !PPT_SOURCES.has(source)) return false;
  if (compCents == null || baselineCents == null) return false;
  if (!Number.isFinite(compCents) || !Number.isFinite(baselineCents)) return false;
  if (baselineCents <= 0 || baselineCents >= PPT_CHEAP_LINE_CENTS) return false;
  return compCents > PPT_CHEAP_MAX_RATIO * baselineCents;
}

/** True for an ASKING source (browse_estimate). Sync copy of isAskingSource(). */
export function isAskingSource(source: string | null | undefined): boolean {
  return source === "browse_estimate";
}

/**
 * True when the portfolio blend caps this comp at the TCG price: an asking comp
 * or a cheap-inflated PPT comp. Sync copy of soldCompCappedAtTcg().
 */
export function soldCompCappedAtTcg(
  source: string | null | undefined,
  soldCents: number | null | undefined,
  tcgCents: number | null | undefined,
): boolean {
  return isAskingSource(source) || pptCheapInflated(source, soldCents, tcgCents);
}
