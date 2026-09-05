-- ---------------------------------------------------------------------------
-- Collaborative Binders M4 — per-tier collection cap + create_binder().
-- ---------------------------------------------------------------------------
--
-- Server-side enforcement of how many binders a tier may hold, in the same
-- shape as the alert cap (alert_subscription_cap_for_tier() +
-- alert_subscriptions_enforce_cap, 20260807000000): an immutable
-- cap-for-tier function, a BEFORE INSERT trigger that raises with an
-- actionable message, and a frontend mirror that is UX only.
--
-- COUNTING CONTRACT — read this before changing either side:
--   * The personal collection (is_default) is NOT capped and NOT counted. Every
--     user has exactly one, it cannot be deleted, and it is created implicitly
--     by collection_adjust_quantity()'s get-or-create path — capping it would
--     turn "add your first card" into a billing error.
--   * ARCHIVED binders are NOT counted. Archival exists so a downgrade parks
--     binders read-only instead of deleting them; counting them would leave a
--     downgraded user permanently unable to create anything.
--   * So the effective limit is N ACTIVE binders, and a free user's total row
--     count in user_collections is N + 1 (their personal collection).
--     listing-admin/src/tierConfig.ts's COLLECTION_CAP_BY_TIER carries the same
--     numbers (free 5 / paid 10) but its doc-comment describes them as "total
--     active collections including personal" — off by the personal collection
--     from what is enforced here. The mirror is UX-only and erring strict is
--     harmless (it disables the create button one binder early, it can never
--     let a capped insert through), but the two descriptions should be
--     reconciled in the frontend milestone.
--
-- The cap is the OWNER's, resolved from the CALLING user's tier. Every path
-- that inserts a non-default collection today is a caller acting for
-- themselves (create_binder() below), so caller == owner. A future service-role
-- insert on someone's behalf would be measured against 'free' (current_user_tier()
-- has no session), which is fail-closed and consistent with MVP-03 rule 3.
--
-- Not enforced here, and deliberately so: PRIVATE_BINDER_CAP_BY_TIER and
-- COLLABORATOR_CAP_BY_TIER in tierConfig.ts both claim to be "server-enforced by
-- the same trigger". They are not, yet — a private-binder sub-cap needs the
-- visibility-change path (an UPDATE) as well as INSERT, and the collaborator cap
-- belongs with the invite/accept RPCs where the max-member-tier rule can be
-- evaluated. Both should land with those milestones.
-- ---------------------------------------------------------------------------

begin;

-- ===========================================================================
-- 1. collection_cap_for_tier()
-- ===========================================================================
--
-- MUST stay in sync with COLLECTION_CAP_BY_TIER in
-- listing-admin/src/tierConfig.ts. Unknown tier falls to the free cap
-- (fail-closed, MVP-03 business rule 3) — same convention as normalizeTier().
create or replace function public.collection_cap_for_tier(p_tier text)
returns int
language sql
immutable
set search_path = public
as $$
  select case p_tier
    when 'free'             then 5
    when 'collector_pro'    then 10
    when 'seller_pro'       then 10
    when 'collector_seller' then 10
    when 'shop'             then 10
    else 5  -- fail-closed: unknown tier = free cap
  end;
$$;

comment on function public.collection_cap_for_tier(text) is
  'Maximum ACTIVE non-personal binders a tier may own (free 5 / paid 10). Mirrors COLLECTION_CAP_BY_TIER in listing-admin/src/tierConfig.ts — keep the numbers in sync. Unknown tier returns the free cap.';

-- Invariant #9: internal helper consulted by the cap trigger, not a PostgREST
-- endpoint. (Postgres grants EXECUTE to PUBLIC implicitly, and this project's
-- default privileges also grant it to anon/authenticated — 20260717000000 —
-- so the revoke is what actually closes it.)
revoke execute on function public.collection_cap_for_tier(text)
  from public, anon, authenticated;
grant execute on function public.collection_cap_for_tier(text) to service_role;

