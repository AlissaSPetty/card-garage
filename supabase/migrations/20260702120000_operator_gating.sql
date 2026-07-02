-- ---------------------------------------------------------------------------
-- Operator gating for ops surfaces
-- ---------------------------------------------------------------------------
-- Public sign-up is live (MVP-01), but every ops surface — the admin_* views,
-- ingest_run_log, budgets, dead letters, cron_http_errors — was readable by
-- ALL authenticated users, and /admin had no role gate. Any free sign-up could
-- browse internal error summaries, API budget consumption, and dead-letter
-- contents. This migration introduces profiles.is_operator and re-scopes
-- those reads to operators only.
--
-- Design notes:
--   * public.is_operator() is SECURITY INVOKER **on purpose**:
--       - Authenticated users: the profiles lookup targets exactly their own
--         row, which the existing "Users read own profile" RLS policy
--         permits. No new profiles grants needed.
--       - postgres / service_role callers (pg_cron jobs, SECURITY DEFINER
--         helpers, the queue worker): auth.uid() is null there, so the
--         coalesce falls through to the role check — internal jobs keep
--         working through the gated views (e.g. the data-health digest
--         reading admin_sold_comp_outliers).
--     Making it SECURITY DEFINER would silently break that role fallback:
--     current_user inside a definer function is always the function OWNER,
--     so the check would pass for everyone.
--   * Views cannot carry RLS, so each ops view gets
--     `(select public.is_operator())` added to its WHERE clause. Column
--     names, types, and order are unchanged → CREATE OR REPLACE is legal and
--     zero frontend query changes are required. Non-operators get zero rows
--     (or an all-zeros aggregate row for the ungrouped health views, which
--     leaks nothing). AdminPage additionally gates the route client-side.
--   * market_observed_sold_summary is intentionally NOT gated: the queue
--     worker and market_sold_sweep_background() read it on the hot path, and
--     it holds derived market data (per-card sold medians), not ops
--     internals.
--   * listing_catalog_meta is intentionally NOT gated: the dashboard catalog
--     status depends on authenticated read (20260608044707).
-- ---------------------------------------------------------------------------

-- 1) Operator flag -----------------------------------------------------------

alter table public.profiles
  add column if not exists is_operator boolean not null default false;

-- Seed internal operator account(s) — same pattern as 20260624120002.
update public.profiles p
   set is_operator = true
  from auth.users u
 where u.id = p.id
   and u.email in ('alissa@petty.io');

-- 2) is_operator() -----------------------------------------------------------

create or replace function public.is_operator()
returns boolean
language sql
stable
as $$
  select coalesce(
    (select p.is_operator
       from public.profiles p
      where p.id = (select auth.uid())),
    current_user in ('postgres', 'service_role', 'supabase_admin')
  );
$$;

comment on function public.is_operator() is
  'True for signed-in users with profiles.is_operator = true, and for '
  'internal DB roles (pg_cron / SECURITY DEFINER owners / service role, '
  'which have auth.uid() = null). SECURITY INVOKER by design — see '
  'migration 20260702120000 header for why DEFINER would break it.';

-- 3) Re-scope table policies: authenticated read → operator read ------------
-- Grants stay as-is (grant + RLS are both required); only policies change.
-- service_role full-access policies and SECURITY DEFINER owner access are
-- untouched, so the worker, sweep, prune, and requeue paths are unaffected.

-- ingest_run_log (20260622030000)
drop policy if exists "authenticated read" on public.ingest_run_log;
create policy "operator read" on public.ingest_run_log
  for select to authenticated
  using ((select public.is_operator()));

-- tcgcsv_ingest_failed_groups (20260512030000)
drop policy if exists "authenticated read" on public.tcgcsv_ingest_failed_groups;
create policy "operator read" on public.tcgcsv_ingest_failed_groups
  for select to authenticated
  using ((select public.is_operator()));

-- ppt_api_budget (20260610150000)
drop policy if exists "authenticated read" on public.ppt_api_budget;
create policy "operator read" on public.ppt_api_budget
  for select to authenticated
  using ((select public.is_operator()));

-- ebay_finding_budget (20260512000000)
drop policy if exists "authenticated read" on public.ebay_finding_budget;
create policy "operator read" on public.ebay_finding_budget
  for select to authenticated
  using ((select public.is_operator()));

-- browse_getitem_budget (20260610160000)
drop policy if exists "authenticated read" on public.browse_getitem_budget;
create policy "operator read" on public.browse_getitem_budget
  for select to authenticated
  using ((select public.is_operator()));

