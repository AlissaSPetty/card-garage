-- Watchdog: auto-reset tcgcsv_ingest_running if it has been stuck for more
-- than 2 hours. Runs hourly. Complements the orchestrator self-heal (which
-- only fires when the edge function is actually invoked).

create or replace function public.reset_stale_catalog_ingest_lock(
  p_max_age_minutes int default 120
)
returns boolean
language sql
security definer
set search_path = public
as $$
  update listing_catalog_meta
  set tcgcsv_ingest_running = false,
      updated_at = now()
  where tcgcsv_ingest_running = true
    and updated_at < now() - (p_max_age_minutes || ' minutes')::interval
  returning true;
$$;

select cron.schedule(
  'catalog-ingest-lock-watchdog',
  '10 * * * *',
  $$ select public.reset_stale_catalog_ingest_lock(120) $$
);
