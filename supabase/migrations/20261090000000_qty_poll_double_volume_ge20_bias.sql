-- 20261090000000_qty_poll_double_volume_ge20_bias.sql
--
-- Workstream sold-source-corroboration, Part 2 Step B (operator-approved
-- 2026-12-01): grow first-party observed sales (qty_delta) on >= $20 cards,
-- where PriceCharting is weakest (median PC/TCG ratio 0.81 at $20-100, 0.73 at
-- $100-500, 0.60 at $500+), so PriceCharting and TCGplayer accuracy can be
-- measured against real sales by price band. Target: >= 300 distinct >= $20
-- cards with an observed sale per 30 d (prod 2026-12-01: 44).
--
-- LANDING GATE: before applying this migration the operator reads eBay's real
-- buy-API usage (GET https://api.ebay.com/developer/analytics/v1_beta/rate_limit/?api_context=buy,
-- client-credentials token, prod app keys). This doubles getItem spend from
-- ~360 to ~720 calls/day; the buy.browse quota is 5,000/24 h and current total
-- use is only ESTIMATED (~3,000-3,400/day), never re-read since 2026-09-28.
--
-- Three changes. Nothing here touches secrets, the Edge function, or the
-- invariant that market-observed-qty-poll is the only writer of
-- market_observed_sales (qty_delta only — disappearance inference stays
-- deleted, docs/decisions/DISAPPEARANCE_DETECTION_REMOVAL.md).
--
-- ---------------------------------------------------------------------------
-- 1. Budget cap 400 -> 800 getItem calls/day
-- ---------------------------------------------------------------------------
-- consume_browse_getitem_call() does NOT read the column default: each new
-- day's row copies daily_cap from the most recent PRIOR row (the literal 400
-- is only the empty-table fallback). So raising the cap means raising today's
-- row (and any future-dated row); tomorrow then inherits it. The column
-- default and the cold-start literal are raised too so all three agree.
-- Prod 2026-12-01: 360/400 used per day for the last 3 days (6 ticks x 60).
--
-- ---------------------------------------------------------------------------
-- 2. Cadence 6x/day -> 12x/day ('15 */2 * * *')
-- ---------------------------------------------------------------------------
-- Batch size is unchanged: MARKET_OBSERVED_QTY_BATCH = 60 on prod (set
-- 2026-08-10 per docs/OPERATIONS.md; consistent with the measured 360/day =
-- 6 x 60 — the secret value itself is not readable from here). 12 x 60 = 720
-- worst case, 80 under the new cap.
-- Minute :15 on EVEN hours: :15 sits between the sold worker's */10 ticks and
-- the :05/:20/:35/:50 sold tranches, and even hours avoid the one heavy
-- collision the odd-hour alternative would add — market-rss-observations-prune
-- (15 1 * * *) deletes from the very table the first-look tiers scan. A tick
-- runs ~1-2 min (60 calls x 0.5 s spacing + latency, 100 s time budget), so
-- 00:15/06:15 finish before tcgcsv-catalog-ingest starts at :20.
--
-- ---------------------------------------------------------------------------
-- 3. Target selection: bias toward >= $20 and vintage
-- ---------------------------------------------------------------------------
-- Restated from 20260930010000 (the latest definition; prod's prosrc md5 was
-- verified identical to it 2026-12-01). KEPT unchanged: signature, the 60%
-- revisit budget, Tier R eligibility (seeded within 14 d, >= 12 h since the
-- last reading, not in market_listing_qty_ended), never re-seeding a listing
-- Tier R owns, the Tier 1/2 newest-set/hot ordering, and the Tier 3 >= $3
-- filler. "Card price" everywhere = tcgplayer_primary_price_cents(
-- prices_by_finish, tcgplayer_price_cents, listing card_type) — the per-finish
-- TCG price the rest of the sold-source work uses.
--
-- Measured on prod 2026-12-01 (last 30 d, qty_delta sales / revisits):
--     <$5  199/4,037 (4.9%)   $5-20 115/598 (19%)   $20-100 69/375 (18%)
--     $100-500 26/155 (17%)   $500+ 11/137 (8%)
-- (handoff's per-revisit figures, a different denominator: 9/28/29/26/16%).
-- Either way >= $20 yields 3-4x what <$5 does per call, so biasing toward it
-- costs little or no total yield — it moves calls off <$5 bulk.
--
-- Tier R (revisits, 60% of p_limit — unchanged):
--   * HALF of the revisit slots are reserved for listings whose card is
--     >= $20, oldest-reading-first within them. The rest are filled exactly as
--     before (oldest-reading-first over the whole pool). An unfilled
--     reservation falls through to the general order — no slot is wasted.
--     Prod pool: 4,431 eligible, 705 >= $20, 13 vintage >= $20 — so the
--     reservation fills today and its pool grows as the first-look change
--     below seeds >= $20 listings.
--
-- First look (the remaining ~40%). DEVIATION from "add a >= $20 tier AFTER
-- Tier 1/2": measured on prod, Tier 1/2 (newest-5-set + Hot 24) consumes
-- 100% of first-look slots — 144/144 seeds/day for each of the last 7 full
-- days, with 2,875 unseeded Tier 1/2 listings queued. Tier 3 has not been
-- reached since 20260930010000; a >= $20 tier placed after Tier 1/2 would
-- likewise never run. So Tier 1/2 gets a reserved SHARE instead of first
-- claim on everything:
--   F1  Tier 1/2 reserve: ceil(25%) of first-look slots (6 of 24 at limit 60
--       -> 72 seeds/day at 12 ticks, half of today's 144). Same ordering as
--       before (newest desc, hot desc, item id). Kept because launch-week
--       volatility is why the poll prioritised newest sets (20260813000000);
--       cut because 42% of that pool is < $5 (yield ~5%).
--   F2  >= $20 vintage reserve (set_release_date < 2010-01-01): ceil(30%) of
--       the remaining first-look slots (6 of 18 at limit 60). Vintage is
--       PriceCharting's weakest segment and has 2,692 unseeded >= $20 cards in
--       the 7-day BIN window vs 13 in the revisit pool.
--   F3  >= $20 (any era, incl. newest/hot >= $20): every remaining slot.
--       F2+F3 order spreads across CARDS, not listings: by how many listings
--       the card would have under watch after this pick (a live seeded
--       listing counts as one), so every unwatched card gets a listing before
--       any card gets a second. The success metric counts distinct cards, and today's
--       >= $20 sales (106 in 30 d) are concentrated on 44 cards.
--   F4  Tier 1/2 remainder (only reached if >= $20 supply runs dry).
--   F5  Tier 3 broad >= $3 filler, unchanged predicate.
-- Each step's unused reservation falls through to the next step.
--
-- Cost: the first-look half now evaluates one candidate pool over the 7-day
-- market_rss_active_observations window (~92k rows, ~69k listings on prod)
-- instead of only the Tier 1/2 slice. The per-finish price function runs once
-- per distinct (card, finish) — ~18k — not per row. Prod EXPLAIN (no ANALYZE,
-- 2026-12-01): first look total cost ~30k (index scan of the 7-day window via
-- idx_market_rss_active_obs_ebay_item merge-anti-joined to the qty index;
-- hot-mover and seeded-card checks are hashed subplans — the first draft's
-- correlated EXISTS over the seeded CTE cost ~262k); Tier R ~2.8k. A
-- prod-scale synthetic local run (32k cards, 92k observations, 30k qty
-- readings) took 0.6-0.9 s. The function keeps its 30 s statement_timeout.

-- ---------------------------------------------------------------------------
-- 1. Budget
-- ---------------------------------------------------------------------------
alter table public.browse_getitem_budget alter column daily_cap set default 800;

-- Today's row (create it if no call has landed yet today, else the first call
-- would copy yesterday's 400 forward) plus any future-dated row. greatest()
-- so an operator's manual higher cap is never lowered.
insert into public.browse_getitem_budget (day_utc, calls_used, daily_cap)
values ((now() at time zone 'utc')::date, 0, 800)
on conflict (day_utc) do update
  set daily_cap = greatest(public.browse_getitem_budget.daily_cap, 800);

update public.browse_getitem_budget
   set daily_cap = 800
 where day_utc > (now() at time zone 'utc')::date
   and daily_cap < 800;

-- Body identical to 20260610160000 except the empty-table fallback 400 -> 800.
create or replace function public.consume_browse_getitem_call(p_n int default 1)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_day date := (now() at time zone 'utc')::date;
  v_row public.browse_getitem_budget%rowtype;
begin
  insert into public.browse_getitem_budget (day_utc, calls_used, daily_cap)
  select
    v_day,
    0,
    coalesce((select daily_cap from public.browse_getitem_budget where day_utc < v_day order by day_utc desc limit 1), 800)
  on conflict (day_utc) do nothing;

  select * into v_row
  from public.browse_getitem_budget
  where day_utc = v_day
  for update;

  if v_row.calls_used + p_n > v_row.daily_cap then
    return false;
  end if;

  update public.browse_getitem_budget
    set calls_used = calls_used + p_n
    where day_utc = v_day;

  return true;
end;
$$;

-- Invariant #9: re-assert the cron/worker-only posture (20260822000000).
revoke execute on function public.consume_browse_getitem_call(int) from public, anon, authenticated;
grant  execute on function public.consume_browse_getitem_call(int) to service_role;

-- ---------------------------------------------------------------------------
-- 2. Cadence
-- ---------------------------------------------------------------------------
select cron.unschedule('market-observed-qty-poll');
select cron.schedule(
  'market-observed-qty-poll',
  '15 */2 * * *',
  $$ select private.cron_post('/market-observed-qty-poll', '{}'::jsonb, 'market-observed-qty-poll') $$
);

-- ---------------------------------------------------------------------------
-- 3. Target selection
-- ---------------------------------------------------------------------------
-- Signature deliberately unchanged (p_limit int default 40): a second
-- defaulted parameter would create an overload and make the Edge function's
-- one-arg .rpc() ambiguous (20260916000000). All shares are constants here.
create or replace function public.market_observed_qty_poll_targets(p_limit int default 40)
returns table (
  ebay_item_id          text,
  pokemon_card_image_id uuid,
  card_type             public.market_rss_card_type,
  price_cents           int
)
language plpgsql
stable
security definer
set search_path = public
set statement_timeout = '30s'
as $$
declare
  -- Shares (percent). See the migration header for the measured yields.
  c_revisit_pct    constant int  := 60;   -- unchanged since 20260916000000
  c_rev_hi_pct     constant int  := 50;   -- of revisit slots, card >= $20
  c_t12_pct        constant int  := 25;   -- of first-look slots, newest/hot
  c_vint_pct       constant int  := 30;   -- of the >= $20 first-look slots
  c_hi_cents       constant int  := 2000; -- ">= $20"
  c_vintage_before constant date := date '2010-01-01';

  v_newest    text[];
  v_revisit   int;
  v_rev_hi    int;
  v_got       int;
  v_remaining int;
  v_t12       int;
  v_vint      int;
begin
  select coalesce(array_agg(card_set), '{}')
    into v_newest
  from public.newest_release_card_sets(5);

  v_revisit := greatest(1, (p_limit * c_revisit_pct) / 100);
  v_rev_hi  := (v_revisit * c_rev_hi_pct) / 100;

  -- ---------------------------------------------------------------------
  -- Tier R: revisit already-seeded listings — the only tier that can emit a
  -- qty_delta (it needs a prior reading). Eligibility unchanged from
  -- 20260930010000: seeded within 14 d, >= 12 h since the last reading, not
  -- known-ended. Do NOT reintroduce the BIN-crawl liveness check or the
  -- multi-quantity-first sort (see 20260930010000's header).
  --
  -- Ordering: the oldest v_rev_hi listings whose card is >= $20 first, then
  -- everything else oldest-reading-first. A short >= $20 pool simply leaves
  -- those slots to the general order.
  -- ---------------------------------------------------------------------
  return query
  with latest as (
    select distinct on (q.ebay_item_id)
      q.ebay_item_id,
      q.pokemon_card_image_id,
      q.card_type,
      q.price_cents,
      q.observed_at
    from public.market_listing_qty_observations q
    where q.observed_at > now() - interval '14 days'
    order by q.ebay_item_id, q.observed_at desc
  ),
  elig as (
    select l.ebay_item_id,
           l.pokemon_card_image_id,
           l.card_type,
           l.price_cents,
           l.observed_at,
           coalesce(public.tcgplayer_primary_price_cents(
             pci.tcgplayer_prices_by_finish, pci.tcgplayer_price_cents, l.card_type::text), 0)
             >= c_hi_cents as is_hi
    from latest l
    left join public.pokemon_card_images pci on pci.id = l.pokemon_card_image_id
    where l.observed_at < now() - interval '12 hours'
      and not exists (
        select 1
        from public.market_listing_qty_ended e
        where e.ebay_item_id = l.ebay_item_id
      )
  ),
  ranked as (
    select el.ebay_item_id, el.pokemon_card_image_id, el.card_type,
           el.price_cents, el.observed_at, el.is_hi,
           row_number() over (partition by el.is_hi
                              order by el.observed_at, el.ebay_item_id) as rn
    from elig el
  )
  select r.ebay_item_id, r.pokemon_card_image_id, r.card_type, r.price_cents
  from ranked r
  order by (r.is_hi and r.rn <= v_rev_hi) desc, r.observed_at asc, r.ebay_item_id
  limit v_revisit;

  get diagnostics v_got = row_count;
  v_remaining := p_limit - v_got;
  if v_remaining <= 0 then
    return;
  end if;

  -- ---------------------------------------------------------------------
  -- First look: F1 Tier 1/2 reserve -> F2 >= $20 vintage reserve -> F3 >= $20
  -- -> F4 Tier 1/2 remainder -> F5 Tier 3 (>= $3). Each step's budget is
  -- whatever the earlier steps left, so unused reservations fall through.
  -- ---------------------------------------------------------------------
  v_t12  := (v_remaining * c_t12_pct + 99) / 100;
  v_vint := ((v_remaining - v_t12) * c_vint_pct + 99) / 100;

  return query
  with seeded_cards as materialized (
    -- Cards that already have a live seeded listing (F2/F3 breadth key).
    select distinct q.pokemon_card_image_id as card_id
    from public.market_listing_qty_observations q
    where q.observed_at > now() - interval '14 days'
  ),
  obs as materialized (
    select distinct on (o.ebay_item_id)
      o.ebay_item_id         as item_id,
      o.pokemon_card_image_id as card_id,
      o.card_type            as ctype,
      o.price_cents          as cents
    from public.market_rss_active_observations o
    where o.ebay_item_id is not null
      and o.observed_at > now() - interval '7 days'
      -- Never re-seed something Tier R owns.
      and not exists (
        select 1
        from public.market_listing_qty_observations q
        where q.ebay_item_id = o.ebay_item_id
      )
    order by o.ebay_item_id, o.observed_at desc
  ),
  card_finish as materialized (
    -- Per-finish price + flags once per distinct (card, finish), not per row.
    select cf.card_id,
           cf.ctype,
           (pci.card_set = any (v_newest))                       as is_newest,
           cf.card_id in (select hm.pokemon_card_image_id
                             from public.dashboard_hot_movers hm)  as is_hot,
           coalesce(pci.tcgplayer_price_cents, 0) >= 300          as is_broad,
           coalesce(public.tcgplayer_primary_price_cents(
             pci.tcgplayer_prices_by_finish, pci.tcgplayer_price_cents, cf.ctype::text), 0)
             >= c_hi_cents                                        as is_hi,
           coalesce(pci.set_release_date < c_vintage_before, false) as is_vint,
           cf.card_id in (select s.card_id from seeded_cards s) as card_seeded
    from (select distinct ob.card_id, ob.ctype from obs ob) cf
    join public.pokemon_card_images pci on pci.id = cf.card_id
  ),
  pool as materialized (
    select ob.item_id, ob.card_id, ob.ctype, ob.cents,
           f.is_newest, f.is_hot, f.is_broad, f.is_hi, f.is_vint, f.card_seeded,
           row_number() over (partition by ob.card_id order by ob.item_id) as card_rn
    from obs ob
    join card_finish f on f.card_id = ob.card_id and f.ctype = ob.ctype
    where f.is_newest or f.is_hot or f.is_broad or f.is_hi
  ),
  f1 as (
    select p.item_id,
           row_number() over (order by p.is_newest desc, p.is_hot desc, p.item_id) as ord
    from pool p
    where p.is_newest or p.is_hot
    order by p.is_newest desc, p.is_hot desc, p.item_id
    limit v_t12
  ),
  f2 as (
    select p.item_id,
           row_number() over (order by p.card_rn + p.card_seeded::int, p.card_seeded, p.item_id) as ord
    from pool p
    where p.is_hi and p.is_vint
      and not exists (select 1 from f1 x where x.item_id = p.item_id)
    order by p.card_rn + p.card_seeded::int, p.card_seeded, p.item_id
    limit v_vint
  ),
  f3 as (
    select p.item_id,
           row_number() over (order by p.card_rn + p.card_seeded::int, p.card_seeded, p.item_id) as ord
    from pool p
    where p.is_hi
      and not exists (select 1 from f1 x where x.item_id = p.item_id)
      and not exists (select 1 from f2 x where x.item_id = p.item_id)
    order by p.card_rn + p.card_seeded::int, p.card_seeded, p.item_id
    limit greatest(0, v_remaining
                      - (select count(*) from f1)
                      - (select count(*) from f2))
  ),
  f4 as (
    select p.item_id,
           row_number() over (order by p.is_newest desc, p.is_hot desc, p.item_id) as ord
    from pool p
    where (p.is_newest or p.is_hot)
      and not exists (select 1 from f1 x where x.item_id = p.item_id)
      and not exists (select 1 from f2 x where x.item_id = p.item_id)
      and not exists (select 1 from f3 x where x.item_id = p.item_id)
    order by p.is_newest desc, p.is_hot desc, p.item_id
    limit greatest(0, v_remaining
                      - (select count(*) from f1)
                      - (select count(*) from f2)
                      - (select count(*) from f3))
  ),
  f5 as (
    -- Tier 3, predicate unchanged: >= $3 legacy price, not newest, not hot.
    select p.item_id,
           row_number() over (order by p.item_id) as ord
    from pool p
    where p.is_broad and not p.is_newest and not p.is_hot
      and not exists (select 1 from f2 x where x.item_id = p.item_id)
      and not exists (select 1 from f3 x where x.item_id = p.item_id)
    order by p.item_id
    limit greatest(0, v_remaining
                      - (select count(*) from f1)
                      - (select count(*) from f2)
                      - (select count(*) from f3)
                      - (select count(*) from f4))
  ),
  picked as (
    select 1 as step, f1.item_id, f1.ord from f1
    union all select 2, f2.item_id, f2.ord from f2
    union all select 3, f3.item_id, f3.ord from f3
    union all select 4, f4.item_id, f4.ord from f4
    union all select 5, f5.item_id, f5.ord from f5
  )
  select p.item_id, p.card_id, p.ctype, p.cents
  from picked k
  join pool p on p.item_id = k.item_id
  order by k.step, k.ord;
end;
$$;

comment on function public.market_observed_qty_poll_targets(int) is
  'Targets for market-observed-qty-poll (20261090000000). 60% of p_limit '
  'revisits already-seeded listings (>= 12 h since last reading, not '
  'known-ended, seeded within 14 d) — half of those slots reserved for cards '
  'whose per-finish TCG price is >= $20, the rest oldest-reading-first. The '
  'remainder is first-look: ceil(25%) newest-set/Hot-24 -> ceil(30%) of the '
  'rest >= $20 vintage (set_release_date < 2010) -> >= $20 (spread across '
  'cards, unseeded cards first) -> newest/hot remainder -> broad >= $3. Unused '
  'reservations fall through. A qty_delta needs a prior reading, so only the '
  'revisit tier produces ground truth; first-look seeds it.';

-- Invariant #9: internal cron/worker-only definer function, not a client surface.
revoke execute on function public.market_observed_qty_poll_targets(int) from public, anon, authenticated;
grant  execute on function public.market_observed_qty_poll_targets(int) to service_role;
