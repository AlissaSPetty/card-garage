-- ---------------------------------------------------------------------------
-- Header-search NAME SUGGESTIONS (2026-10-26, name-suggestions workstream)
-- ---------------------------------------------------------------------------
-- The header search bar shows up to 8 name suggestions from 3 typed
-- characters — "Pikachu ex (19)" — and clicking one runs an EXACT base-name
-- search on /search. That needs three things the catalog did not have:
--
--   1. A BASE NAME per card. TCGplayer names carry print-run and number
--      qualifiers ("Pikachu - 027/198", "Pikachu (Cosmos Holo)",
--      "Gigalith 53/98 (Prerelease) [Staff]") that would split one Pokémon
--      into hundreds of one-off suggestions. card_name_base() strips them and
--      is the ONE definition — the generated column, the view, the suggestion
--      table and the /search exact filter all go through it, which is what
--      makes "Pikachu (227)" mean exactly the 227 rows the click returns.
--   2. A small vocabulary to suggest FROM: pokemon_card_name_suggestions, one
--      row per distinct singles base name with its printing count (~4.3k rows
--      against a 32.8k-row catalog). Prefix-matching that is a few ms; a
--      group-by over the catalog per keystroke is not.
--   3. An RPC, suggest_card_names(), that does start-of-word prefix matching
--      and only when that finds nothing falls back to trigram fuzzy matching
--      (labelled "Did you mean" in the UI).
--
-- THE BASE-NAME RULE (measured against the real 32,828-row catalog, 28,040
-- singles), applied in this order:
--   a. drop everything from the first " - " (spaced dash) — the number / year
--      / theme-deck suffix: "Armarouge - 027/198", "Nemona - Pikachu 33",
--      "Basic Darkness Energy - Darkrai Deck";
--   b. drop (...) and [...] groups, INCLUDING an unclosed one: step (a) turns
--      "Psychic Energy (#10 - Latias)" into "Psychic Energy (#10", and the
--      catalog itself has "Deoxys (Delta Species" style names;
--   c. collapse whitespace and trim;
--   d. drop a trailing collector number written WITHOUT the spaced dash
--      ("Finizen 061/197", "Electivire- 43/147", "Ninetales -199/197",
--      "Multi Energy (Special) 93/100") — a slash form, optionally preceded
--      by a dash, letters allowed on either side ("SWSH284"-style);
--   e. drop a trailing dash-glued number ("Charizard ex -196",
--      "Rayquaza EX -BW47"). It requires whitespace BEFORE the dash, which is
--      what keeps "Team Galactic's Invention G-101 Energy Gain" and
--      "Technical Machine TS-1" intact.
-- (d) and (e) were added on measurement: without them 26 base names still
-- carried a collector number. Deliberately NOT stripped: an internal hyphen
-- ("Porygon-Z GX", "Ho-Oh"), a bare trailing number that is part of the
-- name ("Energy Removal 2", "Porygon2", "Fire Cube 01", "Pokegear 3.0",
-- "Alakazam E4"), and the mechanic suffixes ex / EX / V / VMAX / GX.
-- Result: 4,309 distinct singles base names, none empty.
--
-- CASE IS SIGNIFICANT, on purpose (operator decision): "Pikachu ex" (modern
-- ex mechanic) and "Pikachu EX" (the BW/XY-era EX) are different cards and
-- different suggestions. Known consequence, accepted: the catalog's own
-- inconsistent casing also survives — "Ho-Oh" (16) and "Ho-oh" (6) are two
-- suggestions. Fixing that is a data-curation question, not a rule change;
-- folding case would merge ex/EX.
--
-- SINGLES ONLY: `card_number is not null and card_number <> ''`, the exact
-- predicate the singles grid (pokemonDashboardGridFetch.ts) applies, so the
-- suggestion count equals what that grid returns for the same exact name.
-- ---------------------------------------------------------------------------

-- ----- 1. The one definition ------------------------------------------------

create or replace function public.card_name_base(p_name text)
returns text
language sql
immutable
parallel safe
set search_path = ''
as $$
  select btrim(
    regexp_replace(
      regexp_replace(
        btrim(
          regexp_replace(
            regexp_replace(
              regexp_replace(p_name, '\s+-\s+.*$', ''),
              '\([^)]*\)?|\[[^\]]*\]?', '', 'g'
            ),
            '\s+', ' ', 'g'
          )
        ),
        '(\s*-\s*|\s+)[A-Za-z]{0,5}\d+/[A-Za-z]{0,5}\d+$', ''
      ),
      '\s+-[A-Za-z]{0,5}\d+$', ''
    )
  );
