-- sold-listing-identity (plan: docs/decisions/SOLD_LISTING_IDENTITY_PLAN.md,
-- "Decisions — v3 FINAL").
--
-- PR #132 (20261108000000) judged each Browse listing TITLE against the catalog
-- card (listingMismatchReason() in _shared/listing/deal_listing_identity.ts)
-- and stored the reason on market_rss_cards. Observed sales — the trust anchor
-- — still came from listings that fail that check (lots, played copies, the
-- wrong variant). This migration lets the ingest / qty poll RECORD the reason
-- and makes every consumer of observed-sales ground truth skip flagged rows.
-- Nothing is deleted: a flagged sale stays for analysis (plan G2/G3).
--
--   1. Nullable listing_mismatch_reason on market_rss_active_observations,
--      market_listing_qty_observations, market_observed_sales. NULL = passed,
--      OR written before titles were judged (history is unflagged until the
--      operator-run backfill, listing-pipeline/cli/backfill-observed-identity.ts).
--   2. sold_comp_guard_rejections gains nullable reason + reason_counts: the
--      Browse sold estimate now logs "browse_identity_insufficient" refusals
--      (>= 5 listings, < 5 passing; not a verified empty). reason NULL = the
--      classic ratio/guard refusal.
--   3. market_observed_qty_poll_targets(): first-look drops listings whose
--      LATEST active observation is flagged (filter after the distinct on);
--      Tier R drops listings whose LATEST qty reading is flagged. Signature,
--      shares (60% revisit), tiers and ordering unchanged — no first-look-only,
--      no disappearance inference. Restated verbatim from 20261090000000.
--   4. market_observed_sold_summary (20261008000000) and
--      market_observed_sold_summary_since() (20261102000000) exclude flagged
--      sales — both restated verbatim + one predicate (kept in step; an
--      integration test asserts parity).
--   5. admin_sold_guard_rejection_summary / _breakdown / _daily: existing
--      columns count reason IS NULL rows only (so identity refusals never
--      inflate the ratio-band stats); identity counts appended. Restated from
--      their newest definitions (20261107000000 / 20260921000000).
--   6. run_data_health_digest() restated verbatim from 20261109000000:
--      observed_sales_ge20_24h / observed_cards_ge20_* exclude flagged sales;
--      guard_rejections_24h (+ its launch-week subset) exclude identity
--      refusals; new metrics observed_sales_flagged_24h / _30d and
--      guard_rejections_24h_identity. moat_stalled / qty_delta_stalled
--      (v_qty_delta_30d / v_qty_delta_newest) are UNCHANGED — they measure
--      poll health and keep counting every sale. No new WARN.
--
-- DEPLOY ORDER: apply this migration BEFORE the Edge functions that write the
-- new columns deploy (market-comps-*, market-sold-comps-queue-worker,
-- market-observed-qty-poll) — an insert naming an unknown column fails.
--
-- Additive only. No grants change: the target function keeps its signature,
-- so create or replace preserves EXECUTE, and the revoke/grant is re-asserted
-- anyway (invariant #9).

-- ---------------------------------------------------------------------------
-- 1. Columns
-- ---------------------------------------------------------------------------
alter table public.market_rss_active_observations
  add column if not exists listing_mismatch_reason text;
alter table public.market_listing_qty_observations
  add column if not exists listing_mismatch_reason text;
alter table public.market_observed_sales
  add column if not exists listing_mismatch_reason text;

comment on column public.market_rss_active_observations.listing_mismatch_reason is
  'listingMismatchReason() of this Browse listing''s title at observation time (20261110000000). NULL = passed or not judged (pre-20261110000000 rows). Rows are never dropped for failing; market_observed_qty_poll_targets() skips listings whose latest observation is flagged.';
comment on column public.market_listing_qty_observations.listing_mismatch_reason is
  'listingMismatchReason() of the getItem title at this reading (20261110000000). NULL = passed or not judged. Tier R of market_observed_qty_poll_targets() skips listings whose latest reading is flagged.';
comment on column public.market_observed_sales.listing_mismatch_reason is
  'listingMismatchReason() of the listing title (qty poll getItem at detection time, or the operator backfill) (20261110000000). NULL = passed or not judged. Flagged sales are KEPT but excluded from market_observed_sold_summary, market_observed_sold_summary_since(), the app''s raw recent-sales reads and the digest''s ground-truth metrics.';

-- ---------------------------------------------------------------------------
-- 2. Guard-rejection reason
-- ---------------------------------------------------------------------------
alter table public.sold_comp_guard_rejections
  add column if not exists reason text,
  add column if not exists reason_counts jsonb;

comment on column public.sold_comp_guard_rejections.reason is
  'NULL = plausibility/guard refusal (every pre-20261110000000 row). ''browse_identity_insufficient'' = the Browse sold estimate had >= 5 listings but < 5 passed listingMismatchReason() — NOT a verified empty (20261110000000).';
comment on column public.sold_comp_guard_rejections.reason_counts is
  'For reason = browse_identity_insufficient: per-mismatch-reason counts plus n_all / n_pass (20261110000000).';

-- ---------------------------------------------------------------------------
-- 3. market_observed_qty_poll_targets() — restated from 20261090000000
-- ---------------------------------------------------------------------------
create or replace function public.market_observed_qty_poll_targets(p_limit int default 40)
returns table (
  ebay_item_id          text,
  pokemon_card_image_id uuid,
  card_type             public.market_rss_card_type,
  price_cents           int
)
language plpgsql
stable
security definer
set search_path = public
set statement_timeout = '30s'
as $$
declare
  -- Shares (percent). See the migration header for the measured yields.
  c_revisit_pct    constant int  := 60;   -- unchanged since 20260916000000
  c_rev_hi_pct     constant int  := 50;   -- of revisit slots, card >= $20
  c_t12_pct        constant int  := 25;   -- of first-look slots, newest/hot
  c_vint_pct       constant int  := 30;   -- of the >= $20 first-look slots
  c_hi_cents       constant int  := 2000; -- ">= $20"
  c_vintage_before constant date := date '2010-01-01';

  v_newest    text[];
  v_revisit   int;
  v_rev_hi    int;
  v_got       int;
  v_remaining int;
  v_t12       int;
  v_vint      int;
begin
  select coalesce(array_agg(card_set), '{}')
    into v_newest
  from public.newest_release_card_sets(5);

  v_revisit := greatest(1, (p_limit * c_revisit_pct) / 100);
  v_rev_hi  := (v_revisit * c_rev_hi_pct) / 100;

  -- ---------------------------------------------------------------------
  -- Tier R: revisit already-seeded listings — the only tier that can emit a
  -- qty_delta (it needs a prior reading). Eligibility unchanged from
  -- 20260930010000: seeded within 14 d, >= 12 h since the last reading, not
  -- known-ended. Do NOT reintroduce the BIN-crawl liveness check or the
  -- multi-quantity-first sort (see 20260930010000's header).
  --
  -- Ordering: the oldest v_rev_hi listings whose card is >= $20 first, then
  -- everything else oldest-reading-first. A short >= $20 pool simply leaves
  -- those slots to the general order.
  -- ---------------------------------------------------------------------
  return query
  with latest as (
    select distinct on (q.ebay_item_id)
      q.ebay_item_id,
      q.pokemon_card_image_id,
      q.card_type,
      q.price_cents,
      q.observed_at,
      q.listing_mismatch_reason
    from public.market_listing_qty_observations q
    where q.observed_at > now() - interval '14 days'
    order by q.ebay_item_id, q.observed_at desc
  ),
  elig as (
    select l.ebay_item_id,
           l.pokemon_card_image_id,
           l.card_type,
           l.price_cents,
           l.observed_at,
           coalesce(public.tcgplayer_primary_price_cents(
             pci.tcgplayer_prices_by_finish, pci.tcgplayer_price_cents, l.card_type::text), 0)
             >= c_hi_cents as is_hi
    from latest l
    left join public.pokemon_card_images pci on pci.id = l.pokemon_card_image_id
    where l.observed_at < now() - interval '12 hours'
      -- 20261110000000: a listing whose LATEST reading's getItem title failed
      -- the identity rule is not revisited (its qty_delta would be a flagged
      -- sale of the wrong thing). NULL = passed or not judged.
      and l.listing_mismatch_reason is null
      and not exists (
        select 1
        from public.market_listing_qty_ended e
        where e.ebay_item_id = l.ebay_item_id
      )
  ),
  ranked as (
    select el.ebay_item_id, el.pokemon_card_image_id, el.card_type,
           el.price_cents, el.observed_at, el.is_hi,
           row_number() over (partition by el.is_hi
                              order by el.observed_at, el.ebay_item_id) as rn
    from elig el
  )
  select r.ebay_item_id, r.pokemon_card_image_id, r.card_type, r.price_cents
  from ranked r
  order by (r.is_hi and r.rn <= v_rev_hi) desc, r.observed_at asc, r.ebay_item_id
  limit v_revisit;

  get diagnostics v_got = row_count;
  v_remaining := p_limit - v_got;
  if v_remaining <= 0 then
    return;
  end if;

  -- ---------------------------------------------------------------------
  -- First look: F1 Tier 1/2 reserve -> F2 >= $20 vintage reserve -> F3 >= $20
  -- -> F4 Tier 1/2 remainder -> F5 Tier 3 (>= $3). Each step's budget is
  -- whatever the earlier steps left, so unused reservations fall through.
  -- ---------------------------------------------------------------------
  v_t12  := (v_remaining * c_t12_pct + 99) / 100;
  v_vint := ((v_remaining - v_t12) * c_vint_pct + 99) / 100;

  return query
  with seeded_cards as materialized (
    -- Cards that already have a live seeded listing (F2/F3 breadth key).
    select distinct q.pokemon_card_image_id as card_id
    from public.market_listing_qty_observations q
    where q.observed_at > now() - interval '14 days'
  ),
  obs_latest as materialized (
    select distinct on (o.ebay_item_id)
      o.ebay_item_id         as item_id,
      o.pokemon_card_image_id as card_id,
      o.card_type            as ctype,
      o.price_cents          as cents,
      o.listing_mismatch_reason as mismatch
    from public.market_rss_active_observations o
    where o.ebay_item_id is not null
      and o.observed_at > now() - interval '7 days'
      -- Never re-seed something Tier R owns.
      and not exists (
        select 1
        from public.market_listing_qty_observations q
        where q.ebay_item_id = o.ebay_item_id
      )
    order by o.ebay_item_id, o.observed_at desc
  ),
  obs as materialized (
    -- 20261110000000: drop listings whose LATEST active observation failed the
    -- identity rule — filtered AFTER the distinct on, so a listing is judged
    -- by its newest title, not by any older passing row. NULL = passed or
    -- written before titles were judged.
    select ol.item_id, ol.card_id, ol.ctype, ol.cents
    from obs_latest ol
    where ol.mismatch is null
  ),
  card_finish as materialized (
    -- Per-finish price + flags once per distinct (card, finish), not per row.
    select cf.card_id,
           cf.ctype,
           (pci.card_set = any (v_newest))                       as is_newest,
           cf.card_id in (select hm.pokemon_card_image_id
                             from public.dashboard_hot_movers hm)  as is_hot,
           coalesce(pci.tcgplayer_price_cents, 0) >= 300          as is_broad,
           coalesce(public.tcgplayer_primary_price_cents(
             pci.tcgplayer_prices_by_finish, pci.tcgplayer_price_cents, cf.ctype::text), 0)
             >= c_hi_cents                                        as is_hi,
           coalesce(pci.set_release_date < c_vintage_before, false) as is_vint,
           cf.card_id in (select s.card_id from seeded_cards s) as card_seeded
    from (select distinct ob.card_id, ob.ctype from obs ob) cf
    join public.pokemon_card_images pci on pci.id = cf.card_id
  ),
  pool as materialized (
    select ob.item_id, ob.card_id, ob.ctype, ob.cents,
           f.is_newest, f.is_hot, f.is_broad, f.is_hi, f.is_vint, f.card_seeded,
           row_number() over (partition by ob.card_id order by ob.item_id) as card_rn
    from obs ob
    join card_finish f on f.card_id = ob.card_id and f.ctype = ob.ctype
    where f.is_newest or f.is_hot or f.is_broad or f.is_hi
  ),
  f1 as (
    select p.item_id,
           row_number() over (order by p.is_newest desc, p.is_hot desc, p.item_id) as ord
    from pool p
    where p.is_newest or p.is_hot
    order by p.is_newest desc, p.is_hot desc, p.item_id
    limit v_t12
  ),
  f2 as (
    select p.item_id,
           row_number() over (order by p.card_rn + p.card_seeded::int, p.card_seeded, p.item_id) as ord
    from pool p
    where p.is_hi and p.is_vint
      and not exists (select 1 from f1 x where x.item_id = p.item_id)
    order by p.card_rn + p.card_seeded::int, p.card_seeded, p.item_id
    limit v_vint
  ),
  f3 as (
    select p.item_id,
           row_number() over (order by p.card_rn + p.card_seeded::int, p.card_seeded, p.item_id) as ord
    from pool p
    where p.is_hi
      and not exists (select 1 from f1 x where x.item_id = p.item_id)
      and not exists (select 1 from f2 x where x.item_id = p.item_id)
    order by p.card_rn + p.card_seeded::int, p.card_seeded, p.item_id
    limit greatest(0, v_remaining
                      - (select count(*) from f1)
                      - (select count(*) from f2))
  ),
  f4 as (
    select p.item_id,
           row_number() over (order by p.is_newest desc, p.is_hot desc, p.item_id) as ord
    from pool p
    where (p.is_newest or p.is_hot)
      and not exists (select 1 from f1 x where x.item_id = p.item_id)
      and not exists (select 1 from f2 x where x.item_id = p.item_id)
      and not exists (select 1 from f3 x where x.item_id = p.item_id)
    order by p.is_newest desc, p.is_hot desc, p.item_id
    limit greatest(0, v_remaining
                      - (select count(*) from f1)
                      - (select count(*) from f2)
                      - (select count(*) from f3))
  ),
  f5 as (
    -- Tier 3, predicate unchanged: >= $3 legacy price, not newest, not hot.
    select p.item_id,
           row_number() over (order by p.item_id) as ord
    from pool p
    where p.is_broad and not p.is_newest and not p.is_hot
      and not exists (select 1 from f2 x where x.item_id = p.item_id)
      and not exists (select 1 from f3 x where x.item_id = p.item_id)
    order by p.item_id
    limit greatest(0, v_remaining
                      - (select count(*) from f1)
                      - (select count(*) from f2)
                      - (select count(*) from f3)
                      - (select count(*) from f4))
  ),
  picked as (
    select 1 as step, f1.item_id, f1.ord from f1
    union all select 2, f2.item_id, f2.ord from f2
    union all select 3, f3.item_id, f3.ord from f3
    union all select 4, f4.item_id, f4.ord from f4
    union all select 5, f5.item_id, f5.ord from f5
  )
  select p.item_id, p.card_id, p.ctype, p.cents
  from picked k
  join pool p on p.item_id = k.item_id
  order by k.step, k.ord;
end;
$$;

comment on function public.market_observed_qty_poll_targets(int) is
  'Targets for market-observed-qty-poll (20261090000000; identity exclusions 20261110000000: '
  'first-look skips listings whose latest active observation has a listing_mismatch_reason, '
  'revisit skips listings whose latest qty reading has one). 60% of p_limit '
  'revisits already-seeded listings (>= 12 h since last reading, not '
  'known-ended, seeded within 14 d) — half of those slots reserved for cards '
  'whose per-finish TCG price is >= $20, the rest oldest-reading-first. The '
  'remainder is first-look: ceil(25%) newest-set/Hot-24 -> ceil(30%) of the '
  'rest >= $20 vintage (set_release_date < 2010) -> >= $20 (spread across '
  'cards, unseeded cards first) -> newest/hot remainder -> broad >= $3. Unused '
  'reservations fall through. A qty_delta needs a prior reading, so only the '
  'revisit tier produces ground truth; first-look seeds it.';

-- Invariant #9: internal cron/worker-only definer function, not a client surface.
revoke execute on function public.market_observed_qty_poll_targets(int) from public, anon, authenticated;
grant  execute on function public.market_observed_qty_poll_targets(int) to service_role;

-- ---------------------------------------------------------------------------
-- 4. Observed summaries — restated from 20261008000000 / 20261102000000
-- ---------------------------------------------------------------------------
create or replace view public.market_observed_sold_summary as
  select
    pokemon_card_image_id,
    card_type,
    count(*)::integer as sample_size,
    round(percentile_cont(0.5) within group (order by price_cents::double precision))::integer
      as average_price_cents,
    min(price_cents) as min_price_cents,
    max(price_cents) as max_price_cents,
    (array_agg(price_cents order by observed_at desc))[1] as most_recent_price_cents,
    max(observed_at) as most_recent_observed_at,
    round(sum(confidence * quantity) / nullif(sum(quantity), 0)::numeric, 2)::numeric(4,3)
      as confidence_avg,
    round(
      percentile_cont(0.75) within group (order by price_cents::double precision)
      - percentile_cont(0.25) within group (order by price_cents::double precision)
    )::integer as price_spread_cents,
    count(*) filter (where method = 'user_confirmed')::integer as user_confirmed_count
  from public.market_observed_sales o
  where observed_at > now() - interval '90 days'
    -- 20261110000000: a sale on a listing whose title fails the identity rule
    -- is kept (flagged) but is not ground truth for this card.
    and o.listing_mismatch_reason is null
  group by pokemon_card_image_id, card_type;

create or replace function public.market_observed_sold_summary_since(
  p_card_id uuid,
  p_card_type public.market_rss_card_type,
  p_since timestamptz
)
returns table (
  pokemon_card_image_id uuid,
  card_type public.market_rss_card_type,
  sample_size integer,
  average_price_cents integer,
  min_price_cents integer,
  max_price_cents integer,
  most_recent_price_cents integer,
  most_recent_observed_at timestamptz,
  confidence_avg numeric,
  price_spread_cents integer,
  user_confirmed_count integer
)
language sql
stable
security invoker
set search_path = public
as $fn$
  select
    pokemon_card_image_id,
    card_type,
    count(*)::integer as sample_size,
    round(percentile_cont(0.5) within group (order by price_cents::double precision))::integer
      as average_price_cents,
    min(price_cents) as min_price_cents,
    max(price_cents) as max_price_cents,
    (array_agg(price_cents order by observed_at desc))[1] as most_recent_price_cents,
    max(observed_at) as most_recent_observed_at,
    round(sum(confidence * quantity) / nullif(sum(quantity), 0)::numeric, 2)::numeric(4,3)
      as confidence_avg,
    round(
      percentile_cont(0.75) within group (order by price_cents::double precision)
      - percentile_cont(0.25) within group (order by price_cents::double precision)
    )::integer as price_spread_cents,
    count(*) filter (where method = 'user_confirmed')::integer as user_confirmed_count
  from public.market_observed_sales o
  where o.pokemon_card_image_id = p_card_id
    and o.card_type = p_card_type
    and observed_at > greatest(p_since, now() - interval '90 days')
    -- 20261110000000: same exclusion as the view (restate both together).
    and o.listing_mismatch_reason is null
  group by pokemon_card_image_id, card_type;
$fn$;

comment on function public.market_observed_sold_summary_since(uuid, public.market_rss_card_type, timestamptz) is
  'Observed-sales summary for one (card, finish) over observed_at > greatest(p_since, '
  'now() - 90 days). Same columns and aggregation as the market_observed_sold_summary '
  'view (20261008000000; flagged-listing exclusion 20261110000000); restate both together. The sold queue worker calls it with '
  'p_since = release_date + 8 days to drop launch-week sales (observedSummaryCut() in '
  '_shared/listing/price_discovery.ts). Worker helper: service_role only. '
  'See 20261102000000.';

revoke execute on function public.market_observed_sold_summary_since(uuid, public.market_rss_card_type, timestamptz)
  from public, anon, authenticated;
grant execute on function public.market_observed_sold_summary_since(uuid, public.market_rss_card_type, timestamptz)
  to service_role;

-- ---------------------------------------------------------------------------
-- 5. Guard-rejection admin views — restated from 20261107000000 / 20260921000000
-- ---------------------------------------------------------------------------
create or replace view public.admin_sold_guard_rejection_summary as
with win as (
  select
    r.*,
    case
      when r.baseline_market_cents is null or r.baseline_market_cents = 0 then null
      else r.rejected_average_cents::numeric / r.baseline_market_cents
    end as ratio
    -- 20261107000000: card in presale / launch week on the rejection's UTC date.
    , coalesce(public.price_discovery_phase(c.set_release_date, false, (r.rejected_at at time zone 'utc')::date), '') in ('presale', 'launch_week') as launch_week
  from public.sold_comp_guard_rejections r
  left join public.pokemon_card_images c on c.id = r.pokemon_card_image_id
  where r.rejected_at > now() - interval '30 days'
    -- 20261110000000: ratio/guard refusals only — identity refusals
    -- (reason = 'browse_identity_insufficient') are counted in the appended
    -- identity_* columns, never in total_* / band / rate.
    and r.reason is null
    and (select public.is_operator())
),
-- Denominator for the rate: how many finishes the worker actually processed.
-- Trailing 24 h only — market_sold_fetch_log is pruned more aggressively than
-- the 30-day rejection log, so a 30-day rate would divide by a truncated
-- denominator and overstate the rate.
proc as (
  select coalesce(sum(processed), 0)::bigint as processed_24h
  from public.market_sold_fetch_log
  where ran_at > now() - interval '24 hours'
    and (select public.is_operator())
)
select
  count(*)::bigint                                                    as total_30d,
  count(*) filter (where rejected_at > now() - interval '7 days')::bigint  as total_7d,
  count(*) filter (where rejected_at > now() - interval '24 hours')::bigint as total_24h,
  -- The 7-14d window, so the UI can show a direction instead of a bare number.
  count(*) filter (
    where rejected_at <= now() - interval '7 days'
      and rejected_at >  now() - interval '14 days'
  )::bigint                                                           as total_prev_7d,
  count(distinct pokemon_card_image_id)::bigint                       as distinct_cards_30d,
  count(*) filter (where ratio is not null and ratio > 4)::bigint     as above_band_30d,
  count(*) filter (where ratio is not null and ratio < 0.25)::bigint  as below_band_30d,
  count(*) filter (where ratio is null)::bigint                       as no_baseline_30d,
  count(*) filter (where baseline_market_cents < 100)::bigint         as sub_dollar_30d,
  count(*) filter (where source = 'browse_estimate')::bigint          as browse_estimate_30d,
  -- sample_size 25 is the browse estimate's cap: these are NOT thin-data
  -- flukes, which is what makes the inflation systematic rather than noisy.
  count(*) filter (where sample_size >= 25)::bigint                   as sample_capped_30d,
  percentile_cont(0.5) within group (order by ratio)                  as ratio_p50,
  percentile_cont(0.9) within group (order by ratio)                  as ratio_p90,
  max(ratio)                                                          as ratio_max,
  min(rejected_at)                                                    as oldest_rejected_at,
  max(rejected_at)                                                    as newest_rejected_at,
  (select processed_24h from proc)                                    as processed_24h,
  case
    when (select processed_24h from proc) > 0
      then round(
        100.0 * count(*) filter (where rejected_at > now() - interval '24 hours')
        / (select processed_24h from proc), 1)
    else null
  end                                                                 as rejection_rate_pct
  -- ---- appended by 20261107000000 (price-discovery PR 8) ----
  -- Subsets of total_24h / total_7d / total_30d: rejections of a card that was
  -- in presale / launch week on the rejection's UTC date.
  , count(*) filter (where launch_week and rejected_at > now() - interval '24 hours')::bigint as launch_week_24h
  , count(*) filter (where launch_week and rejected_at > now() - interval '7 days')::bigint  as launch_week_7d
  , count(*) filter (where launch_week)::bigint                                              as launch_week_30d
  -- ---- appended by 20261110000000 (sold-listing-identity) ----
  -- Browse sold-estimate refusals because too few listings passed the
  -- listing-identity check. NOT part of total_* (win excludes them).
  , (select count(*) from public.sold_comp_guard_rejections i
      where i.reason = 'browse_identity_insufficient'
        and i.rejected_at > now() - interval '24 hours'
        and (select public.is_operator()))::bigint as identity_insufficient_24h
  , (select count(*) from public.sold_comp_guard_rejections i
      where i.reason = 'browse_identity_insufficient'
        and i.rejected_at > now() - interval '7 days'
        and (select public.is_operator()))::bigint as identity_insufficient_7d
  , (select count(*) from public.sold_comp_guard_rejections i
      where i.reason = 'browse_identity_insufficient'
        and i.rejected_at > now() - interval '30 days'
        and (select public.is_operator()))::bigint as identity_insufficient_30d
from win;

comment on view public.admin_sold_guard_rejection_summary is
  'Operator-only 30-day headline stats for sold_comp_guard_rejections. One row.
   rejection_rate_pct is 24h rejections over 24h processed finishes — the
   throughput-normalised severity measure; raw counts scale with queue volume.
   Appended by 20261107000000: launch_week_24h / launch_week_7d /
   launch_week_30d — the subsets of total_24h / total_7d / total_30d whose card
   was in presale / launch week (price_discovery_phase) on the rejection''s
   UTC date. Since 20261110000000 every total / band / rate column counts
   ratio/guard refusals only (reason IS NULL); identity_insufficient_24h /
   _7d / _30d (appended) count the Browse estimate refusals for too few
   identity-passing listings (reason = ''browse_identity_insufficient'').';

grant select on public.admin_sold_guard_rejection_summary to authenticated;

create or replace view public.admin_sold_guard_rejection_breakdown as
with win as (
  select
    r.source,
    r.card_type,
    r.baseline_market_cents,
    c.card_set,
    case
      when r.baseline_market_cents is null or r.baseline_market_cents = 0 then null
      else r.rejected_average_cents::numeric / r.baseline_market_cents
    end as ratio
  from public.sold_comp_guard_rejections r
  -- left join: a rejection whose card was later deleted still counts toward
  -- the totals, it just lands in the '(unknown set)' bucket.
  left join public.pokemon_card_images c on c.id = r.pokemon_card_image_id
  where r.rejected_at > now() - interval '30 days'
    -- 20261110000000: ratio/guard refusals only (identity refusals have a reason).
    and r.reason is null
    and (select public.is_operator())
)
select 'source'::text as dimension, source as label, count(*)::bigint as count, 1 as dim_order
from win group by source
union all
select 'finish', card_type::text, count(*)::bigint, 2
from win group by card_type
union all
select 'band_side',
  case
    when ratio is null then 'no usable baseline'
    when ratio > 4     then 'above 400% of baseline'
    when ratio < 0.25  then 'below 25% of baseline'
    else 'inside band'   -- should be ~0; a nonzero value means guard drift
  end,
  count(*)::bigint, 3
from win group by 2
union all
select 'baseline_price',
  case
    when baseline_market_cents is null then 'no baseline'
    when baseline_market_cents < 100   then 'under $1'
    when baseline_market_cents < 300   then '$1-3'
    when baseline_market_cents < 1000  then '$3-10'
    when baseline_market_cents < 5000  then '$10-50'
    else '$50+'
  end,
  count(*)::bigint, 4
from win group by 2
union all
-- Which sets are driving the volume. This is the single most diagnostic
-- breakdown when the daily count shifts: the newest-release-sets enqueuer
-- feeds a rotating population, so a jump usually means "a new set went live
-- and its commons are now being sold-queued", not "something broke".
select 'card_set', coalesce(card_set, '(unknown set)'), count(*)::bigint, 5
from win group by 2
order by dim_order, count desc;

comment on view public.admin_sold_guard_rejection_breakdown is
  'Operator-only 30-day rejection breakdown, long-format (dimension, label,
   count) so one request covers source / finish / band side / baseline price.
   A nonzero "inside band" row means the guard threshold and this view have
   drifted apart — they are duplicated constants (25% / 400%). Since
   20261110000000 it counts reason IS NULL rows only (identity refusals are in
   admin_sold_guard_rejection_summary.identity_insufficient_*).';

grant select on public.admin_sold_guard_rejection_breakdown to authenticated;

create or replace view public.admin_sold_guard_rejection_daily as
with days as (
  select generate_series(
    (now() at time zone 'utc')::date - 13,
    (now() at time zone 'utc')::date,
    interval '1 day'
  )::date as day
)
select
  d.day,
  count(r.id)::bigint as count
  -- ---- appended by 20261107000000 (price-discovery PR 8) ----
  -- Subset of count: the card was in presale / launch week on that UTC day.
  , count(r.id) filter (where coalesce(public.price_discovery_phase(c.set_release_date, false, (r.rejected_at at time zone 'utc')::date), '') in ('presale', 'launch_week'))::bigint as launch_week_count
  -- ---- appended by 20261110000000 (sold-listing-identity) ----
  , (select count(*) from public.sold_comp_guard_rejections i
      where i.reason = 'browse_identity_insufficient'
        and (i.rejected_at at time zone 'utc')::date = d.day)::bigint as identity_insufficient_count
from days d
left join public.sold_comp_guard_rejections r
  on (r.rejected_at at time zone 'utc')::date = d.day
  -- 20261110000000: ratio/guard refusals only (identity refusals have a reason).
 and r.reason is null
left join public.pokemon_card_images c on c.id = r.pokemon_card_image_id
where (select public.is_operator())
group by d.day
order by d.day desc;

comment on view public.admin_sold_guard_rejection_daily is
  'Operator-only 14-day daily rejection counts, gap-filled so quiet days show
   as 0 rather than disappearing. UTC days. Appended by 20261107000000:
   launch_week_count — the subset of count whose card was in presale / launch
   week (price_discovery_phase) on that UTC day. Since 20261110000000 count
   is ratio/guard refusals only (reason IS NULL); identity_insufficient_count
   (appended) is that day''s browse_identity_insufficient refusals.';

grant select on public.admin_sold_guard_rejection_daily to authenticated;

-- ---------------------------------------------------------------------------
-- 6. run_data_health_digest() — restated verbatim from 20261109000000
-- ---------------------------------------------------------------------------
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
  v_raw_http_crons       int;
  v_raw_http_sample      jsonb;
  -- queue
  v_dead_active     int;   -- DISTINCT card+finish items still scheduled for resurrection
  v_dead_rows       int;   -- raw active rows (context only)
  -- low-value exclusion (20260905000000; metric only, never an issue)
  v_low_value_excluded int;
  -- comps quality
  v_outliers        int;      -- unacknowledged outliers (20260721000000)
  v_outliers_acked  int;      -- confirmed_correct with a still-matching pin
  v_guard_rejections_24h int; -- write-guard refusals (20260721000000)
  -- Launch-week split (20261107000000, price-discovery PR 8, gate 8.1).
  v_outliers_launch_week int;  -- unacknowledged outliers in presale / launch week
  v_guard_rejections_24h_launch_week int; -- 24 h refusals of a presale / launch-week card
  v_prev_ran_on date;          -- UTC date of the previous digest run (outlier rebase)
  v_outliers_left_launch_week int; -- unacked outliers out of launch week since that run
  -- Condition-gap split (20261109000000, outlier-condition-gap).
  v_outliers_condition_gap      int;    -- unacked, not launch week, likely_cause = condition_gap
  v_outliers_condition_gap_keys jsonb;  -- their "card_id::card_type" keys (tomorrow's rebase)
  v_prev_condition_gap_keys     text[]; -- the previous digest's keys
  v_outliers_left_condition_gap int;    -- unacked outliers out of condition_gap since that run
  v_stale_ratio_pct numeric;  -- % of PRICED sold comps not checked in 21 d (20260915000000)
  v_empty_placeholders int;   -- sample_size=0 rows: no sold data ever found (not a failure)
  v_hot_stale       int;      -- hot movers with no sold check in 48 h
  -- catalog
  v_finalize_ok_26h boolean;
  v_failed_groups        int;    -- tcgcsv groups currently failed closed
  v_failed_groups_sample jsonb;
  v_failed_groups_acked  int;    -- effectively-acknowledged failed groups (pin still matches last_error)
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
  v_snapshot_size_warn_bytes constant bigint := 2048::bigint * 1024 * 1024; -- 2 GB (20261030000000; recalibrated from the 400 MB free-tier buffer for the 8 GB Pro disk)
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
  -- deal-refresh coverage (20261006000000; INFORMATIONAL — no WARN floor yet.
  -- Coverage ramps ~40%% -> ~100%% over ~11 d after market-comps-deal-refresh
  -- ships, so any threshold now would fire through the entire ramp; add a
  -- `< 90` WARN in a follow-up once steady state is measured. Read from
  -- admin_deal_coverage so the eligibility SQL has ONE home — is_operator() is
  -- true here (SECURITY DEFINER, current_user = owner postgres), so its gate
  -- passes.
  v_deal_eligible      int;
  v_deal_fresh         int;
  v_deal_coverage_pct  numeric;
  -- data-integrity additions (20261011000000): sealed membership guard + per-source freshness
  v_sealed_total            int;
  v_prev_sealed_total       int;
  v_priced_stale_by_source  jsonb;
  -- series group taxonomy (20261045000000): unmapped series values
  v_unclassified_series        int;
  v_unclassified_series_sample jsonb;
  -- suspicious release dates (20261045000000): old sets with a near-today
  -- set_release_date and no override pin — the tcgcsv rolling-date signature
  v_suspicious_release_dates        int;
  v_suspicious_release_dates_sample jsonb;
  -- PriceCharting spend (20261076000000): yesterday's COMPLETE UTC day from
  -- pricecharting_api_budget (day-bucketed, so a rolling 24 h is not derivable;
  -- the digest runs at 13:00 UTC, when "today" is only ~13 h old).
  v_pc_calls_24h  int;
  v_pc_daily_cap  int;
  -- Sold queue ready backlog by priority (20261076000000): metrics only — makes
  -- the priority-ladder starvation recorded in 20261072000000 visible.
  v_sold_queue_ready_by_priority jsonb;
  -- Per-source sold snapshot writes (20261085000000): last 48 h vs the 7 days
  -- before that, and the sources that went silent (sold_source_silent WARN).
  v_sold_snapshots_by_source jsonb;
  v_sold_sources_silent      int;
  v_sold_sources_silent_list text;
  -- Observed sales on >= $20 cards (20261091000000): metrics only, no
  -- threshold. >= $20 = the card's current per-finish TCG price.
  v_obs_ge20_sales_24h int;
  v_obs_ge20_cards_24h int;
  v_obs_ge20_cards_30d int;
  -- sold-listing-identity (20261110000000): metrics only, no threshold.
  v_obs_flagged_sales_24h int;  -- observed sales whose listing title fails the identity rule
  v_obs_flagged_sales_30d int;
  v_guard_rejections_24h_identity int; -- browse_identity_insufficient refusals (not ratio-band)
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

  -- Observed sales on >= $20 cards (20261091000000): the qty poll's target
  -- bias (20261090000000) aims for >= 300 distinct cards / 30 d.
  select count(*) filter (where s.observed_at > now() - interval '24 hours'),
         count(distinct s.pokemon_card_image_id)
           filter (where s.observed_at > now() - interval '24 hours'),
         count(distinct s.pokemon_card_image_id)
    into v_obs_ge20_sales_24h, v_obs_ge20_cards_24h, v_obs_ge20_cards_30d
    from public.market_observed_sales s
    join public.pokemon_card_images pci on pci.id = s.pokemon_card_image_id
   where s.method = 'qty_delta'
     and s.observed_at > now() - interval '30 days'
     -- 20261110000000: ground truth only — a sale on a listing whose title
     -- fails the identity rule (lot / played / wrong variant ...) is flagged,
     -- kept, and excluded here (counted in observed_sales_flagged_* below).
     and s.listing_mismatch_reason is null
     and public.tcgplayer_primary_price_cents(
           pci.tcgplayer_prices_by_finish, pci.tcgplayer_price_cents, s.card_type::text) >= 2000;

  -- 20261110000000: flagged observed sales (any method / price). Metric only.
  -- moat_stalled / qty_delta_stalled keep counting every sale (poll health).
  select count(*) filter (where s.observed_at > now() - interval '24 hours'),
         count(*)
    into v_obs_flagged_sales_24h, v_obs_flagged_sales_30d
    from public.market_observed_sales s
   where s.listing_mismatch_reason is not null
     and s.observed_at > now() - interval '30 days';

  -- Weekly REINDEX jobs (20260912000000), parked/unparked by
  -- guard_weekly_reindex() (20260925000000) according to free disk.
  select count(*), count(*) filter (where active)
    into v_reindex_total, v_reindex_active
    from cron.job
   where jobname in ('reindex-snapshots-indexes',
                     'reindex-rss-obs-indexes',
                     'reindex-graded-sold-indexes');

  -- Cron jobs issuing net.http_post directly instead of through
  -- private.cron_post (20261001000000). A raw call inherits pg_net's 5000 ms
  -- default timeout, while cron_post sets 150000 — and it never records a
  -- failure in public.cron_http_errors, so the job reports "succeeded" from
  -- cron.job_run_details while every one of its calls times out. That is
  -- exactly how market_comps_ingest_every_minute timed out 100% of the time,
  -- unnoticed, while cron_http_errors_24h read 0.
  select count(*),
         coalesce(jsonb_agg(jsonb_build_object('jobname', jobname,
                                               'schedule', schedule)), '[]'::jsonb)
    into v_raw_http_crons, v_raw_http_sample
    from cron.job
   where command ilike '%net.http_post%'
     and command not ilike '%cron_post%';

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
  -- 20261107000000: the previous digest's run date (UTC), read from the same
  -- row v_prev is read from below — needed here so the outlier scan can count
  -- the outliers that left launch week since that run (one scan of the view).
  select (ran_at at time zone 'utc')::date into v_prev_ran_on
    from public.data_health_digest
   where day_utc = current_date - 1;
  -- 20261109000000: the previous digest's condition-gap keys (empty when that
  -- run predates the metric, NULL when there is no previous run).
  select coalesce(array(select jsonb_array_elements_text(metrics -> 'outliers_condition_gap_keys')),
                  '{}'::text[])
    into v_prev_condition_gap_keys
    from public.data_health_digest
   where day_utc = current_date - 1;

  select count(*) filter (where review_verdict is distinct from 'confirmed_correct'),
         count(*) filter (where review_verdict = 'confirmed_correct')
         -- 20261107000000 (price-discovery PR 8, gate 8.1): the unacknowledged
         -- outliers whose card is in presale / launch week, per the view's
         -- price_discovery_phase column (20261104000000, as of current_date).
         -- coalesce: an undated card (NULL phase) is NOT launch week.
         , count(*) filter (where review_verdict is distinct from 'confirmed_correct'
                              and coalesce(price_discovery_phase, '') in ('presale', 'launch_week'))
         -- 20261107000000 (day-8 rebase, code review): unacknowledged outliers
         -- that are NOT launch week today but WERE as of the previous digest's
         -- run date — returned from launch week since the previous digest, not
         -- growth. 0 when there is no previous digest (NULL date -> NULL phase).
         -- Same sealed rule as the view (blank card_number); launch week is
         -- type-independent anyway.
         , count(*) filter (where review_verdict is distinct from 'confirmed_correct'
                              and coalesce(price_discovery_phase, '') not in ('presale', 'launch_week')
                              and coalesce((select public.price_discovery_phase(
                                                     c.set_release_date,
                                                     (c.card_number is null or btrim(c.card_number) = ''),
                                                     v_prev_ran_on)
                                              from public.pokemon_card_images c
                                             where c.id = pokemon_card_image_id), '')
                                  in ('presale', 'launch_week'))
         -- 20261109000000 (outlier-condition-gap): unacknowledged, NOT launch
         -- week (launch week wins, so the classes stay disjoint), and the
         -- view's likely_cause is condition_gap -- an expected vintage
         -- PriceCharting-any-condition vs TCGplayer-near-mint gap, not a new
         -- data problem.
         , count(*) filter (where review_verdict is distinct from 'confirmed_correct'
                              and coalesce(price_discovery_phase, '') not in ('presale', 'launch_week')
                              and likely_cause = 'condition_gap')
         -- 20261109000000 (rebase): unacknowledged, not launch week, NOT
         -- condition_gap today, but in the previous digest's condition-gap
         -- keys -- left the class since that run (its TCG detail stopped being
         -- self-consistent, the baseline flipped, ...), not growth. 0 when
         -- there is no previous run (NULL array -> = any is NULL -> filtered).
         , count(*) filter (where review_verdict is distinct from 'confirmed_correct'
                              and coalesce(price_discovery_phase, '') not in ('presale', 'launch_week')
                              and likely_cause is distinct from 'condition_gap'
                              and (pokemon_card_image_id::text || '::' || card_type::text)
                                  = any (v_prev_condition_gap_keys))
         , coalesce(jsonb_agg(pokemon_card_image_id::text || '::' || card_type::text
                              order by pokemon_card_image_id::text || '::' || card_type::text)
                      filter (where review_verdict is distinct from 'confirmed_correct'
                                and coalesce(price_discovery_phase, '') not in ('presale', 'launch_week')
                                and likely_cause = 'condition_gap'),
                    '[]'::jsonb)
    into v_outliers, v_outliers_acked
         , v_outliers_launch_week
         , v_outliers_left_launch_week
         , v_outliers_condition_gap
         , v_outliers_left_condition_gap
         , v_outliers_condition_gap_keys
    from public.admin_sold_comp_outliers;
  -- outlier_count (and so the outlier_growth WARN) excludes them: launch-week
  -- comps sit outside [0.25, 4] x a presale/launch TCG anchor by nature, so a
  -- new set would trip outlier_growth every release. Equivalent to counting
  -- coalesce(price_discovery_phase, '') not in ('presale', 'launch_week'), so
  -- an undated card stays IN outlier_count. Reported separately as
  -- outliers_launch_week, never dropped. outliers_acknowledged is unchanged
  -- (all phases): outlier_count + outliers_launch_week + outliers_acknowledged
  -- = every row of admin_sold_comp_outliers.
  v_outliers := v_outliers - v_outliers_launch_week;
  -- 20261109000000 (outlier-condition-gap): outlier_count (so the
  -- outlier_growth WARN) also excludes the likely condition gaps, reported as
  -- outliers_condition_gap. The partition stays clean: outlier_count +
  -- outliers_launch_week + outliers_condition_gap + outliers_acknowledged =
  -- every row of admin_sold_comp_outliers.
  v_outliers := v_outliers - v_outliers_condition_gap;

  select count(*) into v_guard_rejections_24h
    from public.sold_comp_guard_rejections
   where rejected_at > now() - interval '24 hours'
     -- 20261110000000: plausibility/guard refusals only; identity refusals
     -- (reason = 'browse_identity_insufficient') are guard_rejections_24h_identity.
     and reason is null;

  select count(*) into v_guard_rejections_24h_identity
    from public.sold_comp_guard_rejections
   where rejected_at > now() - interval '24 hours'
     and reason = 'browse_identity_insufficient';

  -- 20261107000000: the subset of guard_rejections_24h whose card was in
  -- presale / launch week ON THE REJECTION'S UTC DATE (same as-of rule as the
  -- admin_sold_guard_rejection_* views). Metric only; guard_rejections_24h
  -- stays the total and no WARN keys on either. Launch week is
  -- type-independent, so p_is_sealed = false is exact for sealed too.
  select count(*) into v_guard_rejections_24h_launch_week
    from public.sold_comp_guard_rejections r
    join public.pokemon_card_images c on c.id = r.pokemon_card_image_id
   where r.rejected_at > now() - interval '24 hours'
     and r.reason is null  -- 20261110000000: stays a subset of guard_rejections_24h
     and coalesce(public.price_discovery_phase(
           c.set_release_date, false, (r.rejected_at at time zone 'utc')::date), '')
         in ('presale', 'launch_week');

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
  --
  -- A row is "effectively acknowledged" only while its pin still matches the
  -- CURRENT error (20260721000000 outlier-review precedent): acking a known
  -- benign failure quiets the WARN, but if the group later fails with a
  -- DIFFERENT error the pin no longer matches and it re-enters the WARN.
  -- Unacked rows sort first in the first-10 sample.
  with fg as (
    select group_id, name, attempts, max_attempts, last_error, last_attempt_at,
           (acknowledged_at is not null
            and acknowledged_error is not distinct from last_error) as acked
      from public.tcgcsv_ingest_failed_groups
  ),
  numbered as (
    select fg.*,
           row_number() over (order by acked, last_attempt_at desc) as rn
      from fg
  )
  select count(*) filter (where not acked),
         count(*) filter (where acked),
         coalesce(
           jsonb_agg(jsonb_build_object(
             'group_id', group_id, 'name', name,
             'attempts', attempts, 'last_error', left(last_error, 200),
             'acknowledged', acked))
             filter (where rn <= 10),
           '[]'::jsonb)
    into v_failed_groups, v_failed_groups_acked, v_failed_groups_sample
    from numbered;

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
  -- 20261107000000 (day-8 rebase): outlier_count excludes launch week by
  -- TODAY's phase, so on day 8 every unrefreshed, unreviewed launch-week
  -- outlier re-enters it at once and would trip outlier_growth — the
  -- once-per-release alarm gate 8.1 exists to stop. Those rows were in
  -- yesterday's outliers_launch_week, not its outlier_count: returned from
  -- launch week since the previous digest — not growth. Rebase yesterday's
  -- count by them before the growth check. The outlier_growth detail
  -- therefore prints the REBASED previous value; outliers_left_launch_week
  -- reports the amount (0 when nothing was rebased).
  if v_prev_outliers is not null then
    v_prev_outliers := v_prev_outliers + v_outliers_left_launch_week;
  else
    v_outliers_left_launch_week := 0;
  end if;
  -- 20261109000000 (condition-gap rebase): likely_cause depends on TCGplayer
  -- detail that the nightly catalog sync rewrites (rule F requires a
  -- self-consistent finish baseline), so an unreviewed condition-gap row can
  -- drop out of the class overnight and re-enter outlier_count without being
  -- a new outlier. Same treatment as the day-8 rebase above: rebase
  -- yesterday's count by the rows that left the class since that digest
  -- (exact: keyed on yesterday's outliers_condition_gap_keys). One-directional
  -- like the launch-week rebase -- a row ENTERING the class can only lower
  -- today's count, i.e. mask growth, never fake it.
  if v_prev_outliers is not null then
    v_prev_outliers := v_prev_outliers + v_outliers_left_condition_gap;
  else
    v_outliers_left_condition_gap := 0;
  end if;
  v_prev_stale_pct := (v_prev ->> 'stale_ratio_pct')::numeric;

  -- Series group taxonomy (20261045000000): series values in the catalog that
  -- have no pokemon_series_group row. Queries the underlying tables directly
  -- (same pattern as every other digest collect query — not the operator view,
  -- which has an is_operator() gate that would be redundant inside a DEFINER
  -- function but is confusing to read). The sample is the 5 most-recently-
  -- released series so the operator sees the ones most likely to be new eras.
  with unclassified as (
    select s.series, s.sort_newest,
           row_number() over (order by s.sort_newest desc nulls last, s.series) as rn
      from public.pokemon_series_summary s
      left join public.pokemon_series_group g on g.series = s.series
     where g.series is null
  )
  select count(*),
         coalesce(
           jsonb_agg(series order by rn)
             filter (where rn <= 5),
           '[]'::jsonb)
    into v_unclassified_series, v_unclassified_series_sample
    from unclassified;

  -- Suspicious release dates (20261045000000, query fixed 20261046000000):
  -- card sets whose set_release_date is within 3 days of today, whose first
  -- catalog row is >30 days old, and which have no set_release_date_override
  -- pin — the tcgcsv rolling-date clobber signature (20261024000000).
  -- FIX: the 20261045000000 version wrote
  --   SELECT DISTINCT pci.card_set, row_number() OVER (...)
  -- which evaluates row_number() before DISTINCT, so each card row gets a
  -- unique rn and DISTINCT never deduplicates by card_set. The count of 93
  -- was rows, not distinct sets; the sample showed one set name 5 times.
  -- Fix: deduplicate in a first CTE, then apply row_number() in a second.
  with suspicious as (
    select distinct pci.card_set
      from public.pokemon_card_images pci
     where pci.set_release_date >= current_date - 3
       -- 20261076000000: upper bound. Without it any future-dated PRESALE set
       -- first seen >30 days ago tripped this (ME06: Delta Reign, dated
       -- 2026-11-06, first seen 2026-08-22, fired daily from 2026-10-03). The
       -- clobber signature is a date pinned to ~today, never months ahead.
       and pci.set_release_date <= current_date + 3
       and not exists (
             select 1 from public.set_release_date_override o
              where o.card_set = pci.card_set
           )
       and (
             select min(pci2.created_at)
               from public.pokemon_card_images pci2
              where pci2.card_set = pci.card_set
           ) < current_date - 30
  ),
  ranked as (
    select card_set, row_number() over (order by card_set) as rn
      from suspicious
  )
  select count(*),
         coalesce(
           jsonb_agg(card_set order by rn)
             filter (where rn <= 5),
           '[]'::jsonb)
    into v_suspicious_release_dates, v_suspicious_release_dates_sample
    from ranked;

  -- PriceCharting calls, yesterday's full UTC day (20261076000000). NULL when
  -- no budget row exists for that day (no PriceCharting call was made).
  select b.calls_used, b.daily_cap
    into v_pc_calls_24h, v_pc_daily_cap
    from public.pricecharting_api_budget b
   where b.day_utc = current_date - 1;

  -- Sold queue: READY rows (unleased or lease expired — same predicate the
  -- CLAUDE.md starvation check uses) per priority, with the oldest ready age.
  -- Keys are the priority as text (jsonb object keys must be text).
  select coalesce(
           jsonb_object_agg(
             q.priority::text,
             jsonb_build_object(
               'ready', q.ready,
               'oldest_age_hours', q.oldest_age_hours)
             order by q.priority desc),
           '{}'::jsonb)
    into v_sold_queue_ready_by_priority
    from (
      select priority,
             count(*) as ready,
             round(extract(epoch from now() - min(enqueued_at)) / 3600.0, 1)
               as oldest_age_hours
        from public.market_sold_finish_queue
       where lease_until is null or lease_until < now()
       group by priority
    ) q;

  -- Per-source sold snapshot writes (20261085000000). A sold source can stop
  -- answering without any error: PokemonPriceTracker dropped ungraded sales on
  -- 2026-10-14, its extractor read the new shape as "no sales", the chain fell
  -- through to the next leg, and nothing alarmed for six weeks. A source that
  -- wrote >= 35 snapshot rows in the 7 days BEFORE the last 48 h (~5/day) and
  -- none IN the last 48 h is flagged. market_sold_comp_snapshots is written
  -- only on a value change, so a healthy source's count is a change rate; 48 h
  -- of zero after a week at that rate is a stop, not variance (backtested on
  -- prod 2026-07-01..2026-11-30: the only hits are pokemonpricetracker,
  -- 2026-10-17..10-22). NULL sources are skipped — the worker never writes one.
  with w as (
    select s.source,
           count(*) filter (where s.ingested_at >  now() - interval '48 hours') as last_48h,
           count(*) filter (where s.ingested_at <= now() - interval '48 hours') as prior_7d
      from public.market_sold_comp_snapshots s
     where s.source is not null
       and s.ingested_at > now() - interval '48 hours' - interval '7 days'
     group by s.source
  )
  select coalesce(jsonb_object_agg(w.source,
                    jsonb_build_object('last_48h', w.last_48h, 'prior_7d', w.prior_7d)),
                  '{}'::jsonb),
         count(*) filter (where w.prior_7d >= 35 and w.last_48h = 0),
         string_agg(format('%s (%s in the prior 7d)', w.source, w.prior_7d), ', '
                    order by w.source)
           filter (where w.prior_7d >= 35 and w.last_48h = 0)
    into v_sold_snapshots_by_source, v_sold_sources_silent, v_sold_sources_silent_list
    from w;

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

  -- ~36 poll ticks with no qty_delta. The poll reserves a 60% revisit budget
  -- (20260916000000) precisely so this stays non-zero; if it trips, check that
  -- market_observed_qty_poll_targets() is still returning listings it has seen
  -- BEFORE, not just first looks.
  if v_qty_delta_newest is not null
     and v_qty_delta_newest < now() - interval '3 days' then
    v_issues := v_issues || jsonb_build_object(
      'severity', 'warn', 'code', 'qty_delta_stalled',
      'detail', format('newest qty_delta observed sale is %s days old (~%s poll ticks with no ground truth) — check market_observed_qty_poll_targets() revisit budget and eBay getItem auth; the 30d count (%s) can coast for weeks before moat_stalled fires',
                       v_qty_delta_stale_days,
                       floor(v_qty_delta_stale_days * 12)::int,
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

  -- A raw net.http_post cron is silently un-monitored and on a 5 s timeout.
  -- Structural, not transient: it stays true until the job is rewritten, so
  -- it is a WARN that should normally read zero.
  if v_raw_http_crons > 0 then
    v_issues := v_issues || jsonb_build_object(
      'severity', 'warn', 'code', 'cron_raw_http_post',
      'detail', format('%s cron job(s) call net.http_post directly instead of private.cron_post — those inherit pg_net''s 5000 ms default timeout (cron_post uses 150000) and never record failures in cron_http_errors, so they report success while timing out; see metrics.cron_raw_http_post_sample',
                       v_raw_http_crons));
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
      'detail', format('%s UNacknowledged tcgcsv groups failed closed (fetch/shape/plausibility) — those sets are on stale prices; acknowledge a known-benign group in the admin failed-groups panel to quiet it (the ack expires if the error changes); see metrics.catalog_failed_groups_sample',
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

  -- Series taxonomy gap (20261045000000): new mainline era arrived unmapped.
  -- Resolution: INSERT a row into pokemon_series_group for each series in
  -- metrics.unclassified_series_sample.
  if v_unclassified_series > 0 then
    v_issues := v_issues || jsonb_build_object(
      'severity', 'warn', 'code', 'unclassified_series',
      'detail', format('%s series value(s) in the catalog have no pokemon_series_group row — they fall back to the Promos & specials dropdown under their raw name; a new mainline era needs a curated row INSERTed. See metrics.unclassified_series_sample',
                       v_unclassified_series));
  end if;

  -- Suspicious release date (20261045000000, query fixed 20261046000000):
  -- old set gained a near-today set_release_date with no override pin —
  -- tcgcsv rolling-date clobber. Resolution: INSERT the card_set into
  -- set_release_date_override with its real date; the trigger handles the
  -- backfill on the next ingest write.
  if v_suspicious_release_dates > 0 then
    v_issues := v_issues || jsonb_build_object(
      'severity', 'warn', 'code', 'suspicious_release_dates',
      'detail', format('%s card set(s) have a set_release_date within 3 days of today but first appeared in the catalog >30 days ago, and have no set_release_date_override pin — tcgcsv rolling-date clobber signature (20261024000000). INSERT the card_set into set_release_date_override with its real date. See metrics.suspicious_release_date_sets',
                       v_suspicious_release_dates));
  end if;

  -- Silent sold source (20261085000000): a change detector, not a level alarm.
  -- It fires while the prior 7-day window still holds >= 35 rows, i.e. for
  -- about a week after a source stops, then clears on its own even if the
  -- source stays dead — act on the first one.
  if v_sold_sources_silent > 0 then
    v_issues := v_issues || jsonb_build_object(
      'severity', 'warn', 'code', 'sold_source_silent',
      'detail', format('%s sold source(s) wrote zero market_sold_comp_snapshots rows in the last 48h after a steady rate the 7 days before: %s — the source likely stopped answering without erroring (check the vendor API/changelog, its budget, and the queue worker logs); see metrics.sold_snapshots_by_source',
                       v_sold_sources_silent, v_sold_sources_silent_list));
  end if;

  -- ----- record ---------------------------------------------------------------
  select eligible_cards, bin_fresh_cards, coverage_pct
    into v_deal_eligible, v_deal_fresh, v_deal_coverage_pct
    from public.admin_deal_coverage;

  -- Sealed catalog membership count (canonical view). A sharp drop signals
  -- tcgcsv emitting a non-null rarity on sealed products, which the membership
  -- predicate treats as "a card" and silently drops from every sealed surface.
  select count(*) into v_sealed_total
    from public.pokemon_sealed_products_browse;
  v_prev_sealed_total := (v_prev ->> 'sealed_products_total')::int;

  -- Priced-stale (>21 d) sold comps split BY SOURCE.
  select coalesce(jsonb_object_agg(source, priced_stale_21d), '{}'::jsonb)
    into v_priced_stale_by_source
    from public.admin_sold_source_summary;

  -- Sealed membership drop: self-calibrating vs the prior digest (no magic floor).
  if v_prev_sealed_total is not null
     and v_prev_sealed_total > 0
     and v_sealed_total < v_prev_sealed_total * 0.9 then
    v_issues := v_issues || jsonb_build_object(
      'severity', 'warn', 'code', 'sealed_count_drop',
      'detail', format('sealed products %s -> %s (>10%% drop vs prior digest; check tcgcsv rarity nulls)',
                       v_prev_sealed_total, v_sealed_total));
  end if;

  -- Deal coverage floor (20261012000000): coverage plateaued ~64% by 2026-08-19,
  -- so a 55 floor sits ~9 pts under steady state — catches the deal crawl
  -- stalling or the eligible set ballooning without false-firing on variance.
  if v_deal_coverage_pct is not null and v_deal_coverage_pct < 55 then
    v_issues := v_issues || jsonb_build_object(
      'severity', 'warn', 'code', 'deal_coverage_low',
      'detail', format('deal BIN coverage %s%% of %s eligible cards (%s BIN-fresh) — below the 55%% floor; the market-comps-deal-refresh crawl may be stalled or the eligible set grew faster than it drains',
                       v_deal_coverage_pct, v_deal_eligible, v_deal_fresh));
  end if;

  v_metrics := jsonb_build_object(
    'runs_24h',          v_runs_24h,
    'processed_24h',     v_processed_24h,
    'errors_24h',        v_errors_24h,
    'qty_delta_30d',     v_qty_delta_30d,
    'qty_delta_newest_at', v_qty_delta_newest,
    'qty_delta_stale_days', v_qty_delta_stale_days,
    'reindex_jobs_total', v_reindex_total,
    'reindex_jobs_active', v_reindex_active,
    'cron_raw_http_post', v_raw_http_crons,
    'cron_raw_http_post_sample', v_raw_http_sample,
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
    'ppt_cap',           v_ppt_cap,
    'deal_eligible_cards',  v_deal_eligible,
    'deal_bin_fresh_cards', v_deal_fresh,
    'deal_coverage_pct',    v_deal_coverage_pct
  );
  v_metrics := v_metrics || jsonb_build_object(
    'sealed_products_total', v_sealed_total,
    'sold_priced_stale_by_source', v_priced_stale_by_source,
    'catalog_failed_groups_acknowledged', v_failed_groups_acked,
    'unclassified_series_count', v_unclassified_series,
    'unclassified_series_sample', v_unclassified_series_sample,
    'suspicious_release_date_count', v_suspicious_release_dates,
    'suspicious_release_date_sets', v_suspicious_release_dates_sample);
  v_metrics := v_metrics || jsonb_build_object(
    'pricecharting_calls_24h', v_pc_calls_24h,
    'pricecharting_daily_cap', v_pc_daily_cap,
    'sold_queue_ready_by_priority', v_sold_queue_ready_by_priority);
  v_metrics := v_metrics || jsonb_build_object(
    'sold_snapshots_by_source', v_sold_snapshots_by_source);
  v_metrics := v_metrics || jsonb_build_object(
    'observed_sales_ge20_24h', v_obs_ge20_sales_24h,
    'observed_cards_ge20_24h', v_obs_ge20_cards_24h,
    'observed_cards_ge20_30d', v_obs_ge20_cards_30d);
  v_metrics := v_metrics || jsonb_build_object(
    'outliers_launch_week', v_outliers_launch_week,
    'guard_rejections_24h_launch_week', v_guard_rejections_24h_launch_week,
    'outliers_left_launch_week', v_outliers_left_launch_week);
  v_metrics := v_metrics || jsonb_build_object(
    'outliers_condition_gap', v_outliers_condition_gap,
    'outliers_left_condition_gap', v_outliers_left_condition_gap,
    'outliers_condition_gap_keys', v_outliers_condition_gap_keys);
  v_metrics := v_metrics || jsonb_build_object(
    'observed_sales_flagged_24h', v_obs_flagged_sales_24h,
    'observed_sales_flagged_30d', v_obs_flagged_sales_30d,
    'guard_rejections_24h_identity', v_guard_rejections_24h_identity);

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

-- Invariant #9: re-assert the cron-only execute posture on the digest.
revoke execute on function public.run_data_health_digest(boolean)
  from public, anon, authenticated;
