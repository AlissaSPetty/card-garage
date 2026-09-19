-- ---------------------------------------------------------------------------
-- Collaborative Binders — repeat join-request throttling ("three strikes").
-- ---------------------------------------------------------------------------
--
-- 20261065000000 deliberately let a rejected requester ask again: the
-- one-pending unique index keys on `status = 'pending'`, so a settled row does
-- not block a fresh one. That is right for the first decline or two — an owner
-- can mis-click Decline, or decline in one moment and be glad to be asked again
-- later — but it left a requester able to ask forever after being told no.
--
-- WHY A SEPARATE TABLE AND NOT A COUNT OF REJECTED ROWS
-- ----------------------------------------------------
-- The obvious implementation — `count(*) where status = 'rejected'` — is
-- silently wrong here, because prune_collection_join_requests()
-- (20261065000000) DELETES settled rows after 30 days. The strike count would
-- reset itself every month, and the more patient the pest the better it would
-- work for them. The count therefore lives in its own table that nothing
-- prunes. That is the point of it, so:
--
--   *** collection_join_request_blocks MUST NOT GET A RETENTION JOB. ***
--
-- It is bounded by construction — at most one row per (binder, requester) pair
-- that has ever been declined, written only when an owner actually declines
-- someone — so it does not grow with traffic the way the request log does.
--
-- WHY A PERMANENT BLOCK IS SAFE (no expiry logic)
-- ----------------------------------------------
-- A block stops UNSOLICITED requests only. The owner can still invite that
-- person directly at any time via collection_invites + accept_invite()
-- (20261034000000 / 20261038000000), which is a separate owner-initiated path
-- this table is not consulted by. So nobody is ever permanently locked out of a
-- binder whose owner wants them in, and there is no need for a decaying
-- cooldown — the escape hatch already exists and is the owner's to use.
-- unblock_join_requester() additionally resets the count for the
-- declined-by-mistake case.
--
-- AUTO-BLOCK THRESHOLD
-- --------------------
-- join_request_strike_limit() = 3: three declines are tolerated, the fourth
-- REQUEST is refused. Immutable + service_role-only, in the same family as
-- collection_cap_for_tier() / low_value_price_threshold_cents() — one
-- definition, callable from the RPCs, never a bare 3 written into a predicate.
--
-- ERROR CODES (continuing the ZB0xx family)
-- -----------------------------------------
--   ZB085 the requester is blocked from requesting this binder
--   ZB086 that requester is not blocked (unblock with nothing to undo)
-- Reused: ZB021 (not authenticated), ZB043 (not the owner), ZB052 (already a
-- member), ZB081 (request not found).
-- ---------------------------------------------------------------------------

begin;

-- ===========================================================================
-- 1. join_request_strike_limit()
-- ===========================================================================

create or replace function public.join_request_strike_limit()
returns int
language sql
immutable
as $$ select 3 $$;

comment on function public.join_request_strike_limit() is
  'How many declined join requests a requester may accumulate for one binder before further requests are refused (ZB085). Three: the first decline or two can be a mis-click or a since-changed mind, a fourth request after three declines is not. One definition — do not write a bare 3 into a predicate.';

revoke execute on function public.join_request_strike_limit()
  from public, anon, authenticated;
grant execute on function public.join_request_strike_limit() to service_role;

-- ===========================================================================
-- 2. collection_join_request_blocks
-- ===========================================================================

