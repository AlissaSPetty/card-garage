-- Fix 5: observed source confidence levels
-- 1. Recreate market_observed_sold_summary adding confidence_avg (weighted avg
--    confidence across the qualifying events).
-- 2. Add source_confidence to market_sold_comps for the worker to persist it.

-- ---------------------------------------------------------------------------
-- market_observed_sold_summary — add confidence_avg
-- ---------------------------------------------------------------------------
create or replace view public.market_observed_sold_summary as
select
  pokemon_card_image_id,
  card_type,
  count(*)::int                                         as sample_size,
  round(avg(price_cents))::int                          as average_price_cents,
  min(price_cents)                                      as min_price_cents,
  max(price_cents)                                      as max_price_cents,
  (array_agg(price_cents order by observed_at desc))[1] as most_recent_price_cents,
  max(observed_at)                                      as most_recent_observed_at,
  -- Weighted average confidence: qty_delta events have confidence=1.0, disappearances 0.5–0.9.
  -- Uses quantity as weight so bulk qty-delta sales dominate sparse disappearances.
  round(
    sum(o.confidence * o.quantity) / nullif(sum(o.quantity), 0),
    2
  )::numeric(4,3)                                       as confidence_avg
from public.market_observed_sales o
where observed_at > now() - interval '90 days'
  and (method = 'qty_delta' or confidence >= 0.60)
group by pokemon_card_image_id, card_type;

-- Grant unchanged — view replaced in place.
grant select on public.market_observed_sold_summary to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- market_sold_comps — add source_confidence
-- ---------------------------------------------------------------------------
alter table public.market_sold_comps
  add column if not exists source_confidence numeric(4,3);

comment on column public.market_sold_comps.source_confidence is
  'For source=observed: weighted average confidence of the underlying events (1.0 = all confirmed qty-delta sales, <1.0 = mix of inferred disappearances). Null for other sources.';
