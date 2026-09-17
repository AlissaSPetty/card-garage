-- 20261060000000_deal_finder_condition.sql
--
-- Surface the eBay-reported item condition of the currently-linked deal
-- listing on market_deal_finder (GitHub issue #43).
--
-- BACKGROUND
-- The deals page shows the specific BIN listing a shopper can buy (bin_price_cents
-- is the last element of market_rss_cards.price_cents_history — the currently-
-- linked listing). Two listings under the same sold comp can differ sharply in
-- condition (e.g. a raw near-mint copy vs. a heavily-played one), and that
-- context matters before a shopper clicks through. The BIN ingest now captures
-- the localized `condition` string from the eBay Browse item_summary response
-- for whichever listing is currently linked, stored on
-- market_rss_cards.listing_condition.
--
-- WHAT CHANGES
-- market_rss_cards gains a nullable `listing_condition text` column tracking the
-- eBay-reported condition of the currently-linked listing. Old rows and listings
-- whose summary omits a condition are null.
--
-- WHY THE VIEW RECREATION LIVES ELSEWHERE
-- This migration was authored on the issue-43 branch, which branched BEFORE
-- 20261061000000 (the PriceCharting high-side cap) was written and pushed to
-- prod. Both 20261060 and 20261061 redefined market_deal_finder from the same
-- 20261051000000 base on divergent branches. Had this file kept its own
-- `create or replace view` exposing bin_condition, applying it in sequence would
-- clash with 20261061's recreate-from-51 body (which lacks bin_condition):
--   * fresh DB: 60 adds bin_condition, then 61 tries to DROP it -> ERROR 42P16,
--     "cannot drop columns from view";
--   * db push onto prod (61 already live): 60 would clobber the view with a body
--     that lacks 61's 4x cap, silently re-exposing inflated wrong-mapping deals.
-- So this file is REDUCED to the column add, and the bin_condition exposure now
-- lives in 20261063000000, applied AFTER 20261061/20261062. The end state is
-- order-independent: the view's final shape is set by 20261063000000.
--
-- WHAT DOES NOT CHANGE
-- No view, no deal gate, no function, no grant, no pg_cron. listing_condition is
-- a purely additive column; the deal view itself is untouched by this file.

alter table public.market_rss_cards
  add column if not exists listing_condition text;

comment on column public.market_rss_cards.listing_condition is
  'eBay-reported item condition (e.g. "Ungraded", "Graded", "New", "Used") of the currently-linked BIN listing; nullable — old rows and summaries without a condition are null. Always overwritten from the current listing, never read back.';
