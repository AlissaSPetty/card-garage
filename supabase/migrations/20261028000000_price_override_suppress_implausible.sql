-- Durable curated TCGplayer price overrides — suppress implausible catalog
-- prices that the nightly tcgcsv ingest keeps re-writing.
--
-- ROOT CAUSE. The catalog ingest maps tcgcsv's /prices feed straight onto
-- pokemon_card_images (mapTcgcsvProductToRow in
-- _shared/listing/tcgcsv_product.ts) — both the legacy scalar
-- `tcgplayer_price_cents` and the per-finish `tcgplayer_prices_by_finish`
-- JSON. tcgcsv reports whatever TCGplayer's marketplace says, and TCGplayer
-- reports joke listings. Measured 2026-08-29, EXACTLY ONE catalog row carries
-- one: tcgplayer_product_id 680957, "Eevee - 143/191 (Southeast Asia
-- Exclusive)" (set "League & Championship Cards", card id
-- 8ab64927-70f6-4e85-8402-5e4ad955054a), priced at $100,000.00 by a single
-- listing.
--
-- WHERE THE $100k LIVES, and why nulling one column is not enough:
--   * tcgplayer_price_cents = 10000000   (the legacy scalar), AND
--   * tcgplayer_prices_by_finish =
--       {"Holofoil": {"low_cents": 10000000, "high_cents": 10000000,
--                     "direct_cents": null,  "market_cents": null}}
-- The display collapses a finish to one number with tcgPrimaryCents() =
-- `market_cents ?? low_cents ?? direct_cents` (catalogTile.ts), so the JSON's
-- low_cents is what actually renders on a tile. Nulling only the legacy column
-- would leave the $100k on screen.
--
-- BLAST RADIUS of leaving it: it pins the top of every price-desc sort
-- (idx_pokemon_card_images_card_set_price / sort:"price_high"), floats to the
-- top of the singles "relevance" order, inflates any portfolio total that
-- includes a copy, and — because CardPricingPanel is shared with the
-- public-pages Astro build — is emitted into indexed structured data.
--
-- NOT affected, verified rather than assumed: the $100k never entered the
-- history/delta/hot-mover pipeline, because those all key on
-- market_price_cents and this card's market_cents has always been null —
-- insert_tcgplayer_snapshots_if_changed() only stores the price it is handed
-- (market null), card_price_history filters `market_price_cents is not null`,
-- and refresh_tcgplayer_price_deltas() ranks snapshots with the same filter.
-- So there is no snapshot backfill to do here; the damage is confined to the
-- two columns this migration governs.
--
-- WHY A TABLE + TRIGGER (not ingest code, not a one-time UPDATE):
--   * A bare UPDATE does not stick — the nightly ingest upserts on
--     tcgplayer_product_id and re-writes both columns. That is exactly how
--     20260531140000's one-time set_release_date correction was silently
--     undone every night until 20261024000000 made it durable.
--   * Per-writer ingest-code logic is what invariant #5 records as having
--     failed twice for the sold queue. A BEFORE INSERT OR UPDATE trigger on
--     pokemon_card_images cannot be bypassed by any writer.
--   * A curated TABLE keeps the exception list as DATA: the next joke listing
--     is one INSERT, no code change and no deploy.
-- This migration is the direct sibling of
-- 20261024000000_set_release_date_override.sql and deliberately mirrors its
-- structure, RLS posture, trigger-naming trick and backfill shape.
--
-- KEYED ON tcgplayer_product_id, not the card uuid: that is the ingest's
-- upsert conflict target (pokemon_card_images_tcgplayer_product_id_uidx) and
-- the identifier the operator can read off a TCGplayer URL. It survives a row
-- being deleted and re-ingested; a uuid would not.
--
-- The override table is a NULL-carrying map, same contract as
-- set_release_date_override: a row that EXISTS pins the value (the trigger
-- uses plpgsql FOUND, so an override of NULL is honored and is distinct from
-- "no override row"); no row = leave the ingest value alone.

