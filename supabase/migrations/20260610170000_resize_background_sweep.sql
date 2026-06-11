-- ---------------------------------------------------------------------------
-- Phase 4 of SOLD_COMPS_RELIABILITY_PLAN.md — background sweep, resized to
-- what the source chain can actually serve.
--
-- The old sweep enqueued 2,400+ finish-jobs/day into a worker that processes
-- ~576/day, all aimed at the decommissioned Finding API. The resized sweep
-- only enqueues work the fallback chain can answer:
--
--   Part A (priority 50 → warm, 7-day cycle): non-hot-mover cards with a
--     usable observed-sales summary (sample >= 3, fresh 30d) — served by our
--     own market_observed_sales data, free and per-finish.
--   Part B (priority 35 → cold, 30-day cycle): priced cards (>= $3) with a
--     TCGplayer product ID — served by PokemonPriceTracker, PRIMARY FINISH
--     ONLY (PPT data is card-level). Default 1 card/run = 48 cards/day,
--     matching the PPT budget after hot-mover usage.
--
-- Also widens observed-sales coverage: qty-poll targets now include priced
-- (>= $5) non-hot-mover listings after hot movers, so the observed dataset
-- (and with it Part A coverage) grows over time.
-- ---------------------------------------------------------------------------

drop function if exists public.market_sold_sweep_background(int);

create or replace function public.market_sold_sweep_background(
  p_observed_batch int default 10,
  p_ppt_batch      int default 1
)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  v_card    record;
  v_finish  public.market_rss_card_type;
  v_count   int := 0;
begin
  -- Part A: cards with usable observed-sales summaries (servable for free).
  for v_card in
    select s.pokemon_card_image_id
    from public.market_observed_sold_summary s
    left join public.pokemon_card_market_refresh pmr
      on pmr.pokemon_card_image_id = s.pokemon_card_image_id
    where s.sample_size >= 3
      and s.most_recent_observed_at > now() - interval '30 days'
      and s.pokemon_card_image_id not in
        (select pokemon_card_image_id from public.dashboard_hot_movers)
    group by s.pokemon_card_image_id
    having (min(pmr.next_sold_refresh_at) is null or min(pmr.next_sold_refresh_at) < now())
    order by min(pmr.next_sold_refresh_at) asc nulls first
    limit p_observed_batch
  loop
    for v_finish in
      select s2.card_type
      from public.market_observed_sold_summary s2
      where s2.pokemon_card_image_id = v_card.pokemon_card_image_id
        and s2.sample_size >= 3
        and s2.most_recent_observed_at > now() - interval '30 days'
    loop
      perform public.market_sold_enqueue_background(
        v_card.pokemon_card_image_id, v_finish, 50
      );
    end loop;
    v_count := v_count + 1;
  end loop;

  -- Part B: priced cards for the PPT tranche — primary finish only, so the
  -- queue never holds work PPT cannot serve.
  for v_card in
    select
      pci.id,
      pci.card_number,
      (select f from public.tcgplayer_active_finishes(pci.id) as f limit 1) as primary_finish
    from public.pokemon_card_images pci
    left join public.pokemon_card_market_refresh pmr
      on pmr.pokemon_card_image_id = pci.id
    where pci.tcgplayer_product_id is not null
      and pci.tcgplayer_price_cents >= 300
      and pci.id not in
        (select pokemon_card_image_id from public.dashboard_hot_movers)
      and not exists (
        select 1 from public.market_observed_sold_summary s
        where s.pokemon_card_image_id = pci.id
          and s.sample_size >= 3
          and s.most_recent_observed_at > now() - interval '30 days'
      )
      and (pmr.next_sold_refresh_at is null or pmr.next_sold_refresh_at < now())
    order by pmr.next_sold_refresh_at asc nulls first, pci.tcgplayer_price_cents desc
    limit p_ppt_batch
  loop
    v_finish := case
      when v_card.card_number is null or trim(v_card.card_number) = ''
        then 'Normal'::public.market_rss_card_type
      else coalesce(v_card.primary_finish, 'Normal'::public.market_rss_card_type)
    end;
    perform public.market_sold_enqueue_background(v_card.id, v_finish, 35);
    v_count := v_count + 1;
  end loop;

  return v_count;
end;
$$;

grant execute on function public.market_sold_sweep_background(int, int) to service_role;

-- ---------------------------------------------------------------------------
-- Widen qty-poll targets: hot movers first, then priced (>= $5) listings,
-- least-recently-polled first within each group.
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
      o.ebay_item_id, o.pokemon_card_image_id, o.card_type, o.price_cents,
      exists (
        select 1 from public.dashboard_hot_movers hm
        where hm.pokemon_card_image_id = o.pokemon_card_image_id
      ) as is_hot
    from public.market_rss_active_observations o
    join public.pokemon_card_images pci on pci.id = o.pokemon_card_image_id
    where o.ebay_item_id is not null
      and o.observed_at > now() - interval '7 days'
      and (
        pci.tcgplayer_price_cents >= 500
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
  order by c.is_hot desc, lp.last_polled asc nulls first
  limit p_limit;
$$;

grant execute on function public.market_observed_qty_poll_targets(int) to service_role;

-- ---------------------------------------------------------------------------
-- Re-enable the sweep cron (paused in 20260610110000), resized.
-- ---------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from cron.job where jobname = 'sold-comps-background-sweep') then
    perform cron.unschedule('sold-comps-background-sweep');
  end if;
end $$;

select cron.schedule(
  'sold-comps-background-sweep',
  '*/30 * * * *',
  $$ select public.market_sold_sweep_background(10, 1) $$
);
