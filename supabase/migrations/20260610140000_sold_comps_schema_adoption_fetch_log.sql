-- ---------------------------------------------------------------------------
-- Phase 1 of SOLD_COMPS_RELIABILITY_PLAN.md — schema adoption + observability.
--
-- 1. Formally adopt columns that existed in prod but in no migration
--    (min/max/most-recent sold), so fresh databases match prod. The worker
--    now populates them from Finding results (EndTimeSoonest ordering).
-- 2. Add `source` so every comp value is traceable to where it came from
--    (finding_api | browse_estimate | pricecharting | observed |
--    marketplace_insights). Text, not enum — Phase 2 adds sources.
-- 3. market_sold_fetch_log: one row per worker run for health monitoring,
--    plus a 24h health view. Pruned to 30 days daily.
-- ---------------------------------------------------------------------------

alter table public.market_sold_comps
  add column if not exists min_price_cents              int,
  add column if not exists max_price_cents              int,
  add column if not exists most_recent_sold_price_cents int,
  add column if not exists most_recent_sold_end_at      timestamptz,
  add column if not exists source                       text;

alter table public.market_sold_comp_snapshots
  add column if not exists min_price_cents              int,
  add column if not exists max_price_cents              int,
  add column if not exists most_recent_sold_price_cents int,
  add column if not exists most_recent_sold_end_at      timestamptz,
  add column if not exists source                       text;

-- ---------------------------------------------------------------------------
-- market_sold_fetch_log — per-run worker summary.
-- ---------------------------------------------------------------------------
create table public.market_sold_fetch_log (
  id                    uuid        primary key default gen_random_uuid(),
  ran_at                timestamptz not null default now(),
  items_dequeued        int         not null default 0,
  processed             int         not null default 0,
  empty_results         int         not null default 0,
  error_count           int         not null default 0,
  budget_exhausted      boolean     not null default false,
  time_budget_exhausted boolean     not null default false,
  duration_ms           int,
  first_error           text
);

create index idx_market_sold_fetch_log_ran_at
  on public.market_sold_fetch_log (ran_at desc);

alter table public.market_sold_fetch_log enable row level security;

create policy "service_role full access" on public.market_sold_fetch_log
  using (auth.role() = 'service_role');

create policy "authenticated read" on public.market_sold_fetch_log
  for select using (auth.role() = 'authenticated');

grant all    on public.market_sold_fetch_log to service_role;
grant select on public.market_sold_fetch_log to authenticated;

-- Health at a glance: success rate over the trailing 24 hours.
create or replace view public.market_sold_fetch_health as
select
  count(*)                                          as runs_24h,
  coalesce(sum(items_dequeued), 0)                  as items_dequeued,
  coalesce(sum(processed), 0)                       as processed,
  coalesce(sum(empty_results), 0)                   as empty_results,
  coalesce(sum(error_count), 0)                     as errors,
  count(*) filter (where time_budget_exhausted)     as time_budget_hits,
  count(*) filter (where budget_exhausted)          as api_budget_hits,
  max(ran_at)                                       as last_run_at
from public.market_sold_fetch_log
where ran_at > now() - interval '24 hours';

grant select on public.market_sold_fetch_health to authenticated, service_role;

-- Prune fetch log to 30 days, daily.
select cron.schedule(
  'market-sold-fetch-log-prune',
  '25 1 * * *',
  $$ delete from public.market_sold_fetch_log where ran_at < now() - interval '30 days' $$
);
