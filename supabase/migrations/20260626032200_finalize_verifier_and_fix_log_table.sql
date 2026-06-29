-- Two fixes in one migration:
--
-- 1. Fix finalize_listing_catalog_generation_bump() — both overloads were
--    recreated by 20260625032203 and 20260625040000 referencing catalog_finalize_log,
--    which was dropped in 20260622030000_ingest_run_log. Every finalize call since
--    then threw "relation catalog_finalize_log does not exist", rolling back the
--    entire transaction and leaving ingest_running stuck true.
--    This recreation restores ingest_run_log writes and preserves the new-entrant
--    enqueue logic from 20260625040000.
--
-- 2. Add verify_catalog_finalize_if_recent_ingest() — a targeted watchdog that
--    fires only in the ~20-minute window after a catalog ingest completes. If
--    dashboard_hot_movers hasn't been updated today it calls finalize and logs the
--    outcome to ingest_run_log (function_name = 'catalog-finalize-verifier').
--    Scheduled */10 so it can catch a missed finalize within one polling window.

-- ── 1a. Fix no-arg overload ────────────────────────────────────────────────────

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

  insert into public.ingest_run_log (
    function_name, triggered_by, ok, done, items_processed, meta
  )
  values (
    'catalog-finalize',
    'manual',
    true,
    true,
    v_hot_count,
    jsonb_build_object('generation', v_new_generation)
  );

  return v_new_generation;
end;
$function$;


-- ── 1b. Fix p_triggered_by overload ───────────────────────────────────────────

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

  insert into public.ingest_run_log (
    function_name, triggered_by, ok, done,
    duration_ms, items_processed, meta
  )
  values (
    'catalog-finalize',
    p_triggered_by,
    true,
    true,
    v_duration_ms,
    v_hot_count,
    jsonb_build_object('generation', v_new_generation, 'delta_refresh_ms', v_delta_ms)
  );

  return v_new_generation;
end;
$function$;


-- ── 2. Post-ingest finalize verifier ──────────────────────────────────────────
--
-- Fires only when a catalog ingest completed in the last 20 minutes and
-- dashboard_hot_movers hasn't been updated today. On those conditions it calls
-- finalize and logs the outcome to ingest_run_log. Runs every 10 minutes so a
-- missed finalize is caught within one polling window.

CREATE OR REPLACE FUNCTION public.verify_catalog_finalize_if_recent_ingest()
  RETURNS void
  LANGUAGE plpgsql
  SET search_path TO 'public'
  SET statement_timeout TO '12min'
AS $function$
declare
  v_recent_ingest_at  timestamptz;
  v_last_finalize     date;
  v_generation        bigint;
  v_err_msg           text;
  v_start             timestamptz;
begin
  v_start := clock_timestamp();

  -- Only act if an ingest run completed within the last 20 minutes.
  select max(ran_at) into v_recent_ingest_at
    from public.ingest_run_log
   where function_name = 'pokemon-card-images-ingest'
     and done = true
     and ran_at > now() - interval '20 minutes';

  if v_recent_ingest_at is null then
    return;
  end if;

  -- Only act if hot movers haven't been updated today (finalize still needed).
  select coalesce(max(updated_at)::date, '1970-01-01'::date)
    into v_last_finalize
    from public.dashboard_hot_movers;

  if v_last_finalize >= current_date then
    return;
  end if;

  begin
    select public.finalize_listing_catalog_generation_bump('verifier')
      into v_generation;

    insert into public.ingest_run_log (
      function_name, triggered_by, ok, done, duration_ms, meta
    ) values (
      'catalog-finalize-verifier',
      'cron',
      true,
      true,
      (extract(epoch from (clock_timestamp() - v_start)) * 1000)::int,
      jsonb_build_object(
        'generation', v_generation,
        'ingest_completed_at', v_recent_ingest_at
      )
    );
  exception when others then
    get stacked diagnostics v_err_msg = message_text;
    insert into public.ingest_run_log (
      function_name, triggered_by, ok, done, duration_ms, error_summary, meta
    ) values (
      'catalog-finalize-verifier',
      'cron',
      false,
      true,
      (extract(epoch from (clock_timestamp() - v_start)) * 1000)::int,
      v_err_msg,
      jsonb_build_object('ingest_completed_at', v_recent_ingest_at)
    );
  end;
end;
$function$;

SELECT cron.schedule(
  'catalog-finalize-verifier',
  '*/10 * * * *',
  $$ SELECT public.verify_catalog_finalize_if_recent_ingest() $$
);
