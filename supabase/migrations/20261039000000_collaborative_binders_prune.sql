-- ---------------------------------------------------------------------------
-- Collaborative Binders M6 — retention + the ownership-transfer expiry sweep.
-- ---------------------------------------------------------------------------
--
-- Three nightly jobs, all pure SQL:
--
--   * prune_collection_invites()               — settled/expired invites
--   * prune_collection_invite_throttle()       — spent rate-limit windows
--   * expire_collection_ownership_transfers()  — stale pending handovers
--
-- The first two are retention (three of the feature's five tables grow without
-- a natural ceiling: an invite per send, a throttle row per window). The third
-- is not retention at all — it is the only thing that ever writes the
-- 'expired' status the M1 CHECK allows. Without it a pending transfer whose
-- expires_at has passed stays 'pending' forever, and because
-- collection_ownership_transfers_one_pending is a partial unique index over
-- exactly `status = 'pending'`, that single dead row would permanently block
-- the owner from ever offering the binder to anyone else.
-- accept_ownership_transfer() refuses an expired offer on its own, so the
-- sweep is about unblocking the index, not about safety.
--
-- Invariant #3: pg_cron only. These are pure-SQL functions, so the jobs call
-- them with a plain `select public.fn()` — private.cron_post() is for jobs
-- that need an HTTP call into an Edge Function, which none of these do. Same
-- shape as prune-feedback-submission-throttle (20261032000000).
--
-- Invariant #9: all three are SECURITY DEFINER (they write tables with no
-- authenticated write policy at all) and none is a client surface, so each
-- gets the full `revoke ... from public, anon, authenticated` plus a
-- service_role grant. This project's ALTER DEFAULT PRIVILEGES
-- (20260717000000) hands EXECUTE to anon and authenticated on every new
-- function, so the revoke is what actually closes them.
--
-- Each returns the row count it touched, matching
-- prune_feedback_submission_throttle() — a prune that reports nothing is a
-- prune nobody can tell has stopped working.
-- ---------------------------------------------------------------------------

begin;

-- ===========================================================================
-- 1. prune_collection_invites()
-- ===========================================================================
--
-- Two retention rules, because the two populations mean different things:
--
--   * accepted / revoked — settled history. 30 days is enough to answer "who
--     did I invite last month and what happened", after which the answer lives
--     in collection_members (for the accepted ones) anyway.
--   * pending past expiry — dead. Kept for one extra day past expires_at so a
--     user clicking a link that expired an hour ago still gets accept_invite()'s
--     honest "not valid or has expired" (ZB050) rather than the identical error
--     for a token that never existed. After that the row is noise.
--
-- Note DELETE does not return disk to the OS without a VACUUM FULL (see the
-- disk row in CLAUDE.md). These tables are small and autovacuum reuses the
-- space in place, which is the right trade here — the point is bounding the
-- live set, not reclaiming bytes.
create or replace function public.prune_collection_invites()
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_deleted bigint;
begin
  delete from public.collection_invites
   where (status in ('accepted', 'revoked') and created_at < now() - interval '30 days')
      or (status = 'pending' and expires_at < now() - interval '1 day');

  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$$;

comment on function public.prune_collection_invites() is
  'Nightly retention for collection_invites: drops settled (accepted/revoked) rows older than 30 days and pending rows more than a day past expires_at. The extra day keeps a just-expired link producing accept_invite()''s ZB050 "expired" rather than a bare "not found". Returns the row count deleted.';

revoke execute on function public.prune_collection_invites()
  from public, anon, authenticated;
grant execute on function public.prune_collection_invites() to service_role;

-- ===========================================================================
-- 2. prune_collection_invite_throttle()
-- ===========================================================================
--
-- consume_collection_invite() (M1) buckets into 60-minute windows by default,
-- so anything older than 24 hours is spent. Sibling of
-- prune_feedback_submission_throttle(); the retention is shorter (24 h vs 7 d)
-- because these counters carry no forensic value the invite rows themselves
-- do not already carry.
create or replace function public.prune_collection_invite_throttle()
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_deleted bigint;
begin
  delete from public.collection_invite_throttle
   where window_start < now() - interval '24 hours';

  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$$;

