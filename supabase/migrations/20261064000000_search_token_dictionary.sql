-- ---------------------------------------------------------------------------
-- Catalog name-token dictionary + typo correction (2026-09-18, fuzzy search P2)
-- ---------------------------------------------------------------------------
-- Phase 1 (listing-admin/src/cardNameSearch.ts) made a typed name match
-- token-by-token with word boundaries, which fixed punctuation and word order:
-- "mr mime", "ho oh", "type null" and "elite trainer box surging" went from
-- zero rows to real results. It did NOT fix TYPOS. Measured against the real
-- 32,828-row catalog, every one of these still returns nothing: `charizrd`,
-- `blastoice`, `rayquayza`, `gardevior`, `greninga`, `dragapolt`.
--
-- WHY A DICTIONARY AND NOT WHOLE-ROW TRIGRAM MATCHING. The catalog has 32,828
-- rows but only ~4,755 DISTINCT name tokens. Correcting a misspelled word
-- against that tiny dictionary is a sub-millisecond lookup and got 20 of 21
-- realistic misspellings right in testing. Trigram-matching the 32k-row
-- `name` column directly was evaluated and rejected: the ranking is poor (many
-- ties), and `<%` / `similarity()` ordering is not expressible in PostgREST, so
-- it would have forced an RPC rewrite of the entire grid query (filters, sorts,
-- estimated counts, owned-id chunking). Correcting the WORD and re-running the
-- existing, unchanged query keeps all of that intact.
--
-- WHERE THE CORRECTION RUNS. Only as a FALLBACK, after the strict Phase-1
-- query has already come back with zero rows — never on a query that works.
-- That discipline is what makes this safe to ship: no search that returns
-- results today changes its precision by one row, and the widening happens
-- exactly where the user currently gets nothing. The frontend then AUTO-APPLIES
-- the correction and says so, with one-click undo (listing-admin/src/
-- searchSuggest.ts) — silently rewriting a query is forbidden here, the same
-- convention describeCardSearch() exists for.
--
-- RLS POSTURE. The table carries no user data, but nothing reads it from a
-- client either: the only reader is suggest_search_tokens() below. So it gets
-- RLS ENABLED WITH NO POLICIES (deny-all for anon/authenticated, the same
-- "there is no policy, so there is no read" posture as
-- search_zero_result_queries) plus an explicit revoke of the legacy blanket
-- table grants that 20260717000000's default privileges hand every new table.
-- Belt and braces on purpose: RLS is the real gate, the revoke makes the
-- intent legible to the next reader and to `supabase db diff`.
-- ---------------------------------------------------------------------------

-- ----- Dictionary table -----------------------------------------------------

create table if not exists public.pokemon_card_name_tokens (
  -- Lowercased, alphanumeric-only. One row per distinct word appearing in any
  -- pokemon_card_images.name (singles AND sealed — they share the table, so
  -- sealed product words like "booster" and "surging" are in here too).
  token text    primary key,
  -- How many CATALOG ROWS the token appears in. Purely a tie-breaker: when two
  -- candidates are equally similar and equally long, the word that shows up on
  -- more cards is the better guess.
  freq  integer not null
);

comment on table public.pokemon_card_name_tokens is
  'Distinct lowercased words appearing in pokemon_card_images.name, with the
   number of catalog rows each appears in. Rebuilt daily by
   refresh_card_name_tokens() (pg_cron). Read ONLY by suggest_search_tokens() —
   RLS is enabled with no policies, so no client can select from it directly.';

-- Trigram GIN: this is what makes the `%` similarity lookup in
-- suggest_search_tokens() an index scan instead of a 4,755-row seq scan.
-- pg_trgm already lives in schema `extensions` (installed by 20260824000000) —
-- do NOT create the extension again anywhere.
--
-- fastupdate = off IS LOAD-BEARING, and was found by EXPLAIN, not by taste.
-- GIN's default fastupdate buffers new entries in a pending list that every
-- index scan must scan linearly, and the planner costs a scan accordingly — so
-- immediately after the daily bulk rebuild the planner REFUSED the index and
-- seq-scanned (measured on the real dictionary: 5.5 ms, vs 0.13 ms once the
-- pending list was flushed). This table is written exactly once a day, in
-- bulk, and read on every corrected search: the pending list buys nothing here
-- and costs the plan. Do not remove it without re-running EXPLAIN right after
-- a refresh_card_name_tokens() call — the regression is invisible any other
-- time, because autovacuum eventually flushes the list and the plan recovers.
create index if not exists idx_pokemon_card_name_tokens_trgm
  on public.pokemon_card_name_tokens
  using gin (token extensions.gin_trgm_ops)
  with (fastupdate = off);

