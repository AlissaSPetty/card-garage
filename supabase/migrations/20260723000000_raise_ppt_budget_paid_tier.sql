-- PokemonPriceTracker upgraded to a paid plan: 20,000 credits/day (was the
-- free tier's 100/day, split 48/48 across the hot_mover/sweep buckets since
-- 20260622032000). consume_ppt_call() is the only writer of PPT credits
-- (confirmed via grep — single call site in market_sold_comps_ingest_card.ts,
-- invoked only by the queue worker), so the full 20,000 is free to allocate.
--
-- Sized conservatively below the true ceiling (5,000 credits = 2,500 lookups/
-- day, 25% of budget) rather than maxing it out: PPT's documented per-minute
-- rate limit (60 calls/min) is unaffected by this change, and actual queue
-- worker throughput (~576 items/day at default batch size 4 every 10 min)
-- is the real bottleneck today, not the credit cap. Revisit once
-- ppt_sold_calibration / ppt_lookup_misses show the higher tranche batch is
-- fully absorbed.

update public.ppt_api_budget
  set daily_cap = 1000
  where bucket = 'hot_mover';

update public.ppt_api_budget
  set daily_cap = 4000
  where bucket = 'sweep';

-- Update the fallback cap consume_ppt_call() seeds a bucket with when no
-- prior-day row exists (was a flat 48 for both buckets).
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
      case p_bucket when 'hot_mover' then 1000 else 4000 end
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

-- Widen the hourly PPT sweep tranche so the raised sweep budget actually
-- gets used: 1 card/hour (24/day, 48 credits) was sized to the old 48-credit
-- cap. 20 cards/hour (480/day, 960 credits) leaves headroom in the new
-- 4,000-credit sweep bucket while staying inside the worker's own daily
-- processing capacity.
select cron.unschedule('sold-comps-ppt-tranche');

select cron.schedule(
  'sold-comps-ppt-tranche',
  '45 * * * *',
  $$ select public.market_sold_sweep_background(0, 20) $$
);
