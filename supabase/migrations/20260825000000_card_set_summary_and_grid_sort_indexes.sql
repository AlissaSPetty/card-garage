-- Grid load follow-up (2026-07-19, part 2 — after 20260824000000):
-- kill the remaining full-table scans on the dashboard's critical paths.
--
-- 1) pokemon_card_set_summary: list_distinct_pokemon_card_sets() and
--    list_distinct_pokemon_card_sets_for_series() each did a GROUP BY over all
--    ~250k pokemon_card_images rows per call. The whole-catalog variant fires
--    whenever the Set dropdown is unscoped (no series selected — allowed since
--    2026-07-18 — and on every name-search reset), and under the anon ~3s
--    statement_timeout it's a timeout candidate. Materialize (series,
--    card_set, max release date) into a summary table — same pattern as
--    pokemon_series_summary (20260709030000) — refreshed inside
--    refresh_pokemon_series_summary(), which finalize_listing_catalog_
--    generation_bump() already calls; deliberately NOT a new finalize
--    redefinition (finalize has been redefined since 20260709030000 and
--    copying its live body here would risk drift).
--
-- 2) Composite sort indexes: idx_pokemon_card_images_card_set was dropped as
--    unused in 20260703045951, but set-without-series filtering (2026-07-18),
--    the SM/XY virtual series' set picks, and subsumed promo sets all filter
--    by card_set ALONE (idx_pokemon_card_images_series_card_set leads with
--    series and can't serve them) — those grid queries seq-scanned. Restore
--    card_set indexing with the grid's dominant sort (price_high) as the
--    second column, and add the series twin for whole-series price browsing.

-- ── 1) Card-set summary table ───────────────────────────────────────────────

create table public.pokemon_card_set_summary (
  series text,          -- raw pokemon_card_images.series value (nullable)
  card_set text not null,
  sort_newest date,
  -- One row per (series, card_set) including series-less sets; the refresh is
  -- delete-then-insert under finalize's single writer, and PG15's NULLS NOT
  -- DISTINCT keeps null-series rows unique too.
  constraint uq_pokemon_card_set_summary unique nulls not distinct (series, card_set)
);

alter table public.pokemon_card_set_summary enable row level security;

-- Product data — anon-readable like pokemon_series_summary (20260810000000).
create policy "anyone can read pokemon card set summary"
  on public.pokemon_card_set_summary
  for select
  to anon, authenticated
  using (true);

grant select on public.pokemon_card_set_summary to anon, authenticated;

-- ── Refresh: extend refresh_pokemon_series_summary() to cover both tables ──
-- CREATE OR REPLACE keeps the existing ACL (EXECUTE was revoked from the API
-- roles in 20260822000000 — invariant #9 posture preserved, no re-revoke
-- needed). Finalize's existing `perform public.refresh_pokemon_series_summary()`
-- call now refreshes both summaries with no finalize change.

create or replace function public.refresh_pokemon_series_summary()
  returns void
  language plpgsql
  security definer
  set search_path = public
as $function$
begin
  delete from public.pokemon_series_summary where true;
  insert into public.pokemon_series_summary (series, sort_newest)
  select
    p.series,
    max(p.set_release_date) as sort_newest
  from public.pokemon_card_images p
  where p.series is not null and btrim(p.series) <> ''
    and p.card_number is not null and btrim(p.card_number) <> ''
  group by p.series;

  delete from public.pokemon_card_set_summary where true;
  insert into public.pokemon_card_set_summary (series, card_set, sort_newest)
  select
    p.series,
    p.card_set,
    max(p.set_release_date) as sort_newest
  from public.pokemon_card_images p
  where p.card_set is not null and btrim(p.card_set) <> ''
    and p.card_number is not null and btrim(p.card_number) <> ''
  group by p.series, p.card_set;
end;
$function$;

comment on function public.refresh_pokemon_series_summary() is
  'Repopulates pokemon_series_summary AND pokemon_card_set_summary from pokemon_card_images. Called by finalize_listing_catalog_generation_bump() after refresh_tcgplayer_price_deltas(); backs list_distinct_pokemon_series() and both list_distinct_pokemon_card_sets*() RPCs.';

-- Backfill now (don't wait for the next catalog finalize).
select public.refresh_pokemon_series_summary();

-- ── Rewrite the two set-list RPCs to read the summary ──────────────────────
-- Identical signatures and output shapes to 20260430210000; semantics
-- preserved: _for_series matches raw p.series = btrim(p_series), the
-- whole-catalog variant collapses a card_set spanning multiple series to one
-- row with the max release date.

create or replace function public.list_distinct_pokemon_card_sets_for_series(p_series text)
returns table (card_set text, sort_newest date)
language sql
stable
security invoker
set search_path = public
as $$
  select s.card_set, s.sort_newest
  from public.pokemon_card_set_summary s
  where btrim(coalesce(p_series, '')) <> ''
    and s.series = btrim(p_series)
  order by s.sort_newest desc nulls last, s.card_set;
$$;

comment on function public.list_distinct_pokemon_card_sets_for_series(text) is
  'Distinct card_set in a series that have at least one single-card row, read from pokemon_card_set_summary; max release date; newest first.';

grant execute on function public.list_distinct_pokemon_card_sets_for_series(text) to anon, authenticated;

create or replace function public.list_distinct_pokemon_card_sets()
returns table (card_set text, sort_newest date)
language sql
stable
security invoker
set search_path = public
as $$
  select s.card_set, max(s.sort_newest) as sort_newest
  from public.pokemon_card_set_summary s
  group by s.card_set
  order by 2 desc nulls last, s.card_set;
$$;

comment on function public.list_distinct_pokemon_card_sets() is
  'Distinct card_set with at least one single-card row, read from pokemon_card_set_summary; max release date; newest first.';

grant execute on function public.list_distinct_pokemon_card_sets() to anon, authenticated;

-- ── 2) Composite grid-sort indexes ─────────────────────────────────────────
-- DESC NULLS LAST matches the grid's price_high ordering exactly
-- (supabase-js `ascending: false, nullsFirst: false`). price_low (asc nulls
-- last) still top-N-sorts in memory after the index-backed filter — cheap at
-- set/series cardinality; don't add an ASC twin unless it shows up.

create index if not exists idx_pokemon_card_images_card_set_price
  on public.pokemon_card_images (card_set, tcgplayer_price_cents desc nulls last);

create index if not exists idx_pokemon_card_images_series_price
  on public.pokemon_card_images (series, tcgplayer_price_cents desc nulls last);
