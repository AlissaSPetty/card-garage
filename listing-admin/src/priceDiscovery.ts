/**
 * "Price discovery" — the honesty layer for prices on a just-released set or
 * sealed product (plan: `docs/NEW_RELEASE_PRICE_DISCOVERY_PLAN.md`). Replaces
 * the old `NEW_RELEASE_WINDOW_DAYS` / `isNewReleaseDate` / `NEW_RELEASE_BADGE`
 * trio in `tcgPriceBasis.ts` (PR 1 of that plan).
 *
 * Pure and dependency-free ON PURPOSE: `CardPricingPanel.tsx` imports this and
 * is shared with the public-pages Astro build through the `@listing-admin`
 * alias, which must not pull in Supabase. No Supabase import, ever.
 *
 * THREE COPIES MUST AGREE (same shape as the finish tri-sync, invariant #4,
 * and PR #120's corroboration fixture):
 *   - TS frontend: this file.
 *   - Edge (Deno): `supabase/functions/_shared/listing/price_discovery.ts` (PR 3).
 *   - SQL: `price_discovery_day()` / `price_discovery_phase()` and the three
 *     constant functions (PR 3, migration `20261100000000`).
 * A shared fixture (`__tests__/fixtures/priceDiscoveryCases.json`, PR 3) runs
 * the same cases through all three. Keep the day/phase boundary logic here in
 * sync with any future change to that fixture.
 */

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/** Last day (inclusive) of "launch week" — day 0 is release day. */
export const LAUNCH_WEEK_LAST_DAY = 7;

/** How many days after release a SINGLE stays in its price-discovery window. */
export const PRICE_DISCOVERY_SINGLES_DAYS = 60;

/** How many days after release a SEALED product stays in its price-discovery window. */
export const PRICE_DISCOVERY_SEALED_DAYS = 45;

const DAY_MS = 24 * 60 * 60 * 1000;

// ---------------------------------------------------------------------------
// Day / phase
// ---------------------------------------------------------------------------

export type PriceDiscoveryPhase = "presale" | "launch_week" | "discovery" | "settled" | "null";

/**
 * Day N since release — whole UTC calendar days (`as_of_date − release_date`).
 * Day 0 is release day. Negative for a not-yet-released (presale) date.
 *
 * Deliberately NOT an elapsed-milliseconds comparison (the old
 * `isNewReleaseDate()`'s approach): that drifts by a few hours against SQL's
 * `current_date` (UTC on Supabase) depending on what local time `now()` is
 * called. Dividing epoch milliseconds by a day is safe here — both operands
 * are UTC instants, so this is exactly a UTC calendar-day difference,
 * including across a leap day.
 *
 * Null for an absent/unparseable release date — the standing silence-on-
 * unknown convention (same as the old `isNewReleaseDate`), since
 * `set_release_date_override` deliberately pins some groups to NULL.
 */
export function priceDiscoveryDay(
  releaseDate: string | null | undefined,
  asOf: number = Date.now(),
): number | null {
  if (!releaseDate) return null;
  const releaseMs = Date.parse(releaseDate);
  if (!Number.isFinite(releaseMs)) return null;
  const releaseDay = Math.floor(releaseMs / DAY_MS);
  const asOfDay = Math.floor(asOf / DAY_MS);
  return asOfDay - releaseDay;
}

/**
 * Which price-discovery phase a card/product is in today.
 *
 * `isSealed` picks the window length (45 vs 60 days) — it does not change the
 * presale/launch-week boundaries, which are type-independent.
 */
export function priceDiscoveryPhase(
  releaseDate: string | null | undefined,
  isSealed: boolean,
  asOf: number = Date.now(),
): PriceDiscoveryPhase {
  const day = priceDiscoveryDay(releaseDate, asOf);
  if (day == null) return "null";
  if (day < 0) return "presale";
  if (day <= LAUNCH_WEEK_LAST_DAY) return "launch_week";
  const windowDays = isSealed ? PRICE_DISCOVERY_SEALED_DAYS : PRICE_DISCOVERY_SINGLES_DAYS;
  return day < windowDays ? "discovery" : "settled";
}

/** "In launch week" = presale OR launch_week — every launch-week protection keys on this. */
export function inLaunchWeek(phase: PriceDiscoveryPhase): boolean {
  return phase === "presale" || phase === "launch_week";
}

