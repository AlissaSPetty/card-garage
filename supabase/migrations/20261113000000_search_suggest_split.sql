-- ---------------------------------------------------------------------------
-- Header-search suggestions: Cards + Sealed sections, case-merged
-- (2026-12-09, search-suggest-split workstream)
-- ---------------------------------------------------------------------------
-- The header dropdown (SiteHeader.tsx SearchCombobox, nameSuggestions.ts)
-- suggested only singles base names, case-sensitively, 8 at a time
-- (20261083000000). It now shows TWO sections — Cards first, then Sealed
-- products — max 5 names each, with a "View more" row when a section has more
-- than 5 matches. This migration supplies the data side:
--
--   1. Two STORED generated, btree-indexed columns on pokemon_card_images:
--        name_base_lc = lower(card_name_base(name))   — the case-folded card
--                       base name; the /search exact filter for a Cards pick
--                       is `name_base_lc = lower(<picked name>)`.
--        name_lc      = lower(btrim(<name, whitespace collapsed>)) — the
--                       case-folded FULL name; the exact filter for a Sealed
--                       pick. Sealed deliberately does NOT go through
--                       card_name_base(): that strips everything after " - "
--                       and every (...) group, which would mangle names like
--                       "Pokemon Center Elite Trainer Box (Surging Sparks)".
--      Both are appended to the END of pokemon_card_images_with_market_activity
--      and pokemon_sealed_products_browse.
--   2. A NEW vocabulary table, pokemon_search_name_suggestions, keyed on
--      (kind, name_lc) with kind 'card' | 'sealed'.
--   3. A NEW RPC, suggest_search_names(p_term, p_per_kind default 5).
--
-- ADDITIVE ON PURPOSE, so this can be pushed before the frontend deploys:
-- pokemon_card_name_suggestions and suggest_card_names() are left exactly as
-- 20261083000000 built them (case-sensitive, singles only) and are still
-- rebuilt nightly, because the frontend currently in production calls
-- suggest_card_names() and filters `name_base = <display_name>`
-- case-sensitively. Re-keying THAT table case-insensitively would have made
-- the old dropdown show "Charizard ex (29)" and the old /search return 18.
-- A later cleanup migration (after the new frontend is live) drops
-- suggest_card_names(), pokemon_card_name_suggestions and the old half of
-- refresh_card_name_suggestions(). That is why this is a replacement table
-- rather than an ALTER of the old one.
--
-- CASE IS NOW FOLDED — REVERSING 20261083000000's "CASE IS SIGNIFICANT, on
-- purpose (operator decision)". The operator approved the reversal
-- (2026-12-09): "Charizard ex" and "Charizard EX" are ONE suggestion whose
-- count is the sum, and picking it returns BOTH printings' cards. The ex/EX
-- distinction the old note protected is visible on every card tile; the
-- suggestion's job is "find this Pokémon", and the catalog's own casing drift
-- (Ho-Oh 16 / Ho-oh 6, "Charizard G LV.X" / "Charizard G Lv.X") made the
-- split read as duplicates. Display casing of a merged group = the casing
-- with the most catalog rows; tie -> alphabetical under COLLATE "C" (byte
-- order, so the tiebreak is identical on every database regardless of its
-- default collation — under "C" uppercase sorts first).
-- Measured on the real catalog (32,828 rows, local stack): 4,313
-- case-sensitive card base names -> 4,214 case-folded (97 merged groups);
-- 2,562 sealed browse rows -> 2,561 sealed suggestion names.
--
-- card_name_base() itself is UNCHANGED (still case-preserving): name_base and
-- every caller of it keep their meaning, and the old RPC keeps working.
-- ---------------------------------------------------------------------------

-- ----- 1. Generated columns + indexes ---------------------------------------
-- Rewrites the table once (~33k rows), as 20261083000000 did for name_base.
-- A generated column cannot reference another generated column, hence
-- lower(card_name_base(name)) rather than lower(name_base). lower() over the
-- catalog: no row carries an uppercase non-ASCII letter (measured), and the
-- client lowercases its exact-filter value with String.toLowerCase() — the
-- two agree on everything the catalog holds.
alter table public.pokemon_card_images
  add column if not exists name_base_lc text
  generated always as (lower(public.card_name_base(name))) stored;

alter table public.pokemon_card_images
  add column if not exists name_lc text
  generated always as (lower(btrim(regexp_replace(name, '\s+', ' ', 'g')))) stored;

