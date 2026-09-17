-- 20261063000000_deal_finder_condition_over_pricecharting_cap.sql
--
-- Expose market_rss_cards.listing_condition as market_deal_finder.bin_condition
-- (GitHub issue #43), recreating the view ON TOP OF 20261061000000's gated body.
--
-- WHY THIS IS A SEPARATE MIGRATION FROM 20261060000000
-- The listing_condition column (20261060000000) was authored on the issue-43
-- branch, which branched before 20261061000000 (the PriceCharting high-side cap)
-- was written and pushed to prod. Both 20261060 and 20261061 redefined
-- market_deal_finder from the same 20261051000000 base on divergent branches.
-- Had 20261060 kept its own `create or replace view`, applying it (fresh or via
-- db push onto prod, where 20261061 is already live) would have overwritten the
-- view with a body that lacks 20261061's 4x cap — silently re-exposing inflated
-- wrong-mapping "deals" on the public /deals page. 20261060 was therefore reduced
-- to the column add, and the `bin_condition` exposure lives here, applied after
-- 20261061/20261062. The end state is now order-independent: on a fresh database
-- the view ends at this definition; on prod, db push applies 20261060 (column)
-- and this file (view) and leaves 20261061 intact.
--
-- WHAT CHANGES
-- market_deal_finder gains `bin_condition` (r.listing_condition) as the LAST
-- select column. The body is byte-identical to 20261061000000 otherwise — every
-- column, order, join, and gate (including the PriceCharting low-side-only ratio
-- exemption / 4x high-side cap) is carried forward verbatim.
--
-- WHAT DOES NOT CHANGE
-- No deal gate is altered. bin_condition is a purely additive read column and
-- plays no part in eligibility. No new function (no invariant #9 revoke), no
-- grant (create or replace preserves the existing anon+authenticated grants from
-- 20260920000000), and no pg_cron change.

-- Defence in depth: 20261060000000 already added this column (and on prod it is
-- applied), but repeat the idempotent add so this migration is self-sufficient
-- — the view below references r.listing_condition and must not fail on a
-- database where 60's column add was somehow skipped. No-op when present.
alter table public.market_rss_cards
  add column if not exists listing_condition text;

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
  'Active BIN listings priced at least 20% under a REAL sold comp (never a browse_estimate asking value). Quality gating lives here, not in the client: BIN freshness, comp freshness, sample_size is distinct from 0, the low-value floor, the [0.25, 0.80] BIN/comp band, and the TCGplayer ratio guard. PriceCharting is exempt from the ratio guard''s 0.25x LOW side only (vintage ungraded legitimately sits below TCGplayer); its 4x HIGH side IS enforced (20261061000000) because an inflated comp manufactures a fake deal. bin_condition (20261063000000) surfaces the eBay-reported condition of the currently-linked BIN listing (nullable). Anon-readable by design — every row is an eBay affiliate surface.';
