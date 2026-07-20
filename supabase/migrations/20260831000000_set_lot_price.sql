-- "Click to edit" price for a logged collection lot (raw finish or graded
-- holding line item) — CardDetailPage's Owned section lets a user add a
-- price after the fact to an unpriced quick-add row, or correct an existing
-- priced row, without deleting and re-adding the line. A plain price update
-- on one lot row by id; no quantity/ownership-count side effects (unlike
-- collection_add_lot/collection_delete_lot/collection_reduce_lot_quantity),
-- since price_cents doesn't feed the raw/graded owned-quantity tables.

create or replace function public.collection_set_lot_price(
  p_lot_id uuid,
  p_price_cents integer
) returns void
language plpgsql
security invoker
set search_path = public
as $$
begin
  if p_price_cents is null or p_price_cents < 0 then
    raise exception 'p_price_cents must be a non-negative integer';
  end if;

  update public.user_collection_card_lots
    set price_cents = p_price_cents
    where id = p_lot_id
      and user_id = (select auth.uid());

  if not found then
    raise exception 'Lot not found or not owned by caller';
  end if;
end;
$$;

revoke execute on function public.collection_set_lot_price(uuid, integer) from public, anon;
grant execute on function public.collection_set_lot_price(uuid, integer) to authenticated;
