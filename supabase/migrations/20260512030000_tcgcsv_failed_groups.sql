-- ---------------------------------------------------------------------------
-- Phase 3: TCGplayer per-group failure tracking
--
-- Enables selective retry of only the groups that failed the nightly ingest
-- without re-fetching groups that already succeeded today.
-- ---------------------------------------------------------------------------

-- Tracks groups that failed during today's ingest run.
-- Successful processing deletes the row; the retry edge function refuses groups
-- whose attempts >= max_attempts.
create table public.tcgcsv_ingest_failed_groups (
  group_id        int         primary key,
  name            text,
  ingest_run_date date        not null default (now() at time zone 'utc')::date,
  attempts        int         not null default 0,
  max_attempts    int         not null default 3,
  last_attempt_at timestamptz,
  last_error      text
);

create index idx_tcgcsv_ingest_failed_groups_run_date
  on public.tcgcsv_ingest_failed_groups (ingest_run_date);

alter table public.tcgcsv_ingest_failed_groups enable row level security;

create policy "service_role full access" on public.tcgcsv_ingest_failed_groups
  using (auth.role() = 'service_role');

create policy "authenticated read" on public.tcgcsv_ingest_failed_groups
  for select using (auth.role() = 'authenticated');

grant all    on public.tcgcsv_ingest_failed_groups to service_role;
grant select on public.tcgcsv_ingest_failed_groups to authenticated;

-- Permanent per-group success log. Upserted on every successful group
-- regardless of mode. Used for same-day skip in non-targetGroupIds runs.
create table public.tcgcsv_group_last_success_date (
  group_id          int  primary key,
  last_success_date date not null
);

alter table public.tcgcsv_group_last_success_date enable row level security;

create policy "service_role full access" on public.tcgcsv_group_last_success_date
  using (auth.role() = 'service_role');

create policy "authenticated read" on public.tcgcsv_group_last_success_date
  for select using (auth.role() = 'authenticated');

grant all    on public.tcgcsv_group_last_success_date to service_role;
grant select on public.tcgcsv_group_last_success_date to authenticated;
