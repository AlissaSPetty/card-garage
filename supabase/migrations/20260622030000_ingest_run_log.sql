-- Unified run log for all large-data ingest calls.
-- Replaces catalog_finalize_log with a single table keyed by function_name.
-- Each row answers: did this call succeed, was the data complete, and what went wrong?

create table public.ingest_run_log (
  id               bigserial    primary key,
  ran_at           timestamptz  not null default now(),
  -- Which function fired. Values: 'pokemon-card-images-ingest', 'catalog-finalize',
  -- 'market-observed-qty-poll', 'market-comps-ingest' (future callers follow same pattern).
  function_name    text         not null,
  -- How it was triggered: 'cron', 'retry', 'safety_net', 'manual'.
  triggered_by     text         not null default 'cron',
  -- ok=false means the call returned an error or threw. ok=true + done=false means it
  -- completed successfully but did not finish the full dataset (timed out, partial batch).
  ok               bool         not null,
  done             bool         not null default true,
  duration_ms      int,
  -- Generic work-unit counters. Meaning per function:
  --   pokemon-card-images-ingest: groups processed / skipped (same-day) / failed
  --   catalog-finalize:           hot movers populated (items_processed only)
  --   market-observed-qty-poll:   listings polled / skipped / errored  (future)
  items_processed  int,
  items_skipped    int,
  items_failed     int,
  -- Rows written to the primary target table (pokemon_card_images upserts, qty events, etc.).
  rows_written     int,
  -- First error message when ok=false or items_failed > 0. Null on clean runs.
  error_summary    text,
  -- Function-specific overflow. Common keys:
  --   pokemon-card-images-ingest: { total_groups }
  --   catalog-finalize:           { generation, delta_refresh_ms }
  meta             jsonb
);

-- Most queries filter by function and scan recent rows.
create index on public.ingest_run_log (function_name, ran_at desc);

alter table public.ingest_run_log enable row level security;

create policy "authenticated read"
  on public.ingest_run_log
  for select to authenticated using (true);

-- Prune rows older than p_days (default 30). Called by pg_cron.
create or replace function public.prune_ingest_run_log(p_days int default 30)
returns void
language sql
security definer
set search_path = public
as $$
  delete from public.ingest_run_log
  where ran_at < now() - (p_days || ' days')::interval;
$$;

select cron.schedule(
  'ingest-run-log-prune',
  '10 2 * * *',
  $$select public.prune_ingest_run_log(30)$$
);

-- Migrate existing catalog_finalize_log rows into ingest_run_log so history is preserved.
insert into public.ingest_run_log (
  ran_at, function_name, triggered_by, ok, done,
  duration_ms, items_processed, meta
)
select
  ran_at,
  'catalog-finalize',
  triggered_by,
  true,
  true,
  duration_ms,
  hot_mover_count,
  jsonb_build_object('generation', generation, 'delta_refresh_ms', delta_refresh_ms)
from public.catalog_finalize_log;

drop table public.catalog_finalize_log;

-- Update finalize to write to ingest_run_log instead of the dropped table.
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
$$;
