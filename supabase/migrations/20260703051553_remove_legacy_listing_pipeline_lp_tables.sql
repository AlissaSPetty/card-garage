-- Remove the legacy listing-pipeline feature (2026-07-03).
--
-- The original incarnation of this app was an eBay listing tool: scan card
-- photos → CLI ingest to lp_listing_batches/lp_cards → listing-batch-bundles
-- auto-lots them (bundling.ts bin packing, $4 minimum) → draft/publish on the
-- user's eBay account via OAuth (lp_ebay_accounts). After the pivot to market
-- intelligence, none of it was ever exercised: every lp_* table has ZERO
-- lifetime inserts (pg_stat_user_tables, stats never reset) — no batch, no
-- bundle, and no completed eBay OAuth connection, ever.
--
-- Removed alongside this migration (same commit / deploy):
--   Edge Functions (repo + deployed): listing-batch-bundles, ebay-oauth-start,
--     ebay-oauth-callback; deployed-only orphans with no repo source:
--     listing-draft-create, listing-publish, listing-batch-pricing,
--     listing-pipeline-job, rss-market-ingest
--   Shared modules: bundling.ts, ebay_inventory.ts, ebay_user_token.ts
--   CLI: ingest.ts, call-edge.ts, list-bucket-images.ts
--   Storage: listing-card-images bucket (held one test image)
--
-- Per-user eBay OAuth was only ever needed for listing on a user's behalf;
-- all active market pipelines authenticate with app-level credentials
-- (EBAY_APP_ID / EBAY_CERT_ID client-credentials flow) and are unaffected.
--
-- The lp_ebay_accounts_safe view backed the dashboard's flag-disabled
-- (SHOW_EBAY_CONNECTION = false) "Connect eBay account" section, deleted from
-- PokemonDashboard.tsx in the same commit.
--
-- Drop order respects FKs: lp_cards → lp_bundles → lp_listing_batches.

drop view if exists public.lp_ebay_accounts_safe;
drop table if exists public.lp_cards;
drop table if exists public.lp_bundles;
drop table if exists public.lp_listing_batches;
drop table if exists public.lp_audit_log;
drop table if exists public.lp_oauth_states;
drop table if exists public.lp_ebay_accounts;
