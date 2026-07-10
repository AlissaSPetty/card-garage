-- ---------------------------------------------------------------------------
-- Graded collection tracking (graded-cards plan Phase 4)
-- ---------------------------------------------------------------------------
-- Users can own graded copies (PSA 10 Charizard) valued at graded prices.
-- Representation decision: a SEPARATE user_graded_cards table, mirroring
-- user_collection_cards exactly — NOT grade columns on the raw table (which
-- would widen its unique key, the collection_adjust_quantity signature, the
-- cardId::finish map format, and snapshot grouping for a minority use case),
-- and NOT grade-in-card_type (impossible anyway: card_type is the
-- market_rss_card_type enum, and grade must never enter finish logic —
-- invariant #4 deliberately untouched).
--
--   1. user_graded_cards: owned quantities per (collection, card, company,
--      grade). Delete-at-zero, owner-only RLS, composite owner-consistency FK.
--   2. graded_collection_adjust_quantity(): atomic delta upsert — body
--      mirrors collection_adjust_quantity() verbatim apart from the key.
--   3. user_collection_card_lots grows nullable grading_company/grade (a lot
--      can be for a graded purchase); both-or-neither CHECK.
--   4. portfolio_value_snapshots grows graded_value_cents;
--      total_value_cents includes it going forward (portfolio-snapshot fn).

-- ----- 1. Owned graded copies -------------------------------------------------

create table public.user_graded_cards (
  id uuid primary key default gen_random_uuid(),
  collection_id uuid not null,
  user_id uuid not null references auth.users (id) on delete cascade,
  pokemon_card_image_id uuid not null
    references public.pokemon_card_images (id) on delete cascade,
  grading_company text not null,
  grade text not null,
  -- Delete-at-zero semantics: the table holds only what the user owns.
  quantity integer not null check (quantity > 0),
  created_at timestamptz not null default now(),
  -- Repo convention: no updated_at triggers; the write RPC sets it explicitly.
  updated_at timestamptz not null default now(),
  unique (collection_id, pokemon_card_image_id, grading_company, grade),
  -- An item's user_id must match its collection's owner. FK checks bypass RLS,
  -- so without this a user could insert into someone else's collection id.
  foreign key (collection_id, user_id)
    references public.user_collections (id, user_id) on delete cascade
);

create index user_graded_cards_user_idx
  on public.user_graded_cards (user_id);
create index user_graded_cards_card_idx
  on public.user_graded_cards (pokemon_card_image_id);

comment on table public.user_graded_cards is
  'Owned graded copies per (collection, card, grading_company, grade) — graded-cards plan Phase 4. Sibling of user_collection_cards (which stays finish-keyed and untouched); all writes via graded_collection_adjust_quantity().';

alter table public.user_graded_cards enable row level security;

create policy user_graded_cards_own on public.user_graded_cards
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

-- ----- 2. Atomic quantity adjustment -------------------------------------------
-- Body mirrors public.collection_adjust_quantity() verbatim apart from the
-- (company, grade) key — keep the two in sync if either's concurrency
-- semantics ever change.

create or replace function public.graded_collection_adjust_quantity(
  p_card_id uuid,
  p_company text,
  p_grade text,
  p_delta integer
) returns integer
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_collection uuid;
  v_qty integer;
begin
  if p_delta is null or p_delta = 0 then
    raise exception 'p_delta must be a non-zero integer';
  end if;
  if p_company is null or trim(p_company) = '' or p_grade is null or trim(p_grade) = '' then
    raise exception 'p_company and p_grade are required';
  end if;

  -- Get-or-create the caller's default collection. Concurrent first writes
  -- race on the partial unique index; losers fall through to the re-select.
  select id into v_collection
    from public.user_collections
    where user_id = (select auth.uid()) and is_default;

  if v_collection is null then
    begin
      insert into public.user_collections (user_id)
        values ((select auth.uid()))
        returning id into v_collection;
    exception when unique_violation then
      select id into v_collection
        from public.user_collections
        where user_id = (select auth.uid()) and is_default;
    end;
  end if;

  if p_delta > 0 then
    insert into public.user_graded_cards
        (collection_id, user_id, pokemon_card_image_id, grading_company, grade, quantity)
      values (v_collection, (select auth.uid()), p_card_id, p_company, p_grade, p_delta)
      on conflict (collection_id, pokemon_card_image_id, grading_company, grade)
      do update set
        quantity = public.user_graded_cards.quantity + excluded.quantity,
        updated_at = now()
      returning quantity into v_qty;
  else
    -- Only update when the result stays positive — writing 0 first would trip
    -- the check constraint. Otherwise fall through to delete (no-op if the row
    -- doesn't exist, i.e. decrement on nothing owned).
    update public.user_graded_cards
      set quantity = quantity + p_delta,
          updated_at = now()
      where collection_id = v_collection
        and pokemon_card_image_id = p_card_id
        and grading_company = p_company
        and grade = p_grade
        and quantity + p_delta > 0
      returning quantity into v_qty;
    if not found then
      delete from public.user_graded_cards
        where collection_id = v_collection
          and pokemon_card_image_id = p_card_id
          and grading_company = p_company
          and grade = p_grade;
      return 0;
    end if;
  end if;

  return v_qty;
end;
$$;

revoke execute on function
  public.graded_collection_adjust_quantity(uuid, text, text, integer)
  from public, anon;

-- ----- 3. Cost-basis lots: optional grade dimension ----------------------------

alter table public.user_collection_card_lots
  add column grading_company text,
  add column grade text,
  add constraint user_collection_card_lots_grade_pair_check
    check ((grading_company is null) = (grade is null));

comment on column public.user_collection_card_lots.grading_company is
  'Set (with grade) when the lot is a graded purchase — its cost basis then applies to the user_graded_cards line, not the raw card_type line (graded-cards Phase 4).';

-- ----- 4. Portfolio snapshots: graded split ------------------------------------

alter table public.portfolio_value_snapshots
  add column graded_value_cents bigint;

comment on column public.portfolio_value_snapshots.graded_value_cents is
  'Blended value of the user''s graded copies (graded-cards Phase 4). Null on pre-feature rows; total_value_cents includes it from the day the portfolio-snapshot function shipped it.';
