-- ---------------------------------------------------------------------------
-- Zero-result search log (2026-07-30)
-- ---------------------------------------------------------------------------
-- The catalog search box became an omnibox in the same change set: it parses
-- "Charizard 199/165" into a name term plus a collector number
-- (listing-admin/src/cardSearchQuery.ts). That rewrite is a guess, and when it
-- guesses wrong the user gets zero rows and no explanation — and today nobody
-- would ever hear about it. This table is how a failing query reaches an
-- operator instead of dying silently in someone's browser.
--
-- It is also the only honest way to tune the parser: the forms real people type
-- cannot be enumerated from a fixture. Every future search change (typo
-- tolerance, set-name matching) should be aimed by what lands here.
--
-- SHAPE: AGGREGATED, NOT PER-EVENT. One row per DISTINCT normalized query with
-- a hit counter, so the table is bounded by the number of distinct failing
-- queries rather than by traffic. Per-event rows would make search volume a
-- disk-growth driver, and disk is the standing constraint on this project (see
-- the free-tier section of CLAUDE.md — an append-mostly log is exactly the
-- shape that has hurt before). The cost is that per-event context is lost;
-- the few fields worth keeping are denormalized onto the row as "last seen"
-- values.
--
-- NO user_id, DELIBERATELY. A search string is not personal data until it is
-- joined to a person. Nothing here needs to know who typed it — the question
-- is "which queries fail", not "who failed". Do not add one.
--
-- WRITER: the browser, via log_zero_result_search() below — signed in or not,
-- since anonymous browsing is the case most likely to be a first-time user
-- failing to find their card. That makes this the app's only anon-reachable
-- write path, which is why it goes through a SECURITY DEFINER function with a
-- fixed shape instead of an INSERT policy on the table:
--
--   * the counter cannot be maintained client-side (PostgREST upsert can merge
--     a row but not increment a column), and
--   * the function can only ever insert into this one table and returns
--     nothing, so a caller cannot read, enumerate or amplify anything.
--
-- Bounded by: an 80-character cap on stored text, and a 30-day prune below.
-- ---------------------------------------------------------------------------

create table if not exists public.search_zero_result_queries (
  id                uuid primary key default gen_random_uuid(),
  -- Lowercased, whitespace-collapsed, truncated. The dedupe key.
  query_normalized  text        not null unique,
  -- The last raw spelling seen, for reading back what was actually typed.
  query_sample      text        not null,
  -- How the omnibox READ the query (cardSearchQuery.ts). The whole point: a
  -- query that failed because the parse split it wrongly is indistinguishable
  -- from one that failed because the card isn't in the catalog, unless the
  -- parse is recorded next to it.
  parsed_name       text,
  parsed_number     integer,
  parsed_set_total  integer,
  parsed_number_text text,
  -- Was the grid narrowed at the time? A search that fails inside a picked set
  -- is a different problem from one that fails catalog-wide.
  had_series_filter boolean     not null default false,
  had_set_filter    boolean     not null default false,
  catalog_mode      text        not null default 'singles',
  hits              bigint      not null default 1,
  first_seen_at     timestamptz not null default now(),
  last_seen_at      timestamptz not null default now(),
  constraint search_zero_result_queries_mode_check
    check (catalog_mode in ('singles', 'sealed')),
  constraint search_zero_result_queries_len_check
    check (char_length(query_normalized) between 1 and 80)
);

comment on table public.search_zero_result_queries is
  'Distinct catalog searches that returned no rows, with a hit counter. Written
   by the browser through log_zero_result_search(); read only by operators.
   Aggregated (not per-event) to keep search traffic off the disk-growth curve,
   and deliberately carries no user identity.';

create index if not exists idx_search_zero_result_queries_hits
  on public.search_zero_result_queries (hits desc, last_seen_at desc);

create index if not exists idx_search_zero_result_queries_last_seen
  on public.search_zero_result_queries (last_seen_at desc);

alter table public.search_zero_result_queries enable row level security;

