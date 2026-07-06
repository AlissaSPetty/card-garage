-- ---------------------------------------------------------------------------
-- Price history: exclude unservable finishes (structural gap fix)
-- ---------------------------------------------------------------------------
-- Problem (found via Flareon Star 100/108, a Holofoil-only card whose chart
-- showed a "Normal (sold)" series): market_sold_comp_snapshots is permanent
-- by policy, but market_sold_comps rows for drifted finishes are deleted by
-- market_sold_prune_drifted_comps(). card_price_history unions the snapshots,
-- so a comp written to a finish that is not servable (pre-guard writes from
-- before 20260702150000 closed the enqueue paths, or finishes that drift
-- later) keeps rendering on the chart forever after the live row is pruned —
-- PriceHistoryChart forward-fills even a single point into a flat line.
--
-- Fix, two parts:
--   1) One-off corrective DELETE of snapshot rows whose finish fails
--      market_sold_finish_servable() today. This is a data correction of
--      erroneous pre-guard writes, NOT a recurring prune — the permanence
--      policy for this table stands (DATA_STRUCTURE_PLAN item 4). At
--      migration time this matches 6 card+finish groups (verified one by one
--      against the gate on 2026-07-06), all wrong-finish writes from before
--      the finish-drift guard / browse_estimate guard existed. Vintage
--      holo-only cards whose sold data sits under 'Normal' via the
--      tcgplayer_active_finishes() legacy-price fallback ("Unlimited
--      Holofoil" / "1st Edition Holofoil" JSON keys match no canonical
--      finish) are SERVABLE and deliberately untouched.
--   2) Filter the view's ebay_sold branch through
--      market_sold_finish_servable() so future drifted snapshots are hidden
--      from the display contract without deleting history. The function is
--      security definer, granted to authenticated (20260702150000), so the
--      security_invoker view can call it for app users. Per-card queries
--      evaluate it only on that card's snapshot rows (PK lookup per call).
--
-- The tcgplayer and graded_sold branches are unchanged: tcgplayer snapshots
-- are keyed by real tcgcsv sub_type_name (they define servability, they
-- can't drift from it), and graded_card_sold_comps is dormant (zero rows,
-- read directly by CardDetailPage's graded table, not chart-rendered).

delete from public.market_sold_comp_snapshots m
 where not public.market_sold_finish_servable(m.pokemon_card_image_id, m.card_type);

create or replace view public.card_price_history
with (security_invoker = true) as
select
  s.pokemon_card_image_id as card_id,
  case s.sub_type_name
    when 'Holofoil' then 'Holo'
    when 'Reverse Holofoil' then 'Reverse Holo'
    else s.sub_type_name
  end as card_type,
  'tcgplayer'::text as series,
  s.market_price_cents as price_cents,
  s.ingested_at as observed_at,
  null::int as sample_size,
  'tcgcsv'::text as source,
  null::numeric as confidence
from public.tcgplayer_price_snapshots s
where s.pokemon_card_image_id is not null
  and s.market_price_cents is not null
union all
select
  m.pokemon_card_image_id,
  m.card_type::text,
  'ebay_sold'::text,
  m.average_price_cents,
  m.ingested_at,
  m.sample_size,
  m.source,
  m.source_confidence
from public.market_sold_comp_snapshots m
where m.average_price_cents is not null
  and public.market_sold_finish_servable(m.pokemon_card_image_id, m.card_type)
union all
select
  g.pokemon_card_image_id,
  g.card_type,
  'graded_sold'::text,
  g.price_cents,
  coalesce(g.sold_at, g.created_at),
  1,
  g.source,
  null::numeric
from public.graded_card_sold_comps g;

comment on view public.card_price_history is
  'Unified per-card price history contract (DATA_STRUCTURE_PLAN item 5). The only history surface the frontend reads; series = tcgplayer | ebay_sold | graded_sold. Display work adds series toggles over this view, never new table reads. ebay_sold rows are filtered through market_sold_finish_servable() — drifted-finish snapshots are retained in the table but never rendered (20260709000000).';

grant select on public.card_price_history to authenticated;
