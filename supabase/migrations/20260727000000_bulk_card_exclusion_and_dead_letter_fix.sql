-- ---------------------------------------------------------------------------
-- Bulk-card classification + observed-sales coverage extension ($3-$50 tier)
--
-- Investigating why so many cards show "not currently refreshing"/empty sold
-- data surfaced two findings this migration addresses together:
--
-- 1. ~95% of sold_comp_guard_rejections cluster on cards priced under $1, at
--    11-17x their TCG baseline — a signature match for eBay's flat "$1.49
--    pick-a-card, covers shipping" bulk listings, not real per-card value.
--    market_sold_sweep_background()'s Part A (observed-sales sweep, priority
--    50) has no price floor at all, so these cards recur through the queue
--    roughly every 7 days, each time burning a PPT credit and a Browse call
--    before being guard-rejected. Sub-$1 cards are 13,303 of 27,350 priced
--    singles (~49%) of the catalog.
-- 2. Part A also has a latent gap: it only excludes dead-lettered items
--    while retry_after is not null (actively cooling down). Once an item
--    exhausts its 3 resurrections and is permanently retired (retry_after
--    null), nothing excludes it from Part A anymore — it can be re-selected
--    and re-fail forever. Fixing this closes the loop that would otherwise
--    let genuinely-unfixable non-bulk cards leak back in indefinitely.
--
-- Also extends the scheduled BIN crawl (market_comps_next_cards) and the
-- qty-delta observed-sales poll targets (market_observed_qty_poll_targets)
-- to stop wasting crawl/poll throughput on the same sub-$1 bulk band, and
-- to widen confirmed-sale coverage down into the $3-$5 tier where budget
-- headroom exists (browse_getitem_budget at ~20% utilization today).
-- ---------------------------------------------------------------------------

-- 1) Sweep Part A: exclude sub-$1 cards and fully-retired dead letters -------
-- Base body copied from the current live definition in
-- 20260704120000_exclude_sealed_products_sold_comps.sql (the last body
-- redefinition — confirmed no later migration touches this function's body,
-- only its cron call args in 20260723000000_raise_ppt_budget_paid_tier.sql).
-- Part B is unchanged (already has a >= 300 price floor and unconditional
-- dead-letter exclusion).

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
  -- Excludes sub-$1 cards (structurally unservable bulk-listing band) and
  -- any card+finish with a dead-letter row, active or permanently retired.
  for v_card in
    select s.pokemon_card_image_id
    from public.market_observed_sold_summary s
    join public.pokemon_card_images pci
      on pci.id = s.pokemon_card_image_id
    left join public.pokemon_card_market_refresh pmr
      on pmr.pokemon_card_image_id = s.pokemon_card_image_id
    where s.sample_size >= 3
      and s.most_recent_observed_at > now() - interval '30 days'
      and pci.tcgplayer_price_cents >= 100
      and public.market_sold_finish_servable(s.pokemon_card_image_id, s.card_type)
      and s.pokemon_card_image_id not in
        (select pokemon_card_image_id from public.dashboard_hot_movers)
      and not exists (
        select 1 from public.market_sold_finish_dead_letter dl
        where dl.pokemon_card_image_id = s.pokemon_card_image_id
          and dl.card_type = s.card_type
      )
    group by s.pokemon_card_image_id
    having (min(pmr.next_sold_refresh_at) is null or min(pmr.next_sold_refresh_at) < now())
    order by min(pmr.next_sold_refresh_at) asc nulls first
    limit p_observed_batch
  loop
    for v_finish in
      select s2.card_type
      from public.market_observed_sold_summary s2
      join public.pokemon_card_images pci2
        on pci2.id = s2.pokemon_card_image_id
      where s2.pokemon_card_image_id = v_card.pokemon_card_image_id
        and s2.sample_size >= 3
        and s2.most_recent_observed_at > now() - interval '30 days'
        and pci2.tcgplayer_price_cents >= 100
        and public.market_sold_finish_servable(s2.pokemon_card_image_id, s2.card_type)
        and not exists (
          select 1 from public.market_sold_finish_dead_letter dl
          where dl.pokemon_card_image_id = s2.pokemon_card_image_id
            and dl.card_type = s2.card_type
        )
    loop
      perform public.market_sold_enqueue_background(
        v_card.pokemon_card_image_id, v_finish, 50
      );
    end loop;
    v_count := v_count + 1;
  end loop;

  -- Part B: priced cards for the PPT tranche — primary finish only. Sealed
  -- products (card_number null/blank) are excluded: PPT is a singles-only
  -- database and can never serve them, so selecting them here is guaranteed
  -- wasted work that only shows up later as no_sold_data_source_available.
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
      and pci.card_number is not null
      and trim(pci.card_number) <> ''
      and pci.id not in
        (select pokemon_card_image_id from public.dashboard_hot_movers)
      and not exists (
        select 1 from public.market_observed_sold_summary s
        where s.pokemon_card_image_id = pci.id
          and s.sample_size >= 3
          and s.most_recent_observed_at > now() - interval '30 days'
      )
      and not exists (
        select 1 from public.market_sold_finish_dead_letter dl
        where dl.pokemon_card_image_id = pci.id
      )
      and (pmr.next_sold_refresh_at is null or pmr.next_sold_refresh_at < now())
    order by pmr.next_sold_refresh_at asc nulls first, pci.tcgplayer_price_cents desc
    limit p_ppt_batch
  loop
    v_finish := coalesce(v_card.primary_finish, 'Normal'::public.market_rss_card_type);
    perform public.market_sold_enqueue_background(v_card.id, v_finish, 35);
    v_count := v_count + 1;
  end loop;

  return v_count;
