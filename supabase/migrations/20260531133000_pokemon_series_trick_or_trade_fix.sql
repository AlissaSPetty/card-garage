-- Fix "Trick Or Trade Booster Bundle" → "Trick or Trade Booster Bundle".
-- initcap() capitalizes "Or" as a word; the conjunction should be lowercase.

insert into public.pokemon_series_display (series_prefix, csv_series_name)
values ('TRICK OR TRADE BOOSTER BUNDLE', 'Trick or Trade Booster Bundle')
on conflict (series_prefix)
  do update set csv_series_name = excluded.csv_series_name;
