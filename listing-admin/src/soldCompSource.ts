/**
 * Sold-comp source metadata + staleness tiers for the UI trust signals
 * (SOLD_COMPS_RELIABILITY_PLAN.md Phase 5).
 *
 * `market_sold_comps.source` values are written by the queue worker — see
 * supabase/functions/_shared/listing/. Rows from before 2026-06-10 have a
 * null source (no badge).
 */

export type SoldSourceMeta = {
  /** Short badge text. */
  label: string;
  /** Tooltip explaining where the number comes from. */
  title: string;
  /** Badge styling variant. */
  variant: "sold" | "observed" | "estimate";
};

const SOLD_SOURCE_META: Record<string, SoldSourceMeta> = {
  // legacy rows only — no new writes (Finding API decommissioned 2025-02-05).
  finding_api: {
    label: "eBay sold",
    title: "Average of real eBay sold listings (Finding API)",
    variant: "sold",
  },
  observed: {
    label: "Observed",
    title: "Sales confirmed via eBay quantity deltas",
    variant: "observed",
  },
  pokemonpricetracker: {
    label: "Est.",
    title:
      "Ungraded eBay sold average from PokemonPriceTracker — a third-party aggregator, not eBay data we pulled ourselves",
    variant: "estimate",
  },
  pokemonpricetracker_history: {
    label: "Est. (history)",
    title:
      "PokemonPriceTracker's backfilled historical sold aggregate — third-party data, not independently confirmed",
    variant: "estimate",
  },
  // Second real-sold vendor (2026-09-09). Named, not folded into "eBay sold":
  // it IS transaction-derived (eBay-sold + auction-house), but it is a vendor's
  // current aggregate with NO sale count, no recency and no history we can
  // audit, so the badge says whose number it is.
  pricecharting: {
    label: "PriceCharting",
    title:
      "Ungraded sold-derived value from PriceCharting — a third-party aggregator of eBay and auction-house sales. No sale count is published for it",
    variant: "sold",
  },
  // legacy rows only — no new writes.
  marketplace_insights: {
    label: "eBay sold",
    title: "eBay sold history (Marketplace Insights API)",
    variant: "sold",
  },
  browse_estimate: {
    label: "Asking",
    title:
      "Median ASKING price of active eBay listings — not sold data",
    variant: "estimate",
  },
  legacy: {
    label: "Legacy",
    title: "Source unknown — data written before source tracking was added (Jun 2026)",
    variant: "estimate",
  },
};

/**
 * `confidence` is accepted but no longer splits `observed` into confirmed vs
 * inferred: since 20260928000000 the only observed method is qty_delta, whose
 * confidence is 0.98–1.0 by construction. The parameter stays because callers
 * pass it and `soldSourceTooltip` still surfaces the score.
 */
export function soldSourceMeta(
  source: string | null | undefined,
  _confidence?: number | null,
): SoldSourceMeta | null {
  if (!source) return SOLD_SOURCE_META["legacy"] ?? null;
  return SOLD_SOURCE_META[source] ?? SOLD_SOURCE_META["legacy"] ?? null;
}

/**
 * Full tooltip text for a sold-source badge: what the source means, its
 * numeric confidence score when one exists (only `source='observed'` carries
 * a real 0–1 score — every other source has no per-row confidence, so the
 * badge label itself is the trust signal there), and the sample size backing
 * the number. Gives a user everything needed to judge trustworthiness without
 * leaving the page.
 */
export function soldSourceTooltip(
  source: string | null | undefined,
  confidence: number | null | undefined,
  sampleSize: number | null | undefined,
): string {
  const meta = soldSourceMeta(source, confidence);
  if (!meta) return "";
  const parts = [meta.title];
  if (source === "observed" && confidence != null) {
    parts.push(`Confidence score: ${Math.round(confidence * 100)}%.`);
  }
  if (sampleSize != null && sampleSize > 0) {
    parts.push(`Based on ${sampleSize} sale${sampleSize === 1 ? "" : "s"}.`);
  }
  return parts.join(" ");
}

