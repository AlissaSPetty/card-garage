/**
 * Portfolio-blend cap predicate — Edge copy (used by portfolio-snapshot).
 *
 * A comp is capped at the TCG price in the portfolio blend when it is an
 * ASKING comp (`browse_estimate`): asking prices are what live sellers want,
 * which runs materially above sold.
 *
 * SYNC CONTRACT — identical copies live in
 *   Frontend listing-admin/src/soldCompSource.ts (isAskingSource, soldCompCappedAtTcg)
 * pinned by __tests__/listingPipeline/soldCompCapParity.test.ts.
 *
 * History: this module was `ppt_cheap_inflated.ts`, which also capped a
 * "cheap-inflated" PokemonPriceTracker comp (DATA_AUDIT_FIX_PLAN.md PR 2,
 * 2026-09-28). That rule was retired 2026-12-01 (sold-source-corroboration
 * Part 1): PPT is graded-only, no PPT raw comp can be written, and
 * 20261084000000 deleted the frozen ones. The value arguments are kept for
 * signature parity with the frontend copy.
 */

/** True for an ASKING source (browse_estimate). Sync copy of isAskingSource(). */
export function isAskingSource(source: string | null | undefined): boolean {
  return source === "browse_estimate";
}

/**
 * True when the portfolio blend caps this comp at the TCG price: an asking
 * comp. Sync copy of soldCompCappedAtTcg().
 */
export function soldCompCappedAtTcg(
  source: string | null | undefined,
  _soldCents?: number | null,
  _tcgCents?: number | null,
): boolean {
  return isAskingSource(source);
}
