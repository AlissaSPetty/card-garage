-- ---------------------------------------------------------------------------
-- PPT sold-price calibration (PPT Historical Backfill plan, item 6)
-- ---------------------------------------------------------------------------
-- PokemonPriceTracker (PPT) discloses no methodology for how it sources or
-- aggregates eBay sold data, and its own ToS disclaims accuracy outright.
-- pptSoldAcceptable() only checks PPT's number against our OWN TCG baseline
-- (a plausibility sanity bound, not independent verification), and the paid
-- historical backfill (source='pokemonpricetracker_history',
-- market_sold_comps_ingest_card.ts processSoldFinish()) deliberately skips
-- even that check for historical points, since a same-day comparable
-- baseline doesn't exist for a price from months ago.
--
-- We have a genuine ground-truth source: market_observed_sales rows with
-- method = 'qty_delta' (confidence 1.0 — real sales confirmed via Browse
-- estimatedSoldQuantity deltas, not inferred). This mirrors the existing
-- observed_confidence_calibration precedent (20260702180000): pair each PPT
-- sold snapshot (current-value or historical) with the NEAREST qty_delta-
-- confirmed price for the same card+finish within +-7 days (bidirectional,
-- unlike the disappearance calibration's forward-only 14-day search — a PPT
-- daily bucket date already IS the reported sale date, not an inference
-- needing later confirmation, so the nearest confirmed sale in either
-- direction is the right pairing). Bucketed by source
-- (pokemonpricetracker vs pokemonpricetracker_history) rather than a
-- confidence band, since PPT has no confidence dial.
--
-- Measurement only — does not gate any write. Both views operator-gated in
-- the WHERE clause (invariant #8; same pattern as
-- observed_confidence_calibration / admin_sold_comp_outliers). Standing
-- views by design: sharpen as qty_delta/PPT overlap accumulates. Any
-- decision about whether to keep relying on PPT historical data should cite
-- numbers from these views in its migration comment.

create or replace view public.ppt_sold_calibration as
with pairs as (
  select
    s.id                   as snapshot_id,
    s.pokemon_card_image_id,
    s.card_type,
    s.source               as ppt_source,
    s.average_price_cents  as ppt_cents,
    s.ingested_at          as ppt_at,
    q.price_cents          as confirmed_cents,
    q.observed_at          as confirmed_at,
    row_number() over (
      partition by s.id
      order by abs(extract(epoch from (q.observed_at - s.ingested_at)))
    ) as rn
  from public.market_sold_comp_snapshots s
  join public.market_observed_sales q
    on q.pokemon_card_image_id = s.pokemon_card_image_id
   and q.card_type             = s.card_type
   and q.method                = 'qty_delta'
   and q.observed_at between s.ingested_at - interval '7 days'
                          and s.ingested_at + interval '7 days'
  where s.source in ('pokemonpricetracker', 'pokemonpricetracker_history')
    and s.average_price_cents is not null
)
select
  pokemon_card_image_id,
  card_type,
  ppt_source,
  ppt_cents,
  confirmed_cents,
  ppt_at,
  confirmed_at,
  round(abs(ppt_cents - confirmed_cents)::numeric
        / nullif(confirmed_cents, 0), 4) as rel_error
from pairs
where rn = 1
  and (select public.is_operator());

comment on view public.ppt_sold_calibration is
  'Backtest pairs: each PPT sold snapshot (current or history) vs the nearest qty_delta-confirmed price within +-7 days (same card+finish). rel_error = abs(ppt - confirmed) / confirmed. Operator-only.';

grant select on public.ppt_sold_calibration to authenticated;

create or replace view public.ppt_sold_calibration_summary as
select
  ppt_source,
  count(*)::int                                                             as n,
  round(percentile_cont(0.5) within group (order by rel_error)::numeric, 4) as median_rel_error,
  round(percentile_cont(0.8) within group (order by rel_error)::numeric, 4) as p80_rel_error,
  round(avg(rel_error), 4)                                                  as mean_rel_error
from public.ppt_sold_calibration
where rel_error is not null
group by ppt_source
order by ppt_source;

comment on view public.ppt_sold_calibration_summary is
  'Per-source (pokemonpricetracker vs pokemonpricetracker_history): how accurate PPT sold prices are vs qty_delta ground truth, nearest pair within +-7 days. Measurement only -- does not gate any write. Operator-only (inherited gate).';

grant select on public.ppt_sold_calibration_summary to authenticated;