/**
 * The sold-comp sentence for a public page's `<meta name="description">` and
 * its JSON-LD `Product.description` — the ONE place those two strings get
 * their wording, so the asking/sold distinction cannot be dropped on the way
 * out to a search engine.
 *
 * This exists because it was: the public card page emitted a flat
 * `eBay sold average $X` for every source. 78.8% of the cards its sitemap
 * emits carry a `browse_estimate` primary comp — a median ASKING price of
 * live listings — so the majority of indexed pages stated a sold price that
 * was not a sold price, in structured data, where the reader has none of the
 * on-page badge's context. Asking runs materially above sold.
 *
 * Returns null when there is nothing honest to say. Callers must treat null
 * as "omit the sentence" and never fall back to a generic one.
 */
export function soldMetaDescriptionPhrase(
  source: string | null | undefined,
  averagePriceCents: number | null | undefined,
  sampleSize: number | null | undefined,
  fmtCents: (cents: number) => string,
): string | null {
  if (averagePriceCents == null) return null;
  // sample_size 0 = verified empty (there is no value to describe). NULL is
  // different: it means the SOURCE publishes no count (PriceCharting), and a
  // missing count is not a reason to withhold a real price. Sources that do
  // carry a count always send a number, so this only ever admits the
  // no-count sources — every other null-source row still falls to `default`.
  if (sampleSize != null && sampleSize <= 0) return null;
  const price = fmtCents(averagePriceCents);
  switch (source) {
    case "browse_estimate":
      // Never the word "sold" — this is what live sellers are asking.
      return `eBay active listings average ${price} (asking, not sold).`;
    case "observed":
      return `eBay sold average ${price}.`;
    case "finding_api":
    case "marketplace_insights":
      return `eBay sold average ${price}.`;
    case "pokemonpricetracker":
    case "pokemonpricetracker_history":
      // Sold data, but a third party's aggregate rather than ours.
      return `Ungraded sold average ${price} (PokemonPriceTracker).`;
    case "pricecharting":
      // Sold-DERIVED, and named. No "(N sales)" clause is possible or implied —
      // PriceCharting publishes no count.
      return `Ungraded sold average ${price} via PriceCharting.`;
    default:
      // Unknown/legacy source: we cannot vouch for what it measures, so we
      // say nothing rather than guess. Silence is the safe default here.
      return null;
  }
}

// ---------------------------------------------------------------------------
// Composite trust tier — ONE answer to "how much should I trust this number",
// folding source quality, per-row confidence, sample size, freshness, and the
// plausibility flag into three tiers. The source badge answers "where from";
// this answers "how reliable". Rendered by SoldTrustMeter.tsx.
// ---------------------------------------------------------------------------

export type SoldTrustTier = "high" | "medium" | "low";

export type SoldTrustAssessment = {
  tier: SoldTrustTier;
  /** Display label for the tier. */
  label: "High" | "Medium" | "Low";
  /**
   * Human-readable notes explaining the tier: the source's nature first,
   * then any degradations (thin sample, stale value, plausibility flag).
   */
  reasons: string[];
  /** Mirrors the input — flagged values render as ⚠ instead of bars. */
  flagged: boolean;
};

/** Below this many sales a comp is "thin" — same cutoff as the grid's thin-sample chip. */
export const THIN_SAMPLE_MIN = 3;

const TIER_LABEL: Record<SoldTrustTier, SoldTrustAssessment["label"]> = {
  high: "High",
  medium: "Medium",
  low: "Low",
};

function degrade(tier: SoldTrustTier): SoldTrustTier {
  return tier === "high" ? "medium" : "low";
}

/** Base tier + explanation from the source alone. */
function soldTrustBase(
  source: string | null | undefined,
): { tier: SoldTrustTier; reason: string } {
  switch (source) {
    // legacy rows only — no new writes (Finding API decommissioned 2025-02-05).
    case "finding_api":
    case "marketplace_insights":
      return { tier: "high", reason: "real eBay sold history" };
    // qty_delta only since 20260928000000 — a quantity we watched decrease on
    // a known listing, so there is no inference to degrade for.
    case "observed":
      return { tier: "high", reason: "sales confirmed via eBay quantity tracking" };
    case "pokemonpricetracker":
    case "pokemonpricetracker_history":
      return { tier: "medium", reason: "third-party sold aggregate (PokemonPriceTracker)" };
    // Same tier as PPT: transaction-derived but a vendor's aggregate. It sits
    // below PPT within that tier in spirit (no sale count is published), which
    // the reason line says outright rather than inventing a fourth tier for.
    case "pricecharting":
      return {
        tier: "medium",
        reason: "third-party sold aggregate (PriceCharting) — no sale count published",
      };
    case "browse_estimate":
      return { tier: "low", reason: "asking prices, not sold data" };
    default:
      return { tier: "low", reason: "source unknown" };
  }
}

