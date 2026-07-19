-- Grid name-search timeout fix (2026-07-19).
--
-- The dashboard grid's name filter builds `ilike '%term%'` contains-patterns
-- (ilikeContainsPattern() in listing-admin/src/pokemonDashboardGridFetch.ts).
-- No btree index can serve a contains-pattern — the old lower(name) btree was
-- dropped as unusable-for-this in 20260703045951 — so every name search
-- seq-scanned all ~250k rows of pokemon_card_images and, combined with the
-- grid's (former) exact count, routinely blew the API roles' statement_timeout
-- (~3s anon since public browsing / ~8s authenticated): users saw
-- "canceling statement due to statement timeout" while the grid loaded.
--
-- pg_trgm's GIN opclass indexes trigrams, which DOES serve ilike '%term%'.
-- Shipped alongside the frontend switching both grid fetches from
-- count: "exact" to count: "estimated" — together they make name search
-- index-backed and count-cheap.

create extension if not exists pg_trgm with schema extensions;

create index if not exists idx_pokemon_card_images_name_trgm
  on public.pokemon_card_images
  using gin (name extensions.gin_trgm_ops);