end;
$$;

grant execute on function public.market_sold_sweep_background(int, int) to service_role;

-- 2) Scheduled BIN crawl: exclude sub-$1 cards --------------------------------
-- Base body copied from the current live definition in
-- 20260429143000_market_next_cards_use_refresh_timestamps.sql. Only the
-- Browse-comps cursor (market_comps_next_cards) changes; the sold-comps
-- cursor (market_sold_comps_next_cards) is untouched.
--
-- This does not touch the on-demand per-card fetch path
-- (market-comps-card-fetch, cooldown-gated on a card detail page view) — a
-- user looking at a bulk card still gets a live fetch. It only stops the
-- unconditional scheduled crawl (market_comps_ingest_every_minute + the
-- weekly market-comps-scheduled-ingest safety net) from repeatedly
-- re-crawling ~13,300 cards that can never produce trustworthy sold data.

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
  with ranked as (
    select
      p.id,
      p.name,
      p.card_set,
      p.card_number,
      coalesce(r.last_active_ingest_at, 'epoch'::timestamptz) as sort_ts,
      r.refresh_tier,
      r.next_active_refresh_at
    from public.pokemon_card_images p
    inner join public.pokemon_card_market_refresh r
      on r.pokemon_card_image_id = p.id
    where p.tcgplayer_price_cents >= 100 or p.tcgplayer_price_cents is null
  ),
  due as (
    select * from ranked
    where next_active_refresh_at <= now()
  )
  select d.id, d.name, d.card_set, d.card_number, d.sort_ts
  from due d
  where
    (p_cursor_last_at is null and p_cursor_id is null)
    or ((d.sort_ts, d.id) > (p_cursor_last_at, p_cursor_id))
  order by
    case d.refresh_tier
      when 'hot' then 0
      when 'normal' then 1
      when 'cold' then 2
    end,
    d.sort_ts asc,
    d.id asc
  limit greatest(1, least(coalesce(p_limit, 1), 100));
$$;

comment on function public.market_comps_next_cards(timestamptz, uuid, int) is
  'Next page for Browse comps: due next_active_refresh_at, then tier (hot first), then stalest by last_active_ingest_at. Excludes sub-$1 bulk-listing cards (structurally unservable for trustworthy sold data) except unpriced/new cards, which still get one crawl pass.';

grant execute on function public.market_comps_next_cards(timestamptz, uuid, int) to service_role;

-- 3) Qty-delta observed-sales poll targets: widen floor $5 -> $3 -------------
-- Base body copied from the current live definition in
-- 20260610170000_resize_background_sweep.sql. Confirmed-sale method
-- (confidence 1.0); browse_getitem_budget is at ~20% utilization today
-- (80/400 calls/day), so this has headroom without a batch-size change.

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
        pci.tcgplayer_price_cents >= 300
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
