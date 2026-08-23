-- 20261020000000_deal_finder_low_value_threshold_fn.sql
--
-- Restore the sub-99c low-value floor in market_deal_finder to the canonical
-- function, fixing an invariant-#3 regression.
--
-- 20260930000000 consolidated the low-value threshold into
-- public.low_value_price_threshold_cents() and routed every live SQL site
-- through it, including that migration's market_deal_finder recreate.
-- 20261008000000 later recreated market_deal_finder to add the
-- market_listing_qty_ended "confirmed-ended" exclusion, but reintroduced a bare
-- `and s.average_price_cents >= 99` on the sold-comp floor instead of calling
-- the function -- a regression of invariant #3 ("do not write a bare 99 into a
-- new migration").
--
-- This recreate is BEHAVIOR-NEUTRAL today (the function returns 99). It is
-- byte-identical to 20261008000000's market_deal_finder definition except the
-- single floor line, which now calls public.low_value_price_threshold_cents(),
-- and its comment. No grant change is needed: the function is already granted
-- to anon (20260930000000) precisely because market_deal_finder is
-- anon-readable.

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