/**
 * Composite trust tier for a sold comp. Pure — callers supply the plausibility
 * flag (already computed per-finish via `soldCompFlaggedForFinish`).
 *
 * Rules: base tier from the source; degrade one tier for a thin sample
 * (< THIN_SAMPLE_MIN) and one for a stale value (> 21 days); a
 * plausibility-flagged value is ALWAYS low — flagged can never look confident.
 */
export function soldTrustAssessment(
  input: {
    source: string | null | undefined;
    confidence: number | null | undefined;
    sampleSize: number | null | undefined;
    updatedAt: string | null | undefined;
    flagged: boolean;
    /**
     * Why the value is flagged, when the caller knows a more specific reason
     * than the ratio band (see `soldCompFlagReason`). Ignored unless flagged.
     */
    flagReason?: string;
  },
  now: number = Date.now(),
): SoldTrustAssessment {
  const base = soldTrustBase(input.source);
  let tier = base.tier;
  const reasons = [base.reason];
  if (input.sampleSize != null && input.sampleSize > 0 && input.sampleSize < THIN_SAMPLE_MIN) {
    tier = degrade(tier);
    reasons.push(`only ${input.sampleSize} sale${input.sampleSize === 1 ? "" : "s"}`);
  }
  if (soldStaleness(input.updatedAt, now) === "stale") {
    tier = degrade(tier);
    reasons.push("value over 21 days old");
  }
  if (input.flagged) {
    tier = "low";
    reasons.push(input.flagReason ?? "outside plausible range vs TCGplayer");
  }
  return { tier, label: TIER_LABEL[tier], reasons, flagged: input.flagged };
}

/** Tooltip text for the trust meter: "High confidence — real eBay sold history". */
export function soldTrustTooltip(assessment: SoldTrustAssessment): string {
  return `${assessment.label} confidence — ${assessment.reasons.join(" · ")}`;
}

/**
 * True only for data we independently derived ourselves (our own BIN crawl
 * history), as opposed to a vendor's aggregation (PPT) — durable regardless
 * of any third-party dependency. Used to distinguish first-party vs borrowed
 * sold-history points in the UI (e.g. PriceHistoryChart dot styling).
 */
export function isFirstPartySoldSource(source: string | null | undefined): boolean {
  return source === "observed";
}

/**
 * Plausibility bounds for a sold comp vs its TCGplayer baseline. MUST stay in
 * sync with SQL `public.sold_comp_ratio_ok()` (migration `20260702130000`) —
 * the same definition drives `admin_sold_comp_outliers` and the data-health
 * digest. Computed client-side because sold values arrive over Realtime table
 * events, which bypass any server-side view.
 */
export const SOLD_COMP_RATIO_MIN = 0.25;
export const SOLD_COMP_RATIO_MAX = 4.0;

export const SOLD_COMP_FLAGGED_TITLE =
  "Outside plausible range vs TCGplayer — under review";

/**
 * True when a sold comp is implausibly far from the card's TCGplayer market
 * price (ratio outside [0.25, 4.0]). Missing comp or missing baseline → not
 * flagged (nothing to judge). Flagged values are dimmed, never hidden —
 * hiding data silently is its own trust problem; labeling it is honest.
 */
export function soldCompFlagged(
  avgCents: number | null | undefined,
  tcgCents: number | null | undefined,
): boolean {
  if (avgCents == null || tcgCents == null || tcgCents <= 0) return false;
  const ratio = avgCents / tcgCents;
  return ratio < SOLD_COMP_RATIO_MIN || ratio > SOLD_COMP_RATIO_MAX;
}

