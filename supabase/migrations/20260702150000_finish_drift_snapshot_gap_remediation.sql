-- ---------------------------------------------------------------------------
-- Remediation for the first data_health_digest run (2026-07-02):
-- finish_drift_count = 1466, snapshot_gap_cards = 641. Triage findings:
--
-- FINISH DRIFT (real, two causes — one backlog, one live leak):
--   * 1464 of 1466 drifted market_sold_comps rows are empty placeholders
--     (sample_size = 0, average_price_cents null) written in the Finding-API
--     era for finishes that later left tcgplayer_active_finishes(). The
--     finish-sync trigger only fires on FIRST tcgplayer data arrival, so
--     later finish-set changes (Normal dropped on Normal==Holo convergence,
--     a finish losing all price signal) strand rows forever.
--   * Live leak: market_sold_sweep_background Part A enqueued every finish
--     with observed data and market_sold_requeue_dead_letters kept items
--     alive on observed data alone — neither checked the finish is still
--     active, so the worker kept refreshing comps the UI can never render
--     (CardDetailPage only renders activeFinishes rows).
--   Fix: servability helper + guards in both paths, a daily pruner for
--   drifted rows (empties immediately, data rows after 30 days — value
--   history is retained in market_sold_comp_snapshots via ON DELETE SET
--   NULL, and the worker rebuilds if a finish reactivates), and a one-off
--   backlog flush at the end of this migration.
--
-- SNAPSHOT GAP (all 641 false positives — check was wrong, pipeline is fine):
--   pokemon_card_images.tcgplayer_price_cents falls back through
--   marketPrice ?? lowPriceWithShipping ?? lowPrice ?? directLowPrice
--   (tcgcsv_product.ts), while snapshots change-detect on market_price_cents
--   only and never write rows for finishes whose market price is null. Any
--   card whose picked price row has a null market price therefore matches no
--   snapshot value by construction, and with a stable price writes no new
--   snapshots — flagged forever. Verified in prod: the faithful comparison
--   (per-finish JSON market_cents vs latest snapshot market_price_cents)
--   found ZERO mismatches catalog-wide.
--   Fix: run_data_health_digest() below replaces the check with that
--   faithful per-finish comparison.
--
-- Invariant #1 note: the pruner deletes drifted market_sold_comps rows; it
-- never writes comp values. This is the same sanctioned shape as the
-- existing private.sync_market_sold_comps_finishes trigger delete.
-- ---------------------------------------------------------------------------

-- 1) Servability helper -------------------------------------------------------
-- One source of truth for "may this (card, finish) hold a sold comp?".
-- Sealed products (no card number) are comped as 'Normal' by convention
-- (market_sold_enqueue_due), so that pair is always servable.

create or replace function public.market_sold_finish_servable(
  p_card_id uuid,
  p_finish  public.market_rss_card_type
)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
           select 1
             from public.tcgplayer_active_finishes(p_card_id) f
            where f = p_finish
         )
      or (
           p_finish = 'Normal'
           and exists (
             select 1
               from public.pokemon_card_images p
              where p.id = p_card_id
                and (p.card_number is null or trim(p.card_number) = '')
           )
         );
$$;

revoke execute on function public.market_sold_finish_servable(uuid, public.market_rss_card_type)
  from public, anon;
grant execute on function public.market_sold_finish_servable(uuid, public.market_rss_card_type)
  to service_role, authenticated;

-- 2) Close the live leak: background enqueue refuses inactive finishes --------

create or replace function public.market_sold_enqueue_background(
  p_card_id   uuid,
  p_card_type public.market_rss_card_type,
  p_priority  int default 25
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  -- Never queue work for a finish the catalog no longer recognises for this
  -- card — the worker would write a comp the UI cannot render (finish drift).
  if not public.market_sold_finish_servable(p_card_id, p_card_type) then
    return;
  end if;

  insert into public.market_sold_finish_queue (
    pokemon_card_image_id, card_type, priority, enqueued_at
  ) values (
    p_card_id, p_card_type, p_priority, now()
  )
  on conflict (pokemon_card_image_id, card_type) do update
    set priority = greatest(
          public.market_sold_finish_queue.priority,
          excluded.priority
        )
    where public.market_sold_finish_queue.lease_until is null
       or public.market_sold_finish_queue.lease_until < now();

  -- Bump priority for rows with an active lease too.
  update public.market_sold_finish_queue
    set priority = greatest(priority, p_priority)
    where pokemon_card_image_id = p_card_id
      and card_type = p_card_type
      and lease_until is not null
      and lease_until >= now();
end;
$$;

-- 3) Sweep Part A: only observed finishes that are still active ---------------
-- Same body as 20260610170000 with market_sold_finish_servable() applied to
-- both the card candidate selection (so a card whose only observed finishes
-- are inactive does not occupy a batch slot) and the per-finish loop.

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
    loop
      perform public.market_sold_enqueue_background(
        v_card.pokemon_card_image_id, v_finish, 50
      );
    end loop;
    v_count := v_count + 1;
  end loop;

  -- Part B: priced cards for the PPT tranche — primary finish only, so the
  -- queue never holds work PPT cannot serve.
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

-- 4) Dead-letter requeue: an inactive finish is never servable ----------------
-- Same body as 20260628170000 with one added retire condition: a dead letter
-- whose finish is no longer active for the card is retired regardless of
-- observed data — refreshing it would only recreate finish drift.

create or replace function public.market_sold_requeue_dead_letters(p_limit int default 200)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row   record;
  v_count int := 0;
