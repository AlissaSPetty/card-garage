-- User collections: per-finish owned quantities.
--
-- Two tables: a `user_collections` header (one implicit default collection per
-- user for now) plus `user_collection_cards` items keyed by
-- (collection, card, finish). The header table exists so named collections can
-- be added later without a schema migration — just relax the UI.
--
-- Writes go through `collection_adjust_quantity()` (atomic delta upsert) so
-- rapid stepper clicks and concurrent tabs can never lose updates.

create table public.user_collections (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  name text not null default 'My Collection',
  is_default boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- Composite FK target so items can assert owner consistency (see below).
  unique (id, user_id)
);

-- Exactly one default collection per user.
create unique index user_collections_one_default_per_user
  on public.user_collections (user_id)
  where is_default;

create table public.user_collection_cards (
  id uuid primary key default gen_random_uuid(),
  collection_id uuid not null,
  user_id uuid not null references auth.users (id) on delete cascade,
  pokemon_card_image_id uuid not null
    references public.pokemon_card_images (id) on delete cascade,
  card_type public.market_rss_card_type not null,
  -- Delete-at-zero semantics: the table holds only what the user owns.
  quantity integer not null check (quantity > 0),
  created_at timestamptz not null default now(),
  -- Repo convention: no triggers; the write RPC sets updated_at explicitly.
  updated_at timestamptz not null default now(),
  unique (collection_id, pokemon_card_image_id, card_type),
  -- An item's user_id must match its collection's owner. FK checks bypass RLS,
  -- so without this a user could insert into someone else's collection id.
  foreign key (collection_id, user_id)
    references public.user_collections (id, user_id) on delete cascade
);

create index user_collection_cards_user_idx
  on public.user_collection_cards (user_id);
-- Supports FK cascades from pokemon_card_images and the future
-- "biggest movers in my collection" join.
create index user_collection_cards_card_idx
  on public.user_collection_cards (pokemon_card_image_id);

alter table public.user_collections enable row level security;
alter table public.user_collection_cards enable row level security;

create policy user_collections_own on public.user_collections
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy user_collection_cards_own on public.user_collection_cards
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

-- Atomic quantity adjustment. Deltas are commutative, so concurrent callers
-- (rapid clicks, multiple tabs) converge without read-modify-write races.
-- Returns the authoritative new quantity (0 when the row was deleted/absent).
create or replace function public.collection_adjust_quantity(
  p_card_id uuid,
  p_card_type public.market_rss_card_type,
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
    insert into public.user_collection_cards
        (collection_id, user_id, pokemon_card_image_id, card_type, quantity)
      values (v_collection, (select auth.uid()), p_card_id, p_card_type, p_delta)
      on conflict (collection_id, pokemon_card_image_id, card_type)
      do update set
        quantity = public.user_collection_cards.quantity + excluded.quantity,
        updated_at = now()
      returning quantity into v_qty;
  else
    -- Only update when the result stays positive — writing 0 first would trip
    -- the check constraint. Otherwise fall through to delete (no-op if the row
    -- doesn't exist, i.e. decrement on nothing owned).
    update public.user_collection_cards
      set quantity = quantity + p_delta,
          updated_at = now()
      where collection_id = v_collection
        and pokemon_card_image_id = p_card_id
        and card_type = p_card_type
        and quantity + p_delta > 0
      returning quantity into v_qty;
    if not found then
      delete from public.user_collection_cards
        where collection_id = v_collection
          and pokemon_card_image_id = p_card_id
          and card_type = p_card_type;
      return 0;
    end if;
  end if;

  return v_qty;
end;
$$;

revoke execute on function
  public.collection_adjust_quantity(uuid, public.market_rss_card_type, integer)
  from public, anon;
grant execute on function
  public.collection_adjust_quantity(uuid, public.market_rss_card_type, integer)
  to authenticated;
