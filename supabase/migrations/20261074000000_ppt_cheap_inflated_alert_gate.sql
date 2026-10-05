-- 20261074000000_ppt_cheap_inflated_alert_gate.sql
--
-- DATA_AUDIT_FIX_PLAN.md PR 2, leg 3 of 3: a cheap-inflated PokemonPriceTracker
-- comp must never fire a sold_above / sold_below alert.
--
-- Diagnosis (2026-09-28): PPT's ungraded `averagePrice` is a mean that graded
-- and pricier same-name printings leak into. On a sub-$50 card a handful of
-- those moves the mean a long way, and the bias is PRICE-driven, not
-- sample-driven (more sales read worse, not better). Operator decision, same
-- date: a PPT comp is "cheap-inflated" when its per-finish TCG baseline is
-- > 0 and < 5000 cents AND comp / baseline > 2.0 (strict both ways; no
-- baseline -> no judgment). The other two legs are frontend/Edge: the comp
-- reads "under review" at any sample size, and the portfolio blend caps it at
-- the TCG price (listing-admin/src/soldCompSource.ts, usePortfolioValuation.ts,
-- supabase/functions/portfolio-snapshot/).
--
-- 1. public.ppt_cheap_inflated(source, comp_cents, baseline_cents) -- the ONE
--    SQL definition of the rule and its two constants. SYNC CONTRACT with
--    PPT_CHEAP_LINE_CENTS / PPT_CHEAP_MAX_RATIO + pptCheapInflated() in
--    listing-admin/src/soldCompSource.ts and
--    supabase/functions/_shared/listing/ppt_cheap_inflated.ts.
--    IMMUTABLE + SECURITY INVOKER, reads no data: invariant #9 does not apply
--    (same posture as low_value_price_threshold_cents(), 20260930000000), and
--    it is granted to anon/authenticated so a future anon-readable view can
--    call it.
--
-- 2. due_sold_threshold_alerts() restated. Byte-identical to 20261050000000
--    (the latest definition) except ONE added predicate:
--      and not public.ppt_cheap_inflated(msc.source, msc.average_price_cents,
--            public.tcgplayer_primary_price_cents(c.tcgplayer_prices_by_finish,
--              c.tcgplayer_price_cents, a.card_type::text))
--    The baseline is the per-finish primary TCG price (market ?? low ?? direct,
--    Normal falling back to the legacy scalar) -- the same figure the portfolio
--    blend and market_deal_finder's `tcg_market_cents` use. NO card-level
--    fallback for other finishes: a finish TCGplayer does not price has no
--    baseline, so the rule does not fire (operator: "no baseline -> no
--    judgment"). The RETURNS TABLE shape is unchanged, so `create or replace`
--    is sufficient and the service_role grant survives (re-asserted anyway).
--
-- Deliberately NOT changed: the write guard (ppt_sold_guard.ts still stores
-- these comps), sold_comp_ratio_ok() / admin_sold_comp_outliers (the 2-4x
-- band is inside that ratio -- the display flag is a documented read-time
-- divergence, like the well-sampled carve-out), and market_deal_finder (since
-- 20261073000000 a deal must already be >= 20% under the TCG market too, which
-- a comp > 2x TCG cannot make easier).
--
-- Measured on prod 2026-09-28 before writing (read-only): see the PR 2 entry in
-- docs/COMPLETED_FEATURES.md for the flagged-comp and affected-alert counts.

-- ----- 1. The rule ------------------------------------------------------------

create or replace function public.ppt_cheap_inflated(
  p_source text,
  p_comp_cents integer,
  p_baseline_cents integer
)
returns boolean
language sql
immutable
parallel safe
as $fn$
  -- 5000 = PPT_CHEAP_LINE_CENTS, 2 = PPT_CHEAP_MAX_RATIO (TS copies above).
  -- Multiplied rather than divided so "exactly 2.0x" is integer-exact, the
  -- same form the TS copies use. coalesce: a NULL input is "no judgment".
  select coalesce(
    p_source in ('pokemonpricetracker', 'pokemonpricetracker_history')
    and p_baseline_cents > 0
    and p_baseline_cents < 5000
    and p_comp_cents::numeric > 2 * p_baseline_cents::numeric,
    false
  );
$fn$;

comment on function public.ppt_cheap_inflated(text, integer, integer) is
  'True when a PokemonPriceTracker comp (pokemonpricetracker / _history) sits more '
  'than 2x a TCG baseline that is > 0 and under 5000 cents -- PPT''s ungraded mean '
  'reads high on cheap cards (graded / pricier printings leak in). NULL-safe: any '
  'missing input returns false. Mirrors pptCheapInflated() in '
  'listing-admin/src/soldCompSource.ts and supabase/functions/_shared/listing/'
  'ppt_cheap_inflated.ts -- keep all three in sync. Gates due_sold_threshold_alerts().';

grant execute on function public.ppt_cheap_inflated(text, integer, integer)
  to anon, authenticated, service_role;

-- ----- 2. due_sold_threshold_alerts(): exclude cheap-inflated PPT comps --------

create or replace function public.due_sold_threshold_alerts()
returns table (
  alert_id uuid,
  user_id uuid,
  pokemon_card_image_id uuid,
  card_type public.market_rss_card_type,
  alert_kind text,
  threshold_cents int,
  card_name text,
  average_price_cents int,
  sample_size int,
  source text
)
language sql
stable
as $$
  select
    a.id,
    a.user_id,
    a.pokemon_card_image_id,
    a.card_type,
    a.alert_kind,
    a.threshold_cents,
    c.name,
    msc.average_price_cents,
    msc.sample_size,
    msc.source
  from public.alert_subscriptions a
  join public.market_sold_comps msc
    on msc.pokemon_card_image_id = a.pokemon_card_image_id
   and msc.card_type = a.card_type
  join public.pokemon_card_images c
    on c.id = a.pokemon_card_image_id
  where msc.average_price_cents is not null
    -- `is distinct from 0` (was `> 0`, 20261050000000) — see the deal-finder
    -- note above: NULL means "no count from this source", not "no sales".
    and msc.sample_size is distinct from 0
    -- Only real sold sources — an asking-price estimate must never trigger a
    -- "sold" alert. Mirrors REAL_SOLD_SOURCES in soldCompSource.ts (20261021000000).
    and public.is_real_sold_source(msc.source)
    -- Nor a cheap-inflated PPT comp (20261074000000): TCG under $50 and the
    -- comp over 2x it. Per-finish baseline, no card-level fallback.
    and not public.ppt_cheap_inflated(
      msc.source,
      msc.average_price_cents,
      public.tcgplayer_primary_price_cents(
        c.tcgplayer_prices_by_finish, c.tcgplayer_price_cents, a.card_type::text
      )
    )
    and (
      (a.alert_kind = 'sold_above' and msc.average_price_cents >= a.threshold_cents)
      or (a.alert_kind = 'sold_below' and msc.average_price_cents <= a.threshold_cents)
    )
    and (a.last_triggered_at is null or a.last_triggered_at < now() - interval '24 hours')
    and exists (
      select 1 from public.market_sold_comp_snapshots s
      where s.pokemon_card_image_id = a.pokemon_card_image_id
        and s.card_type = a.card_type
        and s.ingested_at > coalesce(a.last_triggered_at, a.created_at)
    );
$$;

grant execute on function public.due_sold_threshold_alerts() to service_role;
