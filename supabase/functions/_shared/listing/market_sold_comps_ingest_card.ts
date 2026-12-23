/**
 * Per-card eBay Finding (sold) → market_sold_comps ingest helpers.
 *
 * Architecture (Phase 2+):
 *   prepareCardSoldFinishes() — derive active finishes + delete excluded rows.
 *   processSoldFinish()       — one Finding call + upsert + refresh row update.
 *   ingestOneCardSoldComps()  — thin wrapper around the above two used by the
 *                               queue worker for single-card full processing.
 */
import {
  ebayClientCredentialsToken,
  searchBrowseBinListings,
  type SoldCompsFetchResult,
} from "./ebay_market.ts";
import {
  fetchPptGradedByTcgplayerId,
  pptApiKey,
  pptLookupCacheFresh,
  type PptGradedFetchResult,
  type PptGradedResult,
} from "./pokemon_price_tracker.ts";
import {
  cardNumberMatchesProductName,
  consoleNameMatchesCardSet,
  fetchPricechartingLoosePrice,
  isSealedForPriceCharting,
  priceChartingApiKey,
  type PriceChartingGame,
  searchPriceCharting,
} from "./pokemon_price_charting.ts";
import {
  canonicalMarketRssTitle,
  canonicalSealedRssTitle,
  ebayCompSearchQuery,
  ebayFindingSearchQuery,
  ebaySealedSearchQuery,
  isSealedProduct,
  sealedSoldBaselineCents,
  stripNameQualifiers,
  type PokemonCardCompSource,
} from "./market_comps.ts";
import { ingestBrowseListingsForFinish } from "./market_comps_ingest_card.ts";
import {
  cardHasTcgPricingScope,
  marketCompFinishesExcludedByTcg,
  marketCompFinishesFallback,
  primaryPriceCentsForFinish,
  tcgFinishBaselineForFinish,
  tcgplayerActiveFinishes,
} from "./tcg_finish_scope.ts";
import { browseAskingEstimateCents } from "./browse_estimate_guard.ts";
import {
  BROWSE_IDENTITY_INSUFFICIENT_REASON,
  decideBrowseEstimate,
} from "./browse_identity_estimate.ts";
import { pptSoldAcceptable, type TcgFinishBaseline } from "./ppt_sold_guard.ts";
import {
  soldSourceUnavailableReason,
  type SoldSourceUnavailableReason,
} from "./sold_source_coverage.ts";
import { nextSoldRefreshAtIso } from "./market_refresh.ts";
import { inLaunchWeek, observedSummaryCut, priceDiscoveryPhase } from "./price_discovery.ts";
import { sealedCatalogClass } from "./sealed_unit_class.ts";
import { lowValueExclusionFields } from "./low_value_guard.ts";
import type { MarketCardType } from "./rss_market.ts";
import { serviceClient } from "./supabase_admin.ts";

/** raw.reason of tryBrowseSoldFallback's verified empty for a set_of_n product (G2). */
export const BROWSE_SET_OF_N_UNSERVABLE_REASON = "browse_set_of_n_unservable";

type ServiceAdmin = ReturnType<typeof serviceClient>;

export type IngestOneCardSoldOptions = {
  /** Space sold-fetch calls to reduce eBay throttling (0 = no delay). */
  delayMs: number;
  /** When false, skip `market_sold_comp_snapshots` inserts (on-demand detail fetches). */
  recordSnapshots: boolean;
  /** From `pokemon_card_market_refresh.refresh_tier` for this card. */
  refreshTier: string;
};

export type IngestOneCardSoldResult = {
  searches: number;
  rowsUpserted: number;
  errors: string[];
};

export type PrepareCardSoldFinishesResult = {
  activeFinishes: MarketCardType[];
  errors: string[];
};

export type ProcessSoldFinishOptions = {
  recordSnapshots: boolean;
  refreshTier: string;
  /**
   * Budget bucket for the PPT graded refresh AND the PriceCharting leg:
   * 'hot_mover' for priority queue items, 'sweep' for background.
   */
  pptBucket?: string;
};

