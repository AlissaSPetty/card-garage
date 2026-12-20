-- Graded cards in shared binders — PR 1 (docs/GRADED_BINDER_WRITES_PLAN.md).
--
-- binder_graded_adjust_quantity(): the binder-scoped sibling of
-- graded_collection_adjust_quantity() (20260726000000), exactly as
-- binder_adjust_quantity() (20261038000000 §2) is the binder-scoped sibling of
-- collection_adjust_quantity(). Before this, the only graded write RPC always
-- wrote to the CALLER's personal collection, so a binder member could hold
-- graded rows in a binder (via import_collection_contents /
-- duplicate_personal_to_binder) but never edit them, and every graded write
-- in binder mode was refused client-side (GRADED_BINDER_UNSUPPORTED).
--
-- The body mirrors binder_adjust_quantity() line for line with the key swapped
-- from card_type to (grading_company, grade) — keep the two in sync if either's
-- concurrency semantics change. Everything else the table needs is already in
-- place and deliberately NOT restated here:
--   * user_graded_cards.collection_id + its unique key
--     (collection_id, pokemon_card_image_id, grading_company, grade) — the ON
--     CONFLICT target;
--   * member-scoped RLS (20261036000000 §3) — bypassed by DEFINER, hence the
--     membership + archive checks restated in the body;
--   * trg_stamp_added_by_graded (20261035000000): stamps added_by_user_id from
--     auth.uid() — the acting COLLABORATOR, even under DEFINER — on INSERT
--     only, so the ON CONFLICT branch keeps the original adder's attribution;
--   * trg_touch_collection_activity_graded (20261034000000).
--
-- SECURITY DEFINER because the item row's user_id must be the binder OWNER
-- (composite FK (collection_id, user_id) → user_collections (id, user_id)),
-- which a collaborator's auth.uid() is not. Quantity-only: no lot is written
-- (binder cost-basis lots remain out of scope — ZB030 on the lot RPCs).
--
-- Returns the authoritative new quantity (0 when the row was deleted/absent),
-- matching graded_collection_adjust_quantity() so the frontend's
-- out-of-order-click reconciliation works identically on both paths.

create or replace function public.binder_graded_adjust_quantity(
  p_collection_id uuid,
  p_card_id uuid,
  p_company text,
  p_grade text,
  p_delta integer
) returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := (select auth.uid());
  v_owner uuid;
  v_is_default boolean;
  v_qty integer;
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = 'ZB021';
  end if;
  if p_delta is null or p_delta = 0 then
    raise exception 'p_delta must be a non-zero integer';
  end if;
  if p_company is null or trim(p_company) = '' or p_grade is null or trim(p_grade) = '' then
    raise exception 'p_company and p_grade are required';
  end if;

  -- DEFINER bypasses 20261036000000's user_graded_cards member policies, so
  -- the membership + archive tests they encode are re-stated here.
  if not public.is_collection_member(p_collection_id) then
    raise exception 'Not a member of this collection' using errcode = 'ZB040';
  end if;
  if public.is_collection_archived(p_collection_id) then
    raise exception 'This binder is archived and read-only' using errcode = 'ZB041';
  end if;

  -- One statement resolves both the personal-collection test and the owner id
  -- the composite FK demands on the item row.
  select user_id, is_default into v_owner, v_is_default
    from public.user_collections
   where id = p_collection_id;

  -- Personal collections stay on graded_collection_adjust_quantity(), which
  -- owns the get-or-create path this function deliberately does not have.
  if v_is_default then
    raise exception
      'Use graded_collection_adjust_quantity() for your personal collection'
      using errcode = 'ZB042';
  end if;

  if p_delta > 0 then
    insert into public.user_graded_cards
        (collection_id, user_id, pokemon_card_image_id, grading_company, grade, quantity)
      values (p_collection_id, v_owner, p_card_id, p_company, p_grade, p_delta)
      on conflict (collection_id, pokemon_card_image_id, grading_company, grade)
      do update set
        quantity = public.user_graded_cards.quantity + excluded.quantity,
        updated_at = now()
      returning quantity into v_qty;
  else
    -- Only update while the result stays positive — writing 0 first would trip
    -- the check constraint. Otherwise fall through to delete (a no-op when the
    -- row does not exist, i.e. a decrement on nothing owned).
    update public.user_graded_cards
       set quantity = quantity + p_delta,
           updated_at = now()
     where collection_id = p_collection_id
       and pokemon_card_image_id = p_card_id
       and grading_company = p_company
       and grade = p_grade
       and quantity + p_delta > 0
    returning quantity into v_qty;
    if not found then
      delete from public.user_graded_cards
       where collection_id = p_collection_id
         and pokemon_card_image_id = p_card_id
         and grading_company = p_company
         and grade = p_grade;
      return 0;
    end if;
  end if;

  return v_qty;
end;
$$;

comment on function public.binder_graded_adjust_quantity(
  uuid, uuid, text, text, integer) is
  'Binder-scoped atomic owned-quantity delta for GRADED copies, the collaborator write path (sibling of binder_adjust_quantity, keyed on (grading_company, grade)). SECURITY DEFINER because an item row''s user_id must be the collection OWNER (composite FK), which a collaborator''s auth.uid() is not; membership + archive checks are therefore done in the body. Quantity-only (no lot). Refuses personal collections (ZB042) — those keep using graded_collection_adjust_quantity(). Returns the authoritative new quantity.';

-- Invariant #9: a deliberate client surface with in-body auth checks.
revoke execute on function
  public.binder_graded_adjust_quantity(uuid, uuid, text, text, integer)
  from public, anon;
grant execute on function
  public.binder_graded_adjust_quantity(uuid, uuid, text, text, integer)
  to authenticated, service_role;
