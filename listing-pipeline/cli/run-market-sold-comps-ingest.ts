/**
 * Thin shim: calls market_sold_enqueue_due() on the database directly.
 *
 * The old market-sold-comps-ingest edge function is replaced by the queue
 * worker architecture (Phase 2). Use this CLI for operator backfills — e.g.
 * after a tcgcsv catalog ingest repopulates dashboard_hot_movers.
 *
 * Example:
 *   cd listing-pipeline && npm run market-sold-comps-ingest
 *
 * To force-enqueue a specific non-hot-mover card via psql:
 *   select public.market_sold_force_enqueue('<card_uuid>', 'Normal');
 *
 * See listing-pipeline/cli/enqueue-due-sold-comps.ts for the same operation.
 */

import "./enqueue-due-sold-comps.ts";
