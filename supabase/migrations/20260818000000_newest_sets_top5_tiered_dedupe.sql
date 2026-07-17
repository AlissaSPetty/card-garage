-- ---------------------------------------------------------------------------
-- Newest-set launch treatment: top-3 → top-5, launch-window-tiered dedupe
-- ---------------------------------------------------------------------------
-- Operator request (2026-07-17): extend the newest-set treatment (sold
-- enqueue, qty-poll priority, BIN crawl priority, PPT miss TTL — all keyed on
-- newest_release_card_sets()) from the 3 to the 5 most recent real
-- expansions. Load math (live counts): top-5 = 1,422 card+finish rows
-- ("ME: Ascended Heroes" alone is 613) vs top-3's 595. External eBay rate
-- limits are unaffected (every surface is fixed-batch or token-bucketed);
-- the binding constraints are internal:
--
--   * Worker throughput (~2,100 jobs/day realistic): five sets on the 12h
--     dedupe (20260816000000) would enqueue up to ~2,850/day — saturating
--     the queue and starving the background sweep. So the 12h dedupe now
--     applies only to sets INSIDE their launch window (newest release
--     < 30 days ago — where the intraday volatility actually is); older
--     ranks fall back to 24h. Projected: ~1,600 jobs/day (~75% capacity).
--   * PPT hot_mover credit bucket: 1,000 credits = 500 calls/day cannot
--     cover ~1,000 daily primary-finish jobs — raised to 2,500 (total
--     6,500/day, still ~1/3 of the paid plan's 20,000 ceiling).
--
-- market_sold_enqueue_protected() gains p_dedupe_hours (default 24 — the
-- pre-20260816 behavior; the 12h special case moves to the caller, which is
-- the only place that knows the set's release date). The 3-arg signature is
-- dropped: CREATE OR REPLACE with an added defaulted arg would otherwise
-- leave both overloads and make 3-arg calls ambiguous.
-- ---------------------------------------------------------------------------

-- 1) enqueue_protected: caller-supplied dedupe window ------------------------

drop function public.market_sold_enqueue_protected(uuid, public.market_rss_card_type, int);

create or replace function public.market_sold_enqueue_protected(
  p_card_id      uuid,
  p_card_type    public.market_rss_card_type,
  p_priority     int,
  p_dedupe_hours int default 24
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_last_ingest timestamptz;
begin
  select last_sold_ingest_at into v_last_ingest
    from public.pokemon_card_market_refresh
    where pokemon_card_image_id = p_card_id;

  if v_last_ingest is not null
     and now() - v_last_ingest < make_interval(hours => greatest(1, p_dedupe_hours)) then
    return;
  end if;

  insert into public.market_sold_finish_queue (
    pokemon_card_image_id, card_type, priority, enqueued_at
  ) values (
    p_card_id, p_card_type, p_priority, now()
  )
  on conflict (pokemon_card_image_id, card_type) do update
    set priority = greatest(
          public.market_sold_finish_queue.priority,
          excluded.priority
        )
    where public.market_sold_finish_queue.lease_until is null
       or public.market_sold_finish_queue.lease_until < now();

  update public.market_sold_finish_queue
    set priority = greatest(priority, p_priority)
    where pokemon_card_image_id = p_card_id
      and card_type = p_card_type
      and lease_until is not null
      and lease_until >= now();
end;
$$;

grant execute on function public.market_sold_enqueue_protected(uuid, public.market_rss_card_type, int, int)
  to service_role;

-- 2) Newest-set enqueuer: per-set launch-window dedupe -----------------------
-- 12h while the set's newest release is < 30 days old, 24h after.

create or replace function public.market_sold_enqueue_newest_release_sets(p_n int default 3)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_set    record;
  v_card   record;
  v_finish public.market_rss_card_type;
  v_dedupe int;
begin
  for v_set in
    select ns.card_set,
           (select max(p.set_release_date)
              from public.pokemon_card_images p
              where p.card_set = ns.card_set) as newest
      from public.newest_release_card_sets(p_n) ns
  loop
    v_dedupe := case
      when v_set.newest >= current_date - 30 then 12
      else 24
    end;

    for v_card in
      select p.id as pokemon_card_image_id
        from public.pokemon_card_images p
        where p.card_set = v_set.card_set
          and p.card_number is not null and btrim(p.card_number) <> ''
    loop
      for v_finish in
        select f from public.tcgplayer_active_finishes(v_card.pokemon_card_image_id) as f
      loop
        perform public.market_sold_enqueue_protected(
          v_card.pokemon_card_image_id,
          v_finish,
          76,
          v_dedupe
        );
      end loop;
    end loop;
  end loop;
end;
$$;

grant execute on function public.market_sold_enqueue_newest_release_sets(int) to service_role;

select cron.unschedule('sold-comps-enqueue-newest-sets');
select cron.schedule(
  'sold-comps-enqueue-newest-sets',
  '*/30 * * * *',
  $$ select public.market_sold_enqueue_newest_release_sets(5) $$
);

-- 3) Qty-poll targets: top-5 -------------------------------------------------
-- Full restate from 20260813000000; only the p_n argument changes.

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
  with newest_sets as (
    select card_set from public.newest_release_card_sets(5)
  ),
  candidates as (
    select distinct on (o.ebay_item_id)
      o.ebay_item_id, o.pokemon_card_image_id, o.card_type, o.price_cents,
      exists (
        select 1 from public.dashboard_hot_movers hm
        where hm.pokemon_card_image_id = o.pokemon_card_image_id
      ) as is_hot,
      (pci.card_set in (select card_set from newest_sets)) as is_newest
    from public.market_rss_active_observations o
    join public.pokemon_card_images pci on pci.id = o.pokemon_card_image_id
    where o.ebay_item_id is not null
      and o.observed_at > now() - interval '7 days'
      and (
        pci.tcgplayer_price_cents >= 300
        or pci.card_set in (select card_set from newest_sets)
        or exists (
          select 1 from public.dashboard_hot_movers hm
          where hm.pokemon_card_image_id = o.pokemon_card_image_id
        )
      )
    order by o.ebay_item_id, o.observed_at desc
  )
  select c.ebay_item_id, c.pokemon_card_image_id, c.card_type, c.price_cents
  from candidates c
  left join lateral (
    select max(q.observed_at) as last_polled
    from public.market_listing_qty_observations q
    where q.ebay_item_id = c.ebay_item_id
  ) lp on true
  order by c.is_newest desc, c.is_hot desc, lp.last_polled asc nulls first
  limit p_limit;
