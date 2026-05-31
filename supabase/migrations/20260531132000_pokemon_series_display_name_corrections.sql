-- Fix display names that initcap() cannot handle correctly:
-- McDonald's (Mc prefix) and SVE (acronym rendered as "Sve").

insert into public.pokemon_series_display (series_prefix, csv_series_name)
values
  ('MCDONALD''S PROMOS',                  'McDonald''s Promos'),
  ('MCDONALD''S 25TH ANNIVERSARY PROMOS', 'McDonald''s 25th Anniversary Promos'),
  ('SVE',                                  'Scarlet & Violet Energies')
on conflict (series_prefix)
  do update set csv_series_name = excluded.csv_series_name;
