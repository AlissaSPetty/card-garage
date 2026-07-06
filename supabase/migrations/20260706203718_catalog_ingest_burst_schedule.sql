-- Catalog ingest burst schedule (data-ingest hardening, 2026-07-06).
--
-- With POKEMON_CARD_IMAGES_GROUPS_PER_RUN=500 the single 00:20 ingest call
-- processed all ~217 groups in one invocation, blew past the edge-function
-- kill window, and died before its end-of-run ingest_run_log write — every
-- night (zero log rows in the 00:00–02:00 window while ~9.5k snapshots were
-- written). The orchestrator's 50s deadline check only runs between batches,
-- so a single giant batch also left ingest_running for the watchdog.
--
-- Fix pairs an edge-secret change (POKEMON_CARD_IMAGES_GROUPS_PER_RUN=40 —
-- each ingest call now completes and logs) with this burst schedule: each
-- orchestrator invocation covers ~1–2 batches (40–80 groups), so several
-- fires are needed to cover the catalog. Same-day group skip
-- (tcgcsv_group_last_success_date) makes extra fires idempotent no-ops that
-- still write ingest_run_log rows.
--
-- 00:20/00:35/00:50/01:05 + 06:20/06:35/06:50/07:05 UTC — tcgcsv publishes
-- price updates ~midnight and ~06:00 UTC (see 20260622031000).
select cron.unschedule('tcgcsv-catalog-ingest');
select cron.schedule(
  'tcgcsv-catalog-ingest',
  '20,35,50 0,6 * * *',
  $$ select private.cron_post('tcgcsv-catalog-scheduled-ingest', '{}') $$
);
select cron.schedule(
  'tcgcsv-catalog-ingest-tail',
  '5 1,7 * * *',
  $$ select private.cron_post('tcgcsv-catalog-scheduled-ingest', '{}') $$
);
