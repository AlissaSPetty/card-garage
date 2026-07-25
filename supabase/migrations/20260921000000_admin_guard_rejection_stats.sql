-- ---------------------------------------------------------------------------
-- Admin: sold write-guard rejection analytics (2026-07-25)
-- ---------------------------------------------------------------------------
-- The AdminPage tile for sold_comp_guard_rejections showed the 20 most recent
-- rows and a badge that rendered `rows.length` — i.e. it displayed "20" for any
-- volume >= 20, whether prod had logged 20 rejections or 20,000. It had in fact
-- logged 15,700 in 30 days, and the tile could not say so.
--
-- Aggregating that client-side is not an option: PostgREST caps a response at
-- 1000 rows, so an honest client-side breakdown means ~16 paginated round-trips
-- and 15k rows over the wire on every /admin load. These three views do the
-- work in Postgres and return ~1 + ~20 + 14 rows total.
--
-- All three are SECURITY INVOKER (the default) with an `(select
-- public.is_operator())` predicate, so a non-operator gets zero rows rather
-- than an error — invariant #8, same posture as market_sold_error_reasons.
--
-- Interpretation notes that matter, and why the columns below exist:
--   * The guard refuses values outside 25%-400% of a self-consistent TCG
--     baseline. `above_band` vs `below_band` says WHICH failure it is, and they
--     mean opposite things: above = an inflated source (asking prices), below =
--     a damaged/proxy/lot mismatch.
--   * browse_estimate infers a sold price from ACTIVE asking prices. On cheap
--     cards asking >> market (nobody lists a 40c common for 40c), so a high
--     browse_estimate share concentrated on sub-$1 cards is the guard working
--     correctly, not a regression. `sub_dollar_baseline` + `by_source` exist to
--     make that visible instead of alarming.
--   * A rejection is NOT a user-visible error. The value is discarded and the
--     card falls through to the next source. Volume here is a cost/waste
--     signal (wasted eBay calls), not a correctness alarm — unless the shape
--     changes (see below).
--   * `rejection_rate_pct` is the honest severity measure. Raw counts scale
--     with queue throughput, so a spike can just mean "we processed more".
-- ---------------------------------------------------------------------------

-- ----- 1. Headline summary (single row) -------------------------------------

create or replace view public.admin_sold_guard_rejection_summary as
with win as (
  select
    r.*,
    case
      when r.baseline_market_cents is null or r.baseline_market_cents = 0 then null
      else r.rejected_average_cents::numeric / r.baseline_market_cents
    end as ratio
  from public.sold_comp_guard_rejections r
  where r.rejected_at > now() - interval '30 days'
    and (select public.is_operator())
),
-- Denominator for the rate: how many finishes the worker actually processed.
-- Trailing 24 h only — market_sold_fetch_log is pruned more aggressively than
-- the 30-day rejection log, so a 30-day rate would divide by a truncated
-- denominator and overstate the rate.
proc as (
  select coalesce(sum(processed), 0)::bigint as processed_24h
  from public.market_sold_fetch_log
  where ran_at > now() - interval '24 hours'
    and (select public.is_operator())
)
select
  count(*)::bigint                                                    as total_30d,
  count(*) filter (where rejected_at > now() - interval '7 days')::bigint  as total_7d,
  count(*) filter (where rejected_at > now() - interval '24 hours')::bigint as total_24h,
  -- The 7-14d window, so the UI can show a direction instead of a bare number.
  count(*) filter (
    where rejected_at <= now() - interval '7 days'
      and rejected_at >  now() - interval '14 days'
  )::bigint                                                           as total_prev_7d,
  count(distinct pokemon_card_image_id)::bigint                       as distinct_cards_30d,
  count(*) filter (where ratio is not null and ratio > 4)::bigint     as above_band_30d,
  count(*) filter (where ratio is not null and ratio < 0.25)::bigint  as below_band_30d,
  count(*) filter (where ratio is null)::bigint                       as no_baseline_30d,
  count(*) filter (where baseline_market_cents < 100)::bigint         as sub_dollar_30d,
  count(*) filter (where source = 'browse_estimate')::bigint          as browse_estimate_30d,
  -- sample_size 25 is the browse estimate's cap: these are NOT thin-data
  -- flukes, which is what makes the inflation systematic rather than noisy.
  count(*) filter (where sample_size >= 25)::bigint                   as sample_capped_30d,
  percentile_cont(0.5) within group (order by ratio)                  as ratio_p50,
  percentile_cont(0.9) within group (order by ratio)                  as ratio_p90,
  max(ratio)                                                          as ratio_max,
  min(rejected_at)                                                    as oldest_rejected_at,
  max(rejected_at)                                                    as newest_rejected_at,
  (select processed_24h from proc)                                    as processed_24h,
  case
    when (select processed_24h from proc) > 0
      then round(
        100.0 * count(*) filter (where rejected_at > now() - interval '24 hours')
        / (select processed_24h from proc), 1)
    else null
  end                                                                 as rejection_rate_pct
