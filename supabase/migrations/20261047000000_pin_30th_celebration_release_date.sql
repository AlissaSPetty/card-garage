-- 20261047000000_pin_30th_celebration_release_date.sql
--
-- WHY
-- ---
-- The 20261046000000 suspicious_release_dates digest WARN fired on its first
-- live run for "ME: 30th Celebration" — an upcoming set whose real release
-- date is 2026-09-16. tcgcsv's rolling publishedOn field was re-writing
-- set_release_date to a near-today value on every nightly ingest, floating
-- the set to the top of the sealed release_new sort and the singles relevance
-- order (which ranks by set_release_date desc).
--
-- Same fix as 20261024000000: pin the card_set in set_release_date_override
-- so the BEFORE INSERT/UPDATE trigger apply_set_release_date_override
-- re-writes set_release_date to the real date on every future ingest write,
-- regardless of what tcgcsv hands us.
--
-- WHAT
-- ----
-- 1. INSERT the override row (real release date: 2026-09-16).
-- 2. Touch all existing rows for this card_set so the trigger fires
--    immediately and the corrected date is live without waiting for ingest.

insert into public.set_release_date_override (card_set, release_date)
values ('ME: 30th Celebration', '2026-09-16')
on conflict (card_set) do update set release_date = excluded.release_date;

-- Fire the trigger on existing rows so the fix is live immediately.
-- The BEFORE UPDATE trigger fires even on a no-op value update, and
-- apply_set_release_date_override's FOUND branch overwrites set_release_date
-- from the override table.
update public.pokemon_card_images
   set updated_at = updated_at
 where card_set = 'ME: 30th Celebration';
