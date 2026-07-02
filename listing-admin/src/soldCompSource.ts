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
 * Plausibility bounds for a sold comp vs the card-level TCGplayer market
 * price. MUST stay in sync with SQL `public.sold_comp_ratio_ok()` (migration
 * `20260702130000`) — the same definition drives `admin_sold_comp_outliers`
 * and the data-health digest. Computed client-side because sold values arrive
 * over Realtime table events, which bypass any server-side view.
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
