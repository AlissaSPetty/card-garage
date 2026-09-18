-- ---------------------------------------------------------------------------
-- Collaborative Binders — user-initiated collaboration requests (issue #57).
-- ---------------------------------------------------------------------------
--
-- The collaborative-binder milestones (20261033000000..20261043000000) only
-- gave the OWNER a way to add collaborators: an email invite the owner sends
-- (collection_invites + the collection-invite Edge Function + accept_invite()).
-- There was no path for a signed-in visitor looking at a PUBLIC binder to ask
-- to join it. PublicBinderPage.tsx rendered a "Request to collaborate" button,
-- but it only linked to /collection and did nothing — the bug this migration
-- and its frontend fix close.
--
-- This is the inverse of an invite: the REQUESTER initiates, the OWNER approves
-- or rejects. It reuses the existing membership machinery — approving a request
-- inserts exactly the same collection_members collaborator row accept_invite()
-- does, so every downstream cap (enforce_collaborator_cap, 20261041000000) and
-- guard already applies.
--
-- WHY PUBLIC-ONLY
-- ---------------
-- A request can only be made against a binder the requester could already SEE.
-- user_collections_select (20261036000000) lets a non-member read a collection
-- only when it is public, so PublicBinderPage — the sole surface that shows a
-- non-member a binder — only ever renders public ones. request_binder_
-- collaboration() therefore refuses anything that is not a live public binder,
-- which also closes the enumeration side-channel of an authenticated user
-- POSTing requests at guessed private-binder ids: a private or non-existent
-- collection returns the same ZB084 "not open to requests", revealing nothing.
--
-- GRANT POSTURE (invariant #9)
-- ---------------------------
-- The four request RPCs are deliberate CLIENT surfaces with an internal
-- auth.uid() check (same family as accept_invite / create_binder), so they
-- follow that pattern: `revoke ... from public, anon` then grant to
-- authenticated, service_role. The prune function is cron-only and gets the
-- full `revoke ... from public, anon, authenticated`.
--
-- ERROR CODES (continuing the ZB0xx family)
-- -----------------------------------------
--   ZB080 a pending request already exists
--   ZB081 request not found
--   ZB082 request already settled (not pending)
--   ZB083 this request is not yours (cancel)
--   ZB084 binder is not open to collaboration requests (missing/private/personal)
-- Reused from earlier milestones: ZB021 (not authenticated), ZB040 (not a
-- member), ZB041 (archived), ZB043 (not the owner), ZB052 (already a member),
-- ZB053 (collaborator cap reached).
-- ---------------------------------------------------------------------------

begin;

-- ===========================================================================
-- 1. collection_join_requests
-- ===========================================================================

create table public.collection_join_requests (
  id uuid primary key default gen_random_uuid(),
  collection_id uuid not null
    references public.user_collections (id) on delete cascade,
  requester_user_id uuid not null
    references auth.users (id) on delete cascade,
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'rejected', 'cancelled')),
  -- Optional note from the requester ("hi, I collect this set too"). Bounded so
  -- the column can't be an unbounded free-text sink.
  message text check (message is null or char_length(message) <= 280),
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  -- Who settled it (owner on approve/reject, the requester on cancel). SET NULL
  -- so deleting that user doesn't cascade-delete the historical row.
  resolved_by uuid references auth.users (id) on delete set null
);

comment on table public.collection_join_requests is
  'User-initiated requests to collaborate on a PUBLIC binder (the inverse of collection_invites). The requester creates one via request_binder_collaboration(); the owner settles it via approve_join_request()/reject_join_request(), or the requester withdraws via cancel_join_request(). There is no authenticated write policy — every write goes through those SECURITY DEFINER RPCs. Settled rows are pruned after 30 days by prune_collection_join_requests().';

-- At most one live request per (binder, requester): the unique index is the
-- real guard, request_binder_collaboration() raises ZB080 first for a friendly
-- message. A settled request does not block a fresh one (the requester may ask
-- again after a rejection), so the index keys only on 'pending'.
create unique index collection_join_requests_one_pending
  on public.collection_join_requests (collection_id, requester_user_id)
  where status = 'pending';