/** True for any phase that is NOT settled/null — the full price-discovery window. */
export function inPriceDiscoveryWindow(phase: PriceDiscoveryPhase): boolean {
  return phase === "presale" || phase === "launch_week" || phase === "discovery";
}

// ---------------------------------------------------------------------------
// The chip
// ---------------------------------------------------------------------------

/**
 * A small honesty badge shown beside a price — shared shape with
 * `tcgPriceBasisBadge()`'s "Asking" badge (`tcgPriceBasis.ts`), which still
 * owns its own definition; this is the general shape both badge kinds use.
 */
export type TcgBasisBadge = {
  label: string;
  title: string;
  /**
   * Visual treatment. `neutral` = the price-discovery chip (calm, not a
   * warning — no `--estimate` styling, by operator decision 2026-12-01).
   * Absent = the existing `--estimate` treatment (the "Asking" badge).
   */
  variant?: "neutral";
  /** Shortened label for narrow tiles (catalog tiles, carousel cards) — the
   *  full label still goes in `title`/`aria-label`. */
  shortLabel?: string;
};

/**
 * The "Price discovery" / "Presale" chip. Calm, not a warning: no ⚠, no
 * "inflated", no forecast language (A.4) — this describes what IS happening
 * (new-release prices move quickly), never what WILL happen.
 *
 * Null for `settled`/`null` — exactly where no chip renders today.
 */
export function priceDiscoveryBadge(
  phase: PriceDiscoveryPhase,
  day: number | null,
): TcgBasisBadge | null {
  if (phase === "presale") {
    return {
      label: "Presale",
      title:
        "Not released yet — this is a presale price. Prices usually move once the product is in hand.",
      variant: "neutral",
      shortLabel: "Presale",
    };
  }
  if (phase === "launch_week" || phase === "discovery") {
    const label = day != null ? `Price discovery · day ${day}` : "Price discovery";
    return {
      label,
      title:
        day != null
          ? `Released ${day} day${day === 1 ? "" : "s"} ago. New-release prices move quickly while the market finds its level — we show the latest prices and recent sales as they come in.`
          : "New-release prices move quickly while the market finds its level — we show the latest prices and recent sales as they come in.",
      variant: "neutral",
      shortLabel: day != null ? `Day ${day}` : "Price discovery",
    };
  }
  return null;
}

// ---------------------------------------------------------------------------
// eBay Sold headline (A.1)
// ---------------------------------------------------------------------------

/** How recent `most_recent_sold_end_at` must be to lead the headline with it. */
export const LAST_SALE_HEADLINE_MAX_AGE_DAYS = 14;

export type SoldHeadlineRow = {
  average_price_cents: number | null;
  sample_size: number | null;
  source: string | null | undefined;
  most_recent_sold_price_cents: number | null | undefined;
  most_recent_sold_end_at: string | null | undefined;
};

export type SoldHeadline =
  | {
      /** The headline is the single most recent dated sale, not the average. */
      kind: "last_sale";
      cents: number;
      /** Whole days since that sale, >= 0. */
      daysAgo: number;
      /** The average, demoted to a second line ("Median $Y · N sales (90 days)"). */
      medianCents: number | null;
      sampleSize: number | null;
    }
  | {
      /** PriceCharting publishes a single current aggregate with no date — the
       *  value is unchanged, but it needs a label explaining why there's no
       *  "last sale" line. */
      kind: "undated_pricecharting";
      cents: number;
    }
  | {
      /** Settled, or no qualifying dated sale — render exactly as before. */
      kind: "default";
    };

/**
 * Which eBay Sold headline to show for a card currently in a price-discovery
 * phase. Outside the window (settled/null) this always returns `default` —
 * settled cards stay byte-identical to today, by design (A.1).
 */
