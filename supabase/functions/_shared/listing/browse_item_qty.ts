/**
 * Pure parser for eBay Browse getItem responses — extracts the
 * estimatedSoldQuantity signal used by the observed-sales qty-delta method.
 * No Deno/runtime dependencies so it is unit-testable from Jest.
 */
import { MAX_PLAUSIBLE_PRICE_USD } from "./plausibility.ts";
import { listingMismatchReason, type ListingMismatchReason } from "./deal_listing_identity.ts";
import { isSingleCard } from "./catalog_kind.ts";

export type BrowseItemQty = {
  soldQuantity: number | null;
  availableQuantity: number | null;
  priceCents: number | null;
  /** getItem `title`, trimmed; null when absent/blank (sold-listing-identity). */
  title: string | null;
};

/** The catalog identity a getItem title is judged against. */
export type QtyPollCardIdentity = {
  name: string | null;
  card_set: string | null;
  card_number: string | null;
  /** Required in practice: isSealed reads it (absent = every unnumbered row is sealed). */
  rarity?: string | null;
};

/**
 * listingMismatchReason() of a qty-poll getItem title (sold-listing-identity,
 * 20261110000000) — same inputs as ingestBrowseListingsForFinish(), with
 * isSealed = !isSingleCard() (catalog_kind.ts — the same test as
 * isSealedProduct(); an unnumbered single with a rarity is a single). null = passed OR nothing
 * to judge (no title / card identity unavailable): the poll never drops a
 * reading on an unknown, it only flags a known failure.
 */
export function qtyPollListingMismatch(
  title: string | null | undefined,
  card: QtyPollCardIdentity | null | undefined,
): ListingMismatchReason | null {
  if (!card) return null;
  return listingMismatchReason({
    title: title ?? null,
    cardName: card.name,
    cardSet: card.card_set,
    cardNumber: card.card_number,
    rarity: card.rarity ?? null,
    isSealed: !isSingleCard(card),
  });
}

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
  if (!item) return { soldQuantity: null, availableQuantity: null, priceCents: null, title: null };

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

  const title = typeof item.title === "string" && item.title.trim() ? item.title.trim() : null;

  return { soldQuantity, availableQuantity, priceCents, title };
}
