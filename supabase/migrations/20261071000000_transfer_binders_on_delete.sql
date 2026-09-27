-- ---------------------------------------------------------------------------
-- Collaborative Binders §9 — account-deletion auto-transfer.
-- ---------------------------------------------------------------------------
--
-- Every user-owned table hangs off auth.users ON DELETE CASCADE, which is what
-- makes delete-account a single admin.deleteUser() call. With shared binders
-- that cascade became a way for one person's account deletion to destroy other
-- people's data: user_collections.user_id is the OWNER pointer, so deleting the
-- owner takes the binder — and every collaborator's cards, lots and graded
-- copies in it — with them.
--
-- This function hands each such binder to the member who has been in it
-- longest, immediately before the cascade runs. It is the mechanical part of
-- the deletion flow, not a user-facing feature: nobody is asked, because there
-- is nobody left to ask.
--
-- WHAT MOVES / WHAT DOES NOT
--   * user_collections.user_id       → new owner. This is the whole transfer;
--                                      the item tables follow automatically
--                                      (see FK CASCADE below).
--   * collection_members.role        → new owner promoted, leaving owner
--                                      demoted to 'collaborator'. The leaving
--                                      user's row is DEMOTED, never deleted —
--                                      admin.deleteUser() removes it seconds
--                                      later via collection_members.user_id's
--                                      own ON DELETE CASCADE, which is exactly
--                                      the right outcome.
--   * added_by_user_id               → NEVER touched. It is an audit trail
--                                      ("which member put this here") and is
--                                      deliberately distinct from the owner
--                                      pointer (20261035000000). It is
--                                      ON DELETE SET NULL, so the leaving
--                                      user's contributions become NULL when
--                                      the account goes — the row stays.
--   * portfolio_value_snapshots      → untouched. Since 20261040000000 those
--                                      rows are keyed by collection_id and
--                                      carry no user_id, so the value history
--                                      already belongs to the binder and
--                                      follows it for free. (That re-key is
--                                      what makes this transfer lossless.)
--   * is_default                     → stays false. The new owner keeps their
--                                      own personal collection; a transferred
--                                      binder never becomes anyone's personal
--                                      collection (and could not — the
--                                      one-default-per-user partial unique
--                                      index would refuse it).
--
-- SOLO BINDERS ARE LEFT TO CASCADE. A binder with no collaborators has no one
-- to inherit it, so it is not selected at all and dies with the account, which
-- is the correct and expected outcome of "delete my account".
--
-- FK CASCADE — why the item-table UPDATEs below are belt-and-braces:
-- 20261038000000 §0 rebuilt all three item FKs (collection_id, user_id) →
-- user_collections (id, user_id) as ON UPDATE CASCADE, precisely so an
-- ownership change rewrites the item rows' owner pointer in the same statement
-- (with the default NO ACTION, changing the referenced key is refused outright
-- and no statement ordering helps). So updating user_collections.user_id has
-- already moved every card, lot and graded row by the time the explicit
-- UPDATEs run. They are kept anyway — this function must be correct on its own
-- terms if that cascade is ever altered — and each is guarded with
-- `user_id is distinct from v_new_owner`, so in the normal case they match zero
-- rows: no dead tuples, and no spurious last_activity_at bump from
-- touch_collection_activity().
--
-- CAP BYPASS IS INTENTIONAL. The new owner may already be at
-- collection_cap_for_tier() (or holding their private-binder allowance), and
-- the transfer happens anyway:
--   * enforce_collection_cap() (20261037000000) is BEFORE INSERT only, so an
--     UPDATE of user_collections.user_id does not consult it.
--   * enforce_private_binder_cap() (20261041000000) fires on
--     UPDATE OF visibility, user_id but returns early when new.user_id <>
--     old.user_id — the same ownership-transfer exemption
--     accept_ownership_transfer() relies on.
-- Refusing here would mean deleting somebody else's data because a third party
-- is on the wrong plan. The overflow is not permanent or invisible: the next
-- billing event (or the nightly downgrade-catchall, 20261043000000) runs
-- enforce_downgrade_for_user() on the new owner, which archives the
-- least-recently-active overflow rather than deleting it.
--
-- ARCHIVED BINDERS TRANSFER TOO. There is no archived_at filter: an archived
-- binder is read-only, not abandoned, and letting it cascade would destroy its
-- collaborators' data for the sake of a state flag. It arrives archived and the
-- new owner can unarchive_binder() it (which re-checks their cap).
--
-- KNOWN, ACCEPTED: pending collection_invites for a transferred binder are
-- keyed to invited_by (ON DELETE CASCADE), so invitations the leaving owner
-- sent disappear with them and their links go dead. The new owner re-invites.
-- Pending collection_ownership_transfers involving the leaving user cascade
-- away for the same reason, so no stale offer can point at the old owner.
--
-- CALLED BY: supabase/functions/delete-account/index.ts, immediately before
-- admin.deleteUser(), best-effort (a failure is logged and the deletion still
-- proceeds — a botched transfer must not strand a live account somebody has
-- asked to be rid of).
-- ---------------------------------------------------------------------------

