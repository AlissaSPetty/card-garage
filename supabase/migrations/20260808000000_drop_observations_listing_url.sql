-- Drop market_rss_active_observations.listing_url (2026-07-16 disk-space triage).
--
-- The column was ~45 MB — 60% of the table's 75 MB heap — at 30-day steady
-- state: a ~135-char eBay URL per row whose only meaningful content (the eBay
-- item number) is already stored in ebay_item_id ("v1|<legacyId>|0"). Every
-- other query parameter is search-keyword tracking cruft. Listing links are
-- now reconstructed client-side (ebayItemUrlFromItemId() in CardDetailPage.tsx)
-- and the ingest (market_comps_ingest_card.ts) stopped writing the column in
-- the same change — the affected Edge Functions (market-comps-ingest,
-- market-comps-card-fetch, market-sold-comps-queue-worker) must be deployed
-- BEFORE this migration is applied, or observation inserts fail until deploy.
--
-- Dropped-column bytes are reclaimed as the 30-day prune churns rows out (the
-- table fully turns over by mid-August); a one-off VACUUM FULL right after
-- applying this reclaims them immediately (run outside a transaction).
--
-- market_rss_cards.listing_url (the per-card current-comp row) is NOT touched:
-- it is one row per card+finish (not per observation), and isSameMarketListingUrl()
-- in the ingest still reads it.

alter table public.market_rss_active_observations
  drop column if exists listing_url;
