-- One-time correction of set_release_date values that were set to the ingest
-- date instead of the actual release date. Source: manually curated CSV.

update public.pokemon_card_images
set set_release_date = correction.release_date
from (values
  ('Alternate Art Promos',               '2017-01-01'::date),
  ('Blister Exclusives',                 '1999-01-09'::date),
  ('Burger King Promos',                 '1999-01-09'::date),
  ('EX Trainer Kit 1: Latias & Latios',  '2004-06-01'::date),
  ('EX Trainer Kit 2: Plusle & Minun',   '2006-03-01'::date),
  ('First Partner Pack',                 '2025-03-26'::date),
  ('Nintendo Promos',                    '2003-01-01'::date),
  ('Pikachu World Collection Promos',    '2000-09-12'::date),
  ('POP Series 1',                       '2004-09-01'::date),
  ('POP Series 2',                       '2005-08-01'::date),
  ('POP Series 3',                       '2006-04-01'::date),
  ('POP Series 4',                       '2006-08-01'::date),
  ('POP Series 5',                       '2007-03-01'::date),
  ('POP Series 6',                       '2007-09-01'::date),
  ('POP Series 7',                       '2008-03-01'::date),
  ('POP Series 8',                       '2008-08-01'::date),
  ('POP Series 9',                       '2009-03-01'::date),
  ('Professor Program Promos',           '2002-01-01'::date),
  ('Miscellaneous Cards & Products',     '1999-01-09'::date)
) as correction (card_set, release_date)
where public.pokemon_card_images.card_set = correction.card_set;
