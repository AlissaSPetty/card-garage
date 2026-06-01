-- Change tcgcsv-catalog-ingest from once-daily (20:20 UTC) to every 6 hours
-- (00:20, 06:20, 12:20, 18:20 UTC).
--
-- Rationale: the orchestrator Edge Function times out at ~150 seconds, covering
-- ~59 of 216 groups per run. The per-group same-day skip in the ingest function
-- means each subsequent run skips already-processed groups and picks up where
-- the previous run left off. Four runs cover all 216 groups with buffer.
--
-- Pair with Supabase secret POKEMON_CARD_IMAGES_GROUPS_PER_RUN=10 to reduce
-- round-trip overhead when scanning through already-done groups.

select cron.unschedule('tcgcsv-catalog-ingest');

select cron.schedule(
  'tcgcsv-catalog-ingest',
  '20 */6 * * *',
  $$ select private.cron_post('/tcgcsv-catalog-scheduled-ingest') $$
);
