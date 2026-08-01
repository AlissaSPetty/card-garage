-- 20261004000000_market_comps_next_cards_crawl_index.sql
--
-- WHY
-- ---
-- After 20261001000000 rerouted the BIN crawl trickle (market-comps-ingest-
-- trickle) off a raw net.http_post onto private.cron_post, the digest began
-- reporting a daily CRITICAL cron_http_failures for that job:
--
--   500 {"error":"canceling statement due to statement timeout"}
--   (plus occasional null / "request timed out" at cron_post's 150 s wait)
--
-- The reroute did not break anything new — it made a pre-existing problem
-- VISIBLE. Under the old 5000 ms raw timeout every invocation was killed at 5 s
-- and recorded nothing (a raw call never writes to cron_http_errors); with
-- cron_post's 150 s budget the function now runs long enough to trip a Postgres
-- statement_timeout on its card-selection query.
--
-- The offending statement is market_comps_next_cards, the stale-first selector
-- market-comps-ingest calls every tick. It joins pokemon_card_images to
-- pokemon_card_market_refresh, filters to the due-set (next_active_refresh_at
-- <= now()) and ORDERs BY a CASE-over-refresh_tier expression before LIMIT 20.
-- No plain index could serve that ORDER BY, so the planner materialized and
-- sorted the ENTIRE due-set on every tick. Measured on prod 2026-07-31:
-- due-set = 31,277 rows, and the RPC took ~3,040 ms warm touching ~18,100
-- buffers (141 MB of pages) just to return 20 rows. Because the trickle posts
-- no cursor it re-runs this same head-of-stale-order query every 10 minutes, so
-- it failed deterministically all day, not intermittently.
--
-- WHAT
-- ----
-- An index matching the RPC's sort order so LIMIT 20 stops early instead of
-- sorting 31k rows, plus a one-line realignment of the RPC's ORDER BY so it is
-- index-able.
--
-- The realignment: the old ORDER BY sorted on
-- coalesce(last_active_ingest_at, 'epoch'::timestamptz). That expression CANNOT
-- be indexed — the text->timestamptz cast is STABLE and index expressions must
-- be IMMUTABLE. But `coalesce(x, 'epoch') ASC` is exactly equivalent to
-- `x ASC NULLS FIRST` (epoch is the minimum; nulls sort first), so we order by
-- the raw column NULLS FIRST and index it the same way. Semantics are
-- identical, and the returned sort_ts column keeps its coalesce so the weekly
-- orchestrator's keyset cursor logic (jobid 10) is untouched. Equivalence rests
-- on no real last_active_ingest_at being exactly the epoch, which is safe for
-- ingest timestamps.
--
-- Verified on prod (2026-07-31), function-level EXPLAIN of
-- market_comps_next_cards(null, null, 20): ~3,040 ms / 18,118 buffers ->
-- ~95 ms / 1,433 buffers (an Index Scan on idx_pcmr_crawl_order driving a
-- nested loop that walks ~47 due rows to fill LIMIT 20).
--
-- NOTE: CREATE INDEX CONCURRENTLY cannot run inside a transaction, and both the
-- Supabase SQL editor and `supabase db push` wrap statements in one, so this
-- uses a plain CREATE INDEX. The index is small (3 narrow columns over one row
-- per card) and the build's brief ACCESS EXCLUSIVE lock is acceptable. On prod
-- the index was built live via `create index concurrently` before this
-- migration ran, so `if not exists` makes this a no-op there.

create index if not exists idx_pcmr_crawl_order
  on public.pokemon_card_market_refresh
  ( (case refresh_tier when 'hot' then 0 when 'normal' then 1 when 'cold' then 2 end),
    last_active_ingest_at asc nulls first,
    pokemon_card_image_id );

comment on index public.idx_pcmr_crawl_order is
  'Serves market_comps_next_cards'' ORDER BY (tier rank, last_active_ingest_at '
  'nulls first, id) so the BIN crawl trickle''s LIMIT stops early instead of '
  'sorting the whole due-set every tick — see 20261004000000.';

-- RPC realigned onto the indexable ORDER BY. Body is otherwise identical to
-- 20260727000000; only the sort key changed
-- (coalesce(last_active_ingest_at,'epoch') asc -> last_active_ingest_at asc
-- nulls first). The SELECT still returns coalesce(...) as sort_ts for cursor
-- continuity.
create or replace function public.market_comps_next_cards(
  p_cursor_last_at timestamptz,
  p_cursor_id uuid,
  p_limit int
)
returns table (
  id uuid,
  name text,
  card_set text,
  card_number text,
  sort_ts timestamptz
)
language sql
stable
security invoker
set search_path = public
as $$
  with ranked as (
    select
      p.id,
      p.name,
      p.card_set,
      p.card_number,
      r.last_active_ingest_at,
      coalesce(r.last_active_ingest_at, 'epoch'::timestamptz) as sort_ts,
      r.refresh_tier,
      r.next_active_refresh_at
    from public.pokemon_card_images p
    inner join public.pokemon_card_market_refresh r
      on r.pokemon_card_image_id = p.id
    where p.tcgplayer_price_cents >= 100 or p.tcgplayer_price_cents is null
  ),
  due as (
    select * from ranked
    where next_active_refresh_at <= now()
  )
  select d.id, d.name, d.card_set, d.card_number, d.sort_ts
  from due d
  where
    (p_cursor_last_at is null and p_cursor_id is null)
    or ((d.sort_ts, d.id) > (p_cursor_last_at, p_cursor_id))
  order by
    case d.refresh_tier
      when 'hot' then 0
      when 'normal' then 1
      when 'cold' then 2
    end,
    d.last_active_ingest_at asc nulls first,
    d.id asc
  limit greatest(1, least(coalesce(p_limit, 1), 100));
$$;

comment on function public.market_comps_next_cards(timestamptz, uuid, int) is
  'Stale-first BIN crawl selector for market-comps-ingest. ORDER BY realigned '
  'to last_active_ingest_at NULLS FIRST (from coalesce(...,''epoch'')) so it is '
  'served by idx_pcmr_crawl_order — see 20261004000000. sort_ts return column '
  'keeps the coalesce for keyset-cursor continuity.';

-- create or replace preserves the existing ACL; re-asserted for fresh-DB
-- self-sufficiency (service_role is the only caller — market-comps-ingest uses
-- the service client).
grant execute on function public.market_comps_next_cards(timestamptz, uuid, int)
  to service_role;
