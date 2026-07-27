-- ---------------------------------------------------------------------------
-- Skip the weekly REINDEX automatically when the database is too full for it.
--
-- Why: `reindex table concurrently` (20260912000000, Sundays 08:11/08:31/08:51
-- UTC) rebuilds each index into NEW files before dropping the old ones, and
-- WAL-logs the whole rebuild. Peak extra space is roughly the size of the
-- table's existing indexes — 64 MB for market_rss_active_observations alone —
-- on top of a WAL burst. That is the exact profile of the 2026-07-24 outage.
--
-- The handoff's instruction was manual: "if disk is tight going into a
-- Saturday, disable it for the week." That only works if a human remembers, on
-- a Saturday, while the failure mode is a Sunday morning outage. This encodes
-- the same rule as a preflight job.
--
-- Mechanism: REINDEX CONCURRENTLY cannot run inside a transaction block, so it
-- cannot be wrapped in a guard function — the reindex jobs must stay
-- single-statement cron jobs. Instead a preflight job at 07:41 UTC (30 minutes
-- ahead of the first rebuild) flips `active` on the three jobs via
-- cron.alter_job(). Deactivated jobs stay scheduled and visible in cron.job;
-- they simply do not fire.
--
-- Self-healing in both directions: the same function re-enables the jobs the
-- first Sunday the database is back under the threshold, so a tight week
-- costs one skipped rebuild rather than permanently disabled bloat control.
--
-- Threshold: 120 MB free against the free tier's 500 MB database limit. Sized
-- off the largest single-table index set the rebuild has to duplicate (64 MB
-- today) plus room for the WAL burst and the day's normal ingest growth. Both
-- numbers are parameters, not literals in the body, so the tier limit can be
-- raised without a code change.
--
-- Visibility: run_data_health_digest() reports reindex_jobs_active and WARNs
-- when the guard has parked the jobs (20260925010000) — a silently disabled
-- maintenance job is how index bloat comes back unnoticed.
-- ---------------------------------------------------------------------------

create or replace function public.guard_weekly_reindex(
  p_db_limit_bytes bigint default 500 * 1024 * 1024,
  p_min_free_bytes bigint default 120 * 1024 * 1024
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_jobs    text[] := array[
    'reindex-snapshots-indexes',
    'reindex-rss-obs-indexes',
    'reindex-graded-sold-indexes'
  ];
  v_size    bigint;
  v_free    bigint;
  v_enable  boolean;
  v_changed int := 0;
  v_rec     record;
begin
  v_size   := pg_database_size(current_database());
  v_free   := p_db_limit_bytes - v_size;
  v_enable := v_free >= p_min_free_bytes;

  for v_rec in
    select jobid, jobname, active from cron.job where jobname = any(v_jobs)
  loop
    if v_rec.active is distinct from v_enable then
      perform cron.alter_job(v_rec.jobid, active := v_enable);
      v_changed := v_changed + 1;
    end if;
  end loop;

  if not v_enable then
    raise notice
      'guard_weekly_reindex: database at % bytes leaves % free (< %) — weekly REINDEX parked',
      v_size, v_free, p_min_free_bytes;
  end if;

  return jsonb_build_object(
    'db_size_bytes',   v_size,
    'free_bytes',      v_free,
    'min_free_bytes',  p_min_free_bytes,
    'reindex_enabled', v_enable,
    'jobs_changed',    v_changed
  );
end;
$$;

comment on function public.guard_weekly_reindex(bigint, bigint) is
  'Preflight for the Sunday REINDEX cron jobs (20260912000000): deactivates them '
  'when free database space is below p_min_free_bytes, reactivates them when it '
  'recovers. REINDEX CONCURRENTLY duplicates each index and WAL-logs the rebuild, '
  'which is unsafe near the tier disk limit.';

-- Invariant #9: internal cron-only function, not a client surface.
revoke execute on function public.guard_weekly_reindex(bigint, bigint)
  from public, anon, authenticated;
grant  execute on function public.guard_weekly_reindex(bigint, bigint) to service_role;

-- 07:41 UTC Sunday — 30 minutes ahead of the 08:11 rebuild, and clear of the
-- 01:xx-03:xx prune cluster. cron.schedule() upserts by jobname.
select cron.schedule(
  'guard-weekly-reindex',
  '41 7 * * 0',
  $$ select public.guard_weekly_reindex() $$
);

-- Evaluate once now so the current disk state is reflected immediately rather
-- than at the next Sunday preflight.
select public.guard_weekly_reindex();