begin;

create or replace function public.transfer_binders_on_owner_delete(
  p_leaving_user uuid
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_binder record;
  v_new_owner uuid;
begin
  if p_leaving_user is null then
    return;
  end if;

  -- Operator bypass, mirroring enforce_downgrade_for_user() (20261043000000):
  -- a DIRECT profiles row check, never is_operator(). Inside a SECURITY DEFINER
  -- body current_user is the function owner, so is_operator()'s role fallback
  -- would wave every user through (the 20260721000000 review_sold_comp lesson).
  -- Operator data is handled deliberately, not by an automatic handover.
  if exists (
    select 1 from public.profiles p
     where p.id = p_leaving_user and p.is_operator
  ) then
    return;
  end if;

  for v_binder in
    select uc.id as collection_id
      from public.user_collections uc
     where uc.user_id = p_leaving_user
       and uc.is_default = false
       and exists (
         select 1
           from public.collection_members cm
          where cm.collection_id = uc.id
            and cm.role = 'collaborator'
       )
     order by uc.id
  loop
    -- Longest-standing collaborator wins. `user_id asc` breaks an added_at tie
    -- so the choice is deterministic (two members can be added in the same
    -- transaction and share a now()).
    select cm.user_id
      into v_new_owner
      from public.collection_members cm
     where cm.collection_id = v_binder.collection_id
       and cm.role = 'collaborator'
     order by cm.added_at asc, cm.user_id asc
     limit 1;

    -- The EXISTS above already guarantees this, but a concurrent
    -- revoke_collaborator()/leave_binder() between the two queries would not.
    -- Skip rather than fail: the binder cascades, which is what would have
    -- happened anyway had the member left a moment earlier.
    if v_new_owner is null then
      continue;
    end if;

    -- 1. The owner pointer. This IS the transfer: ON UPDATE CASCADE carries
    --    user_id onto all three item tables in the same statement.
    update public.user_collections
       set user_id    = v_new_owner,
           updated_at = now()
     where id = v_binder.collection_id;

    -- 2. Roles. The leaving owner is demoted, not deleted — their membership
    --    row goes when their auth.users row does.
    update public.collection_members
       set role = 'owner'
     where collection_id = v_binder.collection_id
       and user_id = v_new_owner;

    update public.collection_members
       set role = 'collaborator'
     where collection_id = v_binder.collection_id
       and user_id = p_leaving_user;

    -- 3. Item owner pointers. No-ops after step 1's cascade (see the FK note in
    --    the header); present so the function does not silently depend on it.
    --    added_by_user_id is deliberately absent from every SET list.
    update public.user_collection_cards
       set user_id = v_new_owner
     where collection_id = v_binder.collection_id
       and user_id is distinct from v_new_owner;

    update public.user_collection_card_lots
       set user_id = v_new_owner
     where collection_id = v_binder.collection_id
       and user_id is distinct from v_new_owner;

    update public.user_graded_cards
       set user_id = v_new_owner
     where collection_id = v_binder.collection_id
       and user_id is distinct from v_new_owner;
  end loop;
end;
$$;

comment on function public.transfer_binders_on_owner_delete(uuid) is
  'Hands every shared binder owned by a departing user to its longest-standing collaborator (oldest collection_members.added_at, user_id asc tie-break) immediately before account deletion cascades user_collections away. Rewrites the owner pointer and the two membership roles; item rows follow via the FKs'' ON UPDATE CASCADE (20261038000000) and added_by_user_id is never touched. Solo binders are left to cascade. Deliberately bypasses the binder caps — a deletion cannot be refused, and the next downgrade-enforcement pass archives any overflow. Operators are skipped. Called best-effort by the delete-account Edge Function.';

-- Invariant #9: internal SECURITY DEFINER function, not an API endpoint. It
-- rewrites ownership of collections the caller has no relationship to, so it is
-- service_role only — the same posture as enforce_downgrade_for_user().
revoke execute on function public.transfer_binders_on_owner_delete(uuid)
  from public, anon, authenticated;
grant execute on function public.transfer_binders_on_owner_delete(uuid)
  to service_role;

commit;