/** market_sold_comps.card_type → tcgplayer_prices_by_finish JSON key. */
const FINISH_JSON_KEYS: Record<string, string[]> = {
  Normal: ["Normal", "normal"],
  Holo: ["Holofoil", "Holo", "holofoil"],
  "Reverse Holo": ["Reverse Holofoil", "Reverse Holo", "reverse holofoil"],
};

/** Card fields needed to resolve a sold comp's TCG plausibility baseline. */
export type SoldCompBaselineCard = {
  tcgplayer_prices_by_finish?: unknown;
  tcgplayer_price_cents?: number | null;
};

/**
 * The TCG baseline a sold comp is judged against: the comp's OWN finish's
 * market price when the by-finish JSON has one, falling back to the card-level
 * price. Shared by `soldCompFlaggedForFinish` and the trust receipt (which
 * shows the number the plausibility check compared against).
 */
export function soldCompFinishBaselineCents(
  cardType: string | null | undefined,
  card: SoldCompBaselineCard | null | undefined,
): number | null {
  if (!card) return null;
  const raw =
    card.tcgplayer_prices_by_finish &&
      typeof card.tcgplayer_prices_by_finish === "object" &&
      !Array.isArray(card.tcgplayer_prices_by_finish)
      ? (card.tcgplayer_prices_by_finish as Record<string, unknown>)
      : null;
  for (const key of FINISH_JSON_KEYS[cardType ?? ""] ?? []) {
    const detail = raw?.[key];
    if (detail && typeof detail === "object" && !Array.isArray(detail)) {
      const m = (detail as Record<string, unknown>)["market_cents"];
      if (typeof m === "number" && Number.isFinite(m) && m > 0) {
        return m;
      }
    }
  }
  return card.tcgplayer_price_cents ?? null;
}

/**
 * Sources whose `sample_size` counts real SOLD transactions (a PPT/observed
 * aggregate, or the legacy real-sold APIs) rather than active listings. The
 * high-sample carve-out below trusts a large sample from one of these;
 * `browse_estimate` is excluded on purpose — its "sample" is a count of ASKING
 * listings, so a large browse sample at 4x+ is the exact asking-mistaken-for-sold
 * case the flag exists to catch, not evidence the value is real.
 */
const REAL_SOLD_SOURCES = new Set([
  "pokemonpricetracker",
  "pokemonpricetracker_history",
  // Sold-DERIVED aggregate (eBay sold + auction house). Operator decision
  // 2026-09-09: it counts as real sold and is eligible for deals + alerts.
  // MUST stay in sync with SQL public.is_real_sold_source() (20261050000000).
  "pricecharting",
  "observed",
  "finding_api",
  "marketplace_insights",
]);

export function isRealSoldSource(source: string | null | undefined): boolean {
  return source != null && REAL_SOLD_SOURCES.has(source);
}

/**
 * True for a sold-comp source whose value is a median of ACTIVE ASKING
 * listings rather than sold transactions (`browse_estimate`). Asking prices
 * run materially above sold, so a browse_estimate must never push a portfolio
 * line above the card's TCGplayer market price — see `blendUnitValueCents` in
 * usePortfolioValuation.ts (and its sync copy in the portfolio-snapshot Edge
 * Function). Deliberately narrower than `!isRealSoldSource`: a null/legacy
 * source is neither confirmed-asking nor confirmed-sold, so it is left uncapped
 * rather than suppressed on a guess.
 */
export function isAskingSource(source: string | null | undefined): boolean {
  return source === "browse_estimate";
}

/**
 * PokemonPriceTracker's ungraded `averagePrice` reads high on CHEAP cards:
 * graded and pricier same-name printings leak into the mean, and on a
 * sub-$50 card a handful of those moves the average a long way (DATA_AUDIT_FIX_
 * PLAN.md PR 2 diagnosis, 2026-09-28 — the bias is price-driven, not
 * sample-driven, so a large sample does NOT vouch for the value). Operator
 * decision: a PPT comp is "cheap-inflated" when its TCG baseline is > 0 and
 * under PPT_CHEAP_LINE_CENTS AND the comp is more than PPT_CHEAP_MAX_RATIO×
 * that baseline. Both inequalities are strict; no baseline → no judgment.
 *
 * SYNC CONTRACT — the same constants + predicate exist in:
 *   Edge  supabase/functions/_shared/listing/ppt_cheap_inflated.ts (portfolio-snapshot)
 *   SQL   public.ppt_cheap_inflated() (20261074000000; gates due_sold_threshold_alerts)
 * Parity: __tests__/listingPipeline/pptCheapInflatedParity.test.ts (Edge) and
 * __tests__/integration/pptCheapInflatedAlerts.integration.test.ts (SQL).
 */
