/**
 * Pure helpers for the market value captured when an unpriced copy enters a
 * collection (migration 20260923000000's before-insert trigger on
 * user_collection_card_lots).
 *
 * The rule everything here enforces: a logged purchase price always wins as
 * cost basis, a captured market value is only a fallback, and a fallback basis
 * must never be presented as if the user had paid it.
 */

export type ValueAtAddFields = {
  price_cents: number | null;
  acquired_at: string;
  market_value_at_add_cents: number | null;
  market_value_at_add_source: "blend" | "graded" | "raw_estimate" | null;
  market_value_at_add_captured_at: string | null;
};

/**
 * True when the value was measured after the lot's acquisition date — i.e. the
 * migration's one-time backfill of pre-existing unpriced lots, which could only
 * read today's price. Worth distinguishing in copy: "market value when you
 * added it" is a real acquisition-time basis, a backfilled figure is not.
 */
export function isBackfilledValueAtAdd(lot: {
  acquired_at: string;
  market_value_at_add_captured_at: string | null;
}): boolean {
  if (!lot.market_value_at_add_captured_at) return false;
  return lot.market_value_at_add_captured_at.slice(0, 10) > lot.acquired_at;
}

/** Cost basis per unit for one lot: what was paid, else what it was worth at add. Null when neither exists. */
export function lotBasisUnitCents(lot: {
  price_cents: number | null;
  market_value_at_add_cents: number | null;
}): number | null {
  return lot.price_cents ?? lot.market_value_at_add_cents ?? null;
}

/** Tooltip copy for an estimated basis — states where the number came from and that it isn't a purchase price. */
export function valueAtAddNote(lot: ValueAtAddFields): string {
  if (lot.market_value_at_add_cents == null) return "";
  const amount = `$${(lot.market_value_at_add_cents / 100).toFixed(2)}`;
  const when = isBackfilledValueAtAdd(lot)
    ? "Market value recorded later, so it reflects the price then — not on your acquired date"
    : "Market value when you added this copy";
  const how =
    lot.market_value_at_add_source === "graded"
      ? "based on sold comps for this grade"
      : lot.market_value_at_add_source === "raw_estimate"
        ? "estimated from the raw card's price, since this grade had no sold comps"
        : "the higher of TCGplayer market and the eBay sold average";
  return `${when}: ${amount} — ${how}. Used as an estimated cost basis; click to log what you actually paid.`;
}
