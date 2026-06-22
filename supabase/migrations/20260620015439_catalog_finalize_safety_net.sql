-- Safety-net: fire finalize_listing_catalog_generation_bump() if all catalog
-- groups were processed today but finalize didn't run (e.g. because the Edge
-- Function was killed mid-execution before reaching the done path).
--
-- Runs every 30 minutes. No-ops when:
--   • ingest is still in progress (ingest_running = true)
--   • not all known groups have a success record for today
--   • finalize already ran today (dashboard_hot_movers updated today)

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

  -- dashboard_hot_movers.updated_at is only written by finalize, so its date
  -- tells us whether finalize already ran for today's data.
  select coalesce(max(updated_at)::date, '1970-01-01')
  into v_last_finalize
  from dashboard_hot_movers;

  if v_last_finalize >= current_date then
    return;
  end if;

  perform finalize_listing_catalog_generation_bump();
end;
$$;

select cron.schedule(
  'catalog-finalize-safety-net',
  '*/30 * * * *',
  $$ select public.maybe_finalize_catalog_generation() $$
);
