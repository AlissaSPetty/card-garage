/**
 * Low-value card exclusion (migration 20260905000000): sub-$1 TCGplayer
 * cards are eBay's flat-rate "pick-a-card" bulk listings, structurally
 * unable to produce trustworthy sold/BIN data (see the "Bulk/sub-$1-card
 * exclusion" notes in CLAUDE.md). A card priced below this threshold gets
 * ONE baseline active/sold fetch, then `pokemon_card_market_refresh
 * .low_value_excluded_at` takes it out of every automatic fetch path until
 * TCGplayer's price recovers — cleared automatically by
 * `trg_pokemon_card_images_clear_low_value_exclusion`.
 *
 * This threshold MUST stay in sync with `public.low_value_price_threshold_cents()`
 * (migration 20260930000000), which is the SINGLE definition on the SQL side —
 * the snapshot writer, the PPT sweep floor, the outlier view and the deal-finder
 * view all call it rather than repeating the number. Deno cannot read a SQL
 * function, so this constant is the one remaining hand-synced copy; change both
 * or neither. Do NOT reintroduce a bare `99` into a migration.
 *
 * Pure module, no Deno deps — Jest-tested in
 * __tests__/listingPipeline/lowValueGuard.test.ts.
 */

export const LOW_VALUE_PRICE_THRESHOLD_CENTS = 99;

/**
 * True when a card's current TCGplayer price is low enough that, once it has
 * had one baseline fetch, it should be excluded from further automatic
 * active/sold fetching. A null price (no TCGplayer data yet) is never
 * excluded — there's no basis to judge it low-value.
 */
export function isLowValuePriceExcluded(
  tcgplayerPriceCents: number | null | undefined,
): boolean {
  return (
    tcgplayerPriceCents != null &&
    Number.isFinite(tcgplayerPriceCents) &&
    tcgplayerPriceCents < LOW_VALUE_PRICE_THRESHOLD_CENTS
  );
}

/**
 * Fields to merge into a `pokemon_card_market_refresh` upsert right after a
 * completed baseline active/sold fetch. Only populated when the card is
 * currently sub-$0.99 — omitted entirely otherwise so the upsert never
 * clobbers an existing exclusion (clearing that is the AFTER UPDATE
 * trigger's job, not a fetch-path concern). Shared by the BIN ingest module
 * (`market_comps_ingest_card.ts`) and the sold-comps queue worker
 * (`market_sold_comps_ingest_card.ts`) so both fetch paths set the flag
 * identically.
 */
export function lowValueExclusionFields(
  tcgplayerPriceCents: number | null | undefined,
): { low_value_excluded_at: string; low_value_excluded_price_cents: number } | Record<string, never> {
  if (!isLowValuePriceExcluded(tcgplayerPriceCents)) return {};
  return {
    low_value_excluded_at: new Date().toISOString(),
    low_value_excluded_price_cents: tcgplayerPriceCents as number,
  };
}
