-- 20261007000000_deal_selector_perf.sql
--
-- WHY
-- ---
-- market_comps_next_deal_cards (20261005000000) took ~4.1 s / 50,197 buffers on
-- prod to return 20 rows — measured 2026-08-01, dangerously close to the ~3 s
-- statement_timeout that bit the trickle selector (20261004000000), and this
-- runs every 12 min. EXPLAIN pinned the cost precisely:
--
--   the eligibility CTE did ~8,395 random heap lookups into pokemon_card_images
--   (one per priced sold comp) SOLELY to fetch tcgplayer_price_cents so
--   sold_comp_ratio_ok() could be evaluated — at ~0.4 ms/lookup on this slow
--   instance that alone was 3.3 s, and "Rows Removed by Filter: 0": the ratio
--   check refused nothing while costing the entire query budget.
--
-- WHAT
-- ----
-- Rewrite the body so pokemon_card_images is touched ~20 times, not ~8k:
--
--   1. Drop sold_comp_ratio_ok from the selector. It is a RENDER-time gate —
--      market_deal_finder re-applies it when /deals renders — so at worst the
--      crawl refreshes a few cards that will not surface as deals (currently
--      zero). The selector is now a deliberate SUPERSET of the view's sold-side
--      gate; that is fine for a crawl target, wrong only if used as the /deals
--      predicate (it is not).
--   2. Defer the pokemon_card_images join until AFTER order-by + limit, so the
--      display columns (name/set/number) are fetched for ~20 rows, not ~8k.
--   3. Replace the tcgplayer_price_cents >= 100 value gate (another pci read)
--      with r.low_value_excluded_at IS NULL on the refresh row already joined —
--      the maintained low-value flag (20260905000000), cheaper AND more correct
--      (it excluded 127 eligible-but-low-value cards the raw price gate missed).
--
-- Eligibility is therefore now: a priced, non-placeholder sold comp
-- (sample_size > 0, average_price_cents >= low_value_price_threshold_cents())
-- on a card that is not low-value-excluded. Measured after: ~1.3 s / 1,202
-- buffers (floored by two seq scans on this throttled instance; a partial index
-- on market_sold_comps is the follow-up if it trends up — deliberately NOT
-- added here, disk is the constraint and 42% selectivity makes it an uncertain
-- win). admin_deal_coverage is realigned to the SAME eligibility so the metric
-- measures exactly the universe the deal crawl targets.

-- 1. selector ----------------------------------------------------------------
create or replace function public.market_comps_next_deal_cards(p_limit int)
returns table (
  id uuid,
  name text,
  card_set text,
  card_number text,
  sort_ts timestamptz
)
language sql
stable
security invoker
set search_path = public
as $$
  with eligible as (
    -- Card-level: has ANY priced, non-placeholder sold comp. No pokemon_card_
    -- images join — sold_comp_ratio_ok is dropped (the view re-applies it) so
    -- tcgplayer_price_cents is not needed here.
    select distinct pokemon_card_image_id as card_id
    from public.market_sold_comps
    where sample_size > 0
      and average_price_cents is not null
      and average_price_cents >= public.low_value_price_threshold_cents()
  ),
  top_stale as (
    -- Stalest BIN first over the eligible set, minus low-value-excluded cards.
    -- Dueness (next_active_refresh_at) is deliberately ignored — see
    -- 20261005000000. LIMIT applied here so the pci join below is ~20 rows.
    select e.card_id, r.last_active_ingest_at
    from eligible e
    join public.pokemon_card_market_refresh r
      on r.pokemon_card_image_id = e.card_id
    where r.low_value_excluded_at is null
    order by r.last_active_ingest_at asc nulls first, e.card_id asc
    limit greatest(1, least(coalesce(p_limit, 1), 100))
  )
  select
    p.id,
    p.name,
    p.card_set,
    p.card_number,
    coalesce(t.last_active_ingest_at, 'epoch'::timestamptz) as sort_ts
  from top_stale t
  join public.pokemon_card_images p on p.id = t.card_id
  order by t.last_active_ingest_at asc nulls first, t.card_id asc;
$$;

comment on function public.market_comps_next_deal_cards(int) is
  'Deal-priority BIN crawl selector: cards with a priced, non-placeholder sold '
  'comp (sample_size>0, >= low_value_price_threshold_cents()) that are not low-'
  'value-excluded, ordered stalest-BIN-first, ignoring next_active_refresh_at '
  'dueness. A deliberate SUPERSET of market_deal_finder''s sold-side gate '
  '(sold_comp_ratio_ok dropped — it is a render-time gate the view re-applies, '
  'and it refused zero rows while costing 3.3 s of pci lookups). Backs market-'
  'comps-ingest {"order":"deal"}. Perf rewrite — see 20261007000000.';

revoke execute on function public.market_comps_next_deal_cards(int)
  from public, anon, authenticated;
grant execute on function public.market_comps_next_deal_cards(int) to service_role;

-- 2. coverage view (realigned to the selector's eligibility) ------------------
-- Same simplified eligibility as the selector, so the metric measures exactly
-- the universe the deal crawl is responsible for. NO join to pokemon_card_
-- images (ratio_ok gone); low_value_excluded_at comes from the refresh row.
create or replace view public.admin_deal_coverage
with (security_invoker = true) as
select
  count(*)                                        as eligible_cards,
  count(*) filter (where bin_fresh)               as bin_fresh_cards,
  round(100.0 * count(*) filter (where bin_fresh)
        / nullif(count(*), 0), 1)                 as coverage_pct
from (
  select
    e.card_id,
    exists (
      select 1
        from public.market_rss_cards r2
       where r2.pokemon_card_image_id = e.card_id
         and r2.updated_at >= now() - public.deal_finder_max_bin_age()
    ) as bin_fresh
  from (
    -- Mirrors market_comps_next_deal_cards' eligibility (20261007000000).
    -- Keep the two in sync. A deliberate superset of market_deal_finder
    -- (sold_comp_ratio_ok applied at render, not here).
    select distinct s.pokemon_card_image_id as card_id
      from public.market_sold_comps s
      join public.pokemon_card_market_refresh r
        on r.pokemon_card_image_id = s.pokemon_card_image_id
     where s.sample_size > 0
       and s.average_price_cents is not null
       and s.average_price_cents >= public.low_value_price_threshold_cents()
       and r.low_value_excluded_at is null
  ) e
) t
where (select public.is_operator());

comment on view public.admin_deal_coverage is
  'Operator-gated deal-crawl coverage: eligible_cards = the universe market_'
  'comps_next_deal_cards targets (priced non-placeholder sold comp, not low-'
  'value-excluded), bin_fresh_cards = those with a BIN row inside deal_finder_'
  'max_bin_age(), coverage_pct = the ratio. A superset of market_deal_finder '
  '(ratio_ok applied at render). Backs the digest''s deal_coverage_pct metric '
  '— see 20261006000000 / 20261007000000.';

revoke all on public.admin_deal_coverage from public, anon;
grant select on public.admin_deal_coverage to authenticated, service_role;
