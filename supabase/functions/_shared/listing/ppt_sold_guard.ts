/**
 * Plausibility guard for observed sold medians (`source='observed'`), written
 * originally for PokemonPriceTracker ungraded sold values
 * (`source='pokemonpricetracker'`). The logic is source-agnostic (value +
 * sample + self-consistency-gated ratio band), so the observed leg of the
 * worker's fallback chain has always called this same function.
 *
 * 2026-11-30: the PPT caller is gone. PPT stopped serving ungraded sales on
 * 2026-10-14 and its sold-chain leg was removed (PPT is a graded-only side
 * step now, and graded values are never ratio-guarded — see
 * persistPptGradedData). tryObservedSoldFallback() is the only caller; the
 * file and function keep their PPT names to avoid churn in a guard the
 * migrations and tests cite by name. The PPT history below is kept because
 * it is why the guard looks the way it does.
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
 * Absolute contamination ceiling: a sold value above this multiple of the MOST
 * GENEROUS available baseline price is name-collision contamination (PPT's
 * aggregate for a numberless promo/energy card picking up rare/graded
 * look-alikes on a bulk baseline), never a real raw single. It backstops the
 * one branch the fine ratio band cannot run — a present-but-self-contradictory
 * per-finish baseline — so gross contamination can't slip through just because
 * TCG's own low..high disagree. Deliberately loose: it must NOT fire on the
 * legitimate "TCG's own market is the broken number" cases the band exemption
 * exists to protect (e.g. Bidoof at ~2.8x its own high). Judged against the
 * highest baseline signal available so a genuinely TCG-underpriced card is
 * never caught here.
 */
export const PPT_ABSOLUTE_CEILING_MULT = 12;

/** Highest of the per-finish market/low/high and the card-level market. */
function mostGenerousBaselineCents(
  baseline: TcgFinishBaseline | null,
  cardLevelMarketCents: number | null,
): number | null {
  const vals: number[] = [];
  if (baseline) {
    if (validCents(baseline.marketCents)) vals.push(baseline.marketCents);
    if (validCents(baseline.lowCents)) vals.push(baseline.lowCents);
    if (validCents(baseline.highCents)) vals.push(baseline.highCents);
  }
  if (validCents(cardLevelMarketCents)) vals.push(cardLevelMarketCents);
  return vals.length ? Math.max(...vals) : null;
}

/**
 * True when a sold average (today: an observed-sales median; originally a PPT
 * ungraded aggregate) is trustworthy enough to store. A rejection means the
 * caller should fall through to the next source in the chain rather than
 * store.
 *
 * `cardLevelMarketCents` is the card's own `tcgplayer_price_cents` — the
 * fallback baseline used when the finish has NO per-finish TCG detail (the
 * common numberless promo/energy case). Without it, such a card was left
 * entirely unjudged and PPT's contaminated aggregate stored unchecked — how
 * the sub-$25 energy/promo outliers accumulated. Optional (defaults null) so
 * existing 3-arg callers are unchanged.
 */
export function pptSoldAcceptable(
  averageCents: number | null,
  sampleSize: number,
  baseline: TcgFinishBaseline | null,
  cardLevelMarketCents: number | null = null,
): boolean {
  if (!validCents(averageCents)) return false;
  if (sampleSize < 1) return false;
  const avg = averageCents as number;

  // Absolute contamination ceiling — applies in every branch below, including
  // the self-inconsistent-baseline exemption.
  const generous = mostGenerousBaselineCents(baseline, cardLevelMarketCents);
  if (generous != null && avg > PPT_ABSOLUTE_CEILING_MULT * generous) {
    return false;
  }

  // Primary gate: the [0.25, 4.0] band against a self-consistent per-finish
  // market price (market inside its own low..high).
  if (tcgBaselineSelfConsistent(baseline)) {
    const ratio = avg / (baseline!.marketCents as number);
    return ratio >= SOLD_COMP_RATIO_MIN && ratio <= SOLD_COMP_RATIO_MAX;
  }

  // No per-finish market signal at all (finish absent from the subtype JSON).
  // Judge against the card-level TCGplayer price, mirroring how
  // tcgFinishBaselineForFinish() falls back for the Normal finish — extended to
  // every finish here so a priced card is never left unjudged.
  if (
    !validCents(baseline?.marketCents ?? null) &&
    validCents(cardLevelMarketCents)
  ) {
    const ratio = avg / (cardLevelMarketCents as number);
    return ratio >= SOLD_COMP_RATIO_MIN && ratio <= SOLD_COMP_RATIO_MAX;
  }

  // Per-finish market IS present but self-contradictory — TCG's own number is
  // the suspect one, so the band is not applied (same posture as
  // sold_comp_ratio_ok). Gross contamination was already caught by the ceiling.
  return true;
}