alter table public.pokemon_card_name_tokens enable row level security;

-- No policies at all. Nothing client-side selects from this table; the RPC
-- below is SECURITY DEFINER precisely so it can read it on their behalf.
revoke all on public.pokemon_card_name_tokens from anon, authenticated;
grant all on public.pokemon_card_name_tokens to service_role;

-- ----- Rebuild --------------------------------------------------------------

create or replace function public.refresh_card_name_tokens()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  -- ATOMIC BY TRANSACTION, not by table swap: the whole function body runs in
  -- one transaction, so under MVCC a concurrent suggest_search_tokens() call
  -- keeps reading the OLD dictionary until this commits. It never sees the
  -- empty window between the delete and the insert. (A ~4.7k-row rewrite is
  -- cheap enough that a rename dance would be ceremony for its own sake.)
  --
  -- `where true` is NOT noise: Supabase runs the PostgREST API roles with
  -- sql_safe_updates on, and a bare DELETE raises 21000 "DELETE requires a
  -- WHERE clause" the moment this is called through the API rather than by
  -- pg_cron (caught by searchTokenDictionary.integration.test.ts). TRUNCATE
  -- would dodge that too, but it takes an ACCESS EXCLUSIVE lock and would
  -- BLOCK a concurrent lookup for the length of the rebuild; DELETE lets
  -- readers keep going on the old snapshot.
  delete from public.pokemon_card_name_tokens where true;

  insert into public.pokemon_card_name_tokens (token, freq)
  select t.token, count(distinct i.id)::integer
  from public.pokemon_card_images i
  cross join lateral unnest(
    string_to_array(regexp_replace(lower(i.name), '[^a-z0-9]+', ' ', 'g'), ' ')
  ) as t(token)
  where t.token <> ''
  group by t.token;

  get diagnostics v_count = row_count;

  -- ANALYZE in the same breath, deliberately. A freshly rebuilt table has no
  -- statistics until autovacuum notices it, and WITHOUT them the planner
  -- costs the trigram GIN lookup in suggest_search_tokens() above a seq scan
  -- of the 26-page table — measured on the real dictionary: 6.7 ms seq scan
  -- vs 0.19 ms bitmap index scan, per token, on an anon-callable RPC. ANALYZE
  -- (unlike VACUUM) is legal inside a transaction block.
  analyze public.pokemon_card_name_tokens;

  return v_count;
end;
$$;

comment on function public.refresh_card_name_tokens() is
  'Rebuilds pokemon_card_name_tokens from pokemon_card_images.name. Cron-only
   (pg_cron job refresh-card-name-tokens, daily 07:45 UTC). Keeps 1-character
   tokens: they are useless as a correction CANDIDATE (suggest_search_tokens()
   only corrects inputs of 4+ characters) but they are needed for the "is this
   already a real catalog word?" test — a dictionary missing "v" would try to
   correct it.';

-- Invariant #9: internal, not an API endpoint. The legacy default privileges
-- (20260717000000) grant EXECUTE on every new public function to anon and
-- authenticated, so this revoke is mandatory, not decorative.
revoke execute on function public.refresh_card_name_tokens() from public, anon, authenticated;
grant execute on function public.refresh_card_name_tokens() to service_role;

-- ----- Correction lookup ----------------------------------------------------