-- Not partial, for the same reason as idx_pokemon_card_images_name_base: the
-- singles / sealed predicate is applied on top by the view or the caller.
create index if not exists idx_pokemon_card_images_name_base_lc
  on public.pokemon_card_images (name_base_lc);
create index if not exists idx_pokemon_card_images_name_lc
  on public.pokemon_card_images (name_lc);

-- ----- 1b. Keep the no-op UPDATE suppressor working -------------------------
-- LOAD-BEARING — read 20261083000000 §2b. A STORED generated column reads NULL
-- on NEW inside a BEFORE trigger while OLD carries the stored value, so every
-- new generated column MUST be excluded here or every nightly upsert reads as
-- a material change (heap rewrite of all ~33k rows 4x/day, updated_at bump,
-- AFTER triggers on every row). Both derive only from `name`, which is still
-- compared, so excluding them loses nothing.
create or replace function public.pokemon_card_images_suppress_noop_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (to_jsonb(new) - 'updated_at' - 'name_base' - 'name_base_lc' - 'name_lc')
     = (to_jsonb(old) - 'updated_at' - 'name_base' - 'name_base_lc' - 'name_lc') then
    return null;  -- identical row: skip the heap write entirely
  end if;
  new.updated_at = now();
  return new;
end;
$$;

-- ----- 2. Expose them on the grid views -------------------------------------
-- Restated verbatim from 20261083000000 (the latest definition) with
-- name_base_lc + name_lc APPENDED — `create or replace view` may only add
-- columns at the end. security_invoker restated; grants preserved.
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
  p.name_base,
  p.name_base_lc,
  p.name_lc
from public.pokemon_card_images p;

comment on view public.pokemon_card_images_with_market_activity is
  'pokemon_card_images + materialized market/delta columns + card_number sort keys + name_base (20261083000000) + name_base_lc / name_lc (20261113000000 — the case-folded base name the header-search Cards suggestions count and /search exact mode filters on, and the case-folded full name). No joins — the live eBay-delta lateral join (card_max_abs_price_delta_cents/card_price_delta_sign, unused by any reader) was removed 2026-07-30 after it was found to run its correlated subquery on every row of every query through this view, including the count(*) pass behind every catalog grid page fetch.';

