-- Backfill "un-lotted" owned quantity into real unpriced lot rows.
--
-- Some add paths write only the raw/graded owned quantity (dashboard grid
-- stepper, the mobile "Save to collection" CTA, and any add predating
-- collection_quick_adjust_lot) via collection_adjust_quantity() /
-- graded_collection_adjust_quantity() WITHOUT creating a matching lot. On the
-- card-detail "My Collection" list — which itemizes owned copies from lot rows
-- — those holdings showed only a bare "N owned" header with no editable,
-- dated line beneath. Users expect every owned copy to appear as a real
-- "N× no price logged <date>" line (price editable after the fact), exactly
-- like a copy added on the detail page.
--
-- This RPC materializes, for one card, one unpriced lot (price_cents NULL,
-- acquired_at = today) covering the shortfall between each holding's owned
-- quantity and the sum of its existing lot quantities. It DOES NOT touch the
-- owned-quantity tables — the quantity already exists; only its lot
-- representation was missing. Idempotent: re-running once owned == Σ lots
-- inserts nothing. A per-(user, card) transaction-scoped advisory lock
-- serializes concurrent calls (two tabs viewing the same card) so the
-- shortfall can't be double-inserted.
--
-- SECURITY INVOKER: every read/insert runs under the caller's own RLS (the
-- "users manage own lots" FOR ALL policy + owner-scoped selects on
-- user_collection_cards / user_graded_cards), so no cross-user access is
-- possible and no invariant-#9 definer revoke is needed.

create or replace function public.collection_backfill_unlotted_lots(
  p_card_id uuid
) returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_uid uuid := (select auth.uid());
  r record;
begin
  if v_uid is null then
    raise exception 'not authenticated';
  end if;

  -- Serialize per (user, card) so concurrent viewers can't each insert the
  -- same shortfall. Transaction-scoped: released at function/statement end.
  perform pg_advisory_xact_lock(hashtext(v_uid::text || ':' || p_card_id::text));

  -- Raw finishes: one unpriced lot per finish for owned - Σ(non-graded lots).
  for r in
    select c.card_type,
           c.quantity as owned_qty,
           coalesce((
             select sum(l.quantity)
               from public.user_collection_card_lots l
              where l.user_id = v_uid
                and l.pokemon_card_image_id = p_card_id
                and l.grading_company is null
                and l.card_type = c.card_type
           ), 0) as lot_qty
      from public.user_collection_cards c
     where c.user_id = v_uid
       and c.pokemon_card_image_id = p_card_id
       and c.quantity > 0
  loop
    if r.owned_qty > r.lot_qty then
      insert into public.user_collection_card_lots
          (user_id, pokemon_card_image_id, card_type, quantity, price_cents,
           acquired_at, grading_company, grade)
        values (v_uid, p_card_id, r.card_type, r.owned_qty - r.lot_qty, null,
           current_date, null, null);
    end if;
  end loop;

  -- Graded holdings: keyed by (company, grade); lots carry the 'Normal'
  -- card_type placeholder graded lots always use.
  for r in
    select g.grading_company,
           g.grade,
           g.quantity as owned_qty,
           coalesce((
             select sum(l.quantity)
               from public.user_collection_card_lots l
              where l.user_id = v_uid
                and l.pokemon_card_image_id = p_card_id
                and l.grading_company = g.grading_company
                and l.grade = g.grade
           ), 0) as lot_qty
      from public.user_graded_cards g
     where g.user_id = v_uid
       and g.pokemon_card_image_id = p_card_id
       and g.quantity > 0
  loop
    if r.owned_qty > r.lot_qty then
      insert into public.user_collection_card_lots
          (user_id, pokemon_card_image_id, card_type, quantity, price_cents,
           acquired_at, grading_company, grade)
        values (v_uid, p_card_id, 'Normal', r.owned_qty - r.lot_qty, null,
           current_date, r.grading_company, r.grade);
    end if;
  end loop;
end;
$$;

revoke execute on function public.collection_backfill_unlotted_lots(uuid)
  from public, anon;
grant execute on function public.collection_backfill_unlotted_lots(uuid)
  to authenticated;
