-- ---------------------------------------------------------------------------
-- Sold-comp manual review queue (2026-07-08 audit follow-up, lightweight).
--
-- Two gaps this closes:
--   1. Outliers re-alarm forever: the outliers panel and digest outlier_count
--      cannot distinguish "new, needs eyes" from "reviewed, known state"
--      (e.g. the 5 vintage RH rows whose TCG baseline is the broken number).
--   2. Guard rejections are invisible: when the observed/PPT/browse write
--      guards refuse a value it is only a console log — a wrongly-refused
--      correct price would never be seen, and refusals are labeled ground
--      truth for tuning the ratio band later.
--
-- Design:
--   - sold_comp_reviews: one current verdict per (card, finish), PINNED to
--     the value that was judged (reviewed_average_price_cents). If the comp's
--     value later changes, the pin no longer matches and the row re-enters
--     the queue as unreviewed instead of staying acknowledged forever.
--   - review_sold_comp() RPC: operator-only. 'confirmed_correct' just
--     records the verdict; 'bad_data' also deletes the comp row + its
--     same-source snapshot rows (same class of correction as migrations
--     20260702150000 / 20260720000000, but on-demand — SQL functions
--     deleting comps has precedent in market_sold_prune_drifted_comps()).
--   - admin_sold_comp_outliers gains an appended review_verdict column
--     (null when unreviewed OR when the pinned value no longer matches).
--   - Digest outlier_count now counts only unacknowledged outliers;
--     acknowledged count + guard rejections trend as new metrics.
--   - sold_comp_guard_rejections: written by the queue worker whenever a
--     write guard refuses a value; pruned to 30 days (log, not history).
-- ---------------------------------------------------------------------------

-- ----- 1. Review verdicts ----------------------------------------------------

create table if not exists public.sold_comp_reviews (
  id uuid primary key default gen_random_uuid(),
  pokemon_card_image_id uuid not null references public.pokemon_card_images(id) on delete cascade,
  card_type public.market_rss_card_type not null,
  verdict text not null check (verdict in ('confirmed_correct', 'bad_data')),
  note text,
  -- The value/source the operator actually judged — the pin that expires the
  -- verdict when the comp changes.
  reviewed_average_price_cents integer not null,
  reviewed_source text,
  reviewed_by uuid references auth.users(id) on delete set null,
  reviewed_at timestamptz not null default now(),
  unique (pokemon_card_image_id, card_type)
);

alter table public.sold_comp_reviews enable row level security;

