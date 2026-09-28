-- 20261073000000_deal_finder_both_anchors.sql
--
-- A "deal" must be at least 20% under BOTH the sold comp AND the TCGplayer
-- market price for the same finish; misleading listing conditions are dropped.
-- Data-audit PR 1 (docs/DATA_AUDIT_FIX_PLAN.md, 2026-09-27).
--
-- WHY
-- Until now the deal band was BIN/comp only. Measured on prod 2026-09-28
-- (~02:45 UTC) the view held 2,362 rows (PPT 1,738 · PriceCharting 607 ·
-- observed 17), and only 1,132 of them were ALSO >= 20% under the TCGplayer
-- market for the same finish. 610 PPT "deals" had a BIN at or ABOVE that
-- market price. The median comp/TCG ratio among PPT deals was 1.8x: a deal band
-- measured against the comp alone SELECTS for high comps, which is exactly how
-- an inflated comp manufactures a fake deal. Re-measured 2026-09-27 by running
-- this body as a SELECT against prod: the live view's 2,358 rows (PPT 1,733 ·
-- PC 608 · observed 17) -> 1,115 (PPT 734 · PC 381 · observed 0), a strict
-- subset of today's rows. Of the ~1,244 dropped, 1,225 fail the TCG leg and
-- 19 more fail only a condition gate (6 graded; 14 sealed with a stated
-- non-new condition; one row is both a condition and a TCG-leg failure). Zero
-- surviving rows have bin_price_cents > 0.80 x tcg_market_cents, and
-- admin_pricecharting_suspicious_tail.has_deal stays false for all 518 rows.
--
-- WHAT CHANGES (the body is otherwise 20261063000000 verbatim)
-- 1. A per-finish TCGplayer baseline, computed once in lateral `t` via
--    tcgplayer_primary_price_cents(prices_by_finish, legacy, card_type) — the
--    same finish resolution the lot-capture trigger and the frontend's
--    primaryPriceCentsForFinish() use (20260923000000). It is plpgsql
--    IMMUTABLE + SECURITY INVOKER and was never revoked from anon (verified on
--    prod: has_function_privilege('anon', ..., 'execute') = true), so this
--    anon-readable security_invoker view can still call it.
-- 2. The deal band gains a TCG leg: bin <= 0.80 x tcg whenever tcg > 0. With no
--    TCG baseline (null/0) the rule is comp-only, exactly as before — that tail
--    (vintage/promo with no TCGplayer price) is what PriceCharting serves.
-- 3. The TCGplayer ratio guard (sold_comp_ratio_ok / the PriceCharting 4x
--    high-side cap, low-side exemption unchanged) now reads the PER-FINISH
--    baseline instead of card-level pci.tcgplayer_price_cents, which for a
--    Normal comp on a card whose card-level price is the Holo price checked
--    the wrong number. When the finish has NO TCGplayer price the guard falls
--    back to the card-level price it used before, so it is never looser than
--    today (without the fallback one live PPT Holo comp at 5.9x card-level, on
--    a card TCGplayer prices only as Reverse Holo, newly passed). Null/<= 0
--    on both -> pass, the same "nothing to judge" semantics as before.
-- 4. Listing-condition exclusions (operator rule: exclude any condition that
--    could make the comparison misleading; unstated stays visible):
--    - ANY product: graded (a slab vs an ungraded comp) in every language
--      eBay has served us, plus for-parts/damaged.
--    - SEALED products (blank card_number AND blank rarity — the catalog's
--      sealed discriminator, 20261003020000): an ALLOWLIST of new/sealed
--      conditions plus unstated. Any used / opened / pre-owned value, a
--      trading-card "Ungraded", and any value not yet seen are excluded — an
--      opened product is not comparable to a sealed comp, and a new localized
--      "used" string should fail closed rather than quietly surface.
--    - SINGLES: a DENYLIST (graded + for-parts only). Raw single conditions are
--      overwhelmingly Ungraded variants in several languages, and eBay's Used
--      on a single is a raw-card condition the comp also spans, so singles
--      fail OPEN on an unseen value.
--    Matching is on lower(btrim()) with internal whitespace collapsed, so case
--    and stray spacing cannot defeat it. Full per-value classification (with
--    prod counts) is in the PR description for data-audit PR 1.
-- 5. New output columns, appended LAST (create or replace view can only
--    append), in this order:
--    - tcg_market_cents: the per-finish TCGplayer baseline (t.tcg_cents), NULL
--      when TCGplayer has no price for the finish.
--    - headline_discount_pct / headline_savings_cents: the discount and dollar
--      savings measured against the HEADLINE anchor — the LOWER of the comp
--      and the per-finish TCGplayer price (h.anchor_cents; comp on a tie, and
--      comp when there is no TCGplayer price). These are the numbers the deal
--      card shows AND the ones every client filter/sort reads, so a card
--      badged "-24%" can never pass a "25% or more" filter. Same expression
--      shape, rounding and int types as discount_pct/savings_cents, so on a
--      comp-headline row they are byte-identical to those columns. Because the
--      band requires >= 20% under both anchors, headline_discount_pct >= 20.
--    discount_pct / savings_cents are UNCHANGED (still measured against the
--    comp) and kept for compatibility; nothing in the app filters on them.
--
-- WHAT DOES NOT CHANGE
-- is_real_sold_source(), the 30-day comp freshness backstop, the low-value
-- floor via low_value_price_threshold_cents(), the market_listing_qty_ended
-- exclusion, the linked-listing price, the [0.25, 0.80] BIN/comp band, and the
-- grants (create or replace preserves 20260920000000's anon+authenticated
-- grants). market_comps_next_deal_cards() and admin_deal_coverage are
-- deliberately left as source/condition-agnostic supersets. Read-side only —
-- no comp writes (invariants #1/#2). No new function (no invariant #9 revoke).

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
  r.listing_condition            as bin_condition,
  t.tcg_cents                    as tcg_market_cents,
  round(
    (1 - (b.bin_cents::numeric / h.anchor_cents)) * 100
  )::int as headline_discount_pct,
  h.anchor_cents - b.bin_cents   as headline_savings_cents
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
cross join lateral (
  -- tcg_cents: the TCGplayer price for THIS finish (20261073000000), not the
  -- card-level scalar — market ?? low ?? direct from the per-finish detail,
  -- Normal falling back to the legacy scalar. NULL when TCGplayer has no price
  -- for the finish. Drives the TCG leg of the deal band and tcg_market_cents.
  --
  -- ratio_baseline_cents: what the ratio guard judges the comp against — the
  -- per-finish price, else (no per-finish price) the card-level scalar the
  -- guard used before this migration. The fallback keeps the guard from ever
  -- being LOOSER than it was: without it, a comp on a finish TCGplayer does not
  -- price at all (measured: a $3,468 PPT Holo comp on a card TCGplayer lists
  -- only as Reverse Holo at $590) would go unjudged and newly surface.
  select
    x.tcg_cents,
    coalesce(nullif(x.tcg_cents, 0), pci.tcgplayer_price_cents) as ratio_baseline_cents
  from (
    select public.tcgplayer_primary_price_cents(
      pci.tcgplayer_prices_by_finish, pci.tcgplayer_price_cents, r.card_type::text
    ) as tcg_cents
  ) x
) t
cross join lateral (
  -- anchor_cents: the HEADLINE anchor the displayed discount is measured
  -- against — the lower of the comp and the per-finish TCGplayer price. The
  -- comp on a tie (same value either way) and whenever TCGplayer has no
  -- positive price for the finish (NULL > 0 is not true -> else branch).
  -- Both inputs are int, so headline_savings_cents stays int like
  -- savings_cents.
  select case
    when t.tcg_cents > 0 and t.tcg_cents < s.average_price_cents then t.tcg_cents
    else s.average_price_cents
  end as anchor_cents
) h
cross join lateral (
  -- Normalized condition for the exclusion lists below: case-, edge- and
  -- internal-whitespace-insensitive. NULL stays NULL (unstated).
  select lower(regexp_replace(btrim(r.listing_condition), '\s+', ' ', 'g')) as cond
) c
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
  -- Judged against the PER-FINISH TCGplayer price when there is one, else the
  -- card-level price as before (t.ratio_baseline_cents, 20261073000000).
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
        then public.sold_comp_ratio_ok(s.average_price_cents, t.ratio_baseline_cents)
      when t.ratio_baseline_cents is null or t.ratio_baseline_cents <= 0
        then true
      else (s.average_price_cents::numeric / t.ratio_baseline_cents) <= 4.0
    end
  )
  -- Listing condition (20261073000000). Unstated (NULL) is always kept.
  --
  -- Any product: a graded slab is not comparable to an ungraded comp, and a
  -- for-parts/damaged listing is not comparable to anything. Graded in every
  -- language eBay has served us: Graded / Gradée (fr) / Valutata (it) /
  -- Bewertet (de). Their UNGRADED counterparts (Ungraded, Non gradé(e),
  -- Non gradata, Nicht bewertet) are deliberately NOT here.
  and (
    c.cond is null
    or c.cond not in (
      'graded', 'gradée', 'gradee', 'valutata', 'bewertet',
      'for parts or not working', 'damaged'
    )
  )
  -- Sealed products: allowlist new/sealed + unstated. Used / Open Box/Used /
  -- Like New / Very Good / Pre-owned / Usato / Occasion, Ungraded (a
  -- trading-card condition, i.e. cards pulled from the product), and any value
  -- not listed here are excluded — an opened product is not a sealed product.
  -- 'unspecified' is eBay's "not stated".
  --
  -- Sealed = blank card_number AND blank rarity: the catalog's measured sealed
  -- discriminator (20261003020000 — every rarity-bearing blank-number row is a
  -- card: Blue Border promos, unnumbered energies, deck cards). Blank
  -- card_number alone would read "Ungraded" on those real singles as an
  -- opened product.
  and (
    coalesce(btrim(pci.card_number), '') <> ''
    or coalesce(btrim(pci.rarity), '') <> ''
    or c.cond is null
    or c.cond in (
      'new', 'brand new', 'new/factory sealed', 'factory sealed',
      'new with tags', 'nuovo', 'sigillato/nuovo', 'neu',
      'nuevo/precintado de fábrica', 'neuf', 'unspecified'
    )
  )
  -- The deal band, on the LINKED listing's price (not the ring average) so the
  -- discount shown matches the listing "View on eBay" opens. Upper bound 0.80 =
  -- at least 20% under comp; lower bound 0.25 is a bad-data floor (a listing
  -- under a quarter of comp is nearly always damaged / a proxy-lot / a title
  -- mismatch).
  and (b.bin_cents::numeric / s.average_price_cents) between 0.25 and 0.80
  -- ...AND at least 20% under the TCGplayer market for this finish
  -- (20261073000000), whenever there is one. No baseline -> comp-only, as
  -- before. CASE keeps the comparison off a NULL baseline explicitly.
  and (
    case
      when t.tcg_cents is null or t.tcg_cents <= 0 then true
      else b.bin_cents::numeric <= 0.80 * t.tcg_cents
    end
  );

comment on view public.market_deal_finder is
  'Active BIN listings priced at least 20% under BOTH a REAL sold comp (never a browse_estimate asking value) AND the per-finish TCGplayer market price when one exists (20261073000000; comp-only when TCGplayer has no price for the finish). Quality gating lives here, not in the client: BIN freshness, comp freshness, sample_size is distinct from 0, the low-value floor, the [0.25, 0.80] BIN/comp band, the BIN <= 0.80 x TCG leg, listing-condition exclusions (graded/for-parts on anything; any non-new stated condition on sealed), and the per-finish TCGplayer ratio guard. PriceCharting is exempt from the ratio guard''s 0.25x LOW side only; its 4x HIGH side IS enforced (20261061000000). discount_pct/savings_cents are measured against the comp; tcg_market_cents is the per-finish TCGplayer baseline, NULL when there is none; headline_discount_pct/headline_savings_cents (last two columns) are measured against the LOWER of comp and tcg_market_cents (comp on a tie or when there is no TCGplayer price) — the numbers the deal card displays and every client filter/sort reads. bin_condition (20261063000000) is the eBay-reported condition of the linked listing (nullable). Anon-readable by design — every row is an eBay affiliate surface.';
