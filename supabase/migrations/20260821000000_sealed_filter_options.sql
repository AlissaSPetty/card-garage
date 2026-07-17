-- Series / Set filter dropdowns for the sealed catalog mode.
--
-- Two option-list RPCs over pokemon_sealed_products_browse, so the options
-- always agree with what the sealed grid can actually show (same sealed
-- predicate + case/display exclusion, no second copy to keep in sync).
-- Unlike the singles filters, these are deliberately INDEPENDENT: the set
-- list is not scoped to the selected series and vice versa — the sealed
-- toolbar applies each as its own eq filter (see fetchSealedDashboardGrid).
--
-- security invoker: the view itself is security_invoker over
-- pokemon_card_images, whose anon+authenticated SELECT (20260810000000)
-- covers public logged-out browsing.

create or replace function public.list_distinct_sealed_series()
returns table (series text, display_name text, sort_newest date)
language sql
stable
security invoker
set search_path = public
as $$
  select
    s.series,
    coalesce(d.csv_series_name, d.display_name, initcap(s.series)) as display_name,
    s.newest
  from (
    select b.series, max(b.set_release_date) as newest
    from public.pokemon_sealed_products_browse b
    where b.series is not null and btrim(b.series) <> ''
    group by b.series
  ) s
  left join public.pokemon_series_display d on d.series_prefix = s.series
  order by s.newest desc nulls last, s.series;
$$;

comment on function public.list_distinct_sealed_series() is
  'Distinct series among sealed products (pokemon_sealed_products_browse rows); display_name mapping mirrors list_distinct_pokemon_series(). Backs the sealed dashboard Series dropdown — independent of the Set dropdown by design.';

grant execute on function public.list_distinct_sealed_series() to anon, authenticated;

create or replace function public.list_distinct_sealed_card_sets()
returns table (card_set text, sort_newest date)
language sql
stable
security invoker
set search_path = public
as $$
  select
    b.card_set,
    max(b.set_release_date) as sort_newest
  from public.pokemon_sealed_products_browse b
  where b.card_set is not null and btrim(b.card_set) <> ''
  group by b.card_set
  order by max(b.set_release_date) desc nulls last, b.card_set;
$$;

comment on function public.list_distinct_sealed_card_sets() is
  'Distinct card_set names among sealed products (pokemon_sealed_products_browse rows), newest release first. Backs the sealed dashboard Set dropdown — NOT scoped to a series (the two sealed filters are independent).';

grant execute on function public.list_distinct_sealed_card_sets() to anon, authenticated;
