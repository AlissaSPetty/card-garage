-- ---------------------------------------------------------------------------
-- Collaborative Binders M1 — additive schema.
-- ---------------------------------------------------------------------------
--
-- Turns the single-owner collection model into "a collection has members".
-- Everything here is additive: no existing policy is dropped (M3 does that),
-- no existing column changes type, and the personal collection every user
-- already has keeps behaving exactly as before.
--
-- Vocabulary used throughout the feature:
--   * personal collection = user_collections.is_default = true. Exactly one
--     per user (enforced since 20260611090000 by a partial unique index),
--     always private, never shareable, never archived, never collaborative.
--   * binder = user_collections.is_default = false. Has a share token, a
--     visibility, an optional archived state, and 1..N members.
--
-- The personal/binder split is enforced by a CHECK constraint rather than by
-- convention, because three separate surfaces (RPCs, RLS, the frontend) would
-- otherwise each have to remember it.
--
-- Membership model:
--   * user_collections.user_id remains the OWNER pointer (one owner, always).
--   * collection_members holds every participant INCLUDING the owner, so
--     "can this user see this collection" is one table lookup rather than an
--     OR across two tables. An AFTER INSERT trigger keeps the owner row in
--     lockstep with user_collections so the two can never disagree.
--   * item rows (user_collection_cards / user_graded_cards / lots) keep
--     user_id = the collection OWNER, not the member who added them. That is
--     what the existing composite FK (collection_id, user_id) →
--     user_collections (id, user_id) already enforces, and re-using it means
--     a collaborator physically cannot write an item row into a collection
--     whose owner pointer does not match. "Who added it" lands in the new
--     added_by_user_id column (M2, 20261035000000) instead.
-- ---------------------------------------------------------------------------

begin;

-- ===========================================================================
-- 1. user_collections: visibility, sharing, archival, activity
-- ===========================================================================

alter table public.user_collections
  add column visibility text not null default 'private'
    check (visibility in ('public', 'private')),
  -- Opaque, unguessable share token. NULL for personal collections (they are
  -- never shareable); set at creation for binders. UNIQUE so a token resolves
  -- to at most one binder.
  add column share_token text unique,
  -- NULL = active. Non-null = archived: readable by members, refused by every
  -- write policy and every write RPC. Archival is how a downgrade or a
  -- transfer that exceeds a cap degrades gracefully instead of deleting data.
  add column archived_at timestamptz,
  -- Bumped by touch_collection_activity() on item writes. Drives the
  -- least-recently-active ordering the downgrade enforcement archives by, so
  -- the binder a user actually uses is the one they keep.
  add column last_activity_at timestamptz not null default now();

comment on column public.user_collections.visibility is
  'public = anyone (including anon) may read the collection and its items; private = members only. Personal collections are always private (user_collections_personal_invariants).';
comment on column public.user_collections.share_token is
  'Opaque link token for a binder. NULL for personal collections. Unique; knowing it does not by itself grant membership — it is the handle an invite/share link carries.';
comment on column public.user_collections.archived_at is
  'NULL = active. Non-null = archived and read-only: members can still read, every write policy and write RPC refuses. Never set on a personal collection.';
comment on column public.user_collections.last_activity_at is
  'Last item write (add/update/remove of a card or graded copy), maintained by touch_collection_activity(). Downgrade enforcement archives the least-recently-active binders first.';

-- Personal collections are private, unshareable and never archived. Written
-- as an implication (`not is_default or (...)`) so binders are unconstrained.
alter table public.user_collections
  add constraint user_collections_personal_invariants
  check (
    not is_default or (
      visibility = 'private' and share_token is null and archived_at is null
    )
  );

-- Owner lookups ("my collections") and the downgrade/cap counts all filter on
-- user_id; there was no index on it before (only the partial one-default
-- unique index, which the planner cannot use for a plain user_id scan).
create index if not exists user_collections_user_idx
  on public.user_collections (user_id);

-- ===========================================================================
-- 2. collection_members
-- ===========================================================================

