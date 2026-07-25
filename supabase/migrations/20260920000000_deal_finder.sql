-- Deal finder — active BIN listings priced meaningfully below the sold comp.
--
-- Pure derivation over data that already exists: market_rss_cards (active BIN
-- listings, refreshed by the weekly full-catalog crawl + on-demand card-detail
-- fetches) joined to market_sold_comps (the per-finish sold average) on the
-- SAME card+finish. No new writer, no new ingest path, no new table.
--
-- Access posture: anon + authenticated, matching the BIN tables it reads.
-- Every row here is an outbound eBay listing link — the surface CLAUDE.md
-- designates as the affiliate/top-of-funnel one (20260811000000 made BIN comps
-- free product data for exactly that reason). Gating this to paid would gate
-- the affiliate links themselves.
--
-- No new index. The join keys are already covered (market_sold_comps is unique
-- on (pokemon_card_image_id, card_type)) and the BIN side is ~26k rows — a
-- scan at that size is cheap, and the project is under free-tier disk pressure
-- where a speculative index is a real cost (see the 2026-07-24 index work).

-- Freshness ceiling for the BIN side. Listings older than this are too likely
-- to be gone: this is a "go buy it now" surface, and a dead link is worse than
-- an absent row. Measured 2026-07-25: 6,710 of 26,291 BIN rows fall inside 14d,
-- yielding ~2,287 card+finish pairs that also carry a priced sold comp.
create or replace function public.deal_finder_max_bin_age()
returns interval
language sql
immutable
as $$ select interval '14 days' $$;

comment on function public.deal_finder_max_bin_age() is
  'Max age of a market_rss_cards row for it to appear in market_deal_finder. '
  'Bounded by the weekly BIN crawl cadence — beyond ~2 crawl cycles a listing '
  'is more likely sold than available.';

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
  -- A sold comp with no observed sales is a placeholder, not a baseline.
  and s.sample_size > 0
  and s.average_price_cents is not null
  -- Sub-$0.99 comps are bulk "pick-a-card" pricing, not a real baseline —
  -- same threshold as low_value_guard.ts / admin_sold_comp_outliers.
  and s.average_price_cents >= 99
  -- Don't build a buy recommendation on a comp we'd flag as bad data
  -- elsewhere (same guard admin_sold_comp_outliers uses).
  and public.sold_comp_ratio_ok(s.average_price_cents, pci.tcgplayer_price_cents)
  -- The deal band. Upper bound 0.80 = at least 20% under comp.
  -- Lower bound 0.25 is a bad-data floor, NOT conservatism: a BIN at <25% of
  -- the sold average is nearly always a damaged copy, a proxy/lot listing, or
  -- a mismatched title — surfacing those as "great deals" would be the fastest
  -- way to lose a user's trust.
  and (r.average_price_cents::numeric / s.average_price_cents) between 0.25 and 0.80;

comment on view public.market_deal_finder is
  'Active eBay BIN listings priced 20-75% below the same card+finish sold '
  'average. Read-only derivation over market_rss_cards + market_sold_comps; '
  'anon+authenticated like the BIN tables it reads (affiliate link surface). '
  'BIN side capped at deal_finder_max_bin_age(); sold side must be priced, '
  'non-placeholder, >= 99c, and pass sold_comp_ratio_ok(). Backs /deals.';

grant select on public.market_deal_finder to anon, authenticated;
