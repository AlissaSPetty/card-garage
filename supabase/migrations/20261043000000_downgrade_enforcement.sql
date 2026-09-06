-- ---------------------------------------------------------------------------
-- Collaborative Binders §7 — downgrade enforcement.
-- ---------------------------------------------------------------------------
--
-- The cap triggers shipped so far (20261037000000 total binders,
-- 20261041000000 private binders + collaborators, 20260807000000 alerts) are
-- all BEFORE INSERT. They stop a user going OVER a cap; none of them can bring
-- a user back UNDER one after their tier drops, because a downgrade is a write
-- to billing_subscriptions, not to the capped tables. This file is that
-- complementary cleanup pass:
--
--   * preview_downgrade_effects(uuid) — read-only dry run. Powers the
--     /collection countdown banner. Measured against the FREE caps (the
--     destination of a downgrade), NOT the caller's current caps — a paid
--     user asking "what happens if I lose this plan" gets an answer, which is
--     the whole point of the banner.
--   * enforce_downgrade_for_user(uuid) — the pass itself. Measured against the
--     user's CURRENT tier, so it can only ever bring data back inside caps the
--     user is genuinely outside of. Called by stripe-webhook on a downgrade
--     event and by the nightly catch-all below.
--   * enforce_downgrade_catchall() — pg_cron 03:30 UTC, for the deliveries the
--     webhook missed.
--
-- FOUR THINGS A LATER CHANGE WOULD OTHERWISE UNDO
--
-- 1. ENFORCEMENT IS TIER-DRIVEN, NOT HARDCODED TO THE FREE NUMBERS. It reads
--    collection_cap_for_tier() / private_binder_cap_for_tier() /
--    alert_subscription_cap_for_tier() for the user's CURRENT tier. That makes
--    the function safe to call unconditionally (a still-paid user is inside
--    their caps, so it is a no-op), idempotent (a second run finds nothing
--    left over), and impossible to drift from the cap functions the INSERT
--    triggers already use. A version hardcoding 5/1/1/0 would archive a paying
--    customer's binders the moment a `past_due` blip called it.
--
-- 2. THE COLLABORATOR CAP IS THE *EFFECTIVE* ONE, not a bare "> 1".
--    effective_collaborator_cap() (20261041000000) returns -1 (unlimited) when
--    ANY member of the binder is paid — "one paid member unlocks the paid cap
--    for everyone". Archiving a binder that a paid collaborator is entitled to
--    would contradict the rule the INSERT trigger enforces and would take the
--    binder away from someone whose plan is current.
--
-- 3. ORDER: collaborator-cap archive -> total-cap archive -> private flip ->
--    alert trim. Deliberately NOT the order the §7 brief sketched (total,
--    private, alerts, collaborator). Doing the collaborator archive last meant
--    a binder could be flipped public in step 2 and then archived in step 4 —
--    two visible changes for one outcome — and made the preview double-count
--    it. Running both archive passes first means the private flip only ever
--    considers binders that survive, and the preview's four numbers are
--    disjoint.
--
-- 4. ARCHIVE, NEVER DELETE, AND NEVER KICK. A binder over the collaborator cap
--    is archived whole; its collaborators are left in place. Archival is
--    reversible (unarchive_binder(), which re-checks the cap) and the data
--    stays readable; removing a member is neither. The ONE destructive step is
--    the alert trim, which is why the catch-all is scoped as narrowly as it is
--    (see its header).
--
-- KNOWN LIMIT, recorded rather than papered over: billing_subscriptions does
-- not store Stripe's `cancel_at_period_end`, so nothing here (or in the
-- banner) can distinguish "renews on the 19th" from "lapses on the 19th". The
-- banner's copy is conditional for exactly that reason. Storing that flag is
-- the follow-up that would let the countdown be assertive.
-- ---------------------------------------------------------------------------

begin;

-- ===========================================================================
-- 1. downgrade_preview composite type
-- ===========================================================================
--
-- A composite (rather than a one-row TABLE) so PostgREST hands the client a
-- single JSON object — `supabase.rpc(...)` then returns the shape the banner
-- destructures, with no `[0]` indexing that silently yields undefined when the
-- function is changed to return zero rows.
--
-- Guarded creation: `create type` has no IF NOT EXISTS, and dropping it would
-- need a CASCADE that takes the function with it.
do $$
begin
  create type public.downgrade_preview as (
    binders_to_archive      int,
    private_to_flip         int,
    alerts_to_delete        int,
    binders_over_collab_cap int
  );
exception
  when duplicate_object then null;
end;
$$;

