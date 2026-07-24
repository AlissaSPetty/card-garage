-- ---------------------------------------------------------------------------
-- Lower market_sold_sweep_background()'s Part B (PPT tranche) price floor
-- from $3.00 to $0.99, matching the low_value_guard.ts threshold.
--
-- Data-driven decision (2026-07-24 operator review): the $3 floor wasn't
-- separating "worth a PPT credit" from "not worth it" — coverage and
-- observed-data qualification rates were statistically identical between the
-- $0.99-$2.99 and $3+ bands (~81-82% missing a sold comp either way; ~160
-- cards per band qualify for observed data). The $0.99-$2.99 band (4,045
-- singles) leaned almost entirely on the weakest source instead
-- (381 browse_estimate vs 38 pokemonpricetracker), while the PPT sweep
-- credit bucket sat at 12-13% daily utilization (500 of 4000) — no budget
-- reason to keep them locked out.
--
-- market_sold_enqueue_background() already defense-in-depth checks
-- low_value_excluded_at (20260905000000), so every sub-$0.99 card this Part
-- B loop would now surface is still excluded downstream — this migration
-- only closes the gap between the low-value floor and the PPT floor,
-- it does not touch the low-value exclusion itself.
--
-- Capacity check: current >=$3 eligible pool is 10,035 cards against a
-- 480/day batch (~21-day full cycle, comfortably under the documented
-- 30-day target). Adding the ~4,045 newly-eligible sub-$3 cards brings the
-- pool to ~14,080 (~29-day cycle) — still under 30 days, no batch-size
-- change needed.
--
-- Part A (observed-sales sweep, >= $1) and market_observed_qty_poll_targets
-- tier 3 (>= $3) are unchanged — this migration only touches Part B.
--
-- Full restate of market_sold_sweep_background() from 20260727000000; only
-- Part B's `>= 300` -> `>= 99` predicate changed.
-- ---------------------------------------------------------------------------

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
  -- Price floor lowered $3.00 -> $0.99 (20260907000000) to match the
  -- low-value exclusion floor — see migration header for the data behind it.
  for v_card in
    select
      pci.id,
      pci.card_number,
      (select f from public.tcgplayer_active_finishes(pci.id) as f limit 1) as primary_finish
    from public.pokemon_card_images pci
    left join public.pokemon_card_market_refresh pmr
      on pmr.pokemon_card_image_id = pci.id
    where pci.tcgplayer_product_id is not null
      and pci.tcgplayer_price_cents >= 99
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
