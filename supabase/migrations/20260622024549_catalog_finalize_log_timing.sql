-- Add triggered_by, duration_ms, and delta_refresh_ms to catalog_finalize_log.
-- Update finalize to accept a p_triggered_by label and capture wall-clock timing.
-- Update maybe_finalize_catalog_generation to pass 'safety_net'.

alter table public.catalog_finalize_log
  add column triggered_by    text not null default 'manual',
  add column duration_ms     int  not null default 0,
  add column delta_refresh_ms int not null default 0;

create or replace function public.finalize_listing_catalog_generation_bump(
  p_triggered_by text default 'manual'
)
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  v_new_generation  bigint;
  v_hot_count       int;
  v_start           timestamptz;
  v_delta_start     timestamptz;
  v_delta_ms        int;
  v_duration_ms     int;
begin
  v_start := clock_timestamp();

  v_delta_start := clock_timestamp();
  perform public.refresh_tcgplayer_price_deltas();
  v_delta_ms := (extract(epoch from (clock_timestamp() - v_delta_start)) * 1000)::int;

  lock table public.listing_catalog_meta in row exclusive mode;
  lock table public.dashboard_hot_movers in row exclusive mode;

  delete from public.dashboard_hot_movers;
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
    and v.card_number is not null
  limit 24;

  get diagnostics v_hot_count = row_count;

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
$$;

-- Pass 'safety_net' so log rows are distinguishable from cron/manual runs.
create or replace function public.maybe_finalize_catalog_generation()
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_ingest_running boolean;
  v_groups_today   bigint;
  v_groups_total   bigint;
  v_last_finalize  date;
begin
  select tcgcsv_ingest_running
  into v_ingest_running
  from listing_catalog_meta
  limit 1;

  if v_ingest_running then
    return;
  end if;

  select count(*) into v_groups_total
  from tcgcsv_group_last_success_date;

  if v_groups_total = 0 then
    return;
  end if;

  select count(*) into v_groups_today
  from tcgcsv_group_last_success_date
  where last_success_date = current_date;

  if v_groups_today < v_groups_total then
    return;
  end if;

  select coalesce(max(updated_at)::date, '1970-01-01')
  into v_last_finalize
  from dashboard_hot_movers;

  if v_last_finalize >= current_date then
    return;
  end if;

  perform public.finalize_listing_catalog_generation_bump('safety_net');
end;
$$;
