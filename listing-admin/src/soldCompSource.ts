/**
 * Sold-comp source metadata + staleness tiers for the UI trust signals
 * (SOLD_COMPS_RELIABILITY_PLAN.md Phase 5).
 *
 * `market_sold_comps.source` values are written by the queue worker — see
 * supabase/functions/_shared/listing/. Rows from before 2026-06-10 have a
 * null source (no badge).
 */

import { inLaunchWeek, priceDiscoveryPhase } from "./priceDiscovery";
import { fmtCents } from "./priceFormat";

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
 *
 * Condition gap (20261109000000, review R1-3): `opts` lets the public page
 * carry the same caveat its on-page panel shows. `anyCondition`
 * (`soldCompAnyCondition`) adds "(any raw condition)" to a PriceCharting
 * sentence; `belowNearMint` (`soldCompConditionGapHeadlinesTcg`, the case
 * where the panel shows TCGplayer first) says the value sits below the
 * near-mint TCGplayer price. Both are ignored for every other source, and
 * omitting `opts` keeps the old wording.
 */
export function soldMetaDescriptionPhrase(
  source: string | null | undefined,
  averagePriceCents: number | null | undefined,
  sampleSize: number | null | undefined,
  fmtCents: (cents: number) => string,
  opts: { anyCondition?: boolean; belowNearMint?: boolean } = {},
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
      if (opts.belowNearMint) {
        return `Ungraded sold average ${price} via PriceCharting (any raw condition, below the near-mint TCGplayer price).`;
      }
      if (opts.anyCondition) {
        return `Ungraded sold average ${price} via PriceCharting (any raw condition).`;
      }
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
  /**
   * The "Disagrees with TCGplayer market" line when the comp is uncorroborated
   * and not already flagged (null otherwise), so the click receipt can show it —
   * the tooltip alone never reaches touch users.
   */
  disagreement?: string | null;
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
 * plausibility-flagged value is ALWAYS low — flagged can never look confident;
 * and an `uncorroborated` comp (disagrees with its own finish's TCGplayer
 * market, `soldCompCorroboration`) is low too — EXCEPT an `observed` comp
 * (`uncorroboratedDemotes`), which keeps its tier and only gains the reason
 * line. Corroborated / near / can't-tell leave the tier unchanged.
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
    /**
     * TCG corroboration class (`soldCompCorroboration`). Only
     * `uncorroborated` changes anything: a reason line, plus tier Low unless
     * the source is exempt (`uncorroboratedDemotes`: observed is). The other
     * classes leave the tier as is — corroboration never RAISES a tier.
     */
    corroboration?: SoldCompCorroboration | null;
    /** The TCG market the corroboration judged against, for the reason line. */
    corroborationMarketCents?: number | null;
  },
  now: number = Date.now(),
): SoldTrustAssessment {
  const base = soldTrustBase(input.source);
  let tier = base.tier;
  const reasons = [base.reason];
  let disagreement: string | null = null;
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
  if (input.corroboration === "uncorroborated") {
    if (uncorroboratedDemotes(input.source)) tier = "low";
    // A flagged comp already says it disagrees with TCGplayer; one line is enough.
    if (!input.flagged) {
      disagreement = uncorroboratedReason(input.corroborationMarketCents);
      reasons.push(disagreement);
    }
  }
  return { tier, label: TIER_LABEL[tier], reasons, flagged: input.flagged, disagreement };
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
  /**
   * `pokemon_card_images.set_release_date` — only the corroboration class reads
   * it (`soldCompCorroboration`: cant_tell in presale / launch week). Absent or
   * null = no phase, so the class is the pure band math (price-discovery PR 6).
   */
  set_release_date?: string | null;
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

// ---------------------------------------------------------------------------
// TCG corroboration (sold-source-corroboration Part 1, 2026-12-01). TCGplayer's
// market price is derived from completed TCGplayer sales, so it is an
// independent sales-based second opinion on a sold comp. This answers "does
// the comp AGREE with it", in four classes. Bands were prod-measured by the
// workstream lead (rule "REC"); the low side widens with price because
// PriceCharting "loose" is any raw condition while TCGplayer is near-mint, so
// the known high-end condition gap must not read as a wrong match.
//
// SYNC CONTRACT — the SQL copy is public.sold_comp_corroboration() /
// sold_comp_corroboration_class() (20261086000000), wrapped by the
// launch-week-aware sold_comp_corroboration_dated() (20261104000000), which
// gates due_sold_threshold_alerts and feeds admin_sold_comp_outliers.corroboration.
// Both are pinned to the same case table,
// __tests__/fixtures/soldCompCorroborationCases.json, by
// __tests__/listingPipeline/soldCompCorroboration.test.ts (this copy) and
// __tests__/integration/soldCompCorroboration.integration.test.ts (SQL).
// There is deliberately NO Edge copy: the portfolio blend does not use it.
// ---------------------------------------------------------------------------

export type SoldCompCorroboration = "corroborated" | "near" | "uncorroborated" | "cant_tell";

/**
 * Below this TCG market price the comparison is not judged. Same value as SQL
 * `low_value_price_threshold_cents()` (20260930000000) and the Edge
 * `LOW_VALUE_PRICE_THRESHOLD_CENTS` in _shared/listing/low_value_guard.ts.
 */
export const CORROBORATION_MIN_MARKET_CENTS = 99;

/** The comp's OWN-finish TCG detail figures the rule judges against. */
export type CorroborationBaseline = {
  /** `market_cents` of the comp's finish detail; null when absent. */
  marketCents: number | null;
  /** `high_cents` of the same detail; null when absent. */
  highCents: number | null;
};

function jsonCents(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? Math.round(v) : null;
}

/**
 * The comp's own finish detail from `tcgplayer_prices_by_finish`: the FIRST
 * alias key (same aliasing and the same "has a price detail" test — any of
 * market/low/high/direct present — as SQL `tcgplayer_primary_price_cents`)
 * whose value is an object with a price. NO fallback to another finish or to
 * the card-level scalar: a finish TCGplayer does not price has no baseline.
 */
export function corroborationBaseline(
  cardType: string | null | undefined,
  card: SoldCompBaselineCard | null | undefined,
): CorroborationBaseline {
  const none = { marketCents: null, highCents: null };
  const raw =
    card?.tcgplayer_prices_by_finish &&
      typeof card.tcgplayer_prices_by_finish === "object" &&
      !Array.isArray(card.tcgplayer_prices_by_finish)
      ? (card.tcgplayer_prices_by_finish as Record<string, unknown>)
      : null;
  if (!raw) return none;
  for (const key of FINISH_JSON_KEYS[cardType ?? ""] ?? []) {
    const detail = raw[key];
    if (!detail || typeof detail !== "object" || Array.isArray(detail)) continue;
    const d = detail as Record<string, unknown>;
    const present = (k: string) => d[k] !== undefined && d[k] !== null;
    if (present("market_cents") || present("low_cents") || present("high_cents") || present("direct_cents")) {
      return { marketCents: jsonCents(d["market_cents"]), highCents: jsonCents(d["high_cents"]) };
    }
  }
  return none;
}

/**
 * The rule, on resolved figures. `cant_tell` (neutral, never a disagreement)
 * when there is no comp, no market price > 0, the market sits above TCGplayer's
 * own high (a self-inconsistent detail), or the market is under
 * CORROBORATION_MIN_MARKET_CENTS. A market BELOW low_cents IS judged (unlike
 * `tcgBaselineSelfConsistent`) — measured, that detail shape is still a usable
 * market. Otherwise r = comp / market, with bands keyed on the market:
 *
 *   market        corroborated            uncorroborated
 *   < $5          0.67 <= r <= 1.75       r < 0.5  or r > 2.5
 *   $5 - $20      0.67 <= r <= 1.5        r < 0.5  or r > 2
 *   $20 - $100    0.6  <= r <= 1.5        r < 0.4  or r > 2
 *   $100 - $500   0.5  <= r <= 1.5        r < 0.33 or r > 2
 *   $500+         0.4  <= r <= 1.5        r < 0.25 or r > 2
 *
 * and `near` in between. Band edges are strict on the market (< 500, < 2000,
 * < 10000, < 50000 cents). Divided rather than multiplied: an integer cents
 * ratio sitting exactly on a decimal edge divides to that edge's double (IEEE
 * division is correctly rounded), the same answer the SQL copy's exact numeric
 * gives; `0.67 * market` would not be (0.67 * 300 > 201 in binary floating point).
 */
export function soldCompCorroborationFromCents(
  compCents: number | null | undefined,
  marketCents: number | null | undefined,
  highCents: number | null | undefined,
): SoldCompCorroboration {
  if (compCents == null || !Number.isFinite(compCents) || compCents <= 0) return "cant_tell";
  if (marketCents == null || !Number.isFinite(marketCents) || marketCents <= 0) return "cant_tell";
  if (highCents != null && highCents > 0 && marketCents > highCents) return "cant_tell";
  if (marketCents < CORROBORATION_MIN_MARKET_CENTS) return "cant_tell";
  const r = compCents / marketCents;
  const lowCorr =
    marketCents < 2000 ? 0.67 : marketCents < 10000 ? 0.6 : marketCents < 50000 ? 0.5 : 0.4;
  const lowUnc =
    marketCents < 2000 ? 0.5 : marketCents < 10000 ? 0.4 : marketCents < 50000 ? 0.33 : 0.25;
  const highCorr = marketCents < 500 ? 1.75 : 1.5;
  const highUnc = marketCents < 500 ? 2.5 : 2;
  if (r >= lowCorr && r <= highCorr) return "corroborated";
  if (r < lowUnc || r > highUnc) return "uncorroborated";
  return "near";
}

/**
 * The rule for a sold comp against its own finish's TCGplayer detail.
 *
 * Launch week (price-discovery PR 6, operator decision 6.1): while the card is
 * in presale or launch week (release day 0-7, `card.set_release_date`) the
 * class is `cant_tell` — week-1 disagreement runs ~38% vs 1-8% later, so it is
 * not wrong-match evidence. Day 8+ is unchanged. `cant_tell` is neutral, so
 * this only ever removes a consequence (corroboration never raises a tier).
 * The sealed flag is irrelevant: launch week is type-independent. Mirrors SQL
 * sold_comp_corroboration_dated() (20261104000000); `now` plays its p_as_of.
 * `soldCompCorroborationFromCents` stays the pure band math.
 */
export function soldCompCorroboration(
  compCents: number | null | undefined,
  cardType: string | null | undefined,
  card: SoldCompBaselineCard | null | undefined,
  now: number = Date.now(),
): SoldCompCorroboration {
  if (inLaunchWeek(priceDiscoveryPhase(card?.set_release_date, false, now))) return "cant_tell";
  const b = corroborationBaseline(cardType, card);
  return soldCompCorroborationFromCents(compCents, b.marketCents, b.highCents);
}

/**
 * Whether an `uncorroborated` class carries consequences for this comp's
 * source: trust tier Low and exclusion from sold-threshold alerts. Operator
 * decision (2026-12-01, PR #120): `observed` comps — our own qty_delta sales,
 * a watched quantity decrease on a known listing — are EXEMPT. They keep the
 * "Disagrees" reason line (and the outlier view still shows the class) but
 * keep their tier and still alert; when our own sale disagrees with TCGplayer
 * that is evidence about the market, not a wrong match. MUST stay in sync with
 * the `msc.source = 'observed'` exemption in due_sold_threshold_alerts()
 * (20261086000000).
 */
export function uncorroboratedDemotes(source: string | null | undefined): boolean {
  return source !== "observed";
}

/** Trust-meter reason line for an uncorroborated comp. */
export function uncorroboratedReason(marketCents: number | null | undefined): string {
  return marketCents != null && marketCents > 0
    ? `Disagrees with TCGplayer market (${fmtCents(marketCents)}) — possible wrong match`
    : "Disagrees with TCGplayer market — possible wrong match";
}

// ---------------------------------------------------------------------------
// Condition gap (outlier-condition-gap, operator decision 2026-12-05, option
// c). PriceCharting's ungraded ("loose") price is over sales in ANY raw
// condition; TCGplayer's market price is near-mint. For older cards most raw
// sales are played, so a correct PriceCharting match can sit well under the
// TCG market. Display-only: neither helper changes a trust tier, an alert or
// the portfolio blend, so there is no SQL / Edge copy to keep in sync. The
// operator-side twin is SQL sold_comp_likely_condition_gap() (20261109000000,
// admin_sold_comp_outliers.likely_cause), which can also read the mapping;
// these helpers deliberately key only on what the client sees.
// ---------------------------------------------------------------------------

/** Sets released in this year or earlier get the "any condition" note (rule F's vintage cut). */
export const ANY_CONDITION_MAX_RELEASE_YEAR = 2013;

/** Tooltip / receipt copy for the "any condition" note. */
export const ANY_CONDITION_TITLE =
  "PriceCharting's ungraded price covers sales in any raw condition, and most raw sales of older cards are played. TCGplayer's market price is for near-mint copies, so the two can differ a lot for the same card.";

function releaseYear(release: string | null | undefined): number | null {
  const y = release ? Number(String(release).slice(0, 4)) : NaN;
  return Number.isFinite(y) ? y : null;
}

/**
 * (a) True when a sold value should carry the "any condition" note: it comes
 * from PriceCharting and the card's set released in
 * ANY_CONDITION_MAX_RELEASE_YEAR or earlier. Undated cards get no note (the
 * silence-on-unknown convention).
 */
export function soldCompAnyCondition(
  source: string | null | undefined,
  card: Pick<SoldCompBaselineCard, "set_release_date"> | null | undefined,
): boolean {
  if (source !== "pricecharting") return false;
  const y = releaseYear(card?.set_release_date);
  return y != null && y <= ANY_CONDITION_MAX_RELEASE_YEAR;
}

/**
 * (b) True when the card-detail price row should HEADLINE TCGplayer and show
 * the PriceCharting sold value second: the "any condition" note applies AND
 * the comp sits BELOW its own finish's TCG market by the corroboration rule's
 * low-side `near` or `uncorroborated` class.
 *
 * Why those two classes: low-side `near` is already a 33-75% discount to the
 * near-mint market (band-dependent, see soldCompCorroborationFromCents) and
 * `uncorroborated` more — headlining that number misprices a near-mint copy,
 * whether the cause is condition or a wrong match (the client cannot tell
 * the two apart and does not need to: TCG first is right for both).
 * `corroborated` stays as is (the comp agrees within the band) and
 * `cant_tell` stays as is (no own-finish market, a self-inconsistent detail,
 * a sub-$0.99 market, or launch week — nothing trustworthy to promote; this
 * also covers vintage "Unlimited"/"1st Edition" finish keys the rule does not
 * read). High-side disagreement is not a condition gap and is untouched.
 */
export function soldCompConditionGapHeadlinesTcg(
  compCents: number | null | undefined,
  source: string | null | undefined,
  cardType: string | null | undefined,
  card: SoldCompBaselineCard | null | undefined,
  now: number = Date.now(),
): boolean {
  if (!soldCompAnyCondition(source, card)) return false;
  if (compCents == null || !Number.isFinite(compCents)) return false;
  const { marketCents } = corroborationBaseline(cardType, card);
  if (marketCents == null || compCents >= marketCents) return false;
  const c = soldCompCorroboration(compCents, cardType, card, now);
  return c === "near" || c === "uncorroborated";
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
 * True when a portfolio blend must cap this comp at the TCG price rather than
 * let it exceed it: an ASKING comp (`isAskingSource`). ONE definition shared by
 * `blendUnitValueCents`, `soldCompDrivesValue` (collectionMetrics.ts) and
 * `rawValueCents` (gradingRoi.ts), so they cannot disagree about which comps
 * are capped. Mirrored by `soldCompCappedAtTcg` in
 * supabase/functions/_shared/listing/sold_comp_cap.ts (portfolio-snapshot);
 * parity: __tests__/listingPipeline/soldCompCapParity.test.ts.
 *
 * The value arguments are unused since the cheap-inflated PPT rule was retired
 * (sold-source-corroboration, 2026-12-01 — PPT is graded-only and no PPT raw
 * comp exists). They stay so the callers keep one seam for a value-dependent
 * cap; the TCG-corroboration rule deliberately does NOT cap (operator decision:
 * the portfolio blend is unchanged).
 */
export function soldCompCappedAtTcg(
  source: string | null | undefined,
  _soldCents?: number | null,
  _tcgCents?: number | null,
): boolean {
  return isAskingSource(source);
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

/**
 * The display flag, against an already-resolved baseline: null when the comp
 * reads normally, else the trust-meter reason it is "under review". Shared by
 * `soldCompFlaggedForFinish` and `soldTrustFor` so the tile and the meter agree.
 *
 * The well-sampled carve-out (`soldCompRealSoldTrusted`) is a display-level
 * divergence from the pure `soldCompFlagged()` / SQL `sold_comp_ratio_ok()`.
 */
export function soldCompFlagReason(
  avgCents: number | null | undefined,
  baselineCents: number | null | undefined,
  trust?: { source: string | null | undefined; sampleSize: number | null | undefined },
): string | null {
  if (avgCents == null) return null;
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
  /**
   * The value is a PriceCharting any-condition price on a pre-2014 card
   * (`soldCompAnyCondition`) — the receipt explains the near-mint gap.
   * Optional so hand-built receipts (legend, tests) need not set it.
   */
  anyCondition?: boolean;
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
  now: number = Date.now(),
): { assessment: SoldTrustAssessment; receipt: SoldTrustReceipt } {
  const baselineCents = soldCompFinishBaselineCents(cardType, card);
  // Same rule as soldCompFlaggedForFinish (the ratio band minus the
  // well-sampled carve-out), so the meter and the tile agree.
  const flagReason = soldCompFlagReason(row.average_price_cents, baselineCents, {
    source: row.source,
    sampleSize: row.sample_size,
  });
  const corr = corroborationBaseline(cardType, card);
  const assessment = soldTrustAssessment({
    source: row.source,
    confidence: row.source_confidence,
    sampleSize: row.sample_size,
    updatedAt: row.updated_at,
    flagged: flagReason != null,
    flagReason: flagReason ?? undefined,
    // Launch-week aware (PR 6): no "Disagrees with TCGplayer market" line on
    // a day-3 card. Pass `card` with set_release_date.
    corroboration: soldCompCorroboration(row.average_price_cents, cardType, card, now),
    corroborationMarketCents: corr.marketCents,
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
      anyCondition: soldCompAnyCondition(row.source, card),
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
