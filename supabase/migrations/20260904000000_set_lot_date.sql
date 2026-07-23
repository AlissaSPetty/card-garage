-- "Click to edit" acquired date for a logged collection lot (raw finish or
-- graded holding line item) — the companion to collection_set_lot_price().
-- Lets a user correct the date on any lot (e.g. a backfilled quantity-only
-- holding materialized with today's date by collection_backfill_unlotted_lots,
-- or a mistyped manual entry) without deleting and re-adding the line. A plain
-- date update on one lot row by id; no quantity/ownership-count side effects
-- (acquired_at doesn't feed the raw/graded owned-quantity tables).

create or replace function public.collection_set_lot_date(
  p_lot_id uuid,
  p_acquired_at date
) returns void
language plpgsql
security invoker
set search_path = public
as $$
begin
  if p_acquired_at is null then
    raise exception 'p_acquired_at must not be null';
  end if;
  if p_acquired_at > current_date then
    raise exception 'p_acquired_at cannot be in the future';
  end if;

  update public.user_collection_card_lots
    set acquired_at = p_acquired_at
    where id = p_lot_id
      and user_id = (select auth.uid());

  if not found then
    raise exception 'Lot not found or not owned by caller';
  end if;
end;
$$;

revoke execute on function public.collection_set_lot_date(uuid, date) from public, anon;
grant execute on function public.collection_set_lot_date(uuid, date) to authenticated;