export function soldHeadlineFor(
  row: SoldHeadlineRow | null | undefined,
  phase: PriceDiscoveryPhase,
  now: number = Date.now(),
): SoldHeadline {
  if (!row) return { kind: "default" };
  if (!inPriceDiscoveryWindow(phase)) return { kind: "default" };

  if (row.most_recent_sold_end_at && row.most_recent_sold_price_cents != null) {
    const endMs = Date.parse(row.most_recent_sold_end_at);
    if (Number.isFinite(endMs)) {
      const ageDays = Math.floor((now - endMs) / DAY_MS);
      if (ageDays >= 0 && ageDays <= LAST_SALE_HEADLINE_MAX_AGE_DAYS) {
        return {
          kind: "last_sale",
          cents: row.most_recent_sold_price_cents,
          daysAgo: ageDays,
          medianCents: row.average_price_cents,
          sampleSize: row.sample_size,
        };
      }
    }
  }

  if (row.source === "pricecharting" && row.average_price_cents != null) {
    return { kind: "undated_pricecharting", cents: row.average_price_cents };
  }

  return { kind: "default" };
}

// ---------------------------------------------------------------------------
// Public-page meta description phrase (A.1, public-pages' [slug].astro)
// ---------------------------------------------------------------------------

/**
 * The TCGplayer-price sentence for a public card page's `<meta
 * name="description">` and JSON-LD `description`. `priceLabel` is an
 * already-formatted price string (e.g. `$12.34`) — this module never imports
 * a cents formatter so it stays dependency-free.
 *
 * Settled/null is byte-identical to the pre-existing copy ("TCGplayer market
 * $X."). Presale and the discovery window get a caveat: search engines cache
 * snippets for weeks, so an unqualified presale/launch price would be served
 * long after it moved.
 */
export function tcgMetaDescriptionPhrase(
  phase: PriceDiscoveryPhase,
  day: number | null,
  priceLabel: string,
): string {
  if (phase === "presale") {
    return `TCGplayer presale price ${priceLabel}.`;
  }
  if (phase === "launch_week" || phase === "discovery") {
    return day != null
      ? `TCGplayer price ${priceLabel} (price discovery, day ${day} — new-release prices are still settling).`
      : `TCGplayer price ${priceLabel} (price discovery — new-release prices are still settling).`;
  }
  return `TCGplayer market ${priceLabel}.`;
}

// ---------------------------------------------------------------------------
// Movement since release (A.3, price-discovery plan PR 2)
// ---------------------------------------------------------------------------

/** One TCGplayer market-price snapshot (change-only, so days can be missing). */
export type ReleaseSnapshot = { observed_at: string; price_cents: number | null };

/** UTC midnight (epoch ms) of a release date, or null when unparseable. */
function releaseDayStartMs(releaseDate: string | null | undefined): number | null {
  if (!releaseDate) return null;
  const ms = Date.parse(releaseDate);
  if (!Number.isFinite(ms)) return null;
  return Math.floor(ms / DAY_MS) * DAY_MS;
}

/**
 * The release-week reference price for one finish: the MEDIAN of the daily
 * in-effect market prices for days 0–7 (days 0..N−1 while still inside launch
 * week). "In effect" on day d = the latest snapshot ingested before the end of
 * that UTC day, carrying presale snapshots forward — snapshots are change-only
 * (`insert_tcgplayer_snapshots_if_changed`), so carry-forward is required.
 *
 * Median, not peak or day 0: it resists the one-day spike (the $466.58 ME05
 * Pokémon Center ETB on release day) without exaggerating the drop, and isn't
 * one noisy number. Days with no snapshot in effect yet are skipped.
 *
 * Null on presale / day 0 (nothing to compare yet), with no release date, or
 * when no snapshot exists before the end of the last reference day (sub-99¢
 * cards are never snapshotted; cards added to the catalog later).
 */
export function releaseWeekReferenceCents(
  snapshots: readonly ReleaseSnapshot[],
  releaseDate: string | null | undefined,
  asOf: number = Date.now(),
): number | null {
  const day = priceDiscoveryDay(releaseDate, asOf);
  const startMs = releaseDayStartMs(releaseDate);
  if (day == null || startMs == null || day < 1) return null;
  const lastRefDay = Math.min(LAUNCH_WEEK_LAST_DAY, day - 1);

  const sorted = snapshots
    .filter((s) => s.price_cents != null && s.price_cents > 0 && Number.isFinite(Date.parse(s.observed_at)))
    .map((s) => ({ t: Date.parse(s.observed_at), p: s.price_cents as number }))
    .sort((a, b) => a.t - b.t);

  const daily: number[] = [];
  let i = 0;
  let inEffect: number | null = null;
  for (let d = 0; d <= lastRefDay; d++) {
    const endMs = startMs + (d + 1) * DAY_MS;
    while (i < sorted.length && sorted[i]!.t < endMs) {
      inEffect = sorted[i]!.p;
      i++;
    }
    if (inEffect != null) daily.push(inEffect);
  }
  if (daily.length === 0) return null;
  daily.sort((a, b) => a - b);
  const mid = Math.floor(daily.length / 2);
  return daily.length % 2 === 1
    ? daily[mid]!
    : Math.round((daily[mid - 1]! + daily[mid]!) / 2);
}

