-- Reduce market_comps_ingest_every_minute from every 1 minute to every 10 minutes.
--
-- The every-minute schedule was contributing to disk IO pressure:
-- each run writes to market_rss_cards and market_rss_active_observations.
-- At batch_size=1, 1440 runs/day only covers ~1440 cards — slower than the
-- weekly full backfill (job 10) anyway. 144 runs/day at the same batch size
-- is a 10x reduction in DB writes with no meaningful loss of coverage.
SELECT cron.alter_job(
  job_id   := (SELECT jobid FROM cron.job WHERE jobname = 'market_comps_ingest_every_minute'),
  schedule := '*/10 * * * *'
);
