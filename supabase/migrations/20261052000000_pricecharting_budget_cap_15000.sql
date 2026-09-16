-- 20261052000000_pricecharting_budget_cap_15000.sql
--
-- Raise the PriceCharting daily call cap 500 -> 15,000.
--
-- The 500 cap in 20261049000000 was sized for the original tail-only use:
-- cards observed+PPT couldn't serve, one finish per card, 2 calls on first
-- pass and 1 thereafter. The planned daily enqueuer (full sweep of all
-- mapped cards + sealed) needs ~7,000-8,000 calls/day at current catalog
-- size (4,600 mapped singles + 2,561 sealed); 15,000 gives comfortable
-- headroom as the mapping table fills in and stays well under the vendor's
-- ~86,400/day (1 call/sec) ceiling.
--
-- Three things updated together so they stay consistent:
--   1. Column default  — seeds new day rows at 15,000.
--   2. Function seed   — the carry-forward fallback (no prior day row) is
--                        also updated so a fresh environment gets 15,000.
--   3. Today's row     — bumped immediately if it already exists so the
--                        new cap takes effect today, not tomorrow.

alter table public.pricecharting_api_budget
  alter column daily_cap set default 15000;

-- Update today's row if it was already seeded at the old cap.
update public.pricecharting_api_budget
  set daily_cap = 15000
  where day_utc = (now() at time zone 'utc')::date
    and daily_cap = 500;

-- Restate consume_pricecharting_call with the updated fallback constant.
-- All other logic is identical to 20261049000000.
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
    return true;
  end if;

  insert into public.pricecharting_api_budget (day_utc, calls_used, daily_cap)
  select
    v_day,
    0,
    coalesce(
      (select b.daily_cap from public.pricecharting_api_budget b
       where b.day_utc < v_day
       order by b.day_utc desc limit 1),
      15000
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
  'Daily PriceCharting API budget gate. Returns false once the day cap is reached. Cap: 15,000/day (vendor allows ~86,400). Worker-only (service_role); NOT a client surface — invariant #9.';

revoke execute on function public.consume_pricecharting_call(text, int)
  from public, anon, authenticated;
grant execute on function public.consume_pricecharting_call(text, int)
  to service_role;
