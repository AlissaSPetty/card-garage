/**
 * Pure helpers for the market value captured when a copy enters a collection
 * (migration 20260923000000's before-insert trigger on
 * user_collection_card_lots, widened to every lot by 20261003010000).
 *
 * The rule everything here enforces: this is NOT a cost basis. A copy is
 * usually not acquired at market — pulled from a pack, traded for, bought under
 * comp — so the captured value may never stand in for a purchase price. It
 * answers one question only: what has this holding done since it was added.
 */

import { fmtCents } from "./priceFormat";

export type ValueAtAddFields = {
  price_cents: number | null;
  acquired_at: string;
  market_value_at_add_cents: number | null;
  market_value_at_add_source: "blend" | "graded" | "raw_estimate" | null;
  market_value_at_add_captured_at: string | null;
};

type CapturedAtFields = {
  acquired_at: string;
  market_value_at_add_captured_at: string | null;
};

/**
 * True when the value was measured after the lot's acquisition date — i.e.
 * 20260923000000's one-time backfill of pre-existing lots (which could only
 * read today's price), or a lot added with a backdated acquired_at (where the
 * capture is likewise today's price, not the price then).
 *
 * Such a value describes when it was recorded, not when the copy was acquired,
 * so it is excluded from every since-added figure — claiming ~0% growth for a
 * card held two years is worse than showing nothing.
 */
export function isBackfilledValueAtAdd(lot: CapturedAtFields): boolean {
  if (!lot.market_value_at_add_captured_at) return false;
  return lot.market_value_at_add_captured_at.slice(0, 10) > lot.acquired_at;
}

/**
 * The captured value only when it genuinely dates from acquisition; null
 * otherwise. This is the ONLY accessor a since-added calculation may use.
 */
export function acquisitionValueCents(
  lot: CapturedAtFields & { market_value_at_add_cents: number | null },
): number | null {
  if (lot.market_value_at_add_cents == null) return null;
  if (isBackfilledValueAtAdd(lot)) return null;
  return lot.market_value_at_add_cents;
}

/** Percent change from the value at add to a current unit value; null when either is unusable. */
export function sinceAddedPct(
  valueAtAddCents: number | null,
  currentUnitCents: number | null,
): number | null {
  if (valueAtAddCents == null || valueAtAddCents <= 0) return null;
  if (currentUnitCents == null) return null;
  return ((currentUnitCents - valueAtAddCents) / valueAtAddCents) * 100;
}

/**
 * The one-line since-added figure for a single lot, or null when there is
 * nothing to say. Falls back to the bare captured amount when today's value is
 * unknown or the capture came too late to describe the holding period — the
 * amount is still worth showing, the change is not.
 */
export function valueAtAddSummary(
  lot: ValueAtAddFields,
  currentUnitCents: number | null | undefined,
): { text: string; direction: "up" | "down" | "flat" } | null {
  if (lot.market_value_at_add_cents == null) return null;
  const pct = sinceAddedPct(acquisitionValueCents(lot), currentUnitCents ?? null);
  if (pct == null) {
    const amount = fmtCents(lot.market_value_at_add_cents);
    const when = isBackfilledValueAtAdd(lot) ? "when recorded" : "when added";
    return { text: `${amount} ${when}`, direction: "flat" };
  }
  const rounded = Math.round(pct);
  return {
    text: `${rounded > 0 ? "+" : ""}${rounded}% since added`,
    direction: rounded > 0 ? "up" : rounded < 0 ? "down" : "flat",
  };
}

/** How the captured figure was derived, as a clause that follows "…—". */
function derivationClause(source: ValueAtAddFields["market_value_at_add_source"]): string {
  if (source === "graded") return "based on sold comps for this grade";
  if (source === "raw_estimate") {
    return "estimated from the raw card's price, since this grade had no sold comps";
  }
  return "the higher of TCGplayer market and the eBay sold average";
}

/**
 * Tooltip copy for a captured value. States what it is, where it came from, and
 * — for a value recorded after the fact — why no change figure follows from it.
 */
export function valueAtAddNote(lot: ValueAtAddFields): string {
  if (lot.market_value_at_add_cents == null) return "";
  const amount = fmtCents(lot.market_value_at_add_cents);
  const how = derivationClause(lot.market_value_at_add_source);
  if (isBackfilledValueAtAdd(lot)) {
    return `Market value recorded on ${lot.market_value_at_add_captured_at?.slice(0, 10)}, after this copy was added: ${amount} — ${how}. Too late to measure change since you got it, so no since-added figure is shown.`;
  }
  return `Market value when you added this copy: ${amount} — ${how}. Not what you paid — log a purchase price to track cost and profit.`;
}
