-- Rename the eBay Finding budget to reflect its true role.
--
-- The eBay Finding API was decommissioned 2025-02-05. `ebay_finding_budget` +
-- consume_finding_call() no longer cap Finding calls — they are now a generic
-- per-day rate limiter over the whole observed → PPT → Browse sold-fetch chain.
-- Rename to match. Behavior is IDENTICAL: same daily_cap (5000), same refill
-- (4/min), same peek (p_n=0) / consume (p_n>0) semantics.
--
-- The table rename carries RLS policies ("service_role full access",
-- "operator read") and grants along automatically. The FUNCTION body is NOT
-- rewritten by a table rename (it references the table by name + %rowtype), so
-- we recreate it against the new table and drop the old one.

alter table public.ebay_finding_budget rename to sold_fetch_budget;

-- ---------------------------------------------------------------------------
-- consume_sold_fetch_call(p_n int default 1) → boolean
--
-- Token-bucket consumption for the sold-comps fetch chain.
--
-- p_n = 0: peek — triggers lazy refill then returns true if tokens > 0 (no consumption).
-- p_n > 0: atomically subtract p_n tokens; returns false if daily_cap would be exceeded
--          or the current token bucket is insufficient.
--
-- Called by the sold-comps queue worker before each fetch. Identical body to the
-- former consume_finding_call(), pointed at sold_fetch_budget.
-- ---------------------------------------------------------------------------
create or replace function public.consume_sold_fetch_call(p_n int default 1)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_day          date        := (now() at time zone 'utc')::date;
  v_budget       public.sold_fetch_budget%rowtype;
  v_elapsed_min  float;
  v_refill       int;
  v_max_tokens   int;
begin
  -- Ensure today's row exists.  Inherits daily_cap/refill_per_minute from the
  -- most-recently inserted past row so that an ops update carries forward;
  -- falls back to column defaults (5000 / 4) when no prior row exists.
  insert into public.sold_fetch_budget (
    day_utc, calls_used, daily_cap, refill_per_minute, tokens_available, last_refill_at
  )
  select
    v_day,
    0,
    coalesce((select daily_cap         from public.sold_fetch_budget where day_utc < v_day order by day_utc desc limit 1), 5000),
    coalesce((select refill_per_minute from public.sold_fetch_budget where day_utc < v_day order by day_utc desc limit 1), 4),
    coalesce((select daily_cap         from public.sold_fetch_budget where day_utc < v_day order by day_utc desc limit 1), 5000),
    now()
  on conflict (day_utc) do nothing;

  select * into v_budget
  from public.sold_fetch_budget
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
      update public.sold_fetch_budget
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
  update public.sold_fetch_budget
    set calls_used       = calls_used + p_n,
        tokens_available = tokens_available - p_n
    where day_utc = v_day;

  return true;
end;
$$;

drop function if exists public.consume_finding_call(int);

-- SECURITY DEFINER worker-only function (invariant #9): explicit service_role
-- grant, revoke the implicit EXECUTE-to-PUBLIC.
grant execute on function public.consume_sold_fetch_call(int) to service_role;
revoke execute on function public.consume_sold_fetch_call(int) from public, anon, authenticated;
