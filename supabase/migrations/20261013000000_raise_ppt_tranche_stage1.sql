-- Raise real-sold-comp throughput, Stage 1: widen the hourly PPT sweep tranche
-- again, staying INSIDE the existing sweep credit cap (no plan-ceiling risk).
--
-- Motive (measured 2026-08-20 against prod): the 20260810 bump (`20261010000000`,
-- tranche 20->40 + worker batch 4->10) is fully absorbed and working -- over the
-- 10 days since:
--   * sold_priced_stale_by_source.pokemonpricetracker: 2,381 -> 1,854 (-22%)
--   * never-comped priced singles: 6,423 -> 5,173 (of 14,331; ~45% -> ~36%)
--   * worker healthy: time_budget_hits 0, errors 0, api_budget_hits 0,
--     1,440 processed/24h (batch 10 x 144 runs), queue drained (queued_ready ~22,
--     0 dead-lettered, 0 stuck).
-- The drain works but is slow (~125 never-comped/day => ~41 days to clear the
-- remaining 5,173). This Stage-1 change accelerates it using ONLY headroom we
-- have already authorized ourselves, so it carries no external dependency.
--
-- Why this stays inside the existing cap (the load-bearing constraint):
--   The sweep PPT bucket cap is 4,000 credits/day (= 2,000 lookups at 2 credits
--   each) and is UNCHANGED here. Measured sweep spend at tranche 40/hr is
--   ~2,388 credits/day: 960 tranche lookups x 2 = 1,920 credits + ~468 credits
--   of other sweep-bucket traffic (retries / graded). Raising the tranche to
--   60 cards/hour adds 480 lookups/day (960 credits), projecting to ~3,348
--   credits/day -- comfortably under the 4,000 cap, with ~650 credits of margin.
--   consume_ppt_call()'s guard remains the hard ceiling; any overflow still
--   falls through to browse_estimate exactly as today (no overspend, no new
--   cost ceiling). Raising the sweep *cap* past 4,000 is Stage 2 and is
--   DELIBERATELY NOT DONE here -- it is the only part that depends on confirming
--   the real (currently unverifiable-from-Postgres) PPT plan ceiling on the
--   PokemonPriceTracker billing dashboard.
--
-- Coordinated pair (neither works alone, same shape as `20261010000000`):
--   (1) THIS migration: tranche 40 -> 60 cards/hour (1,440/day enqueued).
--   (2) Edge secret MARKET_SOLD_COMPS_BATCH_SIZE 10 -> 14, applied out-of-band
--       via `supabase secrets set MARKET_SOLD_COMPS_BATCH_SIZE=14` (a config
--       value, not schema, so it cannot live in a migration). The queue worker
--       dequeues batchSize() items ONCE per */10 run with no re-dequeue loop,
--       so batch 10 is hard-capped at ~1,440/day -- exactly the new tranche,
--       leaving no capacity for the existing hot-mover/newest-set/sealed
--       enqueues. Batch 14 => ~2,016/day capacity, which absorbs the 1,440/day
--       tranche plus those other enqueues. Raising the tranche without raising
--       the worker batch would only grow the queue.
--
-- Deliberately conservative (1.5x tranche / 1.4x worker), not maxed:
--   * The worker's 100s time budget (MARKET_SOLD_COMPS_TIME_BUDGET_MS) is left
--     untouched. Batch 10 logs zero time_budget_hits; batch 14 at a ~3s search
--     delay still fits under 100s, keeping each run inside cron_post's 150s HTTP
--     timeout. WATCH market_sold_fetch_health.time_budget_hits after applying;
--     if it goes > 0, lower the batch (e.g. to 12) via `supabase secrets set`.
--
-- Revisit lever (Stage 2): once market_sold_fetch_health shows this tranche is
-- fully absorbed (queue not backing up, time_budget_hits still 0) AND the sweep
-- bucket is pegged near its 4,000 cap, EITHER lift the sweep daily_cap toward
-- the plan ceiling (after confirming that ceiling on the PPT billing dashboard)
-- and raise the tranche again in step. Both are one-number changes.

select cron.unschedule('sold-comps-ppt-tranche');

select cron.schedule(
  'sold-comps-ppt-tranche',
  '45 * * * *',
  $$ select public.market_sold_sweep_background(0, 60) $$
);
