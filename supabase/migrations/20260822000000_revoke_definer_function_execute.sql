-- Revoke anon/authenticated EXECUTE on internal SECURITY DEFINER functions.
--
-- Prod's legacy grant posture (codified in 20260717000000) plus Postgres's
-- implicit EXECUTE-to-PUBLIC left ~30 cron/worker-only SECURITY DEFINER
-- functions callable by anon and authenticated via PostgREST /rpc/
-- (Supabase security advisor: anon/authenticated_security_definer_function_executable).
-- That let any API caller enqueue/dequeue the sold-comps queue (bypassing the
-- Hot 24 gate, invariant #5), claim/release the queue-worker lock (threatening
-- the single-writer guarantee, invariant #1), flip catalog ingest state, and
-- drain the daily eBay/PPT/Browse API budgets.
--
-- Deliberately KEPT callable:
--   * market_sold_finish_servable(uuid, market_rss_card_type) — evaluated as
--     the querying role inside the anon-readable security_invoker view
--     card_price_history; revoking it would break public price charts.
--   * review_sold_comp / current_user_tier / is_operator / the collection and
--     alert RPCs — legitimate client surfaces (own internal auth checks);
--     none of them appear in the advisor's anon-executable-definer list.
--
-- Trigger functions (alert_subscriptions_enforce_cap, update_pci_*) are
-- included: EXECUTE on a trigger function is checked at CREATE TRIGGER time,
-- not against the role whose DML fires it, so authenticated INSERTs into
-- alert_subscriptions still run the cap trigger.
--
-- service_role gets an explicit grant back on every function below
-- (belt-and-braces — the queue worker and other Edge Functions call several of
-- these via PostgREST RPC). pg_cron runs as postgres (owner), unaffected.

do $$
declare
  fn text;
  fns text[] := array[
    'public.alert_subscriptions_enforce_cap()',
    'public.catalog_finalize_status()',
    'public.check_cron_http_responses()',
    'public.claim_sold_comps_worker_lock(uuid, integer)',
    'public.consume_browse_getitem_call(integer)',
    'public.consume_finding_call(integer)',
    'public.consume_ppt_call(integer)',
    'public.consume_ppt_call(integer, text)',
    'public.finalize_listing_catalog_generation_bump()',
    'public.finalize_listing_catalog_generation_bump(text)',
    'public.force_catalog_finalize()',
    'public.market_observed_detect_disappearances()',
    'public.market_observed_qty_poll_targets(integer)',
    'public.market_sold_dequeue(integer, integer)',
    'public.market_sold_enqueue(uuid, public.market_rss_card_type, integer)',
    'public.market_sold_enqueue_background(uuid, public.market_rss_card_type, integer)',
    'public.market_sold_enqueue_due()',
    'public.market_sold_enqueue_newest_release_sets(integer)',
    'public.market_sold_enqueue_protected(uuid, public.market_rss_card_type, integer, integer)',
    'public.market_sold_force_enqueue(uuid, public.market_rss_card_type)',
    'public.market_sold_requeue_dead_letters(integer)',
    'public.market_sold_sweep_background(integer, integer)',
    'public.prune_ingest_run_log(integer)',
    'public.prune_portfolio_value_snapshots(integer)',
    'public.prune_sold_comp_guard_rejections(integer)',
    'public.refresh_pokemon_series_summary()',
    'public.release_sold_comps_worker_lock(uuid)',
    'public.reset_stale_catalog_ingest_lock(integer)',
    'public.set_listing_catalog_ingest_running(boolean)',
    'public.tcgplayer_active_finishes(uuid)',
    'public.update_pci_last_market_comp_at()',
    'public.update_pci_last_sold_comp_at()'
  ];
begin
  foreach fn in array fns loop
    execute format('revoke execute on function %s from public, anon, authenticated', fn);
    execute format('grant execute on function %s to service_role', fn);
  end loop;
end;
$$;
