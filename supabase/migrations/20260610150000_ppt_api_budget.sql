-- ---------------------------------------------------------------------------
-- Phase 2 of SOLD_COMPS_RELIABILITY_PLAN.md — PokemonPriceTracker call budget.
--
-- Free tier: 100 credits/day (each includeEbay card fetch costs 2). Simple
-- daily counter — no token-bucket refill needed at this volume. Default cap
-- 96 leaves headroom for manual testing.
-- ---------------------------------------------------------------------------

create table public.ppt_api_budget (
  day_utc    date primary key,
  calls_used int  not null default 0,
  daily_cap  int  not null default 96
);

alter table public.ppt_api_budget enable row level security;

create policy "service_role full access" on public.ppt_api_budget
  using (auth.role() = 'service_role');

create policy "authenticated read" on public.ppt_api_budget
  for select using (auth.role() = 'authenticated');

grant all    on public.ppt_api_budget to service_role;
grant select on public.ppt_api_budget to authenticated;

-- consume_ppt_call(p_n) → boolean. p_n = credits to consume (2 per card
-- fetch with includeEbay). Inherits daily_cap from the most recent past row
-- so ops tuning carries forward.
create or replace function public.consume_ppt_call(p_n int default 2)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_day date := (now() at time zone 'utc')::date;
  v_row public.ppt_api_budget%rowtype;
begin
  insert into public.ppt_api_budget (day_utc, calls_used, daily_cap)
  select
    v_day,
    0,
    coalesce((select daily_cap from public.ppt_api_budget where day_utc < v_day order by day_utc desc limit 1), 96)
  on conflict (day_utc) do nothing;

  select * into v_row
  from public.ppt_api_budget
  where day_utc = v_day
  for update;

  if v_row.calls_used + p_n > v_row.daily_cap then
    return false;
  end if;

  update public.ppt_api_budget
    set calls_used = calls_used + p_n
    where day_utc = v_day;

  return true;
end;
$$;

grant execute on function public.consume_ppt_call(int) to service_role;
