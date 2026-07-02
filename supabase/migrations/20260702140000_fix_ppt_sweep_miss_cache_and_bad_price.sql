-- ---------------------------------------------------------------------------
-- Fix runaway PPT-tranche starvation causing worker_error_rate + dead_letter_backlog
-- data-health warnings (2026-07-02 digest).
--
-- Root cause (two parts):
--
-- 1. Data: pokemon_card_images row 720a1b88-bfe4-46df-b68e-ea32fa184672
--    ("Burning Shadows Booster Box Case", tcgplayer_product_id 475436) has
--    tcgplayer_price_cents = 9999999 ($99,999.99) with market_cents null —
--    a TCGplayer "no active pricing" sentinel ingested as a literal price.
--    It's a sealed product, not a single card; it has no real sold-comp data.
--
-- 2. Code: market_sold_sweep_background() Part B (PPT tranche) orders
--    candidates by `tcgplayer_price_cents desc` with no filter against
--    ppt_lookup_misses, even though 20260610180000's own stated purpose for
--    that table was "caches the negative result for 7 days" to protect the
--    PPT budget. The SQL never actually consulted it.
--
-- Combined effect: the sentinel-priced row always sorts first, wins the
-- single PPT-tranche slot on every run (`limit p_ppt_batch`), fails every
-- time (no PPT match, no observed data), dead-letters after
-- MARKET_SOLD_COMPS_MAX_ATTEMPTS attempts, and gets re-enqueued next cycle —
-- accounting for the bulk of both warnings.
-- ---------------------------------------------------------------------------

begin;

-- 1) Data fix: null out the sentinel price so it stops sorting to the top of
--    every price-ordered query (sweep, Hot 24 deltas, etc).
update public.pokemon_card_images
set tcgplayer_price_cents = null,
    tcgplayer_prices_by_finish = null
where id = '720a1b88-bfe4-46df-b68e-ea32fa184672'
  and tcgplayer_price_cents = 9999999;

-- 2) Code fix: Part B now skips cards with a miss recorded in the last 7
--    days, matching the miss-cache's documented intent.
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
  -- queue never holds work PPT cannot serve. Skips cards with a recent
  -- negative PPT lookup (ppt_lookup_misses) so a single high-priced miss
  -- can't monopolize every run's batch slot.
  for v_card in
    select
      pci.id,
      pci.card_number,
      (select f from public.tcgplayer_active_finishes(pci.id) as f limit 1) as primary_finish
    from public.pokemon_card_images pci
    left join public.pokemon_card_market_refresh pmr
      on pmr.pokemon_card_image_id = pci.id
    left join public.ppt_lookup_misses plm
      on plm.pokemon_card_image_id = pci.id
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
      and (plm.last_miss_at is null or plm.last_miss_at < now() - interval '7 days')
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

commit;
