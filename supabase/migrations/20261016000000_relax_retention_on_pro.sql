-- 20261016000000_relax_retention_on_pro.sql
--
-- WHY
-- ---
-- Several retention windows were tightened specifically to survive the Supabase
-- FREE tier's 500 MB database cap. The project moved to Pro (8 GB; ~5% used
-- after 20261014000000's reindex) so that austerity is no longer warranted for
-- the tables where more history has real analytical or product value. Relax
-- those; the tables are all tiny relative to 8 GB.
--
-- WHAT (cron reschedules only — same jobname upserts in place, schedules kept)
-- ----
--   * portfolio-value-snapshots-prune  400 d -> 36500 d (~indefinite). USER-
--     facing portfolio history; one row per user per day. Operator decision
--     2026-08-20: keep it indefinitely (a collector's long-run value chart is a
--     product feature, and the data is negligible in size).
--   * sold-comp-guard-rejections-prune 30 d -> 90 d. Longer window for guard-
--     drift trend analysis (the analytics views filter by 24h/7d/30d, so this
--     only EXTENDS what a future longer-window look can see; nothing breaks).
--   * market-sold-fetch-log-prune      30 d -> 90 d. Worker throughput/error
--     trend history.
--   * search-zero-result-prune         30 d -> 90 d. Search-failure trends
--     (aggregated one-row-per-distinct-query, so already bounded by distinct
--     failures, not traffic).
--   * ingest-run-log-prune             30 d -> 90 d. Ingest operational history.
--   * cron-job-run-details-prune        7 d -> 30 d. Cron debugging history (7 d
--     was too short to see a fortnight-spaced weekly job's last few runs).
--
-- DELIBERATELY LEFT ALONE — extending these would waste space for ZERO benefit,
-- or they are correctness/hygiene, not disk austerity. Do NOT "finish the job"
-- by relaxing them:
--   * market-rss-observations-prune (9 d) — the single biggest churned table,
--     but its ONLY reader, market_observed_qty_poll_targets(), looks back just
--     7 days. Days 8-9 are already unread slack; anything past 9 is pure waste.
--     (Floor stays 7 — see the prune's own note.)
--   * market-rss-observations-prune-excluded — drops INERT rows for cards no
--     crawl path touches; keeping them buys nothing.
--   * tcgplayer-snapshots-prune (48 h) — a no-op-collapse dedup window, NOT an
--     age cap; a larger window keeps MORE duplicate rows.
--   * the sub-99c snapshot exclusion (20260913000000) — penny-card price history
--     has ~no analytical value; hygiene regardless of tier.
--   * card-fetch-throttle-prune (2 d) — operational rate-limit state, not
--     analytics.
--   * sold-comps-prune-drifted — correctness cleanup of drifted-baseline comps.
--   * market-listing-qty-* (90 d) / dashboard-hot-mover-entries (90 d) — already
--     generous.
--
-- NB retention is passed as the cron ARGUMENT (the functions' own defaults are
-- unchanged); this mirrors how the crons were originally wired and how
-- 20261015000000 changed a cadence. cron.schedule() upserts by jobname.

select cron.schedule('portfolio-value-snapshots-prune', '45 1 * * *',
  $$ select public.prune_portfolio_value_snapshots(36500) $$);

select cron.schedule('sold-comp-guard-rejections-prune', '55 1 * * *',
  $$ select public.prune_sold_comp_guard_rejections(90) $$);

select cron.schedule('market-sold-fetch-log-prune', '25 1 * * *',
  $$ delete from public.market_sold_fetch_log where ran_at < now() - interval '90 days' $$);

select cron.schedule('search-zero-result-prune', '35 3 * * *',
  $$ select public.prune_search_zero_result_queries(90) $$);

select cron.schedule('ingest-run-log-prune', '10 2 * * *',
  $$ select public.prune_ingest_run_log(90) $$);

select cron.schedule('cron-job-run-details-prune', '20 3 * * *',
  $$ DELETE FROM cron.job_run_details WHERE start_time < NOW() - INTERVAL '30 days' $$);
