-- 20261106000000_deal_listing_identity.sql
--
-- Store the identity of the eBay listing a market_rss_cards row links to, so
-- the deal finder can stop showing listings that are not the matched card or
-- condition (workstream `deal-listing-identity`, AGENT_STATUS.md).
--
-- BACKGROUND
-- market_deal_finder's bin_price_cents is the LAST element of
-- market_rss_cards.price_cents_history, i.e. the price of the currently-linked
-- listing (listing_url / ebay_item_id). Until now the row stored nothing about
-- WHICH listing that was beyond its URL: `rss_title` is our own canonical
-- string ("Pokemon TCG <name> <set> <number>"), never the eBay title, and the
-- ingest linked the LAST Browse result rather than Best Match #1. A labelled
-- prod sample found roughly half of the deals were a different card, a
-- different printing (Jumbo / Prize Pack / Staff / stamp / Cosmos ...), or a
-- played/damaged copy.
--
-- WHAT CHANGES
-- Four nullable text columns on public.market_rss_cards, written by the BIN
-- ingest (`ingestBrowseListingsForFinish`, shared by market-comps-ingest,
-- market-comps-card-fetch and the sold worker's Browse fallback) for the
-- currently-linked listing:
--   * listing_title           — the eBay listing title (Browse item_summary.title)
--   * leaf_category_id        — item_summary.leafCategoryIds[0]
--   * condition_id            — item_summary.conditionId
--   * listing_mismatch_reason — null = the listing passed the identity rule
--                               (deal_listing_identity.ts); otherwise a short
--                               reason code (played, number_mismatch,
--                               variant_missing, variant_extra, language,
--                               jumbo, lot, fake, graded)
-- The ingest now links the FIRST listing that passes the rule (processed last,
-- so it is also the ring-last entry = bin_price_cents). When no listing
-- passes, it links Best Match #1 and stores its non-null reason.
--
-- `rss_title` IS DELIBERATELY UNTOUCHED: `title_norm` is generated from it and
-- leads the dedupe unique index, so the eBay title must never be written there.
--
-- WHAT DOES NOT CHANGE (in this file)
-- No function (no invariant #9 revoke needed), no grant (market_rss_cards'
-- existing table-level read posture covers new columns; the eBay title is
-- public listing data), no pg_cron, no index. Rows written before this lands
-- keep all four columns null until their next ingest.
--
-- DEPLOY ORDER: apply this migration BEFORE deploying the Edge functions that
-- write these columns (PostgREST rejects writes to unknown columns).

alter table public.market_rss_cards
  add column if not exists listing_title text,
  add column if not exists leaf_category_id text,
  add column if not exists condition_id text,
  add column if not exists listing_mismatch_reason text;

comment on column public.market_rss_cards.listing_title is
  'eBay Browse title of the currently-linked BIN listing (item_summary.title). Nullable: rows not re-ingested since 20261106000000 are null. NOT rss_title — rss_title stays our canonical identity string (title_norm/dedupe index).';

comment on column public.market_rss_cards.leaf_category_id is
  'eBay leaf category id (item_summary.leafCategoryIds[0]) of the currently-linked BIN listing; null when absent or not yet re-ingested.';

comment on column public.market_rss_cards.condition_id is
  'eBay numeric condition id (item_summary.conditionId, e.g. 4000 Ungraded, 2750 Graded) of the currently-linked BIN listing; null when absent. listing_condition holds the localized label.';

comment on column public.market_rss_cards.listing_mismatch_reason is
  'Null = the linked listing passed the ingest identity rule (supabase/functions/_shared/listing/deal_listing_identity.ts). Non-null = short reason code (played, number_mismatch, variant_missing, variant_extra, language, jumbo, lot, fake, graded); set only when NO Browse result passed and Best Match #1 was linked. Computed in TypeScript at ingest; there is no SQL twin.';

-- ---------------------------------------------------------------------------
-- VIEW RESTATE: added by lead after #131 merges (predicate-only, copied from 20261105000000)
-- ---------------------------------------------------------------------------
