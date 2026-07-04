-- Nullable manual retail/MSRP price for sealed products. No ingest source provides
-- this (tcgcsv only carries TCGplayer marketplace prices) — populated by hand.
alter table public.pokemon_card_images
  add column if not exists retail_price_cents integer;

alter table public.pokemon_card_images
  add constraint pokemon_card_images_retail_price_cents_check
  check (retail_price_cents is null or retail_price_cents > 0);
