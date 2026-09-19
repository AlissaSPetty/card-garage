-- ---------------------------------------------------------------------------
-- Catalog rarity vocabulary (2026-09-18, fuzzy search P5 — the rarity column)
-- ---------------------------------------------------------------------------
-- `charizard illustration rare` returns ZERO rows at every rung of the search
-- ladder, and every earlier phase was powerless over it: rarity lives in
-- `pokemon_card_images.rarity` and NEVER in `name`. No amount of tokenizing,
-- relaxing, correcting or aliasing can find a word in a column it is not in.
-- So the words are ROUTED to the rarity column instead — deliberately NOT
-- dropped, which would silently discard part of what the user typed.
--
-- This RPC is the vocabulary that routing matches against, and the option list
-- for the toolbar's Rarity control. ONE read serves both (cardRarities.ts).
--
-- WHY AN RPC AND NOT A CLIENT-SIDE `group by`: PostgREST cannot aggregate, and
-- the client would otherwise have to page the whole 32.8k-row catalog to learn
-- 28 distinct strings. It is also NOT a hardcoded TypeScript list: the catalog
-- is where rarity values come from, and a new Scarlet & Violet-era rarity must
-- appear in the dropdown by ingesting, not by a code change.
--
-- SECURITY INVOKER, and that is the point: anon can ALREADY `select rarity from
-- pokemon_card_images` (public browsing, 20260810000000), so this function
-- needs no elevation whatsoever. It therefore raises no invariant-#9 question —
-- there is nothing here a caller could not do by hand, and no definer context
-- to revoke. Do not "harden" it into SECURITY DEFINER; that would ADD the
-- obligation, not remove one.
--
-- SINGLES ONLY (non-blank card_number), and that is load-bearing for routing:
-- sealed rows carry blank / `Code Card` / `Promo` rarity, so routing a typed
-- rarity word in sealed mode would guarantee zero results. Measured
-- 2026-09-18: the full table has 30 distinct values, of which `Code Card`
-- (1,263) and `None` (111) are SEALED-ONLY — excluding the sealed side drops
-- exactly those two, leaving the 28 a singles search can ever usefully match.
--
-- PERFORMANCE: a 12 ms HashAggregate over a seq scan (measured, EXPLAIN
-- ANALYZE, 3,776 buffers). NO INDEX — a full group-by reads every row no
-- matter what, and the frontend caches the 28 rows for hours. An index on
-- `rarity` would also not help the `.in('rarity', …)` filter the routing
-- applies: that always rides on top of a name/delta index (measured 0.9 ms for
-- `charizard` + 2 rarities, 5 ms for a rarity-only grid page).
-- ---------------------------------------------------------------------------

create or replace function public.list_pokemon_card_rarities()
returns table (rarity text, card_count integer)
language sql
stable
security invoker
set search_path = ''
as $$
  select p.rarity, count(*)::integer as card_count
  from public.pokemon_card_images p
  where p.card_number is not null
    and p.card_number <> ''
    and p.rarity is not null
    and p.rarity <> ''
  group by p.rarity
  -- Count desc: the dropdown reads as "the rarities this catalog is mostly
  -- made of" first, and the count is shown beside each option. Name is the
  -- tiebreak so the order is total and the list never shuffles between reads.
  order by count(*) desc, p.rarity asc
$$;

comment on function public.list_pokemon_card_rarities() is
  'Distinct SINGLES rarity values with card counts, most common first. Two
   consumers, one read (listing-admin/src/cardRarities.ts): the catalog
   toolbar''s Rarity filter options, and the closed vocabulary that fuzzy
   search phase 5 matches typed rarity words against before routing them to
   the rarity column. SINGLES ONLY on purpose — sealed rows carry blank /
   "Code Card" / "Promo" rarity, so routing a rarity word in sealed mode would
   guarantee zero rows. SECURITY INVOKER because anon can already select this
   column directly (20260810000000); it needs no elevation and therefore
   carries no invariant-#9 revoke obligation.';

-- Catalog search is public, so its vocabulary is too. No revoke: an INVOKER
-- function reading an anon-readable column is not a privilege surface.
grant execute on function public.list_pokemon_card_rarities() to anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Rarity abbreviations for card_search_alias (same phase, same apply)
-- ---------------------------------------------------------------------------
-- Routing matches typed WORDS against the rarity VALUES above, so it already
-- handles every spelled-out form ("illustration rare", "ace spec"). It cannot
-- handle an ABBREVIATION, for the same reason phase 4 exists: "sir" shares no
-- trigrams with "special illustration rare", and only a person knows they mean
-- the same thing. These rows compose the two mechanisms — the alias expands at
-- the START of the rescue step, and routing then consumes the words it
-- produced — so an abbreviation costs no new machinery.
--
-- Measured against the real 32,828-row catalog on 2026-09-18. Every candidate
-- had to clear TWO bars, not one:
--   1. the expansion must route to a real rarity with rows (an alias that
--      expands to nothing is worse than no alias — it rewrites the query AND
--      still shows an empty grid);
--   2. the alias must actually be REACHABLE, i.e. the typed query must come up
--      empty at tiers 0-2, or rescue never runs and the row is dead weight.
--
-- Bar 2 is what killed the obvious candidate: `alt art` lands at TIER 2 with
-- 82 rows, because "Alternate Art" / "Alternate Full Art" are real TCGplayer
-- NAME qualifiers ("Mew VMAX (Alternate Art Secret)"). Those matches are the
-- right answer and rescue is never reached, so `alt art` -> `illustration
-- rare` was DROPPED rather than shipped hopefully. Do not add it.
--
-- Also deliberately omitted: `ir` / `ur` / `hr` (two-letter, and a bare `ir`
-- already substring-matches 1,638 names — too collision-prone to curate
-- blind), and `gold rare` -> `hyper rare` (the recall is measurable, the
-- nomenclature equivalence is not — it is community slang I could not verify,
-- and the rule here is measure it or drop it). Each is ONE INSERT if an
-- operator later decides otherwise; `admin_search_zero_results` is the feed.
insert into public.card_search_alias (alias, expansion, note) values
  ('sir',     'special illustration rare',
   'measured 2026-09-18: routes to 229 singles. A bare "sir" already matches 96 names as a substring (Pinsir, Clodsire), so tier 0 serves those first and this alias only ever fires on a query that found nothing — e.g. "charizard sir" 0 -> 4'),
  ('sar',     'special illustration rare',
   'the Japanese-print name for the same thing (Special Art Rare); 229 singles. Bare "sar" matches 51 names at tier 0, and "charizard sar" is 0 at every rung -> 4'),
  ('acespec', 'ace spec',
   'measured 2026-09-18: "acespec" as one word appears in ZERO names at any tier, and the two-word form routes to 58 ACE SPEC Rare singles. The spelled-out "ace spec" already routes without an alias')
on conflict (alias) do nothing;