-- ===========================================================================
-- 2. enforce_collection_cap()
-- ===========================================================================
--
-- SECURITY DEFINER so it can call current_user_tier() (which reads
-- billing_subscriptions under its own DEFINER context) and count the owner's
-- collections without depending on the caller's RLS view of user_collections —
-- an under-count there would silently hand out extra binders.
create or replace function public.enforce_collection_cap()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_tier text;
  v_cap int;
  v_count int;
begin
  -- Personal collections are uncapped: exactly one per user, enforced by the
  -- user_collections_one_default_per_user partial unique index.
  if new.is_default then
    return new;
  end if;

  v_tier := (select public.current_user_tier());
  v_cap  := public.collection_cap_for_tier(v_tier);

  select count(*) into v_count
    from public.user_collections
   where user_id = new.user_id
     and is_default = false
     and archived_at is null;

  if v_count >= v_cap then
    raise exception 'Collection cap reached for tier % (cap = %)', v_tier, v_cap
      using errcode = 'ZB020';
  end if;

  return new;
end;
$$;

comment on function public.enforce_collection_cap() is
  'BEFORE INSERT on user_collections: refuses a new binder once the owner already holds collection_cap_for_tier() ACTIVE (archived_at is null) non-default collections. Personal collections bypass the cap entirely.';

revoke execute on function public.enforce_collection_cap()
  from public, anon, authenticated;

drop trigger if exists trg_enforce_collection_cap on public.user_collections;
create trigger trg_enforce_collection_cap
  before insert on public.user_collections
  for each row execute function public.enforce_collection_cap();

-- ===========================================================================
-- 3. create_binder()
-- ===========================================================================
--
-- SECURITY INVOKER on purpose: the insert must run under the caller's own RLS
-- so user_collections_insert (M3) and the cap trigger above both apply. A
-- DEFINER version would bypass the policy and become a way to create a
-- collection owned by anyone.
--
-- The owner's collection_members row is written by
-- seed_collection_owner_member() (M1's AFTER INSERT trigger), not here — same
-- reasoning as that trigger's header: the personal collection is also created
-- by collection_adjust_quantity()'s get-or-create path, so membership seeding
-- cannot live in any one RPC.
--
-- share_token: 32 hex characters from gen_random_uuid(), i.e. 122 bits of
-- pg_strong_random entropy, URL-safe by construction. Deliberately NOT
-- `encode(gen_random_bytes(24), 'base64url')`: the 'base64url' encoding only
-- exists in PostgreSQL 18 (this project runs 15) and gen_random_bytes() lives
-- in pgcrypto, which would not resolve under this function's
-- `set search_path = public`. gen_random_uuid() is in pg_catalog and always
-- resolves. A future token-rotation RPC must reuse this same expression.
create or replace function public.create_binder(
  p_name text,
  p_visibility text default 'private'
)
returns uuid
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_id uuid;
begin
  if (select auth.uid()) is null then
    raise exception 'Not authenticated' using errcode = 'ZB021';
  end if;
  if p_visibility is null or p_visibility not in ('public', 'private') then
    raise exception 'visibility must be public or private' using errcode = 'ZB022';
  end if;
  if p_name is null or btrim(p_name) = '' then
    raise exception 'Binder name cannot be blank' using errcode = 'ZB023';
  end if;

  insert into public.user_collections (user_id, name, is_default, visibility, share_token)
  values (
    (select auth.uid()),
    btrim(p_name),
    false,  -- never a personal collection
    p_visibility,
    replace(gen_random_uuid()::text, '-', '')
  )
  returning id into v_id;

  return v_id;
end;
$$;

comment on function public.create_binder(text, text) is
  'Creates a shared binder (is_default = false) owned by the caller and returns its id. SECURITY INVOKER so the user_collections_insert policy and the enforce_collection_cap() trigger both apply; the owner''s collection_members row is seeded by seed_collection_owner_member().';

revoke execute on function public.create_binder(text, text) from public, anon;
grant execute on function public.create_binder(text, text)
  to authenticated, service_role;

commit;
