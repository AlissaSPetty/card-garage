-- Drop a fully redundant 28 MB index (free-tier storage triage, 2026-07-02).
--
-- idx_tcgplayer_price_snapshots_product_type_ingested (20260606120000) is
-- (tcgplayer_product_id, sub_type_name, ingested_at desc) WHERE ingested_at
-- IS NOT NULL — identical columns to
-- idx_tcgplayer_price_snapshots_product_ingested (20260429150000), and the
-- WHERE clause is vacuous because ingested_at is NOT NULL. Usage at drop
-- time: 68 lifetime scans vs 745k on the original; the planner keeps using
-- the original for every query shape.

drop index if exists public.idx_tcgplayer_price_snapshots_product_type_ingested;
