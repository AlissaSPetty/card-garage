-- 20260930000000_low_value_threshold_function.sql
--
-- Two changes, one root cause.
--
-- (1) snapshot_gap was a 100% false positive.
--
-- run_data_health_digest()'s snapshot-continuity check asserts that every
-- finish carrying a non-null market_cents in pokemon_card_images.
-- tcgplayer_prices_by_finish must have a latest tcgplayer_price_snapshots row
-- with the same market_price_cents. That was true when the check was written.
-- It stopped being true on 20260913000000, which taught
-- insert_tcgplayer_snapshots_if_changed to SKIP sub-$0.99 cards -- the single
-- largest disk win available on the 500 MB free tier (sub-99c history was
-- 52.8% of the snapshots table). The metric was never told.
--
-- Measured on production 2026-07-30, the full 14,226-card WARN decomposes as:
--
--   cause                       cards   price band
--   no snapshot row at all      13,876  ALL sub-99c
--   snapshot price != catalog      438  ALL sub-99c
--   anything >= 99c                  0
--
-- Zero cards at or above the threshold were in the gap, i.e. the writer is
-- healthy and always was. The 438 mismatches are the same story one step on:
-- cards that were >= 99c, got a snapshot, then fell below the threshold -- the
-- writer correctly stops updating them, so their last snapshot is frozen at an
-- old price and diverges from the catalog permanently. Both classes are the
-- exclusion working as designed.
--
-- The fix is to the metric, not the pipeline. Note the cost of leaving it: a
-- >= 99c card missing a snapshot IS a real missed write, and that signal was
-- buried under 14,226 rows of noise. This restores the check's power rather
-- than deleting it -- and it is what will catch a failure of the recovery
-- clear-trigger that resumes snapshotting when a card climbs back over 99c.
--
-- (This is the same failure mode as the sold-comp freshness metric that read
-- 6,605 stale against a true figure of 68, and for the same reason: a metric
-- outliving a deliberate change to the thing it measures. When a digest WARN
-- is large and stable, suspect the metric before the pipeline.)
--
-- (2) The 99 was hardcoded in five places.
--
-- Adding the filter above would have made a sixth. This introduces
-- public.low_value_price_threshold_cents() and routes every live SQL site
-- through it, so the threshold has ONE definition in the database:
--
--   insert_tcgplayer_snapshots_if_changed  snapshot writer skip clause
--   market_sold_sweep_background           PPT tranche price floor
--   admin_sold_comp_outliers               outlier baseline floor
--   market_deal_finder                     deal-finder sold floor
--   run_data_health_digest                 the new snapshot_gap filter
--
-- LOW_VALUE_PRICE_THRESHOLD_CENTS in _shared/listing/low_value_guard.ts still
-- has to be hand-synced -- Deno cannot read a SQL function -- but that is one
-- sync point instead of five (cf. the finish tri-sync, invariant #4).
--
-- NOT converted, deliberately: finalize_listing_catalog_generation_bump passes
-- 99 to market_sold_enqueue twice. Those are enqueue PRIORITY values that
-- happen to share the number. Changing them would be a silent behaviour bug.
--
-- No behaviour change anywhere except the digest: every converted site
-- evaluates to exactly the constant it already used.

-- 1. The single definition ---------------------------------------------------
-- SECURITY INVOKER (default) and IMMUTABLE so Postgres inlines it into the
-- predicates below and index usage is unaffected. Invariant #9 does not apply:
-- it is not SECURITY DEFINER, it reads no data, and it needs to be callable by
-- anon because market_deal_finder is deliberately anon-readable (20260811000000
-- -- every row is an outbound eBay affiliate link).

create or replace function public.low_value_price_threshold_cents()
returns int
language sql
immutable
parallel safe
as $fn$
  select 99;
$fn$;

comment on function public.low_value_price_threshold_cents() is
  'Single source of truth for the sub-$0.99 low-value cutoff in SQL. Mirrors '
  'LOW_VALUE_PRICE_THRESHOLD_CENTS in supabase/functions/_shared/listing/'
  'low_value_guard.ts -- keep the two in sync. Cards below this never get '
  'price-history snapshots (20260913000000), never enter the PPT sweep tranche, '
  'and are excluded from the outlier and deal-finder views.';

grant execute on function public.low_value_price_threshold_cents()
  to anon, authenticated, service_role;

-- 2. Snapshot writer ---------------------------------------------------------
CREATE OR REPLACE FUNCTION public.insert_tcgplayer_snapshots_if_changed(p_snapshots jsonb)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_inserted int;
begin
  insert into public.tcgplayer_price_snapshots (
    pokemon_card_image_id,
    tcgplayer_product_id,
    sub_type_name,
    market_price_cents,
    low_price_cents,
    high_price_cents,
    direct_low_price_cents,
    ingested_at
  )
  select
    nullif(n.pokemon_card_image_id, '')::uuid,
    n.tcgplayer_product_id::bigint,
    n.sub_type_name,
    n.market_price_cents::int,
    n.low_price_cents::int,
    n.high_price_cents::int,
    n.direct_low_price_cents::int,
    n.ingested_at::timestamptz
  from jsonb_to_recordset(p_snapshots) as n(
    pokemon_card_image_id  text,
    tcgplayer_product_id   bigint,
    sub_type_name          text,
    market_price_cents     int,
    low_price_cents        int,
    high_price_cents       int,
    direct_low_price_cents int,
    ingested_at            text
  )
  left join lateral (
    select market_price_cents as last_price
    from   public.tcgplayer_price_snapshots s
    where  s.tcgplayer_product_id = n.tcgplayer_product_id::bigint
      and  s.sub_type_name        = n.sub_type_name
    order by s.ingested_at desc
    limit 1
  ) last_snap on true
  where last_snap.last_price is distinct from n.market_price_cents::int
    -- Low-value exclusion: do not record
    -- daily history for sub-$0.99 bulk commons. Null price keeps prior behavior
    -- (no basis to judge low-value).
    and (n.market_price_cents is null or n.market_price_cents::int >= public.low_value_price_threshold_cents());

  get diagnostics v_inserted = row_count;
  return v_inserted;
end;
$function$
;

-- 3. Sold sweep (PPT tranche price floor) --------------------------------------
CREATE OR REPLACE FUNCTION public.market_sold_sweep_background(p_observed_batch integer DEFAULT 10, p_ppt_batch integer DEFAULT 1)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_card    record;
  v_finish  public.market_rss_card_type;
  v_count   int := 0;
begin
  -- Part A: cards with usable observed-sales summaries (servable for free).
  -- Excludes sub-$1 cards (structurally unservable bulk-listing band) and
  -- any card+finish with a dead-letter row, active or permanently retired.
  for v_card in
    select s.pokemon_card_image_id
    from public.market_observed_sold_summary s
    join public.pokemon_card_images pci
      on pci.id = s.pokemon_card_image_id
    left join public.pokemon_card_market_refresh pmr
      on pmr.pokemon_card_image_id = s.pokemon_card_image_id
    where s.sample_size >= 3
      and s.most_recent_observed_at > now() - interval '30 days'
      and pci.tcgplayer_price_cents >= 100
      and public.market_sold_finish_servable(s.pokemon_card_image_id, s.card_type)
      and s.pokemon_card_image_id not in
        (select pokemon_card_image_id from public.dashboard_hot_movers)
      and not exists (
        select 1 from public.market_sold_finish_dead_letter dl
        where dl.pokemon_card_image_id = s.pokemon_card_image_id
          and dl.card_type = s.card_type
      )
    group by s.pokemon_card_image_id
    having (min(pmr.next_sold_refresh_at) is null or min(pmr.next_sold_refresh_at) < now())
    order by min(pmr.next_sold_refresh_at) asc nulls first
    limit p_observed_batch
  loop
    for v_finish in
      select s2.card_type
      from public.market_observed_sold_summary s2
      join public.pokemon_card_images pci2
        on pci2.id = s2.pokemon_card_image_id
      where s2.pokemon_card_image_id = v_card.pokemon_card_image_id
        and s2.sample_size >= 3
        and s2.most_recent_observed_at > now() - interval '30 days'
        and pci2.tcgplayer_price_cents >= 100
        and public.market_sold_finish_servable(s2.pokemon_card_image_id, s2.card_type)
        and not exists (
          select 1 from public.market_sold_finish_dead_letter dl
          where dl.pokemon_card_image_id = s2.pokemon_card_image_id
            and dl.card_type = s2.card_type
        )
    loop
      perform public.market_sold_enqueue_background(
        v_card.pokemon_card_image_id, v_finish, 50
      );
    end loop;
    v_count := v_count + 1;
  end loop;

  -- Part B: priced cards for the PPT tranche — primary finish only. Sealed
  -- products (card_number null/blank) are excluded: PPT is a singles-only
  -- database and can never serve them, so selecting them here is guaranteed
  -- wasted work that only shows up later as no_sold_data_source_available.
  -- Price floor lowered $3.00 -> $0.99 (20260907000000) to match the
  -- low-value exclusion floor — see migration header for the data behind it.
  for v_card in
    select
      pci.id,
      pci.card_number,
      (select f from public.tcgplayer_active_finishes(pci.id) as f limit 1) as primary_finish
    from public.pokemon_card_images pci
    left join public.pokemon_card_market_refresh pmr
      on pmr.pokemon_card_image_id = pci.id
    where pci.tcgplayer_product_id is not null
      and pci.tcgplayer_price_cents >= public.low_value_price_threshold_cents()
      and pci.card_number is not null
      and trim(pci.card_number) <> ''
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
    v_finish := coalesce(v_card.primary_finish, 'Normal'::public.market_rss_card_type);
    perform public.market_sold_enqueue_background(v_card.id, v_finish, 35);
    v_count := v_count + 1;
  end loop;

  return v_count;
end;
$function$
;

-- 4. Outlier view ------------------------------------------------------------
-- NOT security_invoker, deliberately: this view is operator-gated by the
-- `is_operator()` predicate in its WHERE clause (invariant #8), and it has no
-- reloptions on production. create or replace preserves grants.

create or replace view public.admin_sold_comp_outliers as
 WITH candidate AS (
         SELECT msc.pokemon_card_image_id,
            pci.name AS card_name,
            msc.card_type,
            COALESCE(msc.source, 'legacy'::text) AS source,
            msc.sample_size,
            msc.average_price_cents,
            msc.updated_at,
            pci.tcgplayer_price_cents AS card_level_cents,
            pci.tcgplayer_prices_by_finish AS by_finish,
                CASE msc.card_type::text
                    WHEN 'Holo'::text THEN 'Holofoil'::text
                    WHEN 'Reverse Holo'::text THEN 'Reverse Holofoil'::text
                    ELSE msc.card_type::text
                END AS finish_key
           FROM market_sold_comps msc
             JOIN pokemon_card_images pci ON pci.id = msc.pokemon_card_image_id
          WHERE msc.average_price_cents IS NOT NULL AND pci.tcgplayer_price_cents IS NOT NULL AND pci.tcgplayer_price_cents > 0
        ), resolved AS (
         SELECT c.pokemon_card_image_id,
            c.card_name,
            c.card_type,
            c.source,
            c.sample_size,
            c.average_price_cents,
            c.updated_at,
            c.card_level_cents,
            c.by_finish,
            c.finish_key,
            COALESCE(matched.cents, closest.cents, c.card_level_cents) AS baseline_cents,
            COALESCE(matched.finish, closest.finish, 'card_level'::text) AS baseline_finish
           FROM candidate c
             LEFT JOIN LATERAL ( SELECT ((c.by_finish -> c.finish_key) ->> 'market_cents'::text)::integer AS cents,
                    c.finish_key AS finish
                  WHERE (((c.by_finish -> c.finish_key) ->> 'market_cents'::text)::integer) > 0) matched ON true
             LEFT JOIN LATERAL ( SELECT e.key AS finish,
                    (e.value ->> 'market_cents'::text)::integer AS cents
                   FROM jsonb_each(COALESCE(c.by_finish, '{}'::jsonb)) e(key, value)
                  WHERE ((e.value ->> 'market_cents'::text)::integer) > 0
                  ORDER BY (abs(ln(GREATEST(c.average_price_cents, 1)::numeric / ((e.value ->> 'market_cents'::text)::numeric))))
                 LIMIT 1) closest ON true
        )
 SELECT r.pokemon_card_image_id,
    r.card_name,
    r.card_type,
    r.source,
    r.sample_size,
    r.average_price_cents,
    r.baseline_cents AS tcgplayer_price_cents,
    round(r.average_price_cents::numeric / NULLIF(r.baseline_cents, 0)::numeric, 2) AS price_ratio,
    r.updated_at,
    r.baseline_finish,
    rev.verdict AS review_verdict
   FROM resolved r
     LEFT JOIN sold_comp_reviews rev ON rev.pokemon_card_image_id = r.pokemon_card_image_id AND rev.card_type = r.card_type AND rev.reviewed_average_price_cents = r.average_price_cents
  WHERE NOT sold_comp_ratio_ok(r.average_price_cents, r.baseline_cents) AND r.baseline_cents >= public.low_value_price_threshold_cents() AND ( SELECT is_operator() AS is_operator)
  ORDER BY (abs(r.average_price_cents::numeric / NULLIF(r.baseline_cents, 0)::numeric - 1::numeric)) DESC;;

-- 5. Deal finder view --------------------------------------------------------
-- security_invoker restated explicitly: this view carries
-- reloptions {security_invoker=true} on production and must keep it, so that
-- the anon/authenticated RLS posture of its base tables is what governs reads.

create or replace view public.market_deal_finder
  with (security_invoker = true) as
 SELECT r.pokemon_card_image_id,
    r.card_type,
    pci.name,
    pci.card_set,
    pci.card_number,
    pci.series,
    pci.rarity,
    pci.image_url,
    pci.tcgplayer_price_cents,
    r.average_price_cents AS bin_price_cents,
    r.listing_url AS bin_listing_url,
    r.ebay_item_id AS bin_ebay_item_id,
    r.updated_at AS bin_updated_at,
    s.average_price_cents AS sold_avg_cents,
    s.sample_size AS sold_sample_size,
    s.source AS sold_source,
    COALESCE(s.last_checked_at, s.updated_at) AS sold_checked_at,
    s.average_price_cents - r.average_price_cents AS savings_cents,
    round((1::numeric - r.average_price_cents::numeric / s.average_price_cents::numeric) * 100::numeric)::integer AS discount_pct
   FROM market_rss_cards r
     JOIN market_sold_comps s ON s.pokemon_card_image_id = r.pokemon_card_image_id AND s.card_type = r.card_type
     JOIN pokemon_card_images pci ON pci.id = r.pokemon_card_image_id
  WHERE r.pokemon_card_image_id IS NOT NULL AND r.average_price_cents IS NOT NULL AND r.average_price_cents > 0 AND r.listing_url IS NOT NULL AND r.updated_at >= (now() - deal_finder_max_bin_age()) AND s.sample_size > 0 AND s.average_price_cents IS NOT NULL AND s.average_price_cents >= public.low_value_price_threshold_cents() AND sold_comp_ratio_ok(s.average_price_cents, pci.tcgplayer_price_cents) AND (r.average_price_cents::numeric / s.average_price_cents::numeric) >= 0.25 AND (r.average_price_cents::numeric / s.average_price_cents::numeric) <= 0.80;;

-- 6. Digest ------------------------------------------------------------------
-- Restated from 20260928000000 with the low-value filter added to the
-- finish_prices CTE. Everything else is byte-identical to the live definition.

CREATE OR REPLACE FUNCTION public.run_data_health_digest(p_notify boolean DEFAULT true)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
 SET statement_timeout TO '10min'
AS $function$
declare
  -- worker (24 h)
  v_runs_24h        int;
  v_processed_24h   bigint;
  v_errors_24h      bigint;
  -- moat (30 d)
  v_qty_delta_30d   int;
  -- Moat liveness (qty_delta_stalled): newest qty_delta event of ANY age, so a
  -- stall is visible before the 30-day count decays to zero.
  v_qty_delta_newest     timestamptz;
  v_qty_delta_stale_days numeric;
  -- Weekly REINDEX guard state (20260925000000).
  v_reindex_total        int;
  v_reindex_active       int;
  -- queue
  v_dead_active     int;   -- DISTINCT card+finish items still scheduled for resurrection
  v_dead_rows       int;   -- raw active rows (context only)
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

  -- qty_delta is the ONLY method since 20260928000000 (the disappearance
  -- detector was removed after measuring its precision at under 1%), so this
  -- is now the whole observed-sales rate rather than one method's share.
  select count(*)
    into v_qty_delta_30d
    from public.market_observed_sales
   where observed_at > now() - interval '30 days';

  -- Unbounded by time on purpose: the 30-day window above cannot distinguish
  -- "52 events, all of them 29 days old" from "52 events, newest an hour ago".
  select max(observed_at) into v_qty_delta_newest
    from public.market_observed_sales
   where method = 'qty_delta';

  v_qty_delta_stale_days := case
    when v_qty_delta_newest is null then null
    else round(extract(epoch from now() - v_qty_delta_newest) / 86400.0, 1)
  end;

  -- Weekly REINDEX jobs (20260912000000), parked/unparked by
  -- guard_weekly_reindex() (20260925000000) according to free disk.
  select count(*), count(*) filter (where active)
    into v_reindex_total, v_reindex_active
    from cron.job
   where jobname in ('reindex-snapshots-indexes',
                     'reindex-rss-obs-indexes',
                     'reindex-graded-sold-indexes');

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
       -- Mirror insert_tcgplayer_snapshots_if_changed's own skip clause
       -- (20260913000000). Without it this metric asserts a snapshot must
       -- exist for finishes the writer deliberately never records, which is
       -- what made snapshot_gap read 14,226 while the writer was healthy.
       and (e.value ->> 'market_cents')::int
             >= public.low_value_price_threshold_cents()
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

  -- ~18 poll ticks with no qty_delta. The poll reserves a 60% revisit budget
  -- (20260916000000) precisely so this stays non-zero; if it trips, check that
  -- market_observed_qty_poll_targets() is still returning listings it has seen
  -- BEFORE, not just first looks.
  if v_qty_delta_newest is not null
     and v_qty_delta_newest < now() - interval '3 days' then
    v_issues := v_issues || jsonb_build_object(
      'severity', 'warn', 'code', 'qty_delta_stalled',
      'detail', format('newest qty_delta observed sale is %s days old (~%s poll ticks with no ground truth) — check market_observed_qty_poll_targets() revisit budget and eBay getItem auth; the 30d count (%s) can coast for weeks before moat_stalled fires',
                       v_qty_delta_stale_days,
                       floor(v_qty_delta_stale_days * 6)::int,
                       v_qty_delta_30d));
  end if;

  -- Bloat control parked by the disk guard. Not an error — it is the guard
  -- doing its job — but it must not stay parked silently.
  if v_reindex_total > 0 and v_reindex_active < v_reindex_total then
    v_issues := v_issues || jsonb_build_object(
      'severity', 'warn', 'code', 'reindex_disabled',
      'detail', format('%s of %s weekly REINDEX jobs are parked by guard_weekly_reindex() — the database is under its free-space threshold, so index bloat accumulates until headroom is recovered; run select public.guard_weekly_reindex() to re-evaluate',
                       v_reindex_total - v_reindex_active, v_reindex_total));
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
    'qty_delta_newest_at', v_qty_delta_newest,
    'qty_delta_stale_days', v_qty_delta_stale_days,
    'reindex_jobs_total', v_reindex_total,
    'reindex_jobs_active', v_reindex_active,
    'dead_letters_active', v_dead_active,
    'dead_letter_rows',  v_dead_rows,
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
$function$
;
;
