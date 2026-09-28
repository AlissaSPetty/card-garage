/**
 * Which of a deal's two reference prices — the sold comp or the per-finish
 * TCGplayer market — reads as the headline anchor, and which (if any) is a
 * supporting footnote. Pure/dependency-free so it is trivially unit-testable.
 *
 * `market_deal_finder` (20261073000000) requires a listing to beat BOTH
 * anchors whenever a TCGplayer price exists for the finish. Showing both full
 * prices plus one percentage read as confusing (operator feedback, data-audit
 * PR 1), so the deal card headlines the LOWER of the two anchors (the stronger,
 * more conservative claim) and demotes the other to a footnote.
 *
 * This module only CHOOSES the anchors. The numbers shown against the headline
 * — the "−N%" badge and "Saves $X" — come from the view's
 * `headline_discount_pct` / `headline_savings_cents`, which the min-discount
 * filter and the discount/savings sorts also read (useDealFinder), so the
 * badge and the filter are one server-side number and cannot disagree. The
 * choice here MUST match the view's `h.anchor_cents` rule: TCGplayer only when
 * it is positive AND strictly lower than the comp; otherwise (tie, NULL, <= 0)
 * the comp. Keep the two in sync.
 */

export type DealAnchorKind = "comp" | "tcg";

export interface DealAnchor {
  kind: DealAnchorKind;
  cents: number;
}

export interface DealAnchorResolution {
  /** The lower of the two anchors — shown at full size beside the BIN price. */
  headline: DealAnchor;
  /**
   * The other anchor, shown as a small supporting line — or null when there
   * was no TCGplayer price for the finish to begin with (comp-only deal).
   */
  footnote: DealAnchor | null;
}

export interface DealAnchorInput {
  sold_avg_cents: number;
  tcg_market_cents: number | null;
}

/**
 * Resolves the headline/footnote anchors for a deal. Ties (comp === TCG) keep
 * the comp as headline — the view does the same, and the discount is identical
 * either way.
 */
export function resolveDealAnchors(deal: DealAnchorInput): DealAnchorResolution {
  const compCents = deal.sold_avg_cents;
  // A null or non-positive TCG price means "no baseline for this finish" —
  // treat it exactly like market_deal_finder's own comp-only fallback.
  const tcgCents =
    deal.tcg_market_cents != null && deal.tcg_market_cents > 0 ? deal.tcg_market_cents : null;

  const tcgIsLower = tcgCents != null && tcgCents < compCents;

  const headline: DealAnchor = tcgIsLower
    ? { kind: "tcg", cents: tcgCents! }
    : { kind: "comp", cents: compCents };

  const footnote: DealAnchor | null = tcgIsLower
    ? { kind: "comp", cents: compCents }
    : tcgCents != null
      ? { kind: "tcg", cents: tcgCents }
      : null;

  return { headline, footnote };
}