-- Operator-only ops surface (invariant #8). All writes go through the RPC;
-- the select policy lets the AdminPage read verdicts directly if needed.
create policy sold_comp_reviews_operator_select
  on public.sold_comp_reviews for select
  to authenticated
  using ((select public.is_operator()));

grant select on public.sold_comp_reviews to authenticated;

-- Operator gate for SECURITY DEFINER contexts: is_operator()'s role fallback
-- (current_user in postgres/service_role/...) evaluates against the FUNCTION
-- OWNER inside a definer function, which would wave through any caller with
-- no profile row (e.g. anon). This check has no fallback: a real profile row
-- with is_operator = true, or nothing.
create or replace function public.review_sold_comp(
  p_card_id uuid,
  p_card_type public.market_rss_card_type,
  p_verdict text,
  p_note text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_comp record;
begin
  if coalesce(
       (select p.is_operator from public.profiles p where p.id = (select auth.uid())),
       false
     ) is not true then
    raise exception 'review_sold_comp: operator only';
  end if;

  if p_verdict not in ('confirmed_correct', 'bad_data') then
    raise exception 'review_sold_comp: invalid verdict %', p_verdict;
  end if;

  select average_price_cents, source into v_comp
    from public.market_sold_comps
   where pokemon_card_image_id = p_card_id
     and card_type = p_card_type;
  if not found or v_comp.average_price_cents is null then
    raise exception 'review_sold_comp: no sold comp value to review for % %',
      p_card_id, p_card_type;
  end if;

  insert into public.sold_comp_reviews
    (pokemon_card_image_id, card_type, verdict, note,
     reviewed_average_price_cents, reviewed_source, reviewed_by)
  values
    (p_card_id, p_card_type, p_verdict, p_note,
     v_comp.average_price_cents, v_comp.source, auth.uid())
  on conflict (pokemon_card_image_id, card_type) do update
    set verdict = excluded.verdict,
        note = excluded.note,
        reviewed_average_price_cents = excluded.reviewed_average_price_cents,
        reviewed_source = excluded.reviewed_source,
        reviewed_by = excluded.reviewed_by,
        reviewed_at = now();

  if p_verdict = 'bad_data' then
    -- Same-source snapshots go too, so card_price_history stops
    -- forward-filling the bad series (data correction, not a prune policy
    -- change — 20260702150000 precedent). Snapshots from other sources for
    -- the pair are left alone.
    delete from public.market_sold_comp_snapshots s
     where s.pokemon_card_image_id = p_card_id
       and s.card_type = p_card_type
       and s.source is not distinct from v_comp.source;

    delete from public.market_sold_comps c
     where c.pokemon_card_image_id = p_card_id
       and c.card_type = p_card_type;
  end if;
end;
$$;

revoke execute on function public.review_sold_comp(uuid, public.market_rss_card_type, text, text) from public, anon;
grant execute on function public.review_sold_comp(uuid, public.market_rss_card_type, text, text) to authenticated;

-- ----- 2. Guard rejection log ------------------------------------------------

create table if not exists public.sold_comp_guard_rejections (
  id uuid primary key default gen_random_uuid(),
  pokemon_card_image_id uuid not null references public.pokemon_card_images(id) on delete cascade,
  card_type public.market_rss_card_type not null,
  source text not null,             -- 'observed' | 'pokemonpricetracker' | 'browse_estimate'
  rejected_average_cents integer,
  sample_size integer,
  baseline_market_cents integer,
  baseline_low_cents integer,
  baseline_high_cents integer,
  rejected_at timestamptz not null default now()
);

create index if not exists idx_sold_comp_guard_rejections_at
  on public.sold_comp_guard_rejections (rejected_at desc);

alter table public.sold_comp_guard_rejections enable row level security;

create policy sold_comp_guard_rejections_operator_select
  on public.sold_comp_guard_rejections for select
  to authenticated
  using ((select public.is_operator()));

grant select on public.sold_comp_guard_rejections to authenticated;
-- Writes come from the queue worker (service role — bypasses RLS).

create or replace function public.prune_sold_comp_guard_rejections(p_keep_days integer default 30)
returns void
language sql
security definer
set search_path = public
as $$
  delete from public.sold_comp_guard_rejections
  where rejected_at < now() - make_interval(days => p_keep_days);
$$;

select cron.schedule(
  'sold-comp-guard-rejections-prune',
  '55 1 * * *',
  $$ select public.prune_sold_comp_guard_rejections(30) $$
);

-- ----- 3. admin_sold_comp_outliers: appended review_verdict column -----------
-- Full restate from 20260718000000; only the reviews join + final column are
-- new. review_verdict is null when unreviewed OR when the pinned value no
-- longer matches the current average (verdict expired — row needs re-review).

create or replace view public.admin_sold_comp_outliers as
with candidate as (
  select
    msc.pokemon_card_image_id,
    pci.name                        as card_name,
    msc.card_type,
    coalesce(msc.source, 'legacy')  as source,
    msc.sample_size,
    msc.average_price_cents,
    msc.updated_at,
    pci.tcgplayer_price_cents       as card_level_cents,
    pci.tcgplayer_prices_by_finish  as by_finish,
    case msc.card_type::text
      when 'Holo'         then 'Holofoil'
      when 'Reverse Holo' then 'Reverse Holofoil'
      else msc.card_type::text
    end                             as finish_key
  from public.market_sold_comps      msc
  join public.pokemon_card_images    pci
    on pci.id = msc.pokemon_card_image_id
  where msc.average_price_cents   is not null
    and pci.tcgplayer_price_cents is not null
    and pci.tcgplayer_price_cents  > 0
),
resolved as (
  select c.*,
         coalesce(matched.cents, closest.cents, c.card_level_cents) as baseline_cents,
         coalesce(matched.finish, closest.finish, 'card_level')     as baseline_finish
  from candidate c
  -- Exact finish match in the by-finish JSON.
  left join lateral (
    select (c.by_finish -> c.finish_key ->> 'market_cents')::int as cents,
           c.finish_key                                          as finish
     where (c.by_finish -> c.finish_key ->> 'market_cents')::int > 0
  ) matched on true
  -- No exact key (vintage label fallback): most plausible available finish —
  -- flags only comps implausible against every price the card actually has.
  left join lateral (
    select e.key                            as finish,
           (e.value ->> 'market_cents')::int as cents
      from jsonb_each(coalesce(c.by_finish, '{}'::jsonb)) e
     where (e.value ->> 'market_cents')::int > 0
     order by abs(ln(greatest(c.average_price_cents, 1)::numeric
                     / (e.value ->> 'market_cents')::numeric))
     limit 1
  ) closest on true
)
select
  r.pokemon_card_image_id,
  r.card_name,
  r.card_type,
  r.source,
  r.sample_size,
  r.average_price_cents,
  r.baseline_cents                as tcgplayer_price_cents,
  round(
    r.average_price_cents::numeric / nullif(r.baseline_cents, 0), 2
  )                               as price_ratio,
  r.updated_at,
  r.baseline_finish,
  rev.verdict                     as review_verdict
from resolved r
left join public.sold_comp_reviews rev
  on rev.pokemon_card_image_id = r.pokemon_card_image_id
 and rev.card_type = r.card_type
 and rev.reviewed_average_price_cents = r.average_price_cents
where not public.sold_comp_ratio_ok(r.average_price_cents, r.baseline_cents)
  and (select public.is_operator())
order by
  abs(r.average_price_cents::numeric / nullif(r.baseline_cents, 0) - 1) desc;

-- ----- 4. Digest: acknowledged outliers + guard rejections -------------------
-- Full restate of run_data_health_digest() from 20260719000000; new code
-- marked "(20260721000000)". outlier_count now counts only UNACKNOWLEDGED
-- outliers — the outlier_growth trend check keeps working against the same
-- metric key, and acknowledging a known row is what stops it re-alarming.

create or replace function public.run_data_health_digest(p_notify boolean default true)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
set statement_timeout to '10min'
as $function$
declare
  -- worker (24 h)
  v_runs_24h        int;
  v_processed_24h   bigint;
  v_errors_24h      bigint;
  -- moat (30 d)
  v_qty_delta_30d   int;
  v_disapp_30d      int;
  -- queue
  v_dead_active     int;   -- DISTINCT card+finish items still scheduled for resurrection
  v_dead_rows       int;   -- raw active rows (context only)
  -- comps quality
  v_outliers        int;      -- unacknowledged outliers (20260721000000)
  v_outliers_acked  int;      -- confirmed_correct with a still-matching pin
  v_guard_rejections_24h int; -- write-guard refusals (20260721000000)
  v_stale_ratio_pct numeric;  -- % of sold comps not updated in 21 d
  v_hot_stale       int;      -- hot movers with no sold refresh in 48 h
  -- catalog
  v_finalize_ok_26h boolean;
  v_failed_groups        int;    -- tcgcsv groups currently failed closed
  v_failed_groups_sample jsonb;
  -- structural integrity (DATA_STRUCTURE_PLAN item 3)
  v_finish_drift        int;
  v_finish_drift_stale  int;
  v_finish_drift_sample jsonb;
  v_snapshot_gap        int;
  -- TCG baseline self-consistency (20260719000000; metric only, never an issue)
  v_tcg_baseline_total        int;
  v_tcg_baseline_inconsistent int;
  -- zero-write sentinels (20260706210148)
  v_sealed_bin_7d       int;
  v_sealed_bin_total    int;
  v_bin_newest          timestamptz;
  v_snapshots_24h       bigint;
  v_ingest_log_ok_24h   boolean;
  v_sold_source_counts  jsonb;
  -- cron HTTP call health (20260714000000; timeout split 20260718000000)
  v_cron_http_errors_24h    int;
  v_cron_http_timeouts_24h  int;
  v_cron_http_errors_sample jsonb;
  -- growth trend (DATA_STRUCTURE_PLAN item 4; context only, never an issue)
  v_table_sizes     jsonb;
  -- budgets (context only, never an issue)
  v_ppt_used        int;
  v_ppt_cap         int;
  -- yesterday, for trend checks
  v_prev            jsonb;
  v_prev_outliers   numeric;
  v_prev_stale_pct  numeric;
  -- output
  v_issues          jsonb := '[]'::jsonb;
  v_metrics         jsonb;
  v_msg             text;
begin
  -- ----- collect ------------------------------------------------------------
  select count(*),
         coalesce(sum(processed), 0),
         coalesce(sum(error_count), 0)
    into v_runs_24h, v_processed_24h, v_errors_24h
    from public.market_sold_fetch_log
   where ran_at > now() - interval '24 hours';

  select count(*) filter (where method = 'qty_delta'),
         count(*) filter (where method = 'disappearance')
    into v_qty_delta_30d, v_disapp_30d
    from public.market_observed_sales
   where observed_at > now() - interval '30 days';

  -- "active" = still scheduled for resurrection (retired rows have
  -- retry_after = null after the 3rd resurrection). Distinct items — the
  -- 2026-07-02 loop inflated raw rows 10x over the real backlog.
  select count(distinct (pokemon_card_image_id, card_type)), count(*)
    into v_dead_active, v_dead_rows
    from public.market_sold_finish_dead_letter
   where retry_after is not null;

  -- Unacknowledged vs acknowledged outliers (20260721000000). A verdict only
  -- counts while its pinned value still matches the current comp — the view
  -- nulls review_verdict otherwise. Definer owner passes is_operator().
  select count(*) filter (where review_verdict is distinct from 'confirmed_correct'),
         count(*) filter (where review_verdict = 'confirmed_correct')
    into v_outliers, v_outliers_acked
    from public.admin_sold_comp_outliers;

  select count(*) into v_guard_rejections_24h
    from public.sold_comp_guard_rejections
   where rejected_at > now() - interval '24 hours';

  select round(
           100.0 * count(*) filter (where updated_at < now() - interval '21 days')
           / nullif(count(*), 0), 1)
    into v_stale_ratio_pct
    from public.market_sold_comps;

  select count(*) into v_hot_stale
    from public.dashboard_hot_movers dhm
   where not exists (
           select 1
             from public.market_sold_comps msc
            where msc.pokemon_card_image_id = dhm.pokemon_card_image_id
              and msc.updated_at > now() - interval '48 hours'
         );

  select exists (
           select 1 from public.ingest_run_log
            where function_name = 'catalog-finalize'
              and ok = true
              and ran_at > now() - interval '26 hours'
         )
    into v_finalize_ok_26h;

  -- Catalog groups currently failed closed (fetch error, shape_mismatch, or
  -- plausibility refusal). Rows clear on the next successful ingest of the
  -- group; anything sitting here means part of the catalog is running on
  -- yesterday's prices — visible per group in the admin failed-groups panel.
  with fg as (
    select group_id, name, attempts, max_attempts, last_error, last_attempt_at,
           row_number() over (order by last_attempt_at desc) as rn
      from public.tcgcsv_ingest_failed_groups
  )
  select count(*),
         coalesce(
           jsonb_agg(jsonb_build_object(
             'group_id', group_id, 'name', name,
             'attempts', attempts, 'last_error', left(last_error, 200)))
             filter (where rn <= 10),
           '[]'::jsonb)
    into v_failed_groups, v_failed_groups_sample
    from fg;

  -- ppt_api_budget holds one row per (day_utc, bucket) since 20260622032000
  -- (sweep + hot_mover, 48 credits each) — sum buckets for the daily totals.
  select sum(calls_used), sum(daily_cap) into v_ppt_used, v_ppt_cap
    from public.ppt_api_budget
   where day_utc = current_date;

  -- Finish drift: comps stored under a finish that is no longer servable for
  -- the card. metrics carry the full count + first-10 sample; the WARN counts
  -- only rows the daily pruner (sold-comps-prune-drifted, 12:30 UTC) should
  -- already have removed — anything else is expected churn inside the
  -- pruner's tolerance window.
  with drift as (
    select msc.pokemon_card_image_id, msc.card_type::text as card_type,
           (coalesce(msc.sample_size, 0) = 0
            and msc.average_price_cents is null)       as is_empty,
           msc.created_at, msc.updated_at
      from public.market_sold_comps msc
     where not public.market_sold_finish_servable(msc.pokemon_card_image_id, msc.card_type)
  ),
  numbered as (
    select drift.*, row_number() over () as rn from drift
  )
  select count(*),
         count(*) filter (where (is_empty and created_at < now() - interval '2 days')
                             or (not is_empty and updated_at < now() - interval '32 days')),
         coalesce(
           jsonb_agg(jsonb_build_object('card_id', pokemon_card_image_id,
                                        'card_type', card_type))
             filter (where rn <= 10),
           '[]'::jsonb)
    into v_finish_drift, v_finish_drift_stale, v_finish_drift_sample
    from numbered;

  -- Snapshot continuity: every finish with a non-null market price in the
  -- catalog JSON (rewritten each ingest) must have a latest snapshot carrying
  -- that same market_price_cents — insert_tcgplayer_snapshots_if_changed
  -- change-detects on exactly that column. A mismatch or missing row that has
  -- persisted > 2 days (several ingest cycles) is a genuinely missed write.
  -- Finishes whose market price is null are intentionally snapshot-free and
  -- are not compared (the card-level tcgplayer_price_cents fallback chain
  -- must never be compared against snapshots — see 2026-07-02 triage).
  with finish_prices as (
    select p.id as card_id, e.key as sub_type_name,
           (e.value ->> 'market_cents')::int as json_market_cents
      from public.pokemon_card_images p,
           jsonb_each(p.tcgplayer_prices_by_finish) e
     where p.tcgplayer_prices_by_finish is not null
       and (e.value ->> 'market_cents') is not null
  ),
  latest as (
    select distinct on (s.pokemon_card_image_id, s.sub_type_name)
           s.pokemon_card_image_id, s.sub_type_name, s.market_price_cents, s.ingested_at
      from public.tcgplayer_price_snapshots s
     where s.pokemon_card_image_id is not null
     order by s.pokemon_card_image_id, s.sub_type_name, s.ingested_at desc
  )
  select count(distinct fp.card_id) into v_snapshot_gap
    from finish_prices fp
    left join latest l
      on l.pokemon_card_image_id = fp.card_id
     and l.sub_type_name         = fp.sub_type_name
   where (l.sub_type_name is null
          or l.market_price_cents is distinct from fp.json_market_cents)
     and (l.ingested_at is null or l.ingested_at < now() - interval '2 days');

  -- TCG baseline self-consistency (20260719000000): finishes whose market
  -- price sits outside TCGplayer's own low..high listing range — the broken
  -- baseline pattern the write guards' tcgBaselineSelfConsistent() keys
  -- on (against an inconsistent baseline the guard accepts rather than
  -- rejects, since the baseline itself is the suspect number). Trend metric
  -- only: a step change means a tcgcsv upstream pricing shift.
  with f as (
    select (e.value ->> 'market_cents')::int as market,
           (e.value ->> 'low_cents')::int    as low,
           (e.value ->> 'high_cents')::int   as high
      from public.pokemon_card_images p,
           jsonb_each(p.tcgplayer_prices_by_finish) e
     where p.tcgplayer_prices_by_finish is not null
  )
  select count(*),
         count(*) filter (where (low  is not null and low  > 0 and market < low)
                             or (high is not null and high > 0 and market > high))
    into v_tcg_baseline_total, v_tcg_baseline_inconsistent
    from f
   where market is not null and market > 0;

  -- Zero-write sentinels (20260706210148): expected-but-absent writes.
  select count(*) filter (where m.updated_at > now() - interval '7 days'),
         count(*)
    into v_sealed_bin_7d, v_sealed_bin_total
    from public.market_rss_cards m
    join public.pokemon_card_images p on p.id = m.pokemon_card_image_id
   where coalesce(p.card_number, '') = '';

  select max(updated_at) into v_bin_newest
    from public.market_rss_cards;

  select count(*) into v_snapshots_24h
    from public.tcgplayer_price_snapshots
   where ingested_at > now() - interval '24 hours';

  select exists (
           select 1 from public.ingest_run_log
            where function_name = 'pokemon-card-images-ingest'
              and ok = true
              and ran_at > now() - interval '24 hours'
         )
    into v_ingest_log_ok_24h;

  select coalesce(jsonb_object_agg(coalesce(source, 'none'), n), '{}'::jsonb)
    into v_sold_source_counts
    from (
      select source, count(*) as n
        from public.market_sold_comps
       where average_price_cents is not null
       group by source
    ) s;

  -- Cron HTTP call failures (20260714000000). Excludes the vault-missing
  -- rows (config issue, caught immediately by every other check failing).
  -- Timeout split (20260718000000): 'request timed out' is the literal
  -- check_cron_http_responses() writes for resp.timed_out — the two must
  -- stay in sync. Timeouts are counted separately: the request was
  -- delivered, so the target was deployed and reachable; with cron_post's
  -- 150s pg_net timeout a residual timeout usually means a long run, not an
  -- outage. Hard failures (non-2xx, or no response row ever recorded) keep
  -- the CRITICAL.
  with recent_errors as (
    select job_name, status_code, left(response, 200) as response,
           (response = 'request timed out') as is_timeout,
           detected_at,
           row_number() over (order by detected_at desc) as rn
      from public.cron_http_errors
     where detected_at > now() - interval '24 hours'
       and response not like 'Vault secret missing%'
  )
  select count(*) filter (where not is_timeout),
         count(*) filter (where is_timeout),
         coalesce(
           jsonb_agg(jsonb_build_object(
             'job_name', job_name, 'status_code', status_code, 'response', response))
             filter (where rn <= 10),
           '[]'::jsonb)
    into v_cron_http_errors_24h, v_cron_http_timeouts_24h, v_cron_http_errors_sample
    from recent_errors;

  -- Growth trend: total on-disk size (table + indexes + toast) of the large
  -- market tables. The first three are permanent by policy (the product/moat
  -- — never prune without a plan doc); the rest are pruned but worth watching.
  select jsonb_object_agg(t.name, pg_total_relation_size(('public.' || t.name)::regclass))
    into v_table_sizes
    from unnest(array[
      'market_sold_comp_snapshots',
      'market_observed_sales',
      'graded_card_sold_comps',
      'tcgplayer_price_snapshots',
      'market_rss_active_observations',
      'market_rss_cards'
    ]) as t(name);

  select metrics into v_prev
    from public.data_health_digest
   where day_utc = current_date - 1;
  v_prev_outliers  := (v_prev ->> 'outlier_count')::numeric;
  v_prev_stale_pct := (v_prev ->> 'stale_ratio_pct')::numeric;

  -- ----- evaluate -------------------------------------------------------------
  if v_runs_24h = 0 then
    v_issues := v_issues || jsonb_build_object(
      'severity', 'critical', 'code', 'worker_not_running',
      'detail', 'queue worker logged zero runs in 24h — check pg_cron + edge function');
  elsif v_processed_24h = 0 then
    v_issues := v_issues || jsonb_build_object(
      'severity', 'critical', 'code', 'worker_silent',
      'detail', format('%s runs in 24h but zero items processed', v_runs_24h));
  end if;

  if not v_finalize_ok_26h then
    v_issues := v_issues || jsonb_build_object(
      'severity', 'critical', 'code', 'catalog_finalize_gap',
      'detail', 'no successful catalog-finalize in 26h — Hot 24 and deltas are stale');
  end if;

  if v_errors_24h > v_processed_24h and v_errors_24h > 10 then
    v_issues := v_issues || jsonb_build_object(
      'severity', 'warn', 'code', 'worker_error_rate',
      'detail', format('%s errors vs %s processed in 24h', v_errors_24h, v_processed_24h));
  end if;

  if v_qty_delta_30d = 0 then
    v_issues := v_issues || jsonb_build_object(
      'severity', 'warn', 'code', 'moat_stalled',
      'detail', 'zero qty_delta observed events in 30d — the moat stopped accumulating');
  end if;

  if v_dead_active > 50 then
    v_issues := v_issues || jsonb_build_object(
      'severity', 'warn', 'code', 'dead_letter_backlog',
      'detail', format('%s distinct card+finish items awaiting resurrection (%s rows)',
                       v_dead_active, v_dead_rows));
  end if;

  if v_prev_outliers is not null and v_outliers - v_prev_outliers > 5 then
    v_issues := v_issues || jsonb_build_object(
      'severity', 'warn', 'code', 'outlier_growth',
      'detail', format('sold-comp outliers grew %s → %s since yesterday (unacknowledged only)',
                       v_prev_outliers, v_outliers));
  end if;

  if v_prev_stale_pct is not null
     and v_stale_ratio_pct - v_prev_stale_pct > 5 then
    v_issues := v_issues || jsonb_build_object(
      'severity', 'warn', 'code', 'stale_ratio_climb',
      'detail', format('stale sold-comp ratio climbed %s%% → %s%%',
                       v_prev_stale_pct, v_stale_ratio_pct));
  end if;

  if v_hot_stale > 12 then
    v_issues := v_issues || jsonb_build_object(
      'severity', 'warn', 'code', 'hot_movers_stale',
      'detail', format('%s of the Hot 24 have no sold refresh in 48h', v_hot_stale));
  end if;

  if v_failed_groups > 0 then
    v_issues := v_issues || jsonb_build_object(
      'severity', 'warn', 'code', 'catalog_failed_groups',
      'detail', format('%s tcgcsv groups failed closed (fetch/shape/plausibility) — those sets are on stale prices; see metrics.catalog_failed_groups_sample and the admin failed-groups panel',
                       v_failed_groups));
  end if;

  if v_finish_drift_stale > 0 then
    v_issues := v_issues || jsonb_build_object(
      'severity', 'warn', 'code', 'finish_drift',
      'detail', format('%s drifted sold comps outlived the pruner tolerance (%s drifted total) — check sold-comps-prune-drifted cron; see metrics.finish_drift_sample',
                       v_finish_drift_stale, v_finish_drift));
  end if;

  if v_snapshot_gap > 0 then
    v_issues := v_issues || jsonb_build_object(
      'severity', 'warn', 'code', 'snapshot_gap',
      'detail', format('%s cards have a finish whose market price does not match its latest snapshot for > 2 days — check insert_tcgplayer_snapshots_if_changed path', v_snapshot_gap));
  end if;

  -- Zero-write sentinel issues (20260706210148)
  if v_sealed_bin_7d = 0 then
    v_issues := v_issues || jsonb_build_object(
      'severity', 'warn', 'code', 'sealed_bin_stalled',
      'detail', format('zero sealed-product BIN rows updated in 7d (%s total) — sealed crawl/on-demand path is writing nothing; check market-comps-ingest deployed version vs repo',
                       v_sealed_bin_total));
  end if;

  if v_bin_newest is null or v_bin_newest < now() - interval '2 days' then
    v_issues := v_issues || jsonb_build_object(
      'severity', 'warn', 'code', 'bin_ingest_stalled',
      'detail', format('newest market_rss_cards update is %s — the 10-min BIN crawl has written nothing for > 2 days',
                       coalesce(v_bin_newest::text, 'never')));
  end if;

  if v_snapshots_24h > 0 and not v_ingest_log_ok_24h then
    v_issues := v_issues || jsonb_build_object(
      'severity', 'warn', 'code', 'ingest_log_gap',
      'detail', format('%s price snapshots written in 24h but no ok pokemon-card-images-ingest row in ingest_run_log — ingest calls are being killed before their end-of-run log write (batch size too large?)',
                       v_snapshots_24h));
  end if;

  -- Cron HTTP call health (20260714000000; timeout split 20260718000000)
  if v_cron_http_errors_24h > 0 then
    v_issues := v_issues || jsonb_build_object(
      'severity', 'critical', 'code', 'cron_http_failures',
      'detail', format('%s cron-invoked HTTP calls failed hard (non-2xx, or no response ever recorded) in 24h — see metrics.cron_http_errors_sample; a deployed-but-unreachable function (missing verify_jwt=false, or never functions-deployed) produces exactly this',
                       v_cron_http_errors_24h));
  end if;

  if v_cron_http_timeouts_24h > 0 then
    v_issues := v_issues || jsonb_build_object(
      'severity', 'warn', 'code', 'cron_http_timeouts',
      'detail', format('%s cron-invoked HTTP calls got no response within cron_post''s 150s pg_net timeout — the request was delivered (target deployed and reachable), so the function likely kept running past the wait; verify completion via ingest_run_log or the target''s own write trail',
                       v_cron_http_timeouts_24h));
  end if;

  -- ----- record ---------------------------------------------------------------
  v_metrics := jsonb_build_object(
    'runs_24h',          v_runs_24h,
    'processed_24h',     v_processed_24h,
    'errors_24h',        v_errors_24h,
    'qty_delta_30d',     v_qty_delta_30d,
    'disappearance_30d', v_disapp_30d,
    'dead_letters_active', v_dead_active,
    'dead_letter_rows',  v_dead_rows,
    'outlier_count',     v_outliers,
    'outliers_acknowledged', v_outliers_acked,
    'guard_rejections_24h', v_guard_rejections_24h,
    'stale_ratio_pct',   v_stale_ratio_pct,
    'hot_movers_stale_48h', v_hot_stale,
    'catalog_finalize_ok_26h', v_finalize_ok_26h,
    'catalog_failed_groups', v_failed_groups,
    'catalog_failed_groups_sample', v_failed_groups_sample,
    'finish_drift_count', v_finish_drift,
    'finish_drift_stale', v_finish_drift_stale,
    'finish_drift_sample', v_finish_drift_sample,
    'snapshot_gap_cards', v_snapshot_gap,
    'tcg_baseline_finishes_total',        v_tcg_baseline_total,
    'tcg_baseline_inconsistent_finishes', v_tcg_baseline_inconsistent,
    'sealed_bin_rows_7d', v_sealed_bin_7d,
    'sealed_bin_rows_total', v_sealed_bin_total,
    'bin_newest_updated_at', v_bin_newest,
    'snapshots_24h',     v_snapshots_24h,
    'catalog_ingest_log_ok_24h', v_ingest_log_ok_24h,
    'sold_source_counts', v_sold_source_counts,
    'cron_http_errors_24h', v_cron_http_errors_24h,
    'cron_http_timeouts_24h', v_cron_http_timeouts_24h,
    'cron_http_errors_sample', v_cron_http_errors_sample,
    'table_size_bytes',  v_table_sizes,
    'ppt_used',          v_ppt_used,
    'ppt_cap',           v_ppt_cap
  );

  insert into public.data_health_digest
    (day_utc, ran_at, healthy, issue_count, issues, metrics)
  values
    (current_date, now(),
     jsonb_array_length(v_issues) = 0,
     jsonb_array_length(v_issues),
     v_issues, v_metrics)
  on conflict (day_utc) do update
    set ran_at = excluded.ran_at,
        healthy = excluded.healthy,
        issue_count = excluded.issue_count,
        issues = excluded.issues,
        metrics = excluded.metrics;

  -- ----- notify (issues only — healthy days stay quiet) ----------------------
  if p_notify and jsonb_array_length(v_issues) > 0 then
    select 'Card Garage data health — ' || current_date || e'\n' ||
           string_agg(
             upper(i ->> 'severity') || ' ' || (i ->> 'code') || ': ' || (i ->> 'detail'),
             e'\n')
      into v_msg
      from jsonb_array_elements(v_issues) i;
    perform private.post_health_webhook(v_msg);
  end if;

  return jsonb_build_object('issues', v_issues, 'metrics', v_metrics);
end;
$function$;
