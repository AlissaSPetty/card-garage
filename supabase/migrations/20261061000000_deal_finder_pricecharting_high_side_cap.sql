-- 20261061000000_deal_finder_pricecharting_high_side_cap.sql
--
-- market_deal_finder: narrow the PriceCharting ratio exemption to the LOW side.
--
-- THE PROBLEM (measured 2026-09-16, Round 2 data audit)
-- 66 live rows on the PUBLIC /deals page rest on a PriceCharting sold comp that
-- is more than 4x the card's TCGplayer price. Every one of those rows is a buy
-- recommendation shown to logged-out visitors, measured against a baseline the
-- rest of the app would dim as "under review". The population behind them:
-- 253 of the stored PriceCharting comps are >4x TCGplayer and 165 are >8x —
-- the signature of a WRONG MAPPING, not a real market divergence.
--
-- ROOT CAUSE
-- 20261051000000 exempted source = 'pricecharting' from sold_comp_ratio_ok()
-- ENTIRELY. That exemption was written for a real and still-valid reason (see
-- below), but it is two-sided: it also waves through every inflated wrong-match
-- comp, and an inflated comp is exactly what manufactures a fake deal — the
-- deal band is BIN/comp in [0.25, 0.80], so the higher the comp, the easier an
-- ordinary listing clears it.
--
-- WHY THE LOW-SIDE EXEMPTION STAYS
-- Unchanged from 20261051000000: PriceCharting is a vintage-focused aggregator
-- and its `loose-price` is a RAW-card average, while TCGplayer's price reflects
-- graded/high-end demand. On exactly the cards PriceCharting covers best — raw
-- Shining Charizard ($1,368 PC vs $6,166 TCG = 0.22x), Skyridge crystals,
-- staff / prerelease / Worlds promos — the ungraded market legitimately sits
-- BELOW TCGplayer. Reinstating the 0.25x floor for PriceCharting would reject
-- the tail this source exists to serve and read as "PriceCharting has no
-- coverage". So the floor stays exempt.
--
-- WHY THE CAP IS 4x AND NOT SOMETHING ELSE
-- 4.0 is sold_comp_ratio_ok()'s own upper bound — the same line every other
-- source is already held to, and the same line admin_sold_comp_outliers and
-- the frontend soldCompFlagged() dim at. Using it means a PriceCharting comp
-- can never be presented as a DEAL while the app is simultaneously flagging it
-- as implausible on the grid. It is deliberately NOT the looser 8x
-- gross-contamination line from 20261017000000: that line exists to bound a
-- DESTRUCTIVE delete, where being wrong is unrecoverable. This is a display
-- gate — being wrong here costs one hidden deal row, so the tighter, already-
-- established bound is the right one. There is no quality gate on the mapping
-- itself yet (extractPriceChartingMatch() accepts the top-1 hit; the curation
-- pass is the open follow-on), so until mappings are curated the ratio is the
-- only server-side signal available.
--
-- WHAT THIS CHANGES
-- The ratio predicate in market_deal_finder only. Byte-identical to
-- 20261051000000's definition apart from that one CASE expression (the inline
-- comments dropped by 20261051000000 are restored from 20261050000000).
--
-- WHAT THIS DOES NOT CHANGE
--   * sold_comp_ratio_ok() itself — untouched, still [0.25, 4.0], still shared
--     by admin_sold_comp_outliers / the digest / the frontend mirror.
--   * NO STORED COMP IS TOUCHED. This is a VIEW-ONLY change: the suspect
--     PriceCharting values stay in market_sold_comps, stay visible on the card
--     detail page and grid (dimmed by the read-time plausibility flag, which
--     was never bypassed), and stay available to the operator curation pass.
--     Deleting them is a separate, destructive decision and is not made here.
--   * The read-time flag (soldCompFlagged() / admin_sold_comp_outliers) — a
--     separate mechanism, still not bypassed for PriceCharting.
--   * market_comps_next_deal_cards() / admin_deal_coverage — deliberate
--     source-agnostic supersets (they measure crawl reach, not displayed deal
--     count, and do not apply sold_comp_ratio_ok at all). Unchanged.
--   * due_sold_threshold_alerts() — its gate is is_real_sold_source() only and
--     has never applied the ratio band. Out of scope here; a PriceCharting comp
--     can still fire a sold-threshold alert. Flagged, not fixed.
--
-- Grants survive `create or replace view` (anon + authenticated, 20260920000000).
-- Invariant #9: no SECURITY DEFINER function added; nothing to revoke.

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
  -- `is distinct from 0` (20261050000000): identical for every non-null value;
  -- additionally admits sample_size NULL, which means "the source provides no
  -- count" (PriceCharting), NOT "no sales were found".
  and s.sample_size is distinct from 0
  and s.average_price_cents is not null
  -- Real sold baseline only — never a browse_estimate asking value
  -- (20261021000000; mirrors REAL_SOLD_SOURCES in soldCompSource.ts).
  and public.is_real_sold_source(s.source)
  -- Freshness backstop: don't measure a deal against a months-old baseline.
  -- 30 d is deliberately looser than the 21-day display-staleness tier
  -- (soldStaleness) — a backstop, not that tier re-implemented.
  and coalesce(s.last_checked_at, s.updated_at) >= now() - interval '30 days'
  -- Sub-$0.99 comps are bulk "pick-a-card" pricing, not a real baseline.
  and s.average_price_cents >= public.low_value_price_threshold_cents()
  -- Don't build a buy recommendation on a comp we'd flag as bad data elsewhere.
  --
  -- PriceCharting (20261061000000, narrowing 20261051000000's blanket
  -- exemption): exempt from the 0.25x LOW side only. Its ungraded values
  -- legitimately sit below TCGplayer on vintage cards (raw market vs
  -- graded/high-end demand) — that is the tail this source exists to serve.
  -- The 4x HIGH side is enforced: a comp several times TCGplayer is the
  -- wrong-mapping signature, and an inflated comp is precisely what
  -- manufactures a fake deal (the band below is BIN/comp, so the higher the
  -- comp the easier an ordinary listing clears it).
  --
  -- CASE, not `ratio_ok(...) or ratio < 0.25`: SQL does not guarantee OR
  -- short-circuit, so a bare division would risk division-by-zero on a
  -- zero/NULL TCGplayer baseline. The null/<= 0 branch mirrors
  -- sold_comp_ratio_ok()'s own "nothing to judge -> pass" semantics.
  and (
    case
      when s.source is distinct from 'pricecharting'
        then public.sold_comp_ratio_ok(s.average_price_cents, pci.tcgplayer_price_cents)
      when pci.tcgplayer_price_cents is null or pci.tcgplayer_price_cents <= 0
        then true
      else (s.average_price_cents::numeric / pci.tcgplayer_price_cents) <= 4.0
    end
  )
  -- The deal band, on the LINKED listing's price (not the ring average) so the
  -- discount shown matches the listing "View on eBay" opens. Upper bound 0.80 =
  -- at least 20% under comp; lower bound 0.25 is a bad-data floor (a listing
  -- under a quarter of comp is nearly always damaged / a proxy-lot / a title
  -- mismatch).
  and (b.bin_cents::numeric / s.average_price_cents) between 0.25 and 0.80;

comment on view public.market_deal_finder is
  'Active BIN listings priced at least 20% under a REAL sold comp (never a browse_estimate asking value). Quality gating lives here, not in the client: BIN freshness, comp freshness, sample_size is distinct from 0, the low-value floor, the [0.25, 0.80] BIN/comp band, and the TCGplayer ratio guard. PriceCharting is exempt from the ratio guard''s 0.25x LOW side only (vintage ungraded legitimately sits below TCGplayer); its 4x HIGH side IS enforced (20261061000000) because an inflated comp manufactures a fake deal. Anon-readable by design — every row is an eBay affiliate surface.';
