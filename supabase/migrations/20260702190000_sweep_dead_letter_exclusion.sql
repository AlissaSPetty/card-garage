-- ---------------------------------------------------------------------------
-- Break the sweep → fail → dead-letter → sweep loop (2026-07-02 digest triage)
-- ---------------------------------------------------------------------------
-- Day-1 digest triage found the dead_letter_backlog warn (178 rows) was NOT
-- the draining sentinel-bug fallout it was assumed to be: the 178 rows were
-- only 18 distinct card+finish items, re-dead-lettered over and over (one
-- sealed product had 60 rows). Mechanism:
--
--   1. Sweep Part B orders by pmr.next_sold_refresh_at asc nulls first; a
--      worker FAILURE never advances next_sold_refresh_at, so the same
--      failing items stay at the front and are re-enqueued every hour.
--   2. The 18 items are permanently unservable residue (code cards, sealed
--      cases, vintage singles with no BIN comps): PPT/observed/Browse all
--      come up empty → no_sold_data_source_available → attempts exhaust →
--      a NEW dead-letter row each cycle.
--   3. The sweep never consults the dead-letter table, so nothing stops it.
--
-- The loop generated ~200 worker errors/day (the worker_error_rate warn),
-- monopolized the hourly PPT tranche slot (starving real cards out of PPT
-- coverage and burning the 48-credit sweep budget), and would have kept the
-- digest unhealthy forever — stalling the 14-day freeze streak.
--
-- Fixes (this migration + a queue-worker change in the same commit):
--   * Part B skips any card with a dead-letter row (active OR retired) —
--     items that failed the whole source chain re-enter only through the
--     daily requeue's resurrection ladder, never through the sweep.
--   * Part A skips finishes with an ACTIVE dead letter (retired items with
--     grown observed data may still re-enter via Part A — that is Part A's
--     documented recovery path).
--   * Worker: dead-lettering now pushes next_sold_refresh_at +30 days, so
--     failed cards sink in the sweep ordering even after their dead-letter
--     rows are eventually cleared.
--   * Digest: dead_letters_active now counts DISTINCT card+finish items
--     (the honest backlog number); raw row count stays in metrics as
--     dead_letter_rows.
--   * One-off: duplicate dead-letter rows collapsed to the newest row per
--     (card, finish).

-- 1) Sweep: dead-letter exclusions ---------------------------------------------

create or replace function public.market_sold_sweep_background(
  p_observed_batch int default 10,
  p_ppt_batch      int default 1
)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  v_card    record;
  v_finish  public.market_rss_card_type;
  v_count   int := 0;
