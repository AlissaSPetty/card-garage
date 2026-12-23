import { fmtCents } from "./priceFormat";

/**
 * MSRP display for sealed products.
 *
 * `pokemon_card_images.retail_price_cents` is the MSRP (migration
 * 20260705030000): hand-entered, a per-product override, or a curated
 * product-type default (`retail_price_source`, 20261120000000). For sealed product it is the
 * single most useful reference point on the tile: a booster box's whole story
 * is whether it trades above or below the price it shipped at, and by how much.
 * A bare dollar figure doesn't tell you that, so the tile prints the dollar and
 * percent change since retail alongside it (POST-22).
 *
 * Pure module — no React, no Supabase. Vitest-tested in msrpComparison.test.ts.
 */

/** How the market price compares to MSRP. Drives tone, not just wording. */
export type MsrpStance = "above" | "at" | "below";

export type MsrpComparison = {
  msrpCents: number;
  /** Market − MSRP in cents, signed — null when there is no market price. */
  changeCents: number | null;
  /** changeCents as a percentage of MSRP, signed and unrounded. */
  changePercent: number | null;
  /** "+$140.00 (+140%)" / "-$25.00 (-25%)" / "at MSRP" — null with changeCents. */
  changeLabel: string | null;
  stance: MsrpStance | null;
};

/**
 * Within ±3% of MSRP the change is toned neutral, not green/red: sealed prices
 * cluster at retail for in-print product, and that drift is noise. The figures
 * still show, so the reader can see how close it is.
 */
const AT_MSRP_TOLERANCE_PERCENT = 3;

/** Names both sides of the comparison: sealed ROI is TCGplayer vs MSRP, not sold comps. */
export const MSRP_CHANGE_TITLE = "TCGplayer market price compared with MSRP";

function changeLabel(cents: number, percent: number): string {
  if (cents === 0) return "at MSRP";
  const sign = cents > 0 ? "+" : "-";
  const size = Math.abs(percent);
  // Whole numbers, except under 1% where rounding would print "0%".
  const shown = size >= 1 ? String(Math.round(size)) : size < 0.1 ? "<0.1" : size.toFixed(1);
  return `${sign}${fmtCents(Math.abs(cents))} (${shown.startsWith("<") ? "" : sign}${shown}%)`;
}

/**
 * Sealed ROI vs MSRP (POST-22) for a card, or null when there is nothing to
 * show. Returns null for a missing/non-positive MSRP — the DB check constrains
 * it to `> 0`, but grid rows are also assembled in tests and from cached payloads.
 */
export function msrpComparison(
  retailPriceCents: number | null | undefined,
  marketPriceCents: number | null | undefined,
): MsrpComparison | null {
  const msrpCents = retailPriceCents ?? 0;
  if (!Number.isFinite(msrpCents) || msrpCents <= 0) return null;

  const market = marketPriceCents ?? 0;
  if (!Number.isFinite(market) || market <= 0) {
    return { msrpCents, changeCents: null, changePercent: null, changeLabel: null, stance: null };
  }

  const changeCents = market - msrpCents;
  const changePercent = (100 * changeCents) / msrpCents;
  return {
    msrpCents,
    changeCents,
    changePercent,
    changeLabel: changeLabel(changeCents, changePercent),
    stance:
      Math.abs(changePercent) <= AT_MSRP_TOLERANCE_PERCENT ? "at" : changeCents > 0 ? "above" : "below",
  };
}

/** How an MSRP is labelled, given where it came from. */
export type MsrpDisplay = {
  isEstimate: boolean;
  label: "MSRP" | "Typical MSRP";
  /** Prefix for the dollar figure: "≈" and a non-breaking space on an estimate, otherwise empty. */
  valuePrefix: "" | "≈\u00a0";
  /** Tooltip; undefined for a recorded MSRP, which needs no caveat. */
  title: string | undefined;
};

export const TYPICAL_MSRP_TITLE =
  "Estimate: the standard retail price for this type of product, not a price recorded for this specific one.";

/**
 * `retail_price_source = 'type_default'` is a curated price for the product
 * TYPE, so it must not read as this product's recorded MSRP. Every other source
 * (manual, override, feed:*) is product-specific and renders plain. So does an
 * unknown source: the lookup is fail-soft and must not relabel real MSRPs.
 */
export function msrpDisplay(source: string | null | undefined): MsrpDisplay {
  return source === "type_default"
    ? { isEstimate: true, label: "Typical MSRP", valuePrefix: "≈\u00a0", title: TYPICAL_MSRP_TITLE }
    : { isEstimate: false, label: "MSRP", valuePrefix: "", title: undefined };
}
