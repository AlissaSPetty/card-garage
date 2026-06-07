-- Change snapshot writes to only occur when price actually changes.
--
-- Previously: pokemon-card-images-ingest inserted a new tcgplayer_price_snapshots
-- row for every card/finish on every ingest run regardless of whether the price moved.
-- At 4x/day × ~750k rows per run this produced ~3M writes/day for mostly unchanged data.
--
-- New behaviour: only insert a snapshot row when market_price_cents differs from the
-- most recent stored value for that (tcgplayer_product_id, sub_type_name) pair.
-- Cards with stable prices generate zero writes; cards that moved generate one row.
-- This produces a true change-log that is also a better price-history signal:
-- the delta columns show "how much did the price move since it last changed"
-- rather than "vs yesterday regardless of movement."
--
-- Implementation: a single RPC the Edge Function calls per chunk instead of a direct
-- INSERT. The LATERAL lookup per row uses the existing compound index so it is a fast
-- index seek per product+finish, not a sequential scan.

begin;

-- Existing index covers the LATERAL lookup efficiently:
--   idx_tcgplayer_price_snapshots_product_ingested
--   ON tcgplayer_price_snapshots (tcgplayer_product_id, sub_type_name, ingested_at DESC)
-- No new index needed.

create or replace function public.insert_tcgplayer_snapshots_if_changed(
  p_snapshots jsonb   -- array of snapshot objects (matches TcgplayerSnapshotInsert)
)
returns int           -- number of rows actually inserted
language plpgsql
security definer
set search_path = public
as $$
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
  -- For each incoming row, look up the most recent stored price for that product+finish.
  -- Uses idx_tcgplayer_price_snapshots_product_ingested (index seek, not seq scan).
  left join lateral (
    select market_price_cents as last_price
    from   public.tcgplayer_price_snapshots s
    where  s.tcgplayer_product_id = n.tcgplayer_product_id::bigint
      and  s.sub_type_name        = n.sub_type_name
    order by s.ingested_at desc
    limit 1
  ) last_snap on true
  -- Insert only when the price has changed (or there is no prior row).
  -- IS DISTINCT FROM treats NULL correctly: two NULLs are considered equal,
  -- so a null→null transition (no price data) does not create a spurious row.
  where last_snap.last_price is distinct from n.market_price_cents::int;

  get diagnostics v_inserted = row_count;
  return v_inserted;
end;
$$;

comment on function public.insert_tcgplayer_snapshots_if_changed(jsonb) is
  'Inserts tcgplayer_price_snapshots rows only for card/finish combinations where '
  'market_price_cents has changed since the last stored snapshot. Returns the number '
  'of rows actually written. Called by pokemon-card-images-ingest per chunk.';

-- Service role only — Edge Functions run as service role, React app cannot call this.
revoke execute on function public.insert_tcgplayer_snapshots_if_changed(jsonb)
  from public, anon, authenticated;
grant  execute on function public.insert_tcgplayer_snapshots_if_changed(jsonb)
  to service_role;

commit;
