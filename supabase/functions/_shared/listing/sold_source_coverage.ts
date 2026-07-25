/**
 * Which cards ANY sold source can serve.
 *
 * The worker's sold chain is observed sales → PokemonPriceTracker → Browse BIN
 * estimate. For a sealed product all three refuse:
 *   * tryBrowseSoldFallback() returns null unconditionally when sealed
 *   * tryObservedSoldFallback() only returns non-null at sampleSize >= 3
 *   * PPT is singles-only
 * so processSoldFinish() would fall through to no_sold_data_source_available
 * and the item would fail forever. This module lets the worker recognise that
 * up front and skip the card instead of manufacturing an error.
 *
 * Distinct from "servability" (`market_sold_finish_servable()` in SQL), which
 * asks whether a card+finish pair may HOLD a comp row and deliberately says yes
 * for sealed+Normal. This asks whether a source exists that could produce one
 * today.
 *
 * SQL counterpart: `public.market_sold_source_available(uuid)` (migration
 * 20260919000000), which also backs the market_sold_finish_queue BEFORE INSERT
 * trigger. The two definitions MUST stay in sync — same discipline as
 * ppt_sold_guard.ts ↔ sold_comp_ratio_ok(). Pure module, no Deno deps —
 * Jest-tested in __tests__/listingPipeline/soldSourceCoverage.test.ts.
 */

/** Reason codes for a card no sold source can serve. */
export type SoldSourceUnavailableReason = "sealed_no_sold_source";

/**
 * Null when at least one sold source could serve this card; otherwise the
 * reason code. Mirrors `isSealedProduct()` in market_comps.ts — a null or
 * blank card_number is how TCGplayer's catalog marks sealed product.
 */
export function soldSourceUnavailableReason(
  card: { card_number?: string | null },
): SoldSourceUnavailableReason | null {
  const cardNumber = (card.card_number ?? "").trim();
  return cardNumber ? null : "sealed_no_sold_source";
}