export const PPT_CHEAP_LINE_CENTS = 5000;
export const PPT_CHEAP_MAX_RATIO = 2;

/**
 * Sources carrying PPT's ungraded sold mean. Only `pokemonpricetracker` is
 * ever stored in market_sold_comps today; `_history` lives in snapshots, but it
 * is the same mean day by day, so it is judged the same way wherever it lands.
 */
const PPT_SOURCES = new Set(["pokemonpricetracker", "pokemonpricetracker_history"]);

export function pptCheapInflated(
  source: string | null | undefined,
  compCents: number | null | undefined,
  baselineCents: number | null | undefined,
): boolean {
  if (source == null || !PPT_SOURCES.has(source)) return false;
  if (compCents == null || baselineCents == null) return false;
  if (!Number.isFinite(compCents) || !Number.isFinite(baselineCents)) return false;
  if (baselineCents <= 0 || baselineCents >= PPT_CHEAP_LINE_CENTS) return false;
  // Multiplied, not divided: integer-exact, so "exactly 2.0×" can never tip
  // over on float rounding (the SQL copy does the same).
  return compCents > PPT_CHEAP_MAX_RATIO * baselineCents;
}

/**
 * True when a portfolio blend must cap this comp at the TCG price rather than
 * let it exceed it: an ASKING comp (`isAskingSource`) or a cheap-inflated PPT
 * comp (`pptCheapInflated`). ONE definition shared by `blendUnitValueCents`,
 * `soldCompDrivesValue` (collectionMetrics.ts) and `rawValueCents`
 * (gradingRoi.ts), so they cannot disagree about which comps are capped.
 * Mirrored by `soldCompCappedAtTcg` in the portfolio-snapshot Edge Function.
 * An asking comp is capped whatever its value; a PPT comp only when the
 * cheap-inflated rule fires against `tcgCents`.
 */
export function soldCompCappedAtTcg(
  source: string | null | undefined,
  soldCents: number | null | undefined,
  tcgCents: number | null | undefined,
): boolean {
  return isAskingSource(source) || pptCheapInflated(source, soldCents, tcgCents);
}

/**
 * The "N sales" / "N listings" sub-line under a catalog tile's sold value.
 * A `browse_estimate` sample is a count of ACTIVE ASKING listings (capped at
 * eBay Browse's 25-item page size), NOT sold transactions — labeling it
 * "N sales" mislabels asking data as sold data on the most-viewed surface.
 * Asking sources count "listings"; every other source (real sold + legacy)
 * keeps "sales". Mirrors the asking-vs-sold split in `soldMetaDescriptionPhrase`.
 *
 * Returns NULL when there is no count to show — `sample_size` is NULL because
 * the source publishes none (PriceCharting returns a bare current aggregate).
 * Callers must render nothing for null; the previous `?? 0` would have printed
 * "0 sales" under a real price, which reads as "we found no sales" and is the
 * exact fabrication this helper exists to prevent.
 */
export function soldSampleCountLabel(
  source: string | null | undefined,
  sampleSize: number | null | undefined,
): string | null {
  if (sampleSize == null) return null;
  const n = sampleSize;
  const noun = isAskingSource(source) ? "listing" : "sale";
  return `${n} ${noun}${n === 1 ? "" : "s"}`;
}

