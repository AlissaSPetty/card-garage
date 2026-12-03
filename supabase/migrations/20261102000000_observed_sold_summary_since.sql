-- New-release price discovery, PR 5 (plan: docs/NEW_RELEASE_PRICE_DISCOVERY_PLAN.md,
-- "B.2 Observed-sales comps").
--
-- market_observed_sold_summary_since(card, finish, since): the observed-sales
-- summary for ONE (card, finish), aggregated over
--   observed_at > greatest(p_since, now() - interval '90 days').
--
-- Why. The sold queue worker's observed leg (tryObservedSoldFallback() in
-- _shared/listing/market_sold_comps_ingest_card.ts) reads the 90-day view
-- market_observed_sold_summary. A launch-week sale (week-1 sales run 2-5x the
-- settled price) stays inside that 90-day median until day 97. From day 8 to
-- day 97 the worker now calls this function with p_since = release_date + 8 days
-- (observedSummaryCut() in _shared/listing/price_discovery.ts) and uses the
-- post-launch-week summary whenever it meets the leg's existing acceptance bar.
-- Otherwise it falls back to the view, launch week included, and flags the fetch
-- result raw.launch_week_included.
--
-- The column list, types and aggregation are copied VERBATIM from the latest
-- definition of the view (20261008000000_user_confirmed_sold.sql). Only the
-- window predicate and the card/finish parameters differ. The view itself is
-- NOT modified. Keep the two in step: a future restate of the view must restate
-- this function too (an integration test,
-- __tests__/integration/observedLaunchWeek.integration.test.ts, compares them on
-- identical data).
--
-- Posture: SECURITY INVOKER + stable. It reads market_observed_sales, which the
-- service_role worker already reads. It is a worker helper, not an API, so
-- EXECUTE is revoked from public/anon/authenticated and granted to service_role
-- only (the invariant #9 posture, applied to an invoker function anyway).
--
-- Returns zero rows when the card/finish has no event in the window, the same
-- as the view (a GROUP BY over no rows), so the caller's "no row" handling is
-- unchanged. p_since NULL degrades to the plain 90-day window.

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
  group by pokemon_card_image_id, card_type;
$fn$;

comment on function public.market_observed_sold_summary_since(uuid, public.market_rss_card_type, timestamptz) is
  'Observed-sales summary for one (card, finish) over observed_at > greatest(p_since, '
  'now() - 90 days). Same columns and aggregation as the market_observed_sold_summary '
  'view (20261008000000); restate both together. The sold queue worker calls it with '
  'p_since = release_date + 8 days to drop launch-week sales (observedSummaryCut() in '
  '_shared/listing/price_discovery.ts). Worker helper: service_role only. '
  'See 20261102000000.';

revoke execute on function public.market_observed_sold_summary_since(uuid, public.market_rss_card_type, timestamptz)
  from public, anon, authenticated;
grant execute on function public.market_observed_sold_summary_since(uuid, public.market_rss_card_type, timestamptz)
  to service_role;