comment on type public.downgrade_preview is
  'Return shape of preview_downgrade_effects(): the four disjoint counts a drop to the free tier would produce. binders_to_archive counts the TOTAL-cap overflow only — binders_over_collab_cap is counted separately and the two never overlap.';

-- ===========================================================================
-- 2. preview_downgrade_effects()
-- ===========================================================================
--
-- Read-only. Mirrors enforce_downgrade_for_user()'s passes in the same order,
-- but against the FREE caps, because the question it answers is "what would I
-- lose if this plan ended" — asked by someone who still has the plan.
--
-- SECURITY DEFINER so the counts are the true ones rather than whatever the
-- caller's RLS view of user_collections / collection_members happens to be; an
-- under-count here would understate the warning, which is the failure mode
-- that matters.
--
-- CALLER SCOPE (deliberate hardening, and a departure from the §7 brief, which
-- proposed letting any JWT preview any uid): these counts describe how many
-- binders and alerts someone holds. That is not a fact one user should be able
-- to read about another, and nothing in the product needs it — the banner asks
-- about the signed-in user. Operators may still preview anyone (support), and
-- a NULL auth.uid() — service_role, cron — is unrestricted.
create or replace function public.preview_downgrade_effects(p_user_id uuid)
returns public.downgrade_preview
language plpgsql
-- Deliberately left VOLATILE (the default) even though the body only reads:
-- it calls effective_collaborator_cap(), which is a plpgsql SECURITY DEFINER
-- function and therefore volatile itself. Marking this STABLE would be a claim
-- about a callee this file does not own.
security definer
set search_path = public
as $$
declare
  v_caller       uuid := (select auth.uid());
  v_cap_total    int  := public.collection_cap_for_tier('free');
  v_cap_private  int  := public.private_binder_cap_for_tier('free');
  v_cap_alerts   int  := public.alert_subscription_cap_for_tier('free');
  -- Initialised rather than left NULL: a NULL composite has no fields to
  -- assign into, and the four counts are genuinely zero until measured.
  v_out          public.downgrade_preview := row(0, 0, 0, 0)::public.downgrade_preview;
begin
  if p_user_id is null then
    raise exception 'p_user_id is required' using errcode = 'ZB072';
  end if;

  if v_caller is not null
     and v_caller <> p_user_id
     and not exists (
       select 1 from public.profiles p where p.id = v_caller and p.is_operator
     )
  then
    raise exception 'You may only preview your own plan changes'
      using errcode = 'ZB072';
  end if;

  with active as (
    select uc.id, uc.visibility, uc.last_activity_at
      from public.user_collections uc
     where uc.user_id = p_user_id
       and uc.is_default = false
       and uc.archived_at is null
  ),
  -- Pass 1: binders whose collaborator count exceeds the binder's EFFECTIVE
  -- cap. -1 (a paid member somewhere in the binder) is unlimited and never
  -- over.
  collab_over as (
    select a.id
      from active a
     where public.effective_collaborator_cap(a.id) <> -1
       and (
         select count(*)
           from public.collection_members cm
          where cm.collection_id = a.id
            and cm.role = 'collaborator'
       ) > public.effective_collaborator_cap(a.id)
  ),
  -- Pass 2 operates on what pass 1 leaves behind, so the two counts are
  -- disjoint and the banner can list them as separate effects.
  remaining as (
    select a.* from active a
     where not exists (select 1 from collab_over c where c.id = a.id)
  ),
  ranked as (
    select r.*,
           row_number() over (order by r.last_activity_at asc, r.id asc) as rn,
           count(*) over () as total
      from remaining r
  ),
  -- Least-recently-active are the ones archived, so survivors are the tail.
  survivors as (
    select * from ranked
     where rn > greatest(0, total - v_cap_total)
  )
  select
    greatest(0, (select count(*) from remaining) - v_cap_total)::int,
    (case
      when v_cap_private < 0 then 0
      else greatest(
        0,
        (select count(*) from survivors s where s.visibility = 'private') - v_cap_private
      )
    end)::int,
    (case
      when v_cap_alerts <= 0 then
        (select count(*) from public.alert_subscriptions al where al.user_id = p_user_id)
      else greatest(
        0,
        (select count(*) from public.alert_subscriptions al where al.user_id = p_user_id)
          - v_cap_alerts
      )
    end)::int,
    (select count(*) from collab_over)::int
  into
    v_out.binders_to_archive,
    v_out.private_to_flip,
    v_out.alerts_to_delete,
    v_out.binders_over_collab_cap;

  return v_out;
end;
$$;