/**
 * "Down 38% since release week ($466.58 → $131.24)". Descriptive only — what
 * happened since release, never a forecast (A.4). Days 1–7 say "since
 * release" (the reference is still forming); day 8+ "since release week".
 * `fmt` formats cents; passed in so this module stays dependency-free.
 *
 * Null on presale / day 0, or when either price is unusable.
 */
export function releaseMovementPhrase(
  referenceCents: number | null,
  todayCents: number | null,
  day: number | null,
  fmt: (cents: number) => string,
): string | null {
  if (day == null || day < 1) return null;
  if (referenceCents == null || referenceCents <= 0 || todayCents == null) return null;
  const since = day <= LAUNCH_WEEK_LAST_DAY ? "since release" : "since release week";
  const pct = Math.round(((todayCents - referenceCents) / referenceCents) * 100);
  const span = `(${fmt(referenceCents)} → ${fmt(todayCents)})`;
  if (pct === 0) return `Unchanged ${since} ${span}`;
  return `${pct > 0 ? "Up" : "Down"} ${Math.abs(pct)}% ${since} ${span}`;
}

// ---------------------------------------------------------------------------
// Chart bands (A.3 price-history chart, A.5 portfolio value chart)
// ---------------------------------------------------------------------------

/** `YYYY-MM-DD` of a release date (UTC), or null. */
export function releaseDayKey(releaseDate: string | null | undefined): string | null {
  const ms = releaseDayStartMs(releaseDate);
  return ms == null ? null : new Date(ms).toISOString().slice(0, 10);
}

/** Adds whole days to a `YYYY-MM-DD` key, in UTC. */
export function addDaysToDayKey(dayKey: string, days: number): string {
  const ms = Date.parse(`${dayKey}T00:00:00Z`) + days * DAY_MS;
  return new Date(ms).toISOString().slice(0, 10);
}

export type DayRange = { x1: string; x2: string };

export type ReleaseChartBands = {
  /** The release day, when it falls inside [firstDay, lastDay]. */
  releaseDay: string | null;
  /** Launch week (days 0–7), clamped to the visible range; null when outside it. */
  launch: DayRange | null;
  /** The rest of the discovery window (day 8 → last window day), clamped. */
  discovery: DayRange | null;
};

function clampRange(a: string, b: string, first: string, last: string): DayRange | null {
  const x1 = a < first ? first : a;
  const x2 = b > last ? last : b;
  return x1 <= x2 ? { x1, x2 } : null;
}

/**
 * Where to shade a chart whose x-axis spans `firstDay..lastDay` (inclusive
 * `YYYY-MM-DD` keys): launch week darker, the rest of the discovery window
 * lighter, a line at release day. Each part is null when it doesn't intersect
 * the visible range — so nothing is drawn on a settled card's 90-day view.
 * Null overall with no release date.
 */
export function releaseChartBands(
  releaseDate: string | null | undefined,
  isSealed: boolean,
  firstDay: string,
  lastDay: string,
): ReleaseChartBands | null {
  const rel = releaseDayKey(releaseDate);
  if (rel == null || firstDay > lastDay) return null;
  const windowDays = isSealed ? PRICE_DISCOVERY_SEALED_DAYS : PRICE_DISCOVERY_SINGLES_DAYS;
  return {
    releaseDay: rel >= firstDay && rel <= lastDay ? rel : null,
    launch: clampRange(rel, addDaysToDayKey(rel, LAUNCH_WEEK_LAST_DAY), firstDay, lastDay),
    discovery: clampRange(
      addDaysToDayKey(rel, LAUNCH_WEEK_LAST_DAY + 1),
      addDaysToDayKey(rel, windowDays - 1),
      firstDay,
      lastDay,
    ),
  };
}
