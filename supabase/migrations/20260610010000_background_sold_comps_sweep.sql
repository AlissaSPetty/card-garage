-- ---------------------------------------------------------------------------
-- Background sold comps sweep
--
-- Extends sold comp refresh beyond the top-24 hot movers to the full catalog,
-- tiered by TCGplayer price:
--
--   warm  (tcgplayer_price_cents >= 300, i.e. >= $3): 7-day refresh cycle
--   cold  (tcgplayer_price_cents < 300):             30-day refresh cycle
--
-- market_sold_sweep_background(p_batch) runs every 30 min via pg_cron,
-- selecting the p_batch most-overdue non-hot-mover cards and enqueuing their
-- active finishes at lower priority than hot movers (76–99).
--
-- Priority bands:
--   hot movers : 76–99  (market_sold_enqueue_due)
--   warm cards : 50     (market_sold_sweep_background)
--   cold cards : 25     (market_sold_sweep_background)
-- ---------------------------------------------------------------------------

-- ---------------------------------------------------------------------------
-- market_sold_enqueue_background(p_card_id, p_card_type, p_priority)
--
-- Like market_sold_enqueue() but without the dashboard_hot_movers gate and
-- without the 1-day same-ingest guard (background cards use next_sold_refresh_at
-- for cooldown, handled by the sweep caller).
-- ---------------------------------------------------------------------------
create or replace function public.market_sold_enqueue_background(
  p_card_id   uuid,
  p_card_type public.market_rss_card_type,
  p_priority  int default 25
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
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

  -- Bump priority for rows with an active lease too.
  update public.market_sold_finish_queue
    set priority = greatest(priority, p_priority)
    where pokemon_card_image_id = p_card_id
      and card_type = p_card_type
      and lease_until is not null
      and lease_until >= now();
end;
$$;

grant execute on function public.market_sold_enqueue_background(uuid, public.market_rss_card_type, int)
  to service_role;

-- ---------------------------------------------------------------------------
-- market_sold_sweep_background(p_batch)
--
-- Selects up to p_batch non-hot-mover cards whose next_sold_refresh_at is in
-- the past (or null — never refreshed), ordered most-overdue first.
-- Enqueues all active finishes for each card.
-- Sealed products (card_number IS NULL) get only "Normal".
-- ---------------------------------------------------------------------------
create or replace function public.market_sold_sweep_background(p_batch int default 50)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  v_card     record;
  v_finish   public.market_rss_card_type;
  v_priority int;
  v_sealed   boolean;
  v_count    int := 0;
begin
  for v_card in
    select
      pci.id,
      pci.card_number,
      pci.tcgplayer_price_cents
    from public.pokemon_card_images pci
    left join public.pokemon_card_market_refresh pmr
      on pmr.pokemon_card_image_id = pci.id
    where
      -- Skip hot movers — they have their own enqueue path.
      pci.id not in (select pokemon_card_image_id from public.dashboard_hot_movers)
      -- Skip cards with no price signal — not worth querying eBay.
      and (pci.tcgplayer_price_cents is not null and pci.tcgplayer_price_cents > 0)
      -- Only cards that are due (never refreshed, or past their next refresh).
      and (pmr.next_sold_refresh_at is null or pmr.next_sold_refresh_at < now())
    order by pmr.next_sold_refresh_at asc nulls first
    limit p_batch
  loop
    v_priority := case
      when v_card.tcgplayer_price_cents >= 300 then 50  -- warm
      else 25                                            -- cold
    end;

    v_sealed := (v_card.card_number is null or trim(v_card.card_number) = '');

    if v_sealed then
      perform public.market_sold_enqueue_background(
        v_card.id,
        'Normal'::public.market_rss_card_type,
        v_priority
      );
      v_count := v_count + 1;
    else
      for v_finish in
        select f from public.tcgplayer_active_finishes(v_card.id) as f
      loop
        perform public.market_sold_enqueue_background(
          v_card.id,
          v_finish,
          v_priority
        );
      end loop;
      v_count := v_count + 1;
    end if;
  end loop;

  return v_count;
end;
$$;

grant execute on function public.market_sold_sweep_background(int) to service_role;

-- ---------------------------------------------------------------------------
-- pg_cron job: run background sweep every 30 minutes.
-- ---------------------------------------------------------------------------
select cron.schedule(
  'sold-comps-background-sweep',
  '*/30 * * * *',
  $$ select public.market_sold_sweep_background(50) $$
);