comment on function public.preview_downgrade_effects(uuid) is
  'Read-only dry run of enforce_downgrade_for_user() measured against the FREE caps: what a drop to the free tier would archive, flip public and delete for this user. Powers the /collection countdown banner. Callers may only preview their own uid unless they are an operator (or service_role/cron, where auth.uid() is null).';

-- Client surface with its own auth check inside the body — the invariant-#9
-- exception, same shape as current_user_tier() / review_sold_comp().
revoke execute on function public.preview_downgrade_effects(uuid)
  from public, anon;
grant execute on function public.preview_downgrade_effects(uuid)
  to authenticated, service_role;

-- ===========================================================================
-- 3. enforce_downgrade_for_user()
-- ===========================================================================
--
-- Brings one user's data back inside the caps of the tier they are CURRENTLY
-- on. Safe to call unconditionally and safe to call twice — see note 1 in the
-- file header.
--
-- Operator bypass mirrors alert_subscriptions_enforce_cap() (20260807000000):
-- a DIRECT profiles row check, never is_operator(). Inside a SECURITY DEFINER
-- body current_user is the function owner, so is_operator()'s role fallback
-- would wave every user through — the 20260721000000 review_sold_comp lesson.
create or replace function public.enforce_downgrade_for_user(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_tier        text;
  v_cap_total   int;
  v_cap_private int;
  v_cap_alerts  int;
  v_excess      int;
begin
  if p_user_id is null then
    return;
  end if;

  if exists (
    select 1 from public.profiles p where p.id = p_user_id and p.is_operator
  ) then
    return;
  end if;

  v_tier := coalesce(
    (select bs.tier::text
       from public.billing_subscriptions bs
      where bs.user_id = p_user_id),
    'free'
  );
  v_cap_total   := public.collection_cap_for_tier(v_tier);
  v_cap_private := public.private_binder_cap_for_tier(v_tier);
  v_cap_alerts  := public.alert_subscription_cap_for_tier(v_tier);

  -- Step 1 — archive binders over the EFFECTIVE collaborator cap ------------
  --
  -- The whole binder is archived; nobody is removed from it. The owner can
  -- upgrade (or a member can) and unarchive_binder() will let it back.
  update public.user_collections uc
     set archived_at = now(),
         updated_at  = now()
   where uc.user_id = p_user_id
     and uc.is_default = false
     and uc.archived_at is null
     and public.effective_collaborator_cap(uc.id) <> -1
     and (
       select count(*)
         from public.collection_members cm
        where cm.collection_id = uc.id
          and cm.role = 'collaborator'
     ) > public.effective_collaborator_cap(uc.id);

  -- Step 2 — archive the overflow past the total binder cap -----------------
  --
  -- Least-recently-active first (last_activity_at is maintained by
  -- touch_collection_activity()), so the binder someone actually uses is the
  -- one they keep. `id` breaks ties so two runs pick the same rows.
  select greatest(0, count(*) - v_cap_total)
    into v_excess
    from public.user_collections
   where user_id = p_user_id
     and is_default = false
     and archived_at is null;

  if v_excess > 0 then
    update public.user_collections
       set archived_at = now(),
           updated_at  = now()
     where id in (
       select id
         from public.user_collections
        where user_id = p_user_id
          and is_default = false
          and archived_at is null
        order by last_activity_at asc nulls first, id asc
        limit v_excess
     );
  end if;

  -- Step 3 — flip the private overflow to public ----------------------------
  --
  -- Among the binders that survived both archive passes, keep the most
  -- recently active `v_cap_private` private and make the rest public. OFFSET
  -- takes the cap directly so this cannot drift from
  -- private_binder_cap_for_tier(). Public is the softer landing: the binder
  -- stays writable by its members, it is only no longer members-only.
  --
  -- This UPDATE passes trg_enforce_private_binder_cap harmlessly — that
  -- trigger returns early whenever NEW.visibility <> 'private'.
  if v_cap_private >= 0 then
    update public.user_collections
       set visibility = 'public',
           updated_at = now()
     where id in (
       select id
         from public.user_collections
        where user_id = p_user_id
          and is_default = false
          and archived_at is null
          and visibility = 'private'
        order by last_activity_at desc nulls last, id asc
        offset v_cap_private
     );
  end if;

  -- Step 4 — trim alert subscriptions to the tier cap -----------------------
  --
  -- The one irreversible step in this function (there is no UPDATE policy on
  -- alert_subscriptions and no archive column — the table's own edit flow is
  -- delete-then-add). At the free cap of 0 that is every row; on a paid-to-
  -- cheaper-paid move it is the newest rows past the cap, keeping the
  -- longest-standing alerts, which are the ones a user is least likely to be
  -- able to reconstruct from memory.
  if v_cap_alerts <= 0 then
    delete from public.alert_subscriptions where user_id = p_user_id;
  else
    delete from public.alert_subscriptions
     where id in (
       select id
         from public.alert_subscriptions
        where user_id = p_user_id
        order by created_at asc, id asc
        offset v_cap_alerts
     );
  end if;
end;
$$;

comment on function public.enforce_downgrade_for_user(uuid) is
  'Brings one user''s binders, binder visibility and alert subscriptions back inside the caps of their CURRENT tier: archives binders over the effective collaborator cap, archives the least-recently-active overflow past the total binder cap, flips the private overflow to public, then trims alerts to the tier cap. Idempotent and a no-op for a user already inside their caps, so it is safe to call on any billing event. Operators are skipped. Called by stripe-webhook and enforce_downgrade_catchall().';

-- NOT granted to authenticated: the callers are the webhook and pg_cron, never
-- a user. (Invariant #9 — and this project's default privileges hand EXECUTE
-- to anon/authenticated on every new function, so the revoke is what closes
-- it.)
revoke execute on function public.enforce_downgrade_for_user(uuid)
  from public, anon, authenticated;
grant execute on function public.enforce_downgrade_for_user(uuid) to service_role;

-- ===========================================================================
-- 4. enforce_downgrade_catchall()
-- ===========================================================================
--
-- Nightly safety net for a webhook delivery that never arrived (Stripe gives
-- up after its retry window) or that failed permanently.
--
-- SCOPE — the narrow WHERE clause is load-bearing, not incidental:
--   * `had_paid_subscription` (20260804000000) is required. Free-tier alerts
--     created before MVP-03's cap change are GRANDFATHERED — the cap is a
--     BEFORE INSERT trigger that blocks new rows and the dispatcher still
--     honours old ones. A sweep over every `tier = 'free'` row would delete
--     those, which is not downgrade enforcement, it is data loss for people
--     who never had a plan to lose.
--   * A paid-tier row with status canceled/past_due is included so a lapsed
--     subscription that never got its `deleted` event is still caught. It is
--     harmless: enforce_downgrade_for_user() measures against that row's
--     still-paid tier, so nothing happens until the tier actually drops.
--
-- The loop is per user rather than one set-based statement because
-- enforce_downgrade_for_user() is four ordered statements whose inputs depend
-- on the previous one's output. The population is bounded by "people who once
-- paid and no longer do", which is small.
create or replace function public.enforce_downgrade_catchall()
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  v_users bigint := 0;
  r record;
begin
  for r in
    select bs.user_id
      from public.billing_subscriptions bs
     where bs.had_paid_subscription
       and (
         bs.tier = 'free'
         or bs.status in ('canceled', 'past_due')
       )
  loop
    perform public.enforce_downgrade_for_user(r.user_id);
    v_users := v_users + 1;
  end loop;

  return v_users;
end;
$$;

comment on function public.enforce_downgrade_catchall() is
  'Nightly catch-all: runs enforce_downgrade_for_user() for every user who once had a paid subscription and is now on the free tier (or whose subscription is canceled/past_due). Scoped by had_paid_subscription so never-paid users with grandfathered free-tier alerts are not swept. Returns the number of users visited — a sweep that reports nothing is a sweep nobody can tell has stopped working.';

revoke execute on function public.enforce_downgrade_catchall()
  from public, anon, authenticated;
grant execute on function public.enforce_downgrade_catchall() to service_role;

-- ===========================================================================
-- 5. pg_cron schedule
-- ===========================================================================
--
-- Invariant #3: pg_cron only. Pure SQL, so a plain `select public.fn()` —
-- private.cron_post() is for jobs that need an HTTP call into an Edge
-- Function, which this does not. Same shape as the three collaborative-binder
-- prunes in 20261039000000.
--
-- 03:30 UTC: after expire-collection-ownership-transfers (03:00) and clear of
-- the sold-comp (03:20) and search (03:35) prunes. cron.schedule() upserts by
-- jobname, so re-running this migration is safe.
select cron.schedule(
  'downgrade-catchall',
  '30 3 * * *',
  $$ select public.enforce_downgrade_catchall() $$
);

-- ===========================================================================
-- 6. Error codes
-- ===========================================================================
--
-- ZB072 — preview_downgrade_effects() called for someone else's uid (or with a
--         null uid). Added to BINDER_ERROR_CODES in
--         listing-admin/src/useBinder.ts.

commit;
