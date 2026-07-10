-- ---------------------------------------------------------------------------
-- Graded card prices via PokemonPriceTracker (paid tier) — Phase 1 storage
-- ---------------------------------------------------------------------------
-- The PPT paid tier returns per-grade eBay sold data (ebay.salesByGrade +
-- ebay.priceHistory.<gradeKey>) on the exact 2-credit call the sold-comps
-- queue worker already makes — zero incremental API cost. This migration
-- gives that data a home:
--
--   1. graded_card_sold_comps grows a sample_size column and a dedup key for
--      PPT daily-bucket rows (ebay_item_id null), becoming the graded history
--      surface (one row per card+grade+day, source =
--      'pokemonpricetracker_history'). Still permanent-by-policy.
--   2. NEW graded_card_sold_summaries: current per-grade aggregates incl.
--      PPT's smartMarketPrice — not derivable from daily average buckets, and
--      the "current value" surface graded alerts (Phase 3) will evaluate,
--      mirroring what market_sold_comps is to the raw pipeline.
--   3. graded_history_high_water(): per-grade MAX(sold_at) helper backing the
--      worker's idempotent history inserts.
--   4. card_price_history gains a trailing nullable `grade` column — this is
--      a deliberate REOPENING of the DATA_STRUCTURE_PLAN item 5 freeze
--      contract (new writer path — still the queue worker, invariant #1
--      intact — plus one additive column; see the graded-cards plan doc).
--
-- Writer: the queue worker's PPT leg ONLY (persistPptGradedData() in
-- _shared/listing/market_sold_comps_ingest_card.ts), service role. No
-- authenticated write policies anywhere here.

-- ----- 1. History rows: sample_size + daily-bucket dedup --------------------

alter table public.graded_card_sold_comps
  add column if not exists sample_size integer check (sample_size > 0);

comment on column public.graded_card_sold_comps.sample_size is
  'Sales in the daily bucket (PPT priceHistory count). Null on legacy Finding-API per-sale rows, where one row = one sale.';

-- Dedup for PPT daily-bucket rows. The existing uq_graded_card_sold_comps_item
-- only covers ebay_item_id IS NOT NULL (per-sale rows); PPT aggregates have no
-- item id and would re-insert forever without this. card_type is deliberately
-- EXCLUDED from the key: graded data is card-level (stored card_type is just
-- the primary finish at write time), and a primary-finish drift must not
-- re-insert the same (card, company, grade, day).
--
-- NOTE: the worker does NOT upsert against this index — PostgREST on_conflict
-- cannot target partial unique indexes (no WHERE predicate in the inference
-- clause). Idempotency comes from the graded_history_high_water() high-water
-- mark + plain inserts (safe: the queue worker is single-writer). This index
-- is belt-and-suspenders against manual backfills.
create unique index if not exists uq_graded_card_sold_comps_daily
  on public.graded_card_sold_comps (pokemon_card_image_id, grading_company, grade, sold_at)
  where ebay_item_id is null;

-- ----- 2. Current per-grade aggregates ---------------------------------------

create table public.graded_card_sold_summaries (
  id uuid primary key default gen_random_uuid(),
  pokemon_card_image_id uuid not null
    references public.pokemon_card_images (id) on delete cascade,
  grading_company text not null,
  grade text not null,
  -- Sales in the PPT response window (window_days). >= 1 at write time, but
  -- >= 0 in the constraint so a future zero-sales upsert doesn't error.
  sale_count integer not null check (sale_count >= 0),
  average_price_cents integer check (average_price_cents > 0),
  median_price_cents integer check (median_price_cents > 0),
  min_price_cents integer,
  max_price_cents integer,
  -- PPT's filtered/weighted market estimate — the preferred display price.
  smart_price_cents integer check (smart_price_cents > 0),
  smart_price_confidence text,   -- 'high' | 'low' (pass-through, unvalidated)
  market_trend text,             -- 'up' | 'down' (pass-through, unvalidated)
  window_days integer not null default 90,
  -- Bumped by trigger ONLY when the display price actually moves — the
  -- Phase 3 alert evaluator's "value changed since last fire" gate (graded
  -- analog of POST-04's snapshot-landed gate).
  price_changed_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique (pokemon_card_image_id, grading_company, grade)
);

