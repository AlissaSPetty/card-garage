-- Quick-add/remove reconciliation for the collection stepper's plain +/-
-- buttons (no price entered). Previously a plain +/- bumped the raw/graded
-- owned quantity via collection_adjust_quantity()/graded_collection_adjust_quantity()
-- with NO matching lot row (to avoid ever rendering a fake "$0.00" line) — so
-- the stepper count and the logged-lots list could diverge (e.g. quantity 6
-- but only 3 priced lots), which read as a bug to users comparing the two.
--
-- Fix: plain +/- now write/adjust a single "unpriced" lot per (card, finish
-- or graded holding) per calendar day — price_cents NULL, acquired_at =
-- today — instead of writing nothing. Repeated + clicks the same day
-- increment that one row rather than creating a new row each time; -
-- decrements it (deleting at 0). Removing a UNIT that already has a real
-- price stays exclusively the job of the "x" button next to that priced lot
-- row — this RPC only ever touches the day's unpriced row, and errors if
-- there isn't one, so the frontend disables "-" instead of silently
-- reaching into a priced lot.

alter table public.user_collection_card_lots alter column price_cents drop not null;

create or replace function public.collection_quick_adjust_lot(
  p_card_id uuid,
  p_card_type public.market_rss_card_type,
  p_delta integer,
  p_grading_company text default null,
  p_grade text default null
) returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_lot_id uuid;
  v_existing_qty integer;
begin
  if p_delta is null or p_delta = 0 then
    raise exception 'p_delta must be non-zero';
  end if;
  if (p_grading_company is null) <> (p_grade is null) then
    raise exception 'p_grading_company and p_grade must both be set or both be null';
  end if;

  select id, quantity into v_lot_id, v_existing_qty
    from public.user_collection_card_lots
    where user_id = (select auth.uid())
      and pokemon_card_image_id = p_card_id
      and price_cents is null
      and acquired_at = current_date
      and (
        (p_grading_company is null and grading_company is null and card_type = p_card_type)
        or (p_grading_company is not null and grading_company = p_grading_company and grade = p_grade)
      )
    for update;

  if p_delta > 0 then
    if v_lot_id is not null then
      update public.user_collection_card_lots
        set quantity = v_existing_qty + p_delta
        where id = v_lot_id;
    else
      insert into public.user_collection_card_lots
          (user_id, pokemon_card_image_id, card_type, quantity, price_cents,
           acquired_at, grading_company, grade)
        values ((select auth.uid()), p_card_id, p_card_type, p_delta, null,
           current_date, p_grading_company, p_grade);
    end if;
  else
    if v_lot_id is null then
      raise exception 'No unpriced entry logged today to remove — delete a priced lot instead';
    end if;
    if v_existing_qty + p_delta > 0 then
      update public.user_collection_card_lots
        set quantity = v_existing_qty + p_delta
        where id = v_lot_id;
    elsif v_existing_qty + p_delta = 0 then
      delete from public.user_collection_card_lots where id = v_lot_id;
    else
      raise exception 'Cannot remove more than the unpriced quantity logged today';
    end if;
  end if;

  if p_grading_company is not null then
    perform public.graded_collection_adjust_quantity(p_card_id, p_grading_company, p_grade, p_delta);
  else
    perform public.collection_adjust_quantity(p_card_id, p_card_type, p_delta);
  end if;
end;
$$;

revoke execute on function
  public.collection_quick_adjust_lot(uuid, public.market_rss_card_type, integer, text, text)
  from public, anon;
grant execute on function
  public.collection_quick_adjust_lot(uuid, public.market_rss_card_type, integer, text, text)
  to authenticated;
