-- Speed up dashboard grid first load, item 5 (TEMP_GRID_LOAD_PLAN.md):
-- list_recent_tcgplayer_ingest_dates() did `select distinct date_trunc(...)
-- ... order by ... limit p_count`, which Postgres can't satisfy from the
-- ingested_at index without a full sort of every distinct hour (1.7s cold).
-- Rewritten as a loose ("skip scan") index scan: walk backwards from the max
-- ingested_at bucket, probing the index once per bucket instead of sorting
-- the whole distinct set. Same signature and output shape.

create or replace function public.list_recent_tcgplayer_ingest_dates(p_count int default 2)
returns table(ingest_time timestamptz)
language sql
stable
security invoker
set search_path = public
as $$
  with recursive buckets as (
    (
      select date_trunc('hour', max(ingested_at)) as ingest_time
      from public.tcgplayer_price_snapshots
      where ingested_at is not null
    )
    union all
    (
      select date_trunc('hour', t.ingested_at)
      from buckets b
      cross join lateral (
        select ts.ingested_at
        from public.tcgplayer_price_snapshots ts
        where ts.ingested_at is not null
          and ts.ingested_at < b.ingest_time
        order by ts.ingested_at desc
        limit 1
      ) t
      where b.ingest_time is not null
    )
  )
  select ingest_time
  from buckets
  where ingest_time is not null
  limit p_count;
$$;

grant execute on function public.list_recent_tcgplayer_ingest_dates(int) to authenticated;
