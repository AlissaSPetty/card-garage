-- Raise real-sold-comp throughput: widen the hourly PPT sweep tranche.
--
-- Motive (measured 2026-08-10 against prod): of 14,164 priced singles (>=99c,
-- the PPT-eligible universe), 6,423 (45%) have NEVER received a sold comp and
-- 3,963 are "due" for refresh right now. Real-sold coverage sat at ~13% of the
-- catalog and the PPT source was 56% stale past 21 days. The cause is throttle,
-- not budget: the tranche was pinned at 20 cards/hour (480/day) while the sweep
-- PPT bucket allows 2,000 lookups/day (4,000 credits) and the paid plan carries
-- 20,000 credits/day, of which only 25% is even allocated.
--
-- This is the FIRST of a coordinated pair of changes; neither works alone:
--   (1) THIS migration: tranche 20 -> 40 cards/hour (960/day enqueued).
--   (2) Edge secret MARKET_SOLD_COMPS_BATCH_SIZE 4 -> 10, applied out-of-band
--       via `supabase secrets set` (a config value, not schema, so it cannot
--       live in a migration). The queue worker dequeues batchSize() items ONCE
--       per */10 run with no re-dequeue loop, so at batch 4 it is hard-capped
--       at ~576/day. Raising the tranche without raising the worker batch would
--       only grow the queue. Batch 10 => ~1,440/day capacity, which absorbs the
--       960/day tranche plus the existing hot-mover/newest-set/sealed enqueues.
--
-- Deliberately conservative (2x tranche / 2.5x worker), not maxed:
--   * The worker's 100s time budget (MARKET_SOLD_COMPS_TIME_BUDGET_MS) is left
--     untouched. At batch 4 the worker logs zero time_budget_hits; batch 10 at a
--     3s search delay fits comfortably under 100s, and staying under 100s keeps
--     each run well inside cron_post's 150s HTTP timeout (raising the time
--     budget toward 150s would risk false "request timed out" rows in
--     cron_http_errors even when the work completed).
--   * PPT spend stays bounded: 960 tranche lookups/day x 2 credits = 1,920
--     credits, under the 4,000-credit sweep cap. consume_ppt_call()'s budget
--     guard remains the hard ceiling; any overflow falls through to
--     browse_estimate exactly as today (no overspend, no new cost ceiling).
--
-- Revisit lever: once market_sold_fetch_health shows the higher tranche is
-- fully absorbed (queue not backing up, time_budget_hits still 0, sweep bucket
-- not pegged at cap), raise the tranche again and/or lift the sweep daily_cap
-- toward the 20,000-credit plan ceiling. Both are one-number changes.

select cron.unschedule('sold-comps-ppt-tranche');

select cron.schedule(
  'sold-comps-ppt-tranche',
  '45 * * * *',
  $$ select public.market_sold_sweep_background(0, 40) $$
);
