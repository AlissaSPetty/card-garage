-- ---------------------------------------------------------------------------
-- Autovacuum/analyze tuning for the two append-mostly market tables.
--
-- THE PROBLEM (measured on prod 2026-07-28)
--
-- tcgplayer_price_snapshots and graded_card_sold_comps had never once been
-- autovacuumed or autoanalyzed — last_autovacuum, last_autoanalyze,
-- last_vacuum and last_analyze were all NULL — and their planner/monitoring
-- row counts had drifted by 16x:
--
--     table                        n_live_tup      actual rows
--     tcgplayer_price_snapshots        26,668          427,876
--     graded_card_sold_comps            7,942          127,751
--
-- This is not a stuck autovacuum. It is the default thresholds meeting two
-- tables that are almost pure INSERT:
--
--     autovacuum_analyze_scale_factor       0.1   + threshold 50
--     autovacuum_vacuum_insert_scale_factor 0.2   + threshold 1000
--
-- so snapshots needs ~42,800 modifications before an autoanalyze and ~86,600
-- inserts before an insert-triggered autovacuum. At its real write rate that
-- is one autoanalyze every week and a half; graded_card_sold_comps is slower
-- still. Neither table gets the UPDATE/DELETE churn that would trigger the
-- ordinary dead-tuple path: snapshots are change-only writes whose prune only
-- collapses same-day duplicates, and graded comps are permanent by policy
-- (docs/DATABASE.md retention policy) so nothing ever deletes from them.
--
-- WHY IT MATTERS MORE THAN A STALE PLANNER ESTIMATE
--
-- reltuples tracks closely enough that query plans were fine. The damage was
-- to observability, during a week spent diagnosing free-tier disk pressure:
-- `supabase inspect db table-stats`, the CLI's bloat estimator, and anything
-- else reading pg_stat_user_tables reported these two tables at 1/16th their
-- true size. A disk investigation that cannot trust its own row counts is how
-- the wrong table gets blamed. Compare CLAUDE.md's standing warning about
-- pg_stat_user_indexes resetting on restart — same class of trap, same fix:
-- do not let a statistics view be the only source of truth.
--
-- WHAT THIS DOES
--
-- Lower the analyze and insert-vacuum scale factors on the two tables so they
-- are re-analyzed every few days instead of every few weeks. Storage
-- parameters, not a cron job: autovacuum already runs on a schedule, the
-- problem was only that these tables never cleared its bar. A cron ANALYZE
-- would be a second scheduler to keep in sync with pg_cron for no benefit.
--
-- Both tables stay well inside the default naptime; the extra cost is a
-- sampled ANALYZE (a few seconds each, measured 4.8s and 2.1s for a full
-- VACUUM ANALYZE) every few days.
--
-- NOT INCLUDED: market_rss_active_observations. Its daily 16-day prune deletes
-- tens of thousands of rows, so it clears the dead-tuple threshold on its own
-- and does get autovacuumed (last_autovacuum 2026-07-29). It needs no help.
--
-- POST-DEPLOY: none. The one-time catch-up VACUUM (ANALYZE) was already run by
-- hand on prod 2026-07-29 (both tables now report exact counts and zero dead
-- tuples). It could not live in this migration in any case -- VACUUM cannot
-- run inside a transaction block, and migrations do.
-- ---------------------------------------------------------------------------

-- ~8,600 modifications before an autoanalyze instead of ~42,800 (~2 days at
-- the current write rate), and ~21,400 inserts before an insert-triggered
-- vacuum instead of ~86,600.
alter table public.tcgplayer_price_snapshots set (
  autovacuum_analyze_scale_factor       = 0.02,
  autovacuum_vacuum_insert_scale_factor = 0.05
);

-- ~2,600 modifications before an autoanalyze instead of ~12,800.
alter table public.graded_card_sold_comps set (
  autovacuum_analyze_scale_factor       = 0.02,
  autovacuum_vacuum_insert_scale_factor = 0.05
);
