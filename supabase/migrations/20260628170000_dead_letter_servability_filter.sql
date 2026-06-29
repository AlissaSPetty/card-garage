-- ---------------------------------------------------------------------------
-- Dead-letter servability filter.
--
-- Problem: market_sold_requeue_dead_letters() re-enqueues ALL due dead letters
-- at priority 30, regardless of whether any fallback can serve them. Since the
-- Finding API is decommissioned (503 always), only two fallbacks exist:
--
--   1. Observed sales (market_observed_sold_summary): per-finish, free, but
--      requires sample >= 3 within the past 30 days.
--   2. PokemonPriceTracker: card-level, PRIMARY FINISH ONLY, budget-gated.
--
-- Dead letters for Holo/Reverse Holo finishes with no observed data will NEVER
-- succeed (PPT only serves the primary finish). Dead letters for Normal-finish
-- cards not in PPT's DB hit ppt_lookup_misses (7-day cache) and fail on every
-- resurrection. Both cases produce 3 pointless churn cycles.
--
-- Fix: before re-enqueuing, immediately retire dead letters that have no
-- current fallback. "Retire" = set resurrections=3, retry_after=null (same
-- terminal state as after 3 normal resurrections). The row stays as history.
-- Safe: the resized sweep enqueues independently the moment observed data
-- grows for a card, so retiring here does not lose data permanently.
-- ---------------------------------------------------------------------------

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
  --
  -- Un-servable = all three conditions:
  --   a) No usable observed-sales summary for this (card_id, card_type).
  --   b) Not PPT-eligible (either no tcgplayer_product_id, or this is not the
  --      primary finish for the card, or PPT has recently missed this card).
  --
  -- Items retired here get resurrections=3 so they never re-enter the loop.
  -- If the card later accumulates observed data the sweep re-enqueues it fresh.
  update public.market_sold_finish_dead_letter dl
  set resurrections = 3,
      retry_after   = null
  where dl.retry_after is not null
    and dl.retry_after < now()
    and dl.resurrections < 3
    -- (a) no usable observed fallback for this finish
    and not exists (
      select 1
      from public.market_observed_sold_summary s
      where s.pokemon_card_image_id = dl.pokemon_card_image_id
        and s.card_type             = dl.card_type
        and s.sample_size           >= 3
        and s.most_recent_observed_at > now() - interval '30 days'
    )
    -- (b) not PPT-eligible
    and not (
      -- card has a product ID
      exists (
        select 1
        from public.pokemon_card_images pci
        where pci.id                    = dl.pokemon_card_image_id
          and pci.tcgplayer_product_id is not null
          -- PPT has not recently missed this card
          and not exists (
            select 1
            from public.ppt_lookup_misses m
            where m.pokemon_card_image_id = dl.pokemon_card_image_id
              and m.last_miss_at          > now() - interval '7 days'
          )
      )
      -- AND this finish is the primary finish for the card
      and dl.card_type::text = coalesce(
        (select f::text
         from public.tcgplayer_active_finishes(dl.pokemon_card_image_id) as f
         limit 1),
        'Normal'
      )
    );

  -- Step 2: re-enqueue servable dead letters (same logic as before).
  -- After Step 1 the only remaining due rows have a working fallback.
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

-- Run immediately to clean up existing un-servable dead letters.
-- This is a one-time flush; the function will gate future resurrections.
select public.market_sold_requeue_dead_letters(1000);
