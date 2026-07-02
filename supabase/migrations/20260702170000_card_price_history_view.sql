-- ---------------------------------------------------------------------------
-- Unified price-history read model (DATA_STRUCTURE_PLAN item 5)
-- ---------------------------------------------------------------------------
-- One view, one contract: (card_id, card_type, series, price_cents,
-- observed_at, sample_size, source, confidence), unioning the three history
-- shapes the pipeline produces. This is the contract the data layer freezes
-- on — the display phase may add series toggles over this view, never new
-- table reads, and no new pipeline writers/sources without reopening the plan.
--
--   series 'tcgplayer'   ← tcgplayer_price_snapshots (per-finish market price,
--                          change-only; null-market rows are low/high-only and
--                          carry no market signal, so they are excluded)
--   series 'ebay_sold'   ← market_sold_comp_snapshots (per-finish sold
--                          aggregate + source, written on value change)
--   series 'graded_sold' ← graded_card_sold_comps (event-level graded sales,
--                          sample_size 1 per event)
--
-- card_type is normalized to the canonical finish vocabulary used by the sold
-- pipeline and the frontend ('Normal' / 'Holo' / 'Reverse Holo'): tcgcsv
-- subTypeNames 'Holofoil' / 'Reverse Holofoil' are mapped down, everything
-- else passes through. The display layer never needs the tcgcsv vocabulary.
--
-- Product data, not ops: granted to authenticated directly (no operator
-- gate). security_invoker so the underlying tables' RLS applies (all three
-- carry authenticated SELECT policies).
--
-- source_confidence backfill: the plan assumed market_sold_comp_snapshots
-- already carried source_confidence — it only existed on market_sold_comps.
-- Added here; the queue worker (the table's single writer, invariant #1)
-- now persists it per snapshot. Historical rows stay null.

alter table public.market_sold_comp_snapshots
  add column if not exists source_confidence numeric(4,3);

comment on column public.market_sold_comp_snapshots.source_confidence is
  'For source=observed: weighted avg confidence of underlying events at snapshot time (1.0 = all qty-delta). Null for other sources and pre-2026-07 rows.';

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
  'Unified per-card price history contract (DATA_STRUCTURE_PLAN item 5). The only history surface the frontend reads; series = tcgplayer | ebay_sold | graded_sold. Display work adds series toggles over this view, never new table reads.';

grant select on public.card_price_history to authenticated;

-- Per-card fetch plans verified at migration time: the card_id predicate is
-- pushed into every union branch — idx_tcgplayer_price_snapshots_card_ingested,
-- idx_market_sold_snap_pokemon_ingested, idx_graded_card_sold_comps_card.
