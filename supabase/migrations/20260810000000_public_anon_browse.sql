-- ---------------------------------------------------------------------------
-- Public logged-out browsing (2026-07-16).
-- ---------------------------------------------------------------------------
-- Operator decision: the app is no longer gated behind a login screen.
-- Anonymous visitors browse the full product surface — catalog grid, Hot 24,
-- sealed dashboard, card detail (TCG + eBay-sold prices, graded aggregates,
-- sales velocity) — at EXACTLY the free tier's read posture. Personalized
-- actions (collection, alerts, billing) redirect to the new /auth route in
-- the SPA (same commit).
--
-- Why this migration is only policy-role widening: 20260717000000 codified
-- the project's legacy API-role grants (grant all on all tables + default
-- execute on functions to anon), so anon already HOLDS table grants — RLS
-- policies scoped `to authenticated` were the only block. Every browse view
-- (pokemon_card_images_with_market_activity, pokemon_sealed_products_browse,
-- card_price_history) and read RPC (list_distinct_pokemon_series(),
-- list_recent_tcgplayer_ingest_dates(), listing_catalog_status(), ...) is
-- security_invoker, so widening the underlying tables' SELECT policies opens
-- them automatically. No grant, view, or function changes needed.
--
-- Realtime: pokemon_card_images, market_sold_comps, and listing_catalog_meta
-- are in the supabase_realtime publication and postgres_changes respects RLS,
-- so anon subscriptions start receiving events with no further change.
--
-- Free-tier-parity notes:
--   * market_sold_comp_snapshots / tcgplayer_price_snapshots /
--     graded_card_sold_comps open to anon because free-tier users can already
--     read them; the MVP-03 price-history-chart paid gate is UI-level by
--     explicit operator decision (see 20260702170000 / 20260807000000) and is
--     unchanged here.
--   * dashboard_hot_sealed_movers(_by_category) have no current SPA reader
--     (the sealed dashboard reads pokemon_sealed_products_browse since
--     20260708000000) but are widened anyway so anon posture exactly mirrors
--     authenticated free.
--
-- Deliberately NOT opened:
--   * market_rss_cards / market_rss_active_observations — paid BIN gate
--     (20260807000000); anon matches no policy and current_user_tier() is
--     revoked from anon (never evaluated for it).
--   * All user-owned tables (user_collections, user_collection_cards,
--     user_collection_card_lots, user_graded_cards, alert_subscriptions,
--     billing_subscriptions, profiles, portfolio_value_snapshots) — owner-
--     scoped RLS, login-only by design.
--   * All operator/ops surfaces (invariant #8 untouched).
--   * pokemon_set_display — no live reader outside migration backfills.
--   * Edge functions — market-comps-card-fetch already 401s anon / 403s free.
--
-- Also in this migration: drop the last two legacy pre-public-sign-up
-- `for all to authenticated` write policies (same class as the
-- market_rss_cards_write_authenticated drop in 20260807000000 item 3).
-- Verified: no app code writes either table as a user — pokemon_card_images
-- is written by the ingest via service role, market_sold_comps only by the
-- queue worker (invariant #1); both also via postgres-owned DEFINER helpers,
-- which bypass RLS as table owner. With public sign-up open, any stranger
-- could otherwise create an account and PATCH the catalog or sold comps.
--
-- Deploy step (NOT in this migration): add `<app-origin>/**` to Supabase
-- Auth -> URL Configuration -> Redirect URLs so AuthPage's
-- emailRedirectTo `<origin>/auth?next=...` is honored for magic-link and
-- sign-up confirmation emails (a bare-origin entry does not match the path).
-- ---------------------------------------------------------------------------

begin;

-- 1) Product-data SELECT policies: authenticated -> anon + authenticated -----

alter policy pokemon_card_images_select
  on public.pokemon_card_images to anon, authenticated;                     -- 20260329220000

alter policy "authenticated users can read hot movers"
  on public.dashboard_hot_movers to anon, authenticated;                    -- 20260607213126

alter policy "authenticated users can read hot sealed movers"
  on public.dashboard_hot_sealed_movers to anon, authenticated;             -- 20260705000000

alter policy "authenticated users can read hot sealed movers by category"
  on public.dashboard_hot_sealed_movers_by_category to anon, authenticated; -- 20260706000000

alter policy market_sold_comps_select
  on public.market_sold_comps to anon, authenticated;                       -- 20260330280000

alter policy market_sold_comp_snapshots_select
  on public.market_sold_comp_snapshots to anon, authenticated;              -- 20260429120000

alter policy "authenticated can select graded comps"
  on public.graded_card_sold_comps to anon, authenticated;                  -- 20260625060000

alter policy "authenticated can select graded summaries"
  on public.graded_card_sold_summaries to anon, authenticated;              -- 20260724000000

alter policy "authenticated users can read pokemon series summary"
  on public.pokemon_series_summary to anon, authenticated;                  -- 20260709030000

-- series display names for list_distinct_pokemon_series() (invoker); without
-- this the RLS-filtered left join silently degrades every anon series label
-- to initcap(series).
alter policy pokemon_series_display_select_authenticated
  on public.pokemon_series_display to anon, authenticated;                  -- 20260430220000

-- list_recent_tcgplayer_ingest_dates() (invoker) — ingest-date labels on the
-- dashboard; also the tcgplayer branch of card_price_history (parity note in
-- header).
alter policy tcgplayer_price_snapshots_select
  on public.tcgplayer_price_snapshots to anon, authenticated;               -- 20260429150000

-- catalog generation banner + realtime channel + listing_catalog_status().
alter policy "authenticated users can read catalog meta"
  on public.listing_catalog_meta to anon, authenticated;                    -- 20260608044707

-- CardDetailPage sales-velocity stat boxes read this table directly.
alter policy "authenticated read"
  on public.market_observed_sales to anon, authenticated;                   -- 20260610160000

-- 2) card_price_history dependency ---------------------------------------------
-- The view's ebay_sold branch filters through market_sold_finish_servable(),
-- whose EXECUTE was revoked from anon in 20260702150000 (predating public
-- browsing). security_invoker views run row-level function calls as the
-- caller, so without this grant an anon read of card_price_history fails with
-- "permission denied for function market_sold_finish_servable" (verified
-- locally). The function is a pure STABLE boolean predicate over product
-- data (SECURITY DEFINER, no side effects) — safe for anon.

grant execute on function public.market_sold_finish_servable(uuid, public.market_rss_card_type)
  to anon;

-- 3) Drop legacy authenticated FOR ALL write policies -------------------------

drop policy if exists pokemon_card_images_write_authenticated on public.pokemon_card_images;   -- 20260329220000
drop policy if exists market_sold_comps_write_authenticated on public.market_sold_comps;       -- 20260330280000

commit;
