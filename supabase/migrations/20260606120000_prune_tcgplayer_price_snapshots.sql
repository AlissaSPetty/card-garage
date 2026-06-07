-- Fix: Disk IO budget exhaustion caused by unbounded tcgplayer_price_snapshots growth.
--
-- Root cause:
--   - pokemon-card-images-ingest runs 4x/day and appends ~750k rows per run
--     (250k cards × ~3 finishes), resulting in ~3M rows added daily with no cleanup.
--   - refresh_tcgplayer_price_deltas() scans the entire growing table 4x/day, then
--     does a full UPDATE of all 250k pokemon_card_images rows each time.
--
-- Correct fix — preserve price history, remove intraday duplicates:
--   - Last 48h: keep all rows (refresh_tcgplayer_price_deltas needs the 2 most
--     recent ingested_at timestamps per card to compute current vs previous delta).
--   - Older than 48h: keep ONE row per (tcgplayer_product_id, sub_type_name, UTC day).
--     Daily granularity is the right resolution for price-history charts. Intraday
--     runs that produced the same price are pure duplicates and safe to drop.
--
-- Result: table grows at most ~750k rows/day of new history instead of ~3M,
--         and existing history is compacted to 1 data point per card/finish/day.
--
-- NOTE: does NOT delete historical data — daily price history is fully preserved.

begin;

-- 1. Index on ingested_at for fast time-range filtering in the prune query.
create index if not exists idx_tcgplayer_price_snapshots_ingested_at
  on public.tcgplayer_price_snapshots (ingested_at);

-- 2. Compound index to make the partition-by efficient for the dedup window.
create index if not exists idx_tcgplayer_price_snapshots_product_type_ingested
  on public.tcgplayer_price_snapshots (tcgplayer_product_id, sub_type_name, ingested_at desc)
  where ingested_at is not null;

-- 3. Pruning function.
--    For rows older than p_recent_hours (default 48), keeps only the first
--    ingested_at per (tcgplayer_product_id, sub_type_name, UTC day).
--    Rows within the recent window are never touched.
create or replace function public.prune_tcgplayer_price_snapshots(
  p_recent_hours int default 48
)
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  v_deleted bigint;
  v_cutoff  timestamptz;
begin
  v_cutoff := now() - (p_recent_hours || ' hours')::interval;

  -- For data older than the recent window, delete all rows that are NOT the
  -- first snapshot for their (product, finish, calendar day). Keeping the
  -- earliest row per day preserves one daily price point for trend charting.
  delete from public.tcgplayer_price_snapshots
  where id in (
    select id
    from (
      select
        id,
        row_number() over (
          partition by
            tcgplayer_product_id,
            sub_type_name,
            date_trunc('day', ingested_at at time zone 'UTC')
          order by ingested_at asc   -- keep the earliest snapshot of each day
        ) as rn
      from public.tcgplayer_price_snapshots
      where ingested_at < v_cutoff   -- only touch data outside the recent window
    ) ranked
    where rn > 1                     -- delete duplicates within the same day
  );

  get diagnostics v_deleted = row_count;

  raise notice
    'prune_tcgplayer_price_snapshots: deleted % intraday duplicate rows (recent window: last %h)',
    v_deleted, p_recent_hours;

  return v_deleted;
end;
$$;

comment on function public.prune_tcgplayer_price_snapshots(int) is
  'Deduplicates tcgplayer_price_snapshots to one row per (product, finish, UTC day) '
  'for data older than p_recent_hours. Preserves full daily price history for charting. '
  'Recent rows (within p_recent_hours) are untouched so delta computation always has '
  'at least 2 ingested_at timestamps available.';

-- Restrict to service_role — not callable from the React app or anon clients.
revoke execute on function public.prune_tcgplayer_price_snapshots(int) from public, anon, authenticated;
grant  execute on function public.prune_tcgplayer_price_snapshots(int) to service_role;

-- 4. Schedule ongoing cleanup via pg_cron.
-- NOTE: the immediate prune (SELECT prune_tcgplayer_price_snapshots(48)) was
-- moved out of this migration and must be run manually after db push, because
-- the DB was under heavy IO load when these migrations were first applied and
-- a large DELETE inside a migration transaction would time out and roll back.
--    Runs at :50 past every 6th hour — shortly after each ingest cycle completes
--    (ingest fires at :20 every 6h; this fires 30 min later once rows have landed).
--    Keeps the table from re-accumulating intraday duplicates.
select cron.schedule(
  'tcgplayer-snapshots-prune',
  '50 */6 * * *',
  $$ select public.prune_tcgplayer_price_snapshots(48) $$
);

commit;
