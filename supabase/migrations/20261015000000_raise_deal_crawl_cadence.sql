-- 20261015000000_raise_deal_crawl_cadence.sql
--
-- WHY
-- ---
-- /deals coverage plateaued at ~61-64% instead of the ~100% projected when the
-- deal-priority BIN crawl shipped (20261005000000). Read-only investigation
-- 2026-08-20 found the cause is throughput vs. a GROWN eligible universe, not a
-- bug:
--   * Eligible universe is now 14,186 cards (was 7,942 on 2026-07-31) — it grew
--     ~79% because the sold-comps throughput work (20261010000000 /
--     20261013000000) gave more cards a priced sold comp, which is exactly what
--     makes a card deal-ELIGIBLE. More sold comps => bigger deal denominator.
--   * Keeping 14,186 cards fresh inside the 14-day deal_finder_max_bin_age()
--     window needs ~1,014 eligible BIN crawls/day. Measured eligible inflow was
--     ~828/day (7-day avg). The stale tail (5,245 eligible cards with a BIN row
--     older than 14 d; 2,080 older than 60 d) is barely reached — only ~167 of
--     the 3,505 stalest were crawled in the last 30 days.
--   * job 69 (market-comps-deal-refresh, the ONLY stalest-first-eligible-
--     targeted crawl) is healthy (120/120 succeeded/24h) but undersized at
--     */12 (~480 eligible crawls/day at MARKET_COMPS_BATCH_SIZE≈4).
--
-- Disk is NOT a constraint: the project moved to Supabase Pro (8 GB, ~7.5 GB
-- free — see 20261014000000). The old "500 MB free tier" caveats on BIN write
-- volume no longer apply.
--
-- WHAT
-- ----
-- Raise ONLY the deal-refresh cadence */12 -> */6 (120 -> 240 runs/day), which
-- ~doubles the targeted eligible-crawl rate (~480 -> ~960/day) and, combined
-- with the ~350/day of eligible freshness from other crawl sources, pushes total
-- eligible inflow past the ~1,014/day the grown universe needs — draining the
-- stale tail rather than treading water.
--
-- Why cadence and NOT MARKET_COMPS_BATCH_SIZE: that env var is SHARED by every
-- market-comps-ingest caller (trickle/weekly/deal/on-demand id), so bumping it
-- speeds up untargeted crawls too. The deal cron is the only lever that spends
-- exclusively on the stalest-first eligible set (market_comps_next_deal_cards).
--
-- Deliberately conservative (2x), mirroring the sold-comps Stage-1 discipline
-- (20261013000000): one measurable lever at a time. If coverage still lags after
-- ~1-2 weeks, */6 -> */4 (~1,440/day) is the next step.
--
-- Cost checks (all comfortable):
--   * eBay Browse SEARCH budget: ~480 -> ~960 calls/day, well under eBay's
--     ~5,000/day Browse cap.
--   * Disk: ~doubles the deal set's market_rss_active_observations write volume;
--     that table has 9-day retention and sits ~73 MB of an 8 GB disk. Fine.
--   * Edge runtime: each run is a small batch (~4 cards) and completes well
--     inside cron_post's 150 s HTTP budget / the function WORKER_LIMIT; */6 runs
--     do not overlap.
--
-- WATCH after deploy (admin_deal_coverage / run_data_health_digest):
--   * coverage_pct should climb off ~61% over ~1-2 weeks (the deal_coverage_low
--     WARN floor is 55% — 20261012000000).
--   * market_rss_active_observations size stays bounded (9-day prune, job 64).
--   * no new cron_http_failures / WORKER_LIMIT errors on market-comps-ingest.

-- Same jobname -> cron.schedule() updates job 69 in place (no unschedule needed).
select cron.schedule(
  'market-comps-deal-refresh',
  '*/6 * * * *',
  $$ select private.cron_post('/market-comps-ingest', '{"order":"deal"}'::jsonb,
                              'market-comps-deal-refresh') $$
);
