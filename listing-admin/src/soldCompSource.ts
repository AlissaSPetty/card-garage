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
  variant: "sold" | "observed" | "tracker" | "estimate";
};

const SOLD_SOURCE_META: Record<string, SoldSourceMeta> = {
  finding_api: {
    label: "eBay sold",
    title: "Average of real eBay sold listings (Finding API)",
    variant: "sold",
  },
  observed_confirmed: {
    label: "Observed",
    title: "Sales confirmed via eBay quantity deltas",
    variant: "observed",
  },
  observed_inferred: {
    label: "Observed (est)",
    title: "Sales inferred from listing disappearances — probabilistic, not confirmed",
    variant: "estimate",
  },
  pokemonpricetracker: {
    label: "Tracker",
    title: "Ungraded eBay sold average via PokemonPriceTracker",
    variant: "tracker",
  },
  pokemonpricetracker_history: {
    label: "Tracker (history)",
    title:
      "PokemonPriceTracker's backfilled historical sold aggregate — borrowed data, not independently confirmed",
    variant: "tracker",
  },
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

export function soldSourceMeta(
  source: string | null | undefined,
  confidence?: number | null,
): SoldSourceMeta | null {
  if (!source) return SOLD_SOURCE_META["legacy"] ?? null;
  if (source === "observed") {
    const key = confidence != null && confidence >= 0.9 ? "observed_confirmed" : "observed_inferred";
    return SOLD_SOURCE_META[key] ?? null;
  }
  return SOLD_SOURCE_META[source] ?? SOLD_SOURCE_META["legacy"] ?? null;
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

/**
 * Per-finish variant of `soldCompFlagged` — the comp is judged against its
 * OWN finish's TCG market price when the by-finish JSON has one, matching
 * `admin_sold_comp_outliers` since migration `20260718000000` (a $370 RH comp
 * on a $534-RH / $25-Normal card must not flag at 14.8x). Falls back to the
 * card-level price when the finish has no usable market value. The view's
 * closest-available-finish fallback (vintage cards whose comps display under
 * 'Normal' while TCGplayer only keys Unlimited/1st Edition Holofoil) is NOT
 * mirrored here — accepted drift for a dim/tooltip on those few cards.
 */
export function soldCompFlaggedForFinish(
  avgCents: number | null | undefined,
  cardType: string | null | undefined,
  card:
    | {
      tcgplayer_prices_by_finish?: unknown;
      tcgplayer_price_cents?: number | null;
    }
    | null
    | undefined,
): boolean {
  if (avgCents == null || !card) return false;
  const raw =
    card.tcgplayer_prices_by_finish &&
      typeof card.tcgplayer_prices_by_finish === "object" &&
      !Array.isArray(card.tcgplayer_prices_by_finish)
      ? (card.tcgplayer_prices_by_finish as Record<string, unknown>)
      : null;
  let finishCents: number | null = null;
  for (const key of FINISH_JSON_KEYS[cardType ?? ""] ?? []) {
    const detail = raw?.[key];
    if (detail && typeof detail === "object" && !Array.isArray(detail)) {
      const m = (detail as Record<string, unknown>)["market_cents"];
      if (typeof m === "number" && Number.isFinite(m) && m > 0) {
        finishCents = m;
        break;
      }
    }
  }
  return soldCompFlagged(avgCents, finishCents ?? card.tcgplayer_price_cents);
}

export type SoldStaleness = "fresh" | "aging" | "stale";

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * How current the stored sold VALUE is (updated_at = last refresh with data;
 * last_checked_at may be newer when checks found nothing new).
 * fresh < 7 days; aging 7–21 days; stale > 21 days.
 */
export function soldStaleness(updatedAtIso: string | null | undefined): SoldStaleness {
  if (!updatedAtIso) return "stale";
  const ageMs = Date.now() - new Date(updatedAtIso).getTime();
  if (!Number.isFinite(ageMs)) return "stale";
  if (ageMs < 7 * DAY_MS) return "fresh";
  if (ageMs < 21 * DAY_MS) return "aging";
  return "stale";
}