/**
 * Above this many real sold events, a comp modestly over the plausibility band
 * is trusted as a genuine sold price (TCGplayer market lagging real demand —
 * e.g. Eevee-173 selling at ~4.5x a $13 TCG market on n=204) rather than dimmed
 * as an outlier. Contamination (a few graded/lot look-alikes leaking into PPT's
 * ungraded aggregate) is a handful of sales and cannot move an average this far
 * at this sample size; a thin sample can, which is why the cutoff sits well
 * above THIN_SAMPLE_MIN. Measured on prod 2026-08-21: 30 un-dims exactly the one
 * clearly-legitimate high-sample comp in the stuck 4–8x tail (n=204) and leaves
 * the ambiguous n=10–29 middle dimmed (next sample down was 19).
 *
 * DISPLAY / READ-TIME ONLY. This deliberately does NOT touch: the write guard
 * (ppt_sold_guard.ts still refuses to STORE these on refresh — the carve-out
 * only concerns what we do with a value already stored), the SQL
 * `sold_comp_ratio_ok()` ratio band, or `admin_sold_comp_outliers` (operators
 * keep reviewing these). The frontend un-dims a well-sampled real sold price
 * while the operator surface still lists it — an intentional divergence, not a
 * broken mirror.
 *
 * Does NOT apply to a cheap-inflated PPT comp (`pptCheapInflated`, 2026-09-28):
 * on sub-$50 cards PPT's inflation grows with the sample, so a large n is not
 * evidence there. `soldCompFlagReason` checks that rule before this one.
 */
export const SOLD_COMP_TRUST_MIN_SAMPLE = 30;

/**
 * The carve-out overrides only a HIGH-side flag, and only up to this multiple —
 * the same 8x line the 20261017000000 cleanup used to separate "ambiguous tail,
 * keep" from "gross contamination, delete". Beyond 8x a value stays dimmed no
 * matter how well sampled. A value BELOW the band (< 0.25x) is never rescued
 * either — a large sample far under market is a damaged/proxy/lot signal the
 * sample count does not vouch for.
 */
export const SOLD_COMP_TRUST_MAX_RATIO = 8.0;

/**
 * True when a comp is a well-sampled real-sold value sitting just above the
 * plausibility band — trusted enough to render undimmed. Overrides only the
 * high-side flag in (4x, 8x]; see SOLD_COMP_TRUST_MIN_SAMPLE / _MAX_RATIO.
 */
export function soldCompRealSoldTrusted(
  source: string | null | undefined,
  sampleSize: number | null | undefined,
  avgCents: number | null | undefined,
  tcgCents: number | null | undefined,
): boolean {
  if (!isRealSoldSource(source)) return false;
  if (sampleSize == null || sampleSize < SOLD_COMP_TRUST_MIN_SAMPLE) return false;
  if (avgCents == null || tcgCents == null || tcgCents <= 0) return false;
  const ratio = avgCents / tcgCents;
  return ratio > SOLD_COMP_RATIO_MAX && ratio <= SOLD_COMP_TRUST_MAX_RATIO;
}

/**
 * Per-finish variant of `soldCompFlagged` — the comp is judged against its
 * OWN finish's TCG market price when the by-finish JSON has one, matching
 * `admin_sold_comp_outliers` since migration `20260718000000` (a $370 RH comp
 * on a $534-RH / $25-Normal card must not flag at 14.8x). Falls back to the
 * card-level price when the finish has no usable market value. The view's
 * closest-available-finish fallback (vintage cards whose comps display under
 * 'Normal' while TCGplayer only keys Unlimited/1st Edition Holofoil) is NOT
 * mirrored here — accepted drift for a dim/tooltip on those few cards.
 *
 * `trust` (the comp's source + sample_size) opts into the well-sampled
 * real-sold carve-out (`soldCompRealSoldTrusted`): a genuine, heavily-sampled
 * sold price modestly over the TCG band renders undimmed instead of "under
 * review". Omit it for the pure ratio behaviour (unchanged).
 */
export function soldCompFlaggedForFinish(
  avgCents: number | null | undefined,
  cardType: string | null | undefined,
  card: SoldCompBaselineCard | null | undefined,
  trust?: { source: string | null | undefined; sampleSize: number | null | undefined },
): boolean {
  if (avgCents == null || !card) return false;
  return soldCompFlagReason(avgCents, soldCompFinishBaselineCents(cardType, card), trust) != null;
}

const PPT_CHEAP_INFLATED_REASON =
  "third-party average over 2× a sub-$50 TCGplayer price — likely includes graded or pricier-printing sales";