-- Restated verbatim from 20261023000000 (the latest definition) — the full
-- column list, never `pci.*` (see that migration's STANDING INVARIANT) — with
-- name_base_lc + name_lc APPENDED.
create or replace view public.pokemon_sealed_products_browse
with (security_invoker = true) as
select
  pci.id,
  pci.name,
  pci.image_url,
  pci.holo_image_url,
  pci.reverse_holo_image_url,
  pci.card_set,
  pci.details,
  pci.rarity,
  pci.evolves_from,
  pci.artist,
  pci.card_number,
  pci.created_at,
  pci.updated_at,
  pci.series,
  pci.set_release_date,
  pci.tcgplayer_product_id,
  pci.tcgplayer_price_cents,
  pci.tcgplayer_prices_by_finish,
  pci.tcgplayer_delta_normal_cents,
  pci.tcgplayer_delta_holo_cents,
  pci.tcgplayer_delta_reverse_holo_cents,
  pci.tcgplayer_card_max_abs_price_delta_cents,
  pci.tcgplayer_card_price_delta_sign,
  pci.last_sold_comp_at,
  pci.last_market_comp_at,
  pci.retail_price_cents,
  public.sealed_product_category(pci.name) as category,
  (pci.set_release_date >= current_date) as is_unreleased,
  pci.name_base_lc,
  pci.name_lc
from public.pokemon_card_images pci
where (pci.card_number is null or trim(pci.card_number) = '')
  and not public.sealed_product_excluded(pci.name, pci.rarity);

comment on view public.pokemon_sealed_products_browse is
  'Paginated sealed-product browse source for the sealed dashboard grid. Unlike dashboard_hot_sealed_movers(_by_category), not capped at 25 rows. Excludes single cards, code cards and bulk case/display SKUs via sealed_product_excluded(name, rarity). is_unreleased (set_release_date >= current_date) is a leading sort key for the release sorts so preorder/announced products AND rolling-placeholder dates equal to current_date (the tcgcsv catch-all "Miscellaneous Cards & Products" group + promo sealed items) land at the END of the release sorts instead of the top. name_lc (20261113000000) is the case-folded, whitespace-collapsed full name — the /search exact filter for a header Sealed-suggestion pick.';

-- ----- 3. Suggestion vocabulary (cards + sealed) ----------------------------

create table if not exists public.pokemon_search_name_suggestions (
  kind           text    not null check (kind in ('card', 'sealed')),
  -- card: pokemon_card_images.name_base_lc; sealed: pokemon_card_images.name_lc.
  -- What prefix + fuzzy matching run against, and what /search exact mode
  -- filters on after a pick.
  name_lc        text    not null,
  -- The group's most common casing (tie -> COLLATE "C" ascending).
  display_name   text    not null,
  -- Rows the exact pick returns: singles with that name_base_lc, or
  -- pokemon_sealed_products_browse rows with that name_lc.
  card_count     integer not null,
  -- Newest released set_release_date in the group (dates >= the refresh day
  -- are the rolling placeholder / preorders and count as NULL). Sealed
  -- suggestions are ordered newest-first by it; cards ignore it.
  latest_release date,
  primary key (kind, name_lc)
);

comment on table public.pokemon_search_name_suggestions is
  'Header-search suggestion vocabulary (20261113000000): one row per distinct
   case-folded singles base name (kind card) and per distinct case-folded
   sealed product name (kind sealed), with the exact-pick row count. Rebuilt
   daily by refresh_card_name_suggestions() (pg_cron). Public product
   vocabulary: anon + authenticated may SELECT; read by suggest_search_names().
   Supersedes pokemon_card_name_suggestions (kept until the frontend that
   calls suggest_card_names() is gone).';

alter table public.pokemon_search_name_suggestions enable row level security;

drop policy if exists "anyone can read search name suggestions"
  on public.pokemon_search_name_suggestions;
create policy "anyone can read search name suggestions"
  on public.pokemon_search_name_suggestions
  for select
  to anon, authenticated
  using (true);

-- Same posture as pokemon_card_name_suggestions: the legacy default
-- privileges hand anon/authenticated ALL on new tables; cut to SELECT.
revoke all on public.pokemon_search_name_suggestions from anon, authenticated;
grant select on public.pokemon_search_name_suggestions to anon, authenticated;
grant all on public.pokemon_search_name_suggestions to service_role;

-- ----- 4. Rebuild (both tables, one cron job) --------------------------------

create or replace function public.refresh_card_name_suggestions()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  -- Legacy table, UNCHANGED from 20261083000000 (case-sensitive, singles
  -- only) — still read by suggest_card_names() until the cleanup migration.
  delete from public.pokemon_card_name_suggestions where true;

  insert into public.pokemon_card_name_suggestions (display_name, name_lc, card_count)
  select i.name_base, lower(i.name_base), count(*)::integer
  from public.pokemon_card_images i
  where i.card_number is not null
    and i.card_number <> ''
    and i.name_base is not null
    and i.name_base <> ''
  group by i.name_base;

  -- New vocabulary. Atomic by transaction; `where true` because the API roles
  -- run with sql_safe_updates on (as refresh_card_name_tokens()).
  delete from public.pokemon_search_name_suggestions where true;

  -- Cards: the singles predicate the singles grid applies
  -- (pokemonDashboardGridFetch.ts), grouped case-insensitively on the base
  -- name. `casings` counts rows per exact casing so the display name is the
  -- most common one.
  insert into public.pokemon_search_name_suggestions
    (kind, name_lc, display_name, card_count, latest_release)
  select 'card', c.name_base_lc,
         (array_agg(c.name_base order by c.n desc, c.name_base collate "C" asc))[1],
         sum(c.n)::integer,
         max(c.rel)
  from (
    select i.name_base_lc, i.name_base, count(*) as n,
           max(i.set_release_date) filter (where i.set_release_date < current_date) as rel
    from public.pokemon_card_images i
    where i.card_number is not null
      and i.card_number <> ''
      and i.name_base_lc is not null
      and i.name_base_lc <> ''
    group by i.name_base_lc, i.name_base
  ) c
  group by c.name_base_lc;

  -- Sealed: EXACTLY the pokemon_sealed_products_browse membership (read
  -- through the view, so the two cannot drift), grouped on the case-folded
  -- full name. Display casing = most common whitespace-collapsed spelling.
  insert into public.pokemon_search_name_suggestions
    (kind, name_lc, display_name, card_count, latest_release)
  select 'sealed', c.name_lc,
         (array_agg(c.disp order by c.n desc, c.disp collate "C" asc))[1],
         sum(c.n)::integer,
         max(c.rel)
  from (
    select b.name_lc, btrim(regexp_replace(b.name, '\s+', ' ', 'g')) as disp, count(*) as n,
           max(b.set_release_date) filter (where b.set_release_date < current_date) as rel
    from public.pokemon_sealed_products_browse b
    where b.name_lc is not null
      and b.name_lc <> ''
    group by b.name_lc, btrim(regexp_replace(b.name, '\s+', ' ', 'g'))
  ) c
  group by c.name_lc;

  select count(*)::integer into v_count from public.pokemon_search_name_suggestions;

  -- Fresh statistics for both (see 20261064000000). ANALYZE needs the table
  -- owner on PG15, hence SECURITY DEFINER.
  analyze public.pokemon_card_name_suggestions;
  analyze public.pokemon_search_name_suggestions;

  return v_count;
end;
$$;

comment on function public.refresh_card_name_suggestions() is
  'Rebuilds pokemon_search_name_suggestions (cards + sealed, case-folded;
   20261113000000) and the legacy pokemon_card_name_suggestions (singles,
   case-sensitive; 20261083000000). Returns the new table''s row count.
   Cron-only (pg_cron job refresh-card-name-suggestions, daily 07:50 UTC).';

