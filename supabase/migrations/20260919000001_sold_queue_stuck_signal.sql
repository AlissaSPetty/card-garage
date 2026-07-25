-- ---------------------------------------------------------------------------
-- Operator signal for a stuck sold-comp queue
-- ---------------------------------------------------------------------------
-- The 2026-07-17 sealed stall (see 20260919000000) hid for seven days even
-- though market_sold_queue_depth.oldest_ready_enqueued_at was showing a
-- week-old timestamp the whole time: nothing on the Admin panel called it out
-- and no digest issue fired on it. Two additions here:
--
--   1. market_sold_queue_depth.stuck_at_attempt_cap — items sitting at the
--      attempt cap for over 48 h. Zero in a healthy queue; a nonzero value is
--      the exact shape of a permanently-failing item that the retry ladder is
--      not draining. Rendered next to the dead-letter stat in AdminPage.tsx.
--   2. run_data_health_digest() WARN `sold_queue_stuck` — fires when the oldest
--      READY queue item is older than 48 h, plus a
--      `sold_queue_oldest_ready_hours` metric so the trend is visible in the
--      digest history even on healthy days.
--
-- dead_letter_backlog's `> 50` threshold is deliberately left at 50. With the
-- 72 h plateau escape hatch in place (sold_queue_failure_policy.ts) the 53
-- stuck items would have reached dead letter and only barely tripped it — but
-- sold_queue_stuck fires 48 h into the stall, well before dead-lettering, so it
-- is the earlier signal and lowering the backlog threshold would only add noise.
--
-- The function body below is a verbatim copy of 20260918000000's, which is a
-- verbatim restate of 20260915000000's. Only the four hunks named above are
-- added (declaration / select / issue block / metrics key) — diff this file
-- against 20260918000000 before pushing.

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
  v_queue_oldest_hours numeric;  -- age of the oldest READY queue item (20260919000001)
  -- low-value exclusion (20260905000000; metric only, never an issue)
  v_low_value_excluded int;
  -- comps quality
  v_outliers        int;      -- unacknowledged outliers (20260721000000)
  v_outliers_acked  int;      -- confirmed_correct with a still-matching pin
  v_guard_rejections_24h int; -- write-guard refusals (20260721000000)
  v_stale_ratio_pct numeric;  -- % of PRICED sold comps not checked in 21 d (20260915000000)
  v_empty_placeholders int;   -- sample_size=0 rows: no sold data ever found (not a failure)
  v_hot_stale       int;      -- hot movers with no sold check in 48 h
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
  -- graded PPT ingest (20260724010000)
  v_graded_hist_24h        bigint;
  v_graded_summaries_total bigint;
  v_graded_cards_covered   bigint;
  v_graded_newest_update   timestamptz;
  -- portfolio snapshot (20260803000000)
  v_portfolio_snapshot_total bigint;
  v_portfolio_snapshot_today bigint;
  -- yesterday-or-later — the sentinel gate (20260809000000)
  v_portfolio_snapshot_recent bigint;
  -- observed-calibration readiness (20260815000000)
  v_calibration_bands jsonb;
  v_calibration_max_n int;
  v_calibration_ready_min_n constant int := 30;
  -- cron HTTP call health (20260714000000; timeout split 20260718000000)
  v_cron_http_errors_24h    int;
  v_cron_http_timeouts_24h  int;
  v_cron_http_errors_sample jsonb;
  -- growth trend (DATA_STRUCTURE_PLAN item 4; context only except the
  -- snapshot-retention WARN below)
  v_table_sizes     jsonb;
  v_snapshot_size_bytes      bigint;
  v_snapshot_size_warn_bytes constant bigint := 400 * 1024 * 1024; -- 400 MB (20260731000000)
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

  -- Backlog age of the oldest item eligible to dequeue right now. A healthy
  -- queue turns over in hours; anything older means an item the retry ladder
  -- cannot drain (2026-07-17: 53 sealed products stuck for 7 days).
  select round(extract(epoch from (now() - min(enqueued_at))) / 3600.0, 1)
    into v_queue_oldest_hours
    from public.market_sold_finish_queue
   where lease_until is null or lease_until < now();

  -- Low-value exclusion count (20260905000000): cards currently held out of
  -- automatic fetch because their baseline TCGplayer price was < $0.99.
  select count(*) into v_low_value_excluded
    from public.pokemon_card_market_refresh
   where low_value_excluded_at is not null;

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

  -- Priced rows only, aged off the last check rather than the last write:
  -- a verified-empty recheck bumps last_checked_at and leaves updated_at frozen,
  -- and a sample_size=0 placeholder has no price that can go stale. coalesce
  -- covers the handful of rows predating the last_checked_at column.
  select round(
           100.0 * count(*) filter (
             where coalesce(last_checked_at, updated_at) < now() - interval '21 days'
           ) / nullif(count(*), 0), 1)
    into v_stale_ratio_pct
    from public.market_sold_comps
   where average_price_cents is not null;

  select count(*) into v_empty_placeholders
    from public.market_sold_comps
   where sample_size = 0;

  select count(*) into v_hot_stale
    from public.dashboard_hot_movers dhm
   where not exists (
           select 1
             from public.market_sold_comps msc
            where msc.pokemon_card_image_id = dhm.pokemon_card_image_id
              and coalesce(msc.last_checked_at, msc.updated_at) > now() - interval '48 hours'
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
  -- (20260902000000) The old `latest` CTE DISTINCT-ON-scanned the ENTIRE
  -- snapshots table (824k rows, 1.65M buffer touches, ~25s) — cost grows with
  -- the append-mostly snapshot table forever. Rewritten as a per-finish
  -- LATERAL top-1 probe on idx_tcgplayer_price_snapshots_card_ingested:
  -- ~44k probes (one per priced finish), cost grows with catalog size only.
  with finish_prices as materialized (
    select p.id as card_id, e.key as sub_type_name,
           (e.value ->> 'market_cents')::int as json_market_cents
      from public.pokemon_card_images p,
           jsonb_each(p.tcgplayer_prices_by_finish) e
     where p.tcgplayer_prices_by_finish is not null
       and (e.value ->> 'market_cents') is not null
  )
  select count(distinct fp.card_id) into v_snapshot_gap
    from finish_prices fp
    left join lateral (
      select s.sub_type_name, s.market_price_cents, s.ingested_at
        from public.tcgplayer_price_snapshots s
       where s.pokemon_card_image_id = fp.card_id
         and s.sub_type_name         = fp.sub_type_name
       order by s.ingested_at desc
       limit 1
    ) l on true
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

  -- Graded PPT ingest (20260724010000): history rows are daily buckets
  -- written by the worker's PPT leg; summaries are the current per-grade
  -- aggregates. created_at (not sold_at) reflects when WE wrote the row.
  select count(*) into v_graded_hist_24h
    from public.graded_card_sold_comps
   where created_at > now() - interval '24 hours';

  select count(*), count(distinct pokemon_card_image_id), max(updated_at)
    into v_graded_summaries_total, v_graded_cards_covered, v_graded_newest_update
    from public.graded_card_sold_summaries;

  -- Portfolio snapshot (20260803000000): portfolio_value_snapshots is
  -- permanent daily history written ONLY by the once-daily portfolio-snapshot
  -- cron tick (21:05 UTC) — no other writer exists. The sentinel gates on
  -- yesterday-or-later (20260809000000): this digest runs at 13:00 UTC,
  -- before today's 21:05 write, so the newest row that can exist at digest
  -- time is yesterday's — requiring today's row fired a false alarm every
  -- day. A non-empty table with no row since yesterday means the Edge
  -- Function silently stopped writing (deploy drift, an unhandled exception
  -- before the upsert loop, etc.) while its cron job keeps firing green.
  select count(*),
         count(*) filter (where snapshot_date = current_date),
         count(*) filter (where snapshot_date >= current_date - 1)
    into v_portfolio_snapshot_total, v_portfolio_snapshot_today,
         v_portfolio_snapshot_recent
    from public.portfolio_value_snapshots;

  -- Observed-calibration readiness (20260815000000): per-band backtest volume.
  select coalesce(jsonb_object_agg(confidence_band, n), '{}'::jsonb),
         coalesce(max(n), 0)
    into v_calibration_bands, v_calibration_max_n
    from public.observed_confidence_calibration_summary;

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
      'graded_card_sold_summaries',
      'tcgplayer_price_snapshots',
      'market_rss_active_observations',
      'market_rss_cards'
    ]) as t(name);

  v_snapshot_size_bytes := (v_table_sizes ->> 'tcgplayer_price_snapshots')::bigint;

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

  if v_queue_oldest_hours is not null and v_queue_oldest_hours > 48 then
    v_issues := v_issues || jsonb_build_object(
      'severity', 'warn', 'code', 'sold_queue_stuck',
      'detail', format('oldest ready sold-queue item has waited %s h — the retry ladder is not draining it; check market_sold_queue_depth.stuck_at_attempt_cap and market_sold_error_reasons',
                       v_queue_oldest_hours));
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
      'detail', format('stale priced sold-comp ratio climbed %s%% → %s%%',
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

  -- Graded ingest sentinel (20260724010000)
  if v_graded_summaries_total > 0
     and (v_graded_newest_update is null
          or v_graded_newest_update < now() - interval '3 days') then
    v_issues := v_issues || jsonb_build_object(
      'severity', 'warn', 'code', 'graded_ingest_stalled',
      'detail', format('no graded_card_sold_summaries row updated in 3d (%s rows total) — the PPT graded leg is writing nothing while the tranche keeps running; check the deployed queue worker vs repo',
                       v_graded_summaries_total));
  end if;

  -- Portfolio snapshot sentinel (20260803000000; yesterday-or-later gate
  -- 20260809000000 — today's row can't exist yet at this 13:00 UTC run)
  if v_portfolio_snapshot_total > 0 and v_portfolio_snapshot_recent = 0 then
    v_issues := v_issues || jsonb_build_object(
      'severity', 'warn', 'code', 'portfolio_snapshot_stalled',
      'detail', format('no portfolio_value_snapshots row since yesterday (%s rows total) — the daily 21:05 UTC portfolio-snapshot cron tick wrote nothing; check the deployed function vs repo and its response body for per-batch errors',
                       v_portfolio_snapshot_total));
  end if;

  -- Observed-calibration readiness (20260815000000): enough clean qty_delta
  -- ground truth has accumulated to recalibrate the disappearance-confidence
  -- formula on evidence. Nags daily (like snapshot_retention_threshold) until
  -- a recalibration migration lands and re-arms the threshold.
  if v_calibration_max_n >= v_calibration_ready_min_n then
    v_issues := v_issues || jsonb_build_object(
      'severity', 'warn', 'code', 'observed_calibration_ready',
      'detail', format('observed_confidence_calibration_summary has a band with n >= %s — the 0.5-0.9 disappearance-confidence formula and the 0.60 summary cutoff can now be recalibrated on evidence; see metrics.observed_calibration_bands',
                       v_calibration_ready_min_n));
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

  -- Snapshot retention threshold (20260731000000, Phase 4c). tcgplayer_price_snapshots
  -- has no age-based prune (only same-day dedup) and no permanent-by-policy exemption
  -- either — it is simply an undecided table that keeps growing. This forces a periodic
  -- revisit instead of it silently eating the disk budget; see
  -- SNAPSHOT_RETENTION_DECISION.md for the actual decision this should prompt.
  if v_snapshot_size_bytes is not null and v_snapshot_size_bytes > v_snapshot_size_warn_bytes then
    v_issues := v_issues || jsonb_build_object(
      'severity', 'warn', 'code', 'snapshot_retention_threshold',
      'detail', format('tcgplayer_price_snapshots is %s MB (threshold %s MB) — retention decision in SNAPSHOT_RETENTION_DECISION.md is still open; the table has no age-based prune, only same-day dedup',
                       round(v_snapshot_size_bytes / 1024.0 / 1024.0, 0),
                       round(v_snapshot_size_warn_bytes / 1024.0 / 1024.0, 0)));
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
    'sold_queue_oldest_ready_hours', v_queue_oldest_hours,
    'low_value_excluded_cards', v_low_value_excluded,
    'outlier_count',     v_outliers,
    'outliers_acknowledged', v_outliers_acked,
    'guard_rejections_24h', v_guard_rejections_24h,
    'stale_ratio_pct',   v_stale_ratio_pct,
    'empty_placeholder_count', v_empty_placeholders,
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
    'graded_history_rows_24h', v_graded_hist_24h,
    'graded_summary_rows_total', v_graded_summaries_total,
    'graded_cards_covered', v_graded_cards_covered,
    'portfolio_snapshot_rows_total', v_portfolio_snapshot_total,
    'portfolio_snapshot_rows_today', v_portfolio_snapshot_today,
    'observed_calibration_bands', v_calibration_bands,
    'cron_http_errors_24h', v_cron_http_errors_24h,
    'cron_http_timeouts_24h', v_cron_http_timeouts_24h,
    'cron_http_errors_sample', v_cron_http_errors_sample,
    'table_size_bytes',  v_table_sizes,
    'snapshot_size_warn_bytes', v_snapshot_size_warn_bytes,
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

-- Invariant #9: re-assert the cron-only execute posture. create or replace
-- preserves the existing ACL (prod is already {postgres=X/postgres}), so this is
-- a no-op there — it is here so the migration is self-sufficient on a fresh DB.
revoke execute on function public.run_data_health_digest(boolean)
  from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- market_sold_queue_depth += stuck_at_attempt_cap
-- ---------------------------------------------------------------------------
-- Items parked at the attempt cap for over 48 h. In a healthy queue this is 0:
-- an item either succeeds, retries on backoff, or dead-letters within a day.
-- A nonzero value is the fingerprint of the 2026-07-17 stall — the plateau
-- branch resetting attempts to maxAttempts - 1 forever. 4 is the literal value
-- those 53 rows carried (MARKET_SOLD_COMPS_MAX_ATTEMPTS defaults to 5), and it
-- is also "one short of the cap or beyond", which is what an item looks like
-- while a ladder is failing to drain it.
--
-- The new column is APPENDED, not slotted in next to the other queue counts:
-- create or replace view can only add columns at the end, and pins every
-- existing one to its current name/type/position. Inserting it ahead of
-- dead_letter_total reads to Postgres as renaming column 5, which fails with
-- 42P16 rather than replacing the view. The rest is unchanged from
-- 20260910000000, and every consumer selects by name (AdminPage.tsx does
-- select("*")), so the trailing position costs nothing. Same operator gating:
-- no GROUP BY, so a non-operator sees a single all-zeros row.
create or replace view public.market_sold_queue_depth as
select
  count(*)                                                          as queued_total,
  count(*) filter (
    where lease_until is null or lease_until < now()
  )                                                                 as queued_ready,
  count(*) filter (
    where lease_until is not null and lease_until >= now()
  )                                                                 as queued_leased,
  min(enqueued_at) filter (
    where lease_until is null or lease_until < now()
  )                                                                 as oldest_ready_enqueued_at,
  (
    select count(*)
      from public.market_sold_finish_dead_letter
     where (select public.is_operator())
  )                                                                 as dead_letter_total,
  count(*) filter (
    where attempts >= 4
      and enqueued_at < now() - interval '48 hours'
  )                                                                 as stuck_at_attempt_cap
from public.market_sold_finish_queue
where (select public.is_operator());

grant select on public.market_sold_queue_depth to authenticated;
