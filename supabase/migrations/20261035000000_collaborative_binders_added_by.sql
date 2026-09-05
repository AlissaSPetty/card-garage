-- ---------------------------------------------------------------------------
-- Collaborative Binders M2 — item attribution + collection-scoped lots.
-- ---------------------------------------------------------------------------
--
-- Two jobs, both prerequisites for M3's membership-based RLS:
--
--   1. user_collection_card_lots becomes collection-scoped. It is the only
--      one of the three item tables that never carried a collection_id (it
--      predates named collections and was keyed by user_id alone). Once a
--      user can hold more than one collection, "the user's lots" stops being
--      a well-defined set: a per-card lot list would blend a binder's rows
--      into the personal collection's totals. It gains the SAME composite FK
--      (collection_id, user_id) -> user_collections (id, user_id) that
--      user_collection_cards (20260611090000) and user_graded_cards
--      (20260726000000) already carry, so an item row's user_id can never
--      drift from its collection's owner.
--
--   2. All three item tables gain added_by_user_id — "which MEMBER put this
--      here". Deliberately distinct from user_id, which stays the collection
--      OWNER (see the M1 header): in a shared binder those differ, and the
--      owner pointer is load-bearing for the composite FK, so attribution
--      needs its own column.
--
-- Attribution is stamped by a BEFORE INSERT trigger rather than by each
-- inserting RPC — the same reason 20260923000000 put the market-value capture
-- in a trigger: per-writer hooks have already failed twice in this repo
-- (invariant #5), and M3 opens a direct PostgREST INSERT path to every member,
-- which is not an RPC at all. Assigning unconditionally (rather than
-- coalescing over a supplied value) also means a member cannot spoof
-- attribution by POSTing an added_by_user_id of their choosing.
--
-- NOT done here, deliberately (see the report/notes on this milestone):
--   * The trigger is INSERT-only. A member with M3's UPDATE policy can still
--     rewrite added_by_user_id on an existing row. That is a display-level
--     lie, not an escalation (nothing authorises on this column), and is left
--     for whichever milestone builds the collaborator UI to decide — pinning
--     it now would also block a legitimate service-role reassignment.
--   * collection_delete_lot() is untouched: it deletes by (id, user_id =
--     auth.uid()), so a collaborator cannot delete a binder lot (its user_id
--     is the owner's). Deleting another member's item is a policy question
--     for the collaborator milestone, not a mechanical collection_id change.
-- ---------------------------------------------------------------------------

begin;

-- ===========================================================================
-- 1. user_collection_card_lots.collection_id
-- ===========================================================================

alter table public.user_collection_card_lots
  add column collection_id uuid;

-- Backfill: every pre-existing lot belongs to its owner's personal collection,
-- because that is the only collection any write path could reach before this
-- feature. After 20261033000000's wipe this table is empty and the statement
-- is a no-op; it exists for databases where the wipe was skipped.
update public.user_collection_card_lots l
   set collection_id = (
     select uc.id
       from public.user_collections uc
      where uc.user_id = l.user_id
        and uc.is_default
   )
 where l.collection_id is null;

-- Fail loudly rather than through a bare NOT NULL violation: the only way to
-- get here is a lot whose owner has no personal collection, which means the
-- per-user seed (20261033000000) did not run for that user.
do $$
begin
  if exists (
    select 1 from public.user_collection_card_lots where collection_id is null
  ) then
    raise exception
      'user_collection_card_lots rows remain whose owner has no personal (is_default) collection — seed one per auth user (see 20261033000000) and re-apply';
  end if;
end $$;

alter table public.user_collection_card_lots
  alter column collection_id set not null;

-- Same owner-consistency FK the other two item tables carry. FK checks bypass
-- RLS, so without it a caller could point a lot at a collection they do not
-- own; with it, (collection_id, user_id) must name a real collection AND its
-- real owner.
alter table public.user_collection_card_lots
  add constraint user_collection_card_lots_collection_fk
    foreign key (collection_id, user_id)
    references public.user_collections (id, user_id) on delete cascade;

-- Also the index the M3 SELECT policy and every per-collection lot read want;
-- a composite FK's leading column is not independently indexed by the
-- constraint.
create index user_collection_card_lots_collection_idx
  on public.user_collection_card_lots (collection_id);

comment on column public.user_collection_card_lots.collection_id is
  'The collection this cost-basis lot belongs to. Added by 20261035000000; before that lots were keyed by user_id alone. Composite FK with user_id guarantees the lot''s user_id is the collection OWNER.';

-- ===========================================================================
-- 2. added_by_user_id on the three item tables
-- ===========================================================================
--
-- Nullable on purpose: rows written before this migration have no answer, and
-- an internal writer (service role, pg_cron, a migration backfill) has no
-- auth.uid() to record. ON DELETE SET NULL rather than CASCADE — a departing
-- member must not take the binder's cards with them.

alter table public.user_collection_cards
  add column added_by_user_id uuid references auth.users (id) on delete set null;

alter table public.user_graded_cards
  add column added_by_user_id uuid references auth.users (id) on delete set null;

alter table public.user_collection_card_lots
  add column added_by_user_id uuid references auth.users (id) on delete set null;

comment on column public.user_collection_cards.added_by_user_id is
  'Which member added this row (auth.uid() at insert time), stamped by stamp_added_by(). NULL for rows predating 20261035000000 and for internal/service-role writes. Distinct from user_id, which is always the collection OWNER.';
comment on column public.user_graded_cards.added_by_user_id is
  'Which member added this row (auth.uid() at insert time), stamped by stamp_added_by(). NULL for rows predating 20261035000000 and for internal/service-role writes. Distinct from user_id, which is always the collection OWNER.';
comment on column public.user_collection_card_lots.added_by_user_id is
  'Which member added this lot (auth.uid() at insert time), stamped by stamp_added_by(). NULL for rows predating 20261035000000 and for internal/service-role writes. Distinct from user_id, which is always the collection OWNER.';

-- ===========================================================================
-- 3. stamp_added_by()
-- ===========================================================================
--
-- One function, three triggers. SECURITY DEFINER for consistency with the M1
-- trigger family and so the stamp keeps working if a future writer runs under
-- a role without EXECUTE on it — note auth.uid() reads a GUC (the request's
-- JWT claims) and is unaffected by the security context either way, so DEFINER
-- is not what makes the read work.
--
-- The assignment is unconditional: any client-supplied added_by_user_id is
-- overwritten, so the column cannot be spoofed through the direct PostgREST
-- INSERT path M3 opens to members.
create or replace function public.stamp_added_by()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  new.added_by_user_id := (select auth.uid());
  return new;
end;
$$;

comment on function public.stamp_added_by() is
  'BEFORE INSERT on the collection item tables: records auth.uid() in added_by_user_id, overwriting anything the caller supplied. NULL for internal/service-role writers (no auth.uid()).';

-- Invariant #9: trigger function, never a PostgREST endpoint.
revoke execute on function public.stamp_added_by()
  from public, anon, authenticated;

drop trigger if exists trg_stamp_added_by_cards on public.user_collection_cards;
create trigger trg_stamp_added_by_cards
  before insert on public.user_collection_cards
  for each row execute function public.stamp_added_by();

drop trigger if exists trg_stamp_added_by_graded on public.user_graded_cards;
create trigger trg_stamp_added_by_graded
  before insert on public.user_graded_cards
  for each row execute function public.stamp_added_by();

drop trigger if exists trg_stamp_added_by_lots on public.user_collection_card_lots;
create trigger trg_stamp_added_by_lots
  before insert on public.user_collection_card_lots
  for each row execute function public.stamp_added_by();

-- ===========================================================================
-- 4. ensure_personal_collection()
-- ===========================================================================
--
-- The get-or-create block collection_adjust_quantity() (20260611090000) and
-- graded_collection_adjust_quantity() (20260726000000) each carry inline. The
-- two lot RPCs below now need the personal collection id BEFORE their insert
-- (collection_id is NOT NULL), so rather than paste that block into two more
-- places it lands here once. The two existing copies are deliberately left
-- alone — restating them is not this migration's job.
--
-- SECURITY INVOKER: the select and the insert both run under the caller's own
-- RLS, so it can only ever resolve/create the CALLER's personal collection.
create or replace function public.ensure_personal_collection()
returns uuid
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_uid uuid := (select auth.uid());
  v_collection uuid;
begin
  if v_uid is null then
    raise exception 'not authenticated';
  end if;

  select id into v_collection
    from public.user_collections
    where user_id = v_uid and is_default;

  -- Concurrent first writes race on the user_collections_one_default_per_user
  -- partial unique index; the loser falls through to the re-select.
  if v_collection is null then
    begin
      insert into public.user_collections (user_id)
        values (v_uid)
        returning id into v_collection;
    exception when unique_violation then
      select id into v_collection
        from public.user_collections
        where user_id = v_uid and is_default;
    end;
  end if;

  return v_collection;
end;
$$;

comment on function public.ensure_personal_collection() is
  'Returns the calling user''s personal (is_default) collection id, creating it if absent. SECURITY INVOKER — runs entirely under the caller''s RLS, so it can only reach their own collection.';

revoke execute on function public.ensure_personal_collection() from public, anon;
grant execute on function public.ensure_personal_collection() to authenticated;

-- ===========================================================================
-- 5. collection_add_lot() — accepts a target collection
-- ===========================================================================
--
-- Restate of the 20260923000000 version. The ONLY changes are:
--   * a new trailing p_collection_id parameter (default null = personal),
--   * collection_id in the INSERT column list,
--   * the guard below.
-- Validation order, error text, the null-price branch, the graded/raw
-- dispatch and the return value are byte-identical.
--
-- The old 7-argument signature is DROPPED first, not replaced: adding a
-- defaulted parameter creates an OVERLOAD, and a PostgREST call supplying the
-- original seven named arguments would then match both and fail with
-- "function is not unique". Existing callers (useCollectionLots.addCollectionLot,
-- the CSV importer, useQuickAddSearch) pass named arguments and are unaffected.
--
-- GUARD — the load-bearing limitation of this milestone: the owned-quantity
-- side of this RPC is public.collection_adjust_quantity(), which resolves the
-- caller's PERSONAL collection and takes no collection argument. Writing the
-- lot into a binder while the matching user_collection_cards quantity landed
-- in the personal collection is exactly the lot/quantity divergence
-- collection_backfill_unlotted_lots() (20260903000000) exists to repair, so a
-- non-personal target is REFUSED rather than silently split. Shared-binder
-- item writes need their own SECURITY DEFINER RPC (a collaborator's auth.uid()
-- is not the owner id the composite FK demands); when that lands, replace this
-- raise with a collection-scoped quantity upsert.
drop function if exists public.collection_add_lot(
  uuid, public.market_rss_card_type, integer, integer, date, text, text);

create or replace function public.collection_add_lot(
  p_card_id uuid,
  p_card_type public.market_rss_card_type,
  p_quantity integer,
  p_price_cents integer,
  p_acquired_at date,
  p_grading_company text default null,
  p_grade text default null,
  p_collection_id uuid default null
) returns uuid
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_lot_id uuid;
  v_personal uuid;
  v_collection uuid;
begin
  if p_quantity is null or p_quantity <= 0 then
    raise exception 'p_quantity must be a positive integer';
  end if;
  -- Null is legal and means "no purchase price logged" — the before-insert
  -- trigger stamps market_value_at_add_cents for those. Negative is still not.
  if p_price_cents is not null and p_price_cents < 0 then
    raise exception 'p_price_cents must be null or a non-negative integer';
  end if;
  if (p_grading_company is null) <> (p_grade is null) then
    raise exception 'p_grading_company and p_grade must both be set or both be null';
  end if;

  v_personal := public.ensure_personal_collection();
  v_collection := coalesce(p_collection_id, v_personal);

  if v_collection <> v_personal then
    raise exception
      'collection_add_lot() can only write to your personal collection; shared-binder adds need the binder write RPC'
      using errcode = 'ZB030';
  end if;

  insert into public.user_collection_card_lots
      (collection_id, user_id, pokemon_card_image_id, card_type, quantity, price_cents,
       acquired_at, grading_company, grade)
    values (v_collection, (select auth.uid()), p_card_id, p_card_type, p_quantity, p_price_cents,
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

comment on function public.collection_add_lot(
  uuid, public.market_rss_card_type, integer, integer, date, text, text, uuid) is
  'Atomic lot insert + owned-quantity bump. p_collection_id defaults to the caller''s personal collection and, as of 20261035000000, may not name anything else — the quantity leg (collection_adjust_quantity) is personal-scoped, so a binder target would split the lot from its quantity.';

-- DROP removed the old function's ACL, so the grant posture is re-stated in
-- full here (default privileges would otherwise leave EXECUTE with anon).
revoke execute on function
  public.collection_add_lot(uuid, public.market_rss_card_type, integer, integer, date, text, text, uuid)
  from public, anon;
grant execute on function
  public.collection_add_lot(uuid, public.market_rss_card_type, integer, integer, date, text, text, uuid)
  to authenticated;

-- ===========================================================================
-- 6. collection_quick_adjust_lot() — personal-collection scoped
-- ===========================================================================
--
-- Restate of the 20260829000000 version. The ONLY changes are:
--   * resolve the personal collection up front (the lot INSERT now needs a
--     non-null collection_id; previously the collection was created as a side
--     effect of the collection_adjust_quantity() call at the END of the
--     function, which is too late),
--   * scope the "today's unpriced lot" SELECT to that collection, and
--   * collection_id in the INSERT column list.
--
-- The scoping is not cosmetic: this RPC backs the plain +/- stepper, which is
-- a personal-collection operation, and the SELECT matched on user_id alone.
-- With binders in play a same-day unpriced lot in a BINDER would match and get
-- incremented/decremented by a personal-collection click.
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
  v_collection uuid;
begin
  if p_delta is null or p_delta = 0 then
    raise exception 'p_delta must be non-zero';
  end if;
  if (p_grading_company is null) <> (p_grade is null) then
    raise exception 'p_grading_company and p_grade must both be set or both be null';
  end if;

  v_collection := public.ensure_personal_collection();

  select id, quantity into v_lot_id, v_existing_qty
    from public.user_collection_card_lots
    where user_id = (select auth.uid())
      and collection_id = v_collection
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
          (collection_id, user_id, pokemon_card_image_id, card_type, quantity, price_cents,
           acquired_at, grading_company, grade)
        values (v_collection, (select auth.uid()), p_card_id, p_card_type, p_delta, null,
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

-- ===========================================================================
-- 7. collection_backfill_unlotted_lots() — per-collection shortfall
-- ===========================================================================
--
-- Restate of the 20260903000000 version. The ONLY changes are:
--   * each loop now selects the owned row's collection_id,
--   * the Σ(existing lots) subqueries are scoped to THAT collection, and
--   * collection_id is written on the inserted lot.
--
-- Both loops already filter on `user_id = v_uid`, i.e. rows whose collection
-- OWNER is the caller — so this reaches the caller's personal collection and
-- any binder they own, and can never touch a binder someone else owns. Scoping
-- the lot sums by collection is required, not optional: user-scoped sums would
-- net a binder's lots against a personal holding's owned quantity and silently
-- skip a real shortfall (or vice versa).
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
    select c.collection_id,
           c.card_type,
           c.quantity as owned_qty,
           coalesce((
             select sum(l.quantity)
               from public.user_collection_card_lots l
              where l.user_id = v_uid
                and l.collection_id = c.collection_id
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
          (collection_id, user_id, pokemon_card_image_id, card_type, quantity, price_cents,
           acquired_at, grading_company, grade)
        values (r.collection_id, v_uid, p_card_id, r.card_type, r.owned_qty - r.lot_qty, null,
           current_date, null, null);
    end if;
  end loop;

  -- Graded holdings: keyed by (company, grade); lots carry the 'Normal'
  -- card_type placeholder graded lots always use.
  for r in
    select g.collection_id,
           g.grading_company,
           g.grade,
           g.quantity as owned_qty,
           coalesce((
             select sum(l.quantity)
               from public.user_collection_card_lots l
              where l.user_id = v_uid
                and l.collection_id = g.collection_id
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
          (collection_id, user_id, pokemon_card_image_id, card_type, quantity, price_cents,
           acquired_at, grading_company, grade)
        values (r.collection_id, v_uid, p_card_id, 'Normal', r.owned_qty - r.lot_qty, null,
           current_date, r.grading_company, r.grade);
    end if;
  end loop;
end;
$$;

revoke execute on function public.collection_backfill_unlotted_lots(uuid)
  from public, anon;
grant execute on function public.collection_backfill_unlotted_lots(uuid)
  to authenticated;

commit;
