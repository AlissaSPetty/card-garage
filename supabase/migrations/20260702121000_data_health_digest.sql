-- ---------------------------------------------------------------------------
-- Daily data-health digest + push alerting (DATA_CONFIDENCE_PLAN item 6)
-- ---------------------------------------------------------------------------
-- The admin panel is pull-only. This job evaluates the conditions that matter
-- for data confidence once a day, writes one data_health_digest row per day
-- (healthy or not), and — when issues exist and a webhook secret is
-- configured — pushes a compact alert. pg_cron only, per the scheduling
-- invariant; no GitHub Actions.
--
-- Checks (thresholds inline, tune freely):
--   CRITICAL worker_not_running   — zero worker runs in 24 h
--   CRITICAL worker_silent        — runs happened, zero items processed in 24 h
--   CRITICAL catalog_finalize_gap — no ok catalog-finalize in ingest_run_log in 26 h
--   WARN     worker_error_rate    — errors > processed and errors > 10 (24 h)
--   WARN     moat_stalled         — zero qty_delta observed events in 30 d
--   WARN     dead_letter_backlog  — active (still-retryable) dead letters > 50
--   WARN     outlier_growth       — outlier count grew > 5 vs yesterday's digest
--   WARN     stale_ratio_climb    — sold-comp stale ratio up > 5 pts vs yesterday
--   WARN     hot_movers_stale     — > 12 of the Hot 24 have no sold refresh in 48 h
--
-- Structural integrity checks (DATA_STRUCTURE_PLAN item 3) — FKs protect
-- against orphaned rows, not orphaned meaning:
--   WARN     finish_drift         — sold comps keyed by a finish no longer in
--                                   tcgplayer_active_finishes() for that card
--                                   (top 10 ids in metrics for triage)
--   WARN     snapshot_gap         — > 25 cards whose latest price snapshot is
--                                   > 8 days old while the current card price
--                                   matches none of the latest per-finish
--                                   snapshot values (change happened, the
--                                   change-only snapshot write didn't)
--
-- Growth trend (DATA_STRUCTURE_PLAN item 4): metrics.table_size_bytes carries
-- pg_total_relation_size() for the large market tables. Never an issue by
-- itself — the pre-made decision is: when a permanent table passes ~10 M rows
-- or ~5 GB, revisit with monthly partitioning on its time column.
--
-- Delivery: Vault secret `data_health_webhook_url`. Payload carries both
-- {"content": ...} (Discord) and {"text": ...} (Slack) — each platform
-- ignores the other's field. If the secret is absent the digest still writes;
-- notification is simply skipped (feature is opt-in, no error spam).
--
--   select vault.create_secret('https://discord.com/api/webhooks/…',
--                              'data_health_webhook_url');
-- ---------------------------------------------------------------------------

-- 1) Digest table ------------------------------------------------------------

create table if not exists public.data_health_digest (
  day_utc     date primary key,
  ran_at      timestamptz not null default now(),
  healthy     boolean     not null,
  issue_count int         not null default 0,
  issues      jsonb       not null default '[]'::jsonb,  -- [{severity, code, detail}]
  metrics     jsonb       not null default '{}'::jsonb   -- raw numbers for trend deltas
);

alter table public.data_health_digest enable row level security;

create policy "service_role full access" on public.data_health_digest
  for all to service_role using (true) with check (true);

create policy "operator read" on public.data_health_digest
  for select to authenticated
  using ((select public.is_operator()));

grant all    on public.data_health_digest to service_role;
grant select on public.data_health_digest to authenticated;

-- 2) Webhook helper ----------------------------------------------------------
-- Mirrors private.cron_post's Vault + pg_net pattern, but posts to an
-- external webhook. Missing secret → silent no-op. HTTP submission errors →
-- logged to cron_http_errors (same sink as cron_post).

create or replace function private.post_health_webhook(p_message text)
returns void
language plpgsql
security definer
set search_path = extensions, public
as $$
declare
  v_url text;
begin
  select decrypted_secret into v_url
    from vault.decrypted_secrets
   where name = 'data_health_webhook_url'
   limit 1;

  if v_url is null then
    return;  -- alerting not configured; digest row is the record
  end if;

  perform net.http_post(
    url     := v_url,
    headers := jsonb_build_object('Content-Type', 'application/json'),
    body    := jsonb_build_object('content', p_message, 'text', p_message)
  );
exception when others then
  insert into public.cron_http_errors (job_name, url, status_code, response)
  values ('data-health-digest', 'webhook', null, left(sqlerrm, 500));
end;
$$;

revoke execute on function private.post_health_webhook(text)
  from public, anon, authenticated;