$$;

comment on function public.card_name_base(text) is
  'Card name with print-run / collector-number qualifiers stripped (see
   20261083000000 for the measured rule). The ONE definition of a card''s base
   name: backs pokemon_card_images.name_base and pokemon_card_name_suggestions.
   Case-sensitive on purpose (ex vs EX are different cards). Changing it does
   NOT recompute the stored generated column — a rule change needs the column
   dropped and re-added in the same migration.';

-- Pure text function, reads nothing: no invariant-#9 concern, and anon needs
-- it to be callable for the generated column / view to be readable at all.
grant execute on function public.card_name_base(text) to anon, authenticated, service_role;

-- ----- 2. Stored generated column + index -----------------------------------

-- STORED so the /search exact filter (`name_base = 'Pikachu'` through the
-- view) is a btree lookup rather than a regex over every row. Adding it
-- rewrites the table once (~32k rows).
alter table public.pokemon_card_images
  add column if not exists name_base text
  generated always as (public.card_name_base(name)) stored;

-- Not partial: the singles predicate is applied on top by the caller, and a
-- partial index would only be chosen when the planner can prove the exact
-- predicate text implies it. ~32k short strings; small.
create index if not exists idx_pokemon_card_images_name_base
  on public.pokemon_card_images (name_base);

-- ----- 2b. Keep the no-op UPDATE suppressor working -------------------------
-- LOAD-BEARING, found by test rather than assumed: in a BEFORE trigger a
-- STORED generated column reads as NULL in NEW (it is computed after BEFORE
-- triggers run) while OLD carries the stored value. The suppressor from
-- 20260703045951 compares to_jsonb(new) against to_jsonb(old), so without this
-- every single nightly upsert would look like a material change — the heap
-- rewrite of all ~32k rows 4x/day that trigger exists to prevent, plus a bogus
-- updated_at bump and AFTER UPDATE triggers on every row. name_base is a pure
-- function of name, which IS compared, so excluding it loses nothing.
create or replace function public.pokemon_card_images_suppress_noop_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (to_jsonb(new) - 'updated_at' - 'name_base')
     = (to_jsonb(old) - 'updated_at' - 'name_base') then
    return null;  -- identical row: skip the heap write entirely
  end if;
  new.updated_at = now();
  return new;
end;
$$;

-- ----- 3. Expose name_base on the grid view ---------------------------------
-- Restated verbatim from 20260730000000 (the latest definition) with
-- name_base APPENDED as the last column — `create or replace view` may only
-- add columns at the end. security_invoker is restated; existing grants are
-- preserved by create-or-replace.
create or replace view public.pokemon_card_images_with_market_activity
with (security_invoker = true) as
select
  p.id,
  p.tcgplayer_product_id,
  p.tcgplayer_price_cents,
  p.tcgplayer_prices_by_finish,
  p.name,
  p.image_url,
  p.holo_image_url,
  p.reverse_holo_image_url,
  p.series,
  p.card_set,
  p.details,
  p.rarity,
  p.evolves_from,
  p.artist,
  p.card_number,
  p.set_release_date,
  p.created_at,
  p.updated_at,
  p.last_market_comp_at,
  p.last_sold_comp_at,
  p.tcgplayer_card_max_abs_price_delta_cents,
  p.tcgplayer_card_price_delta_sign,
  p.tcgplayer_delta_normal_cents,
  p.tcgplayer_delta_holo_cents,
  p.tcgplayer_delta_reverse_holo_cents,
  nullif(
    regexp_replace(
      split_part(btrim(coalesce(p.card_number, '')), '/', 1),
      '[^0-9]',
      '',
      'g'
    ),
    ''
  )::bigint as card_number_sort_primary,
  nullif(
    regexp_replace(
      split_part(btrim(coalesce(p.card_number, '')), '/', 2),
      '[^0-9]',
      '',
      'g'
    ),
    ''
  )::bigint as card_number_sort_secondary,
  p.name_base
from public.pokemon_card_images p;

