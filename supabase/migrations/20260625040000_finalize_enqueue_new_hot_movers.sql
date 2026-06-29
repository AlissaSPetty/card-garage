-- SUPERSEDED: This migration wrote logs to catalog_finalize_log, which was dropped in
-- 20260622030000_ingest_run_log.sql. Every finalize call threw "relation catalog_finalize_log
-- does not exist" and rolled back. Fixed by 20260626032200_finalize_verifier_and_fix_log_table.sql,
-- which recreates both overloads writing to ingest_run_log instead and preserves the
-- new-entrant enqueue loop added here.
--
-- When finalize repopulates dashboard_hot_movers, immediately enqueue any
-- cards that are new entrants (not in the previous hot mover set) so their
-- sold comps are fetched ASAP rather than waiting up to 30 min for the next
-- market_sold_enqueue_due() pg_cron tick.
--
-- Both overloads of finalize_listing_catalog_generation_bump() are recreated.
-- The only change is:
--   1. Capture v_prev_hot_ids before the DELETE.
--   2. After the INSERT, loop over new entrants and call market_sold_enqueue
--      with priority 99 (highest hot-mover priority).

CREATE OR REPLACE FUNCTION public.finalize_listing_catalog_generation_bump()
  RETURNS bigint
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO 'public'
  SET statement_timeout TO '10min'
AS $function$
declare
  v_new_generation bigint;
  v_hot_count      int;
  v_prev_hot_ids   uuid[];
  v_card           record;
  v_finish         public.market_rss_card_type;
begin
  perform public.refresh_tcgplayer_price_deltas();

  lock table public.listing_catalog_meta in row exclusive mode;
  lock table public.dashboard_hot_movers in row exclusive mode;

  select array_agg(pokemon_card_image_id) into v_prev_hot_ids
    from public.dashboard_hot_movers;

  delete from public.dashboard_hot_movers where true;
  insert into public.dashboard_hot_movers (
    pokemon_card_image_id,
    rank,
    tcgplayer_card_max_abs_price_delta_cents,
    tcgplayer_card_price_delta_sign,
    updated_at
  )
  select
    v.id,
    row_number() over (
      order by
        v.tcgplayer_card_max_abs_price_delta_cents desc nulls last,
        v.name asc,
        v.id asc
    ) as rank,
    v.tcgplayer_card_max_abs_price_delta_cents,
    coalesce(v.tcgplayer_card_price_delta_sign, 0),
    now()
  from public.pokemon_card_images_with_market_activity v
  where v.tcgplayer_card_max_abs_price_delta_cents is not null
    and v.tcgplayer_price_cents is not null
    and v.card_number is not null
  limit 24;

  get diagnostics v_hot_count = row_count;

  -- Enqueue new entrants immediately at max priority.
  for v_card in
    select dhm.pokemon_card_image_id, dhm.rank, pci.card_number
      from public.dashboard_hot_movers dhm
      join public.pokemon_card_images pci on pci.id = dhm.pokemon_card_image_id
      where v_prev_hot_ids is null
         or dhm.pokemon_card_image_id != all(v_prev_hot_ids)
      order by dhm.rank asc
  loop
    if v_card.card_number is null or trim(v_card.card_number) = '' then
      perform public.market_sold_enqueue(
        v_card.pokemon_card_image_id,
        'Normal'::public.market_rss_card_type,
        99
      );
    else
      for v_finish in
        select f from public.tcgplayer_active_finishes(v_card.pokemon_card_image_id) as f
      loop
        perform public.market_sold_enqueue(v_card.pokemon_card_image_id, v_finish, 99);
      end loop;
    end if;
  end loop;

  update public.listing_catalog_meta
  set
    tcgcsv_catalog_generation = tcgcsv_catalog_generation + 1,
    tcgcsv_ingest_running = false,
    updated_at = now()
  where id = true
  returning tcgcsv_catalog_generation into v_new_generation;

  insert into public.catalog_finalize_log (generation, hot_mover_count)
  values (v_new_generation, v_hot_count);

  return v_new_generation;
end;
$function$;


CREATE OR REPLACE FUNCTION public.finalize_listing_catalog_generation_bump(p_triggered_by text DEFAULT 'manual')
  RETURNS bigint
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO 'public'
  SET statement_timeout TO '10min'
AS $function$
declare
  v_new_generation  bigint;
  v_hot_count       int;
  v_start           timestamptz;
  v_delta_start     timestamptz;
  v_delta_ms        int;
  v_duration_ms     int;
  v_prev_hot_ids    uuid[];
  v_card            record;
  v_finish          public.market_rss_card_type;
begin
  v_start := clock_timestamp();

  v_delta_start := clock_timestamp();
  perform public.refresh_tcgplayer_price_deltas();
  v_delta_ms := (extract(epoch from (clock_timestamp() - v_delta_start)) * 1000)::int;

  lock table public.listing_catalog_meta in row exclusive mode;
  lock table public.dashboard_hot_movers in row exclusive mode;

  select array_agg(pokemon_card_image_id) into v_prev_hot_ids
    from public.dashboard_hot_movers;

  delete from public.dashboard_hot_movers where true;
  insert into public.dashboard_hot_movers (
    pokemon_card_image_id,
    rank,
    tcgplayer_card_max_abs_price_delta_cents,
    tcgplayer_card_price_delta_sign,
    updated_at
  )
  select
    v.id,
    row_number() over (
      order by
        v.tcgplayer_card_max_abs_price_delta_cents desc nulls last,
        v.name asc,
        v.id asc
    ) as rank,
    v.tcgplayer_card_max_abs_price_delta_cents,
    coalesce(v.tcgplayer_card_price_delta_sign, 0),
    now()
  from public.pokemon_card_images_with_market_activity v
  where v.tcgplayer_card_max_abs_price_delta_cents is not null
    and v.tcgplayer_price_cents is not null
    and v.card_number is not null
  limit 24;

  get diagnostics v_hot_count = row_count;

  -- Enqueue new entrants immediately at max priority.
  for v_card in
    select dhm.pokemon_card_image_id, dhm.rank, pci.card_number
      from public.dashboard_hot_movers dhm
      join public.pokemon_card_images pci on pci.id = dhm.pokemon_card_image_id
      where v_prev_hot_ids is null
         or dhm.pokemon_card_image_id != all(v_prev_hot_ids)
      order by dhm.rank asc
  loop
    if v_card.card_number is null or trim(v_card.card_number) = '' then
      perform public.market_sold_enqueue(
        v_card.pokemon_card_image_id,
        'Normal'::public.market_rss_card_type,
        99
      );
    else
      for v_finish in
        select f from public.tcgplayer_active_finishes(v_card.pokemon_card_image_id) as f
      loop
        perform public.market_sold_enqueue(v_card.pokemon_card_image_id, v_finish, 99);
      end loop;
    end if;
  end loop;

  update public.listing_catalog_meta
  set
    tcgcsv_catalog_generation = tcgcsv_catalog_generation + 1,
    tcgcsv_ingest_running = false,
    updated_at = now()
  where id = true
  returning tcgcsv_catalog_generation into v_new_generation;

  v_duration_ms := (extract(epoch from (clock_timestamp() - v_start)) * 1000)::int;

  insert into public.catalog_finalize_log (
    generation, hot_mover_count, triggered_by, duration_ms, delta_refresh_ms
  )
  values (v_new_generation, v_hot_count, p_triggered_by, v_duration_ms, v_delta_ms);

  return v_new_generation;
end;
$function$;
