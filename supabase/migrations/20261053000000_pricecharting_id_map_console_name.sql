-- 20261053000000_pricecharting_id_map_console_name.sql
--
-- Add console_name + console_name_mismatch to pokemon_card_pricecharting_id.
--
-- PriceCharting returns a `console-name` field on both /api/products and
-- /api/product in the pattern "Pokemon <Set Name>" (e.g. "Pokemon Neo Destiny",
-- "Pokemon Base Set"). Storing it on the mapping row gives operators a
-- readable audit trail — the matched set is visible without an extra API call.
--
-- console_name_mismatch = true when the console-name set (after stripping the
-- "Pokemon " prefix, case-insensitively) does not equal our catalog card_set.
-- A mismatch is a reliable signal that the top-1 search hit is the wrong
-- printing — the same Pokémon card can appear in multiple sets on PriceCharting
-- and a set mismatch narrows it down to a wrong-set pick. Like low_confidence,
-- it is NOT a refusal: the value is still stored, but the row is flagged for
-- the operator verification pass. The two flags are complementary:
--   low_confidence           — product NAME ambiguity (top-2 names identical)
--   console_name_mismatch    — SET mismatch (wrong printing, different set)
-- Either alone, or together, are grounds for a closer look.

alter table public.pokemon_card_pricecharting_id
  add column if not exists console_name           text,
  add column if not exists console_name_mismatch  boolean not null default false;

comment on column public.pokemon_card_pricecharting_id.console_name is
  'PriceCharting''s console-name for the matched product (e.g. "Pokemon Neo Destiny"). Stored for operator verification — lets an operator eyeball the matched set without an extra API call. NULL when the search returned no match or no console-name.';

comment on column public.pokemon_card_pricecharting_id.console_name_mismatch is
  'True when console_name (after stripping "Pokemon " prefix) does not equal our catalog card_set — a signal that the top-1 search hit is the wrong printing. Not a refusal; the handle for the operator verification pass alongside low_confidence.';

-- Partial index for the set-mismatch verification pass, mirroring the existing
-- low_confidence index. Partial keeps it small: mismatches are the minority.
create index if not exists idx_pricecharting_id_console_name_mismatch
  on public.pokemon_card_pricecharting_id (resolved_at desc)
  where console_name_mismatch;