comment on function public.prune_collection_invite_throttle() is
  'Nightly retention for collection_invite_throttle: drops fixed-window counters older than 24 hours (consume_collection_invite() windows are 60 minutes, so those are long spent). Returns the row count deleted.';

revoke execute on function public.prune_collection_invite_throttle()
  from public, anon, authenticated;
grant execute on function public.prune_collection_invite_throttle() to service_role;

-- ===========================================================================
-- 3. expire_collection_ownership_transfers()
-- ===========================================================================
--
-- Flips, never deletes. The row is the paper trail of an offer that was made
-- and lapsed, and both parties can still read it through
-- collection_ownership_transfers_select (M1) — which is the point: "you never
-- answered" is information the offering owner should be able to see. Only the
-- 'pending' status is load-bearing (it is what the partial unique index keys
-- on), so moving it off 'pending' is the whole job.
create or replace function public.expire_collection_ownership_transfers()
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_updated bigint;
begin
  update public.collection_ownership_transfers
     set status = 'expired',
         resolved_at = now()
   where status = 'pending'
     and expires_at < now();

  get diagnostics v_updated = row_count;
  return v_updated;
end;
$$;

comment on function public.expire_collection_ownership_transfers() is
  'Nightly sweep flipping lapsed pending binder handovers to ''expired''. The ONLY writer of that status. Rows are kept, not deleted — both parties can still see the lapsed offer — but they must leave ''pending'' or collection_ownership_transfers_one_pending would block the owner from ever offering the binder again. Returns the row count updated.';

revoke execute on function public.expire_collection_ownership_transfers()
  from public, anon, authenticated;
grant execute on function public.expire_collection_ownership_transfers() to service_role;

-- ===========================================================================
-- 4. pg_cron schedules
-- ===========================================================================
--
-- cron.schedule() upserts by jobname, so re-running this migration is safe.
--
-- Minutes are staggered rather than shared: 04:00 UTC already belongs to
-- prune-cron-job-run-details (20260512020000) and 03:20 / 03:35 to the sold
-- comp and search prunes, so these take free slots on either side. pg_cron
-- would happily run two jobs in the same minute; spreading them is the
-- repo-wide habit, and it keeps the daily maintenance window legible in
-- cron.job_run_details.

select cron.schedule(
  'prune-collection-invites',
  '10 4 * * *',
  $$ select public.prune_collection_invites() $$
);

select cron.schedule(
  'prune-collection-invite-throttle',
  '30 4 * * *',
  $$ select public.prune_collection_invite_throttle() $$
);

-- Earliest of the three: the transfer sweep unblocks a UI affordance (the
-- owner's ability to re-offer a binder), so it runs before the two retention
-- jobs rather than after them.
select cron.schedule(
  'expire-collection-ownership-transfers',
  '0 3 * * *',
  $$ select public.expire_collection_ownership_transfers() $$
);

-- ===========================================================================
-- 5. Doc fix: M1's table comments name a migration that does not exist
-- ===========================================================================
--
-- collection_invites and collection_ownership_transfers were commented in M1
-- (20261034000000) as being pruned/expired by "20261040000000". That file was
-- never written — this one (20261039000000) is where those jobs landed.
-- Restated verbatim apart from the file number so a reader chasing the
-- reference finds it.
comment on table public.collection_invites is
  'Pending/settled email invitations to collaborate on a binder. Rows are written by the invite Edge Function (service role) and settled by accept_invite(); there is no authenticated write policy. Pruned by prune_collection_invites() (20261039000000).';

comment on table public.collection_ownership_transfers is
  'Two-step binder ownership handover: the owner initiates, the recipient accepts (accept_ownership_transfer) or rejects. At most one pending row per binder. Expired rows are flipped to ''expired'' by a nightly cron (20261039000000).';

commit;
