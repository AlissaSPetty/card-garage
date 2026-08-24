-- 20261022000000_deal_finder_linked_price_and_freshness.sql
--
-- Trust fix #2 (deal integrity), two view-only changes to market_deal_finder:
--
-- (A) DISPLAY THE LINKED LISTING'S PRICE, NOT THE ROLLING AVERAGE.
--     bin_price_cents was r.average_price_cents — the mean of a ring of up to 5
--     distinct prices seen for this card+finish over successive crawls — while
--     bin_listing_url/bin_ebay_item_id point at ONE specific listing (the last
--     one processed). So the headline price, the discount %, and the deal-band
--     test were all computed against a blended number that can differ from what
--     "View on eBay" actually opens. That is fixed by keying every price-derived
--     column on the LINKED listing's own price: the last element of
--     market_rss_cards.price_cents_history. This is exact, not a heuristic —
--     appendUniquePriceRing() (rss_market.ts) scans newest-first and reverses,
--     so the newest price is ALWAYS stored last, and that newest price is the
--     one belonging to the currently-linked listing (written in the same upsert
--     that sets ebay_item_id/listing_url). Falls back to average_price_cents if
--     the ring is somehow empty (it can't be when average_price_cents is
--     non-null, but the coalesce is defence in depth). Consequence: the deal
--     band now judges the ACTUAL buyable price, so membership shifts slightly —
--     intended; a "deal" must be a real discount on the listing you can buy.
--     MarkSoldControl also records the user-confirmed sale at this price, which
--     is more correct than the blended average.
--
-- (B) SOLD-COMP FRESHNESS GATE. A buy recommendation must not be measured
--     against a stale baseline. Added coalesce(last_checked_at, updated_at) >=
--     now() - 30 days. 30 d is a deliberate BACKSTOP, looser than the app's
--     21-day display-staleness tier (soldStaleness) — it removes genuinely stale
--     baselines without re-implementing that tier in SQL. Measured 2026-07-26,
--     only ~3 priced comps are >30 d, so this near-never shrinks /deals; it just
--     guarantees the baseline is current instead of relying on the (currently
--     healthy) comp-freshness distribution.
--
-- Everything else is carried verbatim from 20261021000000 (the is_real_sold_source
-- gate, the ended-listing exclusion, the low-value floor, sold_comp_ratio_ok,
-- the 14-day BIN freshness). `create or replace view` preserves the existing
-- anon+authenticated grants. NOT changed: market_rss_cards schema and the BIN
-- ingest — the linked price was already recoverable from the stored ring.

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
  -- The price of the SPECIFIC listing bin_listing_url/bin_ebay_item_id point to,
  -- not the rolling average of every price ever seen for this card+finish. The
  -- price ring (appendUniquePriceRing, rss_market.ts) always stores the newest
  -- price LAST, and that newest price belongs to the currently-linked listing,
  -- so the last array element is the buyable price. Coalesce to the average is
  -- unreachable when average_price_cents is non-null (below) — defence in depth.
  select coalesce((r.price_cents_history ->> -1)::int, r.average_price_cents) as bin_cents
) b
where r.pokemon_card_image_id is not null
  and r.average_price_cents is not null
  and r.average_price_cents > 0
  and b.bin_cents is not null
  and b.bin_cents > 0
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
  -- Real sold baseline only — never a browse_estimate asking value
  -- (20261021000000; mirrors REAL_SOLD_SOURCES in soldCompSource.ts).
  and public.is_real_sold_source(s.source)
  -- Freshness backstop: don't measure a deal against a months-old baseline.
  -- 30 d is deliberately looser than the 21-day display-staleness tier
  -- (soldStaleness) — a backstop, not that tier re-implemented. ~3 priced comps
  -- are >30 d (measured 2026-07-26), so this near-never shrinks /deals.
  and coalesce(s.last_checked_at, s.updated_at) >= now() - interval '30 days'
  -- Sub-$0.99 comps are bulk "pick-a-card" pricing, not a real baseline.
  and s.average_price_cents >= public.low_value_price_threshold_cents()
  -- Don't build a buy recommendation on a comp we'd flag as bad data elsewhere.
  and public.sold_comp_ratio_ok(s.average_price_cents, pci.tcgplayer_price_cents)
  -- The deal band, now on the LINKED listing's price (not the ring average) so
  -- the discount shown matches the listing "View on eBay" opens. Upper bound
  -- 0.80 = at least 20% under comp; lower bound 0.25 is a bad-data floor (a
  -- listing under a quarter of comp is nearly always damaged / a proxy-lot / a
  -- title mismatch).
  and (b.bin_cents::numeric / s.average_price_cents) between 0.25 and 0.80;
