-- ---------------------------------------------------------------------------
-- Collaborative Binders §8 — import / duplicate between collections.
-- ---------------------------------------------------------------------------
--
-- Two RPCs:
--   import_collection_contents(source, target)  — copy every card, graded copy
--                                                 and cost-basis lot from one
--                                                 collection into another.
--   duplicate_personal_to_binder(name, vis)     — create a binder and import
--                                                 the caller's personal
--                                                 collection into it.
--
-- WHY import_collection_contents() IS SECURITY DEFINER
-- ---------------------------------------------------
-- The same structural fact that forced binder_adjust_quantity() (M5): an item
-- row's user_id is the TARGET collection's OWNER, enforced by the composite FK
-- (collection_id, user_id) -> user_collections (id, user_id). A collaborator
-- importing into a binder therefore writes a user_id that is not their own
-- auth.uid(), which M3's WITH CHECK policies cannot express. So the function
-- runs DEFINER and re-states, in its own body, the checks the policies would
-- have applied — in M5's fixed order (authenticated -> source ownership ->
-- target membership -> target archived -> argument validation).
--
-- WHO MAY IMPORT WHAT
-- ------------------
--   * SOURCE: owner only. Reading a binder you merely collaborate on is one
--     thing; taking a permanent copy of its entire contents into a collection
--     of your own is another, and it is not reversible from the source owner's
--     side. Membership would have been the looser rule; ownership is the one
--     that cannot surprise anybody.
--   * TARGET: any member. That is exactly the collaborator write posture M3
--     already grants for a single card (binder_adjust_quantity), applied in
--     bulk. The binder's OWNER still ends up on every row's user_id, and
--     stamp_added_by() records which member actually performed the import.
--   * The target may be the caller's PERSONAL collection. Deliberate, and
--     unlike binder_adjust_quantity()'s ZB042 refusal: that RPC refuses
--     personal targets because it has no get-or-create path, whereas here the
--     target collection is looked up and must already exist. "Copy this binder
--     into my own collection" is a normal thing to want, and both legs (owned
--     quantity AND lots) move together, so it cannot produce the lot/quantity
--     divergence collection_backfill_unlotted_lots() exists to repair.
--
-- IMPORT IS ADDITIVE, NOT A SYNC — and it is not idempotent
-- --------------------------------------------------------
-- Quantities are SUMMED into any row the target already holds; lots are copied
-- as new independent rows (the lots table has no natural key — the same card
-- bought twice on the same day at the same price is legitimately two lots, so
-- there is nothing to conflict on). Running an import twice therefore doubles
-- the quantities and duplicates the lots. That is the honest behaviour of a
-- copy and the UI says so; de-duplicating would require inventing a lot
-- identity that does not exist, and "replace the target" would silently delete
-- a collaborator's work.
--
-- THE CAPTURE TRIGGER (20260923000000) — read before changing the lot copy
-- -----------------------------------------------------------------------
-- market_value_at_add_cents/_source/_captured_at are copied VERBATIM, which
-- also disarms trg_capture_lot_market_value_at_add on the copy: it returns
-- early when market_value_at_add_cents is already non-null. So an imported lot
-- keeps the basis it was originally captured at, which is the whole point of
-- the column ("what was this worth when it was added"), rather than being
-- re-stamped with today's price on a hold that started years ago.
--
-- For a source lot whose capture is NULL (and whose price_cents is NULL) the
-- trigger DOES fire and captures today's value. Two consequences worth
-- recording:
--   1. It is inert for anything but a same-day acquisition anyway.
--      acquisitionValueCents() (lotValueAtAdd.ts) drops any row where
--      _captured_at > acquired_at precisely so a late capture cannot claim ~0%
--      growth on an old hold.
--   2. KNOWN, ACCEPTED NARROWING: card_market_value_cents() is SECURITY
--      INVOKER on purpose (20260923000000's header) so a free-tier caller
--      cannot read graded_card_sold_summaries and falls through to
--      'raw_estimate'. Called from inside this DEFINER function it runs as the
--      definer, so a free-tier caller importing an unpriced, uncaptured GRADED
--      lot acquired TODAY could get a 'graded'-sourced basis. It is a single
--      blended cents figure on the importer's own lot, not access to the
--      graded tables, and closing it properly means splitting the lot copy out
--      of the DEFINER context — which the collaborator case (user_id != caller)
--      does not allow. Flagged rather than fixed; do not widen it further.
--
-- GRANT POSTURE (invariant #9)
-- ---------------------------
-- Both functions are deliberate CLIENT surfaces with an internal auth.uid()
-- check, the same family as create_binder() / binder_adjust_quantity(). So:
-- `revoke ... from public, anon` (this project's ALTER DEFAULT PRIVILEGES,
-- 20260717000000, hands EXECUTE to anon and authenticated on every new
-- function, so the revoke is what actually closes anon) then
-- `grant ... to authenticated, service_role`.
--
-- ERROR CODES (continuing the ZB0xx family; frontend copy lives in
-- BINDER_ERROR_CODES in listing-admin/src/useBinder.ts)
--   ZB021 not authenticated
--   ZB068 caller does not own the SOURCE collection
--   ZB069 caller is not a member of the TARGET collection
--   ZB070 the TARGET collection is archived
--   ZB071 source and target are the same collection
--
-- TWO DEVIATIONS FROM THE §8 BRIEF, both deliberate — see the inline notes:
--   * the ON CONFLICT targets are the real unique constraints, which do NOT
--     include user_id (section 1 below);
--   * duplicate_personal_to_binder() is SECURITY INVOKER, not DEFINER
--     (section 2 below).
-- ---------------------------------------------------------------------------

begin;

-- ===========================================================================
-- 1. import_collection_contents()
-- ===========================================================================
--
-- ON CONFLICT TARGETS — do not "correct" these to include user_id.
-- The brief specified (collection_id, user_id, pokemon_card_image_id,
-- card_type). The actual constraints are
--   user_collection_cards: unique (collection_id, pokemon_card_image_id,
--                                  card_type)              [20260611090000:39]
--   user_graded_cards:     unique (collection_id, pokemon_card_image_id,
--                                  grading_company, grade)  [20260726000000:37]
-- user_id is not part of either, and an ON CONFLICT clause that does not match
-- a real unique index raises "there is no unique or exclusion constraint
-- matching the ON CONFLICT specification" at RUNTIME, not at create time — so
-- the wrong target would have deployed cleanly and failed on first use. These
-- are the same targets binder_adjust_quantity() uses. Including user_id would
-- also have been redundant: the composite FK already pins it to the owner.
create or replace function public.import_collection_contents(
  p_source_collection_id uuid,
  p_target_collection_id uuid
) returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := (select auth.uid());
  v_target_owner uuid;
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = 'ZB021';
  end if;

  -- DEFINER bypasses M3's policies on all three item tables, so the ownership,
  -- membership and archive tests they encode are re-stated here. A null or
  -- unknown collection id fails these closed (the helpers are EXISTS queries).
  if not public.is_collection_owner(p_source_collection_id) then
    raise exception 'You must own the source collection to import from it'
      using errcode = 'ZB068';
  end if;
  if not public.is_collection_member(p_target_collection_id) then
    raise exception 'Not a member of the target binder' using errcode = 'ZB069';
  end if;
  if public.is_collection_archived(p_target_collection_id) then
    raise exception 'The target binder is archived and read-only'
      using errcode = 'ZB070';
  end if;
  -- Checked AFTER the access tests so it cannot be used to probe for the
  -- existence of a collection the caller has no relationship with.
  if p_source_collection_id = p_target_collection_id then
    raise exception 'Source and target must be different collections'
      using errcode = 'ZB071';
  end if;

  -- Every item row's user_id must be the TARGET collection's owner (composite
  -- FK). For a collaborator import that is NOT auth.uid(), which is the whole
  -- reason this function is DEFINER.
  select user_id into v_target_owner
    from public.user_collections
   where id = p_target_collection_id;

  -- ----- Owned quantities -------------------------------------------------
  -- `quantity > 0` is implied by the table's CHECK; stated anyway so the copy
  -- keeps its "the table holds only what is owned" contract if that ever
  -- loosens. updated_at is set explicitly — repo convention is no updated_at
  -- triggers on these tables.
  insert into public.user_collection_cards
      (collection_id, user_id, pokemon_card_image_id, card_type, quantity)
  select p_target_collection_id,
         v_target_owner,
         src.pokemon_card_image_id,
         src.card_type,
         src.quantity
    from public.user_collection_cards src
   where src.collection_id = p_source_collection_id
     and src.quantity > 0
  on conflict (collection_id, pokemon_card_image_id, card_type)
  do update set
    quantity = public.user_collection_cards.quantity + excluded.quantity,
    updated_at = now();

  -- ----- Graded copies ----------------------------------------------------
  insert into public.user_graded_cards
      (collection_id, user_id, pokemon_card_image_id, grading_company, grade, quantity)
  select p_target_collection_id,
         v_target_owner,
         src.pokemon_card_image_id,
         src.grading_company,
         src.grade,
         src.quantity
    from public.user_graded_cards src
   where src.collection_id = p_source_collection_id
     and src.quantity > 0
  on conflict (collection_id, pokemon_card_image_id, grading_company, grade)
  do update set
    quantity = public.user_graded_cards.quantity + excluded.quantity,
    updated_at = now();

  -- ----- Cost-basis lots --------------------------------------------------
  -- No upsert: lots have no natural key (see the header). added_by_user_id is
  -- left to stamp_added_by(), which records the importing MEMBER; the copy is
  -- otherwise verbatim, including the market-value capture columns, which also
  -- disarms trg_capture_lot_market_value_at_add on already-captured lots.
  insert into public.user_collection_card_lots
      (collection_id, user_id, pokemon_card_image_id, card_type, quantity, price_cents,
       acquired_at, grading_company, grade, market_value_at_add_cents,
       market_value_at_add_source, market_value_at_add_captured_at)
  select p_target_collection_id,
         v_target_owner,
         src.pokemon_card_image_id,
         src.card_type,
         src.quantity,
         src.price_cents,
         src.acquired_at,
         src.grading_company,
         src.grade,
         src.market_value_at_add_cents,
         src.market_value_at_add_source,
         src.market_value_at_add_captured_at
    from public.user_collection_card_lots src
   where src.collection_id = p_source_collection_id
     and src.quantity > 0;

  -- user_collections.last_activity_at is bumped by touch_collection_activity()
  -- (M1's AFTER trigger on the two item tables), not here.
end;
$$;

comment on function public.import_collection_contents(uuid, uuid) is
  'Copies every owned quantity, graded copy and cost-basis lot from one collection into another. Caller must OWN the source and be a MEMBER of the (non-archived) target. Additive and not idempotent: quantities are summed, lots are appended as new rows. SECURITY DEFINER because an item row''s user_id must be the target collection''s OWNER, which a collaborator''s auth.uid() is not. Errors: ZB021/ZB068/ZB069/ZB070/ZB071.';

revoke execute on function public.import_collection_contents(uuid, uuid)
  from public, anon;
grant execute on function public.import_collection_contents(uuid, uuid)
  to authenticated, service_role;

-- ===========================================================================
-- 2. duplicate_personal_to_binder()
-- ===========================================================================
--
-- SECURITY INVOKER — a deliberate deviation from the §8 brief, which asked for
-- DEFINER. Nothing here needs elevated rights: resolving the caller's own
-- personal collection is a read their own RLS already allows, and
-- import_collection_contents() above is DEFINER and does its own checks, so it
-- works perfectly well when called from an INVOKER context (auth.uid() reads
-- the request's JWT GUC and is unaffected by the security context).
--
-- What DEFINER would have cost: create_binder() (M4) is SECURITY INVOKER *on
-- purpose* — its header says a DEFINER version "would bypass the policy and
-- become a way to create a collection owned by anyone" — and an INVOKER
-- function called from inside a DEFINER function runs in the DEFINER's
-- context, silently bypassing user_collections_insert for this call path. It
-- would have been harmless in practice (create_binder hardcodes
-- user_id = auth.uid(), and the cap triggers fire either way, since triggers
-- do not care about the caller's security context), but it defeats a stated
-- design intent for no gain. INVOKER preserves it.
--
-- The brief also asked for a p_visibility::public.collection_visibility cast.
-- There is no such type: user_collections.visibility is `text` with a
-- `check (visibility in ('public','private'))` (20261034000000:43) and
-- create_binder's signature is (text, text). The cast would have failed at
-- create time with "type public.collection_visibility does not exist", so the
-- value is passed through as text and create_binder validates it (ZB022).
--
-- Not copied, deliberately: portfolio_value_snapshots. Since 20261040000000
-- those are keyed by collection_id, and a brand-new binder has no history — a
-- fresh copy should not inherit a value curve it did not live through.
create or replace function public.duplicate_personal_to_binder(
  p_name text,
  p_visibility text default 'private'
) returns uuid
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_uid uuid := (select auth.uid());
  v_personal_id uuid;
  v_new_id uuid;
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = 'ZB021';
  end if;

  select id into v_personal_id
    from public.user_collections
   where user_id = v_uid
     and is_default;

  -- Nothing to copy from. Rather than create an empty binder as a side effect
  -- of a failed lookup, refuse with the code the import itself would raise for
  -- an unreachable source. (A user reaches this state only by never having
  -- added a card AND predating the 20261033000000 seed.)
  if v_personal_id is null then
    raise exception 'You have no personal collection to duplicate'
      using errcode = 'ZB068';
  end if;

  -- Name/visibility validation, the binder cap and the private-binder sub-cap
  -- all live in create_binder() and its triggers; failures propagate unchanged
  -- (ZB020/ZB022/ZB023/ZB066) and nothing has been written yet when they fire.
  v_new_id := public.create_binder(p_name, p_visibility);

  perform public.import_collection_contents(v_personal_id, v_new_id);

  return v_new_id;
end;
$$;

comment on function public.duplicate_personal_to_binder(text, text) is
  'Creates a binder owned by the caller and copies their personal collection into it, returning the new binder id. SECURITY INVOKER so create_binder() keeps running under the caller''s own RLS and cap triggers; the copy itself goes through import_collection_contents(). Portfolio history is deliberately not copied (snapshots are collection-scoped since 20261040000000).';

revoke execute on function public.duplicate_personal_to_binder(text, text)
  from public, anon;
grant execute on function public.duplicate_personal_to_binder(text, text)
  to authenticated, service_role;

commit;
