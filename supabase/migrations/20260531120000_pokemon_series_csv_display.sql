-- Phase 1: authoritative series display names from tradingcarddex/Pokemon-Card-CSV.
--
-- Adds csv_series_name to pokemon_series_display as a stable, manually-curated column
-- keyed by the exact folder name in the CSV repo. This is separate from display_name
-- (populated by TCGdex ingest, which overwrites on each run) so the two sources don't
-- race. The RPC prefers csv_series_name when set.
--
-- Covers the 16 series with English folder names in the CSV repo. Series outside this
-- list (Japanese sets, promos without a clean prefix) fall back to the existing tcgdex
-- display_name or the raw series_prefix.

alter table public.pokemon_series_display
  add column if not exists csv_series_name text;

comment on column public.pokemon_series_display.csv_series_name is
  'Canonical series name from tradingcarddex/Pokemon-Card-CSV folder; preferred over display_name in UI. Null for series not covered by the CSV repo.';

insert into public.pokemon_series_display (series_prefix, csv_series_name)
values
  ('BASE', 'Base'),
  ('GYM',  'Gym'),
  ('NEO',  'Neo'),
  ('E',    'E-Card'),
  ('EX',   'EX'),
  ('NP',   'NP'),
  ('POP',  'POP'),
  ('DP',   'Diamond & Pearl'),
  ('PL',   'Platinum'),
  ('HGSS', 'HeartGold & SoulSilver'),
  ('BW',   'Black & White'),
  ('XY',   'XY'),
  ('SM',   'Sun & Moon'),
  ('SWSH', 'Sword & Shield'),
  ('SV',   'Scarlet & Violet'),
  ('ME',   'Mega Evolution')
on conflict (series_prefix)
  do update set csv_series_name = excluded.csv_series_name;

-- Update RPC: prefer csv_series_name (stable) over display_name (tcgdex, overwritten on ingest).
-- Return shape is unchanged: (series text, display_name text, sort_newest date).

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
    coalesce(d.csv_series_name, d.display_name) as display_name,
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
  'Distinct series prefixes (single-card rows only); display_name prefers csv_series_name from Pokemon-Card-CSV folder, falls back to TCGdex display_name; sorted by newest set release.';

grant execute on function public.list_distinct_pokemon_series() to authenticated;
