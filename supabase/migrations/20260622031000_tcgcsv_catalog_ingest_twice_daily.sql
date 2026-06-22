-- Reduce catalog ingest from 4x/day (every 6h) to 2x/day (00:20 + 06:20 UTC).
-- Snapshot writes confirm tcgcsv only updates prices at ~midnight and ~06:00 UTC;
-- the 12:20 and 18:20 runs produced zero new snapshots every day.
select cron.unschedule('tcgcsv-catalog-ingest');
select cron.schedule(
  'tcgcsv-catalog-ingest',
  '20 0,6 * * *',
  $$ select private.cron_post('tcgcsv-catalog-scheduled-ingest', '{}') $$
);