begin
  -- Step 1: immediately retire dead letters that no current fallback can serve.
  update public.market_sold_finish_dead_letter dl
  set resurrections = 3,
      retry_after   = null
  where dl.retry_after is not null
    and dl.retry_after < now()
    and dl.resurrections < 3
    and (
      -- finish no longer active for the card → never servable
      not public.market_sold_finish_servable(dl.pokemon_card_image_id, dl.card_type)
      or (
        -- (a) no usable observed fallback for this finish
        not exists (
          select 1
          from public.market_observed_sold_summary s
          where s.pokemon_card_image_id = dl.pokemon_card_image_id
            and s.card_type             = dl.card_type
            and s.sample_size           >= 3
            and s.most_recent_observed_at > now() - interval '30 days'
        )
        -- (b) not PPT-eligible
        and not (
          exists (
            select 1
            from public.pokemon_card_images pci
            where pci.id                    = dl.pokemon_card_image_id
              and pci.tcgplayer_product_id is not null
              and not exists (
                select 1
                from public.ppt_lookup_misses m
                where m.pokemon_card_image_id = dl.pokemon_card_image_id
                  and m.last_miss_at          > now() - interval '7 days'
              )
          )
          and dl.card_type::text = coalesce(
            (select f::text
             from public.tcgplayer_active_finishes(dl.pokemon_card_image_id) as f
             limit 1),
            'Normal'
          )
        )
      )
    );

  -- Step 2: re-enqueue servable dead letters (unchanged).
  for v_row in
    select id, pokemon_card_image_id, card_type, resurrections
      from public.market_sold_finish_dead_letter
      where retry_after    is not null
        and retry_after    < now()
        and resurrections  < 3
      order by retry_after asc
      limit p_limit
  loop
    insert into public.market_sold_finish_queue (
      pokemon_card_image_id, card_type, priority, enqueued_at, attempts
    ) values (
      v_row.pokemon_card_image_id, v_row.card_type, 30, now(), 0
    )
    on conflict (pokemon_card_image_id, card_type) do nothing;

    update public.market_sold_finish_dead_letter
      set resurrections = v_row.resurrections + 1,
          retry_after   = case
            when v_row.resurrections = 0 then now() + interval '3 days'
            when v_row.resurrections = 1 then now() + interval '7 days'
            else null
          end
      where id = v_row.id;

    v_count := v_count + 1;
  end loop;

  return v_count;
end;
$$;

-- 5) Drifted-comp pruner -------------------------------------------------------
-- Deletes market_sold_comps rows keyed by a finish that is no longer servable:
--   * empty placeholders (sample_size 0, no average) immediately;
--   * data-carrying rows only after p_data_age_days without a refresh, so a
--     Normal<->Holo price-convergence flip-flop does not destroy a last-known-
--     good value that becomes visible again when the finish reactivates.
-- Value history is preserved: market_sold_comp_snapshots references comps with
-- ON DELETE SET NULL and is never touched here.

create or replace function public.market_sold_prune_drifted_comps(
  p_data_age_days int default 30
)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  v_deleted int;
begin
  delete from public.market_sold_comps msc
   where not public.market_sold_finish_servable(msc.pokemon_card_image_id, msc.card_type)
     and (
       (coalesce(msc.sample_size, 0) = 0 and msc.average_price_cents is null)
       or msc.updated_at < now() - make_interval(days => p_data_age_days)
     );
  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$$;

revoke execute on function public.market_sold_prune_drifted_comps(int)
  from public, anon, authenticated;
grant execute on function public.market_sold_prune_drifted_comps(int)
  to service_role;

-- Daily at 12:30 UTC — 30 min before the 13:00 data-health digest, so the
-- digest reports post-reconciliation state.
select cron.schedule(
  'sold-comps-prune-drifted',
  '30 12 * * *',
  $$ select public.market_sold_prune_drifted_comps() $$
);

-- 6) Digest: fix the snapshot-gap check, make finish-drift warn actionable ----
-- Full replacement of run_data_health_digest() from 20260702121000. Changes:
--   * snapshot_gap — now the faithful check: for every finish with a non-null
--     market_cents in pokemon_card_images.tcgplayer_prices_by_finish (which is
--     rewritten every ingest), the latest tcgplayer_price_snapshots row for
--     that (card, sub_type_name) must carry the same market_price_cents. A
--     mismatch (or missing row) older than 2 days = a genuinely missed
--     change-only write. WARN > 0 (verified 0 catalog-wide at migration time).
--     The old card-level comparison flagged fallback-priced cards
--     (market null → low/direct) forever — all 641 were false positives.
--   * finish_drift — metrics keep the full count + sample, but the WARN now
--     fires only on rows the daily pruner should already have removed
--     (empties older than 2 days, data rows > 32 days stale). Fresh drift in
--     the pruner's tolerance window is expected churn, not an alert.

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
  v_dead_active     int;
  -- comps quality
  v_outliers        int;
  v_stale_ratio_pct numeric;  -- % of sold comps not updated in 21 d
  v_hot_stale       int;      -- hot movers with no sold refresh in 48 h
  -- catalog
  v_finalize_ok_26h boolean;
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
    'outlier_count',     v_outliers,
    'stale_ratio_pct',   v_stale_ratio_pct,
    'hot_movers_stale_48h', v_hot_stale,
    'catalog_finalize_ok_26h', v_finalize_ok_26h,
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

-- 7) One-off backlog flush -----------------------------------------------------
-- Clears the 1466 drifted rows found by the 2026-07-02 digest (1464 empty
-- Finding-era placeholders + 2 data rows for finishes TCGplayer does not
-- price for those cards — both invisible in the UI, history retained in
-- market_sold_comp_snapshots). p_data_age_days => 0 removes data rows
-- regardless of age; the guards above prevent recreation.
select public.market_sold_prune_drifted_comps(0);
