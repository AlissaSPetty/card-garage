-- 20261060000000_bin_listing_condition.sql
--
-- Feature (issue #41): surface the eBay listing's CONDITION on /deals.
--
-- eBay's Browse item_summary already returns a `condition` display string
-- ("Ungraded", "Graded", "New", "Used", "Like New", …) for every listing; the
-- BIN ingest simply dropped it. It is the SELLER's stated condition, not a
-- verified grade — most raw-card listings read "Ungraded".
--
-- Two changes, both additive and behaviour-neutral for existing rows:
--
-- (A) market_rss_cards gains a nullable `condition text` column. It tracks the
--     CURRENTLY-LINKED listing (the one listing_url / ebay_item_id point at),
--     written in the same insert/update that sets those columns
--     (market_comps_ingest_card.ts). Pre-existing rows are NULL until their
--     next crawl touch re-links a listing and stamps the condition.
--
-- (B) market_deal_finder exposes it as `bin_condition`. The rest of the view is
--     carried VERBATIM from 20261051000000 (the latest definition: linked-listing
--     price + freshness from 20261022000000, `sample_size is distinct from 0`
--     from 20261050000000, and the PriceCharting ratio exemption). Adding a
--     trailing column keeps every existing consumer working unchanged, and
--     `create or replace view` preserves the anon+authenticated grants.

alter table public.market_rss_cards
  add column if not exists condition text;

comment on column public.market_rss_cards.condition is
  'eBay display condition of the currently-linked BIN listing (e.g. "Ungraded", "Graded", "Used"); the seller''s stated condition, not a verified grade. NULL when eBay omits it or the row predates 20261060000000.';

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
  )::int as discount_pct,
  -- NEW trailing column (issue #41). CREATE OR REPLACE VIEW only permits adding
  -- columns at the END of the select list, so bin_condition sits last.
  r.condition                    as bin_condition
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
  -- `is distinct from 0` (not > 0) so PriceCharting's NULL sample_size passes.
  and s.sample_size is distinct from 0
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
  -- PriceCharting is exempt from the TCGplayer-ratio gate (20261051000000): its
  -- ungraded values legitimately diverge below TCGplayer on vintage cards.
  and (
    s.source = 'pricecharting'
    or public.sold_comp_ratio_ok(s.average_price_cents, pci.tcgplayer_price_cents)
  )
  -- The deal band, now on the LINKED listing's price (not the ring average) so
  -- the discount shown matches the listing "View on eBay" opens. Upper bound
  -- 0.80 = at least 20% under comp; lower bound 0.25 is a bad-data floor (a
  -- listing under a quarter of comp is nearly always damaged / a proxy-lot / a
  -- title mismatch).
  and (b.bin_cents::numeric / s.average_price_cents) between 0.25 and 0.80;
