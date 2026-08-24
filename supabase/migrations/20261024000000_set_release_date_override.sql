-- Durable curated set_release_date overrides for the groups whose tcgcsv
-- publishedOn is a bogus recent date.
--
-- ROOT CAUSE. The catalog ingest writes set_release_date from tcgcsv's
-- group.publishedOn (mapTcgcsvProductToRow in _shared/listing/tcgcsv_product.ts).
-- For 19 legacy/promo/catch-all groups that value is NOT a real release date --
-- it is a bogus recent date (measured 2026-08-24: all 19 sit at current_date-1,
-- 2026-08-23, across 2,150 rows -- singles AND sealed). It clobbers the entire
-- group every nightly ingest, e.g. "First Partner Pack" = 24 singles + 9 sealed
-- all 2026-08-23; "Nintendo Promos" = 95 singles; "Miscellaneous Cards &
-- Products" = 678 rows. On the sealed grid's default release_new sort those
-- bogus-recent dates float to the TOP ahead of everything actually purchasable
-- ("products without a date show first"); on singles they corrupt the relevance
-- (newest-set-first) search order too.
--
-- 20260531140000 already hand-curated the correct dates for EXACTLY these 19
-- sets, but as a one-time UPDATE -- so the nightly ingest re-overwrites it and
-- the correction never sticks. This migration makes the curation DURABLE.
--
-- WHY A TABLE + TRIGGER (not ingest-code, not another one-time UPDATE):
--   * A curated TABLE (like pokemon_series_group) keeps the taxonomy as data;
--     a future bad group is one INSERT, no code change.
--   * A BEFORE INSERT/UPDATE TRIGGER on pokemon_card_images can't be bypassed
--     by any writer and survives every ingest -- unlike per-writer ingest-code
--     logic, which invariant #5 records as having failed twice for the sold
--     queue ("Capture lives in a TABLE TRIGGER, not in the ... inserting RPCs").
--   * A one-time UPDATE is what 20260531140000 already tried; the ingest wins.
--
-- Trigger firing order matters: this trigger is named `trg_apply_...` so it
-- sorts BEFORE `trg_pokemon_card_images_noop_suppress` (same BEFORE-UPDATE
-- timing fires alphabetically by trigger name, and 'a' < 'p'). That way the
-- override rewrites new.set_release_date BEFORE the no-op comparison, so a
-- nightly ingest that re-sends the bogus date collapses to a no-op write once
-- the stored value already matches the override (no heap thrashing).
--
-- Miscellaneous Cards & Products -> NULL (operator decision 2026-08-24): a true
-- grab-bag has no coherent release date. NULL sorts it last in BOTH release_new
-- and release_old via the existing `is_unreleased ... nulls last, set_release_date
-- ... nulls last` sealed sort key; the other 18 sets get their real dates from
-- 20260531140000 so they order by when they actually released.
--
-- The override table is a NULL-carrying map: a row that EXISTS pins the value
-- (the trigger uses plpgsql FOUND, so an override to NULL is honored and is
-- distinct from "no override row"); no row = leave the ingest value alone.

-- 1) Curated override table --------------------------------------------------
create table if not exists public.set_release_date_override (
  card_set     text primary key,
  release_date date,               -- nullable: an existing row with NULL forces NULL
  reason       text,
  created_at   timestamptz not null default now()
);

comment on table public.set_release_date_override is
  'Curated set_release_date pins for card_sets whose tcgcsv group.publishedOn is a bogus recent date (see 20261024000000 / 20260531140000). A row that EXISTS forces pokemon_card_images.set_release_date to release_date (which may be NULL) via trg_apply_set_release_date_override on every insert/update; no row = leave the ingest value alone. Operator-curated; add a row when a new group shows the same clobbering.';

-- Operator-only surface (invariant #8). service_role bypasses RLS (the ingest
-- writer + the trigger read it through that); operators may inspect it.
alter table public.set_release_date_override enable row level security;

drop policy if exists set_release_date_override_operator_read on public.set_release_date_override;
create policy set_release_date_override_operator_read
  on public.set_release_date_override
  for select
  to authenticated
  using ((select public.is_operator()));

grant select on public.set_release_date_override to authenticated;
grant all    on public.set_release_date_override to service_role;