-- market_sold_finish_dead_letter (20260512010000)
drop policy if exists "authenticated read" on public.market_sold_finish_dead_letter;
create policy "operator read" on public.market_sold_finish_dead_letter
  for select to authenticated
  using ((select public.is_operator()));

-- cron_http_errors (20260512020000)
drop policy if exists "authenticated read" on public.cron_http_errors;
create policy "operator read" on public.cron_http_errors
  for select to authenticated
  using ((select public.is_operator()));

-- market_sold_fetch_log (20260610140000)
drop policy if exists "authenticated read" on public.market_sold_fetch_log;
create policy "operator read" on public.market_sold_fetch_log
  for select to authenticated
  using ((select public.is_operator()));

-- 4) Ops views: add the operator predicate -----------------------------------
-- Each body is the original definition with the predicate added; columns are
-- unchanged. Sources: 20260610140000 (fetch_health), 20260628130000
-- (source summary + observed coverage), 20260628100000 (anomalies),
-- 20260628160000 (outliers).

-- market_sold_fetch_health — non-operators see one all-zeros row.
create or replace view public.market_sold_fetch_health as
select
  count(*)                                          as runs_24h,
  coalesce(sum(items_dequeued), 0)                  as items_dequeued,
  coalesce(sum(processed), 0)                       as processed,
  coalesce(sum(empty_results), 0)                   as empty_results,
  coalesce(sum(error_count), 0)                     as errors,
  count(*) filter (where time_budget_exhausted)     as time_budget_hits,
  count(*) filter (where budget_exhausted)          as api_budget_hits,
  max(ran_at)                                       as last_run_at
from public.market_sold_fetch_log
where ran_at > now() - interval '24 hours'
  and (select public.is_operator());

-- admin_sold_source_summary — grouped, so non-operators see zero rows.
create or replace view public.admin_sold_source_summary as
select
  coalesce(source, 'legacy')                                              as source,
  count(*)::int                                                           as total,
  count(*) filter (where updated_at > now() - interval '7 days')::int    as fresh_7d,
  count(*) filter (
    where updated_at between now() - interval '21 days'
                         and now() - interval '7 days'
  )::int                                                                  as aging_21d,
  count(*) filter (where updated_at < now() - interval '21 days')::int   as stale_21d,
  max(updated_at)                                                         as most_recent_updated_at
from public.market_sold_comps
where (select public.is_operator())
group by coalesce(source, 'legacy')
order by total desc;

-- admin_observed_coverage — non-operators see one all-zeros row.
create or replace view public.admin_observed_coverage as
select
  count(*)::int                                                         as events_30d,
  count(*) filter (where method = 'qty_delta')::int                    as qty_delta_30d,
  count(*) filter (where method = 'disappearance')::int                as disappearance_30d,
  count(distinct pokemon_card_image_id)::int                           as cards_with_events_30d
from public.market_observed_sales
where observed_at > now() - interval '30 days'
  and (select public.is_operator());

-- catalog_ingest_anomalies
create or replace view public.catalog_ingest_anomalies as
select
  function_name,
  ran_at,
  triggered_by,
  items_processed,
  items_failed,
  items_skipped,
  error_summary
from public.ingest_run_log
where ok = true
  and items_failed > 0
  and (select public.is_operator())
order by ran_at desc;

-- admin_sold_comp_outliers
create or replace view public.admin_sold_comp_outliers as
select
  msc.pokemon_card_image_id,
  pci.name                                                        as card_name,
  msc.card_type,
  coalesce(msc.source, 'legacy')                                  as source,
  msc.sample_size,
  msc.average_price_cents,
  pci.tcgplayer_price_cents,
  round(
    msc.average_price_cents::numeric / nullif(pci.tcgplayer_price_cents, 0), 2
  )                                                               as price_ratio,
  msc.updated_at
from public.market_sold_comps      msc
join public.pokemon_card_images    pci
  on pci.id = msc.pokemon_card_image_id
where
  msc.average_price_cents   is not null
  and pci.tcgplayer_price_cents is not null
  and pci.tcgplayer_price_cents  > 0
  and (
    msc.average_price_cents::numeric / pci.tcgplayer_price_cents < 0.25
    or
    msc.average_price_cents::numeric / pci.tcgplayer_price_cents > 4.0
  )
  and (select public.is_operator())
order by
  abs(msc.average_price_cents::numeric / pci.tcgplayer_price_cents - 1) desc;
