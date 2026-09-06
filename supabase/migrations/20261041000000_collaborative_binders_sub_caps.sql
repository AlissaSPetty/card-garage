-- ---------------------------------------------------------------------------
-- Collaborative Binders — sub-cap DB enforcement.
-- ---------------------------------------------------------------------------
--
-- M4 (20261037000000) enforces the TOTAL binder count per tier (free 5 / paid
-- 10). Two finer-grained limits from tierConfig.ts were deferred and are UX-
-- only until now:
--
--   1. PRIVATE_BINDER_CAP_BY_TIER — free: 1 private binder; paid: unlimited.
--      Enforced here on INSERT (new private binder) and on UPDATE when visibility
--      flips to 'private'. Ownership-transfer UPDATEs (user_id change) are
--      deliberately skipped — you can't refuse a transfer on cap grounds.
--
--   2. COLLABORATOR_CAP_BY_TIER — free: 1 collaborator per binder; paid:
--      unlimited. The effective cap is max(cap of each current member's tier):
--      if ANY member is paid, the binder unlocks the paid cap. Enforced on
--      INSERT into collection_members for role='collaborator'; owner inserts
--      (seeded by seed_collection_owner_member()) are always skipped.
--
-- SYNC CONTRACT:
--   * private_binder_cap_for_tier() must equal PRIVATE_BINDER_CAP_BY_TIER
--     in listing-admin/src/tierConfig.ts (free 1, paid -1).
--   * collaborator_cap_for_tier() must equal COLLABORATOR_CAP_BY_TIER there
--     (free 1, paid -1). -1 means unlimited (cap is never checked).
-- ---------------------------------------------------------------------------

begin;

-- ===========================================================================
-- 1. private_binder_cap_for_tier()
-- ===========================================================================
--
-- -1 = unlimited (paid tiers). Mirrors PRIVATE_BINDER_CAP_BY_TIER.

create or replace function public.private_binder_cap_for_tier(p_tier text)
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
    else 1  -- fail-closed
  end;
$$;

comment on function public.private_binder_cap_for_tier(text) is
  'Additional PRIVATE binders a tier may own beyond the personal collection (free 1, paid unlimited/-1). Mirrors PRIVATE_BINDER_CAP_BY_TIER in tierConfig.ts — keep in sync.';

revoke execute on function public.private_binder_cap_for_tier(text)
  from public, anon, authenticated;
grant execute on function public.private_binder_cap_for_tier(text) to service_role;

-- ===========================================================================
-- 2. collaborator_cap_for_tier()
-- ===========================================================================
--
-- -1 = unlimited (paid tiers). Mirrors COLLABORATOR_CAP_BY_TIER.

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
    else 1  -- fail-closed
  end;
$$;

comment on function public.collaborator_cap_for_tier(text) is
  'Maximum collaborators per binder for a given tier (free 1, paid unlimited/-1). Mirrors COLLABORATOR_CAP_BY_TIER in tierConfig.ts — keep in sync.';

revoke execute on function public.collaborator_cap_for_tier(text)
  from public, anon, authenticated;
grant execute on function public.collaborator_cap_for_tier(text) to service_role;

-- ===========================================================================
-- 3. effective_collaborator_cap(p_collection_id)
-- ===========================================================================
--
-- The binder-level cap is max(cap of each current member's tier). One paid
-- member unlocks the paid cap for everyone. -1 (unlimited) short-circuits: if
-- any member is paid, the result is -1 immediately.
--
-- SECURITY DEFINER so it can read billing_subscriptions directly without
-- depending on the calling user's RLS view of it. The billing table has an
-- owner-scoped SELECT policy, so a collaborator asking about the owner's tier
-- would hit an empty result set and return 'free' — wrong in both directions.
-- Running under the definer role (postgres) bypasses RLS and gets the true
-- tier for every member.

create or replace function public.effective_collaborator_cap(p_collection_id uuid)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  v_max_cap int := 1;  -- default: free tier cap
  v_member_cap int;
  r record;
begin
  for r in
    select cm.user_id
      from public.collection_members cm
     where cm.collection_id = p_collection_id
  loop
    v_member_cap := public.collaborator_cap_for_tier(
      coalesce(
        (select bs.tier::text
           from public.billing_subscriptions bs
          where bs.user_id = r.user_id),
        'free'
      )
    );
    -- -1 means unlimited: short-circuit immediately.
    if v_member_cap = -1 then
      return -1;
    end if;
    if v_member_cap > v_max_cap then
      v_max_cap := v_member_cap;
    end if;
  end loop;
  return v_max_cap;
end;
$$;

comment on function public.effective_collaborator_cap(uuid) is
  'Effective collaborator cap for a binder: max(collaborator_cap_for_tier(tier)) across all current members. One paid member unlocks the paid (unlimited/-1) cap. SECURITY DEFINER to read billing_subscriptions for all members regardless of the caller''s RLS context.';

revoke execute on function public.effective_collaborator_cap(uuid)
  from public, anon, authenticated;
grant execute on function public.effective_collaborator_cap(uuid) to service_role;

-- ===========================================================================
-- 4. enforce_private_binder_cap()
-- ===========================================================================
--
-- BEFORE INSERT OR UPDATE on user_collections.
--
-- INSERT path: a new private (visibility='private'), non-default binder.
-- UPDATE path: visibility flipping TO 'private' from something else.
--
-- Skipped entirely for:
--   * is_default (personal collection — never capped, never private in the
--     normal sense)
--   * NEW.visibility != 'private' (public binders, or UPDATE going to public)
--   * UPDATE where user_id changed (ownership transfer via
--     accept_ownership_transfer) — the plan explicitly excludes this: a
--     downgraded owner who can't un-archive can still hand the binder off, and
--     refusing the transfer on the recipient's cap would strand the data. The
--     recipient's private-binder count is re-evaluated on their NEXT private
--     binder creation.
--   * Unlimited tier (-1 cap): skip the count query entirely.
--
-- COUNTING: non-archived private binders owned by NEW.user_id, excluding the
-- row being inserted/updated (for UPDATE: the row's own id is already in the
-- table, so we exclude it with id != NEW.id).

create or replace function public.enforce_private_binder_cap()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_tier text;
  v_cap  int;
  v_count int;
begin
  -- Personal collections are never subject to the private-binder sub-cap.
  if new.is_default then
    return new;
  end if;

  -- Only enforce on private binders.
  if new.visibility <> 'private' then
    return new;
  end if;

  -- Skip for ownership-transfer UPDATEs (user_id changed).
  -- TG_OP = 'UPDATE' is always true when OLD is defined; for INSERT OLD is nil.
  if TG_OP = 'UPDATE' and new.user_id <> old.user_id then
    return new;
  end if;

  -- Skip if visibility didn't change on UPDATE (already was private — no new
  -- binder being made private, so no re-check needed).
  if TG_OP = 'UPDATE' and old.visibility = 'private' then
    return new;
  end if;

  -- Resolve tier and cap for the owner.
  v_tier := coalesce(
    (select bs.tier::text
       from public.billing_subscriptions bs
      where bs.user_id = new.user_id),
    'free'
  );
  v_cap := public.private_binder_cap_for_tier(v_tier);

  -- Unlimited: skip the count query.
  if v_cap = -1 then
    return new;
  end if;

  -- Count existing non-archived private binders owned by this user,
  -- excluding the row itself on UPDATE.
  select count(*) into v_count
    from public.user_collections
   where user_id   = new.user_id
     and is_default = false
     and archived_at is null
     and visibility  = 'private'
     and (TG_OP = 'INSERT' or id <> new.id);

  if v_count >= v_cap then
    raise exception
      'Private binder cap reached for tier % (cap = %). Make an existing private binder public or upgrade to add more.',
      v_tier, v_cap
      using errcode = 'ZB066';
  end if;

  return new;
end;
$$;

comment on function public.enforce_private_binder_cap() is
  'BEFORE INSERT OR UPDATE on user_collections: refuses a new private binder once the owner already holds private_binder_cap_for_tier() non-archived private binders. Skips personal collections, public binders, ownership-transfer UPDATEs, and unlimited tiers.';

revoke execute on function public.enforce_private_binder_cap()
  from public, anon, authenticated;

drop trigger if exists trg_enforce_private_binder_cap on public.user_collections;
create trigger trg_enforce_private_binder_cap
  before insert or update of visibility, user_id on public.user_collections
  for each row execute function public.enforce_private_binder_cap();

-- ===========================================================================
-- 5. enforce_collaborator_cap()
-- ===========================================================================
--
-- BEFORE INSERT on collection_members.
--
-- Skipped for role='owner' (the seed_collection_owner_member trigger always
-- inserts the owner row and must never be blocked by a collaborator cap).
--
-- The effective cap is computed from all CURRENT members (before this insert).
-- -1 = unlimited; skip the count query entirely.
--
-- The count is collaborators only (role='collaborator'). The new row is not
-- yet in the table (BEFORE trigger), so count(*) naturally excludes it.

create or replace function public.enforce_collaborator_cap()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_cap   int;
  v_count int;
begin
  -- Owner inserts are never capped.
  if new.role = 'owner' then
    return new;
  end if;

  -- Effective cap across all current members.
  v_cap := public.effective_collaborator_cap(new.collection_id);

  -- Unlimited: skip the count query.
  if v_cap = -1 then
    return new;
  end if;

  select count(*) into v_count
    from public.collection_members
   where collection_id = new.collection_id
     and role = 'collaborator';

  if v_count >= v_cap then
    raise exception
      'Collaborator cap reached for this binder (cap = %). Upgrade a member''s plan or remove an existing collaborator to add more.',
      v_cap
      using errcode = 'ZB067';
  end if;

  return new;
end;
$$;

comment on function public.enforce_collaborator_cap() is
  'BEFORE INSERT on collection_members: refuses a new collaborator once the binder already holds effective_collaborator_cap() collaborators. Owner inserts and unlimited tiers are always allowed.';

revoke execute on function public.enforce_collaborator_cap()
  from public, anon, authenticated;

drop trigger if exists trg_enforce_collaborator_cap on public.collection_members;
create trigger trg_enforce_collaborator_cap
  before insert on public.collection_members
  for each row execute function public.enforce_collaborator_cap();

-- ===========================================================================
-- 6. Error codes + frontend mirror note
-- ===========================================================================
--
-- ZB066 — private binder cap reached
-- ZB067 — collaborator cap reached
--
-- BINDER_ERROR_CODES in listing-admin/src/useBinder.ts must be extended with
-- these two codes so the UI shows a friendly message instead of the raw SQL
-- exception. See §6 update in that file.

commit;
