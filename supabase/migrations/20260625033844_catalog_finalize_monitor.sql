-- catalog_finalize_monitor
--
-- Three additions:
--
-- 1. catalog_finalize_status() — single-row diagnostic: is finalize needed?
-- 2. force_catalog_finalize()  — clears stuck lock + runs finalize in one call
-- 3. maybe_finalize_catalog_generation() — now catches exceptions and logs
--    failed attempts to ingest_run_log so they are no longer invisible

-- ── 1. catalog_finalize_status() ─────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.catalog_finalize_status()
RETURNS TABLE (
  ingest_running    boolean,
  generation        bigint,
  hot_movers_date   date,
  needs_finalize    boolean,
  groups_done_today bigint,
  groups_total      bigint
)
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path TO 'public'
AS $$
  SELECT
    m.tcgcsv_ingest_running,
    m.tcgcsv_catalog_generation,
    (SELECT max(updated_at)::date FROM dashboard_hot_movers),
    coalesce((SELECT max(updated_at)::date FROM dashboard_hot_movers), '1970-01-01'::date) < current_date,
    (SELECT count(*) FROM tcgcsv_group_last_success_date WHERE last_success_date = current_date),
    (SELECT count(*) FROM tcgcsv_group_last_success_date)
  FROM listing_catalog_meta m;
$$;

-- ── 2. force_catalog_finalize() ──────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.force_catalog_finalize()
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
SET statement_timeout TO '10min'
AS $$
begin
  perform public.set_listing_catalog_ingest_running(false);
  return public.finalize_listing_catalog_generation_bump('manual');
end;
$$;

-- ── 3. maybe_finalize_catalog_generation() with exception logging ─────────────

CREATE OR REPLACE FUNCTION public.maybe_finalize_catalog_generation()
RETURNS void
LANGUAGE plpgsql
SET search_path TO 'public'
AS $function$
declare
  v_ingest_running boolean;
  v_groups_today   bigint;
  v_groups_total   bigint;
  v_last_finalize  date;
  v_err_msg        text;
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

  begin
    perform public.finalize_listing_catalog_generation_bump('safety_net');
  exception when others then
    get stacked diagnostics v_err_msg = message_text;
    insert into public.ingest_run_log (function_name, triggered_by, ok, done, error_summary)
    values ('catalog-finalize', 'safety_net', false, true, v_err_msg);
  end;
end;
$function$;
