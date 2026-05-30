-- Token-bucket table for the eBay Finding API daily call cap.
-- One row per UTC day; lazily created on the first call of each day.
-- Operators may UPDATE daily_cap / refill_per_minute on today's row to tune limits.
create table public.ebay_finding_budget (
  day_utc           date        primary key,
  calls_used        int         not null default 0,
  daily_cap         int         not null default 5000,
  -- floor(5000 / 1440) ≈ 3; use 4 for a small headroom buffer
  refill_per_minute int         not null default 4,
  tokens_available  int         not null default 5000,
  last_refill_at    timestamptz not null default now()
);

alter table public.ebay_finding_budget enable row level security;

-- Operators read via Studio/psql; queue worker reads/writes via service_role.
create policy "service_role full access" on public.ebay_finding_budget
  using (auth.role() = 'service_role');

create policy "authenticated read" on public.ebay_finding_budget
  for select using (auth.role() = 'authenticated');

grant all   on public.ebay_finding_budget to service_role;
grant select on public.ebay_finding_budget to authenticated;

-- ---------------------------------------------------------------------------
-- consume_finding_call(p_n int default 1) → boolean
--
-- Token-bucket consumption for the Finding API.
--
-- p_n = 0: peek — triggers lazy refill then returns true if tokens > 0 (no consumption).
-- p_n > 0: atomically subtract p_n tokens; returns false if daily_cap would be exceeded
--          or the current token bucket is insufficient.
--
-- Called by the queue worker before each Finding request (Phase 2+).
-- ---------------------------------------------------------------------------
create or replace function public.consume_finding_call(p_n int default 1)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_day          date        := (now() at time zone 'utc')::date;
  v_budget       public.ebay_finding_budget%rowtype;
  v_elapsed_min  float;
  v_refill       int;
  v_max_tokens   int;
begin
  -- Ensure today's row exists.  Inherits daily_cap/refill_per_minute from the
  -- most-recently inserted past row so that an ops update carries forward;
  -- falls back to column defaults (5000 / 4) when no prior row exists.
  insert into public.ebay_finding_budget (
    day_utc, calls_used, daily_cap, refill_per_minute, tokens_available, last_refill_at
  )
  select
    v_day,
    0,
    coalesce((select daily_cap         from public.ebay_finding_budget where day_utc < v_day order by day_utc desc limit 1), 5000),
    coalesce((select refill_per_minute from public.ebay_finding_budget where day_utc < v_day order by day_utc desc limit 1), 4),
    coalesce((select daily_cap         from public.ebay_finding_budget where day_utc < v_day order by day_utc desc limit 1), 5000),
    now()
  on conflict (day_utc) do nothing;

  select * into v_budget
  from public.ebay_finding_budget
  where day_utc = v_day
  for update;

  -- Lazy refill: advance by whole minutes elapsed since last_refill_at.
  -- tokens_available is bounded by (daily_cap - calls_used) so refills never
  -- exceed the remaining daily allowance.
  v_elapsed_min := extract(epoch from (now() - v_budget.last_refill_at)) / 60.0;
  if v_elapsed_min >= 1.0 then
    v_refill := floor(v_elapsed_min * v_budget.refill_per_minute)::int;
    if v_refill > 0 then
      v_max_tokens           := greatest(0, v_budget.daily_cap - v_budget.calls_used);
      v_budget.tokens_available :=
        least(v_max_tokens, v_budget.tokens_available + v_refill);
      -- Advance last_refill_at by consumed whole-minute intervals (avoids drift).
      v_budget.last_refill_at :=
        v_budget.last_refill_at + (floor(v_elapsed_min)::int * interval '1 minute');
      update public.ebay_finding_budget
        set tokens_available = v_budget.tokens_available,
            last_refill_at   = v_budget.last_refill_at
        where day_utc = v_day;
    end if;
  end if;

  -- Peek: return availability without consuming.
  if p_n = 0 then
    return v_budget.tokens_available > 0;
  end if;

  -- Hard daily cap check.
  if v_budget.calls_used + p_n > v_budget.daily_cap then
    return false;
  end if;

  -- Token availability check.
  if v_budget.tokens_available < p_n then
    return false;
  end if;

  -- Consume tokens.
  update public.ebay_finding_budget
    set calls_used       = calls_used + p_n,
        tokens_available = tokens_available - p_n
    where day_utc = v_day;

  return true;
end;
$$;

grant execute on function public.consume_finding_call(int) to service_role;
