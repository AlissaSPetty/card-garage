-- Stage 2: raise the PPT `sweep` bucket daily_cap 4,000 -> 8,000 credits/day.
--
-- Context / gate cleared:
--   Stage 1 (20261013000000: tranche 40->60/hr + MARKET_SOLD_COMPS_BATCH_SIZE
--   10->14) was verified fully absorbed on 2026-08-23 (time_budget_hits 0 over
--   71 runs, queue drained, PPT-stale 1,854->882, never-comped 5,173->4,965).
--   The two-stage plan gated Stage 2 -- pushing sweep past its 4,000 cap
--   (>2,000 lookups/day) -- on confirming the REAL PokemonPriceTracker plan
--   ceiling, which is not stored anywhere in Postgres (daily_cap is only what we
--   set ourselves; the "20,000/day" was just a claim in 20260723000000's header).
--   Confirmed 2026-08-23 against PPT's published tiers + the account owner: the
--   subscription is the **API Plan ($9.99/mo) = 20,000 credits/day** (Free 100 /
--   API 20,000 / Business 200,000 / Enterprise 1,000,000; each /cards call = 2
--   credits, i.e. 10,000 lookups/day; reset midnight UTC; 60 req/min unchanged).
--
-- Margin after this change:
--   hot_mover 2,500 + sweep 8,000 = 10,500 credits/day allocated = ~53% of the
--   20,000 ceiling. Actual spend today is ~990-2,800 credits/day, so this is a
--   PREPARATORY headroom raise, not a response to cap pressure -- the current
--   binding constraint is queue throughput, not the cap (sweep sat well under
--   even 4,000). Raising daily_cap ALLOWS more spend; it does not CAUSE any --
--   spend is driven by actual queue work via consume_ppt_call(). If a later
--   recheck shows spend still nowhere near 8,000, the lever to actually consume
--   it is another throughput bump (tranche/batch), not a further cap raise.
--
-- Stage 3 (raising sweep past 8,000 / toward 20,000, or lifting hot_mover):
--   only if spend later pegs near 8,000. Keep total (hot+sweep) well under
--   20,000; per-minute (60/min) is the other ceiling and is untouched here.
--
-- Mirrors 20260818000000's hot_mover raise: consume_ppt_call() carries the most
-- recent prior day's cap forward when seeding a new day's row, so we update the
-- existing sweep row(s) AND the function's no-prior-row fallback default. The
-- update is guarded (`daily_cap < 8000`) so it only ever raises, never lowers a
-- hand-set higher cap. hot_mover's real cap (2,500) is preserved verbatim.

update public.ppt_api_budget
  set daily_cap = 8000
  where bucket = 'sweep' and daily_cap < 8000;

create or replace function public.consume_ppt_call(
  p_n      integer default 2,
  p_bucket text    default 'sweep'
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_day date := (now() at time zone 'utc')::date;
  v_row public.ppt_api_budget%rowtype;
begin
  insert into public.ppt_api_budget (day_utc, bucket, calls_used, daily_cap)
  select
    v_day,
    p_bucket,
    0,
    coalesce(
      (select daily_cap from public.ppt_api_budget
       where bucket = p_bucket and day_utc < v_day
       order by day_utc desc limit 1),
      case p_bucket when 'hot_mover' then 2500 else 8000 end
    )
  on conflict (day_utc, bucket) do nothing;

  select * into v_row
  from public.ppt_api_budget
  where day_utc = v_day and bucket = p_bucket
  for update;

  if v_row.calls_used + p_n > v_row.daily_cap then
    return false;
  end if;

  update public.ppt_api_budget
    set calls_used = calls_used + p_n
    where day_utc = v_day and bucket = p_bucket;

  return true;
end;
$$;

-- Invariant #9: internal SECURITY DEFINER worker function, not a client surface.
-- create-or-replace preserves the ACL, but re-assert the posture explicitly so
-- it can never regress (matches 20260822000000_revoke_definer_function_execute).
revoke execute on function public.consume_ppt_call(integer, text)
  from public, anon, authenticated;
grant execute on function public.consume_ppt_call(integer, text)
  to service_role;
