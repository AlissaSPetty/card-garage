-- ---------------------------------------------------------------------------
-- Collaborative Binders M5 — the write RPCs.
-- ---------------------------------------------------------------------------
--
-- M1 built the schema, M2 the attribution/lot scoping, M3 the membership RLS,
-- M4 the cap + create_binder(). This migration is every remaining write path:
-- the collaborator item writer, binder management, membership, ownership
-- transfer, and the favourite toggle.
--
-- WHY MOST OF THESE ARE SECURITY DEFINER
-- --------------------------------------
-- Two structural facts force it, and both are load-bearing:
--
--   1. An item row's user_id is the collection OWNER (M1/M2 headers), enforced
--      by the composite FK (collection_id, user_id) -> user_collections
--      (id, user_id). A collaborator writing into a binder therefore writes a
--      user_id that is NOT their own auth.uid(). Nothing about that is
--      expressible as an INVOKER RPC that also resolves the owner safely, so
--      binder_adjust_quantity() runs DEFINER and does the membership check
--      itself.
--
--   2. M3's user_collections_update policy is
--      `USING (is_collection_owner(id) and not is_collection_archived(id))`.
--      USING is evaluated against the PRE-update row, so an archived binder
--      can never be un-archived through PostgREST — M3's header flags this and
--      says the restore must be a DEFINER RPC. unarchive_binder() is it.
--
-- Every DEFINER function below re-implements, in its own body, the checks the
-- policies would otherwise have applied. That duplication is the price of
-- bypassing RLS; the checks are written in the same order in every function
-- (authenticated -> membership/ownership -> personal-collection -> archived ->
-- argument validation) so a reader can diff them at a glance.
--
-- GRANT POSTURE (invariant #9)
-- ---------------------------
-- These are deliberate CLIENT surfaces with an internal auth.uid() check, the
-- same family as current_user_tier() / create_binder(). So they follow the
-- create_binder() pattern: `revoke ... from public, anon` (this project's
-- ALTER DEFAULT PRIVILEGES, 20260717000000, hands EXECUTE to anon and
-- authenticated on every new function, so the revoke is what actually closes
-- anon) then `grant ... to authenticated, service_role`. The two genuinely
-- internal helpers added here (tier_for_user, collaborator_cap_for_tier) get
-- the full `revoke ... from public, anon, authenticated` treatment instead.
--
-- ERROR CODES
-- -----------
-- The ZB0xx family M1/M4 started. PostgREST surfaces SQLSTATE as `code` on the
-- error object, so the frontend maps these to copy rather than string-matching
-- messages:
--   ZB021 not authenticated                ZB052 already a member
--   ZB040 not a member                     ZB053 collaborator cap reached
--   ZB041 collection is archived           ZB054 invite not found
--   ZB042 personal collection              ZB055 target is not a member
--   ZB043 not the owner                    ZB056 cannot revoke the owner
--   ZB044 blank name                       ZB057 owner cannot leave
--   ZB045 bad visibility                   ZB060 transfer target not a member
--   ZB046 wrong archive state              ZB061 a transfer is already pending
--   ZB047 binder cap reached (unarchive)   ZB062 transfer not found/settled
--   ZB050 invite not found or expired      ZB063 not the transfer recipient
--   ZB051 invite email mismatch            ZB064 binder cap reached (transfer)
--                                          ZB065 cannot transfer to yourself
-- ---------------------------------------------------------------------------

begin;

-- ===========================================================================
-- 0. Prerequisite: the composite owner FKs must cascade on UPDATE
-- ===========================================================================
--
-- NOT cosmetic, and not optional — accept_ownership_transfer() below is
-- impossible without it.
--
-- All three item tables reference user_collections (id, user_id) with
-- ON DELETE CASCADE and, until now, the DEFAULT update action (NO ACTION).
-- Ownership transfer changes user_collections.user_id, i.e. it changes the
-- referenced key. With NO ACTION, Postgres refuses that UPDATE outright the
-- moment ANY item row references the old key ("update or delete on table
-- user_collections violates foreign key constraint ..."), and no ordering of
-- statements helps: updating the children first is equally refused, because
-- the (id, new_user_id) pair does not exist yet. So transferring a binder that
-- contains even one card would have failed with an opaque FK error.
--
-- ON UPDATE CASCADE is also the honest declarative statement of the rule those
-- FKs already encode ("an item's user_id is its collection's owner"): if the
-- owner changes, the item rows follow, in the same statement, by definition
-- rather than by an RPC remembering to do it. The alternative considered and
-- rejected was making the constraints DEFERRABLE and issuing SET CONSTRAINTS
-- inside the transfer RPC — that leaves the invariant temporarily violated and
-- depends on every future writer knowing to defer.
--
-- Constraint names are looked up rather than assumed: two of the three were
-- created inline and carry auto-generated names
-- (<table>_collection_id_user_id_fkey), while the lots one was named
-- explicitly in M2 (user_collection_card_lots_collection_fk). The original
-- name is preserved on re-add, and the confupdtype guard makes a re-run a
-- no-op. Cascade actions run as the table owner and bypass RLS, so this does
-- not widen what any client can do.
do $$
declare
  r record;
begin
  for r in
    select c.conname, c.conrelid::regclass as tbl
      from pg_constraint c
     where c.contype = 'f'
       and c.confrelid = 'public.user_collections'::regclass
       and c.conrelid in (
             'public.user_collection_cards'::regclass,
             'public.user_graded_cards'::regclass,
             'public.user_collection_card_lots'::regclass)
       and c.confupdtype <> 'c'   -- 'c' = already ON UPDATE CASCADE
  loop
    execute format('alter table %s drop constraint %I', r.tbl, r.conname);
    execute format(
      'alter table %s add constraint %I '
      'foreign key (collection_id, user_id) '
      'references public.user_collections (id, user_id) '
      'on update cascade on delete cascade',
      r.tbl, r.conname);
  end loop;
end $$;

-- ===========================================================================
-- 1. Internal helpers
-- ===========================================================================

-- tier_for_user(): current_user_tier() for somebody who is NOT the caller.
--
-- accept_invite() has to measure a binder against its OWNER's tier, and the
-- owner has no session in that request. current_user_tier() is hard-wired to
-- auth.uid(), so this is the same fail-closed lookup parameterised by user id.
-- Internal only (invariant #9): it answers a billing question about another
-- user, which no client may ask directly.
create or replace function public.tier_for_user(p_user_id uuid)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (select bs.tier::text
       from public.billing_subscriptions bs
      where bs.user_id = p_user_id),
    'free'
  );
$$;

comment on function public.tier_for_user(uuid) is
  'Billing tier of an arbitrary user, ''free'' when there is no row (fail-closed, MVP-03 business rule 3). The un-parameterised sibling of current_user_tier(), needed where the tier being measured is not the caller''s (accept_invite measures the binder OWNER''s tier). Internal — invariant #9.';

revoke execute on function public.tier_for_user(uuid)
  from public, anon, authenticated;
grant execute on function public.tier_for_user(uuid) to service_role;

-- collaborator_cap_for_tier(): additional collaborators BEYOND the owner.
--
-- MUST stay in sync with COLLABORATOR_CAP_BY_TIER in
-- listing-admin/src/tierConfig.ts (free 1 / paid unlimited). -1 means
-- unlimited, matching that mirror's convention; unknown tier falls to the free
-- cap (fail-closed, same convention as collection_cap_for_tier()).
--
-- NOTE this is a DIFFERENT cap from collection_cap_for_tier(): that one bounds
-- how many binders a user OWNS, this one bounds how many collaborators ONE
-- binder may carry. M4's header flagged that this cap "belongs with the
-- invite/accept RPCs"; accept_invite() below is where it lands.
--
-- SIMPLIFICATION, deliberate and flagged: tierConfig.ts describes a
-- "max-member-tier" rule (the binder gets the most generous cap among its
-- members' tiers, so one paid member lifts the limit for the group). This
-- milestone measures the OWNER's tier only. That is the strictest reading, so
-- it can only ever refuse a join the full rule would have allowed — never the
-- reverse — which is the safe direction to be wrong in while the rule is
-- unbuilt.
create or replace function public.collaborator_cap_for_tier(p_tier text)
returns int
language sql
immutable
set search_path = public
as $$
  select case p_tier
    when 'free'             then 1
    when 'collector_pro'    then -1
    when 'seller_pro'       then -1
    when 'collector_seller' then -1
    when 'shop'             then -1
    else 1  -- fail-closed: unknown tier = free cap
  end;
$$;

comment on function public.collaborator_cap_for_tier(text) is
  'Maximum collaborators (members excluding the owner) one binder may carry, by the OWNER''s tier. -1 = unlimited. Mirrors COLLABORATOR_CAP_BY_TIER in listing-admin/src/tierConfig.ts — keep the numbers in sync. Distinct from collection_cap_for_tier(), which bounds how many binders a user owns.';

revoke execute on function public.collaborator_cap_for_tier(text)
  from public, anon, authenticated;
grant execute on function public.collaborator_cap_for_tier(text) to service_role;

-- ===========================================================================
-- 2. binder_adjust_quantity() — the collaborator item write path
-- ===========================================================================
--
-- The binder-scoped sibling of collection_adjust_quantity() (20260611090000).
-- Its body mirrors that function's concurrency semantics VERBATIM apart from
-- the collection resolution — keep the two in sync if either changes.
--
-- Three properties of user_collection_cards the body is shaped by, each of
-- which a naive upsert gets wrong:
--
--   * the unique key is (collection_id, pokemon_card_image_id, card_type).
--     user_id is NOT part of it (20260611090000), so that is the ON CONFLICT
--     target;
--   * quantity carries `check (quantity > 0)` and the table has delete-at-zero
--     semantics, so a "clamp to zero" upsert (`greatest(0, quantity + delta)`)
--     would raise a check violation rather than removing the row. Hence the
--     positive/negative branch split, lifted from collection_adjust_quantity();
--   * updated_at exists and has no trigger (repo convention: the write RPC
--     sets it explicitly).
--
-- added_by_user_id is NOT written here: M2's stamp_added_by() BEFORE INSERT
-- trigger assigns it from auth.uid(), which reads the request's JWT GUC and is
-- therefore the acting COLLABORATOR even under this function's DEFINER
-- context. It is stamped on INSERT only, so the ON CONFLICT branch leaves the
-- original adder's attribution intact — which is the intended reading of
-- "who added this row".
--
-- Returns the authoritative new quantity (0 when the row was deleted/absent),
-- matching collection_adjust_quantity() so the frontend's out-of-order-click
-- reconciliation works identically on both paths.
create or replace function public.binder_adjust_quantity(
  p_collection_id uuid,
  p_card_id uuid,
  p_card_type public.market_rss_card_type,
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

  -- DEFINER bypasses M3's user_collection_cards_insert/update/delete policies,
  -- so the membership + archive tests they encode are re-stated here.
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

  -- Personal collections stay on collection_adjust_quantity(), which owns the
  -- get-or-create path this function deliberately does not have.
  if v_is_default then
    raise exception
      'Use collection_adjust_quantity() for your personal collection'
      using errcode = 'ZB042';
  end if;

  if p_delta > 0 then
    insert into public.user_collection_cards
        (collection_id, user_id, pokemon_card_image_id, card_type, quantity)
      values (p_collection_id, v_owner, p_card_id, p_card_type, p_delta)
      on conflict (collection_id, pokemon_card_image_id, card_type)
      do update set
        quantity = public.user_collection_cards.quantity + excluded.quantity,
        updated_at = now()
      returning quantity into v_qty;
  else
    -- Only update while the result stays positive — writing 0 first would trip
    -- the check constraint. Otherwise fall through to delete (a no-op when the
    -- row does not exist, i.e. a decrement on nothing owned).
    update public.user_collection_cards
       set quantity = quantity + p_delta,
           updated_at = now()
     where collection_id = p_collection_id
       and pokemon_card_image_id = p_card_id
       and card_type = p_card_type
       and quantity + p_delta > 0
    returning quantity into v_qty;
    if not found then
      delete from public.user_collection_cards
       where collection_id = p_collection_id
         and pokemon_card_image_id = p_card_id
         and card_type = p_card_type;
      return 0;
    end if;
  end if;

  return v_qty;
end;
$$;

comment on function public.binder_adjust_quantity(
  uuid, uuid, public.market_rss_card_type, integer) is
  'Binder-scoped atomic owned-quantity delta, the collaborator write path. SECURITY DEFINER because an item row''s user_id must be the collection OWNER (composite FK), which a collaborator''s auth.uid() is not; membership + archive checks are therefore done in the body. Refuses personal collections — those keep using collection_adjust_quantity(). Returns the authoritative new quantity.';

revoke execute on function
  public.binder_adjust_quantity(uuid, uuid, public.market_rss_card_type, integer)
  from public, anon;
grant execute on function
  public.binder_adjust_quantity(uuid, uuid, public.market_rss_card_type, integer)
  to authenticated, service_role;

-- ===========================================================================
-- 3. Binder management (owner only)
-- ===========================================================================
--
-- rename / visibility / archive are all expressible through M3's
-- user_collections_update policy, so these four could in principle be direct
-- PostgREST updates. They are RPCs anyway for three reasons: the error a cap
-- or a state check produces is actionable (a policy just returns zero rows),
-- the personal-collection refusal is stated once rather than in every caller,
-- and unarchive_binder() genuinely CANNOT be a PostgREST update (see below),
-- so keeping its siblings symmetrical avoids a confusing split.

create or replace function public.rename_binder(
  p_collection_id uuid,
  p_name text
) returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Not authenticated' using errcode = 'ZB021';
  end if;
  if not public.is_collection_owner(p_collection_id) then
    raise exception 'Only the binder owner can rename it' using errcode = 'ZB043';
  end if;
  if exists (select 1 from public.user_collections
              where id = p_collection_id and is_default) then
    raise exception 'Your personal collection cannot be renamed here'
      using errcode = 'ZB042';
  end if;
  if public.is_collection_archived(p_collection_id) then
    raise exception 'This binder is archived and read-only' using errcode = 'ZB041';
  end if;
  if p_name is null or btrim(p_name) = '' then
    raise exception 'Binder name cannot be blank' using errcode = 'ZB044';
  end if;

  update public.user_collections
     set name = btrim(p_name),
         updated_at = now()
   where id = p_collection_id;
end;
$$;

comment on function public.rename_binder(uuid, text) is
  'Renames a binder. Owner only, refuses personal collections and archived binders. Name is btrim''d, matching create_binder().';

revoke execute on function public.rename_binder(uuid, text) from public, anon;
grant execute on function public.rename_binder(uuid, text)
  to authenticated, service_role;

create or replace function public.set_binder_visibility(
  p_collection_id uuid,
  p_visibility text
) returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Not authenticated' using errcode = 'ZB021';
  end if;
  if not public.is_collection_owner(p_collection_id) then
    raise exception 'Only the binder owner can change its visibility'
      using errcode = 'ZB043';
  end if;
  if exists (select 1 from public.user_collections
              where id = p_collection_id and is_default) then
    -- user_collections_personal_invariants would refuse this anyway; raising
    -- here turns a check-constraint violation into an explainable error.
    raise exception 'Your personal collection is always private'
      using errcode = 'ZB042';
  end if;
  if public.is_collection_archived(p_collection_id) then
    raise exception 'This binder is archived and read-only' using errcode = 'ZB041';
  end if;
  if p_visibility is null or p_visibility not in ('public', 'private') then
    raise exception 'visibility must be public or private' using errcode = 'ZB045';
  end if;

  update public.user_collections
     set visibility = p_visibility,
         updated_at = now()
   where id = p_collection_id;
end;
$$;

comment on function public.set_binder_visibility(uuid, text) is
  'Sets a binder public or private. Owner only, refuses personal collections (always private) and archived binders. The share_token is untouched — rotating it is a separate operation.';

revoke execute on function public.set_binder_visibility(uuid, text) from public, anon;
grant execute on function public.set_binder_visibility(uuid, text)
  to authenticated, service_role;

create or replace function public.archive_binder(p_collection_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Not authenticated' using errcode = 'ZB021';
  end if;
  if not public.is_collection_owner(p_collection_id) then
    raise exception 'Only the binder owner can archive it' using errcode = 'ZB043';
  end if;
  if exists (select 1 from public.user_collections
              where id = p_collection_id and is_default) then
    raise exception 'Your personal collection cannot be archived'
      using errcode = 'ZB042';
  end if;
  if public.is_collection_archived(p_collection_id) then
    raise exception 'This binder is already archived' using errcode = 'ZB046';
  end if;

  update public.user_collections
     set archived_at = now(),
         updated_at = now()
   where id = p_collection_id;
end;
$$;

comment on function public.archive_binder(uuid) is
  'Archives a binder: members keep reading it, every write policy and write RPC refuses. Owner only; personal collections are never archivable (user_collections_personal_invariants).';

revoke execute on function public.archive_binder(uuid) from public, anon;
grant execute on function public.archive_binder(uuid)
  to authenticated, service_role;

-- unarchive_binder(): the reason this whole file has a DEFINER bias.
--
-- M3's user_collections_update policy is
--   USING (is_collection_owner(id) and not is_collection_archived(id))
-- and USING is evaluated against the PRE-update row. An archived binder
-- therefore matches no row for UPDATE through PostgREST, so restoring it is
-- physically impossible from the client. M3's header calls this out and says
-- the fix is a DEFINER RPC — do NOT "fix" it by dropping the archived test
-- from USING, which would make every archived binder writable again.
--
-- The cap is re-checked here because enforce_collection_cap() (M4) is a BEFORE
-- INSERT trigger and un-archiving is an UPDATE. Without this, archive-then-
-- create-then-unarchive would walk a free user past their cap one binder at a
-- time. The count matches M4's contract exactly: ACTIVE, non-default binders
-- owned by this user.
create or replace function public.unarchive_binder(p_collection_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_owner uuid;
  v_tier text;
  v_cap int;
  v_count int;
begin
  if (select auth.uid()) is null then
    raise exception 'Not authenticated' using errcode = 'ZB021';
  end if;
  if not public.is_collection_owner(p_collection_id) then
    raise exception 'Only the binder owner can restore it' using errcode = 'ZB043';
  end if;
  if exists (select 1 from public.user_collections
              where id = p_collection_id and is_default) then
    raise exception 'Your personal collection is never archived'
      using errcode = 'ZB042';
  end if;
  if not public.is_collection_archived(p_collection_id) then
    raise exception 'This binder is not archived' using errcode = 'ZB046';
  end if;

  select user_id into v_owner
    from public.user_collections where id = p_collection_id;

  -- Caller == owner (is_collection_owner passed), so the caller's own tier is
  -- the right one to measure.
  v_tier := (select public.current_user_tier());
  v_cap  := public.collection_cap_for_tier(v_tier);

  select count(*) into v_count
    from public.user_collections
   where user_id = v_owner
     and is_default = false
     and archived_at is null;

  if v_count >= v_cap then
    raise exception
      'Collection cap reached for tier % (cap = %) — archive another binder first',
      v_tier, v_cap
      using errcode = 'ZB047';
  end if;

  update public.user_collections
     set archived_at = null,
         updated_at = now()
   where id = p_collection_id;
end;
$$;

comment on function public.unarchive_binder(uuid) is
  'Restores an archived binder to read-write. SECURITY DEFINER is load-bearing: M3''s user_collections_update policy evaluates USING against the pre-update (archived) row, so un-archiving through PostgREST is impossible by construction. Re-checks collection_cap_for_tier() because M4''s cap trigger is BEFORE INSERT only and this is an UPDATE.';

revoke execute on function public.unarchive_binder(uuid) from public, anon;
grant execute on function public.unarchive_binder(uuid)
  to authenticated, service_role;

-- delete_binder(): deliberately available on an ARCHIVED binder too (M3's
-- user_collections_delete policy makes the same choice) — archival is how a
-- downgrade parks data, and the owner must still be able to clear it out.
-- Everything else goes with it via ON DELETE CASCADE: members, invites,
-- transfers, and all three item tables.
create or replace function public.delete_binder(p_collection_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Not authenticated' using errcode = 'ZB021';
  end if;
  if not public.is_collection_owner(p_collection_id) then
    raise exception 'Only the binder owner can delete it' using errcode = 'ZB043';
  end if;
  if exists (select 1 from public.user_collections
              where id = p_collection_id and is_default) then
    raise exception 'Your personal collection cannot be deleted'
      using errcode = 'ZB042';
  end if;

  delete from public.user_collections where id = p_collection_id;
end;
$$;

comment on function public.delete_binder(uuid) is
  'Permanently deletes a binder and, by ON DELETE CASCADE, its members, invites, transfers and every item row. Owner only; personal collections are refused. Allowed on an archived binder by design.';

revoke execute on function public.delete_binder(uuid) from public, anon;
grant execute on function public.delete_binder(uuid)
  to authenticated, service_role;

-- ===========================================================================
-- 4. Membership
-- ===========================================================================

-- accept_invite(): the one path that creates a collaborator row.
--
-- collection_members has no authenticated INSERT policy (M1) precisely so that
-- joining always runs the checks below rather than being a bare POST.
--
-- The email match reads auth.users under the DEFINER's context. auth.email()
-- is not used: it does not appear anywhere in this repo's migrations, so its
-- availability on this Postgres/GoTrue combination is unverified, whereas the
-- join is unconditional. collection_invites.email is already lowercased by a
-- CHECK (M1), so only the auth side needs lower().
create or replace function public.accept_invite(p_token text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := (select auth.uid());
  v_email text;
  v_invite record;
  v_owner uuid;
  v_cap int;
  v_collaborators int;
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = 'ZB021';
  end if;

  select i.* into v_invite
    from public.collection_invites i
   where i.token = p_token
     and i.status = 'pending'
     and i.expires_at > now();

  if not found then
    raise exception 'This invitation is not valid or has expired'
      using errcode = 'ZB050';
  end if;

  select lower(u.email) into v_email from auth.users u where u.id = v_uid;
  if v_email is null or v_email <> v_invite.email then
    raise exception 'This invitation was sent to a different email address'
      using errcode = 'ZB051';
  end if;

  if public.is_collection_archived(v_invite.collection_id) then
    raise exception 'This binder is archived and read-only' using errcode = 'ZB041';
  end if;

  if exists (
    select 1 from public.collection_members
     where collection_id = v_invite.collection_id and user_id = v_uid
  ) then
    raise exception 'You are already a member of this binder' using errcode = 'ZB052';
  end if;

  -- Collaborator cap, measured against the OWNER's tier (see
  -- collaborator_cap_for_tier()'s header for the max-member-tier
  -- simplification this takes).
  select user_id into v_owner
    from public.user_collections where id = v_invite.collection_id;

  v_cap := public.collaborator_cap_for_tier(public.tier_for_user(v_owner));

  if v_cap >= 0 then
    select count(*) into v_collaborators
      from public.collection_members
     where collection_id = v_invite.collection_id
       and role = 'collaborator';
    if v_collaborators >= v_cap then
      raise exception
        'This binder already has the maximum number of collaborators (%) for its owner''s plan',
        v_cap
        using errcode = 'ZB053';
    end if;
  end if;

  insert into public.collection_members (collection_id, user_id, role)
    values (v_invite.collection_id, v_uid, 'collaborator');

  update public.collection_invites
     set status = 'accepted',
         accepted_at = now(),
         accepted_by = v_uid
   where id = v_invite.id;

  return v_invite.collection_id;
end;
$$;

comment on function public.accept_invite(text) is
  'Redeems an invite token: verifies the token is pending and unexpired, that the caller''s auth.users email matches the invited address, that the binder is not archived, that they are not already a member, and that the OWNER''s tier still has collaborator headroom — then inserts the collaborator row and settles the invite. Returns the collection id so the client can navigate there.';

revoke execute on function public.accept_invite(text) from public, anon;
grant execute on function public.accept_invite(text)
  to authenticated, service_role;

create or replace function public.revoke_collaborator(
  p_collection_id uuid,
  p_user_id uuid
) returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role text;
begin
  if (select auth.uid()) is null then
    raise exception 'Not authenticated' using errcode = 'ZB021';
  end if;
  if not public.is_collection_owner(p_collection_id) then
    raise exception 'Only the binder owner can remove collaborators'
      using errcode = 'ZB043';
  end if;

  select role into v_role
    from public.collection_members
   where collection_id = p_collection_id and user_id = p_user_id;

  if v_role is null then
    raise exception 'That user is not a member of this binder' using errcode = 'ZB055';
  end if;
  -- Belt-and-braces: the owner's own membership row is kept in lockstep with
  -- user_collections.user_id by seed_collection_owner_member(), so deleting it
  -- would leave the binder without the row every membership read depends on.
  if v_role = 'owner' then
    raise exception 'The binder owner cannot be removed — transfer or delete the binder instead'
      using errcode = 'ZB056';
  end if;

  delete from public.collection_members
   where collection_id = p_collection_id and user_id = p_user_id;
end;
$$;

comment on function public.revoke_collaborator(uuid, uuid) is
  'Owner removes a collaborator from a binder. Refuses to remove the owner''s own row (that would orphan the membership seed). A revoked member who had favourited this binder is left with no favourite row; useFavoriteCollection() falls back to their personal collection.';

revoke execute on function public.revoke_collaborator(uuid, uuid) from public, anon;
grant execute on function public.revoke_collaborator(uuid, uuid)
  to authenticated, service_role;

-- leave_binder(): the collaborator's own exit.
--
-- The owner may NOT leave: user_collections.user_id would still point at them
-- and seed_collection_owner_member() would re-create the row on the next
-- touch. Owners transfer or delete.
create or replace function public.leave_binder(p_collection_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := (select auth.uid());
  v_role text;
  v_was_favorite boolean;
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = 'ZB021';
  end if;

  select role, is_favorite into v_role, v_was_favorite
    from public.collection_members
   where collection_id = p_collection_id and user_id = v_uid;

  if v_role is null then
    raise exception 'You are not a member of this binder' using errcode = 'ZB040';
  end if;
  if v_role = 'owner' then
    raise exception 'The owner cannot leave a binder — transfer or delete it instead'
      using errcode = 'ZB057';
  end if;

  delete from public.collection_members
   where collection_id = p_collection_id and user_id = v_uid;

  -- Re-point the favourite at the personal collection. The delete happens
  -- first, so collection_members_one_favorite_per_user cannot be tripped.
  -- A user with no personal collection row yet (they have never added a card)
  -- simply ends up with no favourite; useFavoriteCollection() already falls
  -- back to is_default.
  if v_was_favorite then
    update public.collection_members m
       set is_favorite = true
      from public.user_collections uc
     where uc.id = m.collection_id
       and uc.user_id = v_uid
       and uc.is_default
       and m.user_id = v_uid;
  end if;
end;
$$;

comment on function public.leave_binder(uuid) is
  'A collaborator removes themselves from a binder. Owners are refused (user_collections.user_id would still name them and the membership row would be re-seeded) — they transfer or delete. If the departing member had favourited this binder, the favourite moves to their personal collection.';

revoke execute on function public.leave_binder(uuid) from public, anon;
grant execute on function public.leave_binder(uuid)
  to authenticated, service_role;

create or replace function public.revoke_invite(p_invite_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_collection uuid;
  v_status text;
begin
  if (select auth.uid()) is null then
    raise exception 'Not authenticated' using errcode = 'ZB021';
  end if;

  select collection_id, status into v_collection, v_status
    from public.collection_invites where id = p_invite_id;

  if v_collection is null then
    raise exception 'Invitation not found' using errcode = 'ZB054';
  end if;
  if not public.is_collection_owner(v_collection) then
    raise exception 'Only the binder owner can revoke an invitation'
      using errcode = 'ZB043';
  end if;
  if v_status <> 'pending' then
    raise exception 'That invitation has already been settled' using errcode = 'ZB054';
  end if;

  update public.collection_invites
     set status = 'revoked'
   where id = p_invite_id;
end;
$$;

comment on function public.revoke_invite(uuid) is
  'Owner cancels a pending invitation. Only pending invites can be revoked; an already-accepted one is settled and must be undone with revoke_collaborator() instead.';

revoke execute on function public.revoke_invite(uuid) from public, anon;
grant execute on function public.revoke_invite(uuid)
  to authenticated, service_role;

-- ===========================================================================
-- 5. Ownership transfer
-- ===========================================================================

-- initiate_ownership_transfer(): allowed on an ARCHIVED binder on purpose.
--
-- Archival is how a downgrade parks binders, and a downgraded user cannot
-- un-archive one (the cap refuses). If transfer were also refused, their data
-- would be trapped with no way to hand it to somebody who can host it. The
-- matching decision is in accept_ownership_transfer(), which skips the
-- recipient's cap check for an archived binder — archived binders are not
-- counted (M4's counting contract).
create or replace function public.initiate_ownership_transfer(
  p_collection_id uuid,
  p_to_user_id uuid
) returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := (select auth.uid());
  v_transfer uuid;
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = 'ZB021';
  end if;
  if not public.is_collection_owner(p_collection_id) then
    raise exception 'Only the binder owner can transfer it' using errcode = 'ZB043';
  end if;
  if exists (select 1 from public.user_collections
              where id = p_collection_id and is_default) then
    raise exception 'Your personal collection cannot be transferred'
      using errcode = 'ZB042';
  end if;
  if p_to_user_id is null or p_to_user_id = v_uid then
    raise exception 'Pick a different member to transfer to' using errcode = 'ZB065';
  end if;
  if not exists (
    select 1 from public.collection_members
     where collection_id = p_collection_id and user_id = p_to_user_id
  ) then
    raise exception 'Transfer the binder to one of its current members'
      using errcode = 'ZB060';
  end if;
  -- collection_ownership_transfers_one_pending would refuse this anyway; the
  -- explicit check turns a unique-violation into an explainable error.
  if exists (
    select 1 from public.collection_ownership_transfers
     where collection_id = p_collection_id and status = 'pending'
  ) then
    raise exception 'A transfer for this binder is already pending'
      using errcode = 'ZB061';
  end if;

  insert into public.collection_ownership_transfers
      (collection_id, from_user, to_user, status)
    values (p_collection_id, v_uid, p_to_user_id, 'pending')
    returning id into v_transfer;

  return v_transfer;
end;
$$;

comment on function public.initiate_ownership_transfer(uuid, uuid) is
  'Owner offers a binder to one of its current members. At most one pending offer per binder (collection_ownership_transfers_one_pending). Deliberately allowed on an ARCHIVED binder so a downgraded owner — who cannot un-archive — can still hand the data to somebody who can host it.';

revoke execute on function public.initiate_ownership_transfer(uuid, uuid)
  from public, anon;
grant execute on function public.initiate_ownership_transfer(uuid, uuid)
  to authenticated, service_role;

-- accept_ownership_transfer(): the swap.
--
-- Statement order is load-bearing:
--   1. user_collections.user_id first. That makes the caller the owner for the
--      rest of the function, which is what lets step 2 past
--      guard_collection_member_update() (M1) — that trigger refuses a role
--      change unless is_collection_owner() is true for the caller. It also
--      cascades user_id onto all three item tables via the ON UPDATE CASCADE
--      installed in section 0 of this migration.
--   2. the two collection_members role rows.
--   3. settle the transfer.
--
-- The recipient's binder cap is re-checked for the same reason
-- unarchive_binder() re-checks it: M4's enforce_collection_cap() is a BEFORE
-- INSERT trigger and this is an UPDATE, so an unchecked transfer is a way to
-- walk past the cap. Skipped for an archived binder, which M4's counting
-- contract does not count.
create or replace function public.accept_ownership_transfer(p_transfer_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := (select auth.uid());
  v_t record;
  v_archived boolean;
  v_tier text;
  v_cap int;
  v_count int;
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = 'ZB021';
  end if;

  select * into v_t
    from public.collection_ownership_transfers
   where id = p_transfer_id;

  if not found then
    raise exception 'Transfer not found' using errcode = 'ZB062';
  end if;
  if v_t.to_user <> v_uid then
    raise exception 'This transfer was not offered to you' using errcode = 'ZB063';
  end if;
  if v_t.status <> 'pending' then
    raise exception 'This transfer has already been settled' using errcode = 'ZB062';
  end if;
  if v_t.expires_at <= now() then
    raise exception 'This transfer offer has expired' using errcode = 'ZB062';
  end if;

  -- Defensive: the offer must still come from the CURRENT owner. Nothing today
  -- can change ownership behind a pending transfer (only the owner can
  -- initiate, at most one may be pending, and accepting settles it), so this
  -- is unreachable now — but it is the check that keeps a stale offer from
  -- becoming a way to seize a binder if a future path ever moves ownership.
  if not exists (
    select 1 from public.user_collections
     where id = v_t.collection_id and user_id = v_t.from_user
  ) then
    raise exception 'This transfer offer is no longer valid' using errcode = 'ZB062';
  end if;

  -- Membership can have been revoked between the offer and the acceptance.
  if not exists (
    select 1 from public.collection_members
     where collection_id = v_t.collection_id and user_id = v_uid
  ) then
    raise exception 'You are no longer a member of this binder' using errcode = 'ZB040';
  end if;

  select archived_at is not null into v_archived
    from public.user_collections where id = v_t.collection_id;

  if not v_archived then
    v_tier := (select public.current_user_tier());
    v_cap  := public.collection_cap_for_tier(v_tier);

    select count(*) into v_count
      from public.user_collections
     where user_id = v_uid
       and is_default = false
       and archived_at is null;

    if v_count >= v_cap then
      raise exception
        'Collection cap reached for tier % (cap = %) — archive one of your binders before accepting',
        v_tier, v_cap
        using errcode = 'ZB064';
    end if;
  end if;

  -- 1. Owner pointer. Cascades user_id onto the item tables (section 0).
  update public.user_collections
     set user_id = v_uid,
         updated_at = now()
   where id = v_t.collection_id;

  -- 2. Roles. Order within this step does not matter; both rows already exist
  --    (the outgoing owner's is seeded, the recipient's was checked above).
  update public.collection_members
     set role = 'collaborator'
   where collection_id = v_t.collection_id
     and user_id = v_t.from_user;

  update public.collection_members
     set role = 'owner'
   where collection_id = v_t.collection_id
     and user_id = v_uid;

  -- 3. Settle.
  update public.collection_ownership_transfers
     set status = 'accepted',
         resolved_at = now()
   where id = p_transfer_id;
end;
$$;

comment on function public.accept_ownership_transfer(uuid) is
  'Recipient accepts a pending binder handover: swaps user_collections.user_id (cascading onto the item tables'' owner column), demotes the outgoing owner to collaborator, promotes the recipient, and settles the transfer. Re-checks collection_cap_for_tier() for the recipient because M4''s cap trigger is BEFORE INSERT only — skipped for an archived binder, which the cap does not count.';

revoke execute on function public.accept_ownership_transfer(uuid) from public, anon;
grant execute on function public.accept_ownership_transfer(uuid)
  to authenticated, service_role;

create or replace function public.reject_ownership_transfer(p_transfer_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := (select auth.uid());
  v_t record;
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = 'ZB021';
  end if;

  select * into v_t
    from public.collection_ownership_transfers
   where id = p_transfer_id;

  if not found then
    raise exception 'Transfer not found' using errcode = 'ZB062';
  end if;
  if v_t.to_user <> v_uid then
    raise exception 'This transfer was not offered to you' using errcode = 'ZB063';
  end if;
  if v_t.status <> 'pending' then
    raise exception 'This transfer has already been settled' using errcode = 'ZB062';
  end if;

  update public.collection_ownership_transfers
     set status = 'rejected',
         resolved_at = now()
   where id = p_transfer_id;
end;
$$;

comment on function public.reject_ownership_transfer(uuid) is
  'Recipient declines a binder handover. Deliberately does NOT test expires_at — an offer past its expiry but not yet swept by expire_collection_ownership_transfers() can still be declined, which is harmless and avoids an error the user cannot act on. Once the sweep flips it to ''expired'' it is settled and this refuses.';

revoke execute on function public.reject_ownership_transfer(uuid) from public, anon;
grant execute on function public.reject_ownership_transfer(uuid)
  to authenticated, service_role;

-- ===========================================================================
-- 6. Favourite binder
-- ===========================================================================
--
-- SECURITY INVOKER, and that is the point: M3's collection_members_update_own
-- policy already lets a member update their own row, and M1's
-- guard_collection_member_update() already stops that becoming a role
-- escalation. So this function needs no elevated rights — it exists to make
-- the clear-then-set pair atomic (collection_members_one_favorite_per_user is
-- a unique index; two separate PostgREST calls in the other order would
-- collide) and to fail loudly when the target is not one of the caller's
-- memberships instead of silently clearing their favourite.
create or replace function public.set_favorite_binder(p_collection_id uuid)
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_uid uuid := (select auth.uid());
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = 'ZB021';
  end if;

  update public.collection_members
     set is_favorite = false
   where user_id = v_uid and is_favorite;

  update public.collection_members
     set is_favorite = true
   where collection_id = p_collection_id and user_id = v_uid;

  if not found then
    -- Nothing was set, and the clear above already ran; raising rolls the
    -- whole statement back so the caller does not silently lose a favourite.
    raise exception 'You are not a member of this collection' using errcode = 'ZB040';
  end if;
end;
$$;

comment on function public.set_favorite_binder(uuid) is
  'Moves the caller''s single favourite to this collection. SECURITY INVOKER — M3''s collection_members_update_own policy is the gate. Clear-then-set in one transaction so collection_members_one_favorite_per_user cannot be tripped; raises (rolling back the clear) when the caller is not a member.';

revoke execute on function public.set_favorite_binder(uuid) from public, anon;
grant execute on function public.set_favorite_binder(uuid)
  to authenticated, service_role;

-- ===========================================================================
-- 7. binder_members() — the roster, with display names
-- ===========================================================================
--
-- REQUIRED, not a convenience. public.profiles carries own-row-only RLS
-- ("Users read own profile", 20260624041814), so the obvious client-side
-- approach — embedding profiles through collection_members in PostgREST —
-- silently returns a NULL profile for every member except the caller. There is
-- no policy that would let a member read a co-member's profile, and widening
-- profiles' RLS to do it would expose those rows far beyond this feature.
--
-- So the roster is a DEFINER function that reads profiles + auth.users under
-- elevated rights and hands back only what a co-member legitimately needs.
-- What it deliberately does NOT return:
--   * is_favorite — another member's private preference; the caller's own
--     favourite already arrives via useMyCollections().
--   * email, unless the caller is the OWNER. The owner invited these people by
--     email, so they already know it; a collaborator has no such claim, and
--     handing every co-member each other's address is a disclosure nobody
--     consented to. Non-owners get NULL there.
create or replace function public.binder_members(p_collection_id uuid)
returns table (
  user_id uuid,
  role text,
  added_at timestamptz,
  display_name text,
  username text,
  avatar_url text,
  email text
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_is_owner boolean;
begin
  if (select auth.uid()) is null then
    raise exception 'Not authenticated' using errcode = 'ZB021';
  end if;
  if not public.is_collection_member(p_collection_id) then
    raise exception 'Not a member of this collection' using errcode = 'ZB040';
  end if;

  v_is_owner := public.is_collection_owner(p_collection_id);

  return query
    select m.user_id,
           m.role,
           m.added_at,
           p.display_name,
           p.username,
           p.avatar_url,
           case when v_is_owner then lower(u.email) else null end
      from public.collection_members m
      left join public.profiles p on p.id = m.user_id
      left join auth.users u on u.id = m.user_id
     where m.collection_id = p_collection_id
     order by (m.role = 'owner') desc, m.added_at asc;
end;
$$;

comment on function public.binder_members(uuid) is
  'Roster of a collection the caller belongs to, with display names. Exists because public.profiles is own-row-only under RLS, so a PostgREST embed returns NULL profiles for co-members. Withholds each member''s is_favorite entirely, and their email from everyone but the binder owner (who invited them by that address).';

revoke execute on function public.binder_members(uuid) from public, anon;
grant execute on function public.binder_members(uuid)
  to authenticated, service_role;

commit;
