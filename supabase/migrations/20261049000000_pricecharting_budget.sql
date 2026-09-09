-- 20261049000000_pricecharting_budget.sql
--
-- Daily call budget for the PriceCharting sold-comp source.
--
-- Modelled on consume_ppt_call() (20260610150000 / 20260622032000 /
-- 20261018000000): a per-day counter row, a SECURITY DEFINER consume function
-- that seeds the day from the most recent prior day's cap (so operator tuning
-- carries forward) and refuses once the cap is reached.
--
-- Cap = 500 calls/day. PriceCharting's published limit is 1 call/SECOND
-- (~86,400/day), so 500 is nowhere near the vendor ceiling — it is OUR
-- self-imposed bound, sized to the actual need and revisable upward:
--   * the source only fires for cards observed+PPT could not serve,
--   * for ONE finish per card (the Holo-else-Normal target), and
--   * a card costs at most 2 calls (one resolve, one fetch) on its FIRST pass
--     and exactly 1 thereafter, because the id resolution is cached in
--     pokemon_card_pricecharting_id.
-- At the current sold-worker throughput (tranche 80 cards/hr) that lands well
-- under 500/day. The cap exists to make a runaway loop bounded and visible, not
-- to ration a scarce resource — if it is ever hit, raise it here rather than
-- adding a second throttle.
--
-- Deliberately a SEPARATE table from ppt_api_budget: mixing two vendors'
-- counters in one table would make a cap change for one silently reachable by
-- the other's carry-forward seed.
--
-- The 1-call/sec rate limit is NOT enforced here. The sold worker already
-- spaces its per-item work (MARKET_SOLD_COMPS_SEARCH_DELAY_MS, default 3000 ms)
-- and is single-writer under the worker lock, so calls cannot burst.

create table if not exists public.pricecharting_api_budget (
  day_utc    date primary key,
  calls_used int not null default 0 check (calls_used >= 0),
  daily_cap  int not null default 500 check (daily_cap >= 0)
);

comment on table public.pricecharting_api_budget is
  'Daily PriceCharting API call counter (one row per UTC day). Sole writer: consume_pricecharting_call(). Cap is self-imposed (vendor allows ~86,400/day at 1 call/sec) and exists to bound a runaway loop.';

alter table public.pricecharting_api_budget enable row level security;

drop policy if exists "service_role full access" on public.pricecharting_api_budget;
create policy "service_role full access" on public.pricecharting_api_budget
  using (auth.role() = 'service_role');

-- Operator-only read (invariant #8) — the PPT table's blanket
-- "authenticated read" policy predates that rule and is not copied here.
drop policy if exists pricecharting_api_budget_operator_read on public.pricecharting_api_budget;
create policy pricecharting_api_budget_operator_read on public.pricecharting_api_budget
  for select using ((select public.is_operator()));

grant all    on public.pricecharting_api_budget to service_role;
grant select on public.pricecharting_api_budget to authenticated;

-- consume_pricecharting_call(p_bucket, p_cost) -> boolean.
--
-- p_bucket is accepted for signature parity with consume_ppt_call() and for
-- forward compatibility, but there is currently ONE budget row per day (the
-- table is keyed on day_utc alone) — every bucket shares it. That is
-- deliberate: PriceCharting has a single flat rate limit, so splitting the
-- allowance by caller would create starvation without buying anything. If a
-- split is ever needed, add a `bucket` column and widen the PK, exactly as
-- 20260622032000 did for PPT.
create or replace function public.consume_pricecharting_call(
  p_bucket text default 'sweep',
  p_cost   int  default 1
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_day date := (now() at time zone 'utc')::date;
  v_row public.pricecharting_api_budget%rowtype;
begin
  if p_cost is null or p_cost <= 0 then
    return true;  -- nothing to consume
  end if;

  -- Seed today's row, carrying yesterday's (or the most recent prior) cap
  -- forward so an operator's tuning survives the date rollover.
  insert into public.pricecharting_api_budget (day_utc, calls_used, daily_cap)
  select
    v_day,
    0,
    coalesce(
      (select b.daily_cap from public.pricecharting_api_budget b
       where b.day_utc < v_day
       order by b.day_utc desc limit 1),
      500
    )
  on conflict (day_utc) do nothing;

  select * into v_row
  from public.pricecharting_api_budget
  where day_utc = v_day
  for update;

  if v_row.calls_used + p_cost > v_row.daily_cap then
    return false;
  end if;

  update public.pricecharting_api_budget
    set calls_used = calls_used + p_cost
    where day_utc = v_day;

  return true;
end;
$$;

comment on function public.consume_pricecharting_call(text, int) is
  'Daily PriceCharting API budget gate. Returns false once the day cap is reached. Worker-only (service_role); NOT a client surface — invariant #9.';

-- Invariant #9: internal SECURITY DEFINER worker function, never an endpoint.
revoke execute on function public.consume_pricecharting_call(text, int)
  from public, anon, authenticated;
grant execute on function public.consume_pricecharting_call(text, int)
  to service_role;
