/**
 * Which cards ANY sold source can serve.
 *
 * The worker's sold chain is observed sales → PriceCharting → Browse BIN
 * estimate (PokemonPriceTracker was a leg until 2026-11-30; it is graded-only
 * now and never produces a sold comp). This module lets the worker recognise
 * up front that a queue item has no source at all and skip it, instead of
 * manufacturing an error and retrying forever (the 53-row stall of
 * 2026-07-17).
 *
 * 2026-07-25 — SEALED PRODUCTS ARE NOW SERVABLE. The original reason code was
 * `sealed_no_sold_source`, because all three legs refused sealed. Two of those
 * three refusals were removed:
 *   * tryBrowseSoldFallback() now serves sealed via ebaySealedSearchQuery() —
 *     the same query the sealed BIN crawl has always used successfully. Its
 *     old refusal cited match quality "vs the Finding sold query", and the
 *     Finding API is dead.
 *   * tryObservedSoldFallback() always worked for sealed (per-finish, and
 *     sealed maps to a single 'Normal' row); it just needs sampleSize >= 3.
 *   * PPT was singles-only — but it was one leg of three, not the chain (and
 *     it left the chain entirely on 2026-11-30).
 * What is left unservable is narrow: a row with no usable eBay search text at
 * all. `ebaySealedSearchQuery()` returns null for a blank name, and for a
 * single a blank name yields a query that cannot identify the card either, so
 * a nameless row is the one case where every leg is structurally dead.
 *
 * Distinct from "servability" (`market_sold_finish_servable()` in SQL), which
 * asks whether a card+finish pair may HOLD a comp row and deliberately says yes
 * for sealed+Normal. This asks whether a source exists that could produce one
 * today.
 *
 * SQL counterpart: `public.market_sold_source_available(uuid)` (migrations
 * 20260919000000 → 20260923010000), which also backs the
 * market_sold_finish_queue BEFORE INSERT trigger. The two definitions MUST
 * stay in sync — same discipline as ppt_sold_guard.ts ↔ sold_comp_ratio_ok().
 * Pure module, no Deno deps — Jest-tested in
 * __tests__/listingPipeline/soldSourceCoverage.test.ts.
 */

/** Reason codes for a card no sold source can serve. */
export type SoldSourceUnavailableReason = "no_searchable_name";

/**
 * Null when at least one sold source could serve this card; otherwise the
 * reason code. Sealed (null/blank `card_number`) is servable as of 2026-07-25
 * — only a row with no name at all is refused, since every leg ultimately
 * needs eBay search text built from it.
 */
export function soldSourceUnavailableReason(
  card: { card_number?: string | null; name?: string | null },
): SoldSourceUnavailableReason | null {
  return (card.name ?? "").trim() ? null : "no_searchable_name";
}
