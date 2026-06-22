-- Split PPT budget into two isolated buckets: 'hot_mover' and 'sweep'.
-- Prevents hot movers and background sweep from starving each other.
-- Each bucket gets 48 credits/day (total 96 = same as before).

alter table public.ppt_api_budget
  add column bucket text not null default 'sweep';

-- Existing rows are all sweep usage — update cap to 48 per bucket.
update public.ppt_api_budget set daily_cap = 48;

-- Drop old single-column PK, replace with composite.
alter table public.ppt_api_budget drop constraint ppt_api_budget_pkey;
alter table public.ppt_api_budget add primary key (day_utc, bucket);

-- Seed today's hot_mover bucket so the first call doesn't race.
insert into public.ppt_api_budget (day_utc, bucket, calls_used, daily_cap)
values ((now() at time zone 'utc')::date, 'hot_mover', 0, 48)
on conflict (day_utc, bucket) do nothing;

-- Update consume_ppt_call to accept a bucket parameter.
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
      48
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