comment on view public.pokemon_card_images_with_market_activity is
  'pokemon_card_images + materialized market/delta columns + card_number sort keys + name_base (20261083000000, the base name the header-search suggestions count and /search filters on). No joins — the live eBay-delta lateral join (card_max_abs_price_delta_cents/card_price_delta_sign, unused by any reader) was removed 2026-07-30 after it was found to run its correlated subquery on every row of every query through this view, including the count(*) pass behind every catalog grid page fetch.';

-- ----- 4. Suggestion vocabulary ----------------------------------------------

create table if not exists public.pokemon_card_name_suggestions (
  -- The base name exactly as card_name_base() produces it — case preserved.
  display_name text    primary key,
  -- lower(display_name): what prefix + fuzzy matching run against.
  name_lc      text    not null,
  -- Number of SINGLES rows whose name_base equals display_name exactly.
  card_count   integer not null
);

comment on table public.pokemon_card_name_suggestions is
  'One row per distinct singles base name (pokemon_card_images.name_base) with
   its printing count. Rebuilt daily by refresh_card_name_suggestions()
   (pg_cron). Public product vocabulary: anon + authenticated may SELECT; read
   by suggest_card_names() for the header-search suggestion list.';

-- Trigram GIN, fastupdate = off for the same reason as
-- idx_pokemon_card_name_tokens_trgm (20261064000000): the table is bulk
-- rewritten once a day and read on every keystroke, so GIN's pending list
-- only costs the plan.
create index if not exists idx_pokemon_card_name_suggestions_trgm
  on public.pokemon_card_name_suggestions
  using gin (name_lc extensions.gin_trgm_ops)
  with (fastupdate = off);

alter table public.pokemon_card_name_suggestions enable row level security;

-- Public vocabulary — every name in here is already public in card names —
-- so anon reads it, the same posture as pokemon_series_group. There is NO
-- write policy, and the legacy blanket grants (20260717000000's default
-- privileges hand anon/authenticated ALL on every new table) are revoked down
-- to SELECT, so a client write is a privilege error, not just an RLS miss.
drop policy if exists "anyone can read card name suggestions"
  on public.pokemon_card_name_suggestions;
create policy "anyone can read card name suggestions"
  on public.pokemon_card_name_suggestions
  for select
  to anon, authenticated
  using (true);

revoke all on public.pokemon_card_name_suggestions from anon, authenticated;
grant select on public.pokemon_card_name_suggestions to anon, authenticated;
grant all on public.pokemon_card_name_suggestions to service_role;

-- ----- 5. Rebuild -------------------------------------------------------------

create or replace function public.refresh_card_name_suggestions()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  -- Atomic by transaction (readers keep the old snapshot until commit), and
  -- `where true` because the API roles run with sql_safe_updates on — both
  -- exactly as refresh_card_name_tokens() (20261064000000).
  delete from public.pokemon_card_name_suggestions where true;

  insert into public.pokemon_card_name_suggestions (display_name, name_lc, card_count)
  select i.name_base, lower(i.name_base), count(*)::integer
  from public.pokemon_card_images i
  where i.card_number is not null
    and i.card_number <> ''
    and i.name_base is not null
    and i.name_base <> ''
  group by i.name_base;

  get diagnostics v_count = row_count;

  -- Fresh statistics in the same breath (see 20261064000000): without them
  -- the planner mis-costs the trigram index right after a rebuild. ANALYZE
  -- needs the table owner on PG15, hence SECURITY DEFINER.
  analyze public.pokemon_card_name_suggestions;

  return v_count;
end;
$$;

comment on function public.refresh_card_name_suggestions() is
  'Rebuilds pokemon_card_name_suggestions from pokemon_card_images.name_base
   (singles only). Cron-only (pg_cron job refresh-card-name-suggestions, daily
   07:50 UTC).';

-- Invariant #9: internal, not an API endpoint.
revoke execute on function public.refresh_card_name_suggestions() from public, anon, authenticated;
grant execute on function public.refresh_card_name_suggestions() to service_role;

-- ----- 6. Suggestion lookup ---------------------------------------------------

create or replace function public.suggest_card_names(p_term text, p_limit integer default 8)
returns table(display_name text, card_count integer, match_kind text)
language plpgsql
stable
security invoker
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_term   text;
  v_tokens text[];
  v_limit  integer;
