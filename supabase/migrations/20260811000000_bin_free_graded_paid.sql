-- ---------------------------------------------------------------------------
-- Tier-gating swap: BIN comps become free product data, graded prices paid
-- (2026-07-17, operator decision).
-- ---------------------------------------------------------------------------
-- Rationale: the "View on eBay →" links on the card detail page's Active
-- eBay Listings section are the planned eBay Partner Network affiliate
-- surface — every visitor (anon included) must be able to see and click
-- them, so the MVP-03 paid BIN gate moves off BIN and onto graded price
-- data instead (per-grade sold aggregates + graded history), which becomes
-- the premium data draw.
--
--   1. market_rss_cards + market_rss_active_observations SELECT opens to
--      anon + authenticated (true) — same posture as the rest of the
--      product catalog since 20260810000000. Anon already holds table
--      grants (20260717000000 legacy grant posture); policy roles were the
--      only block. No write policies are touched (service-role writers
--      only, since 20260807000000 item 3).
--   2. graded_card_sold_summaries + graded_card_sold_comps SELECT becomes
--      paid-tier-or-operator, mirroring the old BIN policies verbatim.
--      Anon is dropped from both (matches no policy -> zero rows; grants
--      stay, so the security_invoker card_price_history view keeps working
--      for anon/free — its graded_sold branch just returns no rows, which
--      also hides graded lines from PriceHistoryChart for free users at
--      the server). current_user_tier() stays EXECUTE-revoked from anon;
--      it is never evaluated for anon because no policy names anon.
--
-- Knock-on effects (accepted with the operator):
--   * Free users' graded collection holdings fall back to the raw-blend
--     "raw est." valuation in usePortfolioValuation.ts / portfolio-snapshot
--     — the Edge Function writer reads via service role and still values
--     graded holdings at grade prices; only the free UI degrades.
--   * Graded ALERT evaluation is unaffected (due_graded_sold_alerts() is
--     postgres-owned and alert creation was already paid-gated by the
--     alert-cap trigger).
--   * public-pages is unaffected (service-role reads, no graded surface).
--
-- Same-commit code changes this migration is the enforcement for:
-- market-comps-card-fetch free-403 removal, tierConfig.ts
-- tierAllowsGradedPrices() (replacing tierAllowsBinComps()), CardDetailPage
-- open BIN section + graded locked panel.
-- ---------------------------------------------------------------------------

begin;

-- 1) BIN reads: free product data (anon + authenticated) ----------------------

drop policy if exists market_rss_cards_select on public.market_rss_cards;
create policy market_rss_cards_select on public.market_rss_cards
  for select to anon, authenticated
  using (true);

drop policy if exists market_rss_active_observations_select on public.market_rss_active_observations;
create policy market_rss_active_observations_select on public.market_rss_active_observations
  for select to anon, authenticated
  using (true);

-- 2) Graded price data: paid tier or operator ---------------------------------

drop policy if exists "authenticated can select graded summaries" on public.graded_card_sold_summaries;
drop policy if exists graded_card_sold_summaries_select_paid on public.graded_card_sold_summaries;
create policy graded_card_sold_summaries_select_paid on public.graded_card_sold_summaries
  for select to authenticated
  using (
    (select public.current_user_tier()) <> 'free'
    or (select public.is_operator())
  );

drop policy if exists "authenticated can select graded comps" on public.graded_card_sold_comps;
drop policy if exists graded_card_sold_comps_select_paid on public.graded_card_sold_comps;
create policy graded_card_sold_comps_select_paid on public.graded_card_sold_comps
  for select to authenticated
  using (
    (select public.current_user_tier()) <> 'free'
    or (select public.is_operator())
  );

commit;
