-- ---------------------------------------------------------------------------
-- Phase 3 of SOLD_COMPS_RELIABILITY_PLAN.md — proprietary observed-sales
-- inference from our own Browse BIN observation log.
--
-- Two detection methods feed market_observed_sales (kept permanently —
-- this accumulating dataset is the product's moat):
--
--   qty_delta      — Browse getItem estimatedSoldQuantity increased between
--                    polls of a multi-quantity listing. A real sale at a real
--                    price. confidence = 1.0.
--   disappearance  — a single-quantity listing observed in a previous BIN
--                    ingest pass is gone from the latest pass. Probabilistic
--                    (delisting and search-ranking churn also remove items),
--                    scored 0.5–0.9.
-- ---------------------------------------------------------------------------

create table public.market_observed_sales (
  id                    uuid primary key default gen_random_uuid(),
  pokemon_card_image_id uuid not null references public.pokemon_card_images (id) on delete cascade,
  card_type             public.market_rss_card_type not null,
  ebay_item_id          text not null,
  price_cents           int  not null check (price_cents > 0),
  quantity              int  not null default 1 check (quantity > 0),
  method                text not null check (method in ('qty_delta', 'disappearance')),
  confidence            numeric(3, 2) not null default 1.00
                          check (confidence > 0 and confidence <= 1),
  /** Approximate sale time (latest pass time / poll time). */
  observed_at           timestamptz not null,
  detected_at           timestamptz not null default now()
);

create index idx_market_observed_sales_card
  on public.market_observed_sales (pokemon_card_image_id, card_type, observed_at desc);

-- One disappearance event per listing, ever (it can only vanish once).
create unique index uq_market_observed_sales_disappearance
  on public.market_observed_sales (ebay_item_id)
  where method = 'disappearance';

alter table public.market_observed_sales enable row level security;
create policy "service_role full access" on public.market_observed_sales
  using (auth.role() = 'service_role');
create policy "authenticated read" on public.market_observed_sales
  for select using (auth.role() = 'authenticated');
grant all    on public.market_observed_sales to service_role;
grant select on public.market_observed_sales to authenticated;

-- ---------------------------------------------------------------------------
-- market_listing_qty_observations — estimatedSoldQuantity time series per
-- listing, written by the market-observed-qty-poll Edge Function. Pruned to
-- 90 days (events derived from it live forever in market_observed_sales).
-- ---------------------------------------------------------------------------
create table public.market_listing_qty_observations (
  id                    uuid primary key default gen_random_uuid(),
  ebay_item_id          text not null,
  pokemon_card_image_id uuid not null references public.pokemon_card_images (id) on delete cascade,
  card_type             public.market_rss_card_type not null,
  price_cents           int,
  sold_quantity         int not null check (sold_quantity >= 0),
  available_quantity    int,
  observed_at           timestamptz not null default now()
);

create index idx_market_listing_qty_obs_item
  on public.market_listing_qty_observations (ebay_item_id, observed_at desc);

alter table public.market_listing_qty_observations enable row level security;
create policy "service_role full access" on public.market_listing_qty_observations
  using (auth.role() = 'service_role');
create policy "authenticated read" on public.market_listing_qty_observations
  for select using (auth.role() = 'authenticated');
grant all    on public.market_listing_qty_observations to service_role;
grant select on public.market_listing_qty_observations to authenticated;

-- ---------------------------------------------------------------------------
-- browse_getitem_budget — daily cap on Browse getItem polling calls so the
-- qty poller can never starve the BIN crawl / card-detail fetches that share
-- the eBay app's Browse quota.
-- ---------------------------------------------------------------------------
create table public.browse_getitem_budget (
  day_utc    date primary key,
  calls_used int  not null default 0,
  daily_cap  int  not null default 400
);

alter table public.browse_getitem_budget enable row level security;
create policy "service_role full access" on public.browse_getitem_budget
  using (auth.role() = 'service_role');
create policy "authenticated read" on public.browse_getitem_budget
  for select using (auth.role() = 'authenticated');
grant all    on public.browse_getitem_budget to service_role;
grant select on public.browse_getitem_budget to authenticated;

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
    coalesce((select daily_cap from public.browse_getitem_budget where day_utc < v_day order by day_utc desc limit 1), 400)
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

grant execute on function public.consume_browse_getitem_call(int) to service_role;

-- ---------------------------------------------------------------------------
-- market_observed_detect_disappearances() → int
--
-- For each (card, finish) with at least two BIN observation passes, items
-- present in the previous pass but absent from the latest pass are probable
-- sales. Guards against the two main false-positive sources:
--   * search-result truncation / ranking churn → require the latest pass to
--     be small (< 20 items) for the +0.1 bonus; base confidence stays modest
--   * junk listings → price must be 0.25×–3× the reference price
--     (card's TCGplayer price, else the previous pass median)
--
-- confidence = 0.5 base
--            + 0.2 when the item was observed in >= 2 passes
--            + 0.1 when priced <= 1.25× reference (well-priced items sell)
--            + 0.1 when the latest pass holds < 20 items (no truncation)
-- Runs every 30 min via pg_cron (pure SQL over existing observations).
-- ---------------------------------------------------------------------------
create or replace function public.market_observed_detect_disappearances()
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  v_inserted int := 0;
begin
  -- A "pass" is one BIN ingest of a (card, finish): rows land within seconds
  -- of each other, while passes are >= 10 minutes apart. A 2-minute window
  -- anchored at the newest observation therefore captures exactly one pass.
  with pairs as (
    select distinct pokemon_card_image_id, card_type
    from public.market_rss_active_observations
  ),
  latest as (
    select o.pokemon_card_image_id, o.card_type, max(o.observed_at) as latest_obs
    from public.market_rss_active_observations o
    join pairs p
      on p.pokemon_card_image_id = o.pokemon_card_image_id
     and p.card_type = o.card_type
    group by o.pokemon_card_image_id, o.card_type
  ),
  prev as (
    select l.pokemon_card_image_id, l.card_type, l.latest_obs,
           max(o.observed_at) as prev_obs
    from latest l
    join public.market_rss_active_observations o
      on o.pokemon_card_image_id = l.pokemon_card_image_id
     and o.card_type = l.card_type
     and o.observed_at < l.latest_obs - interval '2 minutes'
    group by l.pokemon_card_image_id, l.card_type, l.latest_obs
  ),
  eligible as (
    select *
    from prev
    -- Stale gaps mean the card stopped being crawled; absence proves nothing.
    where latest_obs - prev_obs < interval '14 days'
  ),
  latest_counts as (
    select e.pokemon_card_image_id, e.card_type, count(*) as latest_n
    from eligible e
    join public.market_rss_active_observations o
      on o.pokemon_card_image_id = e.pokemon_card_image_id
     and o.card_type = e.card_type
     and o.observed_at > e.latest_obs - interval '2 minutes'
    group by e.pokemon_card_image_id, e.card_type
  ),
  reference as (
    select
      e.pokemon_card_image_id,
      e.card_type,
      coalesce(
        nullif(pci.tcgplayer_price_cents, 0),
        (select percentile_cont(0.5) within group (order by o.price_cents)
         from public.market_rss_active_observations o
         where o.pokemon_card_image_id = e.pokemon_card_image_id
           and o.card_type = e.card_type
           and o.observed_at > e.prev_obs - interval '2 minutes'
           and o.observed_at <= e.prev_obs)
      )::int as ref_cents
    from eligible e
    join public.pokemon_card_images pci on pci.id = e.pokemon_card_image_id
  ),
  vanished as (
    select distinct on (prev_o.ebay_item_id)
      prev_o.pokemon_card_image_id,
      prev_o.card_type,
      prev_o.ebay_item_id,
      prev_o.price_cents,
      e.latest_obs,
      r.ref_cents,
      lc.latest_n,
      (select count(*)
       from public.market_rss_active_observations o3
       where o3.ebay_item_id = prev_o.ebay_item_id) as seen_obs
    from eligible e
    join public.market_rss_active_observations prev_o
      on prev_o.pokemon_card_image_id = e.pokemon_card_image_id
     and prev_o.card_type = e.card_type
     and prev_o.observed_at > e.prev_obs - interval '2 minutes'
     and prev_o.observed_at <= e.prev_obs
     and prev_o.ebay_item_id is not null
    join reference r
      on r.pokemon_card_image_id = e.pokemon_card_image_id
     and r.card_type = e.card_type
    left join latest_counts lc
      on lc.pokemon_card_image_id = e.pokemon_card_image_id
     and lc.card_type = e.card_type
    where not exists (
      select 1 from public.market_rss_active_observations cur_o
      where cur_o.ebay_item_id = prev_o.ebay_item_id
        and cur_o.observed_at > e.latest_obs - interval '2 minutes'
    )
    and r.ref_cents is not null
    and prev_o.price_cents between (r.ref_cents * 0.25)::int and (r.ref_cents * 3)::int
  )
  insert into public.market_observed_sales (
    pokemon_card_image_id, card_type, ebay_item_id, price_cents, quantity,
    method, confidence, observed_at
  )
  select
    v.pokemon_card_image_id,
    v.card_type,
    v.ebay_item_id,
    v.price_cents,
    1,
    'disappearance',
    least(0.90,
      0.50
      + case when v.seen_obs >= 2 then 0.20 else 0 end
      + case when v.price_cents <= (v.ref_cents * 1.25)::int then 0.10 else 0 end
      + case when coalesce(v.latest_n, 99) < 20 then 0.10 else 0 end
    ),
    v.latest_obs
  from vanished v
  on conflict (ebay_item_id) where method = 'disappearance' do nothing;

  get diagnostics v_inserted = row_count;
  return v_inserted;
end;
$$;

grant execute on function public.market_observed_detect_disappearances() to service_role;

-- ---------------------------------------------------------------------------
-- market_observed_sold_summary — per (card, finish) aggregates over the last
-- 90 days, weighted toward trustworthy events (qty_delta always; disappearance
-- only at confidence >= 0.60). Read by the queue worker as a sold-data source
-- (source='observed') — the worker remains the single writer of
-- market_sold_comps.
-- ---------------------------------------------------------------------------
create or replace view public.market_observed_sold_summary as
select
  pokemon_card_image_id,
  card_type,
  count(*)::int                                   as sample_size,
  round(avg(price_cents))::int                    as average_price_cents,
  min(price_cents)                                as min_price_cents,
  max(price_cents)                                as max_price_cents,
  (array_agg(price_cents order by observed_at desc))[1] as most_recent_price_cents,
  max(observed_at)                                as most_recent_observed_at
from public.market_observed_sales
where observed_at > now() - interval '90 days'
  and (method = 'qty_delta' or confidence >= 0.60)
group by pokemon_card_image_id, card_type;

grant select on public.market_observed_sold_summary to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- market_observed_qty_poll_targets(p_limit) — listings the qty poller should
-- check: hot-mover items seen in the last 7 days, least-recently-polled first.
-- ---------------------------------------------------------------------------
create or replace function public.market_observed_qty_poll_targets(p_limit int default 40)
returns table (
  ebay_item_id          text,
  pokemon_card_image_id uuid,
  card_type             public.market_rss_card_type,
  price_cents           int
)
language sql
stable
security definer
set search_path = public
as $$
  with candidates as (
    select distinct on (o.ebay_item_id)
      o.ebay_item_id, o.pokemon_card_image_id, o.card_type, o.price_cents
    from public.market_rss_active_observations o
    join public.dashboard_hot_movers hm
      on hm.pokemon_card_image_id = o.pokemon_card_image_id
    where o.ebay_item_id is not null
      and o.observed_at > now() - interval '7 days'
    order by o.ebay_item_id, o.observed_at desc
  )
  select c.ebay_item_id, c.pokemon_card_image_id, c.card_type, c.price_cents
  from candidates c
  left join lateral (
    select max(q.observed_at) as last_polled
    from public.market_listing_qty_observations q
    where q.ebay_item_id = c.ebay_item_id
  ) lp on true
  order by lp.last_polled asc nulls first
  limit p_limit;
$$;

grant execute on function public.market_observed_qty_poll_targets(int) to service_role;

-- ---------------------------------------------------------------------------
-- pg_cron: disappearance detection every 30 min; qty poller 2x/day;
-- qty observation prune daily.
-- ---------------------------------------------------------------------------
select cron.schedule(
  'market-observed-qty-poll',
  '15 7,19 * * *',
  $$ select private.cron_post('/market-observed-qty-poll', '{}'::jsonb, 'market-observed-qty-poll') $$
);

select cron.schedule(
  'market-observed-detect-disappearances',
  '*/30 * * * *',
  $$ select public.market_observed_detect_disappearances() $$
);

select cron.schedule(
  'market-listing-qty-obs-prune',
  '35 1 * * *',
  $$ delete from public.market_listing_qty_observations where observed_at < now() - interval '90 days' $$
);