-- Read: operators only (invariant #8). No INSERT/UPDATE policy at all — the
-- only write path is the definer function below, so a direct PostgREST insert
-- from anon/authenticated is refused by RLS even though 20260717000000 grants
-- table privileges broadly.
create policy search_zero_result_queries_operator_select
  on public.search_zero_result_queries for select
  to authenticated
  using ((select public.is_operator()));

grant select on public.search_zero_result_queries to authenticated;

-- ----- Writer ---------------------------------------------------------------

create or replace function public.log_zero_result_search(
  p_query             text,
  p_parsed_name       text    default null,
  p_parsed_number     integer default null,
  p_parsed_set_total  integer default null,
  p_parsed_number_text text   default null,
  p_had_series_filter boolean default false,
  p_had_set_filter    boolean default false,
  p_catalog_mode      text    default 'singles'
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_raw  text;
  v_norm text;
begin
  -- Truncate rather than reject: a caller sending something long is a UI bug
  -- or an abuser, and in neither case is failing the request useful. 80 chars
  -- is far past any real card name + number.
  v_raw  := left(btrim(coalesce(p_query, '')), 80);
  v_norm := lower(regexp_replace(v_raw, '\s+', ' ', 'g'));
  if v_norm = '' then
    return;
  end if;

  insert into public.search_zero_result_queries as z (
    query_normalized, query_sample, parsed_name, parsed_number,
    parsed_set_total, parsed_number_text, had_series_filter, had_set_filter,
    catalog_mode
  )
  values (
    v_norm, v_raw, left(nullif(btrim(coalesce(p_parsed_name, '')), ''), 80),
    p_parsed_number, p_parsed_set_total,
    left(nullif(btrim(coalesce(p_parsed_number_text, '')), ''), 40),
    coalesce(p_had_series_filter, false), coalesce(p_had_set_filter, false),
    case when p_catalog_mode = 'sealed' then 'sealed' else 'singles' end
  )
  on conflict (query_normalized) do update
    set hits               = z.hits + 1,
        last_seen_at       = now(),
        -- Keep the LAST spelling and parse: if the parser changes, the row
        -- should reflect how the query reads now, not how it read in 2026.
        query_sample       = excluded.query_sample,
        parsed_name        = excluded.parsed_name,
        parsed_number      = excluded.parsed_number,
        parsed_set_total   = excluded.parsed_set_total,
        parsed_number_text = excluded.parsed_number_text,
        had_series_filter  = excluded.had_series_filter,
        had_set_filter     = excluded.had_set_filter,
        catalog_mode       = excluded.catalog_mode;
end;
$$;

comment on function public.log_zero_result_search(text, text, integer, integer, text, boolean, boolean, text) is
  'Records a catalog search that returned nothing. Deliberately callable by
   anon and authenticated (invariant #9 client-surface exception): anonymous
   browsing is the case most likely to be a first-time user failing to find a
   card. Insert-only, returns void, reads nothing back.';

-- Invariant #9: revoke the implicit PUBLIC grant, then re-grant to exactly the
-- roles that are meant to call it. This IS a deliberate client surface, so
-- anon and authenticated keep EXECUTE — that is the exception, stated out loud,
-- not an oversight.
revoke execute on function public.log_zero_result_search(text, text, integer, integer, text, boolean, boolean, text) from public;
grant execute on function public.log_zero_result_search(text, text, integer, integer, text, boolean, boolean, text)
  to anon, authenticated, service_role;

-- ----- Operator read surface ------------------------------------------------

create or replace view public.admin_search_zero_results as
select
  z.query_normalized,
  z.query_sample,
  z.parsed_name,
  z.parsed_number,
  z.parsed_set_total,
  z.parsed_number_text,
  -- A query the omnibox split into a name AND a number is the one whose
  -- failure might be the parser's fault rather than a catalog gap. Surfacing
  -- it as a column means the operator does not have to eyeball the parse.
  (z.parsed_number is not null
     or z.parsed_set_total is not null
     or z.parsed_number_text is not null) as parse_split_a_number,
  z.had_series_filter,
  z.had_set_filter,
  z.catalog_mode,
  z.hits,
  z.first_seen_at,
  z.last_seen_at
from public.search_zero_result_queries z
where (select public.is_operator())
order by z.hits desc, z.last_seen_at desc;

comment on view public.admin_search_zero_results is
  'Operator-only: catalog searches that returned nothing, most-repeated first.
   parse_split_a_number flags the rows where the omnibox extracted a collector
   number — those are the candidates for a parser bug rather than a catalog gap.';

grant select on public.admin_search_zero_results to authenticated;

-- ----- Retention ------------------------------------------------------------

create or replace function public.prune_search_zero_result_queries(p_keep_days integer default 30)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_deleted integer;
begin
  delete from public.search_zero_result_queries
  where last_seen_at < now() - make_interval(days => greatest(p_keep_days, 1));
  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$$;

-- Cron-only (invariant #9): not a client surface, so no role keeps EXECUTE.
revoke execute on function public.prune_search_zero_result_queries(integer) from public, anon, authenticated;
grant execute on function public.prune_search_zero_result_queries(integer) to service_role;

-- pg_cron only (invariant #3). Dropped first so a re-run is idempotent.
select cron.unschedule('search-zero-result-prune')
where exists (select 1 from cron.job where jobname = 'search-zero-result-prune');

select cron.schedule(
  'search-zero-result-prune',
  '35 3 * * *',  -- daily 03:35 UTC, just after the cron history prune
  $$select public.prune_search_zero_result_queries(30)$$
);
