-- ---------------------------------------------------------------------------
-- Disappearance confidence calibration (DATA_CONFIDENCE_PLAN item 5)
-- ---------------------------------------------------------------------------
-- The disappearance confidence formula (0.50 + bonuses, capped 0.90 —
-- 20260610160000, market_observed_detect_disappearances) is an unvalidated
-- heuristic, yet it decides whether a comp renders "Observed" vs
-- "Observed (est)" and whether the event clears market_observed_sold_summary's
-- confidence >= 0.60 cutoff. Ground truth exists in the same table: qty_delta
-- events (confidence 1.0, real sales confirmed by estimatedSoldQuantity
-- deltas).
--
-- observed_confidence_calibration pairs each disappearance-inferred price
-- with the NEAREST LATER qty_delta-confirmed price for the same card+finish
-- within 14 days, and computes the relative error
-- abs(inferred - confirmed) / confirmed, bucketed by the disappearance's
-- assigned confidence band. The summary view aggregates per band (n, median,
-- p80, mean) — "inferred within ±X% of confirmed 80% of the time" is
-- p80_rel_error on the relevant band.
--
-- Both are ops/analysis surfaces → operator-gated in the WHERE clause
-- (invariant #8; same pattern as admin_sold_comp_outliers). The summary
-- inherits the gate from the pair view (security invoker all the way down).
--
-- Standing views by design: overlap between the two methods grows as
-- qty_delta data accumulates, so calibration sharpens over time. Any
-- recalibration of the 0.50–0.90 formula or the 0.60 cutoff should cite
-- numbers from these views in its migration comment.

create or replace view public.observed_confidence_calibration as
with pairs as (
  select
    d.id                  as disappearance_id,
    d.pokemon_card_image_id,
    d.card_type,
    d.confidence          as inferred_confidence,
    d.price_cents         as inferred_cents,
    d.observed_at         as inferred_at,
    q.price_cents         as confirmed_cents,
    q.observed_at         as confirmed_at,
    row_number() over (partition by d.id order by q.observed_at asc) as rn
  from public.market_observed_sales d
  join public.market_observed_sales q
    on q.pokemon_card_image_id = d.pokemon_card_image_id
   and q.card_type             = d.card_type
   and q.method                = 'qty_delta'
   and q.observed_at          >= d.observed_at
   and q.observed_at           < d.observed_at + interval '14 days'
  where d.method = 'disappearance'
)
select
  pokemon_card_image_id,
  card_type,
  case
    when inferred_confidence >= 0.80 then '0.80-0.90'
    when inferred_confidence >= 0.70 then '0.70-0.79'
    when inferred_confidence >= 0.60 then '0.60-0.69'
    else '0.50-0.59'
  end as confidence_band,
  inferred_confidence,
  inferred_cents,
  confirmed_cents,
  inferred_at,
  confirmed_at,
  round(abs(inferred_cents - confirmed_cents)::numeric
        / nullif(confirmed_cents, 0), 4) as rel_error
from pairs
where rn = 1
  and (select public.is_operator());

comment on view public.observed_confidence_calibration is
  'Backtest pairs: each disappearance-inferred price vs the nearest later qty_delta-confirmed price (same card+finish, <= 14 days). rel_error = abs(inferred - confirmed) / confirmed. Operator-only.';

grant select on public.observed_confidence_calibration to authenticated;

create or replace view public.observed_confidence_calibration_summary as
select
  confidence_band,
  count(*)::int                                                        as n,
  round(percentile_cont(0.5) within group (order by rel_error)::numeric, 4) as median_rel_error,
  round(percentile_cont(0.8) within group (order by rel_error)::numeric, 4) as p80_rel_error,
  round(avg(rel_error), 4)                                             as mean_rel_error
from public.observed_confidence_calibration
where rel_error is not null
group by confidence_band
order by confidence_band;

comment on view public.observed_confidence_calibration_summary is
  'Per confidence band: how accurate disappearance-inferred prices are vs qty_delta ground truth. p80_rel_error 0.12 on n=40 reads "inferred within ±12% of confirmed 80% of the time". Operator-only (inherited gate).';

grant select on public.observed_confidence_calibration_summary to authenticated;
