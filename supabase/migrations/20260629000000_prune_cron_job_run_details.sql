-- Prune pg_cron's built-in run history to 7 days.
-- Without this, cron.job_run_details grows unbounded and consumes significant disk.

SELECT cron.schedule(
  'cron-job-run-details-prune',
  '20 3 * * *',  -- daily at 03:20 UTC
  $$DELETE FROM cron.job_run_details WHERE start_time < NOW() - INTERVAL '7 days'$$
);
