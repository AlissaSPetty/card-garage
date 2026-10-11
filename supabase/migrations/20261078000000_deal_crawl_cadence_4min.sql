-- 20261078000000_deal_crawl_cadence_4min.sql
--
-- Data-audit PR 7, step 2 (docs/DATA_AUDIT_FIX_PLAN.md). Deal-crawl coverage.
--
-- WHY
-- ---
-- /deals coverage (admin_deal_coverage) is 55.0% and slipping: 8,626 BIN-fresh
-- of 15,684 eligible cards (measured 2026-10-11), sitting right on the digest's
-- deal_coverage_low floor (55, 20261012000000). The eligible set keeps growing
-- (14,424 on 9-27 -> 15,684, ~90 cards/day) because PR 6 (20261077000000)
-- refreshes more priced comps, and a priced comp is what makes a card eligible.
--
-- Measured throughput, from the 2026-10-11 market-comps-ingest responses
-- (net._http_response, 6 h window) + market_rss_cards.updated_at:
--   * ~620 eligible cards/day get a fresh BIN row (x 14 d ~= the 8,626 fresh).
--     Keeping 15,684 inside deal_finder_max_bin_age() (14 d) needs ~1,120/day.
--   * EVERY run stops early (partial=true, 60/60 deal + 18/18 trickle runs) at
--     the per-run Browse SEARCH cap, not at MARKET_COMPS_BATCH_SIZE (20). The
--     cap is MARKET_COMPS_MAX_SEARCHES, and the prod secret's value 2 is clamped
--     up to the code minimum of 3 (market-comps-ingest/index.ts). So a run
--     fetches 20 cards and refreshes ~2 (~1.4 searches/card). 20261015000000's
--     "batch ~4" assumption was wrong; that is why */6 never reached the
--     ~960/day it projected.
--
-- WHAT
-- ----
-- Two coordinated levers (operator decision 2026-10-11, PR 7 gate 1):
--   1. THIS migration: market-comps-deal-refresh */6 -> */4 (240 -> 360
--      runs/day), the next step 20261015000000 already named.
--   2. Operator-set secret (NOT in this migration):
--      MARKET_COMPS_MAX_SEARCHES 2 (effective 3) -> 6. That secret is shared by
--      every market-comps-ingest caller, so the trickle speeds up too, which is
--      fine: nearly every card the trickle refreshes is deal-eligible anyway.
-- Expected with both: ~360 deal + 72 trickle runs/day x ~4 cards = ~1,700
-- cards/day, enough for ~100% today with room for the set to grow. Coverage
-- target is >= 75% (gate 2); the deal_coverage_low floor stays at 55.
-- Cadence alone would give ~900/day (~80% now, eroding with growth).
--
-- eBay Browse quota (buy.browse, 5,000 / 24 h, resets 07:00 UTC). Read via the
-- Developer Analytics rate_limit API on 2026-10-11: 1,220 used ~22 h into the
-- window, ~1,330/day:
--   * BIN crawl today ~900/day (deal ~670 + trickle ~230); qty-poll getItem
--     ~240; sold worker + on-demand card fetches ~200.
--   * After both levers: BIN crawl ~360x6 + 72x6 ~= 2,600/day upper bound (a
--     run stops at the cap), total ~3,000/day (~60%), ~2,000/day of headroom.
--
-- Not changed: market_comps_next_deal_cards() stays a deliberate SUPERSET of
-- the displayed-deal set (see CLAUDE.md, the Deal finder row). The trickle
-- stays */20. Run time: 6 searches x 1.5 s spacing + DB work ~= 15 s, well
-- inside cron_post's 150 s, and */4 runs do not overlap.
--
-- WATCH for 7 days after apply + secret:
--   * admin_deal_coverage.coverage_pct trending up toward >= 75%.
--   * no eBay 429 / errorId 2001 in cron_http_errors or Edge logs; re-read the
--     rate_limit API (count should land ~3,000/day).
--   * market_sold_fetch_health.time_budget_hits stays 0 (the sold worker shares
--     the Browse quota).
-- Roll back: re-run this statement with '*/6 * * * *' and/or set the secret
-- back to 2.

-- Same jobname -> cron.schedule() updates the job in place.
select cron.schedule(
  'market-comps-deal-refresh',
  '*/4 * * * *',
  $$ select private.cron_post('/market-comps-ingest', '{"order":"deal"}'::jsonb,
                              'market-comps-deal-refresh') $$
);
