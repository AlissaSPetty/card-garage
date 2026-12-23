/**
 * MSRP display for sealed products.
 *
 * `pokemon_card_images.retail_price_cents` is the MSRP (migration
 * 20260705030000): hand-entered, a per-product override, or a curated
 * product-type default (`retail_price_source`, 20261120000000). For sealed product it is the
 * single most useful reference point on the tile: a booster box's whole story
 * is whether it trades above or below the price it shipped at, and by how much.
 * A bare dollar figure doesn't tell you that, so the tile prints the multiple
 * alongside it.
 *
 * Pure module — no React, no Supabase. Vitest-tested in msrpComparison.test.ts.
 */

/** How the market price compares to MSRP. Drives tone, not just wording. */
export type MsrpStance = "above" | "at" | "below";

export type MsrpComparison = {
  msrpCents: number;
  /** Market ÷ MSRP, e.g. 2.4 — null when there is no market price to compare. */
  multiple: number | null;
  /** "2.4× MSRP" / "0.8× MSRP" / "at MSRP" — null when multiple is null. */
  multipleLabel: string | null;
  stance: MsrpStance | null;
};

/**
 * Within ±3% of MSRP reads as "at MSRP" rather than 1.0×/0.97×. Sealed prices
 * cluster hard at retail for in-print product, and a tile that says "1.02×
 * MSRP" is noise where "at MSRP" is a fact.
 */
const AT_MSRP_TOLERANCE = 0.03;

/**
 * Builds the MSRP display for a card, or null when there is nothing to show.
 * Returns null for a missing/non-positive MSRP — the DB check constrains it to
 * `> 0`, but grid rows are also assembled in tests and from cached payloads.
 */
export function msrpComparison(
  retailPriceCents: number | null | undefined,
  marketPriceCents: number | null | undefined,
): MsrpComparison | null {
  const msrpCents = retailPriceCents ?? 0;
  if (!Number.isFinite(msrpCents) || msrpCents <= 0) return null;

  const market = marketPriceCents ?? 0;
  if (!Number.isFinite(market) || market <= 0) {
    return { msrpCents, multiple: null, multipleLabel: null, stance: null };
  }

  const multiple = market / msrpCents;
  const drift = Math.abs(multiple - 1);
  if (drift <= AT_MSRP_TOLERANCE) {
    return { msrpCents, multiple, multipleLabel: "at MSRP", stance: "at" };
  }

  // One decimal below 10x, whole numbers above it — "24.3× MSRP" on a vintage
  // box is false precision, and the tile has no room for it.
  const rounded = multiple >= 10 ? Math.round(multiple) : Math.round(multiple * 10) / 10;
  return {
    msrpCents,
    multiple,
    multipleLabel: `${rounded}× MSRP`,
    stance: multiple > 1 ? "above" : "below",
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
