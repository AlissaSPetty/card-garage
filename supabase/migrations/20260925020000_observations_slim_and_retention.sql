-- ---------------------------------------------------------------------------
-- market_rss_active_observations: narrow the row, cap the retention window.
--
-- THE PROBLEM (handoff §2, measured 2026-07-26)
--
-- The table is 139 MB of a 416 MB database against a 500 MB free-tier limit —
-- the single largest object, and it is NOT at steady state yet:
--
--     total rows                    462,320
--     rows older than 21 days         8,317   <-- the 30-day window is barely used
--     rows written in the last 7 d  204,814   (~29.3k/day, ~9 MB/day with indexes)
--
-- At a 30-day retention window the steady state is ~880k rows / ~260 MB. The
-- table roughly DOUBLES on its own with no change in crawl behaviour, and that
-- alone exceeds the tier limit. Dropping indexes (20260917000000) bought
-- headroom; it did not touch the slope.
--
-- WHY NOT THE OBVIOUS FIX ("record only changed listings")
--
-- The handoff proposed mirroring insert_tcgplayer_snapshots_if_changed and
-- writing a row only when a listing's price moved. That would corrupt the
-- observed-sales moat. market_observed_detect_disappearances() (20260819000000)
-- infers a sale from a listing being PRESENT in the previous pass and ABSENT
-- from the latest one:
--
--     where not exists (select 1 from market_rss_active_observations cur_o
--                        where cur_o.ebay_item_id = prev_o.ebay_item_id
--                          and cur_o.observed_at > e.latest_obs - interval '2 minutes')
--
-- An unchanged listing that stops being written is indistinguishable from one
-- that sold. Skipping "duplicate" rows would manufacture a false sale for every
-- stable listing on every pass — and disappearance detection is 99.6% of
-- observed sales. Presence must keep costing a row; what it must NOT keep
-- costing is 300 bytes of one.
--
-- WHAT THIS DOES INSTEAD — two levers, both lossless for every reader.
--
-- 1) Drop three columns that nothing reads (~60 of ~168 heap bytes/row, ~36%):
--
--    shipping jsonb  — written on every observation, read by no query in
--        migrations, Edge Functions or the frontend. Per-listing shipping is
--        already kept where it is actually used: market_rss_cards.shipping_history
--        (one row per card+finish) drives shipping_average_free/_cents.
--    source text     — constant 'browse' on every row ever written; never a
--        filter. The BIN path has exactly one source.
--    created_at      — duplicates observed_at to within milliseconds (both are
--        stamped in the same insert batch); every consumer orders and filters
--        on observed_at.
--
--    ALTER TABLE ... DROP COLUMN is a catalog-only operation: no rewrite, no
--    WAL burst, no lock beyond a brief ACCESS EXCLUSIVE. Existing rows keep
--    their bytes until the prune churns them out (the table fully turns over
--    inside the retention window); new rows are narrow immediately. A VACUUM
--    FULL would reclaim the old bytes at once but needs free space equal to the
--    result and WAL-logs the rewrite — the 2026-07-24 outage profile — so it is
--    deliberately NOT run here.
--
--    NOT dropped, despite looking equally unused to a grep for its name:
--    market_rss_card_id. CardDetailPage.tsx's BIN observations query embeds
--    `market_rss_cards ( rss_title )`, which PostgREST resolves through this
--    FK without ever naming the column. Its INDEX was correctly dropped in
--    20260917000000 (the embed reads the parent by primary key); the column
--    itself is load-bearing.
--
-- 2) Cut retention 30 days -> 16 days.
--
--    16 days is the floor plus deliberate slack, not a round number. The
--    detector needs BOTH passes of a pair on hand and only pairs them when
--    `latest_obs - prev_obs < interval '14 days'`; the full-catalog BIN crawl
--    runs weekly, so the previous pass is ~7 days old. 14 days is therefore the
--    hard floor (below it the prev_obs leg is deleted before the next pass
--    lands and detections vanish silently), and 16 gives two days of tolerance
--    for a crawl that slips — which cron demonstrably does: the 2026-07-24
--    outage delayed every job by ~26 minutes, and a longer stall is exactly
--    when this data matters most. The 21-day band above shows the cost of the
--    extra days is trivial: only 1.8% of rows are older than 21 days.
--
-- COMBINED EFFECT: steady state ~470k rows at ~108 heap bytes instead of ~880k
-- at ~168 — the table settles around 90 MB rather than growing to ~260 MB, and
-- daily growth drops from ~9 MB to ~5.8 MB. Nothing a reader can observe
-- changes, and no observed sale is lost.
--
-- DEPLOY ORDER — Edge Functions FIRST, then this migration. The shared writer
-- (_shared/listing/market_comps_ingest_card.ts) stopped sending `shipping` in
-- the same commit; if this migration lands first, every observation insert
-- fails with "column shipping does not exist" until the deploy catches up.
-- Same hazard, same ordering as 20260808000000 (the listing_url drop).
-- Affected functions: market-comps-ingest, market-comps-card-fetch,
-- market-sold-comps-queue-worker (its Browse fallback writes BIN rows too).
-- ---------------------------------------------------------------------------

alter table public.market_rss_active_observations
  drop column if exists shipping,
  drop column if exists source,
  drop column if exists created_at;

comment on table public.market_rss_active_observations is
  'Append-only presence+price record of eBay active BIN listings, one row per '
  'listing per crawl pass. Presence is the point: market_observed_detect_disappearances() '
  'infers a sale from a listing present in one pass and absent from the next, so '
  'a still-listed item MUST be re-recorded every pass — never dedupe or '
  'write-only-on-change. Retained 16 days (14-day detector floor + slip slack).';

-- Retention: 30 -> 16 days. Default changed so a bare call from psql picks up
-- the new window too, not just the cron job.
create or replace function public.prune_market_rss_active_observations(
  p_days int default 16
)
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  v_deleted bigint;
begin
  delete from public.market_rss_active_observations
  where observed_at < now() - (p_days || ' days')::interval;

  get diagnostics v_deleted = row_count;

  raise notice
    'prune_market_rss_active_observations: deleted % rows older than % days',
    v_deleted, p_days;

  return v_deleted;
end;
$$;

comment on function public.prune_market_rss_active_observations(int) is
  'Deletes market_rss_active_observations rows older than p_days (default 16). '
  'DO NOT go below 14: market_observed_detect_disappearances() only pairs a '
  'latest pass with a previous one less than 14 days older, and the full-catalog '
  'BIN crawl is weekly — a shorter window deletes the prev_obs leg before the '
  'next pass lands, silently killing 99.6% of observed sales.';

-- Invariant #9 (unchanged posture, re-asserted so the migration stands alone).
revoke execute on function public.prune_market_rss_active_observations(int)
  from public, anon, authenticated;
grant  execute on function public.prune_market_rss_active_observations(int) to service_role;

-- Re-point the daily 01:15 UTC job at the new window. cron.schedule() upserts
-- by jobname. No immediate prune call here: the first tick deletes the ~140k
-- rows now past 16 days, and a DELETE returns space to the table's free space
-- map for reuse rather than to the OS either way, so there is nothing to gain
-- from doing it inside the migration and a WAL spike to avoid.
select cron.schedule(
  'market-rss-observations-prune',
  '15 1 * * *',
  $$ select public.prune_market_rss_active_observations(16) $$
);