-- Invariant #9: internal, not an API endpoint (restated — create or replace
-- keeps the ACL, this is belt and braces).
revoke execute on function public.refresh_card_name_suggestions() from public, anon, authenticated;
grant execute on function public.refresh_card_name_suggestions() to service_role;

-- ----- 5. Alias expansion for sealed suggestions -----------------------------
-- card_search_alias (20261067000000) maps "etb" -> "elite trainer box". The
-- /search ladder applies it at the RESCUE stage only (after the typed words
-- returned nothing). The sealed suggestions mirror that: prefix on the typed
-- tokens first, and ONLY when that is empty, prefix on the alias-expanded
-- tokens (match_kind 'alias'), then fuzzy. So "surging sparks etb" suggests
-- "Surging Sparks Elite Trainer Box", while a bare "etb" — a real catalog
-- token in 2 product names — keeps its literal matches, exactly as the ladder
-- does. Greedy, longest alias first, never re-expanding an expansion — the
-- same rule as expandAliases() in cardNameSearch.ts. Both alias columns are
-- CHECKed to `[a-z0-9 ]`, so an expansion can carry no regex metacharacter
-- into the '\m' pattern either.
create or replace function public.expand_search_alias_tokens(p_tokens text[])
returns text[]
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_n       integer := coalesce(array_length(p_tokens, 1), 0);
  v_i       integer := 1;
  v_out     text[]  := '{}';
  v_matched boolean;
  r         record;
begin
  while v_i <= v_n loop
    v_matched := false;
    for r in
      select a.alias, a.expansion,
             array_length(string_to_array(a.alias, ' '), 1) as len
      from public.card_search_alias a
      order by 3 desc, a.alias
    loop
      if v_i + r.len - 1 <= v_n
         and array_to_string(p_tokens[v_i:v_i + r.len - 1], ' ') = r.alias then
        v_out := v_out || string_to_array(r.expansion, ' ');
        v_i := v_i + r.len;
        v_matched := true;
        exit;
      end if;
    end loop;
    if not v_matched then
      v_out := v_out || p_tokens[v_i];
      v_i := v_i + 1;
    end if;
  end loop;
  return v_out;
end;
$$;

comment on function public.expand_search_alias_tokens(text[]) is
  'Greedy longest-first card_search_alias expansion of an already-tokenized
   [a-z0-9] term (mirrors expandAliases() in cardNameSearch.ts). Used by
   suggest_search_names() for sealed suggestions at the rescue stage only.
   SECURITY INVOKER: anon can already read card_search_alias.';

revoke execute on function public.expand_search_alias_tokens(text[]) from public;
grant execute on function public.expand_search_alias_tokens(text[]) to anon, authenticated, service_role;

