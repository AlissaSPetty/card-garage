-- sealed-unit-identity — schema half (plan: docs/decisions/SEALED_UNIT_IDENTITY_PLAN.md,
-- v1 as amended by v2–v5; D5/G4 + v4 V5).
--
-- The identity rule (listingMismatchReason(), _shared/listing/deal_listing_identity.ts)
-- gains two reasons for TIGHT-sealed products (blank card_number, blank
-- rarity, not a code card): `accessory` and `unit_mismatch`. The reason codes
-- are computed in TypeScript and stored in the existing text columns — no SQL
-- reads a specific code (every consumer keys on IS NULL / IS NOT NULL), so no
-- view, function or check constraint changes.
--
-- What this migration adds:
--   1. Nullable listing_title text on market_listing_qty_observations and
--      market_observed_sales. The qty poll (market-observed-qty-poll) stores
--      the getItem title it judged, and the operator backfill
--      (listing-pipeline/cli/backfill-observed-identity.ts) stores the title it
--      fetched. A future rule change can then re-judge stored rows from the
--      title with ZERO eBay calls. NULL = recorded before this migration, or
--      getItem returned no title.
--   2. Column comments: the reason-code lists on market_rss_cards /
--      market_observed_sales gain the two new codes (comment text only).
--
-- DEPLOY ORDER: apply this migration BEFORE the Edge deploy (the qty poll's
-- inserts name listing_title; an insert naming an unknown column fails). The
-- cleanup half, 20261112000000_sealed_unit_identity_cleanup.sql, is applied
-- AFTER the Edge deploy.
--
-- Additive only. No function is restated, no grant changes (invariant #9 is
-- untouched: no SECURITY DEFINER function is created or replaced). The new
-- columns inherit the tables' existing RLS (an eBay listing title is public
-- listing data).

-- ---------------------------------------------------------------------------
-- 1. Columns
-- ---------------------------------------------------------------------------
alter table public.market_listing_qty_observations
  add column if not exists listing_title text;
alter table public.market_observed_sales
  add column if not exists listing_title text;

comment on column public.market_listing_qty_observations.listing_title is
  'getItem title of the listing at this reading — the exact text listing_mismatch_reason was judged on (20261111000000). Lets a later identity-rule change re-judge stored readings without an eBay call. NULL = read before 20261111000000, or getItem returned no title.';
comment on column public.market_observed_sales.listing_title is
  'Listing title the sale''s listing_mismatch_reason was judged on: the qty poll''s getItem title at detection time, or the operator backfill''s getItem title (20261111000000). NULL = recorded before 20261111000000 (the backfill CLI fetches the title via getItem for those), or no title was available.';

-- ---------------------------------------------------------------------------
-- 2. Reason-code comments (text only)
-- ---------------------------------------------------------------------------
comment on column public.market_rss_cards.listing_mismatch_reason is
  'Null = the linked listing passed the ingest identity rule (supabase/functions/_shared/listing/deal_listing_identity.ts). Non-null = short reason code (played, number_mismatch, variant_missing, variant_extra, language, jumbo, lot, fake, graded; and for tight-sealed products since 20261111000000 accessory, unit_mismatch); set only when NO Browse result passed and Best Match #1 was linked. Computed in TypeScript at ingest; there is no SQL twin.';
comment on column public.market_observed_sales.listing_mismatch_reason is
  'listingMismatchReason() of the listing title (qty poll getItem at detection time, or the operator backfill) (20261110000000; sealed accessory / unit_mismatch codes since 20261111000000). NULL = passed or not judged. Flagged sales are KEPT but excluded from market_observed_sold_summary, market_observed_sold_summary_since(), the app''s raw recent-sales reads and the digest''s ground-truth metrics.';