create table public.collection_join_request_blocks (
  collection_id uuid not null
    references public.user_collections (id) on delete cascade,
  requester_user_id uuid not null
    references auth.users (id) on delete cascade,
  -- Lifetime declines for this pair. Survives prune_collection_join_requests()
  -- precisely because it does not live in that table.
  rejected_count int not null default 0 check (rejected_count >= 0),
  -- Non-null = requests refused. Set automatically at the strike limit, or
  -- directly by the owner via block_join_requester().
  blocked_at timestamptz,
  blocked_by uuid references auth.users (id) on delete set null,
  -- 'auto' (hit the strike limit) or 'owner' (explicit block). Descriptive
  -- only; nothing branches on it, it is there so the owner's UI and any later
  -- audit can tell a mis-click from a decision.
  block_reason text check (block_reason is null or block_reason in ('auto', 'owner')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (collection_id, requester_user_id)
);

comment on table public.collection_join_request_blocks is
  'Per-(binder, requester) join-request strike count and block state. Written only by reject_join_request() / block_join_requester() / unblock_join_requester(). NOT PRUNED, deliberately: it exists to outlive prune_collection_join_requests(), which drops settled request rows after 30 days and would otherwise reset the count monthly. Bounded by construction (one row per pair ever declined).';

comment on column public.collection_join_request_blocks.rejected_count is
  'Lifetime count of declined requests from this requester for this binder. Reset to 0 by unblock_join_requester() so a decline-by-mistake does not leave a permanent strike.';

comment on column public.collection_join_request_blocks.blocked_at is
  'Non-null = request_binder_collaboration() refuses this pair with ZB085. A block stops unsolicited requests ONLY — the owner can still invite the person directly (collection_invites), which is why no expiry is needed.';

-- Owner lookup ("who have I blocked on this binder").
create index collection_join_request_blocks_collection_idx
  on public.collection_join_request_blocks (collection_id)
  where blocked_at is not null;

alter table public.collection_join_request_blocks enable row level security;

-- The requester sees their OWN row, so PublicBinderPage can tell them plainly
-- that this binder is not taking further requests from them rather than
-- re-offering a button that only ever raises ZB085. The owner sees rows for
-- their own binders. No write policy — every write goes through the RPCs
-- below, matching collection_members / collection_invites /
-- collection_join_requests.
create policy collection_join_request_blocks_select
  on public.collection_join_request_blocks
  for select to authenticated
  using (
    requester_user_id = (select auth.uid())
    or public.is_collection_owner(collection_id)
  );

-- ===========================================================================
-- 3. reject_join_request() — now records a strike
-- ===========================================================================
--
-- Full restate of the 20261065000000 body. The only change is the upsert at the
-- end: the decline itself is unchanged, and a rejected row still does not block
-- a fresh request until the strike limit is reached.
create or replace function public.reject_join_request(p_request_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := (select auth.uid());
  v_r record;
  v_count int;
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

  -- Record the strike. An owner who has ALREADY blocked this requester keeps
  -- that block (and its 'owner' reason) — coalesce leaves blocked_at alone
  -- rather than rewriting it as 'auto' on a later decline.
  insert into public.collection_join_request_blocks
      (collection_id, requester_user_id, rejected_count)
    values (v_r.collection_id, v_r.requester_user_id, 1)
  on conflict (collection_id, requester_user_id) do update
     set rejected_count = public.collection_join_request_blocks.rejected_count + 1,
         updated_at = now()
  returning rejected_count into v_count;

  -- At the limit, refuse further requests from this pair.
  if v_count >= public.join_request_strike_limit() then
    update public.collection_join_request_blocks
       set blocked_at = coalesce(blocked_at, now()),
           blocked_by = coalesce(blocked_by, v_uid),
           block_reason = coalesce(block_reason, 'auto'),
           updated_at = now()
     where collection_id = v_r.collection_id
       and requester_user_id = v_r.requester_user_id;
  end if;
end;
$$;

comment on function public.reject_join_request(uuid) is
  'Owner declines a pending join request and records a strike in collection_join_request_blocks. Below join_request_strike_limit() the requester may ask again (the one-pending index keys on status = pending); at the limit the pair is auto-blocked and further requests raise ZB085. An existing owner-set block is preserved, not relabelled.';

revoke execute on function public.reject_join_request(uuid) from public, anon;
grant execute on function public.reject_join_request(uuid)
  to authenticated, service_role;

-- ===========================================================================
-- 4. request_binder_collaboration() — now refuses a blocked requester
-- ===========================================================================
--
-- Full restate of the 20261065000000 body. The only change is the ZB085 check,
-- placed AFTER the ZB084 visibility test so a blocked requester still cannot
-- use this call to learn anything about a binder they could not otherwise see,
-- and after ZB052 so an existing member gets the accurate message.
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

  if public.is_collection_member(p_collection_id) then
    raise exception 'You are already a member of this binder' using errcode = 'ZB052';
  end if;

  -- Blocked: either three declines (auto) or an explicit owner block. Worded
  -- as a statement about this binder's openness to them, not an accusation.
  if exists (
    select 1 from public.collection_join_request_blocks
     where collection_id = p_collection_id
       and requester_user_id = v_uid
       and blocked_at is not null
  ) then
    raise exception 'This binder is not accepting further requests from you'
      using errcode = 'ZB085';
  end if;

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
  'A signed-in visitor asks to collaborate on a PUBLIC binder. Refuses missing/personal/private binders (ZB084, so a private binder is indistinguishable from a non-existent one), archived binders (ZB041), existing members (ZB052), a blocked requester (ZB085 — three declines or an explicit owner block), and a second pending request (ZB080). Returns the new request id.';

revoke execute on function public.request_binder_collaboration(uuid, text)
  from public, anon;
grant execute on function public.request_binder_collaboration(uuid, text)
  to authenticated, service_role;

-- ===========================================================================
-- 5. block_join_requester() — owner blocks without waiting for three strikes
-- ===========================================================================
--
-- Three strikes is the wrong answer for harassment: an owner should be able to
-- end it on the first request. Also settles any pending request from that
-- requester in the same call, so "block" does not leave a live row in the
-- owner's roster.
create or replace function public.block_join_requester(
  p_collection_id uuid,
  p_requester_user_id uuid
) returns void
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
  if not public.is_collection_owner(p_collection_id) then
    raise exception 'Only the binder owner can block requesters'
      using errcode = 'ZB043';
  end if;
  -- Blocking a member would be a no-op with a misleading name: this table is
  -- only consulted by request_binder_collaboration(), so it would not remove
  -- their access. Revoking a collaborator is revoke_collaborator()'s job.
  if exists (
    select 1 from public.collection_members
     where collection_id = p_collection_id
       and user_id = p_requester_user_id
  ) then
    raise exception 'That person is already a member of this binder — remove them instead'
      using errcode = 'ZB052';
  end if;

  insert into public.collection_join_request_blocks
      (collection_id, requester_user_id, blocked_at, blocked_by, block_reason)
    values (p_collection_id, p_requester_user_id, now(), v_uid, 'owner')
  on conflict (collection_id, requester_user_id) do update
     set blocked_at = coalesce(public.collection_join_request_blocks.blocked_at, now()),
         blocked_by = coalesce(public.collection_join_request_blocks.blocked_by, v_uid),
         block_reason = coalesce(public.collection_join_request_blocks.block_reason, 'owner'),
         updated_at = now();

  -- Decline anything still open from them, so the roster matches the block.
  update public.collection_join_requests
     set status = 'rejected', resolved_at = now(), resolved_by = v_uid
   where collection_id = p_collection_id
     and requester_user_id = p_requester_user_id
     and status = 'pending';
end;
$$;

comment on function public.block_join_requester(uuid, uuid) is
  'Owner blocks a requester from asking about this binder, without waiting for join_request_strike_limit() declines. Also declines any pending request from them. Refuses an existing member (ZB052) — this table only gates request_binder_collaboration(), so blocking a member would not remove their access; use revoke_collaborator().';

revoke execute on function public.block_join_requester(uuid, uuid) from public, anon;
grant execute on function public.block_join_requester(uuid, uuid)
  to authenticated, service_role;

-- ===========================================================================
-- 6. unblock_join_requester() — the owner changed their mind
-- ===========================================================================
--
-- Deletes the row outright rather than nulling blocked_at: keeping a
-- zero-strike unblocked row serves no purpose, and a fresh decline recreates it
-- from scratch. This is also what makes an accidental decline fully
-- recoverable — the strike count goes with it.
create or replace function public.unblock_join_requester(
  p_collection_id uuid,
  p_requester_user_id uuid
) returns void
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
  if not public.is_collection_owner(p_collection_id) then
    raise exception 'Only the binder owner can unblock requesters'
      using errcode = 'ZB043';
  end if;

  delete from public.collection_join_request_blocks
   where collection_id = p_collection_id
     and requester_user_id = p_requester_user_id;

  if not found then
    raise exception 'That person is not blocked on this binder'
      using errcode = 'ZB086';
  end if;
end;
$$;

comment on function public.unblock_join_requester(uuid, uuid) is
  'Owner lifts a block AND clears the strike count (the row is deleted), so a decline-by-mistake is fully recoverable and the requester starts fresh. ZB086 when there was nothing to undo.';

revoke execute on function public.unblock_join_requester(uuid, uuid) from public, anon;
grant execute on function public.unblock_join_requester(uuid, uuid)
  to authenticated, service_role;

-- ===========================================================================
-- 7. binder_blocked_requesters() — the owner's block list
-- ===========================================================================
--
-- Same rationale as binder_join_requests() / binder_members(): public.profiles
-- is own-row-only under RLS, so a PostgREST embed returns NULL for everyone but
-- the caller. DEFINER read of profiles + auth.users, owner-gated in the body.
create or replace function public.binder_blocked_requesters(p_collection_id uuid)
returns table (
  requester_user_id uuid,
  email text,
  username text,
  avatar_url text,
  rejected_count int,
  blocked_at timestamptz,
  block_reason text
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
    raise exception 'Only the binder owner can list blocked requesters'
      using errcode = 'ZB043';
  end if;

  return query
    select b.requester_user_id,
           u.email::text,
           p.username,
           p.avatar_url,
           b.rejected_count,
           b.blocked_at,
           b.block_reason
      from public.collection_join_request_blocks b
      left join auth.users u on u.id = b.requester_user_id
      left join public.profiles p on p.id = b.requester_user_id
     where b.collection_id = p_collection_id
       and b.blocked_at is not null
     order by b.blocked_at desc;
end;
$$;

comment on function public.binder_blocked_requesters(uuid) is
  'Owner-only list of requesters blocked from asking about this binder, with strike count and whether the block was automatic or explicit. Sibling of binder_join_requests(); returns the requester email for the same reason (the owner is deciding about a specific person).';

revoke execute on function public.binder_blocked_requesters(uuid) from public, anon;
grant execute on function public.binder_blocked_requesters(uuid)
  to authenticated, service_role;

commit;