-- ----- 6. Suggestion lookup ---------------------------------------------------
-- MIRRORS THE /search LADDER, per kind (cardNameSearch.ts): the suggestions
-- answer from the same first tier /search would, so the list and the "View
-- more" count describe what the results page actually shows.
--
--   phrase  the typed term as one contiguous substring of the name — /search
--           tier 0 (`ilike '%term%'`). Taken ALONE whenever it has rows.
--           Without it, word-AND prefix matching let "Booster Pack Art
--           Bundle" products crowd the real "Booster Bundle"s out of
--           'booster bundle' (top 5 had 2 Art Bundles; kind_total 156 vs the
--           Sealed tab's phrase answer).
--   prefix  every typed token starts some word, ANDed (as before) — covers
--           /search tiers 1-2 (reordered words, half-typed last word).
--   alias   sealed only, card_search_alias-expanded prefix (rescue stage).
--   fuzzy   strict_word_similarity >= 0.3 ("Did you mean").
--
-- PHRASE vs the grid's tier 0. The typed term is normalised in the client's
-- order: trimmed, whitespace collapsed (the singles fetch's omnibox parse
-- does this before building its pattern), THEN % _ \ deleted with NO
-- re-trim — exactly ilikeContainsPattern(), so "char _" is the phrase
-- "char " (trailing space kept) on both sides. strpos() needs no escaping.
-- The unavoidable differences:
--   * the vocabulary holds case-folded, whitespace-collapsed names, where the
--     grid's ilike runs on the raw name (and the sealed fetch does not
--     collapse the typed term) — only a double space in a name or term can
--     tell them apart;
--   * the typed term is capped at 60 characters (anon input bound); the
--     client never truncates, so a longer pasted term is matched here on its
--     first 60 characters;
--   * a CARD row is a BASE name: a phrase that occurs only inside a stripped
--     print-run qualifier ("cosmos holo", "pikachu stamped", "staff") matches
--     tier 0 on /search but no literal card suggestion — and when the sealed
--     side has no literal match either, the dropdown falls through to a fuzzy
--     "Did you mean" built from base-name similarity (Cosmog / Cosmoem for
--     "cosmos holo") while /search answers at tier 0 with the qualified
--     printings. A known limit of base-name suggestions, not a bug; a fix
--     would be a qualifier-aware probe over pokemon_card_images.name_lc.
--
-- FUZZY ONLY WHEN THE OTHER KIND HAS NOTHING BETTER (operator decision
-- 2026-12-10): a kind falls back to fuzzy only if the OTHER kind also found
-- no phrase/prefix/alias match. 'booster bundle' (a sealed phrase) no longer
-- drags in a "Did you mean" Cards section of Iron Bundle / Booster Energy
-- Capsule; 'charzard' (nothing literal anywhere) still shows both "Did you
-- mean" sections. Done here rather than in the client because the stage of
-- both kinds is needed before either is emitted, and it skips the fuzzy
-- seq scan (the slowest stage) whenever it would be thrown away.

create or replace function public.suggest_search_names(p_term text, p_per_kind integer default 5)
returns table(kind text, display_name text, card_count integer, match_kind text, kind_total integer)
language plpgsql
stable
security invoker
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_term     text;
  v_phrase   text;
  v_tokens   text[];
  v_expanded text[];
  v_per      integer;
  v_kind     text;
  v_card     text;
  v_sealed   text;
  v_stage    text;
