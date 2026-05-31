-- Add initcap() as final fallback in list_distinct_pokemon_series so unmapped
-- series (e.g. "ALTERNATE ART PROMOS") display as "Alternate Art Promos"
-- instead of raw uppercase. csv_series_name and display_name still take
-- precedence.

drop function if exists public.list_distinct_pokemon_series();

create function public.list_distinct_pokemon_series()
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
    select
      p.series,
      max(p.set_release_date) as newest
    from public.pokemon_card_images p
    where p.series is not null and btrim(p.series) <> ''
      and p.card_number is not null and btrim(p.card_number) <> ''
    group by p.series
  ) s
  left join public.pokemon_series_display d on d.series_prefix = s.series
  order by s.newest desc nulls last, s.series;
$$;

comment on function public.list_distinct_pokemon_series() is
  'Distinct series prefixes (single-card rows only); display_name prefers csv_series_name, then TCGdex display_name, then initcap of the raw series value; sorted by newest set release.';

grant execute on function public.list_distinct_pokemon_series() to authenticated;
