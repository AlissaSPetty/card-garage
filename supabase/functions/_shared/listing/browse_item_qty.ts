/**
 * Pure parser for eBay Browse getItem responses — extracts the
 * estimatedSoldQuantity signal used by the observed-sales qty-delta method.
 * No Deno/runtime dependencies so it is unit-testable from Jest.
 */
import { MAX_PLAUSIBLE_PRICE_USD } from "./plausibility.ts";

export type BrowseItemQty = {
  soldQuantity: number | null;
  availableQuantity: number | null;
  priceCents: number | null;
};

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function nonNegativeInt(value: unknown): number | null {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.floor(n);
}

export type QtyDeltaAttribution = {
  priceCents: number;
  confidence: number;
};

/**
 * Price + confidence attribution for a detected qty-delta sale.
 *
 * A sold-quantity delta spans the window between two polls; the units may
 * have sold at any price the seller set during that window. When the listing
 * price is unchanged across the window, the sale price is certain
 * (confidence 1.0). When it drifted, attribute at the midpoint of the two
 * poll prices and degrade confidence: 0.85 for drift <= 10%, 0.70 beyond —
 * the event is still a real sale (the counter only increments on actual
 * sales), but its price is now an estimate. Downstream,
 * market_observed_sold_summary's confidence_avg reflects the degradation,
 * and the calibration views exclude sub-1.0 qty_delta events from their
 * ground-truth legs (migration 20260813000000).
 *
 * A missing previous price (first-ever delta for a listing) keeps the legacy
 * behavior: current price, confidence 1.0.
 */
export function qtyDeltaSaleAttribution(
  prevPriceCents: number | null,
  currentPriceCents: number,
): QtyDeltaAttribution {
  if (prevPriceCents == null || prevPriceCents === currentPriceCents) {
    return { priceCents: currentPriceCents, confidence: 1.0 };
  }
  const drift = Math.abs(currentPriceCents - prevPriceCents) /
    Math.max(currentPriceCents, prevPriceCents);
  return {
    priceCents: Math.round((prevPriceCents + currentPriceCents) / 2),
    confidence: drift <= 0.10 ? 0.85 : 0.70,
  };
}

export function parseBrowseItemQty(body: unknown): BrowseItemQty {
  const item = asRecord(body);
  if (!item) return { soldQuantity: null, availableQuantity: null, priceCents: null };

  let soldQuantity: number | null = null;
  let availableQuantity: number | null = null;
  const avail = item.estimatedAvailabilities;
  if (Array.isArray(avail)) {
    const first = asRecord(avail[0]);
    if (first) {
      soldQuantity = nonNegativeInt(first.estimatedSoldQuantity);
      availableQuantity = nonNegativeInt(first.estimatedAvailableQuantity);
    }
  }

  let priceCents: number | null = null;
  const price = asRecord(item.price);
  if (price) {
    const n = Number.parseFloat(String(price.value ?? ""));
    if (Number.isFinite(n) && n > 0 && n <= MAX_PLAUSIBLE_PRICE_USD) {
      priceCents = Math.round(n * 100);
    }
  }

  return { soldQuantity, availableQuantity, priceCents };
}
