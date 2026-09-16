-- 20261051000000_pricecharting_deals_ratio_exemption.sql
--
-- Exempt PriceCharting comps from the sold_comp_ratio_ok() gate in
-- market_deal_finder (operator decision, 2026-09-09).
--
-- BACKGROUND
-- sold_comp_ratio_ok() accepts comps in [0.25, 4.0] × TCGplayer market price.
-- That band is the right guard for PPT and Browse values, which should broadly
-- track TCGplayer. PriceCharting is structurally different: it is a vintage-
-- focused aggregator of eBay-sold + auction-house data, and for exactly the
-- cards it covers best — raw Shining Charizard, Skyridge crystals, staff /
-- prerelease / Worlds promos — the ungraded market sits BELOW TCGplayer because
-- TCGplayer's price reflects graded/high-end demand while PriceCharting's
-- loose-price is raw-card average. The ratio gate would reject these as
-- outliers (measured: Shining Charizard raw $1,368 PC vs TCG $6,166 = 0.22×),
-- which is the opposite of the correct call.
--
-- This was the explicitly-noted open follow-on from the PriceCharting build
-- (docs/decisions/PRICECHARTING_FEASIBILITY_SPIKE.md §open-follow-on).
--
-- WHAT CHANGES
-- market_deal_finder: the ratio predicate becomes
--   s.source = 'pricecharting' OR sold_comp_ratio_ok(...)
-- so any PriceCharting comp passes regardless of ratio. Every other deal gate
-- still applies — BIN freshness, comp freshness, sample_size is distinct from 0,
-- is_real_sold_source, the [0.25, 0.80] BIN/comp deal band, and the low-value
-- floor — so the only relaxation is the TCGplayer-anchored ratio bound.
--
-- WHAT DOES NOT CHANGE
-- sold_comp_ratio_ok() itself is untouched. The READ-time plausibility flag
-- (frontend soldCompFlagged() / admin_sold_comp_outliers) is a SEPARATE
-- mechanism and is intentionally NOT bypassed: a PriceCharting comp far from
-- TCGplayer still renders dimmed as "under review" on the grid and card detail.
-- The exemption here is purely about deal eligibility, not display trust.
-- admin_deal_coverage does not apply sold_comp_ratio_ok (deliberate superset) —
-- no change needed there.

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
  b.bin_cents                    as bin_price_cents,
  r.listing_url                  as bin_listing_url,
  r.ebay_item_id                 as bin_ebay_item_id,
  r.updated_at                   as bin_updated_at,
  s.average_price_cents          as sold_avg_cents,
  s.sample_size                  as sold_sample_size,
  s.source                       as sold_source,
  coalesce(s.last_checked_at, s.updated_at) as sold_checked_at,
  s.average_price_cents - b.bin_cents as savings_cents,
  round(
    (1 - (b.bin_cents::numeric / s.average_price_cents)) * 100
  )::int as discount_pct
from public.market_rss_cards r
join public.market_sold_comps s
  on s.pokemon_card_image_id = r.pokemon_card_image_id
 and s.card_type = r.card_type
join public.pokemon_card_images pci
  on pci.id = r.pokemon_card_image_id
cross join lateral (
  select coalesce((r.price_cents_history ->> -1)::int, r.average_price_cents) as bin_cents
) b
where r.pokemon_card_image_id is not null
  and r.average_price_cents is not null
  and r.average_price_cents > 0
  and b.bin_cents is not null
  and b.bin_cents > 0
  and r.listing_url is not null
  and r.updated_at >= now() - public.deal_finder_max_bin_age()
  and not exists (
    select 1 from public.market_listing_qty_ended e
    where e.ebay_item_id = r.ebay_item_id
  )
  and s.sample_size is distinct from 0
  and s.average_price_cents is not null
  and public.is_real_sold_source(s.source)
  and coalesce(s.last_checked_at, s.updated_at) >= now() - interval '30 days'
  and s.average_price_cents >= public.low_value_price_threshold_cents()
  -- PriceCharting is exempt from the TCGplayer-ratio gate (20261051000000):
  -- its ungraded values legitimately diverge below TCGplayer on vintage cards
  -- (raw market vs graded/high-end demand). All other deal gates still apply.
  and (
    s.source = 'pricecharting'
    or public.sold_comp_ratio_ok(s.average_price_cents, pci.tcgplayer_price_cents)
  )
  and (b.bin_cents::numeric / s.average_price_cents) between 0.25 and 0.80;