-- 1) Curated override table --------------------------------------------------
create table if not exists public.pokemon_card_price_override (
  tcgplayer_product_id bigint primary key,
  -- NULLABLE, and NULL is the meaningful case: NULL = SUPPRESS (force this
  -- card's TCGplayer price to "no price at all"). A non-null value PINS that
  -- price instead. Kept for that second use (a corrected price rather than a
  -- suppression); nothing seeded today uses it — see the trigger's comment.
  override_price_cents integer,
  note                 text,
  -- Whoever inserted the row, when inserted through PostgREST as an operator.
  -- Nullable on purpose: auth.uid() is NULL under a migration/postgres
  -- context, so `not null` would refuse the seed below. Deliberately NOT a FK
  -- to auth.users either: this is a permanent catalog correction and must not
  -- be cascade-deleted along with an operator account.
  created_by           uuid default auth.uid(),
  created_at           timestamptz not null default now(),
  -- 0 would be ambiguous: SQL tcgplayer_active_finishes() reads a legacy
  -- `coalesce(v_legacy, 0) != 0` as "no price signal" (invariant #4), so a
  -- 0 pin would mean the same thing as a suppression but by a different
  -- route. Use NULL to suppress.
  constraint pokemon_card_price_override_positive
    check (override_price_cents is null or override_price_cents > 0)
);

comment on table public.pokemon_card_price_override is
  'Curated TCGplayer price pins keyed on tcgplayer_product_id, for catalog rows whose tcgcsv price is implausible (joke listings). A row that EXISTS forces pokemon_card_images.tcgplayer_price_cents and tcgplayer_prices_by_finish via trg_apply_pokemon_card_price_override on every insert/update; no row = leave the ingest value alone. override_price_cents NULL = suppress the price entirely; non-null = pin that price. Operator-curated (see 20261028000000).';
comment on column public.pokemon_card_price_override.override_price_cents is
  'NULL = suppress (force both price columns to NULL). Non-null = pin this price. Never 0 (see the positive check).';

-- Operator-only surface (invariant #8). service_role bypasses RLS (the ingest
-- writer + the trigger read it through that); operators may inspect it.
-- There is deliberately no anon/authenticated INSERT/UPDATE/DELETE policy:
-- curation happens via a migration or via service_role.
alter table public.pokemon_card_price_override enable row level security;

drop policy if exists pokemon_card_price_override_operator_read on public.pokemon_card_price_override;
create policy pokemon_card_price_override_operator_read
  on public.pokemon_card_price_override
  for select
  to authenticated
  using ((select public.is_operator()));

grant select on public.pokemon_card_price_override to authenticated;
grant all    on public.pokemon_card_price_override to service_role;

-- 2) Trigger: force the price from the override on every write ---------------
-- SECURITY INVOKER (like trg_pokemon_card_images_noop_suppress and
-- trg_apply_set_release_date_override): the only writer of
-- pokemon_card_images is service_role/postgres, both of which read the
-- override table fine (broad grant above + RLS bypass). `set search_path = ''`
-- so the body is schema-qualified and cannot be hijacked.
--
-- Invariant #9 (revoke EXECUTE on new SECURITY DEFINER functions) does not
-- apply: this is SECURITY INVOKER and returns `trigger`, which PostgREST
-- never exposes as an /rpc/ endpoint. Same posture as
-- apply_set_release_date_override().
create or replace function public.apply_pokemon_card_price_override()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_cents  integer;
  v_pinned jsonb;
begin
  select o.override_price_cents
    into v_cents
    from public.pokemon_card_price_override o
   where o.tcgplayer_product_id = new.tcgplayer_product_id;

  -- FOUND distinguishes "override row exists (pin, even to NULL)" from "no row
  -- (leave the ingest value)". A row whose override_price_cents IS NULL is the
  -- suppression case and MUST NOT be read as "no override".
  if not found then
    return new;
  end if;

  if v_cents is null then
    -- SUPPRESS. Both columns, deliberately:
    --   * tcgplayer_price_cents is what price-desc sorts and the legacy
    --     card-level display fallback read;
    --   * tcgplayer_prices_by_finish is what tcgPrimaryCents() actually
    --     renders (`market_cents ?? low_cents ?? direct_cents`), so leaving it
    --     would leave the bogus number on screen.
    -- Nulling the WHOLE json (rather than blanking the price fields inside it)
    -- is the deliberate choice: SQL public.tcgplayer_active_finishes() treats a
    -- NULL prices json as "TCGplayer data has not arrived — do not delete
    -- anything" and returns all three finishes, so the card stays sold-comp
    -- eligible through every enqueuer. An empty-but-present json would instead
    -- return NO active finishes and quietly drop the card out of the sold
    -- queue. The resulting row is byte-identical to the ~4.3% of the catalog
    -- that tcgcsv simply has no price for, which is an already-tolerated state.
    --
    -- KNOWN, ACCEPTED CONSEQUENCES on the Edge side. The TS copies of
    -- tcgplayerActiveFinishes() gate that same all-three fallback on
    -- cardHasTcgPricingScope(), which is TRUE when the columns are
    -- selected-but-null -- so where SQL returns all three, TS returns []. That
    -- pre-existing tri-sync asymmetry (already recorded in CLAUDE.md's finish
    -- tri-sync row) means a suppressed card behaves EXACTLY like an unpriced
    -- one, i.e.:
    --   * market_comps_ingest_card.ts computes excludedBin = all three and
    --     DELETES the card's market_rss_cards + market_rss_active_observations
    --     rows on its next crawl touch, then runs no BIN searches. No active
    --     listings on card detail, no deal-finder row.
    --   * market_sold_comps_ingest_card.ts skips the PPT leg
    --     (pptSoldFromSource's primaryFinish is undefined). The observed and
    --     Browse-estimate legs are NOT finish-scoped and still run for every
    --     finish the SQL enqueuers queue.
    -- Both are properties of the "no TCG price" state, not of this trigger; the
    -- fix, if the tail ever matters, is aligning the TS null/null fallback with
    -- SQL -- an invariant #4 change affecting the whole unpriced population,
    -- deliberately NOT bundled here.
    new.tcgplayer_price_cents      := null;
    new.tcgplayer_prices_by_finish := null;
    return new;
  end if;

  -- PIN. UNTESTED / UNUSED TODAY -- no seeded row takes this branch (the only
  -- override so far is a suppression). Implemented so the column's semantics
  -- are real rather than aspirational, and written so it can never leave a
  -- stale wrong number visible: every finish object is REPLACED with one that
  -- carries the pinned value as market_cents and nulls low/high/direct. A
  -- patch that only set market_cents would leave the original (wrong) low/high
  -- showing on CardPricingPanel's Low/High tabs.
  --
  -- Known wart of pinning ONE price onto EVERY finish: when a card has both
  -- Normal and Holo, dropNormalWhenSamePriceAsHolo() (all three copies of the
  -- finish tri-sync, invariant #4) drops Normal from the active-finish set
  -- because the two now share a primary price. That is inherent to a
  -- single-value pin, not a bug in this trigger — a future real use of this
  -- branch should decide per-finish pins if that matters.
  new.tcgplayer_price_cents := v_cents;

  if new.tcgplayer_prices_by_finish is not null
     and jsonb_typeof(new.tcgplayer_prices_by_finish) = 'object' then
    select jsonb_object_agg(
             e.key,
             jsonb_build_object(
               'market_cents', v_cents,
               'low_cents',    null::integer,
               'high_cents',   null::integer,
               'direct_cents', null::integer
             )
           )
      into v_pinned
      from jsonb_each(new.tcgplayer_prices_by_finish) as e;
    -- jsonb_object_agg over an empty object returns NULL; leave the stored
    -- value alone in that case rather than silently switching it to the
    -- "no TCG data" NULL, which has different finish-scope semantics.
    if v_pinned is not null then
      new.tcgplayer_prices_by_finish := v_pinned;
    end if;
  end if;

  return new;
end;
$$;

comment on function public.apply_pokemon_card_price_override() is
  'BEFORE INSERT/UPDATE trigger on pokemon_card_images: if the row''s tcgplayer_product_id has a pokemon_card_price_override row, force its TCGplayer price. NULL override = suppress (both tcgplayer_price_cents and tcgplayer_prices_by_finish set to NULL); non-null = pin that price into both. Named trg_apply_... so it fires before trg_pokemon_card_images_noop_suppress. See 20261028000000.';

-- TRIGGER FIRING ORDER. Postgres fires same-timing row triggers in
-- alphabetical order by trigger name. The three BEFORE triggers on this table
-- sort:
--   1. trg_apply_pokemon_card_price_override   (this one)
--   2. trg_apply_set_release_date_override     (20261024000000)
--   3. trg_pokemon_card_images_noop_suppress   (20260703045951)
-- Only (3) is load-bearing: it compares to_jsonb(new) against to_jsonb(old)
-- and returns NULL to skip the heap write when they match. Rewriting the price
-- BEFORE that comparison is what lets a nightly ingest that re-sends the
-- $100k collapse to a no-op once the stored value already matches the
-- override — otherwise every ingest would rewrite the row (heap churn) and the
-- AFTER triggers would fire on a row that did not really change.
-- (1) vs (2) is arbitrary: they touch disjoint columns (price vs
-- set_release_date) and neither reads what the other writes, so their relative
-- order cannot matter. The 'a' < 'p' ordering trick is the same one
-- 20261024000000 relies on.
drop trigger if exists trg_apply_pokemon_card_price_override on public.pokemon_card_images;
create trigger trg_apply_pokemon_card_price_override
  before insert or update on public.pokemon_card_images
  for each row
  execute function public.apply_pokemon_card_price_override();

-- 3) Seed: the one measured joke listing -------------------------------------
insert into public.pokemon_card_price_override (tcgplayer_product_id, override_price_cents, note)
values (
  680957,
  null,
  '$100,000 joke TCGplayer listing — "Eevee - 143/191 (Southeast Asia Exclusive)", set "League & Championship Cards", card 8ab64927-70f6-4e85-8402-5e4ad955054a. Measured 2026-08-29 (uncomped-highvalue-query-fix workstream): low_cents/high_cents = 10000000 with market_cents null, so tcgPrimaryCents() rendered $100k and it pinned the top of every price-desc sort.'
)
on conflict (tcgplayer_product_id) do update
  set override_price_cents = excluded.override_price_cents,
      note                 = excluded.note;

-- 4) One-time backfill of already-stored bad values --------------------------
-- The trigger only fires on FUTURE writes, so the currently-stored $100k has
-- to be corrected here.
--
-- Rather than restating the trigger's logic (two definitions of one rule is
-- the exact drift class CLAUDE.md keeps warning about), this TOUCHES every
-- overridden row and lets the trigger do the work: `set updated_at =
-- updated_at` is a no-op assignment, the BEFORE trigger above rewrites the
-- price columns on NEW, and trg_pokemon_card_images_noop_suppress then either
-- writes (values actually changed) or returns NULL (already correct).
-- Consequences, all intended:
--   * Idempotent — re-running the migration writes nothing the second time,
--     because the no-op suppressor sees an identical row.
--   * Correct for BOTH branches (suppress and pin) with no duplicated logic.
--   * trg_sync_market_sold_comps_finishes is `AFTER UPDATE OF
--     tcgplayer_prices_by_finish`; column-scoped triggers fire on the columns
--     named in the UPDATE's target list, and this statement names only
--     updated_at, so it does not fire. (It would be a no-op anyway: it returns
--     early unless OLD's prices json was NULL.)
--   * trg_pokemon_card_images_clear_low_value_exclusion's WHEN requires
--     `new.tcgplayer_price_cents >= 99`, which is NULL-false for a suppressed
--     row, so it does not fire either.
update public.pokemon_card_images pci
   set updated_at = pci.updated_at
 where exists (
   select 1
     from public.pokemon_card_price_override o
    where o.tcgplayer_product_id = pci.tcgplayer_product_id
 );
