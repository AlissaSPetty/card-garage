-- 20261062000000_admin_pricecharting_suspicious_tail.sql
--
-- Operator surface: the PriceCharting comps whose value is implausibly HIGH
-- against TCGplayer — the wrong-mapping tail — with every match-quality flag
-- and the curation handle in one place.
--
-- DATA-ONLY / READ-ONLY. This migration adds ONE view. It deletes nothing,
-- updates nothing, and changes no ingest or display behaviour.
--
-- ---------------------------------------------------------------------------
-- WHY (measured 2026-09-16, Round 2 data audit)
-- ---------------------------------------------------------------------------
-- Of the stored PriceCharting sold comps, 253 are more than 4x the card's
-- TCGplayer price and 165 are more than 8x. A PriceCharting `loose-price` is a
-- RAW ungraded average, so it legitimately runs BELOW TCGplayer on vintage
-- (the 0.22x Shining Charizard case that 20261051000000 exists for) — but there
-- is no market story in which it runs several times ABOVE it. That tail is the
-- signature of a WRONG MAPPING: extractPriceChartingMatch() currently accepts
-- the top-1 /api/products hit with no quality gate, and the promo / staff /
-- prerelease / error-card tail this integration targets is exactly where a
-- full-text top-1 pick is a coin flip.
--
-- 20261061000000 stops that tail from reaching the PUBLIC /deals page. It does
-- not fix the underlying mappings. This view is the handle for the curation
-- pass that does.
--
-- THE 165 CARDS ABOVE 8x ARE DOCUMENTED HERE, NOT DELETED. 8x is the
-- gross-contamination line 20261017000000 used to bound a destructive cleanup
-- of PPT comps; it is surfaced here as the `gross_contamination` column so the
-- operator can sort straight to it. No DELETE is issued for two reasons:
--   1. We cannot SELECT from production to confirm WHICH rows are wrong, and a
--      blind delete would take real values with it (deleting a correct comp is
--      invisible harm — the standing rule from the PPT cleanup rounds).
--   2. The stored comps are the evidence the curation pass needs. Removing a
--      comp does not remove the bad MAPPING that produced it, so it would be
--      rewritten on the card's next refresh. The mapping is the thing to fix.
--
-- ---------------------------------------------------------------------------
-- VERIFICATION-PASS METHODOLOGY (what an operator does with this view)
-- ---------------------------------------------------------------------------
-- For each row, compare `pc_product_name` + `console_name` against
-- `card_name` / `card_set` / `card_number`, then:
--
--   * CONFIRMED WRONG MATCH — the PriceCharting product is a different card,
--     a different printing, or a graded/lot listing:
--         update public.pokemon_card_pricecharting_id
--            set pricecharting_id = null,
--                matched_name     = null,
--                console_name     = null,
--                low_confidence   = false,
--                resolved_at      = now()
--          where pokemon_card_image_id = '<card_id>';
--     Setting pricecharting_id to NULL while KEEPING the row is the negative
--     cache: "searched, nothing matched" — the worker skips the card forever
--     instead of re-resolving to the same wrong product on the next pass. The
--     three-state contract is load-bearing (20261048000000): no row = never
--     searched, row + NULL = permanent negative cache, row + id = fetch.
--     DELETE the row only when you want the worker to SEARCH AGAIN (i.e. after
--     the matcher itself has been improved).
--
--   * CORRECTABLE — you know the right PriceCharting product id:
--         update public.pokemon_card_pricecharting_id
--            set pricecharting_id       = '<correct id>',
--                matched_name           = '<product-name>',
--                console_name           = '<console-name>',
--                low_confidence         = false,
--                console_name_mismatch  = false,
--                card_number_mismatch   = false,
--                resolved_at            = now()
--          where pokemon_card_image_id = '<card_id>';
--
--   * The stale comp itself is left alone in either case. The worker overwrites
--     it on the card's next refresh (market_sold_enqueue_pricecharting_mapped()
--     runs daily at 05:00 UTC), and invariant #1 says only the queue worker may
--     write market_sold_comps — do not hand-edit it here.
--
-- Do NOT treat any flag as a refusal. low_confidence / console_name_mismatch /
-- card_number_mismatch are, by design, queryable handles for human judgement;
-- a row can carry all three and still be the right product (PriceCharting
-- catalogues some promos under a set name we do not use).
--
-- ---------------------------------------------------------------------------
-- KNOWN GAP, deliberately out of scope
-- ---------------------------------------------------------------------------
-- A PriceCharting comp on a card with NO TCGplayer price has no ratio, so it
-- cannot appear here and 20261061000000 passes it through unjudged (mirroring
-- sold_comp_ratio_ok()'s own "no baseline -> nothing to judge" semantics).
-- Those cards — the unpriced vintage/promo tail — are reviewable only via the
-- three match-quality flags and their partial indexes. Widening this view to
-- them would mean listing every mapped unpriced card, which is a different
-- (and much larger) job than "find the implausible values".
--
-- ---------------------------------------------------------------------------
-- Invariant #8: operator-only — `(select public.is_operator())` in the WHERE.
-- Invariant #9: SECURITY INVOKER view, no SECURITY DEFINER function, no revoke.
--
-- SECURITY INVOKER (matching admin_deal_coverage, 20261007000000) rather than
-- the owner-postgres form of admin_pricecharting_source_comparison
-- (20261057000000): every table read here is already reachable by an operator
-- under its own RLS — pokemon_card_pricecharting_id has an operator-only
-- policy plus a SELECT grant to authenticated, and the catalog/comp/deal
-- surfaces are product data — so there is nothing to elevate for, and running
-- as the caller means the mapping table's own RLS backstops the WHERE clause
-- instead of the WHERE clause being the only gate.

create or replace view public.admin_pricecharting_suspicious_tail
with (security_invoker = true) as
select
  pci.id                                                          as card_id,
  pci.name                                                        as card_name,
  pci.card_set,
  pci.card_number,
  pc.card_type                                                    as finish,
  map.pricecharting_id,
  map.matched_name                                                as pc_product_name,
  map.console_name,
  map.console_name_mismatch,
  map.card_number_mismatch,
  map.low_confidence,
  map.search_query,
  pc.average_price_cents                                          as pc_price_cents,
  pci.tcgplayer_price_cents                                       as tcg_price_cents,
  round(
    pc.average_price_cents::numeric / pci.tcgplayer_price_cents,
    2
  )                                                               as pc_tcg_ratio,
  -- The 20261017000000 gross-contamination line (8x), surfaced so the worst
  -- 165 sort to the top. Informational — nothing branches on it.
  (pc.average_price_cents::numeric / pci.tcgplayer_price_cents) > 8.0
                                                                  as gross_contamination,
  -- How many of the three match-quality flags fired. 3 = the strongest
  -- available evidence of a wrong match short of eyeballing the product name.
  -- coalesce because the mapping join is LEFT (a missing row counts as 0 flags,
  -- not NULL — the absent row is already visible as a NULL pricecharting_id).
  (
      coalesce(map.low_confidence,        false)::int
    + coalesce(map.console_name_mismatch, false)::int
    + coalesce(map.card_number_mismatch,  false)::int
  )                                                               as flag_count,
  coalesce(pc.last_checked_at, pc.updated_at)                     as pc_checked_at,
  -- CANARY, not a work queue. After 20261061000000 capped PriceCharting at 4x
  -- on the high side, every row in this view is >4x by construction and so
  -- CANNOT be a deal — this column must read false for every row. A true value
  -- means the cap is not being applied (view reverted, migration not pushed, or
  -- a new code path bypassing market_deal_finder) and is a public-trust bug:
  -- that card is showing a fake deal to logged-out visitors right now.
  exists (
    select 1
    from public.market_deal_finder d
    where d.pokemon_card_image_id = pci.id
      and d.card_type             = pc.card_type
  )                                                               as has_deal
from public.market_sold_comps pc
join public.pokemon_card_images pci
  on pci.id = pc.pokemon_card_image_id
-- LEFT: a mapping row should always exist (the comp cannot be written without
-- one), but a missing row is itself worth seeing rather than silently dropping.
left join public.pokemon_card_pricecharting_id map
  on map.pokemon_card_image_id = pci.id
where pc.source = 'pricecharting'
  and pc.average_price_cents is not null
  and pci.tcgplayer_price_cents is not null
  and pci.tcgplayer_price_cents > 0
  -- The suspicious tail: implausibly HIGH against TCGplayer. The LOW side is
  -- deliberately absent — a PriceCharting value below TCGplayer is the expected
  -- vintage raw-vs-graded spread, not a defect (20261051000000).
  and (pc.average_price_cents::numeric / pci.tcgplayer_price_cents) > 4.0
  and (select public.is_operator())
order by
  -- Canary first (must be empty); then worst ratio.
  has_deal desc,
  pc_tcg_ratio desc;

comment on view public.admin_pricecharting_suspicious_tail is
  'Operator curation surface: PriceCharting sold comps more than 4x the card''s TCGplayer price — the wrong-mapping tail — with pc_product_name/console_name and all three match-quality flags, ordered worst-first. gross_contamination marks the >8x rows. has_deal is a CANARY: 20261061000000 caps PriceCharting deals at 4x, so it must be false for every row; true means a fake deal is live on the public /deals page. Fix the MAPPING (set pokemon_card_pricecharting_id.pricecharting_id to NULL to negative-cache a wrong match), never the comp — invariant #1 gives market_sold_comps exactly one writer.';

-- Grant posture matches admin_deal_coverage (20261007000000): explicitly revoke
-- from public/anon, then grant to authenticated (where the is_operator()
-- predicate + the mapping table's own RLS do the gating) and service_role.
revoke all on public.admin_pricecharting_suspicious_tail from public, anon;
grant select on public.admin_pricecharting_suspicious_tail to authenticated, service_role;