create index idx_graded_summaries_card
  on public.graded_card_sold_summaries (pokemon_card_image_id);

comment on table public.graded_card_sold_summaries is
  'Current per-grade eBay sold aggregates from PokemonPriceTracker (salesByGrade incl. smartMarketPrice). One row per (card, company, grade), upserted by the queue worker''s PPT leg on every successful call. Current-state table (history lives in graded_card_sold_comps); the graded analog of market_sold_comps.';

alter table public.graded_card_sold_summaries enable row level security;

-- Product data (like graded_card_sold_comps / card_price_history), not an
-- ops surface — authenticated SELECT, service-role-only writes (invariant #1).
create policy "authenticated can select graded summaries"
  on public.graded_card_sold_summaries
  for select to authenticated using (true);

-- Display price = coalesce(smart, median, average). Keep price_changed_at
-- honest: bump only on a real change, always bump updated_at (repo convention:
-- the writer never sends updated_at for this table; the trigger owns it).
create or replace function public.graded_summary_track_price_change()
returns trigger
language plpgsql
as $$
begin
  if coalesce(new.smart_price_cents, new.median_price_cents, new.average_price_cents)
     is distinct from
     coalesce(old.smart_price_cents, old.median_price_cents, old.average_price_cents)
  then
    new.price_changed_at := now();
  else
    new.price_changed_at := old.price_changed_at;
  end if;
  new.updated_at := now();
  return new;
end;
$$;

create trigger trg_graded_summary_price_change
  before update on public.graded_card_sold_summaries
  for each row execute function public.graded_summary_track_price_change();

-- ----- 3. High-water helper for idempotent history inserts -------------------

-- Per-grade (not global) MAX: a grade PPT newly starts tracking arrives with
-- all-older buckets that a global max would skip forever. Service-role only —
-- called by the queue worker before inserting strictly-newer daily rows.
create or replace function public.graded_history_high_water(p_card_id uuid)
returns table (grading_company text, grade text, max_sold_at timestamptz)
language sql
stable
as $$
  select g.grading_company, g.grade, max(g.sold_at)
    from public.graded_card_sold_comps g
   where g.pokemon_card_image_id = p_card_id
     and g.source = 'pokemonpricetracker_history'
   group by g.grading_company, g.grade;
$$;

revoke execute on function public.graded_history_high_water(uuid) from public;
revoke execute on function public.graded_history_high_water(uuid) from anon;
revoke execute on function public.graded_history_high_water(uuid) from authenticated;

-- ----- 4. card_price_history: reopened contract (additive `grade` column) ----

-- Full restate of the 20260709000000 definition; the ONLY changes are the
-- trailing `grade` column (null for tcgplayer/ebay_sold; 'PSA 10' style label
-- for graded_sold) and the graded branch's sample_size now reading the column
-- (coalesce to the historical hardcoded 1 for legacy per-sale rows).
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
  null::numeric as confidence,
  null::text as grade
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
  m.source_confidence,
  null::text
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
  coalesce(g.sample_size, 1),
  g.source,
  null::numeric,
  (g.grading_company || ' ' || g.grade)
from public.graded_card_sold_comps g;

comment on view public.card_price_history is
  'Unified per-card price history contract (DATA_STRUCTURE_PLAN item 5; reopened by the graded-cards plan 2026-07-09 to add the graded PPT writer + the trailing nullable grade column). The only history surface the frontend reads; series = tcgplayer | ebay_sold | graded_sold. Display work adds series toggles over this view, never new table reads. ebay_sold rows are filtered through market_sold_finish_servable() — drifted-finish snapshots are retained in the table but never rendered (20260709000000). graded_sold rows carry grade (''PSA 10''); their card_type is the primary finish at write time and is not meaningful for display.';

grant select on public.card_price_history to authenticated;