$$;

grant execute on function public.market_observed_qty_poll_targets(int) to service_role;

-- 4) BIN crawl cursor: top-5 -------------------------------------------------
-- Full restate from 20260816000000; only the p_n argument changes.

create or replace function public.market_comps_next_cards(
  p_cursor_last_at timestamptz,
  p_cursor_id uuid,
  p_limit int
)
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
  with newest_sets as (
    select card_set from public.newest_release_card_sets(5)
  ),
  ranked as (
    select
      p.id,
      p.name,
      p.card_set,
      p.card_number,
      coalesce(r.last_active_ingest_at, 'epoch'::timestamptz) as sort_ts,
      r.refresh_tier,
      r.next_active_refresh_at,
      (p.card_set in (select card_set from newest_sets)) as is_newest
    from public.pokemon_card_images p
    inner join public.pokemon_card_market_refresh r
      on r.pokemon_card_image_id = p.id
    where p.tcgplayer_price_cents >= 100 or p.tcgplayer_price_cents is null
  ),
  due as (
    select * from ranked
    where next_active_refresh_at <= now()
       or (is_newest and sort_ts < now() - interval '1 day')
  )
  select d.id, d.name, d.card_set, d.card_number, d.sort_ts
  from due d
  where
    (p_cursor_last_at is null and p_cursor_id is null)
    or ((d.sort_ts, d.id) > (p_cursor_last_at, p_cursor_id))
  order by
    case when d.is_newest then 0 else 1 end,
    case d.refresh_tier
      when 'hot' then 0
      when 'normal' then 1
      when 'cold' then 2
    end,
    d.sort_ts asc,
    d.id asc
  limit greatest(1, least(coalesce(p_limit, 1), 100));
$$;

grant execute on function public.market_comps_next_cards(timestamptz, uuid, int) to service_role;

-- 5) PPT hot_mover bucket: 1,000 → 2,500 credits -----------------------------
-- consume_ppt_call carries yesterday's cap forward, so update today's row AND
-- the fallback default. Full restate from 20260723000000; only the hot_mover
-- fallback changes.

update public.ppt_api_budget
  set daily_cap = 2500
  where bucket = 'hot_mover' and daily_cap < 2500;

create or replace function public.consume_ppt_call(
  p_n      integer default 2,
  p_bucket text    default 'sweep'
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_day date := (now() at time zone 'utc')::date;
  v_row public.ppt_api_budget%rowtype;
begin
  insert into public.ppt_api_budget (day_utc, bucket, calls_used, daily_cap)
  select
    v_day,
    p_bucket,
    0,
    coalesce(
      (select daily_cap from public.ppt_api_budget
       where bucket = p_bucket and day_utc < v_day
       order by day_utc desc limit 1),
      case p_bucket when 'hot_mover' then 2500 else 4000 end
    )
  on conflict (day_utc, bucket) do nothing;

  select * into v_row
  from public.ppt_api_budget
  where day_utc = v_day and bucket = p_bucket
  for update;

  if v_row.calls_used + p_n > v_row.daily_cap then
    return false;
  end if;

  update public.ppt_api_budget
    set calls_used = calls_used + p_n
    where day_utc = v_day and bucket = p_bucket;

  return true;
end;
$$;