-- Owner lookup ("who wants into this binder"): the pending set per collection.
create index collection_join_requests_collection_idx
  on public.collection_join_requests (collection_id)
  where status = 'pending';

-- Requester lookup ("have I already asked for this one").
create index collection_join_requests_requester_idx
  on public.collection_join_requests (requester_user_id);

alter table public.collection_join_requests enable row level security;

-- The requester sees their own rows (so PublicBinderPage can show "Requested"
-- and offer a cancel); the owner sees requests for their collections. Writes
-- have no policy — they go through the RPCs below, exactly like
-- collection_members / collection_invites.
create policy collection_join_requests_select on public.collection_join_requests
  for select to authenticated
  using (
    requester_user_id = (select auth.uid())
    or public.is_collection_owner(collection_id)
  );

-- ===========================================================================
-- 2. request_binder_collaboration()
-- ===========================================================================
--
-- SECURITY DEFINER: collection_join_requests has no authenticated INSERT
-- policy, so creation always runs the checks below rather than being a bare
-- POST. Mirrors the check order used throughout 20261038000000
-- (authenticated -> target validity -> archived -> membership -> duplicate).
create or replace function public.request_binder_collaboration(
  p_collection_id uuid,
  p_message text default null
) returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := (select auth.uid());
  v_coll record;
  v_request uuid;
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = 'ZB021';
  end if;

  select user_id, is_default, visibility, archived_at
    into v_coll
    from public.user_collections
   where id = p_collection_id;

  -- Missing, personal, or private all collapse to the same answer so a caller
  -- learns nothing about a binder they cannot already see. Public binders are
  -- the only ones a non-member ever reaches (PublicBinderPage / RLS). The
  -- not-found test is its own statement (not folded into the OR) so it never
  -- dereferences an unassigned record.
  if not found then
    raise exception 'This binder is not open to collaboration requests'
      using errcode = 'ZB084';
  end if;
  if v_coll.is_default or v_coll.visibility <> 'public' then
    raise exception 'This binder is not open to collaboration requests'
      using errcode = 'ZB084';
  end if;

  if v_coll.archived_at is not null then
    raise exception 'This binder is archived and read-only' using errcode = 'ZB041';
  end if;

  -- The owner (and any existing collaborator) already has access.
  if public.is_collection_member(p_collection_id) then
    raise exception 'You are already a member of this binder' using errcode = 'ZB052';
  end if;

  -- Friendly duplicate message; collection_join_requests_one_pending is the
  -- authoritative guard.
  if exists (
    select 1 from public.collection_join_requests
     where collection_id = p_collection_id
       and requester_user_id = v_uid
       and status = 'pending'
  ) then
    raise exception 'You already have a pending request for this binder'
      using errcode = 'ZB080';
  end if;

  insert into public.collection_join_requests
      (collection_id, requester_user_id, message)
    values (
      p_collection_id,
      v_uid,
      case when p_message is null or btrim(p_message) = ''
           then null else left(btrim(p_message), 280) end
    )
    returning id into v_request;

  return v_request;
end;
$$;

comment on function public.request_binder_collaboration(uuid, text) is
  'A signed-in visitor asks to collaborate on a PUBLIC binder. Refuses missing/personal/private binders (ZB084, so a private binder is indistinguishable from a non-existent one), archived binders (ZB041), existing members (ZB052), and a second pending request (ZB080). Returns the new request id. The owner settles it with approve_join_request()/reject_join_request().';

revoke execute on function public.request_binder_collaboration(uuid, text)
  from public, anon;
grant execute on function public.request_binder_collaboration(uuid, text)
  to authenticated, service_role;

