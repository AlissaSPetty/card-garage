-- 20261056000000_pricecharting_id_map_card_number_mismatch.sql
--
-- Adds card_number_mismatch to pokemon_card_pricecharting_id.
--
-- (console_name and console_name_mismatch were added on a parallel branch in
-- migration 20261053000000 and must not be recreated here.)
--
--   card_number_mismatch    — True when the number embedded in PriceCharting's
--                             product-name (e.g. "#107") does not match the
--                             primary part of our catalog's card_number (the
--                             part before '/'), and BOTH sides carry a number.
--                             Absence of a number on either side = no signal =
--                             false. Catches same-set / same-name wrong-printing
--                             cases that console_name_mismatch and low_confidence
--                             both miss.
--
-- NOT refusals — the value is still stored, the flags are the queryable handles
-- for operator verification passes. Same posture as low_confidence.
--
-- Invariant #9: no SECURITY DEFINER function added here; the column additions
-- need no revoke.

alter table public.pokemon_card_pricecharting_id
  add column if not exists card_number_mismatch   boolean not null default false;

comment on column public.pokemon_card_pricecharting_id.card_number_mismatch is
  'True when the number in PriceCharting''s product-name (#N) does not match the primary part of our catalog card_number (before "/"), and both sides carry a number. Absence on either side = false (no signal).';

-- Partial index for the operator verification pass — only the flagged minority.
create index if not exists idx_pricecharting_id_card_number_mismatch
  on public.pokemon_card_pricecharting_id (resolved_at desc)
  where card_number_mismatch;
