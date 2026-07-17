/**
 * Plausibility guard for Browse-BIN sold estimates (`source='browse_estimate'`).
 *
 * browse_estimate is the weakest sold source — a median of *asking* prices —
 * and historically dominated admin_sold_comp_outliers (worst case: 858x the
 * TCGplayer price on a sample of 3). This gate refuses implausible estimates
 * at write time; a refusal is treated as a verified clean empty, so
 * no-overwrite semantics keep the last-known-good comp values.
 *
 * Ratio bounds MUST stay in sync with SQL `public.sold_comp_ratio_ok()`
 * (migration 20260702130000) and the frontend mirror `soldCompFlagged()` in
 * listing-admin/src/soldCompSource.ts — same tri-sync discipline as the
 * finish scope (invariant #4). Pure module, no Deno deps — Jest-tested in
 * __tests__/listingPipeline/browseEstimateGuard.test.ts.
 */

/** Minimum active listings before an asking-price median is worth storing. */
export const BROWSE_ESTIMATE_MIN_SAMPLE = 5;

/** Mirrors sold_comp_ratio_ok bounds: comp must be within [0.25, 4.0]x TCG. */
export const SOLD_COMP_RATIO_MIN = 0.25;
export const SOLD_COMP_RATIO_MAX = 4.0;

/**
 * The asking-price statistic stored as the browse_estimate sold proxy: the
 * LOWER QUARTILE (P25, linear interpolation) of the listing prices, not the
 * median. Asking prices carry a hope premium — the listings that actually
 * transact skew toward the cheap end of the spread, and the distortion is
 * worst on newly-released sets (2026-07-17: a launch-week card stored an
 * $850 asking median against a $396 TCG market price — a 2.1x ratio that
 * passes the 0.25–4.0 plausibility band). P25 tracks the sellers a buyer
 * would actually pick. Input need not be sorted; invalid/empty input → null.
 */
export function browseAskingEstimateCents(
  priceCents: number[],
): number | null {
  const valid = priceCents.filter((p) => Number.isFinite(p) && p > 0);
  if (valid.length === 0) return null;
  const sorted = [...valid].sort((a, b) => a - b);
  const idx = 0.25 * (sorted.length - 1);
  const lo = Math.floor(idx);
  const frac = idx - lo;
  const value = frac === 0
    ? sorted[lo]
    : sorted[lo] + frac * (sorted[lo + 1] - sorted[lo]);
  return Math.round(value);
}

/**
 * True when a Browse-BIN asking estimate is trustworthy enough to store as a sold
 * estimate. `tcgCents` null/<=0 (no TCGplayer baseline) degrades to the
 * sample-size gate only — same "nothing to judge" posture as
 * sold_comp_ratio_ok.
 */
export function browseEstimateAcceptable(
  estimateCents: number | null,
  sampleSize: number,
  tcgCents: number | null,
): boolean {
  if (
    estimateCents == null || !Number.isFinite(estimateCents) || estimateCents <= 0
  ) {
    return false;
  }
  if (sampleSize < BROWSE_ESTIMATE_MIN_SAMPLE) return false;
  if (tcgCents == null || !Number.isFinite(tcgCents) || tcgCents <= 0) {
    return true;
  }
  const ratio = estimateCents / tcgCents;
  return ratio >= SOLD_COMP_RATIO_MIN && ratio <= SOLD_COMP_RATIO_MAX;
}
