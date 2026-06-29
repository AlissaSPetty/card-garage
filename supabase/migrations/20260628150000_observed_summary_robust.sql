-- Data Confidence Plan item 1: robust observed averaging (median + dispersion).
--
-- market_observed_sold_summary previously reported round(avg(price_cents)) as
-- the headline price. The mean is outlier-sensitive: one mis-parsed title (a
-- multi-card lot, a sealed box, a graded slab past the regex) at $999 drags the
-- whole "observed" comp. The disappearance imputation already trusts the median
-- internally (percentile_cont(0.5)); the summary should too.
--
-- Change:
--   * average_price_cents is now the MEDIAN (percentile_cont(0.5)). The column
--     name is kept so the worker (market_sold_comps_ingest_card.ts) and UI need
--     no churn — only the underlying statistic changes.
--   * price_spread_cents (new) exposes the interquartile range
--     (percentile_cont(0.75) - percentile_cont(0.25)) — a robust dispersion
--     measure the UI can use to lower displayed confidence for wide spreads.
--
-- Everything else (filter window, confidence_avg, grants) is preserved verbatim.

create or replace view public.market_observed_sold_summary as
select
  pokemon_card_image_id,
  card_type,
  count(*)::int                                         as sample_size,
  -- Median headline price — robust to single extreme outliers.
  round(
    percentile_cont(0.5) within group (order by price_cents)
  )::int                                                as average_price_cents,
  min(price_cents)                                      as min_price_cents,
  max(price_cents)                                      as max_price_cents,
  (array_agg(price_cents order by observed_at desc))[1] as most_recent_price_cents,
  max(observed_at)                                      as most_recent_observed_at,
  -- Weighted average confidence: qty_delta events have confidence=1.0, disappearances 0.5–0.9.
  -- Uses quantity as weight so bulk qty-delta sales dominate sparse disappearances.
  round(
    sum(o.confidence * o.quantity) / nullif(sum(o.quantity), 0),
    2
  )::numeric(4,3)                                       as confidence_avg,
  -- Interquartile range: robust dispersion (P75 - P25). Wide spread signals a
  -- noisy/heterogeneous sample even when sample_size is large. Appended last:
  -- CREATE OR REPLACE VIEW only allows adding columns at the end.
  round(
    percentile_cont(0.75) within group (order by price_cents)
    - percentile_cont(0.25) within group (order by price_cents)
  )::int                                                as price_spread_cents
from public.market_observed_sales o
where observed_at > now() - interval '90 days'
  and (method = 'qty_delta' or confidence >= 0.60)
group by pokemon_card_image_id, card_type;

-- Grant unchanged — view replaced in place.
grant select on public.market_observed_sold_summary to authenticated, service_role;
