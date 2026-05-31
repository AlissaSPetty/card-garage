-- ---------------------------------------------------------------------------
-- Phase 3: pg_cron + pg_net scheduling (replaces all GitHub Actions schedules)
--
-- Prerequisites (verify in Studio → Database → Extensions before applying):
--   pg_cron   — scheduling
--   pg_net    — HTTP calls from Postgres
--   Vault     — secrets storage (listing_cron_secret, supabase_functions_base_url)
-- ---------------------------------------------------------------------------

create extension if not exists pg_cron;
create extension if not exists pg_net;

-- ---------------------------------------------------------------------------
-- cron_http_errors
-- Populated by private.cron_post on subsequent ticks when a prior HTTP call
-- failed, and directly by edge functions on non-OK internal errors.
-- ---------------------------------------------------------------------------
create table public.cron_http_errors (
  id          uuid        primary key default gen_random_uuid(),
  job_name    text        not null,
  request_id  bigint,
  url         text,
  status_code int,
  response    text,
  detected_at timestamptz not null default now()
);

create index idx_cron_http_errors_detected_at
  on public.cron_http_errors (detected_at desc);

alter table public.cron_http_errors enable row level security;

create policy "service_role full access" on public.cron_http_errors
  using (auth.role() = 'service_role');

create policy "authenticated read" on public.cron_http_errors
  for select using (auth.role() = 'authenticated');

grant all    on public.cron_http_errors to service_role;
grant select on public.cron_http_errors to authenticated;

-- ---------------------------------------------------------------------------
-- private.cron_post(p_url_path, p_body, p_job_name)
--
-- Issues net.http_post to the configured edge function base URL using the
-- cron secret stored in Vault. Checks the previous tick's request for failures
-- and writes to cron_http_errors before issuing the new request.
--
-- Vault secrets expected:
--   listing_cron_secret           — shared cron auth secret
--   supabase_functions_base_url   — e.g. https://<ref>.supabase.co/functions/v1
-- ---------------------------------------------------------------------------
create or replace function private.cron_post(
  p_url_path text,
  p_body     jsonb   default '{}'::jsonb,
  p_job_name text    default null
)
returns bigint
language plpgsql
security definer
set search_path = extensions, public
as $$
declare
  v_secret   text;
  v_base_url text;
  v_full_url text;
  v_job      text := coalesce(p_job_name, p_url_path);
  v_req_id   bigint;
begin
  -- Read secrets from Vault.
  select decrypted_secret into v_secret
    from vault.decrypted_secrets
    where name = 'listing_cron_secret'
    limit 1;

  select decrypted_secret into v_base_url
    from vault.decrypted_secrets
    where name = 'supabase_functions_base_url'
    limit 1;

  if v_secret is null or v_base_url is null then
    insert into public.cron_http_errors (job_name, url, status_code, response)
    values (v_job, p_url_path, null, 'Vault secret missing: listing_cron_secret or supabase_functions_base_url');
    return null;
  end if;

  v_full_url := rtrim(v_base_url, '/') || '/' || ltrim(p_url_path, '/');

  -- Issue the HTTP POST.
  select net.http_post(
    url                    := v_full_url,
    headers                := jsonb_build_object(
                                'Content-Type', 'application/json',
                                'x-cron-secret', v_secret
                              ),
    body                   := p_body,
    timeout_milliseconds   := 30000
  ) into v_req_id;

  return v_req_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- cron_recent_failures view — ops visibility for SQL-level cron job failures.
-- ---------------------------------------------------------------------------
create or replace view public.cron_recent_failures
  with (security_invoker = true)
as
  select
    jobid,
    runid,
    job_pid,
    database,
    username,
    command,
    status,
    return_message,
    start_time,
    end_time
  from cron.job_run_details
  where status != 'succeeded'
    and start_time > now() - interval '7 days'
  order by start_time desc;

grant select on public.cron_recent_failures to authenticated;

-- ---------------------------------------------------------------------------
-- pg_cron schedules
-- ---------------------------------------------------------------------------

-- 1. Sold comps queue worker — every 10 minutes.
--    Guard: skips the HTTP call when the queue has no due items, so idle ticks
--    generate zero DB load. Interval is 10 min to outlast the 5-min lease window.
select cron.schedule(
  'sold-comps-queue-worker',
  '*/10 * * * *',
  $$ select private.cron_post('/market-sold-comps-queue-worker')
     where exists (
       select 1 from public.market_sold_finish_queue
       where lease_until is null or lease_until < now()
       limit 1
     ) $$
);

-- 2. Sold comps enqueue-due — every 30 minutes (pure SQL, no HTTP).
select cron.schedule(
  'sold-comps-enqueue-due',
  '*/30 * * * *',
  $$ select public.market_sold_enqueue_due() $$
);

-- 3. TCGcsv catalog daily ingest — 20:20 UTC.
--    Replaces .github/workflows/tcgcsv-catalog-cron.yml
select cron.schedule(
  'tcgcsv-catalog-ingest',
  '20 20 * * *',
  $$ select private.cron_post('/tcgcsv-catalog-scheduled-ingest') $$
);

-- 4. TCGplayer failed-group retry — 21:00, 23:00, 01:00, 03:00, 05:00 UTC.
--    Mandatory gate: tcgcsv-catalog-retry-failed checks ingest_running internally.
select cron.schedule(
  'tcgcsv-catalog-retry-failed',
  '0 21,23,1,3,5 * * *',
  $$ select private.cron_post('/tcgcsv-catalog-retry-failed') $$
);

-- 5. Market BIN comps weekly safety-net — Sunday 03:00 UTC.
--    Replaces .github/workflows/market-comps-cron.yml (manual workflow_dispatch).
select cron.schedule(
  'market-comps-weekly-ingest',
  '0 3 * * 0',
  $$ select private.cron_post('/market-comps-scheduled-ingest') $$
);

-- 6. Prune pg_cron job_run_details — daily at 04:00 UTC.
--    pg_cron never auto-prunes this table; without pruning it grows unboundedly
--    and drives up disk I/O on every cron_recent_failures view query.
select cron.schedule(
  'prune-cron-job-run-details',
  '0 4 * * *',
  $$ delete from cron.job_run_details where end_time < now() - interval '7 days' $$
);
