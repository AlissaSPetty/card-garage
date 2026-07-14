-- Atomic lot writes (production-readiness remediation Phase 6).
--
-- Problem: useCollectionLots.ts's addCollectionLot()/useDeleteCollectionLot
-- wrote the user_collection_card_lots row, then fired the raw/graded
-- quantity-adjust RPC as a SEPARATE call without checking its result
-- (supabase-js returns { error }, it never throws) — a failed second call
-- left a lot with no matching owned quantity (or vice versa on delete), and
-- the caller reported success regardless. This path is load-bearing: CSV
-- import, the price-paid popover, SetCompletionPage, and CardDetailPage all
-- funnel through it.
--
-- Fix: two SECURITY INVOKER RPCs that do the lot write + quantity adjust in
-- ONE statement/transaction, modeled on collection_adjust_quantity()
-- (20260611090000) and graded_collection_adjust_quantity() (20260726000000).
-- A `perform`'d call into either existing adjust function that raises
-- propagates out of these new functions too, rolling back the lot insert/
-- delete in the same transaction — no explicit savepoint needed since a
-- single RPC call is already one top-level transaction.

create or replace function public.collection_add_lot(
  p_card_id uuid,
  p_card_type public.market_rss_card_type,
  p_quantity integer,
  p_price_cents integer,
  p_acquired_at date,
  p_grading_company text default null,
  p_grade text default null
) returns uuid
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_lot_id uuid;
begin
  if p_quantity is null or p_quantity <= 0 then
    raise exception 'p_quantity must be a positive integer';
  end if;
  if p_price_cents is null or p_price_cents < 0 then
    raise exception 'p_price_cents must be a non-negative integer';
  end if;
  if (p_grading_company is null) <> (p_grade is null) then
    raise exception 'p_grading_company and p_grade must both be set or both be null';
  end if;

  insert into public.user_collection_card_lots
      (user_id, pokemon_card_image_id, card_type, quantity, price_cents,
       acquired_at, grading_company, grade)
    values ((select auth.uid()), p_card_id, p_card_type, p_quantity, p_price_cents,
       coalesce(p_acquired_at, current_date), p_grading_company, p_grade)
    returning id into v_lot_id;

  if p_grading_company is not null then
    perform public.graded_collection_adjust_quantity(p_card_id, p_grading_company, p_grade, p_quantity);
  else
    perform public.collection_adjust_quantity(p_card_id, p_card_type, p_quantity);
  end if;

  return v_lot_id;
end;
$$;

revoke execute on function
  public.collection_add_lot(uuid, public.market_rss_card_type, integer, integer, date, text, text)
  from public, anon;
grant execute on function
  public.collection_add_lot(uuid, public.market_rss_card_type, integer, integer, date, text, text)
  to authenticated;

create or replace function public.collection_delete_lot(
  p_lot_id uuid
) returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_card_id uuid;
  v_card_type public.market_rss_card_type;
  v_quantity integer;
  v_company text;
  v_grade text;
begin
  delete from public.user_collection_card_lots
    where id = p_lot_id
      and user_id = (select auth.uid())
    returning pokemon_card_image_id, card_type, quantity, grading_company, grade
    into v_card_id, v_card_type, v_quantity, v_company, v_grade;

  if not found then
    raise exception 'Lot not found or not owned by caller';
  end if;

  if v_company is not null then
    perform public.graded_collection_adjust_quantity(v_card_id, v_company, v_grade, -v_quantity);
  else
    perform public.collection_adjust_quantity(v_card_id, v_card_type, -v_quantity);
  end if;
end;
$$;

revoke execute on function public.collection_delete_lot(uuid) from public, anon;
grant execute on function public.collection_delete_lot(uuid) to authenticated;