begin
  v_per := least(greatest(coalesce(p_per_kind, 5), 1), 20);

  -- Bounded input: anon-callable, so cap the work a caller can ask for.
  v_term := left(lower(btrim(coalesce(p_term, ''))), 60);

  -- Tokens are the complement of [^a-z0-9]+, alphanumeric BY CONSTRUCTION,
  -- so they carry no regex metacharacter into '\m' below — no escaping
  -- needed (the cardNameSearch.ts phase-1 invariant; widen the split and
  -- escaping must arrive in the same change). Capped at 8 tokens.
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

  -- The phrase: the typed text itself (punctuation kept — "mr. mime",
  -- "ho-oh"). v_term is already trimmed; collapse whitespace, THEN delete
  -- % _ \ with no re-trim — the client's order (header note).
  v_phrase := regexp_replace(regexp_replace(v_term, '\s+', ' ', 'g'), '[%_\\]', '', 'g');

  v_expanded := public.expand_search_alias_tokens(v_tokens);

  -- Decide each kind's answering stage first (cheap EXISTS probes over a few
  -- thousand rows), because whether a kind may go fuzzy depends on the
  -- OTHER kind's stage.
  foreach v_kind in array array['card', 'sealed'] loop
    v_stage := case
      when v_phrase <> '' and exists (
        select 1 from public.pokemon_search_name_suggestions s
        where s.kind = v_kind and strpos(s.name_lc, v_phrase) > 0
      ) then 'phrase'
      when exists (
        select 1 from public.pokemon_search_name_suggestions s
        where s.kind = v_kind
          and not exists (
            select 1 from unnest(v_tokens) as t(tok) where s.name_lc !~ ('\m' || t.tok)
          )
      ) then 'prefix'
      when v_kind = 'sealed'
        and v_expanded is distinct from v_tokens
        and exists (
          select 1 from public.pokemon_search_name_suggestions s
          where s.kind = v_kind
            and not exists (
              select 1 from unnest(v_expanded) as t(tok) where s.name_lc !~ ('\m' || t.tok)
            )
        ) then 'alias'
      else null
    end;
    if v_kind = 'card' then v_card := v_stage; else v_sealed := v_stage; end if;
  end loop;

  -- Emit, cards first then sealed — RETURN QUERY appends in order.
  foreach v_kind in array array['card', 'sealed'] loop
    v_stage := case when v_kind = 'card' then v_card else v_sealed end;

    if v_stage is not null then
      -- kind_total is the window count over ALL matches at this stage,
      -- computed before LIMIT. Cards order by printing count; sealed by
      -- newest release (a product name usually has one row, so count would
      -- degrade to alphabetical — "booster bundle" should lead with this
      -- year's, not "Ancient Origins").
      return query
        select s.kind, s.display_name, s.card_count, v_stage,
               (count(*) over ())::integer
        from public.pokemon_search_name_suggestions s
        where s.kind = v_kind
          and case v_stage
            when 'phrase' then strpos(s.name_lc, v_phrase) > 0
            when 'prefix' then not exists (
              select 1 from unnest(v_tokens) as t(tok) where s.name_lc !~ ('\m' || t.tok)
            )
            else not exists (
              select 1 from unnest(v_expanded) as t(tok) where s.name_lc !~ ('\m' || t.tok)
            )
          end
        order by
          case when v_kind = 'sealed' then s.latest_release end desc nulls last,
          s.card_count desc,
          s.display_name asc
        limit v_per;

    -- FUZZY only when NEITHER kind found anything literal (header note).
    -- Reasoning unchanged from suggest_card_names() (20261083000000):
    -- explicit strict_word_similarity() rather than the `<<%` operator (whose
    -- threshold GUC is the 42501 trap of 20261064000000); STRICT because
    -- plain word_similarity ranked "Hard Charm" above "Charizard" for
    -- "charzard"; 0.3 admits a transposition ("pikahcu" 0.33) and rejects
    -- garbage ("qqqqzzzz" 0.09). Ordered by similarity — the "did you mean"
    -- order.
    elsif v_card is null and v_sealed is null then
      return query
        select s.kind, s.display_name, s.card_count, 'fuzzy'::text,
               (count(*) over ())::integer
        from (
          select x.kind, x.display_name, x.card_count,
                 extensions.strict_word_similarity(array_to_string(v_tokens, ' '), x.name_lc) as sim
          from public.pokemon_search_name_suggestions x
          where x.kind = v_kind
        ) s
        where s.sim >= 0.3
        order by s.sim desc, s.card_count desc, s.display_name asc
        limit v_per;
    end if;
  end loop;
end;
$$;

comment on function public.suggest_search_names(text, integer) is
  'Header-search suggestions, two sections: up to p_per_kind (1..20, default 5)
   names per kind from pokemon_search_name_suggestions, kind ''card'' rows
   first, then ''sealed''. Mirrors the /search ladder per kind: names
   containing the typed term as a contiguous phrase (match_kind ''phrase'',
   /search tier 0) — else every typed token starts a word (''prefix'') —
   else, sealed only, the card_search_alias-expanded term (''alias''). Only
   when NEITHER kind matched any of those: strict_word_similarity >= 0.3
   (''fuzzy'') for both. Sealed rows newest-release first, cards by printing
   count. kind_total = number of matches for that kind at the stage that
   answered (drives "View more"). Fewer than 3 alphanumeric characters
   returns nothing. SECURITY INVOKER: anon can read the table, so no
   invariant-#9 exception.';

revoke execute on function public.suggest_search_names(text, integer) from public;
grant execute on function public.suggest_search_names(text, integer) to anon, authenticated, service_role;

-- suggest_card_names() is deliberately NOT dropped here (see header) — drop it
-- with pokemon_card_name_suggestions in the post-deploy cleanup migration.

-- ----- 7. Schedule -------------------------------------------------------------
-- Unchanged: pg_cron job refresh-card-name-suggestions (07:50 UTC,
-- 20261083000000) calls refresh_card_name_suggestions(), which now rebuilds
-- both tables. Populate on apply so suggestions are not empty until 07:50.
select public.refresh_card_name_suggestions();