/**
 * The display flag, against an already-resolved baseline: null when the comp
 * reads normally, else the trust-meter reason it is "under review". Shared by
 * `soldCompFlaggedForFinish` and `soldTrustFor` so the tile and the meter agree.
 *
 * Order matters. A cheap-inflated PPT comp (`pptCheapInflated`) is flagged
 * FIRST, at any sample size, so the well-sampled carve-out below can never
 * un-dim it — on cheap cards PPT's inflation grows WITH the sample. This is a
 * display-level divergence from the pure `soldCompFlagged()` / SQL
 * `sold_comp_ratio_ok()`, like the carve-out itself: the 2–4× band is inside
 * the SQL ratio, so `admin_sold_comp_outliers` does not list these rows.
 */
export function soldCompFlagReason(
  avgCents: number | null | undefined,
  baselineCents: number | null | undefined,
  trust?: { source: string | null | undefined; sampleSize: number | null | undefined },
): string | null {
  if (avgCents == null) return null;
  if (trust && pptCheapInflated(trust.source, avgCents, baselineCents)) {
    return PPT_CHEAP_INFLATED_REASON;
  }
  if (!soldCompFlagged(avgCents, baselineCents)) return null;
  if (trust && soldCompRealSoldTrusted(trust.source, trust.sampleSize, avgCents, baselineCents)) {
    return null;
  }
  return "outside plausible range vs TCGplayer";
}

/**
 * Minimal `market_sold_comps` row shape shared by the grid and detail page.
 *
 * `sample_size` is nullable since 20261050000000: NULL means the source
 * publishes no count (PriceCharting), which is distinct from 0 = verified
 * empty. Never coerce a NULL to 0 for display.
 */
export type SoldTrustRow = {
  source: string | null;
  source_confidence: number | null;
  sample_size: number | null;
  updated_at: string;
  average_price_cents: number | null;
};

/** Everything the trust receipt popover itemizes about one sold value. */
export type SoldTrustReceipt = {
  valueCents: number | null;
  /** TCG baseline the plausibility check judged against (null = nothing to judge). */
  baselineCents: number | null;
  source: string | null;
  confidence: number | null;
  sampleSize: number | null;
  updatedAt: string | null;
};

/**
 * One-stop trust bundle for a sold comp row: resolves the finish baseline,
 * runs the plausibility check, and returns the composite assessment plus the
 * receipt data SoldTrustMeter's popover itemizes. Call sites pass the same
 * (cardType, card) they already hand to `soldCompFlaggedForFinish`.
 */
export function soldTrustFor(
  row: SoldTrustRow,
  cardType: string | null | undefined,
  card: SoldCompBaselineCard | null | undefined,
): { assessment: SoldTrustAssessment; receipt: SoldTrustReceipt } {
  const baselineCents = soldCompFinishBaselineCents(cardType, card);
  // Same rule as soldCompFlaggedForFinish (cheap-inflated PPT first, then the
  // ratio band minus the well-sampled carve-out), so the meter and the tile agree.
  const flagReason = soldCompFlagReason(row.average_price_cents, baselineCents, {
    source: row.source,
    sampleSize: row.sample_size,
  });
  const assessment = soldTrustAssessment({
    source: row.source,
    confidence: row.source_confidence,
    sampleSize: row.sample_size,
    updatedAt: row.updated_at,
    flagged: flagReason != null,
    flagReason: flagReason ?? undefined,
  });
  return {
    assessment,
    receipt: {
      valueCents: row.average_price_cents,
      baselineCents,
      source: row.source,
      confidence: row.source_confidence,
      sampleSize: row.sample_size,
      updatedAt: row.updated_at,
    },
  };
}

export type SoldStaleness = "fresh" | "aging" | "stale";

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * How current the stored sold VALUE is (updated_at = last refresh with data;
 * last_checked_at may be newer when checks found nothing new).
 * fresh < 7 days; aging 7–21 days; stale > 21 days.
 */
export function soldStaleness(
  updatedAtIso: string | null | undefined,
  now: number = Date.now(),
): SoldStaleness {
  if (!updatedAtIso) return "stale";
  const ageMs = now - new Date(updatedAtIso).getTime();
  if (!Number.isFinite(ageMs)) return "stale";
  if (ageMs < 7 * DAY_MS) return "fresh";
  if (ageMs < 21 * DAY_MS) return "aging";
  return "stale";
}
