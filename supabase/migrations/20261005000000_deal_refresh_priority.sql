-- 20261005000000_deal_refresh_priority.sql
--
-- WHY
-- ---
-- /deals draws on only ~23% of the catalog, and — measured 2026-07-31 — on just
-- 40% of the cards that could EVER be a deal. A card can appear in
-- market_deal_finder only if it has a priced, non-placeholder sold comp
-- (sample_size > 0, >= low_value_price_threshold_cents(), passing
-- sold_comp_ratio_ok). That "deal-eligible" universe is 7,942 cards. Of them
-- only 3,184 (40%) had a BIN row inside deal_finder_max_bin_age() (14 d); 4,758
-- were stale or never crawled.
--
-- The cause is NOT throughput. The BIN crawl refreshes ~617 cards/day, and
-- keeping all 7,942 eligible cards inside the 14 d window needs only
-- 7,942/14 ~= 567/day. The crawl has the budget; it spends ~74% of it on cards
-- that can never be a deal. Two mechanics strand the eligible ones:
--
--   1. refresh_tier is assigned purely by PRICE MOVEMENT (20260429120000):
--      barely-moving cards fall to 'cold' = a 30-day refresh interval
--      (market_refresh.ts TIER_DAYS_ACTIVE). Most deal-eligible cards are not
--      volatile, so they sit in cold: crawled once, in-window for 14 d, then
--      NOT due again until day 30 — out of /deals for 16 of every 30 days.
--   2. The due-set is ~17,600 deep against 617/day drained (~28-day drain), and
--      market_comps_next_cards sorts cold LAST, so an eligible cold card waits
--      weeks behind the broad backlog even when selection is stale-first.
--
-- Selection priority alone cannot fix (1) — you cannot select a card that is
-- not due — and (2) means the broad queue starves exactly the cards /deals
-- needs. So this adds a SEPARATE, bounded drain over just the eligible set that
-- ignores next_active_refresh_at dueness entirely and always takes the stalest-
-- BIN eligible cards. It cycles the 7,942-card universe every ~11-14 days
-- independent of tier, concentrating ingest on cards that can actually surface
-- a deal. Projected /deals coverage of its relevant universe: 40% -> ~100%.
--
-- WHAT
-- ----
--   1. market_comps_next_deal_cards(p_limit) — a sibling of market_comps_next_
--      cards restricted to deal-eligible cards, ordered stalest-BIN-first
--      (last_active_ingest_at NULLS FIRST). It starts FROM the small side
--      (market_sold_comps, ~14k rows -> ~8k distinct eligible) so the sort
--      input is ~8k rows, never the 30k due-set — no statement-timeout risk,
--      and it never touches idx_pcmr_crawl_order. It does NOT filter on
--      next_active_refresh_at: dueness is the mechanic that strands cold
--      eligible cards, so the deal drain deliberately bypasses it.
--   2. A new pg_cron job market-comps-deal-refresh posting {"order":"deal"} to
--      market-comps-ingest every 12 min (~720 cards/day -> full eligible
--      universe every ~11 days, comfortably inside the 14 d window).
--   3. The broad trickle (market-comps-ingest-trickle) drops from */10 to */20.
--      Broad/non-deal coverage is low-stakes — those cards have no sold comp,
--      are demand-fetched on card-detail view, and get the weekly orchestrator's
--      Sunday sweep — so its budget funds the deal job and keeps net BIN write
--      volume (the free-tier disk driver) to ~1.75x rather than ~2.2x.
--
-- The eligibility predicate MIRRORS market_deal_finder's sold-side gate exactly
-- (20260920000000 as amended by 20260930000000). If that view's predicate
-- changes, change this too — a deal job crawling cards the view rejects wastes
-- eBay/disk budget; one rejecting cards the view accepts reopens the gap.
--
-- The eligibility check is evaluated LIVE at selection time on purpose (no
-- materialized flag, no trigger). Eligibility depends on both market_sold_comps
-- AND tcgplayer_price_cents (via sold_comp_ratio_ok), so a materialized flag
-- would need maintenance on two vectors including a nightly bulk price update;
-- a live join over ~14k sold-comp rows is cheap and always exactly current.

