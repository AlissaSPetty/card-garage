-- POST-10: portfolio value history + gain/loss.
--
-- One row per user per day, written by the portfolio-snapshot Edge Function
-- (pg_cron daily) using the same blend logic as POST-08's
-- usePortfolioValuation.ts / combineUnitValueCents() (max(tcg, sold),
-- fallback to whichever is present). Backs the /collection value-over-time
-- chart (Collector Pro+ only, per spec AC #3) and lets Free users still see
-- their current-day total unaffected (POST-08 already works without this
-- table).
create table public.portfolio_value_snapshots (
  user_id uuid not null references auth.users (id) on delete cascade,
  snapshot_date date not null,
  total_value_cents bigint not null,
  singles_value_cents bigint not null,
  sealed_value_cents bigint not null,
  created_at timestamptz not null default now(),
  primary key (user_id, snapshot_date)
);

alter table public.portfolio_value_snapshots enable row level security;

create policy "portfolio_value_snapshots_select_own"
  on public.portfolio_value_snapshots
  for select
  to authenticated
  using (user_id = (select auth.uid()));

-- Written only by the portfolio-snapshot Edge Function via the service role
-- (bypasses RLS) — no insert/update policy needed for authenticated users,
-- same pattern as market_sold_comps (single-writer invariant).

-- Retention: append-only history is the point of this table (drives the
-- chart), but unlike market_sold_comp_snapshots this isn't declared
-- permanent-by-policy in CLAUDE.md — one row/user/day is cheap, but bound
-- growth anyway since the chart only ever reads the last 90 days.
create or replace function public.prune_portfolio_value_snapshots(p_keep_days integer default 400)
returns void
language sql
security definer
set search_path = public
as $$
  delete from public.portfolio_value_snapshots
  where snapshot_date < current_date - p_keep_days;
$$;

select cron.schedule(
  'portfolio-value-snapshots-prune',
  '45 1 * * *',
  $$ select public.prune_portfolio_value_snapshots(400) $$
);

-- Daily, well after both catalog-ingest burst windows (00:20/06:20 UTC) so
-- the day's snapshot reflects the day's prices; time itself isn't otherwise
-- significant (spec suggested ~UTC 21:00).
select cron.schedule(
  'portfolio-value-snapshot',
  '5 21 * * *',
  $$ select private.cron_post('/portfolio-snapshot', '{}'::jsonb, 'portfolio-snapshot') $$
);
