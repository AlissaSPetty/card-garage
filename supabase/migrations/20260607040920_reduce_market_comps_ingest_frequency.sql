-- Reduce market_comps_ingest_every_minute from every 1 minute to every 10 minutes.
--
-- The every-minute schedule was contributing to disk IO pressure:
-- each run writes to market_rss_cards and market_rss_active_observations.
-- At batch_size=1, 1440 runs/day only covers ~1440 cards — slower than the
-- weekly full backfill (job 10) anyway. 144 runs/day at the same batch size
-- is a 10x reduction in DB writes with no meaningful loss of coverage.
-- market_comps_ingest_every_minute was created outside migrations (legacy,
-- like the two jobs documented as such in CLAUDE.md); guard so a from-scratch
-- replay (where the job never existed) doesn't fail on a NULL job_id.
do $$
begin
  if exists (select 1 from cron.job where jobname = 'market_comps_ingest_every_minute') then
    perform cron.alter_job(
      job_id   := (select jobid from cron.job where jobname = 'market_comps_ingest_every_minute'),
      schedule := '*/10 * * * *'
    );
  end if;
end;
$$;