-- 2) Seed: the 19 sets from 20260531140000, Miscellaneous pinned to NULL -------
insert into public.set_release_date_override (card_set, release_date, reason) values
  ('Alternate Art Promos',               '2017-01-01'::date, 'tcgcsv publishedOn unreliable; real date curated (20260531140000)'),
  ('Blister Exclusives',                 '1999-01-09'::date, 'tcgcsv publishedOn unreliable; real date curated (20260531140000)'),
  ('Burger King Promos',                 '1999-01-09'::date, 'tcgcsv publishedOn unreliable; real date curated (20260531140000)'),
  ('EX Trainer Kit 1: Latias & Latios',  '2004-06-01'::date, 'tcgcsv publishedOn unreliable; real date curated (20260531140000)'),
  ('EX Trainer Kit 2: Plusle & Minun',   '2006-03-01'::date, 'tcgcsv publishedOn unreliable; real date curated (20260531140000)'),
  ('First Partner Pack',                 '2025-03-26'::date, 'tcgcsv publishedOn unreliable; real date curated (20260531140000)'),
  ('Nintendo Promos',                    '2003-01-01'::date, 'tcgcsv publishedOn unreliable; real date curated (20260531140000)'),
  ('Pikachu World Collection Promos',    '2000-09-12'::date, 'tcgcsv publishedOn unreliable; real date curated (20260531140000)'),
  ('POP Series 1',                       '2004-09-01'::date, 'tcgcsv publishedOn unreliable; real date curated (20260531140000)'),
  ('POP Series 2',                       '2005-08-01'::date, 'tcgcsv publishedOn unreliable; real date curated (20260531140000)'),
  ('POP Series 3',                       '2006-04-01'::date, 'tcgcsv publishedOn unreliable; real date curated (20260531140000)'),
  ('POP Series 4',                       '2006-08-01'::date, 'tcgcsv publishedOn unreliable; real date curated (20260531140000)'),
  ('POP Series 5',                       '2007-03-01'::date, 'tcgcsv publishedOn unreliable; real date curated (20260531140000)'),
  ('POP Series 6',                       '2007-09-01'::date, 'tcgcsv publishedOn unreliable; real date curated (20260531140000)'),
  ('POP Series 7',                       '2008-03-01'::date, 'tcgcsv publishedOn unreliable; real date curated (20260531140000)'),
  ('POP Series 8',                       '2008-08-01'::date, 'tcgcsv publishedOn unreliable; real date curated (20260531140000)'),
  ('POP Series 9',                       '2009-03-01'::date, 'tcgcsv publishedOn unreliable; real date curated (20260531140000)'),
  ('Professor Program Promos',           '2002-01-01'::date, 'tcgcsv publishedOn unreliable; real date curated (20260531140000)'),
  ('Miscellaneous Cards & Products',      null::date,        'catch-all grab-bag; no coherent release date -> NULL sorts last both directions (operator 2026-08-24)')
on conflict (card_set) do update
  set release_date = excluded.release_date,
      reason       = excluded.reason;

-- 3) Trigger: force set_release_date from the override on every write ---------
-- SECURITY INVOKER (like trg_pokemon_card_images_noop_suppress): the only
-- writer of pokemon_card_images is service_role/postgres, both of which read the
-- override table fine (broad grant above + RLS bypass). `set search_path = ''`
-- so the body is schema-qualified and cannot be hijacked.
create or replace function public.apply_set_release_date_override()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_date date;
begin
  select o.release_date
    into v_date
    from public.set_release_date_override o
   where o.card_set = new.card_set;
  -- FOUND distinguishes "override row exists (pin, even to NULL)" from "no row
  -- (leave the ingest value)".
  if found then
    new.set_release_date := v_date;
  end if;
  return new;
end;
$$;

comment on function public.apply_set_release_date_override() is
  'BEFORE INSERT/UPDATE trigger on pokemon_card_images: if the row''s card_set has a set_release_date_override row, force set_release_date to it (may be NULL). Named trg_apply_... so it fires before trg_pokemon_card_images_noop_suppress. See 20261024000000.';

drop trigger if exists trg_apply_set_release_date_override on public.pokemon_card_images;
create trigger trg_apply_set_release_date_override
  before insert or update on public.pokemon_card_images
  for each row
  execute function public.apply_set_release_date_override();

-- 4) One-time backfill of existing clobbered rows ----------------------------
-- `is distinct from` so only rows that actually differ are written (NULL-safe);
-- the date-only change won't fire the price-gated clear_low_value_exclusion
-- AFTER trigger or the "update of tcgplayer_prices_by_finish" AFTER trigger.
update public.pokemon_card_images pci
   set set_release_date = o.release_date
  from public.set_release_date_override o
 where pci.card_set = o.card_set
   and pci.set_release_date is distinct from o.release_date;
