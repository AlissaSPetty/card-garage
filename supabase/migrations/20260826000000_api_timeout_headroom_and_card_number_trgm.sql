-- Grid load follow-up (2026-07-19, part 3 — after 20260824000000/20260825000000):
-- statement-timeout headroom + the last unindexed grid ilike.
--
-- 1) API-role statement_timeout headroom. Prod ran at the Supabase defaults
--    (anon 3s, authenticated 8s). The real fixes for the grid's "canceling
--    statement due to statement timeout" errors are the estimated counts +
--    indexes + summary tables shipped in parts 1-2 — this raise is HEADROOM,
--    not the fix: under the documented Disk IO pressure (20260823000000, a
--    5 MB/s baseline budget), a healthy index-backed query can still
--    occasionally take multi-second IO waits, and public browsing puts every
--    logged-out visitor under the tightest (3s) ceiling. anon gets parity
--    with the old authenticated default (8s — anon IS the product's public
--    browse experience by explicit decision, 20260810000000); authenticated
--    gets 15s. Deliberately NOT higher: the timeout is the backstop that
--    keeps a pathological query from occupying a pooled connection
--    indefinitely. If timeouts recur after parts 1-2 are deployed, find the
--    unindexed query — don't raise these again blindly.
--    (Role settings apply on new connections; existing pooled sessions pick
--    them up as they cycle.)

alter role anon set statement_timeout = '8s';
alter role authenticated set statement_timeout = '15s';

-- Prompt PostgREST to cycle/reload so the new role settings land promptly.
notify pgrst, 'reload config';

-- 2) Card # search trgm index. The grid's Card # filter builds the same
--    `ilike '%term%'` contains-pattern as the name filter (addIlike() in
--    pokemonDashboardGridFetch.ts). It's usually scoped to a set (default
--    landing filters), but with series/set cleared it seq-scanned the whole
--    table exactly like name search did before 20260824000000. Same fix.
--    (pg_trgm is already installed in schema `extensions` by 20260824000000.
--    Note trigram indexes only engage for search terms of 3+ characters —
--    a 1-2 char card-number search still scans; acceptable, since short
--    inputs are typically typed on the way to a longer one.)

create index if not exists idx_pokemon_card_images_card_number_trgm
  on public.pokemon_card_images
  using gin (card_number extensions.gin_trgm_ops);
