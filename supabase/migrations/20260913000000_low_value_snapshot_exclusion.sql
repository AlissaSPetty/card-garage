-- ---------------------------------------------------------------------------
-- Stop recording daily TCGplayer price history for sub-$0.99 bulk commons, and
-- purge the history already stored for cards that never cleared the threshold.
--
-- Context: the low-value exclusion rule (migration 20260905000000) takes sub-$1
-- cards out of every automatic sold/BIN *fetch* path, but the nightly catalog
-- ingest kept writing their daily price snapshots into tcgplayer_price_snapshots
-- anyway. As of the 2026-07-24 disk-space investigation that was 52.8% of the
-- table (449,327 of 850,535 rows) — 20,972 card/finishes whose TCGplayer price
-- has never once reached 99c. On the 500 MB free tier this was the single
-- largest avoidable consumer and ~half the ~12.7k-rows/day growth.
--
-- This is NOT the age-based history cap deliberately left open in
-- SNAPSHOT_RETENTION_DECISION.md — it deletes nothing from any card that has
-- ever been worth >= $0.99. Every card with real trend value keeps its full
-- history. It only drops the price log of cards the product already excludes as
-- structurally untradeable bulk (see low_value_guard.ts). Threshold 99 stays in
-- sync with LOW_VALUE_PRICE_THRESHOLD_CENTS and the 20260905000000 boundary.
--
-- POST-DEPLOY (run manually — VACUUM FULL / REINDEX cannot run in a migration
-- transaction; already done on prod 2026-07-24):
--   VACUUM (FULL, ANALYZE) public.tcgplayer_price_snapshots;
-- (reclaims the heap+index space freed by the purge below; the weekly
-- reindex-snapshots-indexes cron keeps it packed thereafter.)
-- ---------------------------------------------------------------------------

-- (1) Ongoing: skip the history-snapshot insert for currently sub-99c prices.
--     Current price still updates on pokemon_card_images separately, so the
--     recovery clear-trigger fires if a card climbs back to >= 99c.
create or replace function public.insert_tcgplayer_snapshots_if_changed(p_snapshots jsonb)
 returns integer
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  v_inserted int;
begin
  insert into public.tcgplayer_price_snapshots (
    pokemon_card_image_id,
    tcgplayer_product_id,
    sub_type_name,
    market_price_cents,
    low_price_cents,
    high_price_cents,
    direct_low_price_cents,
    ingested_at
  )
  select
    nullif(n.pokemon_card_image_id, '')::uuid,
    n.tcgplayer_product_id::bigint,
    n.sub_type_name,
    n.market_price_cents::int,
    n.low_price_cents::int,
    n.high_price_cents::int,
    n.direct_low_price_cents::int,
    n.ingested_at::timestamptz
  from jsonb_to_recordset(p_snapshots) as n(
    pokemon_card_image_id  text,
    tcgplayer_product_id   bigint,
    sub_type_name          text,
    market_price_cents     int,
    low_price_cents        int,
    high_price_cents       int,
    direct_low_price_cents int,
    ingested_at            text
  )
  left join lateral (
    select market_price_cents as last_price
    from   public.tcgplayer_price_snapshots s
    where  s.tcgplayer_product_id = n.tcgplayer_product_id::bigint
      and  s.sub_type_name        = n.sub_type_name
    order by s.ingested_at desc
    limit 1
  ) last_snap on true
  where last_snap.last_price is distinct from n.market_price_cents::int
    -- Low-value exclusion (LOW_VALUE_PRICE_THRESHOLD_CENTS = 99): do not record
    -- daily history for sub-$0.99 bulk commons. Null price keeps prior behavior
    -- (no basis to judge low-value).
    and (n.market_price_cents is null or n.market_price_cents::int >= 99);

  get diagnostics v_inserted = row_count;
  return v_inserted;
end;
$function$;

-- (2) One-time purge: delete stored history for any card/finish whose price has
--     never reached 99c. Idempotent — re-running only ever matches all-sub-99c
--     groups, and the function above prevents new ones from accumulating.
with low as (
  select tcgplayer_product_id, sub_type_name
  from public.tcgplayer_price_snapshots
  group by tcgplayer_product_id, sub_type_name
  having max(market_price_cents) < 99
)
delete from public.tcgplayer_price_snapshots s
using low
where s.tcgplayer_product_id = low.tcgplayer_product_id
  and s.sub_type_name        = low.sub_type_name;