-- 3) The digest --------------------------------------------------------------

create or replace function public.run_data_health_digest(p_notify boolean default true)
returns jsonb
language plpgsql
security definer
set search_path = public
-- The structural checks scan the snapshot table; the pg_cron session default
-- (2 min) is too tight on slow days. Same pattern as refresh_tcgplayer_price_deltas.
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
  v_dead_active     int;
  -- comps quality
  v_outliers        int;
  v_stale_ratio_pct numeric;  -- % of sold comps not updated in 21 d
  v_hot_stale       int;      -- hot movers with no sold refresh in 48 h
  -- catalog
  v_finalize_ok_26h boolean;
  -- structural integrity (DATA_STRUCTURE_PLAN item 3)
  v_finish_drift        int;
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
  -- retry_after = null after the 3rd resurrection).
  select count(*) into v_dead_active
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

  -- ppt_api_budget holds one row per (day_utc, bucket) since 20260622032000
  -- (sweep + hot_mover, 48 credits each) — sum buckets for the daily totals.
  select sum(calls_used), sum(daily_cap) into v_ppt_used, v_ppt_cap
    from public.ppt_api_budget
   where day_utc = current_date;

  -- Finish drift: comps stored under a finish the catalog no longer considers
  -- active for that card. The finish tri-sync invariant (#4) protects code
  -- paths, not stored rows. Sample carries the first 10 for triage.
  with drift as (
    select msc.pokemon_card_image_id, msc.card_type::text as card_type
      from public.market_sold_comps msc
     where not exists (
             select 1
               from public.tcgplayer_active_finishes(msc.pokemon_card_image_id) f
              where f = msc.card_type
           )
  ),
  numbered as (
    select drift.*, row_number() over () as rn from drift
  )
  select count(*),
         coalesce(
           jsonb_agg(jsonb_build_object('card_id', pokemon_card_image_id,
                                        'card_type', card_type))
             filter (where rn <= 10),
           '[]'::jsonb)
    into v_finish_drift, v_finish_drift_sample
    from numbered;

  -- Snapshot continuity: the current card-level price matches none of the
  -- card's latest per-finish snapshot values AND the newest snapshot is > 8
  -- days old — a change happened but the change-only snapshot write didn't.
  -- Per-card, invisible to run-level logging.
  with latest as (
    select distinct on (s.pokemon_card_image_id, s.sub_type_name)
           s.pokemon_card_image_id, s.market_price_cents, s.ingested_at
      from public.tcgplayer_price_snapshots s
     where s.pokemon_card_image_id is not null
     order by s.pokemon_card_image_id, s.sub_type_name, s.ingested_at desc
  )
  select count(*) into v_snapshot_gap
    from (
      select l.pokemon_card_image_id
        from latest l
        join public.pokemon_card_images p on p.id = l.pokemon_card_image_id
       where p.tcgplayer_price_cents is not null
       group by l.pokemon_card_image_id, p.tcgplayer_price_cents
      having max(l.ingested_at) < now() - interval '8 days'
         and count(*) filter (where l.market_price_cents = p.tcgplayer_price_cents) = 0
    ) gaps;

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
      'detail', format('%s active dead letters awaiting resurrection', v_dead_active));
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

  if v_finish_drift > 0 then
    v_issues := v_issues || jsonb_build_object(
      'severity', 'warn', 'code', 'finish_drift',
      'detail', format('%s sold comps keyed by a finish no longer active for the card — see metrics.finish_drift_sample', v_finish_drift));
  end if;

  if v_snapshot_gap > 25 then
    v_issues := v_issues || jsonb_build_object(
      'severity', 'warn', 'code', 'snapshot_gap',
      'detail', format('%s cards changed price with no snapshot write in 8d — check change-only snapshot path', v_snapshot_gap));
  end if;

  -- ----- record ---------------------------------------------------------------
  v_metrics := jsonb_build_object(
    'runs_24h',          v_runs_24h,
    'processed_24h',     v_processed_24h,
    'errors_24h',        v_errors_24h,
    'qty_delta_30d',     v_qty_delta_30d,
    'disappearance_30d', v_disapp_30d,
    'dead_letters_active', v_dead_active,
    'outlier_count',     v_outliers,
    'stale_ratio_pct',   v_stale_ratio_pct,
    'hot_movers_stale_48h', v_hot_stale,
    'catalog_finalize_ok_26h', v_finalize_ok_26h,
    'finish_drift_count', v_finish_drift,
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

-- 4) Schedule — daily 13:00 UTC (09:00 ET) -----------------------------------

select cron.schedule(
  'data-health-digest',
  '0 13 * * *',
  $$ select public.run_data_health_digest() $$
);