-- ===========================================================================
-- 3. binder_join_requests() — the owner's pending-request roster
-- ===========================================================================
--
-- REQUIRED for the same reason binder_members() is (20261038000000): public.
-- profiles is own-row-only under RLS, so a PostgREST embed of profiles through
-- collection_join_requests returns NULL for every requester who is not the
-- caller. This DEFINER function reads profiles + auth.users under elevated
-- rights and returns only what the owner needs to decide. The requester's
-- email IS returned — they chose to ask this owner for access, and the owner
-- needs to know who they are letting in — matching binder_members()'s
-- owner-visibility of a member's email.
create or replace function public.binder_join_requests(p_collection_id uuid)
returns table (
  request_id uuid,
  requester_user_id uuid,
  created_at timestamptz,
  message text,
  display_name text,
  username text,
  avatar_url text,
  email text
)
language plpgsql
security definer
set search_path = public
as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Not authenticated' using errcode = 'ZB021';
  end if;
  if not public.is_collection_owner(p_collection_id) then
    raise exception 'Only the binder owner can view join requests'
      using errcode = 'ZB043';
  end if;

  return query
    select r.id,
           r.requester_user_id,
           r.created_at,
           r.message,
           p.display_name,
           p.username,
           p.avatar_url,
           lower(u.email)
      from public.collection_join_requests r
      left join public.profiles p on p.id = r.requester_user_id
      left join auth.users u on u.id = r.requester_user_id
     where r.collection_id = p_collection_id
       and r.status = 'pending'
     order by r.created_at asc;
end;
$$;

comment on function public.binder_join_requests(uuid) is
  'Pending collaboration requests for a binder, with requester display data. Owner only. Exists because public.profiles is own-row-only under RLS, so a PostgREST embed returns NULL profiles for other users. Returns the requester''s email to the owner (who is deciding whether to admit them), matching binder_members().';

revoke execute on function public.binder_join_requests(uuid) from public, anon;
grant execute on function public.binder_join_requests(uuid)
  to authenticated, service_role;

-- ===========================================================================
-- 4. approve_join_request()
-- ===========================================================================
--
-- The one path (besides accept_invite) that creates a collaborator row. Mirrors
-- accept_invite()'s cap handling verbatim: the explicit collaborator_cap_for_
-- tier(tier_for_user(owner)) pre-check gives the friendly ZB053, and the
-- enforce_collaborator_cap() BEFORE INSERT trigger (20261041000000) is the hard
-- backstop (ZB067). Keep the two join paths in step.
create or replace function public.approve_join_request(p_request_id uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := (select auth.uid());
  v_r record;
  v_owner uuid;
  v_cap int;
  v_collaborators int;
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = 'ZB021';
  end if;

  select * into v_r
    from public.collection_join_requests
   where id = p_request_id;

  if not found then
    raise exception 'Request not found' using errcode = 'ZB081';
  end if;
  if not public.is_collection_owner(v_r.collection_id) then
    raise exception 'Only the binder owner can approve join requests'
      using errcode = 'ZB043';
  end if;
  if v_r.status <> 'pending' then
    raise exception 'This request has already been settled' using errcode = 'ZB082';
  end if;
  if public.is_collection_archived(v_r.collection_id) then
    raise exception 'This binder is archived and read-only' using errcode = 'ZB041';
  end if;

  -- Idempotent against the requester having joined by another path (an invite
  -- they also held): settle the request, don't try to double-insert the member.
  if exists (
    select 1 from public.collection_members
     where collection_id = v_r.collection_id
       and user_id = v_r.requester_user_id
  ) then
    update public.collection_join_requests
       set status = 'approved', resolved_at = now(), resolved_by = v_uid
     where id = p_request_id;
    return v_r.collection_id;
  end if;

  -- Collaborator cap against the OWNER's tier (see collaborator_cap_for_tier()
  -- and accept_invite()).
  select user_id into v_owner
    from public.user_collections where id = v_r.collection_id;

  v_cap := public.collaborator_cap_for_tier(public.tier_for_user(v_owner));

  if v_cap >= 0 then
    select count(*) into v_collaborators
      from public.collection_members
     where collection_id = v_r.collection_id
       and role = 'collaborator';
    if v_collaborators >= v_cap then
      raise exception
        'This binder already has the maximum number of collaborators (%) for its owner''s plan',
        v_cap
        using errcode = 'ZB053';
    end if;
  end if;

  insert into public.collection_members (collection_id, user_id, role)
    values (v_r.collection_id, v_r.requester_user_id, 'collaborator');

  update public.collection_join_requests
     set status = 'approved', resolved_at = now(), resolved_by = v_uid
   where id = p_request_id;

  return v_r.collection_id;
end;
$$;

