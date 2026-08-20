-- 20261014000000_recalibrate_disk_guard_pro.sql
--
-- WHY
-- ---
-- guard_weekly_reindex() (20260925000000) modelled the project's disk ceiling as
-- the Supabase FREE tier's 500 MB database-size limit (p_db_limit_bytes default
-- 500 * 1024 * 1024) and parked the three Sunday REINDEX crons whenever
-- pg_database_size left < 120 MB "free" against that number.
--
-- The project has since moved to Supabase PRO with an 8 GB disk (confirmed
-- 2026-08-20: 0.80 GB used of 8 GB). Against the stale 500 MB constant the guard
-- computed ~6 MB free on a 494 MB database and DISABLED all three REINDEX jobs
-- (reindex-snapshots-indexes / -rss-obs-indexes / -graded-sold-indexes), so
-- index bloat accumulated with no reclaim path — measured 2026-08-20:
-- tcgplayer_price_snapshots carried 107 MB of index on 61 MB of heap, and
-- market_rss_active_observations 47 MB of index on 26 MB of heap (that table was
-- 22 MB total after a VACUUM FULL on 2026-07-30). None of this was real disk
-- pressure — it was the guard measuring against a limit the project no longer
-- has. The daily digest's `reindex_disabled` WARN (20261011000000) keys off the
-- job active-count, not a disk number, so it clears on its own once the jobs are
-- re-enabled here; no digest change is needed.
--
-- WHAT
-- ----
-- Recreate guard_weekly_reindex() with PRO-appropriate defaults:
--   * p_db_limit_bytes  500 MB -> 8 GB   (the provisioned Pro disk)
--   * p_min_free_bytes  120 MB -> 1 GB   (generous margin; REINDEX CONCURRENTLY
--     duplicates only the single largest index (~40 MB) + WAL, so 1 GB is ample,
--     and Supabase Pro auto-scales disk well before this floor would bind)
-- The cron `guard-weekly-reindex` (job 60) calls guard_weekly_reindex() with no
-- args, so updating the DEFAULTS is sufficient — no cron change. Body, grants and
-- invariant-#9 revoke are unchanged from 20260925000000.
--
-- NOTE (follow-up, intentionally NOT in this migration): much of the app's disk
-- austerity — snapshot retention thresholds (20260731000000), sub-99c snapshot
-- exclusion (20260913000000), observations slimming/9-day retention
-- (20260925020000), and the deal crawl throttled to ~1.75x (20261005000000) —
-- was justified by the 500 MB free-tier limit and can be revisited now that the
-- ceiling is 8 GB. Sub-99c exclusion stays worthwhile as hygiene regardless.
-- This migration deliberately fixes ONLY the guard that was actively parking
-- maintenance; the broader re-evaluation is a separate, reviewed change.

create or replace function public.guard_weekly_reindex(
  -- NB: cast the leading factor to bigint — `8 * 1024 * 1024 * 1024` overflows
  -- int4 (each literal is int4, multiplied before any bigint cast) = 22003.
  p_db_limit_bytes bigint default 8::bigint * 1024 * 1024 * 1024,
  p_min_free_bytes bigint default 1024::bigint * 1024 * 1024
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
  'which is unsafe near the disk limit. Defaults recalibrated to the Supabase Pro '
  '8 GB disk (1 GB free floor) in 20261014000000 — was the free tier''s 500 MB / '
  '120 MB, which parked all three jobs against a limit the project no longer has.';

-- Invariant #9: internal cron-only function, not a client surface.
revoke execute on function public.guard_weekly_reindex(bigint, bigint)
  from public, anon, authenticated;
grant  execute on function public.guard_weekly_reindex(bigint, bigint) to service_role;

-- Evaluate once now so the corrected disk state is reflected immediately: this
-- re-enables the three REINDEX jobs (jobs_changed should be 3).
select public.guard_weekly_reindex();
