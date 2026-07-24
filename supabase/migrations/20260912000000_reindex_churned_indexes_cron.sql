-- ---------------------------------------------------------------------------
-- Weekly online REINDEX of the daily-churned tables — index-bloat control.
--
-- Why: tcgplayer_price_snapshots, market_rss_active_observations, and
-- graded_card_sold_comps are all pruned daily (intraday dedup / 30-day window /
-- drift prune). That constant delete churn re-bloats their btree indexes to
-- ~58-68% leaf density / ~42-55% fragmentation within ~2-3 weeks, at which
-- point the indexes are LARGER than the heap they cover. This is what silently
-- refills the disk after every manual reindex (see the 2026-07-16 and
-- 2026-07-24 disk-space triage sessions, and SNAPSHOT_RETENTION_DECISION.md).
--
-- REINDEX ... CONCURRENTLY rebuilds each index online: it reclaims the bloat,
-- touches ZERO table rows (no historical price data is deleted — price history
-- is a core paid feature and is preserved in full), and does not block reads or
-- writes. It CANNOT run inside a transaction block or a function body, so each
-- table gets its own single-statement cron job (pg_cron executes the job
-- command via the same simple-query path that permits VACUUM/REINDEX).
--
-- This does NOT address unbounded row growth of tcgplayer_price_snapshots
-- (one daily point per card, kept forever) — that remains the open retention
-- decision in SNAPSHOT_RETENTION_DECISION.md, whose resolution is disk
-- headroom (tier), not deletion.
--
-- Scheduling: Sundays, staggered in the 08:xx UTC window — clear of the nightly
-- catalog ingest (00:20/06:20), the 01:xx-03:xx daily prune cluster, and the
-- 03:00 Sunday weekly BIN ingest. cron.schedule() upserts by jobname, so this
-- migration is idempotent / re-runnable.
-- ---------------------------------------------------------------------------

select cron.schedule(
  'reindex-snapshots-indexes',
  '11 8 * * 0',
  $$ reindex table concurrently public.tcgplayer_price_snapshots $$
);

select cron.schedule(
  'reindex-rss-obs-indexes',
  '31 8 * * 0',
  $$ reindex table concurrently public.market_rss_active_observations $$
);

select cron.schedule(
  'reindex-graded-sold-indexes',
  '51 8 * * 0',
  $$ reindex table concurrently public.graded_card_sold_comps $$
);
