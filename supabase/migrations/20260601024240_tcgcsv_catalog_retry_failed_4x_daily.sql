-- Update tcgcsv-catalog-retry-failed to run 120 minutes after each ingest
-- (ingest runs at 20 */6, retry runs at 20 2,8,14,20)

select cron.unschedule('tcgcsv-catalog-retry-failed');

select cron.schedule(
  'tcgcsv-catalog-retry-failed',
  '20 2,8,14,20 * * *',
  $$ select private.cron_post('/tcgcsv-catalog-retry-failed') $$
);