comment on function public.approve_join_request(uuid) is
  'Owner approves a pending join request: inserts the collaborator membership (subject to the same collaborator cap as accept_invite — friendly ZB053, hard ZB067 via the enforce_collaborator_cap trigger) and settles the request. Idempotent when the requester is already a member. Returns the collection id.';

revoke execute on function public.approve_join_request(uuid) from public, anon;
grant execute on function public.approve_join_request(uuid)
  to authenticated, service_role;

-- ===========================================================================
-- 5. reject_join_request()
-- ===========================================================================

create or replace function public.reject_join_request(p_request_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := (select auth.uid());
  v_r record;
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = 'ZB021';
  end if;

  select * into v_r
    from public.collection_join_requests
   where id = p_request_id;

  if not found then
    raise exception 'Request not found' using errcode = 'ZB081';
  end if;
  if not public.is_collection_owner(v_r.collection_id) then
    raise exception 'Only the binder owner can reject join requests'
      using errcode = 'ZB043';
  end if;
  if v_r.status <> 'pending' then
    raise exception 'This request has already been settled' using errcode = 'ZB082';
  end if;

  update public.collection_join_requests
     set status = 'rejected', resolved_at = now(), resolved_by = v_uid
   where id = p_request_id;
end;
$$;

comment on function public.reject_join_request(uuid) is
  'Owner declines a pending join request. The requester may ask again later — the one-pending unique index keys on status = pending, so a rejected row does not block a fresh request.';

revoke execute on function public.reject_join_request(uuid) from public, anon;
grant execute on function public.reject_join_request(uuid)
  to authenticated, service_role;

-- ===========================================================================
-- 6. cancel_join_request() — the requester withdraws
-- ===========================================================================
--
-- SECURITY DEFINER (no authenticated UPDATE policy). Scoped by requester_user_id
-- so a caller can only ever touch their own request; a request that is not
-- theirs, not pending, or non-existent is reported the same way (ZB081) so
-- nothing leaks about another user's requests.
create or replace function public.cancel_join_request(p_request_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := (select auth.uid());
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = 'ZB021';
  end if;

  update public.collection_join_requests
     set status = 'cancelled', resolved_at = now(), resolved_by = v_uid
   where id = p_request_id
     and requester_user_id = v_uid
     and status = 'pending';

  -- FOUND is false when the WHERE matched nothing (not theirs, already settled,
  -- or missing) — all reported the same way so nothing leaks.
  if not found then
    raise exception 'Request not found' using errcode = 'ZB081';
  end if;
end;
$$;

comment on function public.cancel_join_request(uuid) is
  'The requester withdraws their own pending join request. Scoped to requester_user_id + status = pending; any other id (not theirs, already settled, missing) returns ZB081 without disclosing which.';

revoke execute on function public.cancel_join_request(uuid) from public, anon;
grant execute on function public.cancel_join_request(uuid)
  to authenticated, service_role;

-- ===========================================================================
-- 7. Retention: prune settled requests
-- ===========================================================================
--
-- Pending rows are kept until settled (one per binder per requester, so
-- bounded). Settled rows are history; 30 days matches prune_collection_invites().
create or replace function public.prune_collection_join_requests()
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_deleted bigint;
begin
  delete from public.collection_join_requests
   where status in ('approved', 'rejected', 'cancelled')
     and coalesce(resolved_at, created_at) < now() - interval '30 days';

  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$$;

comment on function public.prune_collection_join_requests() is
  'Nightly retention for collection_join_requests: drops settled (approved/rejected/cancelled) rows older than 30 days. Pending rows are kept (bounded to one per binder per requester by collection_join_requests_one_pending). Returns the row count deleted.';

revoke execute on function public.prune_collection_join_requests()
  from public, anon, authenticated;
grant execute on function public.prune_collection_join_requests() to service_role;

-- pg_cron (invariant #3). 04:50 UTC — a free slot alongside the other
-- collaborative-binder prunes (04:10 invites, 04:30 throttle, 20261039000000).
select cron.schedule(
  'prune-collection-join-requests',
  '50 4 * * *',
  $$ select public.prune_collection_join_requests() $$
);

commit;
