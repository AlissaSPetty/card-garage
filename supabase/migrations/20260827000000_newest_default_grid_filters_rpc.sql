-- Cold-load follow-up (2026-07-19, part 4 — after 20260826000000): collapse
-- the dashboard's default-filter resolution into ONE round trip.
--
-- On a cache-less cold load, PokemonDashboard resolved its newest-set default
-- via two SEQUENTIAL RPCs — list_distinct_pokemon_series() (newest series =
-- first row) → list_distinct_pokemon_card_sets_for_series() (newest released
-- set within it) — and the grid query is gated on that resolution
-- (filtersReady). Network profiling of app.cardgarage.io showed the serial
-- chain costs ~600–850 ms of dead time before the grid query can even start,
-- while the grid query itself takes ~230 ms. This RPC returns the same
-- (series, card_set) answer in one call; the dropdown-option RPCs still run,
-- but off the grid's critical path.
--
-- Semantics mirror the frontend exactly (PokemonDashboard.tsx):
--   * newest series = first row of list_distinct_pokemon_series() ordering
--     (sort_newest desc nulls last, series) minus the series the dashboard
--     removes from the dropdown: SM*/XY* (collapsed into virtual "Sun and
--     Moon"/"XY" groupings) and the three legacy promo series subsumed under
--     their parents (PROMO_PARENT_SERIES). None of these old-era series can
--     realistically be the newest, but staying exact means the frontend's
--     reconcile step never sees a disagreement.
--   * card_set = pickNewestReleasedName(): newest set with a non-null release
--     date <= today; falling back to the first dropdown option (sort_newest
--     desc nulls last, card_set) when no set has a released date — the same
--     `result?.released ?? result?.names[0]` fallback the frontend applies.
--
-- SECURITY INVOKER over the two anon-readable summary tables
-- (pokemon_series_summary, pokemon_card_set_summary) — a public product-data
-- surface like the list_distinct_* RPCs, so invariant #9's revoke rule does
-- not apply; both API roles get EXECUTE.

create or replace function public.newest_default_grid_filters()
returns table (series text, card_set text)
language sql
stable
security invoker
set search_path = public
as $$
  with newest_series as (
    select s.series
    from public.pokemon_series_summary s
    where upper(s.series) not like 'SM%'
      and upper(s.series) not like 'XY%'
      and upper(s.series) not in
        ('BLACK AND WHITE PROMOS', 'DIAMOND AND PEARL PROMOS', 'HGSS PROMOS')
    order by s.sort_newest desc nulls last, s.series
    limit 1
  )
  select
    ns.series,
    coalesce(
      (
        select c.card_set
        from public.pokemon_card_set_summary c
        where c.series = ns.series
          and c.sort_newest is not null
          and c.sort_newest <= current_date
        order by c.sort_newest desc, c.card_set
        limit 1
      ),
      (
        select c.card_set
        from public.pokemon_card_set_summary c
        where c.series = ns.series
        order by c.sort_newest desc nulls last, c.card_set
        limit 1
      )
    ) as card_set
  from newest_series ns;
$$;

comment on function public.newest_default_grid_filters() is
  'Dashboard cold-load default in one round trip: newest non-SM/XY/promo series (list_distinct_pokemon_series ordering) + its newest released card_set (pickNewestReleasedName semantics, first-option fallback). Read from the summary tables; keep in sync with PokemonDashboard.tsx''s default resolution.';

grant execute on function public.newest_default_grid_filters() to anon, authenticated;