begin
  v_limit := least(greatest(coalesce(p_limit, 8), 1), 20);

  -- Bounded input: anon-callable, so cap the work a caller can ask for.
  v_term := left(lower(btrim(coalesce(p_term, ''))), 60);

  -- Tokens are the complement of [^a-z0-9]+, so they are alphanumeric BY
  -- CONSTRUCTION and can carry no regex metacharacter into the '\m' pattern
  -- below — which is why no escaping is done. If this split is ever widened
  -- to keep a non-alphanumeric character, escaping must arrive in the same
  -- change (the cardNameSearch.ts phase-1 invariant). Capped at 8 tokens.
  v_tokens := array(
    select t
    from unnest(regexp_split_to_array(v_term, '[^a-z0-9]+')) with ordinality as u(t, n)
    where t <> ''
    order by n
    limit 8
  );

  -- Under 3 meaningful characters a suggestion list is noise.
  if coalesce(length(array_to_string(v_tokens, '')), 0) < 3 then
    return;
  end if;

  -- PREFIX: every typed token must start some word of the base name ('\m' is
  -- the start-of-word anchor), ANDed — the same semantics as
  -- nameSearchTokens() on the client.
  return query
    select s.display_name, s.card_count, 'prefix'::text
    from public.pokemon_card_name_suggestions s
    where not exists (
      select 1 from unnest(v_tokens) as t(tok)
      where s.name_lc !~ ('\m' || t.tok)
    )
    order by s.card_count desc, s.display_name asc
    limit v_limit;

  if found then
    return;
  end if;

  -- FUZZY fallback, only when prefix found nothing. Explicit
  -- strict_word_similarity() comparisons rather than the `<<%` operator: the
  -- operator reads pg_trgm.strict_word_similarity_threshold, and setting that
  -- GUC is the 42501 trap documented in 20261064000000. A seq scan over ~4.3k
  -- rows is cheap (a few ms, EXPLAIN-measured), so the trigram index is not
  -- needed on this path.
  --
  -- STRICT word similarity, chosen on measurement: plain word_similarity()
  -- matches the term against any substring, so "charzard" ranked "Hard Charm"
  -- ABOVE "Charizard" (it overlaps "hard"/"char"); strict compares against
  -- whole words and puts Charizard first. 0.3 is the floor that still admits
  -- a transposition ("pikahcu" -> Pikachu scores 0.33) while garbage
  -- ("qqqqzzzz", 0.09) returns nothing. Ranked by similarity — the "did you
  -- mean" order — then like the prefix path.
  v_term := array_to_string(v_tokens, ' ');
  return query
    select s.display_name, s.card_count, 'fuzzy'::text
    from (
      select x.display_name, x.card_count,
             extensions.strict_word_similarity(v_term, x.name_lc) as sim
      from public.pokemon_card_name_suggestions x
    ) s
    where s.sim >= 0.3
    order by s.sim desc, s.card_count desc, s.display_name asc
    limit v_limit;
end;
$$;

comment on function public.suggest_card_names(text, integer) is
  'Header-search name suggestions: up to p_limit (1..20, default 8) singles
   base names from pokemon_card_name_suggestions whose words are
   prefix-matched by every typed token (match_kind ''prefix'', ordered by
   card_count desc, display_name asc); only when that is empty, trigram
   strict_word_similarity >= 0.3 matches (match_kind ''fuzzy'', ordered by
   similarity desc, then card_count desc, display_name asc). Fewer
   than 3 alphanumeric characters returns nothing. SECURITY INVOKER: anon can
   already read the table, so no elevation and no invariant-#9 exception.';

revoke execute on function public.suggest_card_names(text, integer) from public;
grant execute on function public.suggest_card_names(text, integer) to anon, authenticated, service_role;

-- ----- 7. Schedule (invariant #3: pg_cron only) -------------------------------
-- 07:50 UTC, just after refresh-card-name-tokens (07:45), itself after the
-- second tcgcsv ingest burst's tail — rebuilt from a settled catalog. A plain
-- SQL function: called directly, no cron_post() hop. Re-runnable.
select cron.unschedule('refresh-card-name-suggestions')
where exists (select 1 from cron.job where jobname = 'refresh-card-name-suggestions');

select cron.schedule(
  'refresh-card-name-suggestions',
  '50 7 * * *',
  $$select public.refresh_card_name_suggestions()$$
);

-- Populate on apply, or suggestions are empty until 07:50 UTC.
select public.refresh_card_name_suggestions();
