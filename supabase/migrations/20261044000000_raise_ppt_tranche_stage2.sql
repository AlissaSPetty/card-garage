-- Raise real-sold-comp throughput, Throughput Stage 2: widen the hourly PPT sweep
-- tranche again, using headroom already authorized by the 8,000-credit daily cap
-- confirmed in `20261018000000`.
--
-- Motive (measured on prod after Stage 1, `20261013000000`, 2026-08-20):
-- The Stage 1 bump (tranche 40->60, batch 10->14) is absorbed and working; the
-- sweep cap was raised 4,000->8,000 by `20261018000000` (2026-08-23) after
-- confirming the PPT API-Plan 20,000 credits/day ceiling. Spend has held at
-- ~990-2,800 credits/day against the 8,000 cap -- the cap is not the binding
-- constraint, throughput is. Raising the tranche again is the correct next lever.
--
-- Budget math (Stage 2 tranche at 80 cards/hour):
--   80 cards/hr x 24 hr = 1,920 cards/day enqueued by this cron job.
--   At 2 PPT credits/lookup: 1,920 x 2 = 3,840 sweep credits/day.
--   Current sweep daily_cap = 8,000 credits; margin = ~4,160 credits.
--   No cap change needed; consume_ppt_call()'s 8,000-credit guard remains the
--   hard ceiling (overflow still falls through to browse_estimate, no overspend).
--
-- Coordinated pair (neither works alone, same shape as `20261010000000` and
-- `20261013000000`):
--   (1) THIS migration: tranche 60 -> 80 cards/hour.
--   (2) Edge secret MARKET_SOLD_COMPS_BATCH_SIZE 14 -> 18, applied out-of-band
--       via:
--         supabase secrets set MARKET_SOLD_COMPS_BATCH_SIZE=18
--       The worker dequeues batchSize() items ONCE per */10 run (~144 runs/day),
--       so batch 14 is hard-capped at ~2,016/day. The new tranche enqueues
--       ~1,920/day; hot-mover/newest-set/sealed enqueues add on top of that, so
--       batch 14 barely has headroom. Batch 18 => ~2,592/day capacity, absorbing
--       the 1,920/day tranche plus those other enqueues. Raising the tranche
--       without raising the worker batch would only grow the queue.
--
-- Conservative increment (1.33x tranche / 1.29x batch):
--   The worker's 100s time budget (MARKET_SOLD_COMPS_TIME_BUDGET_MS) is left
--   untouched. Batch 14 logs zero time_budget_hits; batch 18 at a ~3s search
--   delay (~54s for 18 items) still fits well under 100s, keeping each run inside
--   cron_post's 150s HTTP timeout.
--   WATCH market_sold_fetch_health.time_budget_hits after applying; if it goes
--   > 0, lower the batch (e.g. to 16) via `supabase secrets set`.
--
-- Stage 3 trigger: raise the sweep cap past 8,000 (toward 20,000) and/or lift
-- hot_mover only if measured spend pegs near 8,000 AND queue is backing up --
-- keep hot+sweep well under the 20,000 ceiling; the 60 req/min rate limit is the
-- other ceiling and is untouched.

select cron.unschedule('sold-comps-ppt-tranche');

select cron.schedule(
  'sold-comps-ppt-tranche',
  '45 * * * *',
  $$ select public.market_sold_sweep_background(0, 80) $$
);
