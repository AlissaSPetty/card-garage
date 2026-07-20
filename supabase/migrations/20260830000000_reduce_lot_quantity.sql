-- Line-item removal for the "quick add" lot rows CardDetailPage's Quick Add
-- button writes (see `collection_quick_adjust_lot()`, migration
-- `20260829000000`). That RPC only ever touches TODAY's unpriced row for a
-- given finish/graded holding, so it can't be used to remove a specific
-- logged line by id (the line might be from an earlier day, or the caller
-- needs to reduce a >1-quantity line by a chosen amount rather than the
-- whole thing). This RPC operates on one lot row by id instead, mirroring
-- collection_delete_lot()'s ownership check but supporting a partial
-- decrement.

create or replace function public.collection_reduce_lot_quantity(
  p_lot_id uuid,
  p_amount integer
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
  if p_amount is null or p_amount <= 0 then
    raise exception 'p_amount must be a positive integer';
  end if;

  select pokemon_card_image_id, card_type, quantity, grading_company, grade
    into v_card_id, v_card_type, v_quantity, v_company, v_grade
    from public.user_collection_card_lots
    where id = p_lot_id
      and user_id = (select auth.uid())
    for update;

  if not found then
    raise exception 'Lot not found or not owned by caller';
  end if;
  if p_amount > v_quantity then
    raise exception 'Cannot remove more than the lot''s logged quantity';
  end if;

  if p_amount = v_quantity then
    delete from public.user_collection_card_lots where id = p_lot_id;
  else
    update public.user_collection_card_lots
      set quantity = quantity - p_amount
      where id = p_lot_id;
  end if;

  if v_company is not null then
    perform public.graded_collection_adjust_quantity(v_card_id, v_company, v_grade, -p_amount);
  else
    perform public.collection_adjust_quantity(v_card_id, v_card_type, -p_amount);
  end if;
end;
$$;

revoke execute on function public.collection_reduce_lot_quantity(uuid, integer) from public, anon;
grant execute on function public.collection_reduce_lot_quantity(uuid, integer) to authenticated;
