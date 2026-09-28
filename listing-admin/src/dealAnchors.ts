/**
 * Which of a deal's two reference prices — the sold comp or the per-finish
 * TCGplayer market — reads as the headline anchor, and which (if any) is a
 * supporting footnote. Pure/dependency-free so it is trivially unit-testable
 * and carries no risk of drifting from `market_deal_finder`'s SQL.
 *
 * `market_deal_finder` (20261073000000) requires a listing to beat BOTH
 * anchors whenever a TCGplayer price exists for the finish, but always
 * reports `discount_pct`/`savings_cents` measured against the comp. Showing
 * both full prices plus one comp-only percentage read as confusing (operator
 * feedback, data-audit PR 1) — a card that is, say, 44% under comp but only
 * 33% under TCGplayer showed a "−44%" badge next to a TCGplayer price the
 * badge didn't describe. This module picks the LOWER of the two anchors as
 * the headline (the stronger, more conservative claim) and recomputes the
 * discount/savings against THAT anchor, so the badge and the headline price
 * always agree. The other anchor (if any) becomes a footnote.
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
  /** Discount vs. `headline`, rounded the same way as the SQL view's
   *  `discount_pct` (round-half-away-from-zero on a positive value — Postgres
   *  `round(numeric)` and `Math.round` agree here). */
  discountPct: number;
  /** Dollar savings vs. `headline`, so it always matches `discountPct`. */
  savingsCents: number;
}

export interface DealAnchorInput {
  bin_price_cents: number;
  sold_avg_cents: number;
  tcg_market_cents: number | null;
}

/**
 * Resolves the headline/footnote anchors for a deal. Ties (comp === TCG)
 * keep the comp as headline, matching `discount_pct`'s comp-based math in the
 * common no-TCG-price case and giving a stable, deterministic choice.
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

  const discountPct = Math.round((1 - deal.bin_price_cents / headline.cents) * 100);
  const savingsCents = headline.cents - deal.bin_price_cents;

  return { headline, footnote, discountPct, savingsCents };
}