from win;

comment on view public.admin_sold_guard_rejection_summary is
  'Operator-only 30-day headline stats for sold_comp_guard_rejections. One row.
   rejection_rate_pct is 24h rejections over 24h processed finishes — the
   throughput-normalised severity measure; raw counts scale with queue volume.';

grant select on public.admin_sold_guard_rejection_summary to authenticated;

-- ----- 2. Breakdowns (one query, several dimensions) ------------------------
-- Returned as (dimension, label, count) so the client makes ONE request and
-- groups by dimension, rather than one round-trip per breakdown.

create or replace view public.admin_sold_guard_rejection_breakdown as
with win as (
  select
    r.source,
    r.card_type,
    r.baseline_market_cents,
    c.card_set,
    case
      when r.baseline_market_cents is null or r.baseline_market_cents = 0 then null
      else r.rejected_average_cents::numeric / r.baseline_market_cents
    end as ratio
  from public.sold_comp_guard_rejections r
  -- left join: a rejection whose card was later deleted still counts toward
  -- the totals, it just lands in the '(unknown set)' bucket.
  left join public.pokemon_card_images c on c.id = r.pokemon_card_image_id
  where r.rejected_at > now() - interval '30 days'
    and (select public.is_operator())
)
select 'source'::text as dimension, source as label, count(*)::bigint as count, 1 as dim_order
from win group by source
union all
select 'finish', card_type::text, count(*)::bigint, 2
from win group by card_type
union all
select 'band_side',
  case
    when ratio is null then 'no usable baseline'
    when ratio > 4     then 'above 400% of baseline'
    when ratio < 0.25  then 'below 25% of baseline'
    else 'inside band'   -- should be ~0; a nonzero value means guard drift
  end,
  count(*)::bigint, 3
from win group by 2
union all
select 'baseline_price',
  case
    when baseline_market_cents is null then 'no baseline'
    when baseline_market_cents < 100   then 'under $1'
    when baseline_market_cents < 300   then '$1-3'
    when baseline_market_cents < 1000  then '$3-10'
    when baseline_market_cents < 5000  then '$10-50'
    else '$50+'
  end,
  count(*)::bigint, 4
from win group by 2
union all
-- Which sets are driving the volume. This is the single most diagnostic
-- breakdown when the daily count shifts: the newest-release-sets enqueuer
-- feeds a rotating population, so a jump usually means "a new set went live
-- and its commons are now being sold-queued", not "something broke".
select 'card_set', coalesce(card_set, '(unknown set)'), count(*)::bigint, 5
from win group by 2
order by dim_order, count desc;

comment on view public.admin_sold_guard_rejection_breakdown is
  'Operator-only 30-day rejection breakdown, long-format (dimension, label,
   count) so one request covers source / finish / band side / baseline price.
   A nonzero "inside band" row means the guard threshold and this view have
   drifted apart — they are duplicated constants (25% / 400%).';

grant select on public.admin_sold_guard_rejection_breakdown to authenticated;

-- ----- 3. Daily trend (14 days) ---------------------------------------------
-- Gap-filled: a day with zero rejections must render as 0, not vanish. A
-- missing day and a quiet day look identical in a sparse series, and that
-- distinction is exactly what "did something change?" turns on.

create or replace view public.admin_sold_guard_rejection_daily as
with days as (
  select generate_series(
    (now() at time zone 'utc')::date - 13,
    (now() at time zone 'utc')::date,
    interval '1 day'
  )::date as day
)
select
  d.day,
  count(r.id)::bigint as count
from days d
left join public.sold_comp_guard_rejections r
  on (r.rejected_at at time zone 'utc')::date = d.day
where (select public.is_operator())
group by d.day
order by d.day desc;

comment on view public.admin_sold_guard_rejection_daily is
  'Operator-only 14-day daily rejection counts, gap-filled so quiet days show
   as 0 rather than disappearing. UTC days.';

grant select on public.admin_sold_guard_rejection_daily to authenticated;
