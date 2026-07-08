/**
 * Plausibility guard for PokemonPriceTracker sold values
 * (`source='pokemonpricetracker'`) — and, since the observed-outlier cleanup
 * that followed the same audit, also for observed sold medians
 * (`source='observed'`): the logic is source-agnostic (value + sample +
 * self-consistency-gated ratio band), so the observed leg of the worker's
 * fallback chain calls the same function rather than duplicating it.
 *
 * PPT was the last sold source with no write gate and dominated
 * admin_sold_comp_outliers in the 2026-07-08 audit (6 of 8 rows). The classic
 * bad case is graded/lot sales contaminating PPT's ungraded aggregate (e.g.
 * a $3,100 average on a card whose raw copies sell for a few hundred).
 *
 * Unlike the browse guard, the ratio band is applied ONLY when the TCGplayer
 * baseline is internally self-consistent (market_cents inside its own
 * low..high listing range). The same audit found the *baseline* is sometimes
 * the broken number — e.g. Lugia 149/147: TCG market $500 vs TCG's own low
 * $2,300, with PPT's $4,392 being the plausible value. Enforcing the band
 * against a baseline TCG's own data contradicts would silently discard
 * correct sold data, which is worse than letting an implausible value
 * through — out-of-band values still surface dimmed in the UI and in the
 * admin outliers panel; discarded good data is invisible.
 *
 * No minimum sample size beyond >= 1: PPT values aggregate real sold events
 * (unlike browse asking-price medians), and the audit's bad rows had samples
 * 4–10 — a sample gate wouldn't separate them.
 *
 * Ratio bounds MUST stay in sync with SQL `public.sold_comp_ratio_ok()`
 * (migration 20260702130000) — same discipline as browse_estimate_guard.ts,
 * which this mirrors. Pure module, no Deno deps — Jest-tested in
 * __tests__/listingPipeline/pptSoldGuard.test.ts.
 */
import {
  SOLD_COMP_RATIO_MAX,
  SOLD_COMP_RATIO_MIN,
} from "./browse_estimate_guard.ts";

/** Per-finish TCGplayer prices, as returned by `tcgFinishBaselineForFinish()`. */
export type TcgFinishBaseline = {
  marketCents: number | null;
  lowCents: number | null;
  highCents: number | null;
};

const validCents = (v: number | null | undefined): v is number =>
  v != null && Number.isFinite(v) && v > 0;

/**
 * True when the baseline's market price sits inside its own listing range —
 * the precondition for trusting it enough to reject sold data against it.
 * A missing low/high imposes no constraint (nothing to contradict).
 */
export function tcgBaselineSelfConsistent(
  baseline: TcgFinishBaseline | null,
): boolean {
  if (!baseline || !validCents(baseline.marketCents)) return false;
  if (validCents(baseline.lowCents) && baseline.marketCents < baseline.lowCents) {
    return false;
  }
  if (validCents(baseline.highCents) && baseline.marketCents > baseline.highCents) {
    return false;
  }
  return true;
}

/**
 * True when a PPT ungraded-sold average is trustworthy enough to store.
 * A rejection means the caller should fall through to the next source in the
 * chain (Browse estimate, which has its own guard) rather than store.
 */
export function pptSoldAcceptable(
  averageCents: number | null,
  sampleSize: number,
  baseline: TcgFinishBaseline | null,
): boolean {
  if (!validCents(averageCents)) return false;
  if (sampleSize < 1) return false;
  // Baseline missing or self-contradictory → nothing trustworthy to judge
  // against; accept (same "nothing to judge" posture as sold_comp_ratio_ok).
  if (!tcgBaselineSelfConsistent(baseline)) return true;
  const ratio = averageCents / (baseline!.marketCents as number);
  return ratio >= SOLD_COMP_RATIO_MIN && ratio <= SOLD_COMP_RATIO_MAX;
}
