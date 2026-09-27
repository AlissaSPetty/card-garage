/**
 * Sold-comp range / thin-sample helpers. Deliberately dependency-free (only
 * pure sibling modules) because CardPricingPanel imports it and that panel is
 * shared with the public-pages Astro build, which does not install
 * listing-admin's Supabase / TanStack dependencies. Re-exported from
 * catalogTile.ts for the catalog grid.
 */
import { fmtCents } from "./priceFormat";
import { SOLD_COMP_TRUST_MIN_SAMPLE } from "./soldCompSource";

/**
 * Returns a compact "$X–$Y" range string when the sold comp range is
 * meaningful: both min and max are non-null, they differ, and the sample is
 * large enough to support a range (sampleSize >= 2, or null which means the
 * source publishes no count — treated as sufficient). Returns null otherwise
 * (sampleSize 0 = verified-empty; sampleSize 1 = single sale, no range).
 */
export function soldRangeLabel(
  minCents: number | null | undefined,
  maxCents: number | null | undefined,
  sampleSize: number | null | undefined,
): string | null {
  if (minCents == null || maxCents == null) return null;
  if (minCents === maxCents) return null;
  // sampleSize null = source publishes no count (PriceCharting) — treat as
  // sufficient. sampleSize 0 = verified-empty placeholder. sampleSize 1 =
  // single sale; no range is meaningful.
  if (sampleSize !== null && sampleSize !== undefined && sampleSize < 2) return null;
  return `${fmtCents(minCents)}–${fmtCents(maxCents)}`;
}

/**
 * True when a sold comp sample is thin enough to warrant a low-confidence
 * inline cue: sampleSize is a positive integer below SOLD_COMP_TRUST_MIN_SAMPLE.
 * NULL (PriceCharting — no count published) and 0 (verified-empty) are both
 * excluded — only show the cue when we have an actual small count.
 */
export function isThinSoldSample(sampleSize: number | null | undefined): boolean {
  return sampleSize != null && sampleSize > 0 && sampleSize < SOLD_COMP_TRUST_MIN_SAMPLE;
}
