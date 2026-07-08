-- Retire the legacy pokemon-card-images-ingest-daily pg_cron job.
--
-- This job predates migrations entirely (created directly against the
-- project, never via cron.schedule() in a migration file — see CLAUDE.md's
-- pg_cron Schedules table). It called pokemon-card-images-ingest directly
-- via net.http_post at 06:00 UTC, bypassing the orchestrator
-- (tcgcsv-catalog-scheduled-ingest) entirely, as a mop-up while the
-- 2026-07-06 burst schedule (20260706203718_catalog_ingest_burst_schedule.sql)
-- proved itself out. The burst schedule + tail fire has now run cleanly for
-- over a week (ingest_run_log shows ok=true rows with items_failed=0 across
-- every 00:20/00:35/00:50/01:05 + 06:20/06:35/06:50/07:05 UTC window since
-- 2026-07-06), so the mop-up job is no longer needed and is retired here.
do $$
begin
  if exists (select 1 from cron.job where jobname = 'pokemon-card-images-ingest-daily') then
    perform cron.unschedule('pokemon-card-images-ingest-daily');
  end if;
end;
$$;
