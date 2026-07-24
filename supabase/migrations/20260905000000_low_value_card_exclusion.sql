-- ---------------------------------------------------------------------------
-- Low-value card exclusion: stop active fetching after one baseline attempt
-- ---------------------------------------------------------------------------
-- Sub-$1 TCGplayer cards are eBay's flat-rate "pick-a-card" bulk listings,
-- structurally unable to produce trustworthy sold/BIN data (see the existing
-- "Bulk/sub-$1-card exclusion" notes in CLAUDE.md). Today that exclusion is
-- re-derived from live price on every run, and several automatic fetch paths
-- have NO price gate at all (market_sold_enqueue_due/_background/_protected,
-- market_sold_enqueue_newest_release_sets, market_sold_requeue_dead_letters,
-- and the on-demand market-comps-card-fetch BIN path).
--
-- New rule: a card priced < $0.99 (tcgplayer_price_cents < 99) gets ONE
-- baseline fetch (whatever triggered it), then a persisted flag on
-- pokemon_card_market_refresh takes it out of every automatic fetch path
-- until TCGplayer's price recovers to >= $0.99 — at which point an AFTER
-- UPDATE trigger on pokemon_card_images clears the flag automatically.
--
-- The flag itself is set by application code (the BIN ingest module and the
-- sold-comps queue worker), not by SQL here — see market_comps_ingest_card.ts
-- and the sold worker's shared module.

-- 1) New columns -------------------------------------------------------------
alter table public.pokemon_card_market_refresh
  add column low_value_excluded_at timestamptz,
  add column low_value_excluded_price_cents int;

comment on column public.pokemon_card_market_refresh.low_value_excluded_at is
  'Set once this card has had one completed active/sold fetch while tcgplayer_price_cents < 99. Non-null excludes it from all automatic enqueue/crawl paths. Cleared automatically by trg_pokemon_card_images_clear_low_value_exclusion when the price recovers to >= 99.';
comment on column public.pokemon_card_market_refresh.low_value_excluded_price_cents is
  'tcgplayer_price_cents observed at the moment low_value_excluded_at was set (context only).';

-- 2) Auto-clear on price recovery --------------------------------------------
create or replace function public.pokemon_card_images_clear_low_value_exclusion()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  update public.pokemon_card_market_refresh
     set low_value_excluded_at = null,
         low_value_excluded_price_cents = null
   where pokemon_card_image_id = new.id
     and low_value_excluded_at is not null;
  return null;
end;
$$;

drop trigger if exists trg_pokemon_card_images_clear_low_value_exclusion on public.pokemon_card_images;
create trigger trg_pokemon_card_images_clear_low_value_exclusion
  after update on public.pokemon_card_images
  for each row
  when ((old.tcgplayer_price_cents is null or old.tcgplayer_price_cents < 99)
        and new.tcgplayer_price_cents >= 99)
  execute function public.pokemon_card_images_clear_low_value_exclusion();

-- 3) Sold-comp enqueue paths: gate on the flag --------------------------------

