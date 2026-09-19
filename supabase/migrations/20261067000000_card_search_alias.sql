-- ---------------------------------------------------------------------------
-- Catalog search aliases (2026-09-18, fuzzy search P4 — the last rung)
-- ---------------------------------------------------------------------------
-- `surging sparks etb` returns ZERO rows, and nothing built so far reaches it.
-- The relaxation ladder (cardNameSearch.ts) tries the phrase, then every token
-- as a whole word, then as a prefix — all empty, because no product is NAMED
-- "etb". Typo correction (20261064000000) then correctly refuses to touch it:
-- `etb` IS a real catalog token, appearing literally in 2 product names.
--
-- It is not a misspelling. It is an ABBREVIATION, and no amount of fuzzy
-- matching reaches one — "etb" and "elite trainer box" share no trigrams.
-- Sealed collectors talk in abbreviations (ETB, BB, UPC, PC); the catalog
-- talks in TCGplayer's full product names. This table is the translation, and
-- it is the "sealed products are very specific about nomenclature" half of the
-- original complaint.
--
-- SHAPE: A CURATED TABLE, like pokemon_series_group, set_release_date_override
-- and pokemon_card_price_override. Vocabulary cannot be derived — "etb" is not
-- an edit of, a prefix of, or similar to its expansion; the only thing that
-- knows they mean the same is a person. Do not try to mine it.
--
-- THIS IS THE ONE CURATION SITE. A new abbreviation is ONE INSERT here and
-- nothing alarms on a missing one — the same accepted limit the three tables
-- above carry. The operator's FEED for new aliases is the operator-only view
-- `admin_search_zero_results` (20261002000000), which is what closes the loop:
-- a failing search reports itself, an operator reads the list, one INSERT
-- fixes it for everyone. Aim a periodic look there at exactly this.
--
-- WHERE IT APPLIES: tier 3 ONLY — the rescue stage, reached solely when tiers
-- 0-2 have already returned nothing. It is NEVER a pre-pass over every query.
-- Expanding unconditionally would break the ladder's load-bearing guarantee
-- that a query which works today keeps its exact result set, and would punish
-- the person who meant `pc` literally. Because rescue only runs against an
-- empty grid, a WRONG expansion costs the user nothing — they had zero results
-- either way.
--
-- RLS: anon + authenticated SELECT. This is public product vocabulary that the
-- BROWSER reads directly (unlike pokemon_card_name_tokens, which is deny-all
-- and reachable only through a definer RPC, and unlike the operator-only
-- override tables). Same posture as pokemon_series_group / pokemon_set_images.
-- ---------------------------------------------------------------------------

create table if not exists public.card_search_alias (
  -- What a person types. Lowercase alphanumeric words, single-spaced.
  alias      text primary key,
  -- What the catalog calls it. Same shape; may be several words.
  expansion  text        not null,
  -- Why this row exists / what it was measured at. For the next reader.
  note       text,
  created_at timestamptz not null default now(),

  -- BOTH columns are constrained to the exact shape nameSearchTokens() would
  -- produce, and that is load-bearing twice over: the alias can be matched
  -- against tokenized input without re-normalising, and the expansion drops
  -- into a search term that is still `[a-z0-9 ]` only — which is what
  -- preserves the phase-1 invariant that a search token can carry no regex
  -- metacharacter and therefore needs no escaping. Widen this and the
  -- escaping has to arrive in the SAME change.
  constraint card_search_alias_alias_shape
    check (alias ~ '^[a-z0-9]+( [a-z0-9]+)*$'),
  constraint card_search_alias_expansion_shape
    check (expansion ~ '^[a-z0-9]+( [a-z0-9]+)*$'),
  -- An alias that expands to itself is a no-op that would make the rescue
  -- notice claim a rewrite it did not make.
  constraint card_search_alias_not_identity
    check (alias <> expansion)
);

comment on table public.card_search_alias is
  'Hand-curated search vocabulary: a collector''s abbreviation -> the words
   TCGplayer actually puts in the product name ("etb" -> "elite trainer box").
   Applied ONLY at the search ladder''s rescue stage, after tiers 0-2 have
   returned nothing — never as a pre-pass, which would change result sets for
   queries that already work. THIS IS THE ONE CURATION SITE: a new abbreviation
   is one INSERT and nothing alarms on a missing one; the operator''s feed is
   the admin_search_zero_results view. Both columns are CHECKed to lowercase
   single-spaced alphanumeric words so they tokenize identically to
   nameSearchTokens() and can carry no regex metacharacter.';

comment on column public.card_search_alias.note is
  'Free text for the operator: why the row exists, and what it measured when
   it was added. Never read by code.';

alter table public.card_search_alias enable row level security;

-- Public product vocabulary, read by the browser directly. Mirrors
-- pokemon_series_group / pokemon_set_images, NOT the operator-only override
-- tables and NOT pokemon_card_name_tokens (deny-all, definer-RPC only).
create policy card_search_alias_public_read
  on public.card_search_alias for select
  to anon, authenticated
  using (true);

-- Belt and braces: 20260717000000's default privileges hand every new table
-- `grant all` to anon/authenticated, so without this an anon/authenticated
-- role technically HOLDS insert/update/delete privilege on this table — RLS
-- (no write policy above) is what actually blocks it, but revoking the
-- unused grant means a future RLS mistake isn't the only thing standing
-- between anon and a write here.
revoke all on public.card_search_alias from anon, authenticated;
grant select on public.card_search_alias to anon, authenticated;
grant all    on public.card_search_alias to service_role;
-- No INSERT/UPDATE/DELETE policy at all: curation happens in a migration or
-- as service_role, exactly like the other curated tables.

-- ----- Seed ----------------------------------------------------------------
-- Every row measured against the real 32,828-row catalog on 2026-09-18. The
-- hit count is the number of catalog rows the EXPANSION matches; an alias that
-- expanded to nothing would be worse than no alias at all, so anything at zero
-- was dropped rather than shipped hopefully.
insert into public.card_search_alias (alias, expansion, note) values
  ('etb',             'elite trainer box',         'measured 2026-09-18: expansion matches 321 rows; the literal token "etb" appears in only 2 product names, which is why typo correction can never rescue it'),
  ('etbs',            'elite trainer box',         'plural of the above — 321 rows; "etbs" is not a catalog token at all (0 literal matches)'),
  ('bb',              'booster box',               'measured 2026-09-18: 173 rows; "bb" is not a catalog token (0 literal matches)'),
  ('pc',              'pokemon center',            'measured 2026-09-18: 157 rows; "pc" appears literally in 1 product name, which tier 0 still serves first'),
  ('bnb',             'build battle',              'measured 2026-09-18: 107 rows; "bnb" is not a catalog token (0 literal matches)'),
  ('build and battle','build battle',              'the spelled-out form — TCGplayer names it "Build & Battle", and the "&" tokenizes away, so the typed "and" has to as well; 107 rows'),
  ('upc',             'ultra premium collection',  'measured 2026-09-18: 34 rows; "upc" is not a catalog token (0 literal matches)'),
  ('ptcg',            'pokemon',                   'measured 2026-09-18: 670 rows. Deliberately NOT paired with a "tcg" -> "pokemon" alias: that one is too generic and would rewrite queries about other games'),
  ('pokeball',        'poke ball',                 'measured 2026-09-18: the catalog spells it as two words (385 rows) but people type one (1 literal row); "pokeball tin" goes 0 -> 46')
on conflict (alias) do nothing;
