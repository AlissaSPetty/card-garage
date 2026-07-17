-- ---------------------------------------------------------------------------
-- Launch-week qty-poll cadence + newest-set poll priority
-- ---------------------------------------------------------------------------
-- Problem (2026-07-17, ME05: Pitch Black launch): the qty-delta observed-sales
-- poll ran 2x/day, so a multi-unit estimatedSoldQuantity delta on a volatile
-- launch-week listing spans a ~12h window in which the seller may have
-- repriced several times — yet all units in the delta get attributed to the
-- single poll-time price. Shrinking the window is the root fix; the worker
-- change shipping alongside this migration (qtyDeltaSaleAttribution() in
-- browse_item_qty.ts) handles the residual drift cases honestly by attributing
-- at the midpoint of the two poll prices and degrading confidence below 1.0.
--
-- Three changes:
--   1. market_observed_qty_poll_targets(): listings whose card is in the
--      3 newest-released sets (newest_release_card_sets(), same rule as the
--      sold-comps newest-set hot treatment, 20260812000000) become eligible
--      regardless of price and are polled FIRST — ahead of hot movers —
--      since launch-week listings are the reason for the extra cadence.
--   2. Cron cadence 2x/day → 6x/day (every 4 h). Budget: 6 fires x 40
--      batch = 240 getItem calls/day worst case, against the 400/day
--      consume_browse_getitem_call cap (utilization was 80/400 before this).
--   3. Both calibration views' ground-truth legs now require
--      q.confidence = 1.0: with the worker change, qty_delta events whose
--      listing price drifted between polls carry confidence 0.70–0.85 and a
--      midpoint (guessed) price — they must not serve as "confirmed" ground
--      truth for backtesting disappearance/PPT accuracy.
-- ---------------------------------------------------------------------------

-- 1) Poll targets: newest-set listings eligible + polled first ---------------
-- Base body copied from 20260727000000_bulk_card_exclusion_and_dead_letter_fix.sql
-- (the last redefinition). Changes: is_newest flag (newest_release_card_sets),
-- eligibility OR-branch for newest-set cards, and ordering
-- is_newest desc, is_hot desc, LRU.

create or replace function public.market_observed_qty_poll_targets(p_limit int default 40)
returns table (
  ebay_item_id          text,
  pokemon_card_image_id uuid,
  card_type             public.market_rss_card_type,
  price_cents           int
)
language sql
stable
security definer
set search_path = public
as $$
  with newest_sets as (
    select card_set from public.newest_release_card_sets(3)
  ),
  candidates as (
    select distinct on (o.ebay_item_id)
      o.ebay_item_id, o.pokemon_card_image_id, o.card_type, o.price_cents,
      exists (
        select 1 from public.dashboard_hot_movers hm
        where hm.pokemon_card_image_id = o.pokemon_card_image_id
      ) as is_hot,
      (pci.card_set in (select card_set from newest_sets)) as is_newest
    from public.market_rss_active_observations o
    join public.pokemon_card_images pci on pci.id = o.pokemon_card_image_id
    where o.ebay_item_id is not null
      and o.observed_at > now() - interval '7 days'
      and (
        pci.tcgplayer_price_cents >= 300
        or pci.card_set in (select card_set from newest_sets)
        or exists (
          select 1 from public.dashboard_hot_movers hm
          where hm.pokemon_card_image_id = o.pokemon_card_image_id
        )
      )
    order by o.ebay_item_id, o.observed_at desc
  )
  select c.ebay_item_id, c.pokemon_card_image_id, c.card_type, c.price_cents
  from candidates c
  left join lateral (
    select max(q.observed_at) as last_polled
    from public.market_listing_qty_observations q
    where q.ebay_item_id = c.ebay_item_id
  ) lp on true
  order by c.is_newest desc, c.is_hot desc, lp.last_polled asc nulls first
  limit p_limit;
$$;

comment on function public.market_observed_qty_poll_targets(int) is
  'Listings the qty poller should check: newest-release-set listings first (launch-week price volatility needs short delta windows), then hot movers, then least-recently-polled. Eligibility: >= $3 TCG price, hot mover, or newest-set membership.';

grant execute on function public.market_observed_qty_poll_targets(int) to service_role;

-- 2) Cadence: 2x/day → every 4 h ---------------------------------------------

select cron.unschedule('market-observed-qty-poll');
select cron.schedule(
  'market-observed-qty-poll',
  '15 3,7,11,15,19,23 * * *',
  $$ select private.cron_post('/market-observed-qty-poll', '{}'::jsonb, 'market-observed-qty-poll') $$
);

-- 3) Calibration ground truth: confidence-1.0 qty_delta events only ----------
-- Full redefinitions; only the confirmed-leg join gains `q.confidence = 1.0`.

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
   and q.confidence            = 1.0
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
  'Backtest pairs: each disappearance-inferred price vs the nearest later qty_delta-confirmed price (confidence 1.0 only — drift-degraded qty_delta events are not ground truth; same card+finish, <= 14 days). rel_error = abs(inferred - confirmed) / confirmed. Operator-only.';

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
   and q.confidence            = 1.0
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
  'Backtest pairs: each PPT sold snapshot (current or history) vs the nearest qty_delta-confirmed price (confidence 1.0 only) within +-7 days (same card+finish). rel_error = abs(ppt - confirmed) / confirmed. Operator-only.';
