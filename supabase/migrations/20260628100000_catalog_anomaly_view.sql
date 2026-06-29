CREATE OR REPLACE VIEW public.catalog_ingest_anomalies AS
SELECT
  function_name,
  ran_at,
  triggered_by,
  items_processed,
  items_failed,
  items_skipped,
  error_summary
FROM public.ingest_run_log
WHERE ok = true
  AND items_failed > 0
ORDER BY ran_at DESC;

COMMENT ON VIEW public.catalog_ingest_anomalies IS
  'Groups that completed successfully but had individual card-level failures.
   Non-zero items_failed in an ok=true run means some cards kept stale prices.';
