-- Card Detail "N collectors own this card" stat.
--
-- user_collection_cards / user_graded_cards are owner-only RLS (each user
-- reads only their own rows), so a plain client-side count would always
-- return 0/1 for anyone but the querying user. This SECURITY DEFINER
-- function returns a de-identified aggregate only (a count, never rows or
-- user_id values) — deliberate anon+authenticated client surface, not an
-- invariant-#9 regression. Default privileges (20260717000000) already grant
-- execute on new functions to anon/authenticated/service_role; the explicit
-- grant below just documents that this one is meant to stay that way.

create or replace function public.card_owner_count(p_card_id uuid)
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select count(distinct user_id)::integer
  from (
    select user_id
      from public.user_collection_cards
     where pokemon_card_image_id = p_card_id
    union
    select user_id
      from public.user_graded_cards
     where pokemon_card_image_id = p_card_id
  ) owners;
$$;

comment on function public.card_owner_count(uuid) is
  'Count of distinct users who own >=1 copy (raw or graded, any finish/grade) '
  'of a card. SECURITY DEFINER to read across user_collection_cards/'
  'user_graded_cards, which are owner-only RLS — returns an aggregate count '
  'only, never rows or user_id values, so no cross-user data is exposed. '
  'Card Detail page stat. See migration 20260901000000.';

grant execute on function public.card_owner_count(uuid) to anon, authenticated, service_role;
