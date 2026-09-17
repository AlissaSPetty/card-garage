-- 20261060000000_deal_finder_condition.sql
--
-- Surface the eBay-reported item condition of the currently-linked deal
-- listing on market_deal_finder (GitHub issue #43).
--
-- BACKGROUND
-- The deals page shows the specific BIN listing a shopper can buy (bin_price_cents
-- is the last element of market_rss_cards.price_cents_history — the currently-
-- linked listing). Two listings under the same sold comp can differ sharply in
-- condition (e.g. a raw near-mint copy vs. a heavily-played one), and that
-- context matters before a shopper clicks through. The BIN ingest now captures
-- the localized `condition` string from the eBay Browse item_summary response
-- for whichever listing is currently linked, stored on
-- market_rss_cards.listing_condition.
--
-- WHAT CHANGES
-- 1. market_rss_cards gains a nullable `listing_condition text` column tracking
--    the eBay-reported condition of the currently-linked listing. Old rows and
--    listings whose summary omits a condition are null.
-- 2. market_deal_finder exposes it as `bin_condition`, appended as the LAST
--    column of the select list (a `create or replace view` may only ADD columns
--    at the end — it cannot insert one in the middle). Every existing column and
--    its order are carried forward verbatim from 20261051000000.
--
-- WHAT DOES NOT CHANGE
-- No deal gate is altered. BIN freshness, comp freshness, sample_size, the
-- is_real_sold_source() and PriceCharting ratio-exemption logic, the [0.25, 0.80]
-- BIN/comp deal band, and the low-value floor are all identical to
-- 20261051000000. bin_condition is a purely additive read column and plays no
-- part in eligibility. No new function (so no invariant #9 revoke), no grant
-- (create or replace preserves the existing anon+authenticated grants), and no
-- pg_cron change.

alter table public.market_rss_cards
  add column if not exists listing_condition text;

comment on column public.market_rss_cards.listing_condition is
  'eBay-reported item condition (e.g. "Ungraded", "Graded", "New", "Used") of the currently-linked BIN listing; nullable — old rows and summaries without a condition are null. Always overwritten from the current listing, never read back.';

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
  r.listing_condition            as bin_condition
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
