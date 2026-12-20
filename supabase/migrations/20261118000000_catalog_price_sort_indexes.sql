-- ---------------------------------------------------------------------------
-- 20261118000000_catalog_price_sort_indexes.sql
--
-- Index the singles grid's unfiltered price sorts.
--
-- WHY. The singles grid's price_high / price_low sorts (pokemonDashboardGridFetch.ts:
-- `order tcgplayer_price_cents {desc|asc} nulls last, card_number_sort_*, name`)
-- had no usable index when not scoped to a set/series, so every page was a seq
-- scan + top-N sort of the whole of pokemon_card_images. That was invisible
-- while the heap stayed cached; on 2026-12-20, after an 11-day
-- idle-in-transaction session was killed and autovacuum cleared ~320k dead
-- tuples, the 340 MB heap fell out of cache and the scan ran at disk speed:
-- 31 s (EXPLAIN ANALYZE as anon), i.e. statement timeouts on both sorts.
-- With these indexes the planner reads in price order and incremental-sorts
-- the tiebreaks: 0.6 ms / 0.9 ms, 0.2-0.4 s through PostgREST.
--
-- WHY TWO. Both sorts are NULLS LAST, so one index cannot serve both: a
-- backward scan of (price desc nulls last) yields asc NULLS FIRST.
--
-- PROD. Both indexes were built by hand with CREATE INDEX CONCURRENTLY on
-- 2026-12-20 (11 s, no write lock) before this file was pushed, so here
-- `if not exists` is a no-op on prod; it builds them on a fresh replay.
-- (CONCURRENTLY cannot run inside a migration's transaction.)
--
-- ALSO: pg_repack. The same day pokemon_card_images was rewritten online with
-- pg_repack (heap 338 MB -> 31 MB, total 412 -> 43 MB, 33,178 rows, 36 s; the
-- sealed view seq-scans the table, so its default sort dropped from 2-3 s to
-- ~0.3 s). The extension was created on prod for that; recorded here so a
-- replay matches. It lives in its own `repack` schema and exposes nothing
-- through PostgREST. How to run it: docs/OPERATIONS.md Ops Runbook.
-- ---------------------------------------------------------------------------

set local lock_timeout = '5s';

create extension if not exists pg_repack;

create index if not exists idx_pokemon_card_images_price_desc
  on public.pokemon_card_images (tcgplayer_price_cents desc nulls last);

create index if not exists idx_pokemon_card_images_price_asc
  on public.pokemon_card_images (tcgplayer_price_cents asc nulls last);
