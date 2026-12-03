/**
 * "Price discovery" phase helpers — Edge (Deno) copy (plan:
 * `docs/NEW_RELEASE_PRICE_DISCOVERY_PLAN.md`, PR 3). No consumer yet; the sold
 * worker reads it from PR 5 (launch-week observed-sale handling).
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
 * "Sealed" is the caller's boolean (blank `card_number`, the same definition
 * as `isSealedProduct()` in `market_comps.ts`); it only picks the window.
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
  if (!releaseDate) return null;
  const releaseMs = Date.parse(releaseDate);
  if (!Number.isFinite(releaseMs)) return null;
  const releaseDay = Math.floor(releaseMs / DAY_MS);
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