export type ProcessSoldFinishResult = {
  upserted: boolean;
  /** True when the fetch was a verified clean empty (no sold items). */
  emptyResult?: boolean;
  /**
   * True when Browse had listings but too few passed the identity check
   * (sold-listing-identity G1) — NOT a verified empty, so emptyResult is false.
   */
  identityInsufficient?: boolean;
  /**
   * Set when no sold source could serve the card at all, so no fetch happened.
   * Distinct from emptyResult ("we looked, there were no sales") — counted
   * separately by the worker so a skip is never logged as a processed item.
   */
  skippedReason?: SoldSourceUnavailableReason;
  errors: string[];
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Persist a write-guard refusal to sold_comp_guard_rejections so operators
 * can spot-check whether a correct price was rejected (AdminPage panel;
 * pruned to 30 days). Best-effort — a logging failure must never fail the
 * queue item, so errors are only console-logged.
 */
async function logGuardRejection(
  admin: ServiceAdmin,
  entry: {
    cardId: string;
    cardType: MarketCardType;
    source: string;
    rejectedAverageCents: number | null;
    sampleSize: number | null;
    baseline: TcgFinishBaseline | null;
    /**
     * Why, when it is NOT a plausibility-band refusal (sold-listing-identity:
     * "browse_identity_insufficient"). NULL = the classic ratio/guard refusal
     * every pre-existing consumer counts. Columns added by the
     * sold-listing-identity migration — omitted from the insert when unset so
     * classic rows never depend on them.
     */
    reason?: string;
    reasonCounts?: Record<string, number>;
  },
): Promise<void> {
  const { error } = await admin.from("sold_comp_guard_rejections").insert({
    ...(entry.reason ? { reason: entry.reason, reason_counts: entry.reasonCounts ?? null } : {}),
    pokemon_card_image_id: entry.cardId,
    card_type: entry.cardType,
    source: entry.source,
    rejected_average_cents: entry.rejectedAverageCents,
    sample_size: entry.sampleSize,
    baseline_market_cents: entry.baseline?.marketCents ?? null,
    baseline_low_cents: entry.baseline?.lowCents ?? null,
    baseline_high_cents: entry.baseline?.highCents ?? null,
  });
  if (error) {
    console.error("sold_comp_guard_rejections insert:", error.message);
  }
}

/** Consecutive verified-clean empty results before a card parks dormant. */
const DORMANT_EMPTY_STREAK = 3;

/**
 * Empty-streak bookkeeping for ONE verified-clean empty result (pure; the
 * caller only invokes it when the pass came back empty).
 *
 * Launch week (presale or day 0-7, `inLaunchWeek()` — price-discovery PR 5,
 * plan B.2 "Dormancy"): an empty is expected ("no one has sold it YET"), so it
 * does NOT count. The prior streak is written back unchanged and the card does
 * not park dormant on it, which would otherwise idle a fresh card for a year in
 * exactly the sets the newest-set enqueuer exists for. The empty itself and its
 * next-refresh time are still recorded by the caller. Day 8+ counts as before.
 *
 * High-value singles (>= $50) never park dormant (see the caller's comment).
 *
 * `identityInsufficient` (see isIdentityInsufficientResult) is exempt the same
 * way as launch week.
 */
export function soldEmptyDormancy(
  priorStreak: number | null | undefined,
  opts: { launchWeek: boolean; isHighValue: boolean; identityInsufficient?: boolean },
): { streak: number; dormant: boolean } {
  const prior = priorStreak ?? 0;
  // sold-listing-identity (plan G1): a Browse pass that found listings but too
  // few passing the identity check is NOT a verified empty — same exemption as
  // launch week: streak unchanged, never parks dormant.
  if (opts.launchWeek || opts.identityInsufficient) return { streak: prior, dormant: false };
  const streak = prior + 1;
  return { streak, dormant: streak >= DORMANT_EMPTY_STREAK && !opts.isHighValue };
}

/**
 * True for the Browse fallback's "listings exist but too few pass the identity
 * check" result (sold-listing-identity, plan G1). processSoldFinish treats it
 * as NOT a verified empty: last_checked_at only, no last_verified_empty_at, no
 * empty-streak increment, no dormant parking, and no new sample_size=0
 * placeholder (that row would claim "we looked and there were no sales").
 */
export function isIdentityInsufficientResult(
  sold: Pick<SoldCompsFetchResult, "sampleSize" | "raw">,
): boolean {
  return sold.sampleSize === 0 &&
    (sold.raw as { reason?: unknown } | null | undefined)?.reason ===
      BROWSE_IDENTITY_INSUFFICIENT_REASON;
}

/**
 * One observed-sales summary row: the `market_observed_sold_summary` view and
 * `market_observed_sold_summary_since()` (20261102000000) return the same
 * columns. Only the ones the observed leg reads are listed.
 */
export type ObservedSoldSummaryRow = {
  sample_size: number;
  average_price_cents: number | null;
  min_price_cents: number | null;
  max_price_cents: number | null;
  most_recent_price_cents: number | null;
  most_recent_observed_at: string;
  confidence_avg: number | null;
  user_confirmed_count: number | null;
};

const OBSERVED_STALE_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * The observed leg's acceptance bar (before the plausibility gate): >= 3
 * events, or >= 1 user_confirmed event (a human marked a deal listing sold,
 * corroborated by a getItem 404/410/qty-0 — see market-listing-mark-sold +
 * 20261008000000), AND the most recent event inside 30 days. Applied unchanged
 * to the post-launch-week summary (price-discovery PR 5, operator decision 5.1).
 */
export function observedSummaryMeetsBar(
  row: Pick<ObservedSoldSummaryRow, "sample_size" | "user_confirmed_count" | "most_recent_observed_at"> | null,
  now: number = Date.now(),
): boolean {
  if (!row) return false;
  const hasUserConfirmed = (row.user_confirmed_count ?? 0) >= 1;
  if (row.sample_size < 3 && !hasUserConfirmed) return false;
  const recentMs = new Date(row.most_recent_observed_at).getTime();
  return Number.isFinite(recentMs) && recentMs >= now - OBSERVED_STALE_MS;
}

/**
 * Observed-sales fallback (Phase 3): our own sold events, now exclusively
 * qty_delta — a quantity we watched decrease on a known eBay listing.
 * Per-finish, so it applies to every queue item. Requires a meaningful recent
 * sample: >= 3 events with the most recent inside 30 days.
 *
 * This leg used to be dominated by disappearance inference, which was removed
 * in 20260928000000 after sampling measured its precision below 1%. qty_delta
 * only fires on multi-quantity listings, so this leg is now RARE (86 lifetime
 * events at removal) — expect most cards to fall straight through to
 * PriceCharting / Browse.
 *
 * Launch-week cut (price-discovery PR 5, plan B.2): week-1 sales run 2-5x the
 * settled price and would otherwise sit in the 90-day median until day 97. From
 * day 8 to day 97 (`observedSummaryCut()` non-null) the leg also reads the
 * post-launch-week summary (`market_observed_sold_summary_since`, p_since = the
 * cut) and uses it in place of the view row when it meets the same bar. When it
 * does not, the view row is used as before and, if it really holds launch-week
 * events, the result carries `raw.launch_week_included = true`, which
 * processSoldFinish() persists as market_sold_comps.launch_week_included
 * (column added by 20261104000000, price-discovery PR 6). A failed RPC
 * degrades to the pre-PR-5 behaviour. The plausibility gate below
 * judges whichever summary was chosen.
 */
export async function tryObservedSoldFallback(
  admin: ServiceAdmin,
  card: PokemonCardCompSource,
  cardType: MarketCardType,
  sealed: boolean,
  now: number = Date.now(),
): Promise<SoldCompsFetchResult | null> {
  const { data: fullRow, error } = await admin
    .from("market_observed_sold_summary")
    .select(
      "sample_size, average_price_cents, min_price_cents, max_price_cents, most_recent_price_cents, most_recent_observed_at, confidence_avg, user_confirmed_count",
    )
    .eq("pokemon_card_image_id", card.id)
    .eq("card_type", cardType)
    .maybeSingle();
  if (error) {
    console.error("observed summary read error:", error.message);
    return null;
  }
  // The plausibility gate below still applies to a summary that clears the bar,
  // so an implausibly-low confirmed price is rejected and falls through to
  // PriceCharting/Browse rather than repricing the card. The unique index caps
  // user_confirmed at one event per listing.
  //
  // The post-launch summary is a subset of the full one (same 90-day window,
  // later start), so it can only clear the bar when the full row does — no RPC
  // is spent on a card that fails here.
  if (!observedSummaryMeetsBar(fullRow, now)) return null;
  let data = fullRow as ObservedSoldSummaryRow;
  let launchWeekIncluded = false;

  const cut = observedSummaryCut(card.set_release_date, now);
  if (cut) {
    const { data: sinceRows, error: sinceErr } = await admin.rpc(
      "market_observed_sold_summary_since",
      { p_card_id: card.id, p_card_type: cardType, p_since: cut },
    );
    if (sinceErr) {
      console.error("observed summary since read error:", sinceErr.message);
    } else {
      const post = ((sinceRows ?? []) as ObservedSoldSummaryRow[])[0] ?? null;
      if (observedSummaryMeetsBar(post, now)) {
        data = post!;
      } else if (data.sample_size > (post?.sample_size ?? 0)) {
        // Events at or before the cut (presale/launch week) are in the full row.
        launchWeekIncluded = true;
        console.log("[observed_sold_fallback] launch_week_included", JSON.stringify({
          card: card.id,
          cardType,
          cut,
          full_sample: data.sample_size,
          post_launch_sample: post?.sample_size ?? 0,
        }));
      }
    }
  }

  // Plausibility gate (2026-07-08 audit, observed leg): the
  // self-consistency-gated ratio band from ppt_sold_guard.ts, written for the
  // retired PPT ungraded leg — the guard logic is source-agnostic, and this
  // leg is now its only caller. All 7 observed rows in that audit's outliers
  // panel were Reverse Holo medians sitting far below their finish's TCG
  // market price; 5 of those baselines were self-inconsistent thin vintage
  // markets (single TCG listing, market outside its own low..high — eBay may
  // well be the truer number, so those are accepted and stay visible in the
  // outliers panel), but the two with trustworthy baselines (Gengar (16) at 0.18x,
  // Rattata 071/109 at 0.05x) were genuinely implausible — wrong-card /
  // damaged-copy contamination of what was then the disappearance inference
  // (removed 20260928000000; the guard stays, it is source-agnostic).
  // Returning null falls through to PriceCharting/Browse (Browse carries its
  // own guard; PriceCharting deliberately has none — see its docblock).
  //
  // Sealed used to be blanket-exempt here ("observed is their ONLY sold source,
  // and their baseline is card-level only"). 2026-07-25: it has a baseline now —
  // sealedSoldBaselineCents() (TCG price, else MSRP `retail_price_cents`) — so it is
  // judged whenever one exists, and only degrades to unguarded when neither
  // price is known. pptSoldAcceptable() takes the self-consistency-gated
  // shape, so the sealed baseline is passed as a market-only band.
  {
    const baseline = sealed
      ? (() => {
        const cents = sealedSoldBaselineCents(card);
        return cents == null
          ? null
          : { marketCents: cents, lowCents: null, highCents: null };
      })()
      : tcgFinishBaselineForFinish(
        card,
        cardType as "Normal" | "Holo" | "Reverse Holo",
      );
    if (
      !pptSoldAcceptable(
        data.average_price_cents,
        data.sample_size,
        baseline,
        sealed ? null : (card.tcgplayer_price_cents ?? null),
      )
    ) {
      console.log("[observed_sold_fallback] rejected", JSON.stringify({
        card: card.id,
        cardType,
        average_cents: data.average_price_cents,
        sample: data.sample_size,
        baseline,
      }));
      await logGuardRejection(admin, {
        cardId: card.id,
        cardType,
        source: "observed",
        rejectedAverageCents: data.average_price_cents,
        sampleSize: data.sample_size,
        baseline,
      });
      return null;
    }
  }

  return {
    averageCents: data.average_price_cents,
    sampleSize: data.sample_size,
    source: "observed",
    minCents: data.min_price_cents,
    maxCents: data.max_price_cents,
    mostRecentSoldCents: data.most_recent_price_cents,
    mostRecentSoldEndAt: data.most_recent_observed_at,
    sourceConfidence: data.confidence_avg ?? null,
    raw: launchWeekIncluded
      ? { source: "observed", launch_week_included: true }
      : { source: "observed" },
  };
}

/**
 * Persist PPT graded data (Phase 1 of the graded-cards plan, 2026-07-09):
 * per-grade current aggregates → graded_card_sold_summaries (upsert), daily
 * history buckets → graded_card_sold_comps as
 * source='pokemonpricetracker_history' rows (plain insert behind the
 * graded_history_high_water() per-grade high-water mark — PostgREST
 * on_conflict cannot target the partial dedup index, and the single-writer
 * worker makes the high-water approach race-free).
 *
 * NO ratio guard: graded prices are legitimately 10–30x the raw TCG baseline,
 * so pptSoldAcceptable() does not apply — dollarsToCents bounds inside the
 * extractor are the only value gate.
 *
 * Best-effort by design: every failure is console-logged only. Graded data is
 * supplemental to the queue item's sold comp — a graded write failure must
 * never fail or dead-letter the item.
 */
async function persistPptGradedData(
  admin: ServiceAdmin,
  card: PokemonCardCompSource,
  primaryFinish: MarketCardType,
  graded: PptGradedResult,
): Promise<void> {
  if (graded.kind !== "data" || graded.grades.length === 0) return;

  // Current per-grade aggregates. updated_at/price_changed_at are owned by
  // the table's BEFORE UPDATE trigger — never sent from here.
  const { error: sumErr } = await admin
    .from("graded_card_sold_summaries")
    .upsert(
      graded.grades.map((g) => ({
        pokemon_card_image_id: card.id,
        grading_company: g.company,
        grade: g.grade,
        sale_count: g.count,
        average_price_cents: g.averageCents,
        median_price_cents: g.medianCents,
        min_price_cents: g.minCents,
        max_price_cents: g.maxCents,
        smart_price_cents: g.smartPriceCents,
        smart_price_confidence: g.smartConfidence,
        market_trend: g.marketTrend,
        window_days: 90,
      })),
      { onConflict: "pokemon_card_image_id,grading_company,grade" },
    );
  if (sumErr) {
    console.error("graded_card_sold_summaries upsert:", sumErr.message);
  }

  // Daily history buckets, strictly newer than the per-grade high-water mark.
  const withHistory = graded.grades.filter((g) => g.history.length > 0);
  if (withHistory.length === 0) return;

  const { data: highWater, error: hwErr } = await admin
    .rpc("graded_history_high_water", { p_card_id: card.id });
  if (hwErr) {
    console.error("graded_history_high_water:", hwErr.message);
    return; // without the mark an insert could duplicate — skip this pass
  }
  const maxByGrade = new Map<string, string>();
  for (const row of (highWater ?? []) as Array<
    { grading_company: string; grade: string; max_sold_at: string | null }
  >) {
    if (row.max_sold_at) {
      maxByGrade.set(`${row.grading_company}::${row.grade}`, row.max_sold_at);
    }
  }

  const rows: Record<string, unknown>[] = [];
  for (const g of withHistory) {
    const since = maxByGrade.get(`${g.company}::${g.grade}`) ?? null;
    for (const day of g.history) {
      if (since != null && day.dateIso <= since) continue;
      rows.push({
        pokemon_card_image_id: card.id,
        card_type: String(primaryFinish),
        grading_company: g.company,
        grade: g.grade,
        price_cents: day.averageCents,
        sample_size: day.sampleSize,
        sold_at: day.dateIso,
        source: "pokemonpricetracker_history",
        ebay_item_id: null,
      });
    }
  }
  if (rows.length === 0) return;

  const { error: histErr } = await admin
    .from("graded_card_sold_comps")
    .insert(rows);
  if (histErr) {
    console.error("graded_card_sold_comps history insert:", histErr.message);
  }
}

/**
 * Newest-release-set membership (newest_release_card_sets(5), top-5 since
 * migration 20260818000000) with a per-isolate cache — one RPC round trip per
 * worker run, not per item. Fails closed to `false` on RPC error (callers
 * then apply the conservative default-TTL behavior).
 */
let newestSetsCache: { sets: Set<string>; fetchedAtMs: number } | null = null;
const NEWEST_SETS_CACHE_TTL_MS = 10 * 60 * 1000;

async function isNewestReleaseSet(
  admin: ServiceAdmin,
  cardSet: string | null,
): Promise<boolean> {
  if (!cardSet || cardSet.trim() === "") return false;
  if (
    !newestSetsCache ||
    Date.now() - newestSetsCache.fetchedAtMs > NEWEST_SETS_CACHE_TTL_MS
  ) {
    const { data, error } = await admin
      .rpc("newest_release_card_sets", { p_n: 5 });
    if (error) {
      console.error("newest_release_card_sets rpc error:", error.message);
      return false;
    }
    newestSetsCache = {
      sets: new Set(
        ((data ?? []) as Array<{ card_set: string }>).map((r) => r.card_set),
      ),
      fetchedAtMs: Date.now(),
    };
  }
  return newestSetsCache.sets.has(cardSet);
}

/** What one refreshPptGradedData() call did — returned for tests and logs. */
export type PptGradedRefreshOutcome =
  /** No lookup: key unset, no product id, not the primary finish, a fresh
   * ppt_lookup_misses entry, or the daily budget was refused/errored. */
  | "skipped"
  | PptGradedFetchResult["kind"];

/**
 * PokemonPriceTracker GRADED refresh — a side step of processSoldFinish(), NOT
 * a sold-comp source. It never returns a value for market_sold_comps.
 *
 * PPT has served graded sales only since 2026-10-14 (see the module docblock of
 * pokemon_price_tracker.ts for the evidence). Until 2026-11-30 this was
 * tryPptSoldFallback(), the 2nd leg of the sold chain; its ungraded branch —
 * the sold_comp_source_blocks check (20261082000000), the pptSoldAcceptable()
 * write guard and its sold_comp_guard_rejections log, and the
 * source='pokemonpricetracker' comp it returned — had been dead since the
 * upstream change and was removed rather than left dormant.
 *
 * Everything that decides WHO spends PPT credits is unchanged, so graded
 * coverage does not regress: the API key and product-id checks, the
 * primary-finish-only rule (PPT data is card-level, so one lookup per card,
 * never one per finish), the ppt_lookup_misses cache check, the 2-credit
 * consume_ppt_call() in the caller's hot_mover/sweep bucket, the fetch,
 * persistPptGradedData(), and miss caching for a card PPT does not know. The
 * call site also runs where the old leg did (only after the observed leg came
 * back empty).
 *
 * Caching (see pokemon_price_tracker.ts for the full classification):
 *   data        → graded data persisted; NOT cached (the lookup is the refresh)
 *   empty       → PPT knows the card and its grade host (salesByGrade) holds
 *                 no grade keys → last_empty_at/empties
 *   not_found   → PPT has no such card → last_miss_at/misses
 *   unavailable → HTTP error / 429 / non-JSON / fetch error, no ebay section
 *                 (ppt_no_ebay_section), no grade host (ppt_no_grade_host),
 *                 or unparseable grade keys → NOT cached; the next pass
 *                 retries, and the shape problems log their keys
 * Cache writes are best-effort: a failure only costs a repeat lookup.
 */
export async function refreshPptGradedData(
  admin: ServiceAdmin,
  card: PokemonCardCompSource,
  cardType: MarketCardType,
  sealed: boolean,
  pptBucket = "sweep",
): Promise<PptGradedRefreshOutcome> {
  const apiKey = pptApiKey();
  if (!apiKey) return "skipped";

  const productId = card.tcgplayer_product_id;
  if (productId == null || String(productId).trim() === "") return "skipped";

  const primaryFinish: MarketCardType = sealed
    ? "Normal"
    : (cardHasTcgPricingScope(card)
      ? tcgplayerActiveFinishes(card)
      : marketCompFinishesFallback())[0];
  if (cardType !== primaryFinish) return "skipped";

  // Negative-result cache: cards PPT does not know burn 2 credits per lookup
  // and retry churn repeats that daily. Skip cards that missed within the TTL
  // — 7 days normally, 2 days for newest-release-set cards (PPT adds new sets
  // within days, so the long cache holds closed exactly while the answer is
  // flipping to yes; see pptMissCacheFresh). The same row also caches a
  // PPT "empty" (known card, no graded sales) under last_empty_at, same TTL —
  // see pptLookupCacheFresh (data-audit PR 6).
  const { data: missRow } = await admin
    .from("ppt_lookup_misses")
    .select("last_miss_at, last_empty_at")
    .eq("pokemon_card_image_id", card.id)
    .maybeSingle();
  if (
    pptLookupCacheFresh(
      missRow ?? null,
      await isNewestReleaseSet(admin, card.card_set),
      Date.now(),
    )
  ) {
    return "skipped";
  }

  const { data: budgetOk, error: budgetErr } = await admin
    .rpc("consume_ppt_call", { p_n: 2, p_bucket: pptBucket });
  if (budgetErr) {
    console.error("consume_ppt_call error:", budgetErr.message);
    return "skipped";
  }
  if (budgetOk === false) return "skipped";

  const result = await fetchPptGradedByTcgplayerId(apiKey, productId);

  if (result.kind === "data") {
    await persistPptGradedData(admin, card, primaryFinish, result);
  } else if (result.kind === "empty") {
    // Kept apart from `misses` (last_empty_at / empties) so "not in PPT" and
    // "PPT has no graded sales" stay distinguishable.
    const { data: prevRow } = await admin
      .from("ppt_lookup_misses")
      .select("empties")
      .eq("pokemon_card_image_id", card.id)
      .maybeSingle();
    const { error: emptyErr } = await admin.from("ppt_lookup_misses").upsert({
      pokemon_card_image_id: card.id,
      last_empty_at: new Date().toISOString(),
      empties: (prevRow?.empties ?? 0) + 1,
    });
    if (emptyErr) console.error("ppt_lookup_misses empty write:", emptyErr.message);
  } else if (result.kind === "not_found") {
    // Card not in PPT's database — cache the miss so retries don't re-burn
    // credits for 7 days.
    const { data: prevMiss } = await admin
      .from("ppt_lookup_misses")
      .select("misses")
      .eq("pokemon_card_image_id", card.id)
      .maybeSingle();
    await admin.from("ppt_lookup_misses").upsert({
      pokemon_card_image_id: card.id,
      last_miss_at: new Date().toISOString(),
      misses: (prevMiss?.misses ?? 0) + 1,
    });
  }
  // "unavailable" is deliberately not cached; the queue retries it normally.
  return result.kind;
}

/**
 * Confidence recorded on a PriceCharting comp.
 *
 * 0.75 = transaction-derived (eBay-sold + auction-house aggregate), but a
 * VENDOR aggregate with no sample size, no recency and no history we can audit
 * — materially better than an asking-price estimate, materially weaker than a
 * sampled comp we can show a sale count for. It is a constant, not a computed
 * score: nothing in the response varies, so anything finer would be invented
 * precision.
 */
export const PRICECHARTING_SOURCE_CONFIDENCE = 0.75;

/**
 * The game every catalog card belongs to, passed to searchPriceCharting() so a
 * top hit from another game (a Nintendo DS title, a Pokémon comic, a Yu-Gi-Oh!
 * card) is refused rather than cached. A single constant today because the
 * catalog is Pokémon-only; when cards gain a per-row game field, read it from
 * the card here instead (data-audit PR 4, 2026-10-05).
 */
const CATALOG_CARD_GAME: PriceChartingGame = "pokemon";

/**
 * The ONE finish a PriceCharting value may be written to.
 *
 * PriceCharting stores ONE ungraded price per product — it has no finish
 * concept at all. Writing that number to every active finish would duplicate a
 * single figure across Normal/Holo/Reverse Holo rows that genuinely trade
 * apart, which is the same "one number, many finish rows" mistake the PPT
 * graded refresh's primary-finish gate exists to prevent. Holo first because a
 * card that HAS a holo printing is overwhelmingly traded as the holo (and the
 * vintage chase tail this source exists for is holo by construction); Normal
 * otherwise.
 *
 * Pure + exported for Jest.
 */
export function priceChartingTargetFinish(
  card: PokemonCardCompSource,
): MarketCardType {
  // Same scope guard the other legs use: when the pricing columns were not
  // selected we must not read an absent JSON as "no finishes" — fall back to
  // the same list prepareCardSoldFinishes() would have processed.
  const activeFinishes = cardHasTcgPricingScope(card)
    ? tcgplayerActiveFinishes(card)
    : marketCompFinishesFallback();
  if (activeFinishes.includes("Holo")) return "Holo";
  if (activeFinishes.includes("Normal")) return "Normal";
  return activeFinishes[0] ?? "Normal";
}

/**
 * PriceCharting fallback (2nd in chain: observed → PriceCharting → Browse).
 * Added 2026-09-09 as the SECOND real-sold vendor — see
 * docs/decisions/PRICECHARTING_FEASIBILITY_SPIKE.md and the module docblock of
 * pokemon_price_charting.ts. Since PPT went graded-only (upstream 2026-10-14,
 * removed from the chain 2026-11-30) it is the only third-party real-sold
 * source for raw cards.
 *
 * Placed AFTER observed (our own ground truth) and BEFORE Browse (a
 * transaction-derived aggregate always beats a median of ASKING listings).
 *
 * Mapping is resolve-once: the catalog→PriceCharting-id search is rate-limited,
 * unstable to re-run and ambiguous on the promo/staff tail, so the answer —
 * INCLUDING "no match" — is cached in pokemon_card_pricecharting_id. See that
 * table's migration (20261048000000) for the three-state semantics.
 *
 * ---------------------------------------------------------------------------
 * NO WRITE GUARD — THIS IS DELIBERATE AND LOAD-BEARING. DO NOT "FIX" IT.
 * ---------------------------------------------------------------------------
 * The value is NOT run through pptSoldAcceptable() / the 4x–8x TCG-ratio band.
 * That guard is anchored on the TCGplayer price, and PriceCharting's whole
 * value is that it diverges from TCGplayer on exactly the cards this source
 * exists to serve: measured on Shining Charizard (Neo Destiny), PriceCharting
 * raw $1,368 vs our TCG price $6,166 — a 0.22x ratio the guard would refuse.
 * Applying the guard would silently reject the entire tail the integration was
 * bought for, and the refusal would look like "PriceCharting has no coverage".
 * The only value gate is the (0, MAX_PLAUSIBLE_PRICE] bound inside
 * extractLoosePriceCents() — the same posture as persistPptGradedData(), where
 * graded prices legitimately sit 10–30x the raw baseline.
 *
 * (The READ-time plausibility flag is a separate mechanism and is NOT bypassed:
 * a stored PriceCharting comp far from TCGplayer still renders dimmed as "under
 * review", which is an honest statement, and market_deal_finder's
 * sold_comp_ratio_ok gate still keeps it out of /deals. Changing that is a
 * display-trust decision for the operator, not this leg's business.)
 *
 * Returns null (fall through to Browse) when: the token is unset, this is not
 * the target finish, the card has no match, the budget is spent, or
 * PriceCharting has no ungraded value. Never returns the clean-empty
 * shape — "PriceCharting doesn't have it" is not evidence that no sales exist,
 * and claiming a verified empty would park the card dormant on that non-claim.
 */
export async function tryPriceChartingSoldFallback(
  admin: ServiceAdmin,
  card: PokemonCardCompSource,
  cardType: MarketCardType,
  sealed: boolean,
  bucket = "sweep",
): Promise<SoldCompsFetchResult | null> {
  const token = priceChartingApiKey();
  if (!token) return null;

  // One price per product → exactly one finish row. Skip every other finish
  // entirely, so we never spend a call we would refuse to write.
  if (cardType !== priceChartingTargetFinish(card)) return null;

  const name = (card.name ?? "").trim();
  if (!name) return null;

  // ---- resolve-once mapping -------------------------------------------------
  const { data: mapRow, error: mapErr } = await admin
    .from("pokemon_card_pricecharting_id")
    .select("pricecharting_id")
    .eq("pokemon_card_image_id", card.id)
    .maybeSingle();
  if (mapErr) {
    console.error("pricecharting id map read error:", mapErr.message);
    return null;
  }

  let pricechartingId: string | null;
  // Set on a first-pass search: the search response already includes loose-price,
  // so the second /api/product fetch is skipped when this is non-null.
  let searchCacheCents: number | null = null;
  if (mapRow) {
    // A row with a NULL id is the negative cache: searched, nothing matched.
    // Deleting the row is how an operator forces a re-search.
    pricechartingId = mapRow.pricecharting_id ?? null;
    if (!pricechartingId) return null;
  } else {
    // Never searched. One /api/products call, then remember the answer either
    // way so this card is never searched again.
    const { data: searchBudgetOk, error: searchBudgetErr } = await admin
      .rpc("consume_pricecharting_call", { p_bucket: bucket, p_cost: 1 });
    if (searchBudgetErr) {
      console.error("consume_pricecharting_call error:", searchBudgetErr.message);
      return null;
    }
    if (searchBudgetOk === false) return null;

    // Strip TCGplayer's "(...)"/"[...]" print-run qualifiers: PriceCharting tags
    // the same cards differently ("[Professor Program]" vs "(National
    // Championships) [Staff]"), so the qualifier text is noise in a full-text
    // query. Same helper the eBay query builder uses.
    const query = stripNameQualifiers(name);
    // The target lets the matcher pick the right PRINTING among the hits (or
    // refuse) — the query omits the number, so every printing in a set gets the
    // same response (data-audit PR 8). Sealed-ness uses the catalog
    // discriminator (blank number AND blank rarity). Since 20261116000000
    // isSealedProduct() (= !isSingleCard) also reads an unnumbered energy as
    // a single; the two differ only on code cards (not-single, but with a
    // rarity/name they are not "sealed" for PriceCharting either).
    const match = await searchPriceCharting(
      token,
      query,
      card.card_set ?? null,
      CATALOG_CARD_GAME,
      {
        cardName: name,
        cardSet: card.card_set ?? null,
        cardNumber: card.card_number ?? null,
        sealed: isSealedForPriceCharting(card.card_number, card.rarity),
      },
    );

    const consoleMismatch = !consoleNameMatchesCardSet(
      match?.consoleName ?? null,
      card.card_set ?? null,
    );
    if (consoleMismatch && match?.consoleName) {
      console.log("[pricecharting_console_name_mismatch]", JSON.stringify({
        card: card.id,
        card_set: card.card_set,
        console_name: match.consoleName,
        matched_id: match.id,
      }));
    }

    const cardNumMismatch = !cardNumberMatchesProductName(
      match?.name ?? null,
      card.card_number ?? null,
    );
    if (cardNumMismatch) {
      console.log("[pricecharting_card_number_mismatch]", JSON.stringify({
        card: card.id,
        matched_name: match?.name ?? null,
        card_number: card.card_number ?? null,
      }));
    }

    const { error: insErr } = await admin
      .from("pokemon_card_pricecharting_id")
      .upsert({
        pokemon_card_image_id: card.id,
        pricecharting_id: match?.id ?? null,
        search_query: [query, (card.card_set ?? "").trim()].filter(Boolean).join(" "),
        matched_name: match?.name ?? null,
        console_name: match?.consoleName ?? null,
        low_confidence: match?.lowConfidence ?? false,
        console_name_mismatch: consoleMismatch,
        card_number_mismatch: cardNumMismatch,
        resolved_at: new Date().toISOString(),
      }, { onConflict: "pokemon_card_image_id" });
    if (insErr) {
      // Best-effort: a cache-write failure must not fail the queue item. The
      // card is simply searched again on its next refresh.
      console.error("pricecharting id map write:", insErr.message);
    }

    pricechartingId = match?.id ?? null;
    if (!pricechartingId) return null;
    searchCacheCents = match?.loosePriceCents ?? null;
  }

  // ---- resolve the ungraded value ------------------------------------------
  // On a first-pass search the price is already in the search response — use
  // it directly and skip the second /api/product fetch. On a cached-mapping
  // pass (only a stored id, no fresh search) we still need the fetch call.
  let looseCents: number | null;
  if (searchCacheCents != null) {
    looseCents = searchCacheCents;
  } else {
    const { data: budgetOk, error: budgetErr } = await admin
      .rpc("consume_pricecharting_call", { p_bucket: bucket, p_cost: 1 });
    if (budgetErr) {
      console.error("consume_pricecharting_call error:", budgetErr.message);
      return null;
    }
    if (budgetOk === false) return null;
    looseCents = await fetchPricechartingLoosePrice(token, pricechartingId);
  }
  if (looseCents == null) return null;

  console.log("[pricecharting_sold_fallback]", JSON.stringify({
    card: card.id,
    cardType,
    pricecharting_id: pricechartingId,
    loose_cents: looseCents,
  }));

  return {
    averageCents: looseCents,
    // NOT 0 (that means "verified empty") and NOT 1 (that fabricates a sale).
    // The API returns no count at all — see market_sold_comps.sample_size.
    sampleSize: null,
    source: "pricecharting",
    minCents: null,
    maxCents: null,
    mostRecentSoldCents: null,
    // No recency either: the value is a current aggregate with no last-sold
    // date. Leaving this null keeps the "as of" surfaces honest.
    mostRecentSoldEndAt: null,
    sourceConfidence: PRICECHARTING_SOURCE_CONFIDENCE,
    raw: { source: "pricecharting", pricecharting_id: pricechartingId },
  };
}

function ebayBrowseCertId(): string | null {
  const g = globalThis as { Deno?: { env: { get: (k: string) => string | undefined } } };
  return g.Deno?.env.get("EBAY_CERT_ID")?.trim() ?? null;
}

/**
 * Browse API fallback (3rd and last in chain): active BIN listings lower quartile (P25)
 * as a sold price proxy — see browseAskingEstimateCents for why not the median.
 * Also writes those listings to market_rss_cards + market_rss_active_observations
 * so the card detail BIN section stays current without a separate crawl.
 *
 * Sealed products ARE served (2026-07-25). The old refusal reasoned that "the
 * BIN query for sealed uses a different search strategy than the Finding sold
 * query, so match quality would be poor" — but the Finding API is dead, and the
 * sealed BIN crawl has been searching eBay successfully with
 * ebaySealedSearchQuery() all along. Sealed uses that same query here, and the
 * guard judges the estimate against sealedSoldBaselineCents() (TCG price, else
 * MSRP `retail_price_cents`).
 */
export async function tryBrowseSoldFallback(
  admin: ServiceAdmin,
  appId: string,
  card: PokemonCardCompSource,
  cardType: MarketCardType,
  sealed: boolean,
): Promise<SoldCompsFetchResult | null> {
  // sealed-unit-identity G2 (plan v3): a "[Set of N]" / "[Bundle of N]"
  // product has no Browse proxy — eBay titles almost never sell exactly N of
  // the unit, so a P25 of the passing listings is not a price for the SKU. It
  // reaches here only after the observed and PriceCharting legs missed, and
  // is a VERIFIED EMPTY (no eBay call): sampleSize 0 so processSoldFinish
  // counts the empty streak and the sealed product parks dormant after 3
  // passes (invariant #5's bounding mechanism) — a skippedReason would exit
  // before the refresh-row upsert and the hourly sealed enqueuer would
  // re-enqueue every set_of_n product forever. Launch-week passes do not
  // count (soldEmptyDormancy), exactly as for any other verified empty.
  if (sealed && sealedCatalogClass(card.name, card.card_number, card.rarity) === "set_of_n") {
    return {
      averageCents: null,
      sampleSize: 0,
      source: "browse_estimate",
      raw: { reason: BROWSE_SET_OF_N_UNSERVABLE_REASON },
    };
  }

  const certId = ebayBrowseCertId();
  if (!certId) return null;

  const q = sealed ? ebaySealedSearchQuery(card) : ebayCompSearchQuery(card, cardType);
  if (!q) return null;

  let token: string;
  try {
    token = await ebayClientCredentialsToken(appId, certId);
  } catch (e) {
    console.error("[browse_sold_fallback] token error:", (e as Error).message);
    return null;
  }

  const { items, error, status } = await searchBrowseBinListings(token, q, 25);

  console.log("[browse_sold_fallback]", JSON.stringify({
    card: card.id,
    cardType,
    fetched: items.length,
    error: error?.slice(0, 80) ?? null,
    status: status ?? null,
  }));

  // Hard Browse error with no items — don't dead-letter, just return null so the
  // queue retries later (Browse 429s / transient outages should not dead-letter).
  if (error && items.length === 0) return null;

  // Write BIN data as side effect regardless of whether there are items (even a
  // confirmed empty refreshes the BIN observation, which is what keeps a listing
  // eligible as a qty-poll target — see market_observed_qty_poll_targets()).
  if (items.length > 0) {
    const binResult = await ingestBrowseListingsForFinish(
      admin,
      card,
      cardType,
      items,
      { recordActiveObservations: true },
    );
    if (binResult.errors.length > 0) {
      console.error("[browse_sold_fallback] bin write errors:", binResult.errors);
    }
  }

  // Listing identity (sold-listing-identity, plan G1): the estimate is the P25
  // of the listings whose title passes listingMismatchReason() — same inputs as
  // ingestBrowseListingsForFinish() — never of played copies, lots, fakes or the
  // wrong variant. See decideBrowseEstimate() for the outcome table.
  const tcgCents = sealed
    ? sealedSoldBaselineCents(card)
    : cardType === "Normal" || cardType === "Holo" || cardType === "Reverse Holo"
    ? primaryPriceCentsForFinish(card, cardType)
    : null;
  const decision = decideBrowseEstimate(
    items,
    {
      cardName: card.name,
      cardSet: card.card_set,
      cardNumber: card.card_number,
      rarity: card.rarity ?? null,
      isSealed: sealed,
    },
    tcgCents,
  );
  const baseline = tcgCents != null
    ? { marketCents: tcgCents, lowCents: null, highCents: null }
    : null;

  switch (decision.kind) {
    case "no_items":
      return {
        averageCents: null,
        sampleSize: 0,
        source: "browse_estimate",
        raw: { reason: "browse_no_items" },
      };
    case "sample_too_small":
      // Fewer than 5 listings at all: refused on sample size whatever their
      // titles say — today's verified clean empty (expected churn, not logged).
      return {
        averageCents: null,
        sampleSize: 0,
        source: "browse_estimate",
        raw: {
          reason: "browse_estimate_rejected",
          p25_cents: decision.estimateAllCents,
          sample: decision.nAll,
          tcg_cents: tcgCents,
        },
      };
    case "identity_insufficient": {
      // eBay HAS listings; too few of them are this card in a usable condition.
      // Not a verified empty — processSoldFinish bumps last_checked_at only and
      // keeps the last-known-good value, streak and tier. Logged (n_all >= 5 by
      // construction) with its own reason so identity refusals are countable
      // apart from ratio-band refusals.
      const j = decision.judgement;
      await logGuardRejection(admin, {
        cardId: card.id,
        cardType,
        source: "browse_estimate",
        rejectedAverageCents: browseAskingEstimateCents(j.passingPricesSorted),
        sampleSize: j.nPass,
        baseline,
        reason: BROWSE_IDENTITY_INSUFFICIENT_REASON,
        reasonCounts: { ...j.reasonCounts, n_all: j.nAll, n_pass: j.nPass },
      });
      return {
        averageCents: null,
        sampleSize: 0,
        source: "browse_estimate",
        raw: {
          reason: BROWSE_IDENTITY_INSUFFICIENT_REASON,
          n_all: j.nAll,
          n_pass: j.nPass,
          reason_counts: j.reasonCounts,
          tcg_cents: tcgCents,
        },
      };
    }
    case "ratio_rejected": {
      // Plausibility-band refusal of the passing-only P25: verified clean empty
      // (last-known-good values stay, last_checked_at bumps), logged for review.
      const j = decision.judgement;
      await logGuardRejection(admin, {
        cardId: card.id,
        cardType,
        source: "browse_estimate",
        rejectedAverageCents: decision.estimateCents,
        sampleSize: j.nPass,
        baseline,
      });
      return {
        averageCents: null,
        sampleSize: 0,
        source: "browse_estimate",
        raw: {
          reason: "browse_estimate_rejected",
          p25_cents: decision.estimateCents,
          sample: j.nPass,
          n_all: j.nAll,
          tcg_cents: tcgCents,
        },
      };
    }
    case "accepted":
      return {
        averageCents: decision.estimateCents,
        sampleSize: decision.judgement.nPass,
        source: "browse_estimate",
        minCents: decision.minCents,
        maxCents: decision.maxCents,
        raw: {
          source: "browse_active_listings",
          n_all: decision.judgement.nAll,
          n_pass: decision.judgement.nPass,
        },
      };
  }
}

/**
 * Derive active finishes for a card and delete any market_sold_comps rows for
 * finishes that TCGPlayer no longer recognises.
 *
 * This is the "prepare" half of Phase 2 per-finish processing. It runs once
 * per card (not per finish) and cleans up stale rows before the worker starts
 * its Finding calls.
 */
export async function prepareCardSoldFinishes(
  admin: ServiceAdmin,
  card: PokemonCardCompSource,
): Promise<PrepareCardSoldFinishesResult> {
  const errors: string[] = [];

  const activeFinishes = isSealedProduct(card)
    ? (["Normal"] as MarketCardType[])
    : cardHasTcgPricingScope(card)
    ? tcgplayerActiveFinishes(card)
    : marketCompFinishesFallback();

  const excludedSold = cardHasTcgPricingScope(card)
    ? marketCompFinishesExcludedByTcg(activeFinishes)
    : [];

  if (excludedSold.length > 0) {
    const { error: delS } = await admin
      .from("market_sold_comps")
      .delete()
      .eq("pokemon_card_image_id", card.id)
      .in("card_type", excludedSold);
    if (delS) errors.push(`cleanup market_sold_comps: ${delS.message}`);
  }

  return { activeFinishes, errors };
}

/**
 * Execute a single Finding API call for one (card, finish) pair and upsert the
 * result into market_sold_comps. Also updates the per-card refresh row.
 *
 * This is the "process" half of Phase 2 per-finish processing. Called by the
 * queue worker inside its per-item loop.
 *
 * Phase 5 snapshot semantics: when recordSnapshots=true, only inserts a
 * snapshot when (average_price_cents, sample_size) has changed from the
 * current DB value. market_sold_comps.updated_at is always bumped regardless
 * so "Sold as of Xm ago" stays accurate.
 */
export async function processSoldFinish(
  admin: ServiceAdmin,
  appId: string,
  card: PokemonCardCompSource,
  cardType: MarketCardType,
  options: ProcessSoldFinishOptions,
): Promise<ProcessSoldFinishResult> {
  const { recordSnapshots, refreshTier, pptBucket = "sweep" } = options;
  const errors: string[] = [];

  const sealed = isSealedProduct(card);

  // Sealed products have no finish variants — only a single "Normal" comp row.
  if (sealed && cardType !== "Normal") {
    return { upserted: false, errors };
  }

  // No source can serve this card, so there is nothing to fetch. Return without
  // an error so the worker's success branch deletes the queue row instead of
  // pushing no_sold_data_source_available and retrying forever — the 53-row
  // 2026-07-17 stall (see sold_source_coverage.ts).
  //
  // Deliberately NOT synthesised as a verified-empty: sampleSize 0 is a
  // load-bearing claim read by admin_sold_source_summary.empty_placeholders
  // (20260914000000) and the digest's empty_placeholder_count (20260915000000)
  // as "we looked and there were no sales". "No source exists that can look"
  // is a different claim. (Sealed no longer lands here as of 2026-07-25 — it
  // is servable; only a nameless row is refused.)
  const unavailable = soldSourceUnavailableReason(card);
  if (unavailable) {
    return { upserted: false, skippedReason: unavailable, errors };
  }

  const q = sealed
    ? ebaySealedSearchQuery(card)
    : ebayFindingSearchQuery(card, cardType);
  if (!q) {
    return { upserted: false, errors };
  }

  const title = sealed
    ? canonicalSealedRssTitle(card)
    : canonicalMarketRssTitle(card, cardType);
  if (!title) {
    return { upserted: false, errors };
  }

  const cardName = (card.name ?? "").trim();
  const cardNumber = (card.card_number ?? "").trim();
  const cardSet = (card.card_set ?? "").trim();

  // eBay Finding API was decommissioned 2025-02-05 — skip it entirely and go
  // straight to the fallback chain: observed sales → PriceCharting → Browse
  // BIN estimate. PriceCharting sits before Browse because a
  // transaction-derived aggregate always beats a median of ASKING listings.
  const observed = await tryObservedSoldFallback(admin, card, cardType, sealed);

  // PokemonPriceTracker GRADED refresh — a side step, never a sold comp (PPT
  // serves graded sales only since 2026-10-14). It runs exactly where the old
  // PPT leg did — only when the observed leg came back empty — so the
  // (card, finish, bucket) population that spends PPT credits is unchanged.
  // Isolated: graded data is supplemental, so a PPT/DB/parse failure here is
  // logged and the item carries on to PriceCharting/Browse — it must never
  // fail or dead-letter the sold-comp item.
  if (!observed) {
    try {
      await refreshPptGradedData(admin, card, cardType, sealed, pptBucket);
    } catch (e) {
      console.error("[ppt_graded_refresh_error]", JSON.stringify({
        card: card.id,
        cardType,
        message: String((e as Error | null)?.message ?? e).slice(0, 200),
      }));
    }
  }

  const fallback =
    observed ??
    (await tryPriceChartingSoldFallback(admin, card, cardType, sealed, pptBucket)) ??
    (await tryBrowseSoldFallback(admin, appId, card, cardType, sealed));
  if (!fallback) {
    errors.push(`${card.id} ${cardType}: no_sold_data_source_available`);
    return { upserted: false, errors };
  }
  const sold: SoldCompsFetchResult = fallback;

  const nowIso = new Date().toISOString();

  // Read current values: needed for snapshot-on-change and to guard against
  // overwriting good data with an empty result.
  const { data: existing } = await admin
    .from("market_sold_comps")
    .select("id, average_price_cents, sample_size")
    .eq("pokemon_card_image_id", card.id)
    .eq("card_type", cardType)
    .maybeSingle();
  const prevAverageCents = existing?.average_price_cents ?? null;
  const prevSampleSize = existing?.sample_size;
  const prevCompId = existing?.id ?? null;

  // A 0-sample result is a verified clean empty — the fallbacks return sampleSize=0
  // for confirmed no-data (Browse no items, or a guard-rejected Browse estimate).
  //
  // sampleSize NULL is NOT an empty result: it means the source that produced
  // the value provides no count (PriceCharting returns a bare current
  // aggregate). Every branch below therefore keys on isEmptyResult rather than
  // on `sampleSize > 0`, which would read NULL as false and both drop the
  // source label and skip the snapshot for a perfectly good price.
  const isEmptyResult = sold.sampleSize === 0;
  // Not a verified empty (plan G1) — see isIdentityInsufficientResult().
  const identityInsufficient = isIdentityInsufficientResult(sold);

  if (identityInsufficient) {
    // Bump last_checked_at only, and only on an existing row: last-known-good
    // value, source_confidence and last_verified_empty_at all stay. No row →
    // write nothing (a sample_size=0 placeholder would claim a verified empty).
    if (existing) {
      const { error: checkErr } = await admin
        .from("market_sold_comps")
        .update({ last_checked_at: nowIso })
        .eq("id", existing.id);
      if (checkErr) {
        errors.push(`${card.id} ${cardType} last_checked: ${checkErr.message}`);
      }
    }
  } else if (isEmptyResult && existing) {
    // Keep the last-known-good values; record that we checked and confirmed empty.
    // Clear source_confidence so stale confidence from a previous observed result
    // doesn't mislead when the source later changes.
    const { error: checkErr } = await admin
      .from("market_sold_comps")
      .update({ last_checked_at: nowIso, last_verified_empty_at: nowIso, source_confidence: null })
      .eq("id", existing.id);
    if (checkErr) {
      errors.push(`${card.id} ${cardType} last_checked: ${checkErr.message}`);
    }
  } else {
    const { data: soldRow, error: upErr } = await admin
      .from("market_sold_comps")
      .upsert(
        {
          rss_title: title,
          card_name: cardName || null,
          card_number: cardNumber || null,
          card_set: cardSet || null,
          pokemon_card_image_id: card.id,
          card_type: cardType,
          average_price_cents: sold.averageCents,
          sample_size: sold.sampleSize,
          min_price_cents: sold.minCents ?? null,
          max_price_cents: sold.maxCents ?? null,
          most_recent_sold_price_cents: sold.mostRecentSoldCents ?? null,
          most_recent_sold_end_at: sold.mostRecentSoldEndAt ?? null,
          source: isEmptyResult ? null : sold.source,
          source_confidence: isEmptyResult ? null : (sold.sourceConfidence ?? null),
          // Price-discovery PR 6 (20261104000000 — that migration must be
          // applied BEFORE this deploys: an upsert naming an unknown column
          // fails). Always a boolean, never omitted, so a later write that is
          // not the observed leg's launch-week fallback overwrites a stale
          // `true` with `false`. NULL is left only on rows not rewritten since
          // the column was added. The verified-empty branch above keeps the
          // last-known-good value and, with it, that value's flag.
          launch_week_included: sold.raw?.launch_week_included === true,
          updated_at: nowIso,
          last_checked_at: nowIso,
          last_verified_empty_at: null,
        },
        { onConflict: "pokemon_card_image_id,card_type" },
      )
      .select("id")
      .single();

    if (upErr) {
      errors.push(`${card.id} ${cardType} upsert: ${upErr.message}`);
      return { upserted: false, errors };
    }

    // Insert snapshot only for real data whose values changed.
    if (
      recordSnapshots &&
      !isEmptyResult &&
      (sold.averageCents !== prevAverageCents || sold.sampleSize !== prevSampleSize)
    ) {
      const { error: snapErr } = await admin
        .from("market_sold_comp_snapshots")
        .insert({
          pokemon_card_image_id: card.id,
          card_type: String(cardType),
          market_sold_comp_id: soldRow?.id ?? prevCompId ?? null,
          search_query: q,
          average_price_cents: sold.averageCents,
          sample_size: sold.sampleSize,
          min_price_cents: sold.minCents ?? null,
          max_price_cents: sold.maxCents ?? null,
          most_recent_sold_price_cents: sold.mostRecentSoldCents ?? null,
          most_recent_sold_end_at: sold.mostRecentSoldEndAt ?? null,
          source: sold.source,
          source_confidence: sold.sourceConfidence ?? null,
          ingested_at: nowIso,
        });
      if (snapErr) {
        errors.push(`market_sold_comp_snapshots: ${snapErr.message}`);
      }
    }
  }

  // Track consecutive verified-clean empties per card. Cards only park in the
  // 1-year dormant tier after DORMANT_EMPTY_STREAK clean empties in a row — a
  // single empty is too weak a signal (query mismatch, sparse listing windows).
  // Any finish returning data resets the card's streak.
  //
  // Launch-week empties (presale or day 0-7) do not count — see
  // soldEmptyDormancy() (price-discovery PR 5).
  //
  // Exception: high-value cards (TCGPlayer market >= $50) never go dormant —
  // a zero return is more likely a search query mismatch than a genuine
  // non-listing for expensive cards.
  //
  // Sealed is deliberately NOT covered by that exception (2026-07-25, when
  // sealed became sold-queueable). Most sealed product is over $50, so
  // exempting it would mean a sealed product with no eBay presence re-verifies
  // empty forever — the same unbounded churn the 20260919000000 trigger was
  // written to stop, just relocated. Sealed empties are also more trustworthy
  // than singles empties: the sealed query is a plain product-name search, so
  // a zero return is much likelier to be a genuine absence than a query
  // mismatch. A sealed product that starts selling gets picked up again when
  // its dormant window expires or an operator force-enqueues it.
  const isHighValue = !sealed && (card.tcgplayer_price_cents ?? 0) >= 5000;
  let emptyStreak = 0;
  let parkDormant = false;
  if (isEmptyResult) {
    const { data: refreshRow } = await admin
      .from("pokemon_card_market_refresh")
      .select("consecutive_empty_sold_count")
      .eq("pokemon_card_image_id", card.id)
      .maybeSingle();
    const launchWeek = inLaunchWeek(priceDiscoveryPhase(card.set_release_date, sealed));
    ({ streak: emptyStreak, dormant: parkDormant } = soldEmptyDormancy(
      refreshRow?.consecutive_empty_sold_count,
      { launchWeek, isHighValue, identityInsufficient },
    ));
  }
  const effectiveTier = parkDormant ? "dormant" : refreshTier;

  // Cold-tier cards with a PRICED comp refresh every 21 d instead of 30 d so
  // they come due before the 21-day staleness threshold (data-audit PR 6; see
  // PRICED_COLD_SOLD_REFRESH_DAYS). next_sold_refresh_at is CARD-level, so
  // "priced" is card-level too: this finish carries a price after this pass
  // (a verified-empty recheck keeps last-known-good, so the previous value
  // counts), else any other finish of the card does. The fallback read only
  // runs for a cold pass that left this finish unpriced.
  let cardPriced = isEmptyResult ? prevAverageCents != null : sold.averageCents != null;
  if (!cardPriced && effectiveTier === "cold") {
    const { data: pricedRow } = await admin
      .from("market_sold_comps")
      .select("id")
      .eq("pokemon_card_image_id", card.id)
      .not("average_price_cents", "is", null)
      .limit(1)
      .maybeSingle();
    cardPriced = pricedRow != null;
  }

  // Update refresh row (last_sold_ingest_at, next_sold_refresh_at).
  const { error: refErr } = await admin
    .from("pokemon_card_market_refresh")
    .upsert(
      {
        pokemon_card_image_id: card.id,
        last_sold_ingest_at: nowIso,
        next_sold_refresh_at: nextSoldRefreshAtIso(effectiveTier, { priced: cardPriced }),
        consecutive_empty_sold_count: emptyStreak,
        updated_at: nowIso,
        ...lowValueExclusionFields(card.tcgplayer_price_cents ?? null),
      },
      { onConflict: "pokemon_card_image_id" },
    );
  if (refErr) {
    errors.push(`pokemon_card_market_refresh (sold): ${refErr.message}`);
  }

  return {
    upserted: true,
    emptyResult: isEmptyResult && !identityInsufficient,
    identityInsufficient,
    errors,
  };
}

/**
 * Run Finding sold-comps ingest for a single catalog card (all finishes with
 * valid queries). Always upserts the per-card refresh row so future queue
 * passes know we just touched this card.
 *
 * Used by the queue worker for single-card full processing and retained for
 * compatibility with any direct callers. New code should prefer the
 * prepareCardSoldFinishes + processSoldFinish pair for per-finish granularity.
 */
export async function ingestOneCardSoldComps(
  admin: ServiceAdmin,
  appId: string,
  card: PokemonCardCompSource,
  options: IngestOneCardSoldOptions,
): Promise<IngestOneCardSoldResult> {
  const { delayMs, recordSnapshots, refreshTier } = options;

  let searches = 0;
  let rowsUpserted = 0;
  const errors: string[] = [];

  const { activeFinishes, errors: prepErrors } = await prepareCardSoldFinishes(
    admin,
    card,
  );
  errors.push(...prepErrors);

  let cardSearchCount = 0;
  for (const cardType of activeFinishes) {
    const q = ebayFindingSearchQuery(card, cardType as MarketCardType);
    if (q) cardSearchCount++;
  }

  if (cardSearchCount === 0) {
    const nowIso = new Date().toISOString();
    const { error: refErr } = await admin
      .from("pokemon_card_market_refresh")
      .upsert(
        {
          pokemon_card_image_id: card.id,
          last_sold_ingest_at: nowIso,
          next_sold_refresh_at: nextSoldRefreshAtIso(refreshTier),
          updated_at: nowIso,
          ...lowValueExclusionFields(card.tcgplayer_price_cents ?? null),
        },
        { onConflict: "pokemon_card_image_id" },
      );
    if (refErr) {
      errors.push(`pokemon_card_market_refresh (sold): ${refErr.message}`);
    }
    return { searches, rowsUpserted, errors };
  }

  for (const cardType of activeFinishes) {
    if (delayMs > 0 && searches > 0) await sleep(delayMs);

    const result = await processSoldFinish(
      admin,
      appId,
      card,
      cardType as MarketCardType,
      { recordSnapshots, refreshTier },
    );

    if (result.upserted) {
      searches++;
      rowsUpserted++;
    } else if (ebayFindingSearchQuery(card, cardType as MarketCardType)) {
      searches++;
    }

    errors.push(...result.errors);
  }

  return { searches, rowsUpserted, errors };
}
