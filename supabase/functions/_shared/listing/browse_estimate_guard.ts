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
 * True when a Browse-BIN median is trustworthy enough to store as a sold
 * estimate. `tcgCents` null/<=0 (no TCGplayer baseline) degrades to the
 * sample-size gate only — same "nothing to judge" posture as
 * sold_comp_ratio_ok.
 */
export function browseEstimateAcceptable(
  medianCents: number | null,
  sampleSize: number,
  tcgCents: number | null,
): boolean {
  if (
    medianCents == null || !Number.isFinite(medianCents) || medianCents <= 0
  ) {
    return false;
  }
  if (sampleSize < BROWSE_ESTIMATE_MIN_SAMPLE) return false;
  if (tcgCents == null || !Number.isFinite(tcgCents) || tcgCents <= 0) {
    return true;
  }
  const ratio = medianCents / tcgCents;
  return ratio >= SOLD_COMP_RATIO_MIN && ratio <= SOLD_COMP_RATIO_MAX;
}