-- market_sold_enqueue(): leaf insert used by market_sold_enqueue_due() (Hot 24).
create or replace function public.market_sold_enqueue(
  p_card_id   uuid,
  p_card_type public.market_rss_card_type,
  p_priority  int default 50
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_last_ingest        timestamptz;
  v_low_value_excluded timestamptz;
begin
  -- Gate: card must be in dashboard_hot_movers.
  if not exists (
    select 1 from public.dashboard_hot_movers
    where pokemon_card_image_id = p_card_id
  ) then
    return;
  end if;

  -- Gate: no same-day duplicate (24 h window on last_sold_ingest_at).
  select last_sold_ingest_at, low_value_excluded_at
    into v_last_ingest, v_low_value_excluded
    from public.pokemon_card_market_refresh
    where pokemon_card_image_id = p_card_id;

  if v_last_ingest is not null and now() - v_last_ingest < interval '1 day' then
    return;
  end if;

  -- Low-value exclusion (20260905000000): already got its baseline fetch
  -- while priced < $0.99 — stays out until price recovers to >= $0.99.
  if v_low_value_excluded is not null then
    return;
  end if;

  -- Upsert with lease preservation: when an active lease exists, only priority
  -- is updated so mid-flight worker leases are not broken.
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

  -- When a row had an active lease the DO UPDATE WHERE was skipped; still
  -- bump priority outside the conditional for active-lease rows.
  update public.market_sold_finish_queue
    set priority = greatest(priority, p_priority)
    where pokemon_card_image_id = p_card_id
      and card_type = p_card_type
      and lease_until is not null
      and lease_until >= now();
end;
$$;

-- market_sold_enqueue_background(): leaf insert used by market_sold_sweep_background()
-- (Part A/B, which already price-gates its own CTE at >= 100/>= 300 cents — this
-- is a defense-in-depth backstop so the flag check lives in one place).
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

  -- Low-value exclusion (20260905000000).
  if exists (
    select 1 from public.pokemon_card_market_refresh
    where pokemon_card_image_id = p_card_id
      and low_value_excluded_at is not null
  ) then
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

-- market_sold_enqueue_protected(): currently unreferenced (the newest-release-sets
-- enqueuer was rewritten set-based in 20260823000000 and no longer calls it), kept
-- in sync in case it's reused.
create or replace function public.market_sold_enqueue_protected(
  p_card_id      uuid,
  p_card_type    public.market_rss_card_type,
  p_priority     int,
  p_dedupe_hours int default 24
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_last_ingest        timestamptz;
  v_low_value_excluded timestamptz;
begin
  select last_sold_ingest_at, low_value_excluded_at
    into v_last_ingest, v_low_value_excluded
    from public.pokemon_card_market_refresh
    where pokemon_card_image_id = p_card_id;

  if v_last_ingest is not null
     and now() - v_last_ingest < make_interval(hours => greatest(1, p_dedupe_hours)) then
    return;
  end if;

  -- Low-value exclusion (20260905000000).
  if v_low_value_excluded is not null then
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

  update public.market_sold_finish_queue
    set priority = greatest(priority, p_priority)
    where pokemon_card_image_id = p_card_id
      and card_type = p_card_type
      and lease_until is not null
      and lease_until >= now();
end;
$$;

-- market_sold_enqueue_newest_release_sets(): set-based (20260823000000) — the
-- due_cards CTE already left-joins pokemon_card_market_refresh; add the flag
-- check there.
create or replace function public.market_sold_enqueue_newest_release_sets(p_n int default 3)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  with sets as (
    select ns.card_set,
           case
             when (select max(p.set_release_date)
                     from public.pokemon_card_images p
                     where p.card_set = ns.card_set) >= current_date - 30
               then 12
             else 24
           end as dedupe_hours
      from public.newest_release_card_sets(p_n) ns
  ),
  due_cards as (
    select p.id
      from sets s
      join public.pokemon_card_images p
        on p.card_set = s.card_set
      left join public.pokemon_card_market_refresh r
        on r.pokemon_card_image_id = p.id
      where p.card_number is not null
        and btrim(p.card_number) <> ''
        and r.low_value_excluded_at is null
        and (r.last_sold_ingest_at is null
             or now() - r.last_sold_ingest_at
                  >= make_interval(hours => greatest(1, s.dedupe_hours)))
  ),
  due as (
    -- distinct: tcgplayer_active_finishes() can emit a finish twice; the old
    -- loop version absorbed that as two idempotent enqueue calls, but a
    -- single INSERT .. ON CONFLICT DO UPDATE errors on duplicate keys.
    select distinct c.id as pokemon_card_image_id, f.finish as card_type
      from due_cards c
      cross join lateral public.tcgplayer_active_finishes(c.id) as f(finish)
  ),
  bump_leased as (
    update public.market_sold_finish_queue q
       set priority = greatest(q.priority, 76)
      from due d
      where q.pokemon_card_image_id = d.pokemon_card_image_id
        and q.card_type = d.card_type
        and q.lease_until is not null
        and q.lease_until >= now()
      returning q.pokemon_card_image_id
  )
  insert into public.market_sold_finish_queue (
    pokemon_card_image_id, card_type, priority, enqueued_at
  )
  select d.pokemon_card_image_id, d.card_type, 76, now()
    from due d
  on conflict (pokemon_card_image_id, card_type) do update
    set priority = greatest(
          public.market_sold_finish_queue.priority,
          excluded.priority
        )
    where public.market_sold_finish_queue.lease_until is null
       or public.market_sold_finish_queue.lease_until < now();
end;
$$;

-- market_sold_requeue_dead_letters(): retire a low-value-excluded card's dead
-- letters immediately instead of resurrecting them on the 3/7-day ladder.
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
      -- low-value exclusion (20260905000000): already got its baseline fetch
      or exists (
        select 1
        from public.pokemon_card_market_refresh r
        where r.pokemon_card_image_id = dl.pokemon_card_image_id
          and r.low_value_excluded_at is not null
      )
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
        -- (b) not PPT-eligible (sealed products never are — singles-only source)
        and not (
          exists (
            select 1
            from public.pokemon_card_images pci
            where pci.id                    = dl.pokemon_card_image_id
              and pci.tcgplayer_product_id is not null
              and pci.card_number is not null
              and trim(pci.card_number) <> ''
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

-- 4) BIN weekly crawl cursor: flag-based instead of re-derived from price ----
-- Replaces the old `p.tcgplayer_price_cents >= 100 or p.tcgplayer_price_cents
-- is null` clause — a never-yet-fetched sub-$1 card (flag still null) still
-- gets its one baseline crawl pass; only already-excluded cards are skipped.
create or replace function public.market_comps_next_cards(
  p_cursor_last_at timestamptz,
  p_cursor_id uuid,
  p_limit int
)
returns table (
  id uuid,
  name text,
  card_set text,
  card_number text,
  sort_ts timestamptz
)
language sql
stable
security invoker
set search_path = public
as $$
  with newest_sets as (
    select card_set from public.newest_release_card_sets(5)
  ),
  ranked as (
    select
      p.id,
      p.name,
      p.card_set,
      p.card_number,
      coalesce(r.last_active_ingest_at, 'epoch'::timestamptz) as sort_ts,
      r.refresh_tier,
      r.next_active_refresh_at,
      (p.card_set in (select card_set from newest_sets)) as is_newest
    from public.pokemon_card_images p
    inner join public.pokemon_card_market_refresh r
      on r.pokemon_card_image_id = p.id
    where r.low_value_excluded_at is null
  ),
  due as (
    select * from ranked
    where next_active_refresh_at <= now()
       or (is_newest and sort_ts < now() - interval '1 day')
  )
  select d.id, d.name, d.card_set, d.card_number, d.sort_ts
  from due d
  where
    (p_cursor_last_at is null and p_cursor_id is null)
    or ((d.sort_ts, d.id) > (p_cursor_last_at, p_cursor_id))
  order by
    case when d.is_newest then 0 else 1 end,
    case d.refresh_tier
      when 'hot' then 0
      when 'normal' then 1
      when 'cold' then 2
    end,
    d.sort_ts asc,
    d.id asc
  limit greatest(1, least(coalesce(p_limit, 1), 100));
$$;

-- 5) Digest metric (metrics-only, never an issue — this is expected behavior) -
-- Full restate of run_data_health_digest() from 20260902000000; the only
-- change is the new v_low_value_excluded collection + metric, both marked.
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
  -- low-value exclusion (20260905000000; metric only, never an issue)
  v_low_value_excluded int;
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
    'low_value_excluded_cards', v_low_value_excluded,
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
