-- 20261048000000_pricecharting_id_map.sql
--
-- Catalog card -> PriceCharting product id mapping (the resolve-once table).
--
-- PriceCharting is the second real-sold vendor (feasibility spike:
-- docs/PRICECHARTING_FEASIBILITY_SPIKE.md; operator green-light 2026-09-09).
-- Its /api/product endpoint keys on a PriceCharting product id, which nothing
-- in our catalog carries, so a card must first be resolved via a full-text
-- /api/products search. That search is:
--   * rate-limited (1 call/sec) and budgeted,
--   * unstable to re-run (a full-text top-1 pick can move between passes), and
--   * often ambiguous on exactly the promo/staff tail this integration targets
--     (PriceCharting tags "[Professor Program]" where TCGplayer prints
--     "(National Championships) [Staff]").
-- So the resolution is done ONCE per card and CACHED here — never re-searched
-- on every worker pass.
--
-- Curation lives in a TABLE, not in per-writer ingest logic — the same idiom as
-- pokemon_card_price_override (20261028000000) and set_release_date_override
-- (20261024000000), and for the same reason (invariant #5: per-writer logic
-- gets re-clobbered by the next ingest). An operator can correct a bad match
-- with one UPDATE and the worker picks it up on the card's next refresh.
--
-- THREE-STATE semantics, and the distinction is load-bearing:
--   no row                      -> never searched; the worker will search it.
--   row, pricecharting_id NULL  -> searched, NO match. The worker skips the
--                                  card forever (this is the negative cache;
--                                  deleting the row is how an operator forces
--                                  a re-search).
--   row, pricecharting_id set   -> fetch the loose-price for this id.
--
-- low_confidence records that the top two search hits were indistinguishable by
-- product-name (same card catalogued under several sets). It is NOT a refusal —
-- the value is still written — it is the queryable handle for the verification
-- pass the spike calls for.
--
-- No SECURITY DEFINER function here, so invariant #9's revoke does not apply.

create table if not exists public.pokemon_card_pricecharting_id (
  pokemon_card_image_id uuid primary key
    references public.pokemon_card_images (id) on delete cascade,
  -- NULL is meaningful: "searched, no match found" (see the three states above).
  pricecharting_id      text,
  -- The exact query string that produced this result, for debugging a bad match.
  search_query          text,
  -- The matched `product-name`, so an operator can eyeball a wrong match
  -- without a second API call.
  matched_name          text,
  low_confidence        boolean not null default false,
  resolved_at           timestamptz not null default now()
);

comment on table public.pokemon_card_pricecharting_id is
  'Catalog card -> PriceCharting product id, resolved once via /api/products and cached (the search is rate-limited, unstable to re-run, and ambiguous on the promo/staff tail). NULL pricecharting_id = searched, no match: a negative cache the worker honours forever. Written by market-sold-comps-queue-worker (service_role); hand-correctable by an operator, mirroring the pokemon_card_price_override / set_release_date_override curation idiom.';
comment on column public.pokemon_card_pricecharting_id.pricecharting_id is
  'PriceCharting product id (their `id` field, as text). NULL = searched and nothing matched — distinct from "no row", which means never searched.';
comment on column public.pokemon_card_pricecharting_id.low_confidence is
  'True when the top two search hits shared a product-name (the same card under several sets), so the top-1 pick was a coin flip. Not a refusal — the handle for a verification pass.';

-- Non-unique index for the operator verification pass (`where low_confidence`),
-- partial so it stays tiny: the flagged rows are the minority by construction.
create index if not exists idx_pricecharting_id_low_confidence
  on public.pokemon_card_pricecharting_id (resolved_at desc)
  where low_confidence;

alter table public.pokemon_card_pricecharting_id enable row level security;

-- Operator-only (invariant #8). service_role bypasses RLS entirely and is how
-- the queue worker reads/writes; no anon or authenticated policy exists, so the
-- mapping is invisible to the app.
drop policy if exists pricecharting_id_operator_all on public.pokemon_card_pricecharting_id;
create policy pricecharting_id_operator_all
  on public.pokemon_card_pricecharting_id
  for all
  using ((select public.is_operator()))
  with check ((select public.is_operator()));

grant select on public.pokemon_card_pricecharting_id to authenticated;
grant all    on public.pokemon_card_pricecharting_id to service_role;