begin
  -- Part A: cards with usable observed-sales summaries (servable for free).
  -- Finishes with an ACTIVE dead letter are skipped — the daily requeue owns
  -- their retry schedule; enqueueing them here would double-work the queue.
  for v_card in
    select s.pokemon_card_image_id
    from public.market_observed_sold_summary s
    left join public.pokemon_card_market_refresh pmr
      on pmr.pokemon_card_image_id = s.pokemon_card_image_id
    where s.sample_size >= 3
      and s.most_recent_observed_at > now() - interval '30 days'
      and public.market_sold_finish_servable(s.pokemon_card_image_id, s.card_type)
      and s.pokemon_card_image_id not in
        (select pokemon_card_image_id from public.dashboard_hot_movers)
      and not exists (
        select 1 from public.market_sold_finish_dead_letter dl
        where dl.pokemon_card_image_id = s.pokemon_card_image_id
          and dl.card_type = s.card_type
          and dl.retry_after is not null
      )
    group by s.pokemon_card_image_id
    having (min(pmr.next_sold_refresh_at) is null or min(pmr.next_sold_refresh_at) < now())
    order by min(pmr.next_sold_refresh_at) asc nulls first
    limit p_observed_batch
  loop
    for v_finish in
      select s2.card_type
      from public.market_observed_sold_summary s2
      where s2.pokemon_card_image_id = v_card.pokemon_card_image_id
        and s2.sample_size >= 3
        and s2.most_recent_observed_at > now() - interval '30 days'
        and public.market_sold_finish_servable(s2.pokemon_card_image_id, s2.card_type)
        and not exists (
          select 1 from public.market_sold_finish_dead_letter dl
          where dl.pokemon_card_image_id = s2.pokemon_card_image_id
            and dl.card_type = s2.card_type
            and dl.retry_after is not null
        )
    loop
      perform public.market_sold_enqueue_background(
        v_card.pokemon_card_image_id, v_finish, 50
      );
    end loop;
    v_count := v_count + 1;
  end loop;

  -- Part B: priced cards for the PPT tranche — primary finish only. Cards
  -- with ANY dead-letter history are excluded: they already failed the full
  -- source chain, and only the requeue's resurrection ladder (with its
  -- servability filter and 3-strike retirement) may retry them. Without this
  -- the failure loop monopolizes the tranche slot and the PPT budget.
  for v_card in
    select
      pci.id,
      pci.card_number,
      (select f from public.tcgplayer_active_finishes(pci.id) as f limit 1) as primary_finish
    from public.pokemon_card_images pci
    left join public.pokemon_card_market_refresh pmr
      on pmr.pokemon_card_image_id = pci.id
    where pci.tcgplayer_product_id is not null
      and pci.tcgplayer_price_cents >= 300
      and pci.id not in
        (select pokemon_card_image_id from public.dashboard_hot_movers)
      and not exists (
        select 1 from public.market_observed_sold_summary s
        where s.pokemon_card_image_id = pci.id
          and s.sample_size >= 3
          and s.most_recent_observed_at > now() - interval '30 days'
      )
      and not exists (
        select 1 from public.market_sold_finish_dead_letter dl
        where dl.pokemon_card_image_id = pci.id
      )
      and (pmr.next_sold_refresh_at is null or pmr.next_sold_refresh_at < now())
    order by pmr.next_sold_refresh_at asc nulls first, pci.tcgplayer_price_cents desc
    limit p_ppt_batch
  loop
    v_finish := case
      when v_card.card_number is null or trim(v_card.card_number) = ''
        then 'Normal'::public.market_rss_card_type
      else coalesce(v_card.primary_finish, 'Normal'::public.market_rss_card_type)
    end;
    perform public.market_sold_enqueue_background(v_card.id, v_finish, 35);
    v_count := v_count + 1;
  end loop;

  return v_count;
end;
$$;

grant execute on function public.market_sold_sweep_background(int, int) to service_role;

-- 2) One-off: collapse duplicate dead-letter rows ------------------------------
-- Keep the single newest row per (card, finish); prefer an active row over
-- retired ones so the requeue ladder state survives.

delete from public.market_sold_finish_dead_letter d
using (
  select id,
         row_number() over (
           partition by pokemon_card_image_id, card_type
           order by (retry_after is not null) desc, failed_at desc
         ) as rn
  from public.market_sold_finish_dead_letter
) ranked
where ranked.id = d.id
  and ranked.rn > 1;

-- 3) One-off: sink the looping items in the sweep ordering ---------------------
-- Mirrors what the worker now does on every dead-letter.

update public.pokemon_card_market_refresh pmr
set next_sold_refresh_at = now() + interval '30 days',
    updated_at = now()
where pmr.pokemon_card_image_id in (
  select distinct pokemon_card_image_id
  from public.market_sold_finish_dead_letter
  where retry_after is not null
);

-- 4) Digest: count distinct dead-letter items, keep raw rows as context --------
-- Full replacement of run_data_health_digest() from 20260702160000; the only
-- changes are v_dead_active (distinct card+finish), the new v_dead_rows
-- metric, and the warn wording.

create or replace function public.run_data_health_digest(p_notify boolean default true)
returns jsonb
language plpgsql
security definer
set search_path = public
set statement_timeout = '10min'
as $$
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
  v_outliers        int;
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

  select count(*) into v_outliers
    from public.admin_sold_comp_outliers;  -- definer owner passes is_operator()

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
      'detail', format('sold-comp outliers grew %s → %s since yesterday',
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
    'stale_ratio_pct',   v_stale_ratio_pct,
    'hot_movers_stale_48h', v_hot_stale,
    'catalog_finalize_ok_26h', v_finalize_ok_26h,
    'catalog_failed_groups', v_failed_groups,
    'catalog_failed_groups_sample', v_failed_groups_sample,
    'finish_drift_count', v_finish_drift,
    'finish_drift_stale', v_finish_drift_stale,
    'finish_drift_sample', v_finish_drift_sample,
    'snapshot_gap_cards', v_snapshot_gap,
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
$$;

revoke execute on function public.run_data_health_digest(boolean)
  from public, anon, authenticated;