create or replace function public.suggest_search_tokens(p_tokens text[])
returns table(original text, suggestion text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_input text;
  v_best  text;
  v_seen  integer := 0;
begin
  -- pg_trgm's `%` operator reads pg_trgm.similarity_threshold, and setting it
  -- is what lets the GIN index serve the candidate lookup below (a bare
  -- `similarity(...) > 0.35` in WHERE cannot be index-driven).
  --
  -- IT IS SET HERE, IN THE BODY, AND NOT AS A `SET` CLAUSE ON THE FUNCTION —
  -- that version was written first and FAILED TO APPLY: until pg_trgm's
  -- library is loaded into the backend, `pg_trgm.similarity_threshold` is an
  -- unknown PLACEHOLDER GUC, and setting a placeholder requires SUPERUSER.
  -- Supabase's `postgres` role is not one (verified: `usesuper = f`), so
  -- CREATE FUNCTION raised 42501 "permission denied to set parameter". It
  -- appeared to work under psql only because the `create index … gin_trgm_ops`
  -- above had already loaded the library in that same session — pure ordering
  -- luck that the Supabase CLI's apply path does not reproduce.
  --
  -- So: call a pg_trgm function FIRST (show_limit() is a read, and loading the
  -- library is its real job here), which turns the GUC into a real USERSET
  -- one, then set it. `true` = SET LOCAL, so it reverts at the end of the
  -- calling transaction and no pooled PostgREST connection keeps it.
  perform extensions.show_limit();
  perform pg_catalog.set_config('pg_trgm.similarity_threshold', '0.35', true);

  if p_tokens is null then
    return;
  end if;

  -- Refuse a grossly oversized array BEFORE the loop rather than relying on
  -- the per-element v_seen cap below to bail out at element 9: this caller is
  -- anon-reachable, and a request holding, say, a million-element array
  -- still costs something to have been bound into p_tokens at all. 64 is
  -- comfortably past the 8-element cap the loop already enforces — this is a
  -- backstop against a pathological payload, not a real limit anyone hits.
  if array_length(p_tokens, 1) > 64 then
    return;
  end if;

  foreach v_input in array p_tokens loop
    -- Bounded input: this is anon-callable, so a caller cannot make it do
    -- unbounded work. Eight tokens is already past any real card or sealed
    -- product name (MAX_NAME_SEARCH_TOKENS in cardNameSearch.ts is the same 8).
    v_seen := v_seen + 1;
    exit when v_seen > 8;

    v_input := lower(btrim(coalesce(v_input, '')));
    -- 40 chars is longer than any dictionary token; past it, similarity work
    -- is pure waste. Under 4 characters, "correcting" is guessing, not
    -- correcting — "mew"/"ex"/"v" have too many neighbours to pick between.
    continue when v_input = '' or length(v_input) < 4 or length(v_input) > 40;

    -- A word that IS in the catalog is never corrected, however odd it looks.
    -- This is the check that keeps "eevee", "vmax" and "mewtwo" alone.
    perform 1 from public.pokemon_card_name_tokens t where t.token = v_input;
    if found then
      continue;
    end if;

    v_best := null;
    select t.token
      into v_best
      from public.pokemon_card_name_tokens t
      -- `%` (index-driven, threshold above) picks the candidate set; the
      -- explicit comparison pins the stated 0.35 floor rather than leaving it
      -- to the operator's >= semantics.
     where t.token operator(extensions.%) v_input
       and extensions.similarity(t.token, v_input) > 0.35
     order by
       -- Ranking, in this order and deliberately:
       --   1. trigram similarity — the actual measure of "did they mean this";
       --   2. closeness in LENGTH — a one-character typo leaves the length
       --      nearly unchanged, and this is what stops a short high-frequency
       --      word winning on a shared prefix;
       --   3. frequency — with the first two tied, the commoner word is the
       --      better bet.
       extensions.similarity(t.token, v_input) desc,
       abs(length(t.token) - length(v_input)) asc,
       t.freq desc
     limit 1;

    if v_best is not null then
      original   := v_input;
      suggestion := v_best;
      return next;
    end if;
  end loop;

  return;
end;
$$;

comment on function public.suggest_search_tokens(text[]) is
  'Best-guess dictionary correction for each input word, for the frontend''s
   zero-result search fallback. Emits a row ONLY for a word that is not already
   in the catalog and has a >0.35-similarity neighbour; an already-valid word
   ("mew", "ex") and anything under 4 characters come back uncorrected (no row).
   Input is capped at the first 8 elements. Deliberately callable by anon and
   authenticated (invariant #9 client-surface exception, same posture as
   log_zero_result_search): catalog search is public, so the fallback that
   rescues a misspelled search has to be too. It reads one internal table and
   returns nothing but words that are already public in card names.';

-- Invariant #9: revoke the implicit/default PUBLIC grant, then re-grant to
-- exactly the roles meant to call it. anon and authenticated keep EXECUTE —
-- that IS the exception, said out loud, not an oversight. A future security
-- advisor sweep flagging this should read this comment and stop.
revoke execute on function public.suggest_search_tokens(text[]) from public;
grant execute on function public.suggest_search_tokens(text[]) to anon, authenticated, service_role;

-- ----- Schedule (invariant #3: pg_cron only, never a GitHub Action) ---------
-- A plain SQL function, so there is no HTTP hop and no need for cron_post().
-- 07:45 UTC: the tcgcsv catalog ingest runs in bursts at 00:20–01:05 and
-- 06:20–07:05 UTC (20260706203718), so this lands after the second burst's
-- tail — the dictionary is rebuilt from a settled catalog, not a half-ingested
-- one. Unscheduled first so the migration is re-runnable.
select cron.unschedule('refresh-card-name-tokens')
where exists (select 1 from cron.job where jobname = 'refresh-card-name-tokens');

select cron.schedule(
  'refresh-card-name-tokens',
  '45 7 * * *',
  $$select public.refresh_card_name_tokens()$$
);

-- Populate on apply: without this the dictionary is empty until 07:45 UTC, and
-- an empty dictionary silently turns every correction into "no suggestion".
select public.refresh_card_name_tokens();