create table public.collection_members (
  collection_id uuid not null
    references public.user_collections (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role text not null check (role in ('owner', 'collaborator')),
  -- The one collection a user's "home" views default to. At most one per
  -- user, enforced by a partial unique index below.
  is_favorite boolean not null default false,
  added_at timestamptz not null default now(),
  primary key (collection_id, user_id)
);

comment on table public.collection_members is
  'Membership of a collection, INCLUDING the owner (role = ''owner''). Seeded/kept in sync with user_collections.user_id by seed_collection_owner_member(). Inserts/deletes go through SECURITY DEFINER RPCs (there is deliberately no authenticated INSERT/DELETE policy); a member may update only their own row, and only its is_favorite (guard_collection_member_update()).';

create index collection_members_user_idx
  on public.collection_members (user_id);

-- One favourite per user. Partial unique index rather than a column on
-- profiles so the favourite dies with the membership.
create unique index collection_members_one_favorite_per_user
  on public.collection_members (user_id)
  where is_favorite;

alter table public.collection_members enable row level security;

-- ===========================================================================
-- 3. collection_invites
-- ===========================================================================

create table public.collection_invites (
  id uuid primary key default gen_random_uuid(),
  collection_id uuid not null
    references public.user_collections (id) on delete cascade,
  -- Lowercased at the boundary; the CHECK makes that a property of the table
  -- rather than a habit of whichever writer inserted the row, because
  -- accept_invite() compares it to the accepting user's lowercased address.
  email text not null check (email = lower(email) and email <> ''),
  token text not null unique,
  role text not null default 'collaborator' check (role in ('collaborator')),
  invited_by uuid not null references auth.users (id) on delete cascade,
  status text not null default 'pending'
    check (status in ('pending', 'accepted', 'revoked')),
  expires_at timestamptz not null default now() + interval '7 days',
  created_at timestamptz not null default now(),
  accepted_at timestamptz,
  accepted_by uuid references auth.users (id) on delete set null
);

comment on table public.collection_invites is
  'Pending/settled email invitations to collaborate on a binder. Rows are written by the invite Edge Function (service role) and settled by accept_invite(); there is no authenticated write policy. Pruned by prune_collection_invites() (20261040000000).';

create index collection_invites_collection_idx
  on public.collection_invites (collection_id);
create index collection_invites_token_idx
  on public.collection_invites (token);
-- Lookup path for "invites waiting for the address I just signed in as".
create index collection_invites_email_idx
  on public.collection_invites (email)
  where status = 'pending';

alter table public.collection_invites enable row level security;

-- ===========================================================================
-- 4. collection_ownership_transfers
-- ===========================================================================

create table public.collection_ownership_transfers (
  id uuid primary key default gen_random_uuid(),
  collection_id uuid not null
    references public.user_collections (id) on delete cascade,
  from_user uuid not null references auth.users (id) on delete cascade,
  to_user uuid not null references auth.users (id) on delete cascade,
  status text not null default 'pending'
    check (status in ('pending', 'accepted', 'rejected', 'expired')),
  expires_at timestamptz not null default now() + interval '7 days',
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  constraint collection_ownership_transfers_distinct_parties
    check (from_user <> to_user)
);

comment on table public.collection_ownership_transfers is
  'Two-step binder ownership handover: the owner initiates, the recipient accepts (accept_ownership_transfer) or rejects. At most one pending row per binder. Expired rows are flipped to ''expired'' by a nightly cron (20261040000000).';

create unique index collection_ownership_transfers_one_pending
  on public.collection_ownership_transfers (collection_id)
  where status = 'pending';

create index collection_ownership_transfers_to_user_idx
  on public.collection_ownership_transfers (to_user);
create index collection_ownership_transfers_from_user_idx
  on public.collection_ownership_transfers (from_user);

alter table public.collection_ownership_transfers enable row level security;

-- ===========================================================================
-- 5. collection_invite_throttle
-- ===========================================================================
-- Cloned from public.feedback_submission_throttle / consume_feedback_submission
-- (20261032000000), which is itself modelled on card_fetch_throttle: a fixed
-- window counter keyed by an opaque text key. Invites send email to an address
-- the recipient did not choose to hear from, so the send path needs a bound
-- before it has any other abuse control.

create table public.collection_invite_throttle (
  throttle_key text not null,
  window_start timestamptz not null,
  call_count int not null default 0,
  primary key (throttle_key, window_start)
);

alter table public.collection_invite_throttle enable row level security;

-- Server-side bookkeeping only: the invite Edge Function (service role) is the
-- sole reader/writer. No anon/authenticated policy.
create policy "service_role full access" on public.collection_invite_throttle
  using (auth.role() = 'service_role');

comment on table public.collection_invite_throttle is
  'Fixed-window rate-limit counters for binder invite sends. Written only by consume_collection_invite() under the service role; pruned by prune_collection_invite_throttle().';

-- ===========================================================================
-- 6. Membership / state helper functions
-- ===========================================================================
--
-- All four are SECURITY DEFINER so RLS policies can consult
-- collection_members / user_collections without those tables' own policies
-- recursing (a policy on user_collections that read user_collections would
-- deadlock the planner into infinite recursion). Each returns a BOOLEAN about
-- the CALLER's own relationship to one collection id — never rows, never a
-- user id — so they leak nothing beyond "does this id exist and is it public".
--
-- GRANT posture (invariant #9): these are deliberate client surfaces with an
-- internal auth.uid() check, in the same family as current_user_tier(). Note
-- is_collection_member() and is_collection_public() MUST be executable by
-- anon: they appear in policies that apply `to anon, authenticated`, and
-- Postgres does not guarantee OR short-circuiting, so an anon session
-- evaluating `is_collection_member(id) or is_collection_public(id)` can
-- attempt the member call. Without the anon grant that raises "permission
-- denied for function" and logged-out browsing of a public binder breaks.
-- is_collection_member() returns false for anon (auth.uid() is null), so the
-- grant reveals nothing.

create or replace function public.is_collection_member(p_collection_id uuid)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select exists (
    select 1
      from public.collection_members
     where collection_id = p_collection_id
       and user_id = (select auth.uid())
  );
$$;

comment on function public.is_collection_member(uuid) is
  'True when the calling user is a member (owner or collaborator) of the collection. SECURITY DEFINER to break RLS recursion; returns a boolean about the caller only. Executable by anon (always false there) because it appears in policies that apply to anon.';

revoke execute on function public.is_collection_member(uuid) from public;
grant execute on function public.is_collection_member(uuid)
  to anon, authenticated, service_role;

create or replace function public.is_collection_owner(p_collection_id uuid)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select exists (
    select 1
      from public.user_collections
     where id = p_collection_id
       and user_id = (select auth.uid())
  );
$$;

comment on function public.is_collection_owner(uuid) is
  'True when the calling user is the OWNER of the collection (user_collections.user_id). SECURITY DEFINER to break RLS recursion; returns a boolean about the caller only.';

revoke execute on function public.is_collection_owner(uuid) from public, anon;
grant execute on function public.is_collection_owner(uuid)
  to authenticated, service_role;

create or replace function public.is_collection_public(p_collection_id uuid)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select exists (
    select 1
      from public.user_collections
     where id = p_collection_id
       and visibility = 'public'
  );
$$;

comment on function public.is_collection_public(uuid) is
  'True when the collection is public (anyone, including logged-out visitors, may read it and its items). De-identified boolean — anon may call it, which is required because it gates the anon read policies.';

revoke execute on function public.is_collection_public(uuid) from public;
grant execute on function public.is_collection_public(uuid)
  to anon, authenticated, service_role;

create or replace function public.is_collection_archived(p_collection_id uuid)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select exists (
    select 1
      from public.user_collections
     where id = p_collection_id
       and archived_at is not null
  );
$$;

comment on function public.is_collection_archived(uuid) is
  'True when the collection is archived (read-only). Consulted by every write policy and every write RPC.';

revoke execute on function public.is_collection_archived(uuid) from public, anon;
grant execute on function public.is_collection_archived(uuid)
  to authenticated, service_role;

-- ===========================================================================
-- 7. Invite send throttle
-- ===========================================================================

create or replace function public.consume_collection_invite(
  p_key text,
  p_window_minutes int default 60,
  p_limit int default 10
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_window_seconds int := greatest(60, p_window_minutes * 60);
  v_window_start timestamptz :=
    to_timestamp(floor(extract(epoch from now()) / v_window_seconds) * v_window_seconds);
  v_count int;
begin
  insert into public.collection_invite_throttle (throttle_key, window_start, call_count)
  values (p_key, v_window_start, 0)
  on conflict (throttle_key, window_start) do nothing;

  update public.collection_invite_throttle
    set call_count = call_count + 1
    where throttle_key = p_key and window_start = v_window_start
    returning call_count into v_count;

  return v_count <= p_limit;
end;
$$;

comment on function public.consume_collection_invite(text, int, int) is
  'Fixed-window invite-send rate limit; returns false once the window''s count exceeds p_limit. Same shape as consume_feedback_submission() (20261032000000): a window boundary can allow a short double-rate burst, which is acceptable for an abuse backstop.';

-- Invariant #9: internal SECURITY DEFINER function, not an API endpoint.
revoke execute on function public.consume_collection_invite(text, int, int)
  from public, anon, authenticated;
grant execute on function public.consume_collection_invite(text, int, int)
  to service_role;

-- ===========================================================================
-- 8. Triggers
-- ===========================================================================

-- 8a. Owner membership stays in lockstep with user_collections.user_id -------
--
-- Enforced at the TABLE, not in the create RPCs: the personal collection is
-- also created by collection_adjust_quantity()'s get-or-create path and by the
-- wipe migration's seed, and a per-writer hook has already failed twice in
-- this repo (invariant #5).
create or replace function public.seed_collection_owner_member()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.collection_members (collection_id, user_id, role, is_favorite)
  values (new.id, new.user_id, 'owner', new.is_default)
  on conflict (collection_id, user_id) do update
    set role = 'owner';
  return new;
end;
$$;

comment on function public.seed_collection_owner_member() is
  'AFTER INSERT on user_collections: writes the owner''s collection_members row. is_favorite mirrors is_default so a user''s first (personal) collection is their favourite; the conflict branch deliberately leaves is_favorite alone so re-running cannot trip collection_members_one_favorite_per_user.';

revoke execute on function public.seed_collection_owner_member()
  from public, anon, authenticated;

drop trigger if exists trg_seed_collection_owner_member on public.user_collections;
create trigger trg_seed_collection_owner_member
  after insert on public.user_collections
  for each row execute function public.seed_collection_owner_member();

-- 8b. A personal collection is solo, always ---------------------------------
create or replace function public.guard_personal_collection_solo()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.role <> 'owner' then
    if exists (
      select 1 from public.user_collections
       where id = new.collection_id and is_default = true
    ) then
      raise exception 'Personal collections cannot have collaborators'
        using errcode = 'ZB010';
    end if;
  end if;
  return new;
end;
$$;

revoke execute on function public.guard_personal_collection_solo()
  from public, anon, authenticated;

drop trigger if exists trg_guard_personal_collection_solo on public.collection_members;
create trigger trg_guard_personal_collection_solo
  before insert on public.collection_members
  for each row execute function public.guard_personal_collection_solo();

-- 8c. A member may only edit their own is_favorite --------------------------
--
-- collection_members_update_own (below) lets a member UPDATE their own row so
-- they can (un)favourite a binder without an RPC round trip. A policy cannot
-- see OLD, so without this trigger that same policy would also let a
-- collaborator set their own role to 'owner'. Nothing currently authorises on
-- collection_members.role (is_collection_owner() reads user_collections), so
-- that is a display-level lie rather than an escalation today — but it is one
-- join away from becoming a real one, so it is refused at the table.
--
-- The owner of the collection may change roles (that is how
-- accept_ownership_transfer() demotes the outgoing owner), and internal roles
-- (service_role / pg_cron / SECURITY DEFINER owners, all of which have
-- auth.uid() = null) are unrestricted.
create or replace function public.guard_collection_member_update()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if (select auth.uid()) is null then
    return new;  -- service_role / internal callers
  end if;

  if new.collection_id is distinct from old.collection_id
     or new.user_id is distinct from old.user_id then
    raise exception 'A membership row cannot be re-pointed at another collection or user'
      using errcode = 'ZB011';
  end if;

  if new.role is distinct from old.role
     and not public.is_collection_owner(new.collection_id) then
    raise exception 'Only the collection owner can change a member''s role'
      using errcode = 'ZB012';
  end if;

  return new;
end;
$$;

revoke execute on function public.guard_collection_member_update()
  from public, anon, authenticated;

drop trigger if exists trg_guard_collection_member_update on public.collection_members;
create trigger trg_guard_collection_member_update
  before update on public.collection_members
  for each row execute function public.guard_collection_member_update();

-- 8d. last_activity_at --------------------------------------------------------
--
-- SECURITY DEFINER is load-bearing: a collaborator has no UPDATE rights on
-- user_collections (owner-only, M3), so an invoker-rights trigger would
-- silently fail to record their activity.
--
-- NEW is unassigned on DELETE and OLD on INSERT — reading the wrong one
-- raises "record new is not assigned yet", so branch on TG_OP explicitly.
-- The return value of an AFTER trigger is ignored; return null.
create or replace function public.touch_collection_activity()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_new uuid;
  v_old uuid;
begin
  if tg_op = 'INSERT' then
    v_new := new.collection_id;
  elsif tg_op = 'DELETE' then
    v_old := old.collection_id;
  else
    v_new := new.collection_id;
    v_old := old.collection_id;
    if v_old = v_new then
      v_old := null;
    end if;
  end if;

  update public.user_collections
     set last_activity_at = now()
   where id in (v_new, v_old);

  return null;
end;
$$;

comment on function public.touch_collection_activity() is
  'AFTER INSERT/UPDATE/DELETE on the collection item tables: bumps user_collections.last_activity_at. SECURITY DEFINER because collaborators cannot UPDATE user_collections under RLS.';

revoke execute on function public.touch_collection_activity()
  from public, anon, authenticated;

drop trigger if exists trg_touch_collection_activity_cards on public.user_collection_cards;
create trigger trg_touch_collection_activity_cards
  after insert or update or delete on public.user_collection_cards
  for each row execute function public.touch_collection_activity();

drop trigger if exists trg_touch_collection_activity_graded on public.user_graded_cards;
create trigger trg_touch_collection_activity_graded
  after insert or update or delete on public.user_graded_cards
  for each row execute function public.touch_collection_activity();

-- ===========================================================================
-- 9. card_owner_count(): count COLLECTIONS, not users
-- ===========================================================================
--
-- 20260901000000 counted distinct user_id across the raw + graded tables. With
-- shared binders a user_id on an item row is the binder's OWNER, so a binder
-- with five collaborators still counted as one owner while the same card in
-- the owner's personal collection AND their binder counted once — the number
-- silently changed meaning. Counting distinct collection_id is the honest
-- reading of the underlying rows: "N collections hold this card".
--
-- CALLER-VISIBLE LABEL CHANGE: the Card Detail stat says "Owned by N
-- collectors". With this change the figure is collections, not people — one
-- person holding a card in their personal collection and in a binder now
-- counts twice, and a shared binder counts once for the whole group. The UI
-- copy must move to a collection-shaped phrase ("In N collections"). Flagged
-- rather than fixed here: this migration cannot edit React.
--
-- Return type stays integer (not bigint) so this is a plain CREATE OR REPLACE
-- and no dependent client typing changes.
create or replace function public.card_owner_count(p_card_id uuid)
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select count(distinct collection_id)::integer
  from (
    select collection_id
      from public.user_collection_cards
     where pokemon_card_image_id = p_card_id
       and quantity > 0
    union
    select collection_id
      from public.user_graded_cards
     where pokemon_card_image_id = p_card_id
       and quantity > 0
  ) holders;
$$;

comment on function public.card_owner_count(uuid) is
  'Count of distinct COLLECTIONS (personal collections and shared binders alike) holding >=1 copy of a card, raw or graded. Changed from distinct users by 20261034000000 — a shared binder is one holder however many members it has, and one user''s personal collection plus their binder are two. SECURITY DEFINER over owner-scoped tables; returns an aggregate only, never rows or user ids.';

revoke execute on function public.card_owner_count(uuid) from public;
grant execute on function public.card_owner_count(uuid)
  to anon, authenticated, service_role;

-- ===========================================================================
-- 10. Seed membership for every existing collection
-- ===========================================================================
-- Idempotent. After the wipe (20261033000000) this is one owner row per user;
-- on a database where the wipe was skipped it backfills whatever exists.
insert into public.collection_members (collection_id, user_id, role, is_favorite)
select id, user_id, 'owner', is_default
  from public.user_collections
on conflict (collection_id, user_id) do nothing;

-- ===========================================================================
-- 11. RLS on the new tables
-- ===========================================================================
--
-- Note this migration does NOT touch the existing owner-only policies on
-- user_collections / user_collection_cards / user_graded_cards /
-- user_collection_card_lots — M3 (20261036000000) replaces those. Until then
-- the app behaves exactly as before.

-- collection_members: a member sees their own rows; an owner sees the whole
-- roster of their collections. INSERT/DELETE are deliberately absent — they go
-- through SECURITY DEFINER RPCs (accept_invite, revoke_collaborator,
-- accept_ownership_transfer) so joining/leaving always runs the cap and
-- personal-collection guards.
create policy collection_members_select on public.collection_members
  for select to authenticated
  using (
    user_id = (select auth.uid())
    or public.is_collection_owner(collection_id)
  );

create policy collection_members_update_own on public.collection_members
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- collection_invites: only the binder owner can see who has been invited. The
-- invitee reads nothing — they hold the token, which accept_invite() resolves
-- under SECURITY DEFINER. No write policy: creation/revocation is the invite
-- Edge Function (service role), acceptance is accept_invite().
create policy collection_invites_select_owner on public.collection_invites
  for select to authenticated
  using (public.is_collection_owner(collection_id));

-- collection_ownership_transfers: both parties can watch the handover. Writes
-- go through the transfer RPCs.
create policy collection_ownership_transfers_select on public.collection_ownership_transfers
  for select to authenticated
  using (
    from_user = (select auth.uid())
    or to_user = (select auth.uid())
  );

commit;
