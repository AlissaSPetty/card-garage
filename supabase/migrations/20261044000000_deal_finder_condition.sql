-- 20261044000000_deal_finder_condition.sql
--
-- Surface each deal listing's CONDITION on /deals (issue #23).
--
-- eBay Browse item summaries carry a `condition` string (e.g. "New",
-- "Ungraded", "Used", "Like New") that the BIN ingest was discarding. For a
-- deal surface this is load-bearing: a card 40% under comp reads very
-- differently as "New" vs. "Used" / heavily played, and the /deals footer even
-- admitted condition "is not factored in". This migration adds a place to store
-- it and threads it through the view; the Edge ingest (market_comps_ingest_card)
-- captures it going forward.
--
-- Two changes, no new writer / ingest path / cron:
--
-- (A) NEW COLUMN market_rss_cards.listing_condition (nullable text). It holds
--     the condition of the CURRENTLY-LINKED listing — the same one
--     ebay_item_id / listing_url point at and whose price is the last element
--     of price_cents_history (20261022000000). The ingest overwrites it in the
--     same upserts that set ebay_item_id/listing_url, so it stays in lockstep
--     with the linked listing. Verbatim eBay display string; NULL until a card
--     is next crawled (existing rows) or when eBay omits it — the UI treats NULL
--     as "condition unknown" and just omits the chip, never invents one.
--
-- (B) REBUILD market_deal_finder to expose it as `bin_condition`. The view body
--     is carried VERBATIM from 20261022000000 (the linked-price lateral, the
--     is_real_sold_source gate, the ended-listing exclusion, the 30-day sold
--     freshness backstop, the low-value floor, sold_comp_ratio_ok, the 14-day
--     BIN freshness, the 0.25–0.80 deal band) with exactly one added select
--     column. `create or replace view` preserves the existing
--     anon+authenticated grants (the affiliate-link posture, 20260811000000).
--
-- No new index (the column is display-only, never filtered on). No SECURITY
-- DEFINER function, so no invariant-#9 execute-revoke needed.

alter table public.market_rss_cards
  add column if not exists listing_condition text;

comment on column public.market_rss_cards.listing_condition is
  'eBay Browse condition display string (e.g. "New", "Ungraded", "Used") for '
  'the currently-linked listing (ebay_item_id / listing_url). Overwritten in '
  'the same upsert that sets those. NULL = eBay omitted it or the row predates '
  'condition capture; surfaced as bin_condition in market_deal_finder.';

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
  r.listing_condition            as bin_condition,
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

comment on view public.market_deal_finder is
  'Active eBay BIN listings priced 20-75% below the same card+finish sold '
  'average. Read-only derivation over market_rss_cards + market_sold_comps; '
  'anon+authenticated like the BIN tables it reads (affiliate link surface). '
  'bin_price_cents is the linked listing''s own price; bin_condition is its '
  'eBay condition string (nullable). Backs /deals.';

grant select on public.market_deal_finder to anon, authenticated;
