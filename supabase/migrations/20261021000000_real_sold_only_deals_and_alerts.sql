-- 20261021000000_real_sold_only_deals_and_alerts.sql
--
-- Trust fix: stop presenting eBay ASKING prices as SOLD prices on the two
-- surfaces that read market_sold_comps without a source filter — the deal
-- finder and the sold-threshold alert evaluator.
--
-- Background: `browse_estimate` is the 25th-percentile of active *asking*
-- listings (market_comps_ingest_card.ts), written into market_sold_comps with a
-- positive sample_size (a count of LISTINGS, not sales). It is the majority
-- primary source catalog-wide (~78.8% of sitemap-emitted cards, measured
-- 2026-07-30). The browse surfaces (tiles, card detail, public JSON-LD) already
-- label it "Asking"; these two did not, so:
--   * market_deal_finder measured a "deal" against an asking baseline and
--     DealCard rendered "comp from N sales" (N = a listing count), and
--   * due_sold_threshold_alerts() fired sold_above/sold_below on asking values,
--     and the alert email asserted "recent eBay sold average (N sales)".
--
-- Operator decision (2026-08-23): BOTH surfaces are restricted to REAL sold
-- sources — a deal must be under a real sold price, and a "sold" alert must fire
-- only on a real sold price. This is the strict path (chosen over "keep + label
-- as asking"); it can shrink /deals and silence sold alerts on asking-only
-- cards, which is the intended, honest behavior for a buy recommendation / a
-- notification that literally says "sold".
--
-- ONE canonical predicate: public.is_real_sold_source(text). It MUST stay in
-- sync with the TS mirror REAL_SOLD_SOURCES / isRealSoldSource() in
-- listing-admin/src/soldCompSource.ts (same finish-tri-sync discipline as
-- invariant #4 — the frontend un-dim carve-out reads the same set). Sources
-- whose sample counts real SOLD transactions: PPT (live + history), our own
-- qty-delta / user-confirmed observed rows, and the dead legacy real-sold APIs.
-- browse_estimate (asking), legacy (unknown), and NULL are all excluded.
--
-- Deliberately NOT changed: market_comps_next_deal_cards() and
-- admin_deal_coverage stay source-agnostic supersets — the deal CRAWL must keep
-- BIN listings fresh for every priced-comp card, because a card's comp source
-- can improve to real-sold later (the coverage-throughput work is actively
-- moving cards off browse_estimate); coverage measures crawl reach, not the
-- displayed deal count.

-- ----- 1. Canonical real-sold-source predicate -------------------------------

create or replace function public.is_real_sold_source(p_source text)
returns boolean
language sql
immutable
as $$
  -- Keep in sync with REAL_SOLD_SOURCES in listing-admin/src/soldCompSource.ts.
  select coalesce(
    p_source = any (array[
      'pokemonpricetracker',
      'pokemonpricetracker_history',
      'observed',
      'finding_api',
      'marketplace_insights'
    ]),
    false
  );
$$;

comment on function public.is_real_sold_source(text) is
  'True when a market_sold_comps.source is a REAL sold source (PPT/observed/legacy real-sold APIs), not the browse_estimate asking-price estimate, legacy, or NULL. Mirrors REAL_SOLD_SOURCES in soldCompSource.ts. Gates market_deal_finder and due_sold_threshold_alerts() so asking prices are never shown/notified as sold.';

-- Anon needs EXECUTE: market_deal_finder is security_invoker + anon-readable, so
-- the predicate is evaluated as the querying role (same reason
-- low_value_price_threshold_cents() is granted to anon). Not SECURITY DEFINER,
-- so invariant #9's revoke does not apply.
grant execute on function public.is_real_sold_source(text) to anon, authenticated, service_role;

-- ----- 2. market_deal_finder: real sold baseline only ------------------------
-- Byte-identical to 20261020000000's definition plus the single
-- is_real_sold_source(s.source) predicate. `create or replace view` preserves
-- the existing anon+authenticated grants.

create or replace view public.market_deal_finder
with (security_invoker = true)
as
select
  r.pokemon_card_image_id,
  r.card_type,
  pci.name,
  pci.card_set,
  pci.card_number,
  pci.series,
  pci.rarity,
  pci.image_url,
  pci.tcgplayer_price_cents,
  r.average_price_cents          as bin_price_cents,
  r.listing_url                  as bin_listing_url,
  r.ebay_item_id                 as bin_ebay_item_id,
  r.updated_at                   as bin_updated_at,
  s.average_price_cents          as sold_avg_cents,
  s.sample_size                  as sold_sample_size,
  s.source                       as sold_source,
  coalesce(s.last_checked_at, s.updated_at) as sold_checked_at,
  s.average_price_cents - r.average_price_cents as savings_cents,
  round(
    (1 - (r.average_price_cents::numeric / s.average_price_cents)) * 100
  )::int as discount_pct
from public.market_rss_cards r
join public.market_sold_comps s
  on s.pokemon_card_image_id = r.pokemon_card_image_id
 and s.card_type = r.card_type
join public.pokemon_card_images pci
  on pci.id = r.pokemon_card_image_id
where r.pokemon_card_image_id is not null
  and r.average_price_cents is not null
  and r.average_price_cents > 0
  and r.listing_url is not null
  and r.updated_at >= now() - public.deal_finder_max_bin_age()
  -- Confirmed-ended listings drop off immediately (qty poll 404/410 or a user
  -- "Mark sold"). No-op when r.ebay_item_id is null (nothing to match on).
  and not exists (
    select 1 from public.market_listing_qty_ended e
    where e.ebay_item_id = r.ebay_item_id
  )
  -- A sold comp with no observed sales is a placeholder, not a baseline.
  and s.sample_size > 0
  and s.average_price_cents is not null
  -- A "deal" must be under a REAL sold price, never an asking-price estimate.
  -- browse_estimate is a P25 of active ASKING listings; measuring a discount
  -- against it presents an asking baseline as a sold one. Mirrors
  -- REAL_SOLD_SOURCES in soldCompSource.ts (20261021000000).
  and public.is_real_sold_source(s.source)
  -- Sub-$0.99 comps are bulk "pick-a-card" pricing, not a real baseline.
  -- Canonical threshold via public.low_value_price_threshold_cents()
  -- (mirrors low_value_guard.ts / admin_sold_comp_outliers).
  and s.average_price_cents >= public.low_value_price_threshold_cents()
  -- Don't build a buy recommendation on a comp we'd flag as bad data
  -- elsewhere (same guard admin_sold_comp_outliers uses).
  and public.sold_comp_ratio_ok(s.average_price_cents, pci.tcgplayer_price_cents)
  -- The deal band. Upper bound 0.80 = at least 20% under comp.
  -- Lower bound 0.25 is a bad-data floor, NOT conservatism: a BIN at <25% of
  -- the sold average is nearly always a damaged copy, a proxy/lot listing, or
  -- a mismatched title — surfacing those as "great deals" would be the fastest
  -- way to lose a user's trust.
  and (r.average_price_cents::numeric / s.average_price_cents) between 0.25 and 0.80;

-- ----- 3. due_sold_threshold_alerts(): real sold values only -----------------
-- 20260710000000's definition plus (a) the is_real_sold_source(msc.source)
-- predicate and (b) a new `source` return column. A sold_above/sold_below alert
-- fires only when a REAL sold comp crosses the threshold — never a browse_estimate
-- asking value; cards whose only signal is browse_estimate no longer fire a
-- "sold" alert (intended). The returned `source` lets the alert email name the
-- provenance precisely — "recent eBay sold average" for our own observed / the
-- legacy real-sold APIs vs. "recent sold average … via PokemonPriceTracker" for
-- the third-party aggregate — mirroring soldMetaDescriptionPhrase()'s honesty
-- (alert_email.ts soldLine()). The dispatcher casts the RPC rows straight to
-- DueSoldAlert[], so the new column flows through with no dispatcher change.

-- DROP first: adding the `source` OUT column changes the RETURNS TABLE row type,
-- which `create or replace function` cannot do ("cannot change return type of
-- existing function") — the 9-column version from 20260710000000 exists on prod
-- and on every fresh replay. No CASCADE: nothing in SQL depends on this function
-- (the dispatcher calls it over /rpc), so a future dependency should fail loudly.
-- The drop discards the function's grants; the create restores the default
-- posture (PUBLIC execute — it is SECURITY INVOKER, so RLS applies as the
-- caller) and the trailing grant below re-adds service_role, matching
-- 20260710000000. Deliberately NOT revoked from public/anon/authenticated:
-- invariant #9 covers SECURITY DEFINER functions, and revoking here would be a
-- posture change this trust fix has no business making.
drop function if exists public.due_sold_threshold_alerts();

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
    and msc.sample_size > 0
    -- Only real sold sources — an asking-price estimate must never trigger a
    -- "sold" alert. Mirrors REAL_SOLD_SOURCES in soldCompSource.ts (20261021000000).
    and public.is_real_sold_source(msc.source)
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
