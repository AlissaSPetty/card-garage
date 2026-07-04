-- ---------------------------------------------------------------------------
-- Stop enqueueing sealed products for eBay sold comps (2026-07-03/04 digest:
-- worker_error_rate warn, 175 errors vs 110 processed in 24h)
-- ---------------------------------------------------------------------------
-- Every one of those errors was the same ~12-14 sealed products (booster
-- boxes, ETB cases, sealed packs) cycling through no_sold_data_source_available:
--   * observed-sales inference has no data for sealed items,
--   * PokemonPriceTracker is a singles-only database — it will never carry a
--     sealed-product SKU,
--   * the Browse sealed-search fallback comes up empty too.
-- None of the three sold-sources can ever serve a sealed product today, so
-- enqueueing them is guaranteed wasted work, not a transient failure.
--
-- Root cause was two separate leaks:
--   1) market_sold_sweep_background() Part B (the hourly PPT tranche) selects
--      any priced card with a tcgplayer_product_id, with no sealed exclusion
--      — so sealed products get selected for a source (PPT) that can never
--      serve them.
--   2) market_sold_requeue_dead_letters()'s "not PPT-eligible" retirement
--      check only looks at tcgplayer_product_id + primary finish match, which
--      sealed products always satisfy (card_type 'Normal' == their only
--      finish) — so a sealed dead letter is judged "PPT-eligible" forever and
--      resurrects on the 3/7-day ladder indefinitely instead of retiring.
--
-- Fix: exclude sealed products (card_number null/blank) from the PPT tranche,
-- and from the requeue ladder's PPT-eligibility test. A one-off cleanup below
-- drains the queue/dead-letter rows already accumulated for sealed items.
-- Sold comps for sealed products remain a future subproject (would need a
-- real source — e.g. observed-sales inference extended to sealed BIN
-- listings); the sealed-product detail page work does not depend on this.

-- 1) Sweep Part B: never select sealed products for the PPT tranche ----------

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
      and public.market_sold_finish_servable(s.pokemon_card_image_id, s.card_type)
      and s.pokemon_card_image_id not in
        (select pokemon_card_image_id from public.dashboard_hot_movers)
      and not exists (
        select 1 from public.market_sold_finish_dead_letter dl
        where dl.pokemon_card_image_id = s.pokemon_card_image_id
          and dl.card_type = s.card_type
          and dl.retry_after is not null
      )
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
        and public.market_sold_finish_servable(s2.pokemon_card_image_id, s2.card_type)
        and not exists (
          select 1 from public.market_sold_finish_dead_letter dl
          where dl.pokemon_card_image_id = s2.pokemon_card_image_id
            and dl.card_type = s2.card_type
            and dl.retry_after is not null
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

-- 2) Dead-letter requeue: sealed products are never PPT-eligible -------------
-- Same body as 20260702150000 with one added condition: the "PPT-eligible"
-- branch of the retirement check now also requires a real card number, so a
-- sealed dead letter with no observed data retires immediately instead of
-- resurrecting on the 3/7-day ladder forever.

create or replace function public.market_sold_requeue_dead_letters(p_limit int default 200)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row   record;
  v_count int := 0;
begin
  -- Step 1: immediately retire dead letters that no current fallback can serve.
  update public.market_sold_finish_dead_letter dl
  set resurrections = 3,
      retry_after   = null
  where dl.retry_after is not null
    and dl.retry_after < now()
    and dl.resurrections < 3
    and (
      -- finish no longer active for the card → never servable
      not public.market_sold_finish_servable(dl.pokemon_card_image_id, dl.card_type)
      or (
        -- (a) no usable observed fallback for this finish
        not exists (
          select 1
          from public.market_observed_sold_summary s
          where s.pokemon_card_image_id = dl.pokemon_card_image_id
            and s.card_type             = dl.card_type
            and s.sample_size           >= 3
            and s.most_recent_observed_at > now() - interval '30 days'
        )
        -- (b) not PPT-eligible (sealed products never are — singles-only source)
        and not (
          exists (
            select 1
            from public.pokemon_card_images pci
            where pci.id                    = dl.pokemon_card_image_id
              and pci.tcgplayer_product_id is not null
              and pci.card_number is not null
              and trim(pci.card_number) <> ''
              and not exists (
                select 1
                from public.ppt_lookup_misses m
                where m.pokemon_card_image_id = dl.pokemon_card_image_id
                  and m.last_miss_at          > now() - interval '7 days'
              )
          )
          and dl.card_type::text = coalesce(
            (select f::text
             from public.tcgplayer_active_finishes(dl.pokemon_card_image_id) as f
             limit 1),
            'Normal'
          )
        )
      )
    );

  -- Step 2: re-enqueue servable dead letters (unchanged).
  for v_row in
    select id, pokemon_card_image_id, card_type, resurrections
      from public.market_sold_finish_dead_letter
      where retry_after    is not null
        and retry_after    < now()
        and resurrections  < 3
      order by retry_after asc
      limit p_limit
  loop
    insert into public.market_sold_finish_queue (
      pokemon_card_image_id, card_type, priority, enqueued_at, attempts
    ) values (
      v_row.pokemon_card_image_id, v_row.card_type, 30, now(), 0
    )
    on conflict (pokemon_card_image_id, card_type) do nothing;

    update public.market_sold_finish_dead_letter
      set resurrections = v_row.resurrections + 1,
          retry_after   = case
            when v_row.resurrections = 0 then now() + interval '3 days'
            when v_row.resurrections = 1 then now() + interval '7 days'
            else null
          end
      where id = v_row.id;

    v_count := v_count + 1;
  end loop;

  return v_count;
end;
$$;

-- 3) One-off cleanup: drain sealed products already stuck in the queue -------
-- and retire their dead-letter rows so they stop resurrecting.

delete from public.market_sold_finish_queue q
  using public.pokemon_card_images pci
  where q.pokemon_card_image_id = pci.id
    and (pci.card_number is null or trim(pci.card_number) = '');

update public.market_sold_finish_dead_letter dl
set resurrections = 3,
    retry_after   = null
from public.pokemon_card_images pci
where dl.pokemon_card_image_id = pci.id
  and (pci.card_number is null or trim(pci.card_number) = '')
  and dl.resurrections < 3;
