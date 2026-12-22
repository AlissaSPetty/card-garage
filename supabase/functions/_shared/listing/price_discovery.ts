/**
 * "Price discovery" phase helpers — Edge (Deno) copy (plan:
 * `docs/NEW_RELEASE_PRICE_DISCOVERY_PLAN.md`, PR 3). Consumed by the sold
 * worker since PR 5 (`market_sold_comps_ingest_card.ts`: the observed leg's
 * launch-week cut via `observedSummaryCut()`, and launch-week empties not
 * counting toward dormancy via `inLaunchWeek()`).
 *
 * A card/product is in one of five phases, keyed on whole UTC calendar days
 * since `pokemon_card_images.set_release_date` (day 0 = release day; the
 * `set_release_date_override` is already applied to that column by trigger):
 *
 *   presale      N < 0
 *   launch_week  0 <= N <= LAUNCH_WEEK_LAST_DAY
 *   discovery    LAUNCH_WEEK_LAST_DAY < N < window (60 singles / 45 sealed)
 *   settled      otherwise
 *   "null"       no release date — silence, the standing convention
 *
 * "Sealed" is the caller's boolean (`isSealedProduct()` in `market_comps.ts`
 * = !isSingleCard(), catalog_kind.ts, since 20261116000000 — previously blank
 * `card_number`); it only picks the window. The Edge only calls
 * `inLaunchWeek()`, which is window-independent. (Some SQL callers still pass
 * blank `card_number` — e.g. the operator outlier view — so an unnumbered
 * single's discovery window can read 45 d there vs 60 d in the app.)
 *
 * THREE COPIES MUST AGREE (same shape as the finish tri-sync, invariant #4,
 * and the sold-comp corroboration fixture):
 *   - TS frontend: `listing-admin/src/priceDiscovery.ts` (also owns the chip).
 *   - Edge (Deno): this file — the same API minus the badge/headline helpers.
 *   - SQL: `public.price_discovery_day()` / `public.price_discovery_phase()`
 *     and the constant functions `price_discovery_launch_week_last_day()` /
 *     `price_discovery_window_days(boolean)` (migration `20261100000000`).
 * All three are pinned to `__tests__/fixtures/priceDiscoveryCases.json`: the
 * two TS copies by `__tests__/listingPipeline/priceDiscoveryParity.test.ts`
 * (which also asserts the constants match), SQL by
 * `__tests__/integration/priceDiscovery.integration.test.ts`. Change all three
 * and the fixture together, or none.
 *
 * Deliberately independent of `CATALOG_RELEASE_WINDOW_DAYS` (14) in
 * `tcgcsv_product.ts`, which is the ingest plausibility gate's relaxation
 * window and answers a different question.
 *
 * Pure module, no Deno deps — Jest-imported directly.
 */

/** Last day (inclusive) of "launch week" — day 0 is release day. */
export const LAUNCH_WEEK_LAST_DAY = 7;

/** How many days after release a SINGLE stays in its price-discovery window. */
export const PRICE_DISCOVERY_SINGLES_DAYS = 60;

/** How many days after release a SEALED product stays in its price-discovery window. */
export const PRICE_DISCOVERY_SEALED_DAYS = 45;

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Window of the `market_observed_sold_summary` view (and of
 * `market_observed_sold_summary_since()`, 20261102000000): `observed_at >
 * now() - interval '90 days'`. Edge-only; not part of the three-copy sync.
 */
export const OBSERVED_SUMMARY_WINDOW_DAYS = 90;

/** UTC day index (days since the epoch) of a release date, or null when absent/unparseable. */
function releaseDayIndex(releaseDate: string | null | undefined): number | null {
  if (!releaseDate) return null;
  const releaseMs = Date.parse(releaseDate);
  if (!Number.isFinite(releaseMs)) return null;
  return Math.floor(releaseMs / DAY_MS);
}

export type PriceDiscoveryPhase = "presale" | "launch_week" | "discovery" | "settled" | "null";

/**
 * Day N since release — whole UTC calendar days (`as_of_date − release_date`),
 * matching SQL's `current_date - set_release_date` (UTC on Supabase). Negative
 * for presale. Null for an absent/unparseable release date.
 */
export function priceDiscoveryDay(
  releaseDate: string | null | undefined,
  asOf: number = Date.now(),
): number | null {
  const releaseDay = releaseDayIndex(releaseDate);
  if (releaseDay == null) return null;
  const asOfDay = Math.floor(asOf / DAY_MS);
  return asOfDay - releaseDay;
}

/**
 * Which price-discovery phase a card/product is in at `asOf`. `isSealed` picks
 * the window length (45 vs 60 days) only; presale/launch-week boundaries are
 * type-independent.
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

/**
 * The observed-sales comp's launch-week cut (plan B.2, PR 5): the first instant
 * after launch week, `release_date + (LAUNCH_WEEK_LAST_DAY + 1)` days at 00:00
 * UTC, as an ISO string, which is what the worker passes as `p_since` to
 * `market_observed_sold_summary_since()`.
 *
 * Non-null only while the 90-day observed window still holds launch-week time
 * AND there is post-launch time to summarise: `now >= cut` and
 * `cut > now - OBSERVED_SUMMARY_WINDOW_DAYS`, i.e. day 8 through day 97. Null:
 *   - no (or an unparseable) release date;
 *   - presale or launch week (day <= 7): the full summary IS launch week, so
 *     it is used as today;
 *   - day 98+: the plain 90-day window already starts after the cut.
 * Type-independent (sealed and singles alike).
 */
export function observedSummaryCut(
  releaseDate: string | null | undefined,
  now: number = Date.now(),
): string | null {
  const releaseDay = releaseDayIndex(releaseDate);
  if (releaseDay == null) return null;
  const cutMs = (releaseDay + LAUNCH_WEEK_LAST_DAY + 1) * DAY_MS;
  if (now < cutMs) return null;
  if (cutMs <= now - OBSERVED_SUMMARY_WINDOW_DAYS * DAY_MS) return null;
  return new Date(cutMs).toISOString();
}