-- 1. -------------------------------------------------------------------------
-- SECURITY INVOKER like its sibling market_comps_next_cards: the only caller is
-- market-comps-ingest via the service client (service_role bypasses RLS), and
-- the underlying tables are already anon-readable catalog/market data, so no
-- definer escalation is warranted (invariant #9 applies to DEFINER functions;
-- this is INVOKER and does not trip the security advisor).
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
    -- Card-level: eligible if ANY finish carries a deal-usable sold comp.
    -- Mirrors market_deal_finder's sold-side gate (sample_size > 0, priced
    -- >= threshold, passes the ratio guard). The BIN/sold ratio band [0.25,0.80]
    -- is NOT applied here — it can only be known after the BIN crawl, and its
    -- job is to filter the view's OUTPUT, not the crawl's INPUT.
    select distinct s.pokemon_card_image_id as card_id
    from public.market_sold_comps s
    join public.pokemon_card_images pci
      on pci.id = s.pokemon_card_image_id
    where s.sample_size > 0
      and s.average_price_cents is not null
      and s.average_price_cents >= public.low_value_price_threshold_cents()
      and public.sold_comp_ratio_ok(s.average_price_cents, pci.tcgplayer_price_cents)
  )
  select
    p.id,
    p.name,
    p.card_set,
    p.card_number,
    coalesce(r.last_active_ingest_at, 'epoch'::timestamptz) as sort_ts
  from eligible e
  join public.pokemon_card_images p
    on p.id = e.card_id
  join public.pokemon_card_market_refresh r
    on r.pokemon_card_image_id = p.id
  -- Same value gate as market_comps_next_cards: skip sub-$1 cards the broad
  -- crawl also skips (low-value exclusion by price).
  where (p.tcgplayer_price_cents >= 100 or p.tcgplayer_price_cents is null)
  -- Stalest BIN first; never-crawled (null) first. No next_active_refresh_at
  -- filter — see header. Freshly-crawled cards sort to the back on their own.
  order by r.last_active_ingest_at asc nulls first, p.id asc
  limit greatest(1, least(coalesce(p_limit, 1), 100));
$$;

comment on function public.market_comps_next_deal_cards(int) is
  'Deal-priority BIN crawl selector: deal-eligible cards (mirrors market_deal_'
  'finder''s sold-side gate) ordered stalest-BIN-first, ignoring '
  'next_active_refresh_at dueness so cold-tier eligible cards are not stranded '
  'outside the 14 d deal window. Backs market-comps-ingest {"order":"deal"} — '
  'see 20261005000000.';

-- service_role is the only caller (market-comps-ingest uses the service client).
-- Lock EXECUTE down to it: this is a crawl-internal selector with no client
-- surface, so revoke Postgres's default EXECUTE-to-PUBLIC (invariant #9's intent
-- for internal functions — market_comps_next_cards omitted this, but there is no
-- reason to leave a crawl selector callable via /rpc by anon/authenticated).
revoke execute on function public.market_comps_next_deal_cards(int)
  from public, anon, authenticated;
grant execute on function public.market_comps_next_deal_cards(int) to service_role;

-- 2. -------------------------------------------------------------------------
-- Dedicated deal-refresh job: ~720 cards/day -> the 7,942-card eligible
-- universe every ~11 days.
select cron.schedule(
  'market-comps-deal-refresh',
  '*/12 * * * *',
  $$ select private.cron_post('/market-comps-ingest', '{"order":"deal"}'::jsonb,
                              'market-comps-deal-refresh') $$
);

-- 3. -------------------------------------------------------------------------
-- Trim the broad trickle to fund the deal job and hold net BIN write volume
-- down. Same jobname -> cron.schedule updates it in place.
select cron.schedule(
  'market-comps-ingest-trickle',
  '*/20 * * * *',
  $$ select private.cron_post('/market-comps-ingest', '{}'::jsonb,
                              'market-comps-ingest-trickle') $$
);
