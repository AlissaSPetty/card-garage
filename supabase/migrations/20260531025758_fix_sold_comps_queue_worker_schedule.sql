-- Re-add sold-comps-queue-worker with two load-reduction changes:
--   1. Interval 5 min → 10 min (leases are 5 min; old schedule could overlap).
--   2. Queue-depth guard: HTTP call is skipped when there are no due items,
--      so idle ticks produce zero edge-function invocations and zero extra DB load.
select cron.schedule(
  'sold-comps-queue-worker',
  '*/10 * * * *',
  $$ select private.cron_post('/market-sold-comps-queue-worker')
     where exists (
       select 1 from public.market_sold_finish_queue
       where lease_until is null or lease_until < now()
       limit 1
     ) $$
);
