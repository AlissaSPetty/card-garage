-- Returns the N most recent distinct hourly ingest timestamps from tcgplayer_price_snapshots.
-- Used by the Hot 24 widget to display the "from / to" ingest window for price deltas.
create or replace function public.list_recent_tcgplayer_ingest_dates(p_count int default 2)
returns table(ingest_time timestamptz)
language sql
stable
security invoker
as $$
  select distinct date_trunc('hour', ingested_at) as ingest_time
  from public.tcgplayer_price_snapshots
  where ingested_at is not null
  order by ingest_time desc
  limit p_count;
$$;

grant execute on function public.list_recent_tcgplayer_ingest_dates(int) to authenticated;
